import type { Static } from "@sinclair/typebox";
import type { ClosureRecord } from "../../../src/contracts/closure-record.ts";
import { decisionBodies } from "../../../src/contracts/decision-record.ts";
import { K1_FIELD_IDS, k1FieldKind, requestPathsDigest, requestTextDigest } from "../../../src/contracts/driver-preflight.ts";
import { createOwnerAmendment } from "../../../src/contracts/owner-amendment.ts";
import type { ProvingGroundItem, ReviewItem } from "../../../src/contracts/proving-ground.ts";
import type { RECORD_SCHEMAS } from "../../../src/contracts/registry.ts";
import { sealShiftManifest } from "../../../src/contracts/shift-selection-record.ts";
import { sealTicketSelection } from "../../../src/contracts/ticket-selection-record.ts";
import type { TrapLink } from "../../../src/contracts/attribution-record.ts";
import type { DoctorRow } from "../../../src/contracts/doctor-readout.ts";
import type { NextStep } from "../../../src/contracts/next-steps.ts";
import type { CommandDispatchIntent, CommandDispatchResult, CommandOccurrenceOpened } from "../../../src/contracts/command-ledger.ts";
import { argvDigest } from "../../../src/contracts/command-ledger.ts";
import type { HostCommitIntent, HostValidationProgress } from "../../../src/contracts/host-validation.ts";
import type { CandidateSeed } from "../../../src/contracts/candidate-seed.ts";
import type { OwnerAmendment, OwnerAmendmentDelivery, OwnerAmendmentDeliveryTarget } from "../../../src/contracts/owner-amendment.ts";
import { canonicalJson, sha256 } from "../../../src/contracts/owner-amendment.ts";
import type { PhaseRecovery } from "../../../src/contracts/phase-recovery.ts";
import type { SavedPhaseResult } from "../../../src/contracts/saved-phase-result.ts";

export const AT = "2026-12-03T00:00:00Z";
export const SHA = "a".repeat(40);
export const OTHER_SHA = "b".repeat(40);
export const DIGEST = sha256("T09 synthetic evidence");
export const ATTEMPT = { project: "demo", taskId: "T01", attempt: 1 } as const;
const taskSession = { ...ATTEMPT, sessionId: "session" };
const ticketRow = () => ({ id: "T01", path: "tickets/T01.md", digest: DIGEST });
export const trapLink = (): TrapLink => ({ kind: "none", because: "not-a-stop", reason: "Synthetic stop" });
const attribution = () => ({ ...ATTEMPT, cause: "unknown" as const, reason: "Synthetic cause", at: AT });
const doctorRow = (): DoctorRow => ({ status: "ok", detail: ["OK"] });
const nextStep = (): NextStep => ({ kind: "read", verb: "show", argv: ["awsf", "show", "T01"],
  who: "driver", interactive: false, spendsCalls: false, requires: [] });
const provingItem = () => ({ schema: "awsf.proving-ground-item/v1" as const, id: "seed", taskClass: "demo",
  role: "reviewer", baseSha: SHA, request: "Inspect a synthetic range" });
export const reviewItem = (): ReviewItem => ({ ...provingItem(), kind: "review",
  seed: { patch: "seed.diff", defectClass: "off-by-one", expected: [{ file: "example.ts", lineStart: 1, lineEnd: 2 }] } });
export const buildItem = (): Extract<ProvingGroundItem, { kind: "build" }> => ({ ...provingItem(),
  kind: "build", gates: ["unit"], acceptance: ["Unit passes"] });
export const lightClosure = (): ClosureRecord => ({ schema: "awsf.closure-record/v1", id: "close", plan: null,
  tickets: ["T01"], lightState: { path: "tickets/T01.md", ticket: "T01", oldValue: "todo", newValue: "done" },
  candidateSha: SHA, parentSha: SHA, commitSha: OTHER_SHA, rowsClosed: [], rowsLeftOpen: [], notClosable: [],
  blobs: [], at: AT });

