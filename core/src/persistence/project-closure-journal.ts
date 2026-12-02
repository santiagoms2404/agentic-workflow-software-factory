import { readFile, open } from "node:fs/promises";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { join } from "node:path";
import { AttemptLock } from "./attempt-lock.ts";
import { isJournalRecord, Journal, type JournalRecord, type TailHandle } from "./journal.ts";
import { decodePersistenceUtf8, isPersistenceObject } from "./record-bytes.ts";
import { assertClosureRecord } from "../contracts/closure-record.ts";
import type { ClosureEvidence } from "./closure-journal.ts";

/** Project evidence has no attempt, session or lifecycle transition. */
export interface ProjectClosureEvent {
  readonly kind: "project-closure";
  readonly project: string;
  readonly repository: string;
  readonly operationKey: string;
  readonly evidence: ClosureEvidence;
}
export type ProjectClosureProjector = (record: JournalRecord<ProjectClosureEvent>) => Promise<void> | void;

function assertProjectClosureRow(value: unknown, expectedSeq: number): asserts value is JournalRecord<ProjectClosureEvent> {
  if (!isJournalRecord(value) || value.source_seq !== expectedSeq || !isPersistenceObject(value.event)) {
    throw new Error("closure refuses an invalid project journal");
  }
  const event = value.event;
  if (event.kind !== "project-closure" || typeof event.project !== "string" ||
    typeof event.repository !== "string" || typeof event.operationKey !== "string" || !isPersistenceObject(event.evidence)) {
    throw new Error("closure refuses an invalid project journal");
  }
  const evidence = event.evidence;
  if (evidence.type === "closure-record" || evidence.type === "closure-prepared") {
    assertClosureRecord(evidence.record);
    return;
  }
  const intent = evidence.intent;
  if (evidence.type !== "closure-intent" || !isPersistenceObject(intent) ||
    typeof intent.parentSha !== "string" || !/^[a-f0-9]{40}$/u.test(intent.parentSha) ||
    typeof intent.candidateSha !== "string" || !/^[a-f0-9]{40}$/u.test(intent.candidateSha) ||
    typeof intent.id !== "string" || intent.id.length === 0) {
    throw new Error("closure refuses invalid project evidence");
  }
}

export function projectClosureJournalPath(projectDir: string): string { return join(projectDir, "closure", "journal.jsonl"); }

export async function projectClosureJournalRecords(projectDir: string,
  readBytes: (path: string) => Promise<Buffer> = readFile): Promise<readonly JournalRecord<ProjectClosureEvent>[]> {
  let bytes: Buffer;
  try { bytes = await readBytes(projectClosureJournalPath(projectDir)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  if (bytes.at(-1) !== 0x0a) throw new Error("closure refuses a torn project journal");
  const records: JournalRecord<ProjectClosureEvent>[] = [];
  for (let start = 0; start < bytes.length;) {
    const end = bytes.indexOf(0x0a, start);
    const seq = records.length + 1;
    let value: unknown;
    try { value = JSON.parse(decodePersistenceUtf8(bytes.subarray(start, end))); }
    catch { throw new Error(`closure refuses an invalid project journal at line ${String(seq)}`); }
    assertProjectClosureRow(value, seq);
    records.push(value);
    start = end + 1;
  }
  return records;
}

interface ProjectJournalHandle extends TailHandle {
  createReadStream(options: { start: number; end: number; autoClose: false }): Readable;
}

/** Read-only streaming inventory: never materialize the project's journal text. */
export async function* streamProjectClosureJournalRecords(projectDir: string,
  openJournal: (path: string) => Promise<ProjectJournalHandle> = path => open(path, "r")):
  AsyncGenerator<JournalRecord<ProjectClosureEvent>> {
  let handle;
  try { handle = await openJournal(projectClosureJournalPath(projectDir)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  try {
    const { size } = await handle.stat();
    const last = Buffer.alloc(1);
    if (size === 0 || (await handle.read(last, 0, 1, size - 1)).bytesRead !== 1 || last[0] !== 0x0a) {
      throw new Error("closure refuses a torn project journal");
    }
    // Preserve bytes through readline; validate UTF-8 per complete row.
    const input = handle.createReadStream({ start: 0, end: size - 1, autoClose: false }).setEncoding("latin1");
    const lines = createInterface({ input, crlfDelay: Infinity });
    try {
      let seq = 0;
      for await (const line of lines) {
        seq += 1;
        let value: unknown;
        try { value = JSON.parse(decodePersistenceUtf8(Buffer.from(line, "latin1"))); }
        catch { throw new Error(`closure refuses an invalid project journal at line ${String(seq)}`); }
        assertProjectClosureRow(value, seq);
        yield value;
      }
    } finally { lines.close(); }
  } finally { await handle.close(); }
}

export async function withProjectClosureJournal<T>(projectDir: string, identity: Omit<ProjectClosureEvent, "kind" | "evidence">,
  project: ProjectClosureProjector | undefined,
  act: (records: readonly JournalRecord<ProjectClosureEvent>[], append: (evidence: ClosureEvidence) => Promise<void>, reconcile: () => Promise<void>) => Promise<T>): Promise<T> {
  return new AttemptLock(join(projectDir, "closure", "lock")).withLock(async () => {
    const records = await projectClosureJournalRecords(projectDir);
    if (records.some(row => row.event.project !== identity.project || row.event.repository !== identity.repository)) throw new Error("closure project journal identity differs");
    const journal = new Journal<ProjectClosureEvent>(projectClosureJournalPath(projectDir));
    const append = async (evidence: ClosureEvidence): Promise<void> => {
      const record = await journal.append({ kind: "project-closure", ...identity, evidence });
      await project?.(record);
    };
    const reconcile = async (): Promise<void> => { for (const record of records) await project?.(record); };
    try { return await act(records, append, reconcile); }
    finally { await journal.close(); }
  });
}
