import assert from "node:assert/strict";
import { test } from "node:test";
import { assertAttributionRecord } from "../../../src/contracts/attribution-record.ts";
import { assertCandidateSeed } from "../../../src/contracts/candidate-seed.ts";
import { assertClosureRecord } from "../../../src/contracts/closure-record.ts";
import { assertCommandDispatchIntent, assertCommandDispatchResult } from "../../../src/contracts/command-ledger.ts";
import { assertDriverPreflightRecord, assertPreflightRefusedRecord } from "../../../src/contracts/driver-preflight.ts";
import { assertHostValidationProgress } from "../../../src/contracts/host-validation.ts";
import { assertTurnBinding, assertTurnCheckpoint } from "../../../src/contracts/interrupted-turn.ts";
import { assertOwnerAmendment, assertOwnerAmendmentDelivery, sha256 } from "../../../src/contracts/owner-amendment.ts";
import { assertPhaseRecovery } from "../../../src/contracts/phase-recovery.ts";
import {
  assertProtectedCandidateAuthorization, assertProtectedCandidateBinding, assertProtectedConsumption, assertProtectedGrant,
} from "../../../src/contracts/protected-grant.ts";
import { assertProvingGroundItem } from "../../../src/contracts/proving-ground.ts";
import { ENVELOPE_SCHEMAS, RECORD_SCHEMAS } from "../../../src/contracts/registry.ts";
import { assertResumeInstruction } from "../../../src/contracts/resume-instruction.ts";
import { assertTicketSelection } from "../../../src/contracts/ticket-selection-record.ts";
import { selectedFrameIds } from "../../../src/contracts/visual-references.ts";
import { MAX_CASE_BYTES } from "./cases.ts";
import {
  authorizationTarget, candidateAuthorization, candidateBinding, compactTurnBinding, compactTurnCheckpoint, consumption,
  protectedGrant, sealed, visualBound, visualIndex,
} from "./record-context-fixtures.ts";
import {
  amendmentDelivery, candidateSeed, commandIntent, commandResult, deliveryTarget, DIGEST,
  ownerAmendments, phaseRecovery, RECORD_FIXTURES, reviewItem, validationProgress,
} from "./record-fixtures.ts";
import { RECORD_WITNESSES } from "./record-witnesses.ts";
import { assertShardWitnesses, runShard } from "./runner.ts";

test("T09 registered host records and explicit unregistered bindings run the root and nested hostile table", async () => {
  assert.deepEqual(Object.keys(RECORD_FIXTURES).sort(), Object.keys(RECORD_SCHEMAS).sort());
  const registered = new Set(Object.keys(RECORD_SCHEMAS));
  assert.deepEqual(RECORD_WITNESSES.map(({ boundary }) => boundary).filter(id => registered.has(id)).sort(), [...registered].sort());
  assert.ok(Object.keys(ENVELOPE_SCHEMAS).every(id => !registered.has(id)));
  await runShard("T09", RECORD_WITNESSES);
});

test("T09 witness check refuses removal of any host boundary", () => {
  for (const removed of RECORD_WITNESSES) {
    assert.throws(() => assertShardWitnesses("T09", RECORD_WITNESSES.filter(witness => witness !== removed)),
      /unwitnessed (?:sites|non-JSON\/YAML\/TypeBox boundaries)/u, removed.boundary);
  }
});

// Budget H: each refinement changes one field in a synthetic, otherwise valid
// record. Assert the post-schema reason, not merely that something threw.
function pair<T extends object>(check: (value: T) => void, good: T, changed: object, reason: RegExp): void {
  for (const value of [good, changed]) {
    assert.ok(Buffer.byteLength(JSON.stringify(value)) <= MAX_CASE_BYTES, "refinement specimen unavailable (over byte budget H)");
  }
  assert.doesNotThrow(() => check(good));
  assert.throws(() => check(changed as T), { message: reason });
}

