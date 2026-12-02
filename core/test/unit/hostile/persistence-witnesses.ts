import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { AttemptStatus } from "../../../src/cli/commands/attempt.ts";
import { decodeLockHolder } from "../../../src/persistence/attempt-lock.ts";
import { landingJournalTail } from "../../../src/persistence/closure-tail.ts";
import { readJournalTail, TAIL_CHUNK_BYTES, type JournalTail } from "../../../src/persistence/journal.ts";
import { projectClosureJournalRecords, streamProjectClosureJournalRecords } from "../../../src/persistence/project-closure-journal.ts";
import { decodeRecordedStatus, scanJournalText } from "../../../src/persistence/replay.ts";
import { decodeOptionalStatus, decodeStatus } from "../../../src/persistence/status-store.ts";
import type { HostileCase } from "./cases.ts";
import type { Expectation, Observation, Witness } from "./runner.ts";

const ATTEMPT = "synthetic-attempt";
const PROJECT = "synthetic-project";
const ATTEMPT_JOURNAL = `${ATTEMPT}/journal.jsonl`;
const PROJECT_JOURNAL = `${PROJECT}/closure/journal.jsonl`;
const LF = Buffer.from("\n");
export const PARTIAL = Buffer.from('{"source_seq":2,"recorded_at":"partial');

interface Specimen {
  base: Record<string, unknown>;
  stamp: string;
}

export const journalRow = {
  base: { source_seq: 1, recorded_at: "2026-12-02T00:00:00.000Z", event: { note: "café" } },
  stamp: "source_seq",
};
const lockRow = { base: { pid: 42, acquiredAt: "2026-12-02T00:00:00.000Z" }, stamp: "pid" };
const statusRow = { base: { revision: 1, lastSourceSeq: 1, state: "RUNNING" }, stamp: "revision" };
const landingNext = { revision: 1, project: PROJECT, taskId: "synthetic-task", attempt: 1, lifecycleState: "LANDED" };
export const landingRow = {
  ...journalRow,
  base: { ...journalRow.base, event: { kind: "attempt.transitioned", next: landingNext } },
};
export const projectRow = {
  ...journalRow,
  base: { ...journalRow.base, event: { kind: "project-closure", project: PROJECT, repository: "synthetic-repository",
    operationKey: "café", evidence: { type: "closure-intent", intent: { id: "synthetic-intent",
      parentSha: "a".repeat(40), candidateSha: "b".repeat(40) } } } },
};

export const jsonBytes = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
export function terminate(row: Buffer): Buffer {
  return row.at(-1) === 0x0a ? row : Buffer.concat([row, LF]);
}

function frame(spec: Specimen, bytes: Buffer, input: HostileCase | "control"): Buffer {
  if (input === "control" || input === "json-null" || input === "crlf") return bytes;
  const { base, stamp } = spec;
  if (input === "unsafe-integer") {
    const { [stamp]: _previous, ...rest } = base;
    return Buffer.concat([jsonBytes(rest).subarray(0, -1), Buffer.from(`,"${stamp}":`), bytes, Buffer.from("}")]);
  }
  const field = input === "own-proto" || input === "own-constructor"
    ? bytes.subarray(1) // Keep the actual own key in a row that otherwise passes validation.
    : Buffer.concat([Buffer.from('"note":'), bytes, Buffer.from("}")]);
  return Buffer.concat([jsonBytes(base).subarray(0, -1), Buffer.from(","), field]);
}

function observe(value: unknown, effects: readonly string[] = []): Observation {
  return { outcome: "accepted", value, effects };
}
function refuse(reason: string, effects: readonly string[] = []): Extract<Observation, { outcome: "refused" }> {
  return { outcome: "refused", reason, effects };
}
function expectValue(value: unknown, effects: readonly string[], normalization?: string): Witness["control"]["expect"] {
  return normalization === undefined
    ? { outcome: "unchanged", value, effects }
    : { outcome: "normalized", name: normalization, value, effects };
}

