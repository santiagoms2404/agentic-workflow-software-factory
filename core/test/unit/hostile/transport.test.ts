import assert from "node:assert/strict";
import { test } from "node:test";
import { hostileBytes } from "./cases.ts";
import { SHARD_SITES } from "./inventory.ts";
import { assertShardWitnesses, runShard } from "./runner.ts";
import { checkJevWireRevalidation, recoverClaudeStream, TRANSPORT_WITNESSES } from "./transport-witnesses.ts";

test("T04 witnesses every transport decoder on the hostile table", () => runShard("T04", TRANSPORT_WITNESSES));

test("T04 witness check refuses each unwitnessed transport site", () => {
  for (const site of SHARD_SITES.T04) {
    assert.throws(() => assertShardWitnesses("T04", TRANSPORT_WITNESSES.filter(witness => !witness.sites.includes(site))),
      error => error instanceof Error && error.message.includes("unwitnessed sites") && error.message.includes(site));
  }
});

test("T04 bad UTF-8 cannot settle a run or swallow the next valid frame", async () => {
  assert.deepEqual(await recoverClaudeStream(hostileBytes("invalid-utf8")), {
    outcome: "accepted", value: 0, effects: ["run.started", "fixture", "non-json-output", "ok 🟢 �", "run.completed"],
  });
});

test("T04 Jev validates the serialized question before sending anything", checkJevWireRevalidation);
