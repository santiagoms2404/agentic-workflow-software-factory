import { Type } from "@sinclair/typebox";
import { assertAttributionRecord, assertTrapLink } from "../../../src/contracts/attribution-record.ts";
import { CandidateAdoptionEvidenceSchema } from "../../../src/contracts/candidate-adoption.ts";
import { assertCandidateSeed } from "../../../src/contracts/candidate-seed.ts";
import { assertClosureRecord } from "../../../src/contracts/closure-record.ts";
import {
  assertCommandDispatchIntent, assertCommandDispatchResult, assertCommandOccurrenceClosed, assertCommandOccurrenceOpened,
} from "../../../src/contracts/command-ledger.ts";
import { assertDecisionRecord } from "../../../src/contracts/decision-record.ts";
import { assertDoctorReadout } from "../../../src/contracts/doctor-readout.ts";
import {
  assertDriverPreflightRecord, assertGrantRefusedRecord, assertPreflightRefusedRecord, assertRequestConfirmationRecord,
} from "../../../src/contracts/driver-preflight.ts";
import { assertHostValidationProgress } from "../../../src/contracts/host-validation.ts";
import {
  assertTurnBinding, assertTurnCheckpoint, ToolCheckpointSchema, TurnCapabilityKeySchema, TurnCheckpointReferenceSchema,
} from "../../../src/contracts/interrupted-turn.ts";
import { assertNextSteps } from "../../../src/contracts/next-steps.ts";
import { NormalizedEventSchema } from "../../../src/contracts/normalized-events.ts";
import {
  assertOwnerAmendment, assertOwnerAmendmentDelivery, type OwnerAmendmentDeliveryTarget,
} from "../../../src/contracts/owner-amendment.ts";
import { assertPhaseRecovery } from "../../../src/contracts/phase-recovery.ts";
import { assertPlanAdmissionRecord, PlanAdmissionTicketSchema } from "../../../src/contracts/plan-admission.ts";
import {
  assertProtectedCandidateAuthorization, assertProtectedCandidateBinding, assertProtectedConsumption, assertProtectedGrant,
} from "../../../src/contracts/protected-grant.ts";
import { assertProvingGroundItem, assertReplayRecord } from "../../../src/contracts/proving-ground.ts";
import { PublishedAttemptStatusSchema, PublishResultSchema } from "../../../src/contracts/publish-output.ts";
import { ENVELOPE_SCHEMAS, ENVELOPE_SCHEMA_IDS, RECORD_SCHEMAS, type EnvelopeSchemaId } from "../../../src/contracts/registry.ts";
import { assertResumeInstruction } from "../../../src/contracts/resume-instruction.ts";
import { StoredEnvelopeSchema, wrapEnvelope } from "../../../src/contracts/stored-envelope.ts";
import { assertTicketSelection, type TicketSelection } from "../../../src/contracts/ticket-selection-record.ts";
import { TicketSchema } from "../../../src/contracts/ticket.ts";
import { assertTrapsReadout } from "../../../src/contracts/traps-readout.ts";
import {
  VisualObservationSchema, VisualReferenceBindingSchema, VisualReferenceDigestsSchema, VisualReferenceIndexSchema, VisualReferencesBoundSchema,
} from "../../../src/contracts/visual-references.ts";
import { toolCheckpoint } from "../../fixtures/interrupted-turn.ts";
import { ENVELOPE_FIXTURES } from "./envelope-fixtures.ts";
import { recordWitness, shape, type RecordBinding } from "./record-adapter.ts";
import {
  adoption, authorizationTarget, candidateAuthorization, candidateBinding, compactTurnBinding, compactTurnCheckpoint, consumption,
  NORMALIZED_FIXTURES, protectedGrant,
  visualBinding, visualBound, visualDigests, visualIndex, visualObservation,
} from "./record-context-fixtures.ts";
import {
  amendmentDelivery, AT, buildItem, candidateSeed, commandClosed, commandIntent, commandOpened, commandResult, deliveryTarget,
  DIGEST, ownerAmendments, phaseRecovery, quotaPause, RECORD_FIXTURES, SHA, trapLink, validationProgress,
} from "./record-fixtures.ts";

