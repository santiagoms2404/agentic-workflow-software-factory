import type { Static } from "@sinclair/typebox";
import type { CandidateAdoptionEvidence } from "../../../src/contracts/candidate-adoption.ts";
import type { InterruptedTurnCheckpoint, TurnBinding } from "../../../src/contracts/interrupted-turn.ts";
import { turnBinding, turnCheckpoint } from "../../fixtures/interrupted-turn.ts";
import type { NORMALIZED_EVENT_SCHEMAS } from "../../../src/contracts/normalized-events.ts";
import { UNREPORTED_TOKEN_USAGE } from "../../../src/contracts/normalized-events.ts";
import type {
  ProtectedCandidateAuthorization, ProtectedCandidateBinding, ProtectedGrant, ProtectedGrantConsumption,
} from "../../../src/contracts/protected-grant.ts";
import { protectedFactDigest } from "../../../src/contracts/protected-grant.ts";
import type {
  VisualObservation, VisualReferenceBinding, VisualReferenceDigestsSchema, VisualReferenceIndex, VisualReferencesBound,
} from "../../../src/contracts/visual-references.ts";
import { ATTEMPT, AT, SHA, OTHER_SHA, DIGEST } from "./record-fixtures.ts";

// Keep the composed checkpoint under 2 KiB even after framing; the tool
// entry has its own contract and is witnessed separately.
export const compactTurnBinding = (): TurnBinding => ({ ...turnBinding(), taskSessionId: "s", workflowId: "w", phaseKey: "p",
  logicalTurnId: "t", originOperationId: "o", originAuthorizationId: "a", originReservationId: "r",
  adapterId: "a", provider: "p", model: "m", effort: "e", role: "r" });
export const compactTurnCheckpoint = (): InterruptedTurnCheckpoint => ({ ...turnCheckpoint(), binding: compactTurnBinding(),
  continuityHandle: "c" });

const identity = (path: string) => ({ path, device: "1", inode: "1", uid: 1, gid: 1, mode: 0o755 });
export function sealed<T extends { digest: string }>(fact: T): T {
  return { ...fact, digest: protectedFactDigest(fact) };
}
export const protectedGrant = (): ProtectedGrant => sealed<ProtectedGrant>({ schema: "awsf.protected-grant/v1",
  id: "grant", generationId: "generation", subject: { ...ATTEMPT, sessionId: "session", repository: "repo",
    commonGitDir: "common", worktree: "worktree", worktreeGitDir: "worktree-git",
    roots: ["repo", "common", "worktree", "worktree-git"].map(identity), integrationBaseSha: SHA, preWriteHeadSha: SHA,
    phaseKey: "build", phaseOrdinal: 1, bindingDigest: DIGEST },
  files: [{ path: "rules.md", blob: SHA, mode: "100644", parents: [identity("worktree")], file: identity("rules.md") }],
  anchorRevision: 1, reason: "Synthetic grant", confirmedAt: AT, digest: DIGEST });
export function consumption(grant = protectedGrant()): ProtectedGrantConsumption {
  return { id: "consumption", grantId: grant.id, grantDigest: grant.digest, generationId: grant.generationId,
    operationId: "operation", reservationId: "reservation", phaseKey: grant.subject.phaseKey, phaseOrdinal: grant.subject.phaseOrdinal };
}
export function candidateBinding(grant = protectedGrant(), used = consumption(grant)): ProtectedCandidateBinding {
  return sealed<ProtectedCandidateBinding>({ schema: "awsf.protected-candidate-binding/v1", id: "binding", grantId: grant.id,
    grantDigest: grant.digest, consumptionId: used.id, generationId: grant.generationId, operationId: used.operationId,
    phaseKey: used.phaseKey, phaseOrdinal: used.phaseOrdinal, parentSha: SHA, treeSha: OTHER_SHA, candidateSha: OTHER_SHA,
    deltas: [{ path: "rules.md", beforeBlob: SHA, beforeMode: "100644", afterBlob: OTHER_SHA, afterMode: "100644" }],
    sandboxBadge: "os-enforced", createdAt: AT, digest: DIGEST });
}
export const authorizationTarget = () => ({ sessionId: "session", attempt: 1, candidateSha: OTHER_SHA,
  integrationBaseSha: SHA, bindingChainDigest: DIGEST, protectedDeltaDigest: DIGEST });
