import assert from "node:assert/strict";
import { test } from "node:test";
import { HOSTILE_CASES, MAX_CONTROL_BYTES, MAX_SHARD_BOUNDARIES, hostileBytes, type HostileCase } from "./cases.ts";
import { SHARD_SITES } from "./inventory.ts";
import { assertShardWitnesses, runAdapter, type Adapter, type Expectation } from "./runner.ts";

function fixture(): Adapter {
  const unchanged = (name: HostileCase): Expectation => ({ outcome: "unchanged", value: hostileBytes(name), effects: [] });
  return {
    boundary: "runner control",
    control: { bytes: Buffer.from("good"), expect: { outcome: "unchanged", value: Buffer.from("good"), effects: ["routed"] } },
    cases: {
      "json-null": { outcome: "refused", reason: "null", effects: [] },
      "own-proto": unchanged("own-proto"),
      "own-constructor": unchanged("own-constructor"),
      "dot-dot-name": unchanged("dot-dot-name"),
      "split-surrogate": unchanged("split-surrogate"),
      crlf: { outcome: "normalized", name: "LF", value: Buffer.from("\n"), effects: [] },
      "invalid-utf8": unchanged("invalid-utf8"),
      "embedded-newline": unchanged("embedded-newline"),
      "empty-string": unchanged("empty-string"),
      "unsafe-integer": unchanged("unsafe-integer"),
    },
    exercise: async bytes => {
      if (bytes.equals(Buffer.from("good"))) return { outcome: "accepted", value: bytes, effects: ["routed"] };
      if (bytes.equals(Buffer.from("null"))) return { outcome: "refused", reason: "null", effects: [] };
      return { outcome: "accepted", value: bytes.equals(Buffer.from("\r\n")) ? Buffer.from("\n") : bytes, effects: [] };
    },
  };
}

test("the hostile case table keeps the original bytes and the two deliberate own keys", () => {
  assert.equal(new Set(HOSTILE_CASES).size, 10);
  for (const [name, key] of [["own-proto", "__proto__"], ["own-constructor", "constructor"]] as const) {
    const parsed: unknown = JSON.parse(hostileBytes(name).toString("utf8"));
    assert.ok(typeof parsed === "object" && parsed !== null);
    assert.ok(Object.hasOwn(parsed, key));
    assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
  }
  assert.deepEqual(hostileBytes("invalid-utf8"), Buffer.from([0x22, 0xc3, 0x28, 0x22]));
  assert.equal(hostileBytes("embedded-newline").includes(0x0a), true);
  hostileBytes("crlf").fill(0);
  assert.deepEqual(hostileBytes("crlf"), Buffer.from([0x0d, 0x0a]));
});

test("the hostile runner sends the good control and every distinct case", async () => {
  const adapter = fixture();
  const seen: string[] = [];
  await runAdapter({ ...adapter, exercise: (bytes, name) => {
    seen.push(name);
    return adapter.exercise(bytes, name);
  } });
  assert.deepEqual(seen, ["control", ...HOSTILE_CASES]);
});

test("the hostile runner fails adapters that refuse or accept everything", async () => {
  const adapter = fixture();
  await assert.rejects(runAdapter({ ...adapter, exercise: () => ({ outcome: "refused", reason: "null", effects: [] }) }),
    /control: expected acceptance/u);
  await assert.rejects(runAdapter({ ...adapter, exercise: (bytes, name) => name === "control"
    ? adapter.exercise(bytes, name) : { outcome: "accepted", value: bytes, effects: [] } }), /json-null: expected refusal/u);
});

test("the hostile runner pins named values and effects even on refusal", async () => {
  const adapter = fixture();
  await assert.rejects(runAdapter({ ...adapter, exercise: (bytes, name) => name === "crlf"
    ? { outcome: "accepted", value: bytes, effects: [] } : adapter.exercise(bytes, name) }), /normalizes to LF.*accepted value/u);
  await assert.rejects(runAdapter({ ...adapter, exercise: (bytes, name) => name === "json-null"
    ? { outcome: "refused", reason: "null", effects: ["routed"] } : adapter.exercise(bytes, name) }), /json-null: side effects/u);
});

test("the hostile runner refuses an oversized control or an incomplete outcome table before exercise", async () => {
  const adapter = fixture();
  const { "json-null": _absent, ...cases } = adapter.cases;
  const seen: string[] = [];
  const exercise: Adapter["exercise"] = (bytes, name) => {
    seen.push(name);
    return adapter.exercise(bytes, name);
  };
  await assert.rejects(runAdapter({ ...adapter, exercise, cases: cases as Adapter["cases"] }), /expected all ten cases/u);
  await assert.rejects(runAdapter({ ...adapter, exercise, control: { ...adapter.control, bytes: Buffer.alloc(MAX_CONTROL_BYTES + 1) } }), /over byte budget H/u);
  assert.deepEqual(seen, []);
});

test("an opted-in shard refuses missing and foreign witnesses and enforces its boundary budget", () => {
  const witness = { ...fixture(), sites: SHARD_SITES.T08 };
  assert.doesNotThrow(() => assertShardWitnesses("T08", [witness]));
  assert.throws(() => assertShardWitnesses("T08", []), /unwitnessed sites/u);
  assert.throws(() => assertShardWitnesses("T08", [{ ...witness, sites: SHARD_SITES.T02 }]), /unassigned site/u);
  assert.throws(() => assertShardWitnesses("T08", Array.from({ length: MAX_SHARD_BOUNDARIES + 1 }, () => witness)), /over boundary budget H/u);
});