type RecordId = keyof typeof RECORD_SCHEMAS;
type BoundCheck = Omit<RecordBinding, "build">;
const f = RECORD_FIXTURES;

// This is a separate key table from the wire-envelope witnesses. The site keys
// name the exact production checks, not a substitute Value.Check in the test.
const registered: { readonly [K in RecordId]: BoundCheck } = {
  "awsf.plan-admission/v1": { field: ["files", 0, "sha256"], check: assertPlanAdmissionRecord, refusal: /^invalid plan admission record$/u,
    sites: ["core/src/contracts/plan-admission.ts :: assertPlanAdmissionRecord :: Value.Check(PlanAdmissionRecordSchema, value)"] },
  "awsf.closure-record/v1": { field: ["lightState", "newValue"], check: assertClosureRecord, refusal: /^invalid closure record$/u,
    sites: ["core/src/contracts/closure-record.ts :: assertClosureRecord :: Value.Check(ClosureRecordSchema, value)"] },
  "awsf.shift-manifest/v1": shape(f["awsf.shift-manifest/v1"], ["tickets", 0, "path"], RECORD_SCHEMAS["awsf.shift-manifest/v1"]),
  "awsf.ticket-selection/v1": { field: ["tickets", 0, "digest"], check: value => assertTicketSelection(value as TicketSelection),
    refusal: /^ticket selection is not a sealed awsf\.ticket-selection\/v1$/u,
    sites: ["core/src/contracts/ticket-selection-record.ts :: assertTicketSelection :: Value.Check(TicketSelectionSchema, record)"] },
  "awsf.attribution/v1": { field: ["cause"], check: assertAttributionRecord, refusal: /^invalid attribution record/u,
    sites: ["core/src/contracts/attribution-record.ts :: assertAttributionRecord :: Value.Check(schema, value)"] },
  "awsf.attribution/v2": { field: ["trap", "because"], check: assertAttributionRecord, refusal: /^invalid attribution record/u,
    sites: ["core/src/contracts/attribution-record.ts :: assertAttributionRecord :: Value.Check(schema, value)"] },
  "awsf.proving-ground-item/v1": { field: ["seed", "expected", 0, "file"], check: assertProvingGroundItem,
    refusal: /^invalid awsf\.proving-ground-item\/v1 item/u,
    text: ["dot-dot-name", "split-surrogate", "crlf", "embedded-newline", "invalid-utf8"],
    sites: ["core/src/contracts/proving-ground.ts :: assertProvingGroundItem :: Value.Check(schema, value)"] },
  "awsf.decision/v1": { field: ["questionSet", "id"], check: assertDecisionRecord, refusal: /^invalid awsf\.decision\/v1 record/u,
    sites: ["core/src/contracts/decision-record.ts :: assertDecisionRecord :: Value.Check(DecisionRecordSchema, value)"] },
  "awsf.next/v1": { field: ["steps", 0, "who"], check: assertNextSteps, refusal: /^invalid awsf\.next\/v1 record/u,
    sites: ["core/src/contracts/next-steps.ts :: assertNextSteps :: Value.Check(NextStepsSchema, value)"] },
  "awsf.traps/v1": { field: ["catalogue", "byTrap", 0, "id"], check: assertTrapsReadout, refusal: /^invalid awsf\.traps\/v1 readout/u,
    sites: ["core/src/contracts/traps-readout.ts :: assertTrapsReadout :: Value.Check(TrapsReadoutSchema, value)"] },
  "awsf.doctor/v1": { field: ["rows", "existing", "status"], check: assertDoctorReadout, refusal: /^invalid awsf\.doctor\/v1 readout$/u,
    sites: ["core/src/contracts/doctor-readout.ts :: assertDoctorReadout :: Value.Check(DoctorReadoutSchema, value)"] },
  "awsf.driver-preflight/v1": { field: ["fields", 0, "id"], check: assertDriverPreflightRecord,
    refusal: /^invalid awsf\.driver-preflight\/v1 record/u,
    sites: ["core/src/contracts/driver-preflight.ts :: assertDriverPreflightRecord :: Value.Check(DriverPreflightRecordSchema, value)"] },
  "awsf.request-confirmation/v1": { field: ["pathsDigest"], check: assertRequestConfirmationRecord,
    refusal: /^invalid awsf\.request-confirmation\/v1 record/u,
    sites: ["core/src/contracts/driver-preflight.ts :: assertRequestConfirmationRecord :: Value.Check(RequestConfirmationRecordSchema, value)"] },
  "awsf.preflight-refused/v1": { field: ["field"], check: assertPreflightRefusedRecord,
    refusal: /^invalid awsf\.preflight-refused\/v1 record/u,
    sites: ["core/src/contracts/driver-preflight.ts :: assertPreflightRefusedRecord :: Value.Check(PreflightRefusedRecordSchema, value)"] },
  "awsf.grant-refused/v1": { field: ["boundary"], check: assertGrantRefusedRecord, refusal: /^invalid awsf\.grant-refused\/v1 record/u,
    sites: ["core/src/contracts/driver-preflight.ts :: assertGrantRefusedRecord :: Value.Check(GrantRefusedRecordSchema, value)"] },
  "awsf.preview/v1": shape(f["awsf.preview/v1"], ["build", "argv", 0], RECORD_SCHEMAS["awsf.preview/v1"],
    { text: ["dot-dot-name", "split-surrogate", "crlf", "embedded-newline", "invalid-utf8"] }),
};

