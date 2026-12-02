import assert from "node:assert/strict";
import { test } from "node:test";
import { SHARD_SITES } from "./inventory.ts";
import { assertShardWitnesses, runShard } from "./runner.ts";
import { RUN_CONTROL_WITNESSES } from "./run-control-witnesses.ts";

test("T03 witnesses every run-control decoder on the hostile table", () => runShard("T03", RUN_CONTROL_WITNESSES));

test("T03 witness check refuses an unwitnessed run-control site", () => {
  for (const site of SHARD_SITES.T03) {
    assert.throws(() => assertShardWitnesses("T03", RUN_CONTROL_WITNESSES.filter(witness => !witness.sites.includes(site))),
      error => error instanceof Error && error.message.includes("unwitnessed sites") && error.message.includes(site));
  }
});