interface WitnessConfig {
  site: string;
  boundary: string;
  spec: Specimen;
  exercise: (bytes: Buffer) => Observation | Promise<Observation>;
  // Expectations are independent of the decoder. The note is inert data, not a path or display string.
  value: (row: Record<string, unknown>) => unknown;
  crlf: Expectation;
  invalidShape: string;
  invalidSyntax: string;
  invalidUtf8?: Expectation | undefined;
  normalization?: string;
  effects?: readonly string[];
}

function witness(config: WitnessConfig): Witness {
  const { spec, value, normalization, invalidShape, invalidSyntax, effects = [] } = config;
  const accepted = (row: Record<string, unknown>): Witness["control"]["expect"] => expectValue(value(row), effects, normalization);
  return {
    sites: [config.site],
    boundary: config.boundary,
    control: { bytes: jsonBytes(spec.base), expect: accepted(spec.base) },
    cases: {
      "json-null": refuse(invalidShape, effects),
      "own-proto": refuse(invalidShape, effects),
      "own-constructor": refuse(invalidShape, effects),
      "dot-dot-name": accepted({ ...spec.base, note: "..name" }),
      "split-surrogate": accepted({ ...spec.base, note: "\ud83d" }),
      crlf: config.crlf,
      "invalid-utf8": config.invalidUtf8 ?? refuse(invalidSyntax, effects),
      "embedded-newline": refuse(invalidSyntax, effects),
      "empty-string": accepted({ ...spec.base, note: "" }),
      "unsafe-integer": refuse(invalidShape, effects),
    },
    async exercise(bytes, input) {
      const framed = frame(spec, bytes, input);
      const before = Buffer.from(framed);
      const outcome = await config.exercise(framed);
      assert.deepEqual(framed, before, "decoder must leave the supplied bytes intact");
      return outcome;
    },
  };
}

const identity = (row: Record<string, unknown>): unknown => row;
function decodeStatusCase(decode: (bytes: Buffer) => unknown, bytes: Buffer): Observation {
  try { return observe(decode(bytes)); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const shape = /^(persistence status is|invalid persistence status)/u.test(error.message);
    return refuse(shape ? "invalid status shape" : "invalid status bytes");
  }
}

const MAX_POSITIONED_BYTES = 3 * TAIL_CHUNK_BYTES;
const openedAttempt = [`open:${ATTEMPT_JOURNAL}`, "close"];
const openedProject = [`open:${PROJECT_JOURNAL}`, "close"];
const readProjectEffects = [`read:${PROJECT_JOURNAL}`];

/** Budget H plus ≤192 KiB of positioned requests. Only the supplied suffix is materialized. */
export function positioned(bytes: Buffer, effects: string[], prefixSize = 0) {
  assert.ok(bytes.length <= MAX_POSITIONED_BYTES);
  const size = prefixSize + bytes.length;
  let bytesRead = 0;
  return async (path: string) => {
    effects.push(`open:${path}`);
    return {
      stat: async () => ({ size }),
      close: async () => { effects.push("close"); },
      read: async (target: Buffer, offset: number, length: number, position: number) => {
        assert.ok(position >= 0 && length <= size - position, "positioned request outside the tail");
        assert.ok(length <= TAIL_CHUNK_BYTES && length <= MAX_POSITIONED_BYTES - bytesRead, "over positioned read budget");
        bytesRead += length;
        if (position < prefixSize) {
          target.fill(0x20, offset, offset + Math.min(length, prefixSize - position));
        }
        if (position + length > prefixSize) {
          bytes.copy(target, offset + Math.max(0, prefixSize - position), Math.max(0, position - prefixSize), position + length - prefixSize);
        }
        return { bytesRead: length };
      },
      createReadStream: ({ start, end, autoClose }: { start: number; end: number; autoClose: boolean }) => {
        assert.equal(autoClose, false);
        const length = end - start + 1;
        assert.ok(prefixSize === 0 && start >= 0 && end < size && length <= MAX_POSITIONED_BYTES - bytesRead);
        bytesRead += length;
        // Let CRLF and UTF-8 sequences straddle chunk boundaries.
        return Readable.from((function* () {
          for (let i = start; i <= end; i++) yield bytes.subarray(i, i + 1);
        })(), { objectMode: false });
      },
    };
  };
}