export const candidateAuthorization = (): ProtectedCandidateAuthorization => sealed<ProtectedCandidateAuthorization>({
  schema: "awsf.protected-candidate-authorization/v1", id: "authority", ...authorizationTarget(), confirmedAt: AT, digest: DIGEST });

export const adoption = (): CandidateAdoptionEvidence => ({ sourceProject: "demo", sourceTaskId: "T01", sourceAttempt: 1,
  sourceSessionId: "prior", sourceRevision: 2, sourceLifecycle: "CANCELLED", baseSha: SHA, candidateSha: OTHER_SHA,
  workerProvider: "example", shift: { plan: "demo", milestones: ["M1"], completedTickets: ["T01"], remainingTickets: ["T02"] },
  integration: { integrationBaseSha: SHA, integratedCandidateSha: OTHER_SHA, committedAt: AT }, targetTaskId: "T02", verifiedAt: AT,
  sourceEvidenceCopied: false, sourceApprovalsCopied: false });

export const visualBinding = (): VisualReferenceBinding => ({ schema: "awsf.visual-reference-binding/v1", root: ".",
  index: "frames.json", digests: "digests.json", selection: { frames: ["frame-1"] }, phases: ["review"] });
export const visualIndex = (): VisualReferenceIndex => ({ version: 1, plan: "demo", frames: [{ id: "frame-1", image: "frame.png" }],
  ticketFrames: { "demo#T01": ["frame-1"] } });
export const visualDigests = (): Static<typeof VisualReferenceDigestsSchema> => ({ indexSha256: DIGEST, images: { "frame-1": DIGEST } });
export const visualBound = (): VisualReferencesBound => ({ schema: "awsf.visual-references-bound/v1", bindingDigest: DIGEST,
  indexSha256: DIGEST, indexCommit: SHA, selection: { plan: "demo", ticket: "T01" }, phases: ["review"],
  frames: [{ id: "frame-1", sha256: DIGEST, mediaType: "image/png", bytes: 128, width: 1, height: 1 }] });
export const visualObservation = (): VisualObservation => ({ toolCallId: "t1", toolName: "inspect", outcome: "ok",
  mediaType: "image/png", bytes: 128, sha256: DIGEST, frameId: "frame-1" });

const event = { seq: 1, runId: "run", hostAt: AT, providerAt: null } as const;
export const NORMALIZED_FIXTURES: { [K in keyof typeof NORMALIZED_EVENT_SCHEMAS]: () => Static<(typeof NORMALIZED_EVENT_SCHEMAS)[K]> } = {
  "run.started": () => ({ ...event, kind: "run.started", adapter: "example", requestedModel: "demo" }),
  "model.resolved": () => ({ ...event, kind: "model.resolved", adapter: "example", provider: "example", requestedModel: "demo",
    resolvedModel: "demo-v1", provenance: "route-attributed" }),
  "text.delta": () => ({ ...event, kind: "text.delta", text: "text" }),
  "thinking.delta": () => ({ ...event, kind: "thinking.delta", text: "synthetic" }),
  "tool.requested": () => ({ ...event, kind: "tool.requested", toolCallId: "t1", name: "inspect", inputSummary: "demo" }),
  "tool.completed": () => ({ ...event, kind: "tool.completed", toolCallId: "t1", outcome: "ok", durationMs: 1, resultSnippet: "done" }),
  usage: () => ({ ...event, kind: "usage", usage: { ...UNREPORTED_TOKEN_USAGE } }),
  quota: () => ({ ...event, kind: "quota", scope: "example", resetAt: null, message: "limited" }),
  notice: () => ({ ...event, kind: "notice", code: "clock-skew", message: "ignored", detail: null }),
  "run.completed": () => ({ ...event, kind: "run.completed", exitCode: 0 }),
  "run.failed": () => ({ ...event, kind: "run.failed", errorCode: "E_TIMEOUT", message: "timed out" }),
  "run.cancelled": () => ({ ...event, kind: "run.cancelled", reason: "cancelled" }),
};