/** Budget H: fresh, small controls, keyed and typed against the production record table. */
export const RECORD_FIXTURES: { readonly [K in keyof typeof RECORD_SCHEMAS]: () => Static<(typeof RECORD_SCHEMAS)[K]> } = {
  "awsf.plan-admission/v1": () => ({ schema: "awsf.plan-admission/v1", stem: "demo", baseSha: SHA, at: AT,
    files: ["demo.html", "demo-prompts.md", "T01.md", "T02.md"].map(path => ({ path, sha256: DIGEST })) }),
  "awsf.closure-record/v1": lightClosure,
  "awsf.shift-manifest/v1": () => sealShiftManifest({ plan: "demo", milestones: ["M1"], tickets: [ticketRow()] }),
  "awsf.ticket-selection/v1": () => sealTicketSelection({ plan: null, tickets: [ticketRow()] }),
  "awsf.attribution/v1": () => ({ schema: "awsf.attribution/v1", ...attribution() }),
  "awsf.attribution/v2": () => ({ schema: "awsf.attribution/v2", ...attribution(), trap: trapLink() }),
  "awsf.proving-ground-item/v1": reviewItem,
  "awsf.decision/v1": () => ({ schema: "awsf.decision/v1", ...ATTEMPT, id: "decision",
    caller: { kind: "tool", name: "inspect" }, questionSet: { id: "demo-question", version: 1 }, requestedModel: "example",
    outcome: "refused-by-switch", answers: null, usage: null, cost: { source: "unknown", amount: null }, elapsedMs: 0,
    attempts: 0, redacted: false, bodies: decisionBodies(null, null), at: AT }),
  "awsf.next/v1": () => ({ schema: "awsf.next/v1", ...ATTEMPT, revision: 0, state: "DRAFT", steps: [nextStep()],
    waits: [{ edge: "L1", to: "PREPARED", who: "host" }],
    unavailable: [{ edge: "L3", to: "CANCELLED", actors: ["human"], reason: "not-implemented", detail: "Demo" }] }),
  "awsf.traps/v1": () => ({ schema: "awsf.traps/v1", cut: AT,
    catalogue: { traps: 1, byTrap: [{ id: "TR-01", seeds: 1 }], noTraps: 0,
      byNoTrapKind: { fixed: 0, "after-spend": 0, owner: 0, unexplained: 0, "not-a-stop": 0 } },
    stops: { total: 0, linkedToTrap: [], linkedToNoTrap: [], missingTrap: [], unlinked: [] }, nextFreeTrapId: "TR-02", projects: [] }),
  "awsf.doctor/v1": () => ({ schema: "awsf.doctor/v1", healthy: true, rows: {
    existing: doctorRow(), jev: doctorRow(), storage: doctorRow(), executables: doctorRow(), providers: doctorRow(),
    quota: doctorRow(), coverage: doctorRow(), branches: doctorRow(), worktrees: doctorRow(), baseline: doctorRow(), markers: doctorRow(),
  }, lines: [] }),
  "awsf.driver-preflight/v1": () => ({ schema: "awsf.driver-preflight/v1", ...taskSession,
    baseSha: SHA, configDigest: DIGEST, requestDigest: requestTextDigest("Inspect"), where: [], read: [], consulted: [],
    fields: K1_FIELD_IDS.map(id => ({ id, kind: k1FieldKind(id), passed: true, reason: null })),
    suite: { source: "preflight-run", rows: [{ gateId: "unit", sha: SHA, gatesConfigDigest: DIGEST, passed: true, exitCode: 0 }] },
    protectedPlan: [{ path: "rules.md", phase: "build" }], at: AT }),
  "awsf.request-confirmation/v1": () => ({ schema: "awsf.request-confirmation/v1", ...ATTEMPT,
    requestDigest: requestTextDigest("Inspect"), pathsDigest: requestPathsDigest([], []), at: AT }),
  "awsf.preflight-refused/v1": () => ({ schema: "awsf.preflight-refused/v1", ...taskSession,
    refusal: "field-failed", field: "suite", reason: "Synthetic refusal", preflightAt: AT, at: AT }),
  "awsf.grant-refused/v1": () => ({ schema: "awsf.grant-refused/v1", ...taskSession, phase: "build",
    paths: ["rules.md"], grantId: null, boundary: "before-l4", callsSpent: 0, preflightAt: AT, reason: "No grant", at: AT }),
  "awsf.preview/v1": () => ({ schema: "awsf.preview/v1", posture: "service", form: "serve", visual: true,
    reason: "Inspect the demo", baseSha: SHA, candidateSha: OTHER_SHA, changedPaths: 1, visualPaths: ["example.ts"],
    recordedAt: AT, build: { argv: ["example"], bundle: "demo", files: 1 }, server: null }),
};

