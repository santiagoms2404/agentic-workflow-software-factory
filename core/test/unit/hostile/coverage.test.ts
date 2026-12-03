import assert from "node:assert/strict";
import { test } from "node:test";
import { repoRoot } from "../meta/_walk.ts";
import { APPLICATION_READOUT_WITNESSES, checkApplicationReadoutRefinements } from "./application-readouts.ts";
import { APPLICATION_REGISTRY_WITNESSES, checkApplicationRegistryRefinements } from "./application-registry.ts";
import { APPLICATION_VALUE_WITNESSES, checkApplicationValueRefinements } from "./application-values.ts";
import { DOCUMENT_WITNESSES } from "./document-witnesses.ts";
import { ENVELOPE_WITNESSES } from "./envelope-witnesses.ts";
import { assertInventory, SHARD_SITES, type Shard } from "./inventory.ts";
import { PERSISTENCE_WITNESSES } from "./persistence-witnesses.ts";
import { READOUT_WITNESSES } from "./readout-witnesses.ts";
import { RECORD_WITNESSES } from "./record-witnesses.ts";
import { RUN_CONTROL_WITNESSES } from "./run-control-witnesses.ts";
import { assertShardWitnesses, runAdapter, type Witness } from "./runner.ts";
import { scanSources } from "./source-sites.ts";
import { TRANSPORT_WITNESSES } from "./transport-witnesses.ts";
import { YAML_WITNESSES } from "./yaml-witnesses.ts";

const witnesses: Readonly<Record<Shard, readonly Witness[]>> = {
  T02: PERSISTENCE_WITNESSES,
  T03: RUN_CONTROL_WITNESSES,
  T04: TRANSPORT_WITNESSES,
  T05: READOUT_WITNESSES,
  T06: DOCUMENT_WITNESSES,
  T07: YAML_WITNESSES,
  T08: ENVELOPE_WITNESSES,
  T09: RECORD_WITNESSES,
  T10: [...APPLICATION_VALUE_WITNESSES, ...APPLICATION_REGISTRY_WITNESSES, ...APPLICATION_READOUT_WITNESSES],
  "saved-session": [],
};

function assertWitnessCoverage(table: typeof witnesses): void {
  // Iterate the inventory, not the supplied witness list, so an omitted shard fails.
  for (const shard of Object.keys(SHARD_SITES) as Shard[]) assertShardWitnesses(shard, table[shard]);
}

test("T10 every shipped parse and check site has an assignment and a witness", () => {
  // Budget S: bounded scan of shipped code, including T01's exact internal lines.
  // Pending behavior entries are still assigned and must keep their witnesses.
  assertInventory(scanSources(repoRoot()));
  assertWitnessCoverage(witnesses);
});

test("T10 global coverage refuses a removed application or earlier witness", () => {
  for (const shard of ["T10", "T02"] as const) {
    const [removed, ...remaining] = witnesses[shard];
    assert.ok(removed?.sites[0]);
    assert.throws(() => assertWitnessCoverage({ ...witnesses, [shard]: remaining }),
      error => error instanceof Error && error.message.includes(`${shard}: unwitnessed sites`) && error.message.includes(removed.sites[0]!));
  }
});

test("T10 application boundaries exercise their bounded hostile table and controls", async t => {
  for (const witness of witnesses.T10) await t.test(witness.boundary, () => runAdapter(witness));
});

test("T10 a structurally valid value must still meet its application context", () => {
  checkApplicationValueRefinements();
  checkApplicationRegistryRefinements();
  checkApplicationReadoutRefinements();
});
