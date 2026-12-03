import { test } from "node:test";
import { assertRatchet } from "./_ratchet.ts";
import { assertEmptyRoots, assertPlants, scanShape, byteCut } from "./_text-shapes.ts";

const EXCEPTIONS = [
  // The boundary helper itself and callers that already have character boundaries.
  'core/src/contracts/utf8-prefix.ts :: if (back === 3) return bytes.subarray(0, 0); :: 1',
  'core/src/contracts/utf8-prefix.ts :: return bytes.subarray(0, end); :: 1',
  'core/src/closure/delta.ts :: return Buffer.from(bytes.slice(start, end)).toString("utf8"); :: 1', // both edges already tested
  // LF-delimited lines or chunks assembled/streamed before strict decode.
  'core/src/adapters/stream/line-framer.ts :: this.#holdBytes(chunk.subarray(start, lf), false); :: 1',
  'core/src/adapters/stream/line-framer.ts :: if (start < chunk.length) this.#holdBytes(chunk.subarray(start), true); :: 1',
  'core/src/persistence/journal.ts :: return { start: cached.start, bytes: cached.bytes.subarray(0, end - cached.start) }; :: 1',
  'core/src/persistence/journal.ts :: pieces.push(chunk.subarray(newline + 1, last + 1)); :: 1',
  'core/src/persistence/project-closure-journal.ts :: try { value = JSON.parse(decodePersistenceUtf8(bytes.subarray(start, end))); } :: 2',
  'core/src/persistence/replay.ts :: parsed = JSON.parse(typeof line === "string" ? line : decodePersistenceUtf8(line)); :: 1',
  'core/src/persistence/replay.ts :: return { ok: true, records, tornTail: { text: line.toString(), byteOffset } }; :: 1', // whole torn row, not a fixed byte cut
  'core/src/persistence/closure-tail.ts :: pieces.push(chunk.subarray(index + 1, end)); :: 1',
  'core/src/persistence/closure-tail.ts :: pieces.push(chunk.subarray(0, end)); :: 1',
  'core/src/cli/commands/review-record.ts :: if (end > start) yield bytes.subarray(start, end); :: 1',
  // Bytes actually read/written, or binary inspection/identity checks; not text clips.
  'core/src/planning/store.ts :: bytes = bounded.subarray(0, bytesRead); :: 1',
  'core/src/workflow/plan-author-input.ts :: return buffer.subarray(0, size); :: 1',
  'core/src/workflow/protected-files.ts :: return bytes.subarray(0, count); :: 1',
  'core/src/persistence/status-store.ts :: owned.expected = Buffer.from(bytes.subarray(0, offset)); :: 1',
  'core/src/cli/commands/metrics-export.ts :: owned.expected = Buffer.from(bytes.subarray(0, offset)); :: 1',
  'core/src/registry/plan-admission.ts :: owned.expected = Buffer.from(bytes.subarray(0, offset)); :: 1',
  'core/src/git/protected-lock.ts :: hash.update(buffer.subarray(0, read)); :: 1',
  'core/src/workflow/visual-image.ts :: const body = bytes.subarray(offset + 8, offset + 8 + length); :: 1',
  'core/src/workflow/visual-image.ts :: if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) { :: 1',
  'core/src/workflow/visual-image.ts :: if (bytes.length >= PNG_SIGNATURE.length && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return pngFacts(bytes); :: 1',
  'core/src/workflow/visual-references.ts :: if (current.length >= expected.length || !expected.subarray(0, current.length).equals(current)) { :: 2',
] as const;

test("byte cuts before UTF-8 decoding and raw subarrays are classified", () => {
  assertRatchet(scanShape(byteCut), EXCEPTIONS);
});

test("UTF-8 cut fence refuses decode and raw subarray spellings and empty roots", t => {
  assertPlants(byteCut, [
    'decoder.decode(bytes.slice(0, budget));', 'decoder["decode"](bytes["slice"](0, 8));',
    'const { decode: read } = decoder; const prefix = bytes.slice(0, 8); read(prefix);',
    'Buffer.from(bytes.slice(0, 8)).toString("utf8");', 'bytes.slice(0, 8).toString();',
    'bytes.subarray(0, 8);', 'const cut = bytes.subarray; cut(0, 8);',
  ], ['decoder.decode(utf8Prefix(bytes, 8));', 'bytes.slice(0, 8).toString("hex");']);
  assertEmptyRoots(t, byteCut);
});
