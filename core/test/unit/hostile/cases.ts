import assert from "node:assert/strict";

// Budget H. Keep the original bytes here; framing and decoding belong to the
// adapter. Return a fresh copy so no adapter can change the next boundary's input.
export const MAX_CASE_BYTES = 2 * 1024;
export const MAX_CONTROL_BYTES = 16 * 1024;
export const MAX_SHARD_BOUNDARIES = 64;

function ownKey(key: "__proto__" | "constructor"): Buffer {
  const specimen = Object.defineProperty({}, key, { enumerable: true, value: { marker: true } });
  return Buffer.from(JSON.stringify(specimen));
}

const CASES = {
  "json-null": Buffer.from("null"),
  "own-proto": ownKey("__proto__"),
  "own-constructor": ownKey("constructor"),
  "dot-dot-name": Buffer.from('"..name"'),
  "split-surrogate": Buffer.from('"\\ud83d"'),
  crlf: Buffer.from("\r\n"),
  "invalid-utf8": Buffer.from([0x22, 0xc3, 0x28, 0x22]),
  "embedded-newline": Buffer.from('"first\nsecond"'),
  "empty-string": Buffer.from('""'),
  "unsafe-integer": Buffer.from("9007199254740993"),
} as const;

export type HostileCase = keyof typeof CASES;
export const HOSTILE_CASES: readonly HostileCase[] = Object.freeze(Object.keys(CASES) as HostileCase[]);

export function hostileBytes(name: HostileCase): Buffer {
  const bytes = CASES[name];
  assert.ok(bytes.length <= MAX_CASE_BYTES, `${name}: hostile input unavailable (over byte budget H)`);
  return Buffer.from(bytes);
}