// Embedded schemas run in the wrapper that actually instantiates them.
const embedded: Partial<Record<RecordId, Readonly<Record<string, RecordBinding["field"]>>>> = {
  "awsf.proving-ground-item/v1": { SeededDefect: ["seed", "defectClass"] },
  "awsf.next/v1": { NextWait: ["waits", 0, "who"], UnavailableEdge: ["unavailable", 0, "reason"] },
  "awsf.driver-preflight/v1": {
    PreflightSuite: ["suite", "source"], SuiteGateRow: ["suite", "rows", 0, "sha"], ProtectedPlanEntry: ["protectedPlan", 0, "phase"],
  },
};
const records = (Object.keys(registered) as RecordId[]).map(id => {
  const primary = { ...registered[id], build: f[id] };
  const wrappers = Object.fromEntries(Object.entries(embedded[id] ?? {}).map(([name, field]) => [name, { ...primary, field,
    text: name === "ProtectedPlanEntry" ? ["dot-dot-name", "split-surrogate", "crlf", "embedded-newline", "invalid-utf8"] : [],
  } satisfies RecordBinding]));
  return recordWitness(id, { [id]: primary, ...wrappers });
});
const grant = protectedGrant();
const used = consumption(grant);
const amendment = ownerAmendments.rescue();
const hostProgress: RecordBinding = { build: validationProgress, field: ["commitResult", "treeDigest"], check: assertHostValidationProgress,
  refusal: /^host validation progress is invalid$/u,
  sites: ["core/src/contracts/host-validation.ts :: assertHostValidationProgress :: Value.Check(HostValidationProgressSchema, value)"] };
const recovery: RecordBinding = { build: phaseRecovery, field: ["pending", "model", "continuity"], check: assertPhaseRecovery,
  refusal: /^recovery checkpoint is invalid$/u,
  sites: ["core/src/contracts/phase-recovery.ts :: assertPhaseRecovery :: Value.Check(PhaseRecoverySchema, value)"] };
const grantBinding: RecordBinding = { build: protectedGrant, field: ["files", 0, "parents", 0, "inode"], check: assertProtectedGrant,
  refusal: /^invalid protected grant schema$/u,
  sites: ["core/src/contracts/protected-grant.ts :: assertProtectedGrant :: Value.Check(ProtectedGrantSchema, value)"] };