const dispatch = { dispatcherId: "production-run/measure-candidate", occurrenceKey: "gate-1" } as const;
export const commandOpened = (): CommandOccurrenceOpened => ({ schema: "awsf.command-occurrence-opened/v1", ...dispatch,
  protocolVersion: 1, openedAt: AT });
export const commandClosed = () => ({ schema: "awsf.command-occurrence-closed/v1" as const, ...dispatch,
  reason: "No further gates", closedAt: AT });
export function commandIntent(): CommandDispatchIntent {
  const argv = ["example"];
  return { schema: "awsf.command-dispatch-intent/v1", ...dispatch, intentId: "intent", gateId: "unit", origin: "phase-dispatch",
    phaseKey: "test", phaseOrdinal: 1, round: 0, attempt: 1, sessionId: "session", argv, argvDigest: argvDigest(argv),
    cwd: ".", worktreeRealPath: ".", timeoutMs: 100, maxOutputBytes: 128, gateConfigDigest: DIGEST, gatesConfigDigest: DIGEST,
    candidateSha: SHA, headBefore: SHA, cleanBefore: true, dispatchedAt: AT };
}
export const commandResult = (): CommandDispatchResult => ({ schema: "awsf.command-dispatch-result/v1", intentId: "intent",
  outcome: "exited", exitCode: 0, durationMs: 1, outputRef: "unit.log", outputBytes: 1, outputDigest: DIGEST,
  headAfter: SHA, cleanAfter: true, descendantQuiescence: "unproved", settledAt: AT });

const phase = { phaseKey: "build", ordinal: 1, round: 0, runId: "run" } as const;
export const commitIntent = (): HostCommitIntent => ({ ...phase, intentId: "commit", parentSha: SHA, message: "demo",
  author: "owner", committer: "owner", changedPaths: ["example.ts"], committedPaths: ["example.ts"], contentDigest: DIGEST, treeDigest: DIGEST });
export const validationProgress = (): HostValidationProgress => ({ schema: "awsf.host-validation/v1", ...phase,
  envelopeId: "envelope", envelopeDigest: DIGEST, resultCheckpointId: "result", stage: "verify-candidate",
  commitIntent: commitIntent(), commitResult: { intentId: "commit", commitSha: OTHER_SHA, treeDigest: DIGEST }, protectedConsumptionId: null });
export const savedResult = (): SavedPhaseResult => ({ ...phase, envelopeId: "envelope", envelopeDigest: DIGEST,
  worktreeDigest: DIGEST, before: {}, sandboxBadge: "os-enforced",
  reservation: { id: "reservation", cost: 1, kind: "single", edge: "L4", attempt: 1, state: "spent", spent: 1 },
  model: { adapter: "example", provider: "example", requestedModel: "demo", contextWindow: null,
    supportsThinking: false, supportsTools: false, supportsImages: false, continuity: "none", usageAuthority: "none", costAuthority: "unavailable" },
});
export const phaseRecovery = (): PhaseRecovery => ({ schema: "awsf.phase-recovery/v1", id: "checkpoint", sessionId: "session",
  kind: "validating", pending: savedResult(), validation: { ...validationProgress(), stage: "commit", commitResult: null },
  workflowId: "build", bindingDigest: DIGEST,
  prefix: [], repository: "repo", worktree: "worktree", commonGitDir: "git", integrationBaseSha: SHA, worktreeHeadSha: SHA,
  budgetDigest: DIGEST, quota: null, createdAt: AT });
