import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { SavedPhaseResultSchema } from "./saved-phase-result.ts";
import { OBJECT_ID_PATTERN, SHA256_HEX_PATTERN } from "./typebox.ts";
import { HostValidationProgressSchema, assertHostValidationProgress } from "./host-validation.ts";
import { sha256, canonicalJson } from "./owner-amendment.ts";
const id = Type.String({ minLength: 1 });
const hash = Type.String({ pattern: SHA256_HEX_PATTERN });
const sha = Type.String({ pattern: OBJECT_ID_PATTERN });
export const AcceptedPhaseSchema = Type.Object({
  phaseKey: id, ordinal: Type.Integer({ minimum: 1 }), envelopeId: id,
  envelopeDigest: hash, ownerAmendmentDigest: Type.Optional(hash), round: Type.Integer({ minimum: 0 }), candidateSha: Type.Union([sha, Type.Null()]),
}, { additionalProperties: false });
export type AcceptedPhase = Static<typeof AcceptedPhaseSchema>;
const percent = Type.Number({ minimum: 0, maximum: 100 });
const minute = Type.Number({ minimum: 0 });
const quotaIdentity = { adapterId: id, provider: id, scope: id, observedAt: id, readoutDigest: hash };
const PercentReadingSchema = Type.Object({
  remaining: percent, windowId: id, resetsAt: id, observedAt: id,
}, { additionalProperties: false });
export type PercentReading = Static<typeof PercentReadingSchema>;
export interface PercentWindowReading extends PercentReading {
  readonly provider: string;
  readonly scope: string;
}
const PercentSampleSchema = Type.Object({
  phaseKey: id, before: PercentReadingSchema, after: PercentReadingSchema, consumed: percent,
}, { additionalProperties: false });
export type PercentSample = Static<typeof PercentSampleSchema>;
const PercentProjectionSchema = Type.Object({
  floor: percent, median: Type.Union([percent, Type.Null()]), required: percent, inputs: Type.Array(PercentSampleSchema),
}, { additionalProperties: false });
export type PercentProjection = Static<typeof PercentProjectionSchema>;
export const BoundaryQuotaSchema = Type.Union([
  Type.Object({ ...quotaIdentity, minutes: minute, threshold: minute }, { additionalProperties: false }),
  Type.Object({ ...quotaIdentity, minutes: Type.Union([minute, Type.Null()]), threshold: minute,
    percent: Type.Object({ reading: PercentReadingSchema, projection: PercentProjectionSchema }, { additionalProperties: false }),
  }, { additionalProperties: false }),
]);
export type BoundaryQuota = Static<typeof BoundaryQuotaSchema>;
export const PhaseRecoverySchema = Type.Object({
  schema: Type.Literal("awsf.phase-recovery/v1"), id, sessionId: id,
  // `ceiling-pause` is a shift stopping at a clean boundary before a ticket whose
  // declared correction round the task ceiling can no longer fund. Only an owner
  // `awsf raise` moves the ceiling; the shift never widens it (W17 INV-5).
  // `ticket-block` is a shift stopped at the ticket whose gate phase went red.
  // The prefix ends at that ticket's accepted build, and a resume re-measures
  // that ticket's gates without rebuilding it or starting the next ticket.
  kind: Type.Union([Type.Literal("completed-phase"), Type.Literal("quota-pause"), Type.Literal("result-ready"), Type.Literal("validating"), Type.Literal("ceiling-pause"), Type.Literal("ticket-block")]),
  // The shift ticket whose phase is next after the accepted prefix, so a stop
  // names the ticket the owner wrote rather than only a compiled phase id.
  ticket: Type.Optional(Type.String({ pattern: "^[TW][0-9]{2}$" })),
  pending: Type.Optional(SavedPhaseResultSchema),
  // Present only while a saved reply is inside host validation. It names the exact
  // stage the host had reached and, once the commit transport was about to run,
  // the one commit it intended — never a licence to create a different one.
  validation: Type.Optional(HostValidationProgressSchema),
  workflowId: id, bindingDigest: hash, prefix: Type.Array(AcceptedPhaseSchema),
  repository: id, worktree: id, commonGitDir: id, integrationBaseSha: sha, worktreeHeadSha: sha,
  budgetDigest: hash, quota: Type.Union([BoundaryQuotaSchema, Type.Null()]), createdAt: id,
}, { additionalProperties: false });
export type PhaseRecovery = Static<typeof PhaseRecoverySchema>;
export const recoveryDigest = (value: unknown): string => sha256(canonicalJson(value));
// An explicitly journaled owner ceiling raise may fund remaining phases. Debit and liability fields stay exact.
export const recoveryBudgetDigest = (value: object): string => recoveryDigest(Object.fromEntries(Object.entries(value).filter(([key]) => key !== "ceiling")));
export function assertPhaseRecovery(value: unknown): asserts value is PhaseRecovery {
  if (!Value.Check(PhaseRecoverySchema, value)) throw new Error("recovery checkpoint is invalid");
  const saved = value.kind === "result-ready" || value.kind === "validating";
  if (saved !== (value.pending !== undefined) || (value.kind === "validating") !== (value.validation !== undefined) ||
      (value.prefix.length === 0 && value.pending === undefined && !(value.quota !== null && "percent" in value.quota)) ||
      (value.pending !== undefined && value.pending.ordinal !== value.prefix.length + 1)) throw new Error("saved result frontier is inconsistent");
  const progress = value.validation;
  if (progress !== undefined) {
    assertHostValidationProgress(progress);
    const pending = value.pending!;
    if (progress.phaseKey !== pending.phaseKey || progress.ordinal !== pending.ordinal || progress.round !== pending.round ||
        progress.runId !== pending.runId || progress.envelopeId !== pending.envelopeId ||
        progress.envelopeDigest !== pending.envelopeDigest) throw new Error("host validation progress belongs to another saved reply");
    // The pre-commit revision is the checkpoint's own recorded HEAD. An intent
    // naming a different parent is not this attempt's commit.
    if (progress.commitIntent !== null && progress.commitIntent.parentSha !== value.worktreeHeadSha) {
      throw new Error("host commit intent names a different pre-commit revision than the checkpoint");
    }
  }
  if ((value.kind === "quota-pause") !== (value.quota !== null)) throw new Error("recovery quota binding is inconsistent");
  if (value.kind === "ticket-block" && (value.ticket === undefined || value.pending !== undefined)) throw new Error("a ticket block must name its ticket and hold no saved reply");
  if (value.prefix.some((entry, index) => entry.ordinal !== index + 1) || new Set(value.prefix.map(entry => entry.phaseKey)).size !== value.prefix.length) {
    throw new Error("accepted phase prefix is not contiguous");
  }
}