test("T09 registered records enforce semantic refinements after shape validation", () => {
  const closure = RECORD_FIXTURES["awsf.closure-record/v1"]();
  pair(assertClosureRecord, closure, { ...closure, tickets: ["T02"] }, /^invalid closure record$/u);
  const selection = RECORD_FIXTURES["awsf.ticket-selection/v1"]();
  pair(assertTicketSelection, selection, { ...selection, selectionDigest: DIGEST }, /not a sealed/u);
  const item = reviewItem();
  pair(assertProvingGroundItem, item, { ...item, seed: { ...item.seed,
    expected: [{ ...item.seed.expected[0]!, lineStart: 3 }] } }, /ends at line 2, before it starts at 3/u);
  const preflight = RECORD_FIXTURES["awsf.driver-preflight/v1"]();
  pair(assertDriverPreflightRecord, preflight, { ...preflight, fields: preflight.fields.slice(1) }, /at \/fields: expected/u);
  pair(assertDriverPreflightRecord, preflight, { ...preflight, fields: [{ ...preflight.fields[0], kind: "attested" },
    ...preflight.fields.slice(1)] }, /suite is measured, not attested/u);
  const refused = RECORD_FIXTURES["awsf.preflight-refused/v1"]();
  pair(assertPreflightRefusedRecord, refused, { ...refused, field: null }, /field-failed requires field/u);
  const attribution = RECORD_FIXTURES["awsf.attribution/v2"]();
  const probe = ["[", "REDACTED", "]"].join("");
  pair(assertAttributionRecord, attribution, { ...attribution, trap: { ...attribution.trap, reason: probe } },
    /trap link rejected: credential-shaped data is never persisted/u);
});

test("T09 ledger and recovery assertions verify digests, phase frontiers and turn bindings", () => {
  const intent = commandIntent();
  pair(assertCommandDispatchIntent, intent, { ...intent, argv: ["other"] }, /argv disagrees with its digest/u);
  const result = commandResult();
  pair(assertCommandDispatchResult, result, { ...result, outputRef: null }, /retention disagrees with its outcome/u);
  for (const exitCode of [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]) {
    pair(assertCommandDispatchResult, { ...result, exitCode }, { ...result, exitCode: exitCode + Math.sign(exitCode) }, /result is invalid/u);
  }
  const seed = candidateSeed();
  pair(assertCandidateSeed, seed, { ...seed, target: { ...seed.target, sessionId: "other" } }, /amendment does not bind the seeded target/u);
  const progress = validationProgress();
  pair(assertHostValidationProgress, progress, { ...progress, stage: "gates" }, /stage disagrees with its recorded commit evidence/u);
  const recovery = phaseRecovery();
  pair(assertPhaseRecovery, recovery, { ...recovery, worktreeHeadSha: "c".repeat(40) }, /different pre-commit revision/u);
  const binding = compactTurnBinding();
  pair(assertTurnBinding, binding, { ...binding, lifecycle: "REVIEWING" }, /review lacks its original candidate or context binding/u);
  const checkpoint = compactTurnCheckpoint();
  pair(assertTurnCheckpoint, checkpoint, { ...checkpoint, output: { ...checkpoint.output, acceptedBytes: 1 } }, /checkpoint-invalid/u);
});

test("T09 amendment and protected evidence assertions bind to the supplied host facts", () => {
  const amendment = ownerAmendments.rescue();
  pair(assertOwnerAmendment, amendment, { ...amendment, textDigest: sha256("other") }, /owner amendment digest mismatch/u);
  const target = deliveryTarget();
  const delivery = amendmentDelivery(amendment);
  pair(value => assertOwnerAmendmentDelivery(value, amendment, target), delivery,
    { ...delivery, state: "acknowledged" }, /acknowledgement is unproved/u);
  const resume = { amendment: ownerAmendments.resume(), originalInputDigest: DIGEST, composedDigest: DIGEST };
  pair(assertResumeInstruction, resume, { ...resume, amendment: { ...resume.amendment, text: "Different instruction" } }, /owner amendment digest mismatch/u);
  const grant = protectedGrant();
  pair(assertProtectedGrant, grant, sealed({ ...grant, files: [{ ...grant.files[0]!, path: "../rules.md" }] }),
    /requires an exact normalized repository-relative file path/u);
  const used = consumption(grant);
  pair(value => assertProtectedConsumption(value, grant), used, { ...used, phaseKey: "other" }, /consumption binding mismatch/u);
  const bound = candidateBinding(grant, used);
  pair(value => assertProtectedCandidateBinding(value, grant, used), bound,
    sealed({ ...bound, deltas: [{ ...bound.deltas[0]!, afterMode: "100755" }] }), /delta exceeds its content-only grant/u);
  const auth = candidateAuthorization();
  pair(value => assertProtectedCandidateAuthorization(value, authorizationTarget()), auth,
    sealed({ ...auth, sessionId: "other" }), /authorization mismatch/u);
  const index = visualIndex();
  assert.deepEqual(selectedFrameIds(visualBound().selection, index, "demo"), ["frame-1"]);
  assert.throws(() => selectedFrameIds(visualBound().selection, index, "other"), /does not belong to this attempt's plan/u);
});
