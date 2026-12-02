import assert from "node:assert/strict";
import { test } from "node:test";
import { readJournalTail } from "../../../src/persistence/journal.ts";
import { scanJournalText } from "../../../src/persistence/replay.ts";
import { assertShardWitnesses, runShard } from "./runner.ts";
import {
  PERSISTENCE_WITNESSES, PARTIAL, journalRow, jsonBytes, landingRow,
  positioned, projectRow, readLanding, readProject, terminate,
} from "./persistence-witnesses.ts";

const JOURNAL = "synthetic-attempt/journal.jsonl";

test("T02 witnesses every persistence decoder on the hostile table", () => runShard("T02", PERSISTENCE_WITNESSES));

test("T02 witness check refuses removal of any one persistence decoder", () => {
  for (const missing of PERSISTENCE_WITNESSES) {
    assert.throws(() => assertShardWitnesses("T02", PERSISTENCE_WITNESSES.filter(witness => witness !== missing)),
      error => error instanceof Error && error.message.includes("unwitnessed sites") && error.message.includes(missing.sites[0]!));
  }
});

test("append recovery agrees on corruption, adopted rows and retained torn bytes", async () => {
  const row = jsonBytes(journalRow.base);
  const durable = Buffer.concat([row, Buffer.from("\r\n")]);
  const tail = (bytes: Buffer) => readJournalTail(JOURNAL, { chunkBytes: 7, open: positioned(bytes, []) });
  const corrupt = Buffer.concat([durable, terminate(PARTIAL)]);
  await assert.rejects(tail(corrupt), SyntaxError);
  const refusal = scanJournalText(corrupt, JOURNAL);
  assert.ok(!refusal.ok);
  assert.equal(refusal.code, "record-corrupt");
  assert.equal(refusal.badKey, "journal.jsonl#line:2");

  assert.deepEqual(await tail(row), { lastSourceSeq: 1, tornTail: null });
  for (const input of [row, row.toString(), durable]) {
    assert.deepEqual(scanJournalText(input, JOURNAL), { ok: true, records: [journalRow.base], tornTail: null });
  }

  const tornBytes = Buffer.concat([PARTIAL, Buffer.from([0xc3])]); // A character split by the write.
  const torn = Buffer.concat([durable, tornBytes]);
  const before = Buffer.from(torn);
  const tornTail = { text: tornBytes.toString(), byteOffset: durable.length };
  assert.deepEqual(await tail(torn), { lastSourceSeq: 1, tornTail });
  assert.deepEqual(scanJournalText(torn, JOURNAL), { ok: true, records: [journalRow.base], tornTail });
  assert.deepEqual(torn, before);
});

test("landing proof refuses a whole or partial journal row without a newline", async () => {
  for (const [row, read, message] of [
    [landingRow, (bytes: Buffer) => readLanding(bytes, []), /^closure refuses a torn attempt journal$/u],
    [projectRow, (bytes: Buffer) => readProject(bytes, [], false), /^closure refuses a torn project journal$/u],
    [projectRow, (bytes: Buffer) => readProject(bytes, [], true), /^closure refuses a torn project journal$/u],
  ] as const) {
    const whole = jsonBytes(row.base);
    for (const bytes of [whole, whole.subarray(0, whole.length - 1)]) {
      const before = Buffer.from(bytes);
      await assert.rejects(read(bytes), error => error instanceof Error && message.test(error.message));
      assert.deepEqual(bytes, before);
    }
    assert.deepEqual(await read(Buffer.concat([whole, Buffer.from("\r\n")])), [row.base]);
  }
});

test("append recovery finds a suffix of a virtual large journal and refuses an over-budget tail", async () => {
  const prefixSize = 300 * 1024 * 1024;
  const row = jsonBytes(journalRow.base);
  const bytes = Buffer.concat([Buffer.from("\n"), terminate(row), PARTIAL]);
  const effects: string[] = [];
  assert.deepEqual(await readJournalTail(JOURNAL, { open: positioned(bytes, effects, prefixSize) }), {
    lastSourceSeq: 1,
    tornTail: { text: PARTIAL.toString(), byteOffset: prefixSize + 1 + terminate(row).length },
  });
  // Both rows cross chunk boundaries. Re-reading the overlap would exceed 192 KiB.
  const padding = "x".repeat(80 * 1024);
  const wideRow = terminate(jsonBytes({ ...journalRow.base, event: { padding } }));
  const widePartial = Buffer.from(`{"source_seq":2,"event":"${padding}`);
  const wide = Buffer.concat([Buffer.from("\n"), wideRow, widePartial]);
  assert.deepEqual(await readJournalTail(JOURNAL, { open: positioned(wide, effects, prefixSize) }), {
    lastSourceSeq: 1,
    tornTail: { text: widePartial.toString(), byteOffset: prefixSize + 1 + wideRow.length },
  });
  await assert.rejects(readJournalTail(JOURNAL, { open: positioned(Buffer.from("broken"), effects, prefixSize) }),
    /journal tail unavailable: read budget exceeded/u);
  assert.deepEqual(effects, [`open:${JOURNAL}`, "close", `open:${JOURNAL}`, "close", `open:${JOURNAL}`, "close"]);
});