const unregistered = {
  TrapLink: {
    trap: { build: () => ({ kind: "trap", id: "TR-01" }), field: ["id"], check: assertTrapLink, refusal: /^invalid trap link:/u,
      sites: ["core/src/contracts/attribution-record.ts :: assertTrapLink :: Value.Check(TrapLinkSchema, value)"] },
    none: { build: trapLink, field: ["because"], check: assertTrapLink, refusal: /^invalid trap link:/u },
  },
  BuildItem: { build: { ...registered["awsf.proving-ground-item/v1"], build: buildItem, field: ["gates", 0], text: [] } },
  ReplayRecord: { replay: { build: () => ({ itemId: "demo", itemDigest: DIGEST, arm: "demo", repetition: 1, order: 1, baseSha: SHA }),
    field: ["itemDigest"], check: assertReplayRecord, refusal: /^invalid replay record/u,
    sites: ["core/src/contracts/proving-ground.ts :: assertReplayRecord :: Value.Check(ReplayRecordSchema, value)"] } },
  CommandDispatchIntent: { intent: { build: commandIntent, field: ["timeoutMs"], check: assertCommandDispatchIntent,
    refusal: /^command dispatch intent is invalid$/u,
    sites: ["core/src/contracts/command-ledger.ts :: assertCommandDispatchIntent :: Value.Check(CommandDispatchIntentSchema, value)"] } },
  CommandDispatchResult: { result: { build: commandResult, field: ["exitCode"], check: assertCommandDispatchResult,
    refusal: /^command dispatch result is invalid$/u,
    sites: ["core/src/contracts/command-ledger.ts :: assertCommandDispatchResult :: Value.Check(CommandDispatchResultSchema, value)"] } },
  CommandOccurrenceOpened: { opened: { build: commandOpened, field: ["protocolVersion"], check: assertCommandOccurrenceOpened,
    refusal: /^command occurrence opening is invalid$/u,
    sites: ["core/src/contracts/command-ledger.ts :: assertCommandOccurrenceOpened :: Value.Check(CommandOccurrenceOpenedSchema, value)"] } },
  CommandOccurrenceClosed: { closed: { build: commandClosed, field: ["dispatcherId"], check: assertCommandOccurrenceClosed,
    refusal: /^command occurrence closure is invalid$/u,
    sites: ["core/src/contracts/command-ledger.ts :: assertCommandOccurrenceClosed :: Value.Check(CommandOccurrenceClosedSchema, value)"] } },
  CandidateSeed: { seed: { build: candidateSeed, field: ["source", "lifecycle"], check: assertCandidateSeed,
    refusal: /^invalid candidate seed or unsupported assurance-transfer field$/u,
    sites: ["core/src/contracts/candidate-seed.ts :: assertCandidateSeed :: Value.Check(CandidateSeedSchema, value)"] } },
  HostValidationProgress: { HostCommitResult: hostProgress, HostCommitIntent: { ...hostProgress, field: ["commitIntent", "parentSha"] },
    HostValidationStage: { ...hostProgress, field: ["stage"] } },
  PhaseRecovery: { SavedPhaseResult: recovery, AcceptedPhase: { ...recovery, build: quotaPause, field: ["prefix", 0, "envelopeDigest"] },
    BoundaryQuota: { ...recovery, build: quotaPause, field: ["quota", "readoutDigest"] } },
  TurnBinding: { binding: { build: compactTurnBinding, field: ["lifecycle"], check: assertTurnBinding,
    refusal: /^binding-mismatch: invalid original-turn binding$/u,
    sites: ["core/src/contracts/interrupted-turn.ts :: assertTurnBinding :: Value.Check(TurnBindingSchema, value)"] } },
  InterruptedTurnCheckpoint: { checkpoint: { build: compactTurnCheckpoint,
    field: ["output", "digest"], check: assertTurnCheckpoint, refusal: /^checkpoint-invalid: private checkpoint schema or frontier is inconsistent$/u,
    sites: ["core/src/contracts/interrupted-turn.ts :: assertTurnCheckpoint :: Value.Check(InterruptedTurnCheckpointSchema, value)"] } },
  ToolCheckpoint: { tool: shape(toolCheckpoint, ["state"], ToolCheckpointSchema) },
  TurnCheckpointReference: { reference: shape(() => ({ schema: "awsf.turn-checkpoint-ref/v1", logicalTurnId: "turn", generation: 1,
    digest: DIGEST, bindingDigest: DIGEST }), ["bindingDigest"], TurnCheckpointReferenceSchema) },
  TurnCapabilityKey: { key: shape(() => ({ adapterId: "example", adapterSourceDigest: DIGEST, executableVersion: "v1", protocolVersion: "v1",
    provider: "example", model: "demo", effort: "low", role: "builder", toolExecutor: "example", sandboxMechanism: "example",
    amendmentMode: "none" }), ["amendmentMode"], TurnCapabilityKeySchema) },
  OwnerAmendment: Object.fromEntries(Object.entries(ownerAmendments).map(([entry, build]) => [entry, {
    build, field: ["binding", "deliveryFrontier"], check: assertOwnerAmendment, refusal: /^invalid owner amendment binding$/u,
    sites: ["core/src/contracts/owner-amendment.ts :: assertOwnerAmendment :: Value.Check(OwnerAmendmentSchema, value)"],
  } satisfies RecordBinding])),
  OwnerAmendmentDelivery: { delivery: { build: amendmentDelivery, field: ["state"], refusal: /^invalid owner amendment delivery evidence$/u,
    check: value => assertOwnerAmendmentDelivery(value, amendment, deliveryTarget()),
    sites: ["core/src/contracts/owner-amendment.ts :: assertOwnerAmendmentDelivery :: Value.Check(OwnerAmendmentDeliverySchema, value)"] } },
  OwnerAmendmentDeliveryTarget: { target: { build: deliveryTarget, field: ["composedDigest"],
    check: value => assertOwnerAmendmentDelivery(amendmentDelivery(amendment), amendment, value as OwnerAmendmentDeliveryTarget),
    refusal: /^owner amendment delivery target does not match the current activation$/u,
    sites: ["core/src/contracts/owner-amendment.ts :: assertDeliveryTarget :: Value.Check(deliveryTargetSchema, expected)"] } },
  ResumeInstruction: { resume: { build: () => ({ amendment: ownerAmendments.resume(), originalInputDigest: DIGEST, composedDigest: DIGEST }),
    field: ["amendment", "binding", "entry"], check: assertResumeInstruction, refusal: /^invalid resume instruction commitment$/u,
    sites: ["core/src/contracts/resume-instruction.ts :: assertResumeInstruction :: Value.Check(ResumeInstructionSchema, value)"] } },
  ProtectedGrant: { ProtectedFilesystemIdentity: grantBinding,
    ProtectedGrantSubject: { ...grantBinding, field: ["subject", "bindingDigest"] },
    ProtectedFileBaseline: { ...grantBinding, field: ["files", 0, "mode"], refusal: /^invalid protected grant schema$|^protected grant digest mismatch$/u } },
  ProtectedGrantConsumption: { consumption: { build: () => consumption(grant), field: ["grantDigest"],
    check: value => assertProtectedConsumption(value, grant), refusal: /^protected grant consumption binding mismatch$/u,
    sites: ["core/src/contracts/protected-grant.ts :: assertProtectedConsumption :: Value.Check(ProtectedGrantConsumptionSchema, value)"] } },
  ProtectedCandidateBinding: { binding: { build: () => candidateBinding(grant, used), field: ["deltas", 0, "afterMode"],
    check: value => assertProtectedCandidateBinding(value, grant, used), refusal: /^protected candidate binding mismatch$/u,
    sites: ["core/src/contracts/protected-grant.ts :: assertProtectedCandidateBinding :: Value.Check(ProtectedCandidateBindingSchema, value)"] } },
  ProtectedCandidateAuthorization: { authorization: { build: candidateAuthorization, field: ["bindingChainDigest"],
    check: value => assertProtectedCandidateAuthorization(value, authorizationTarget()), refusal: /^protected candidate authorization mismatch$/u,
    sites: ["core/src/contracts/protected-grant.ts :: assertProtectedCandidateAuthorization :: Value.Check(ProtectedCandidateAuthorizationSchema, value)"] } },
  PublishedResult: { status: shape(() => ENVELOPE_FIXTURES["awsf.publish-output/v1"].build().result.status,
    ["lifecycleState"], PublishedAttemptStatusSchema),
    result: shape(() => ENVELOPE_FIXTURES["awsf.publish-output/v1"].build().result, ["status", "lifecycleState"], PublishResultSchema) },
  CandidateAdoptionEvidence: { integration: shape(adoption, ["integration", "integratedCandidateSha"], CandidateAdoptionEvidenceSchema),
    shift: shape(adoption, ["shift", "remainingTickets", 0], CandidateAdoptionEvidenceSchema) },
  PlanAdmissionTicket: { row: shape(() => ({ id: "T01", title: "Demo", milestone: "M1", depends_on: [], serves: [] }),
    ["milestone"], PlanAdmissionTicketSchema) },
  Ticket: { ticket: shape(() => ({ id: "T01", title: "Demo", milestone: "M1", tier: 1, state: "todo", depends_on: [],
    workflow: "build", outcome: "Demo", context: [], acceptance: [], non_goals: [] }), ["state"], TicketSchema) },
  VisualReferenceBinding: { frames: shape(visualBinding, ["selection", "frames", 0], VisualReferenceBindingSchema),
    ticket: shape(() => ({ ...visualBinding(), selection: { plan: "demo", ticket: "T01" } }), ["selection", "ticket"], VisualReferenceBindingSchema) },
  VisualReferenceIndex: { index: shape(visualIndex, ["frames", 0, "id"], VisualReferenceIndexSchema,
    { open: { root: true, nested: true } }) },
  VisualReferenceDigests: { digests: shape(visualDigests, ["indexSha256"], VisualReferenceDigestsSchema,
    { open: { root: true, nested: true } }) },
  VisualReferencesBound: { ticket: shape(visualBound, ["selection", "ticket"], VisualReferencesBoundSchema),
    frame: shape(visualBound, ["frames", 0, "sha256"], VisualReferencesBoundSchema) },
  VisualObservation: { observation: shape(visualObservation, ["toolCallId"], VisualObservationSchema) },
  NormalizedEvent: Object.fromEntries(Object.entries(NORMALIZED_FIXTURES).map(([kind, build]) => [kind,
    shape(build, kind === "usage" ? ["usage", "reasoningRelation"] : ["kind"], NormalizedEventSchema)])),
  StoredEnvelope: storedBindings(),
} satisfies Readonly<Record<string, Readonly<Record<string, RecordBinding>>>>;