type TailPosition = "terminated" | "previous" | "unterminated";
function writerExpected(position: TailPosition): JournalTail {
  return {
    lastSourceSeq: 1,
    tornTail: position === "previous" ? { text: PARTIAL.toString(), byteOffset: terminate(jsonBytes(journalRow.base)).length } : null,
  };
}

function writerWitness(site: string, position: TailPosition): Witness {
  const expected = writerExpected(position);
  const normalization = position === "previous" ? "sequence and retained torn tail" : "last sequence";
  return witness({
    site, boundary: `append recovery: ${position} row`, spec: journalRow, normalization, effects: openedAttempt,
    value: (row) => position === "previous"
      ? { ...expected, tornTail: { text: PARTIAL.toString(), byteOffset: terminate(jsonBytes(row)).length } }
      : expected,
    crlf: refuse("journal corruption", openedAttempt),
    invalidShape: "journal corruption", invalidSyntax: "journal corruption",
    invalidUtf8: position === "unterminated" ? expectValue({
      lastSourceSeq: 0,
      tornTail: { text: `${JSON.stringify(journalRow.base).slice(0, -1)},"note":"\ufffd("}`, byteOffset: 0 },
    }, openedAttempt, "retained torn bytes with a display-only UTF-8 replacement") : undefined,
    async exercise(bytes) {
      const framed = position === "previous" ? Buffer.concat([terminate(bytes), PARTIAL])
        : position === "terminated" ? terminate(bytes) : bytes;
      const before = Buffer.from(framed);
      const effects: string[] = [];
      try { return observe(await readJournalTail(ATTEMPT_JOURNAL, { open: positioned(framed, effects) }), effects); }
      catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return refuse("journal corruption", effects);
      } finally { assert.deepEqual(framed, before); }
    },
  });
}

export function readLanding(bytes: Buffer, effects: string[]) {
  // Only the projected identity and revision are consumed by the landing proof.
  return landingJournalTail(ATTEMPT, landingNext as AttemptStatus, { open: positioned(bytes, effects) });
}

export async function readProject(bytes: Buffer, effects: string[], streaming: boolean) {
  if (streaming) {
    const rows = [];
    for await (const row of streamProjectClosureJournalRecords(PROJECT, positioned(bytes, effects))) rows.push(row);
    return rows;
  }
  return projectClosureJournalRecords(PROJECT, async (path) => {
    effects.push(`read:${path}`);
    return bytes;
  });
}

function closureWitness(site: string, kind: "landing" | "project" | "streaming project"): Witness {
  const landing = kind === "landing";
  const streaming = kind === "streaming project";
  const effects = landing ? openedAttempt : streaming ? openedProject : readProjectEffects;
  return witness({
    site, boundary: `${kind} closure evidence`, spec: landing ? landingRow : projectRow, effects,
    value: (row) => [row], normalization: "one proven journal row",
    crlf: refuse("invalid closure bytes", effects),
    invalidShape: "invalid closure row", invalidSyntax: "invalid closure bytes",
    async exercise(bytes) {
      const actual: string[] = [];
      try {
        const framed = terminate(bytes);
        return observe(await (landing ? readLanding(framed, actual) : readProject(framed, actual, streaming)), actual);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        if (/^closure refuses (?:a non-contiguous attempt journal|an invalid project journal$)/u.test(error.message)) {
          return refuse("invalid closure row", actual);
        }
        if (error instanceof SyntaxError || /^closure refuses an invalid project journal at line \d+$/u.test(error.message)) {
          return refuse("invalid closure bytes", actual);
        }
        throw error;
      }
    },
  });
}

