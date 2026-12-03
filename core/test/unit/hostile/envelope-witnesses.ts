import assert from "node:assert/strict";
import { parseEnvelope } from "../../../src/contracts/parse-envelope.ts";
import { ENVELOPE_SCHEMA_IDS, type EnvelopeSchemaId } from "../../../src/contracts/registry.ts";
import { HOSTILE_CASES, MAX_CASE_BYTES, MAX_CONTROL_BYTES, type HostileCase } from "./cases.ts";
import { ENVELOPE_FIXTURES, type EnvelopeFixture, type JsonPath } from "./envelope-fixtures.ts";
import { SHARD_SITES } from "./inventory.ts";
import type { Expectation, Observation, Witness } from "./runner.ts";

const effects: readonly unknown[] = []; // The parser produces a result and performs no I/O.
const slot = "T08-fixture-slot";
const slotJson = JSON.stringify(slot);
const ownKeys = { "own-proto": "__proto__", "own-constructor": "constructor" } as const;

function pointer(path: JsonPath): string {
  return path.map(part => `/${String(part)}`).join(""); // Fixture paths use only simple keys and indices.
}

function recordAt(value: unknown, path: JsonPath): Record<string | number, unknown> {
  for (const part of path) {
    assert.ok(value !== null && typeof value === "object" && Object.hasOwn(value, part), `missing fixture field ${pointer(path)}`);
    value = (value as Record<string | number, unknown>)[part];
  }
  assert.ok(value !== null && typeof value === "object", `not a fixture container: ${pointer(path)}`);
  return value as Record<string | number, unknown>;
}

function withField(control: unknown, path: JsonPath, value: unknown): unknown {
  const copy = structuredClone(control);
  const record = recordAt(copy, path.slice(0, -1));
  const field = path.at(-1)!;
  assert.ok(Object.hasOwn(record, field), `missing fixture field ${pointer(path)}`);
  record[field] = value;
  return copy;
}

/** Budget H: bound the composed text as bytes, not just the unframed specimen. */
function frame(...parts: readonly (string | Buffer)[]): Buffer {
  const count = parts.reduce((size, part) => size + (typeof part === "string" ? Buffer.byteLength(part) : part.length), 0);
  assert.ok(count <= MAX_CASE_BYTES, "envelope specimen unavailable (over byte budget H)");
  return Buffer.concat(parts.map(part => typeof part === "string" ? Buffer.from(part) : part), count);
}

function fill(template: unknown, marker: string, bytes: Buffer): Buffer {
  const text = JSON.stringify(template);
  const offset = text.indexOf(marker);
  assert.ok(offset >= 0 && offset === text.lastIndexOf(marker), "expected one envelope insertion slot");
  return frame(text.slice(0, offset), bytes, text.slice(offset + marker.length));
}

function ownKeyFrame(control: unknown, path: JsonPath, bytes: Buffer): Buffer {
  const copy = structuredClone(control);
  const record = recordAt(copy, path);
  assert.ok(!Array.isArray(record) && !Object.hasOwn(record, slot));
  record[slot] = null;
  // Use the exact own key/value from the shared table, never an object-literal setter.
  return fill(copy, `${slotJson}:null`, bytes.subarray(1, -1));
}

function observe(id: EnvelopeSchemaId, bytes: Buffer): Observation {
  // parseEnvelope accepts provider text, not bytes. Test Node's UTF-8 replacement
  // explicitly rather than claiming the string parser can recognize bad UTF-8.
  const output = parseEnvelope(bytes.toString("utf8"), id);
  if (output.valid) return { outcome: "accepted", value: output, effects };
  assert.ok(output.violations.length > 0, "refusal must retain its violation");
  const issue = output.violations[0]!;
  return { outcome: "refused", reason: `${issue.kind}${issue.path === "" ? "" : `:${issue.path}`}`, effects };
}

const unchanged = (payload: unknown): Witness["control"]["expect"] => ({
  outcome: "unchanged", value: { valid: true, extraction: "exact", payload }, effects,
});
const refused = (reason: string): Expectation => ({ outcome: "refused", reason, effects });

function table(entries: (name: HostileCase) => Expectation): Record<HostileCase, Expectation> {
  return Object.fromEntries(HOSTILE_CASES.map(name => [name, entries(name)])) as Record<HostileCase, Expectation>;
}

function rootExpectation(control: unknown, name: HostileCase): Expectation {
  switch (name) {
    case "own-proto": case "own-constructor": return refused(`schema-mismatch:/${ownKeys[name]}`);
    case "embedded-newline": return refused("not-json");
    case "crlf": return unchanged(control); // Legal root JSON whitespace, not part of the payload.
    default: return refused("not-an-object");
  }
}

function nestedExpectation(control: unknown, fixture: EnvelopeFixture, name: HostileCase): Expectation {
  const field = [...fixture.record, ...fixture.field];
  switch (name) {
    case "own-proto": case "own-constructor": return refused(`schema-mismatch:${pointer([...fixture.record, ownKeys[name]])}`);
    case "embedded-newline": return refused("not-json");
    case "unsafe-integer": return refused(`schema-mismatch:${pointer(fixture.count ?? field)}`);
    case "dot-dot-name": case "split-surrogate": case "crlf": case "invalid-utf8": {
      if (fixture.content === "restricted") return refused(`schema-mismatch:${pointer(field)}`);
      if (name === "invalid-utf8") return { ...unchanged(withField(control, field, "�(")),
        outcome: "normalized", name: "invalid UTF-8 replaced at the provider string boundary" };
      const text = { "dot-dot-name": "..name", "split-surrogate": "\ud83d", crlf: "first\r\nsecond" }[name];
      return unchanged(withField(control, field, text));
    }
    default: return refused(`schema-mismatch:${pointer(field)}`);
  }
}

function witness(id: EnvelopeSchemaId, location: "root" | "nested"): Witness {
  const fixture = ENVELOPE_FIXTURES[id];
  const payload = fixture.build();
  const text = JSON.stringify(payload);
  assert.ok(Buffer.byteLength(text) <= MAX_CONTROL_BYTES, `${id}: control unavailable (over byte budget H)`);
  const root = location === "root";
  return {
    boundary: `${id} ${location}`,
    sites: SHARD_SITES.T08,
    control: { bytes: Buffer.from(text), expect: unchanged(payload) },
    cases: table(name => root ? rootExpectation(payload, name) : nestedExpectation(payload, fixture, name)),
    exercise(bytes, name) {
      if (name === "control") return observe(id, bytes);
      if (name === "own-proto" || name === "own-constructor") return observe(id, ownKeyFrame(payload, root ? [] : fixture.record, bytes));
      if (root) return observe(id, name === "crlf" ? frame(text, bytes) : bytes);
      const field = (name === "unsafe-integer" ? fixture.count : undefined) ?? [...fixture.record, ...fixture.field];
      // CRLF inside a JSON string is escaped on the wire and decoded verbatim as content.
      const specimen = name === "crlf" ? frame(JSON.stringify(`first${bytes.toString("ascii")}second`)) : bytes;
      return observe(id, fill(withField(payload, field, slot), slotJson, specimen));
    },
  };
}

export const ENVELOPE_WITNESSES: readonly Witness[] = ENVELOPE_SCHEMA_IDS.flatMap(id => [witness(id, "root"), witness(id, "nested")]);
