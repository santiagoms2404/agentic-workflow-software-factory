import assert from "node:assert/strict";
import { test } from "node:test";
import { readPhaseFacts } from "../../../src/metrics/phase-facts.ts";
import { findingsOf } from "../../../src/metrics/route-arm-replays.ts";
import { routesForSession } from "../../../src/observability/queries.ts";
import { openDatabase } from "../../../src/observability/sqlite.ts";
import { OPUS_HIGH, SyntheticAttempt, phase, session, usage } from "../_metrics-journal.ts";
import { SHARD_SITES } from "./inventory.ts";
import { READOUT_WITNESSES } from "./readout-witnesses.ts";
import { assertShardWitnesses, runShard } from "./runner.ts";

test("T05 witnesses every readout decoder on the hostile table", () => runShard("T05", READOUT_WITNESSES));

test("T05 witness check refuses each unwitnessed readout site", () => {
  for (const site of SHARD_SITES.T05) {
    assert.throws(() => assertShardWitnesses("T05", READOUT_WITNESSES.filter(witness => !witness.sites.includes(site))),
      error => error instanceof Error && error.message.includes("unwitnessed sites") && error.message.includes(site));
  }
});

test("T05 absent or malformed route evidence does not gain provenance or an observed model", () => {
  // Budget H: one synthetic phase, one route payload, no journal or plan I/O.
  const db = openDatabase(":memory:");
  try {
    const id = "projection", phaseId = "phase-shift-review";
    const attempt = new SyntheticAttempt(session(id));
    attempt.phase(phase("shift-review", "reviewer"));
    attempt.project(db);
    assert.deepEqual(routesForSession(db, id), []);
    assert.equal(readPhaseFacts(db)[0]?.identity.resolvedModel, null);
    assert.equal(readPhaseFacts(db)[0]?.tokens.inputTokens, null, "no usage is not a measured zero");
    attempt.start(phaseId, "reviewer", "claude", "anthropic", "claude:opus", OPUS_HIGH);
    attempt.project(db);
    assert.deepEqual(routesForSession(db, id).map(row => row.route), [OPUS_HIGH]);
    const bad = JSON.stringify({ ...OPUS_HIGH, effective: { ...OPUS_HIGH.effective, effort: null } });
    db.prepare("UPDATE events SET payload_json = ? WHERE type = 'route_resolution'").run(bad);
    attempt.call(phaseId, "reviewer", "claude", "anthropic", "claude:opus", "opus", usage(1, 1, 0, 0, null));
    attempt.project(db);
    const pending = db.prepare("SELECT payload_json FROM events WHERE type = 'route_resolution'").get();
    assert.equal(pending?.payload_json, bad, "a provider result cannot complete an unusable pending route");
    assert.deepEqual(routesForSession(db, id), []);
    assert.equal(readPhaseFacts(db)[0]?.identity.resolvedModel, null);
  } finally { db.close(); }
});

test("T05 an explicitly empty findings list and missing findings stay distinct", () => {
  assert.deepEqual(findingsOf('{"findings":[]}'), []);
  assert.equal(findingsOf('{}'), null);
  assert.equal(findingsOf('{"findings":[{"file":"src/main.ts","line":1},null]}'), null);
});