export const quotaPause = (): PhaseRecovery => ({ schema: "awsf.phase-recovery/v1", id: "checkpoint", sessionId: "session",
  kind: "quota-pause", workflowId: "build", bindingDigest: DIGEST,
  prefix: [{ phaseKey: "build", ordinal: 1, envelopeId: "envelope", envelopeDigest: DIGEST, round: 0, candidateSha: SHA }],
  repository: "repo", worktree: "worktree", commonGitDir: "git", integrationBaseSha: SHA, worktreeHeadSha: SHA,
  budgetDigest: DIGEST, quota: { adapterId: "example", provider: "example", scope: "user", minutes: 1, threshold: 2,
    observedAt: AT, readoutDigest: DIGEST }, createdAt: AT });

const commonBinding = { ...taskSession, authorizationId: "authorization", operationId: "operation", phaseKey: "build",
  phaseOrdinal: 1, originalRequestDigest: DIGEST, originalPromptBundleDigest: DIGEST } as const;
const amendmentInput = { id: "amendment", text: "Inspect the demo", confirmedAt: AT };
const reentry = { anchorId: "anchor", anchorRevision: 1, correctionRound: 0, priorAmendmentDigest: null } as const;

export const ownerAmendments = {
  seed: () => createOwnerAmendment({ ...amendmentInput, binding: { ...commonBinding, entry: "seed", anchorId: null, logicalTurnId: null,
    correctionRound: 0, priorAmendmentDigest: null, deliveryFrontier: "first-builder-input" } }),
  resume: () => createOwnerAmendment({ ...amendmentInput, binding: { ...commonBinding, ...reentry, entry: "resume", logicalTurnId: null,
    deliveryFrontier: "next-phase-input" } }),
  rescue: () => createOwnerAmendment({ ...amendmentInput, binding: { ...commonBinding, ...reentry, entry: "rescue", logicalTurnId: "turn",
    reconnectGeneration: 1, inputFrontierDigest: DIGEST, deliveryFrontier: "original-turn-input" } }),
  rework: () => createOwnerAmendment({ ...amendmentInput, binding: { ...commonBinding, ...reentry, entry: "rework", logicalTurnId: "turn",
    candidateSha: OTHER_SHA, defectDigest: DIGEST, ownerReentry: 1, deliveryFrontier: "rework-input" } }),
};
export const deliveryTarget = (): OwnerAmendmentDeliveryTarget => ({ operationId: "operation", logicalTurnId: "turn",
  originalInputDigest: DIGEST, composedDigest: DIGEST });
export function amendmentDelivery(amendment: OwnerAmendment = ownerAmendments.rescue()): OwnerAmendmentDelivery {
  return { schema: "awsf.owner-amendment-delivery/v1", amendmentId: amendment.id, amendmentDigest: amendment.digest,
    bindingDigest: sha256(canonicalJson(amendment.binding)), ...deliveryTarget(), state: "intent", providerAcknowledgementDigest: null };
}
export const candidateSeed = (): CandidateSeed => ({ schema: "awsf.candidate-seed/v1", authorizationId: "authorization", confirmedAt: AT,
  source: { ...ATTEMPT, sessionId: "prior", revision: 1, journalDigest: DIGEST, lifecycle: "BLOCKED" },
  target: { ...taskSession, taskId: "T02" }, integrationBaseSha: SHA, seedCandidateSha: OTHER_SHA, configDigest: DIGEST,
  requestDigest: DIGEST, workflow: "build", builderPhaseKey: "build", builderPhaseOrdinal: 1, builderPromptBundleDigest: DIGEST,
  ownerAmendment: createOwnerAmendment({ ...amendmentInput, binding: { ...ownerAmendments.seed().binding, taskId: "T02", operationId: "authorization" } }),
});
