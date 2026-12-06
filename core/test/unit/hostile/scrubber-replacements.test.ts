import assert from "node:assert/strict";
import { test } from "node:test";
import { CREDENTIAL_PATTERNS, globalCredentialPattern, REDACTED_VALUE } from "../../../../dashboard/shared/credential-patterns.ts";
import { BasicCredentialPattern, scrubCredentialsCandidate } from "./scrubber-replacements.ts";

// Freeze this one pattern as the oracle so the witness stays live after G04-1.
const LEGACY_BASIC = /\bBasic\s+(?:[A-Za-z0-9+/]{12,}={1,2}|(?=.*[0-9+/])[A-Za-z0-9+/]{12,}={0,2}|[A-Za-z0-9+/]{20,}={0,2})/;
const shipped = CREDENTIAL_PATTERNS.find(pattern => pattern.source.startsWith("\\bBasic"));

function hits(pattern: RegExp, input: string): readonly [number, string][] {
  const results: [number, string][] = [];
  for (let match = pattern.exec(input); match !== null; match = pattern.exec(input)) results.push([match.index, match[0]]);
  return results;
}

test("Basic candidate matches today's exact ranges and replacements on generated inputs", () => {
  assert.ok(shipped);
  const original = globalCredentialPattern(LEGACY_BASIC);
  const active = globalCredentialPattern(shipped);
  const candidate = new BasicCredentialPattern("g");
  for (const framing of ["", "x", "x ", "_", "-", "😀 "]) {
    for (const space of [" ", "\t", " \n ", "\r\n", "\u2028", ""]) {
      for (const size of [0, 1, 11, 12, 13, 19, 20, 21]) {
        for (const suffix of ["", "=", "==", "===", "!", "! 7", "\n7", "\r7", "\u20287", "\u20297", "/", "+", " x Basic "]) {
          const input = [framing, "Basic", space, "a".repeat(size), suffix, "\n", "Basic", " ", "a".repeat(12), " +"].join("");
          const expected = hits(original, input);
          assert.deepEqual(hits(candidate, input), expected, JSON.stringify(input));
          assert.deepEqual(hits(active, input), expected, JSON.stringify(input));
          assert.deepEqual([...input.matchAll(candidate)].map(match => [match.index, match[0]]), expected);
          assert.equal(input.replace(candidate, REDACTED_VALUE), input.replace(original, REDACTED_VALUE));
          assert.equal(new BasicCredentialPattern().test(input), LEGACY_BASIC.test(input));
        }
      }
    }
  }
});

test("Basic candidate meets the cost ratio and the old pattern does not", t => {
  assert.ok(shipped);
  const legacy = shipped.source === LEGACY_BASIC.source ? shipped : LEGACY_BASIC;
  // Fixed in-memory inputs, each at most 64 KiB. Legacy gets five 64 KiB passes.
  const nearMisses = (size: number) => {
    const unit = ["Basic", " ", "a".repeat(12), "!"].join("");
    return unit.repeat(Math.floor(size / unit.length)).padEnd(size, "!");
  };
  const small = nearMisses(16 * 1024);
  const large = nearMisses(64 * 1024);
  const candidate = new BasicCredentialPattern();
  const sample = (pattern: RegExp, input: string, runs: number): number => {
    const start = performance.now();
    for (let run = 0; run < runs; run += 1) assert.equal(pattern.test(input), false);
    return (performance.now() - start) / runs;
  };
  const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
  sample(candidate, small, 16);
  // Four times the runs at a quarter of the size, so neither sample is shorter than one scheduler slice.
  const batches = Array.from({ length: 7 }, () => [sample(candidate, small, 48), sample(candidate, large, 12)] as const);
  const newRatio = median(batches.map(([, largeSample]) => largeSample)) / median(batches.map(([smallSample]) => smallSample));
  // Interleave the sizes so a lasting load slows both alike; the medians drop brief stalls.
  sample(legacy, small, 1);
  const legacyBatches = Array.from({ length: 5 }, () => [sample(legacy, small, 3), sample(legacy, large, 1)] as const);
  const oldRatio = median(legacyBatches.map(([, largeSample]) => largeSample)) / median(legacyBatches.map(([smallSample]) => smallSample));
  t.diagnostic(`64 KiB / 16 KiB: candidate ${newRatio.toFixed(2)}, legacy ${oldRatio.toFixed(2)}`);
  assert.ok(newRatio < 8, "candidate must stay under the cost ratio");
  assert.ok(oldRatio >= 8, "the same cost ratio must refuse the legacy pattern");
});

test("scrubber candidate keeps own keys, sharing and cycles without invoking a setter", () => {
  const put = (key: string, value: unknown) => Object.defineProperty(input, key, { value, enumerable: true });
  const input: Record<string, unknown> = {};
  const child = { password: "private", visible: "hello" };
  put("__proto__", child);
  put("constructor", child);
  put("self", input);
  put("nested", [input, child]);
  put("omit", "omitted");
  const out = scrubCredentialsCandidate(input, key => key === "omit");
  assert.notEqual(out, input);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(Object.getPrototypeOf(input), Object.prototype);
  assert.equal(Object.hasOwn(out, "__proto__"), true);
  assert.equal(Object.hasOwn(out, "constructor"), true);
  assert.equal(Object.hasOwn(out, "omit"), false);
  assert.equal(out["self"], out);
  assert.equal(out["__proto__"], out["constructor"]);
  assert.deepEqual(out["__proto__"], { password: REDACTED_VALUE, visible: "hello" });
  assert.equal((out["nested"] as unknown[])[0], out);
  assert.equal((out["nested"] as unknown[])[1], out["__proto__"]);
  assert.equal(child.password, "private");
});
