import assert from "node:assert/strict";
import { SHARD_SITES } from "./inventory.ts";
import { recordWitness, type RecordBinding } from "./record-adapter.ts";
import type { Witness } from "./runner.ts";

export type Binding = Omit<RecordBinding, "sites">;

/** A reuse points at an existing adapter that exercises this same production
 * seam, not just at a schema with the same name. Pin the expected call count. */
export function applicationSites(file: string, routine: string, count = 1) {
  const sites = SHARD_SITES.T10.filter(site => site.startsWith(`core/src/${file}.ts :: ${routine} :: `));
  assert.equal(sites.length, count, `${file}: ${routine} site count`);
  return sites;
}

export function applicationRecord(file: string, routine: string, bindings: Readonly<Record<string, Binding>>, count = 1): Witness {
  return { ...recordWitness(`${file}: ${routine}`, bindings), sites: applicationSites(file, routine, count) };
}

export function reuseApplication(witnesses: readonly Witness[], boundary: string, file: string, routine: string, count = 1): Witness {
  const matches = witnesses.filter(witness => witness.boundary === boundary);
  assert.equal(matches.length, 1, `missing or ambiguous production witness: ${boundary}`);
  return { ...matches[0]!, sites: applicationSites(file, routine, count) };
}
