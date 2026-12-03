import assert from "node:assert/strict";
import { HOSTILE_CASES, MAX_CONTROL_BYTES, MAX_SHARD_BOUNDARIES, hostileBytes, type HostileCase } from "./cases.ts";
import { SHARD_SITES, SHARD_UNSCANNED_BOUNDARIES, type Shard } from "./inventory.ts";

/** An adapter reports the production result and actions observed at its seam.
 * It must translate only known refusals; unexpected throws fail the runner. */
export type Observation = { readonly effects: readonly unknown[] } & (
  | { readonly outcome: "refused"; readonly reason: string }
  | { readonly outcome: "accepted"; readonly value: unknown }
);

type Accepted = { readonly effects: readonly unknown[]; readonly value: unknown } & (
  | { readonly outcome: "unchanged" }
  | { readonly outcome: "normalized"; readonly name: string }
);
export type Expectation = Accepted | Extract<Observation, { outcome: "refused" }>;

export interface Adapter {
  readonly boundary: string;
  readonly control: { readonly bytes: Uint8Array; readonly expect: Accepted };
  readonly cases: Readonly<Record<HostileCase, Expectation>>;
  readonly exercise: (bytes: Buffer, specimen: HostileCase | "control") => Observation | Promise<Observation>;
}

function check(actual: Observation, expected: Expectation, context: string): void {
  const label = expected.outcome === "normalized" ? `${context} (normalizes to ${expected.name})` : context;
  if (expected.outcome === "normalized") assert.ok(expected.name.trim(), `${context}: unnamed normalization`);
  if (expected.outcome === "refused") {
    assert.ok(actual.outcome === "refused", `${label}: expected refusal`);
    assert.equal(actual.reason, expected.reason, `${label}: refusal reason`);
  } else {
    assert.ok(actual.outcome === "accepted", `${label}: expected acceptance`);
    assert.deepStrictEqual(actual.value, expected.value, `${label}: accepted value`);
  }
  assert.deepStrictEqual(actual.effects, expected.effects, `${label}: side effects`);
}

/** Budget H: ten bounded byte specimens plus one bounded good control. */
export async function runAdapter(adapter: Adapter): Promise<void> {
  const { boundary, control, cases, exercise } = adapter;
  assert.ok(control.bytes.byteLength <= MAX_CONTROL_BYTES, `${boundary}: control unavailable (over byte budget H)`);
  assert.deepStrictEqual(Object.keys(cases).sort(), [...HOSTILE_CASES].sort(), `${boundary}: expected all ten cases`);
  check(await exercise(Buffer.from(control.bytes), "control"), control.expect, `${boundary} control`);
  for (const name of HOSTILE_CASES) {
    check(await exercise(hostileBytes(name), name), cases[name], `${boundary} ${name}`);
  }
}

export interface Witness extends Adapter {
  /** Exact inventory keys reached through this adapter's production seam. */
  readonly sites: readonly string[];
}

/** A shard opts in by registering a test that runs its witnesses here.
 * Pass the same adapter list to the global coverage assertion once T10 lands. */
export function assertShardWitnesses(shard: Shard, witnesses: readonly Witness[]): void {
  assert.ok(witnesses.length <= MAX_SHARD_BOUNDARIES, `${shard}: unavailable (over boundary budget H)`);
  const expected = new Set<string>(SHARD_SITES[shard]);
  const seen = new Set<string>();
  const boundaries = new Set<string>();
  for (const witness of witnesses) {
    assert.ok(witness.boundary.trim() && !boundaries.has(witness.boundary), `${shard}: repeated or unnamed boundary: ${witness.boundary}`);
    boundaries.add(witness.boundary);
    for (const site of witness.sites) {
      assert.ok(expected.has(site), `${shard}: witness has an unassigned site: ${site}`);
      seen.add(site);
    }
  }
  const unwitnessed = [...expected].filter(site => !seen.has(site));
  assert.deepStrictEqual(unwitnessed, [], `${shard}: unwitnessed sites\n${unwitnessed.join("\n")}`);
  const missing = (SHARD_UNSCANNED_BOUNDARIES[shard] ?? []).filter(boundary => !boundaries.has(boundary));
  assert.deepStrictEqual(missing, [], `${shard}: unwitnessed non-JSON/YAML/TypeBox boundaries\n${missing.join("\n")}`);
}

export async function runShard(shard: Shard, witnesses: readonly Witness[]): Promise<void> {
  assertShardWitnesses(shard, witnesses);
  for (const witness of witnesses) await runAdapter(witness);
}