function statusWitness(site: string, boundary: string, decode: (bytes: Buffer) => unknown, optional: boolean): Witness {
  return witness({
    site, boundary, spec: statusRow, value: identity,
    crlf: optional ? expectValue(null, [], "no stored status") : refuse("invalid status bytes"),
    invalidShape: "invalid status shape", invalidSyntax: "invalid status bytes",
    exercise: (bytes) => decodeStatusCase(decode, bytes),
  });
}

export const PERSISTENCE_WITNESSES: readonly Witness[] = [
  witness({
    site: "core/src/persistence/attempt-lock.ts :: decodeLockHolder :: JSON.parse(decodePersistenceUtf8(bytes))",
    boundary: "persisted lock holder", spec: lockRow, value: () => lockRow.base, normalization: "holder identity only",
    crlf: refuse("no named holder"), invalidShape: "no named holder", invalidSyntax: "no named holder",
    exercise: (bytes) => {
      const value = decodeLockHolder(bytes);
      return value === null ? refuse("no named holder") : observe(value);
    },
  }),
  closureWitness("core/src/persistence/closure-tail.ts :: landingJournalTail.accept :: JSON.parse(decodePersistenceUtf8(line))", "landing"),
  writerWitness("core/src/persistence/journal.ts :: readJournalTail :: JSON.parse(decodePersistenceUtf8(last.bytes))", "terminated"),
  writerWitness("core/src/persistence/journal.ts :: readJournalTail :: JSON.parse(decodePersistenceUtf8(previous.bytes))", "previous"),
  writerWitness("core/src/persistence/journal.ts :: wholeRecordSeq :: JSON.parse(decodePersistenceUtf8(bytes))", "unterminated"),
  closureWitness("core/src/persistence/project-closure-journal.ts :: projectClosureJournalRecords :: JSON.parse(decodePersistenceUtf8(bytes.subarray(start, end)))", "project"),
  closureWitness("core/src/persistence/project-closure-journal.ts :: streamProjectClosureJournalRecords :: JSON.parse(decodePersistenceUtf8(Buffer.from(line, \"latin1\")))", "streaming project"),
  statusWitness("core/src/persistence/replay.ts :: decodeRecordedStatus :: JSON.parse(decodePersistenceUtf8(bytes))", "replay's recorded status", decodeRecordedStatus, false),
  witness({
    site: "core/src/persistence/replay.ts :: scanJournalText :: JSON.parse(typeof line === \"string\" ? line : decodePersistenceUtf8(line))",
    boundary: "replay journal row", spec: journalRow, value: () => ({ records: [journalRow.base], tornTail: null }),
    normalization: "canonical journal fields only",
    crlf: refuse("journal bytes"), invalidShape: "journal shape", invalidSyntax: "journal bytes",
    exercise: (bytes) => {
      const scan = scanJournalText(terminate(bytes), ATTEMPT_JOURNAL);
      if (scan.ok) return observe({ records: scan.records, tornTail: scan.tornTail });
      assert.equal(scan.code, "record-corrupt");
      assert.equal(scan.file, ATTEMPT_JOURNAL);
      if (scan.detail.startsWith("line is not valid JSON:")) return refuse("journal bytes");
      assert.match(scan.detail, /^(line is not a journal record object|source_seq is )/u);
      return refuse("journal shape");
    },
  }),
  statusWitness("core/src/persistence/status-store.ts :: decodeStatus :: JSON.parse(decodePersistenceUtf8(bytes))", "required stored status", decodeStatus, false),
  statusWitness("core/src/persistence/status-store.ts :: decodeOptionalStatus :: JSON.parse(text)", "optional stored status", decodeOptionalStatus, true),
];