function storedBindings(): Record<EnvelopeSchemaId | "invalid", RecordBinding> {
  // review-record instantiates the generic once per registered payload, and once
  // with Type.Null() for the normalized invalid record. None is a wire witness.
  const identity = { envelopeId: "envelope", sessionId: "session", phaseId: "phase", correctionRound: 0,
    agent: "role", createdAt: AT, rawOutputPath: "output.txt" };
  const variants = Object.fromEntries(ENVELOPE_SCHEMA_IDS.map(id => [id, shape(
    () => {
      const payload = ENVELOPE_FIXTURES[id].build();
      // The stored wrapper checks this field as text, not as a second status.
      // Keep only a marker in that slot so the whole specimen fits Budget H.
      if (payload.schema === "awsf.publish-output/v1") payload.finalStatusBytes = "{}";
      return wrapEnvelope({ ...identity, schemaId: id }, { valid: true, payload });
    }, ["payload", "schema"], StoredEnvelopeSchema(ENVELOPE_SCHEMAS[id]),
  )])) as Record<EnvelopeSchemaId, RecordBinding>;
  return { ...variants, invalid: shape(() => wrapEnvelope({ ...identity, schemaId: "awsf.build-output/v1" }, {
    valid: false, violations: [{ kind: "not-json", path: "", message: "Not JSON", received: null }],
  }), ["violations", 0, "kind"], StoredEnvelopeSchema(Type.Null())) };
}

export const RECORD_WITNESSES = [
  ...records,
  ...Object.entries(unregistered).map(([name, variants]) => recordWitness(name, variants)),
] as const;
