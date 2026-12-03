import { PUBLISH_OUTPUT_KIND } from "../../../src/contracts/publish-output.ts";
import type { EnvelopeSchemaId, EnvelopeTypeById } from "../../../src/contracts/registry.ts";
import { VALID_ENVELOPES } from "../contracts/fixtures.ts";

export type JsonPath = readonly (number | string)[];

export interface EnvelopeFixture<K extends EnvelopeSchemaId = EnvelopeSchemaId> {
  readonly build: () => EnvelopeTypeById[K];
  /** A closed object for own-key probes, and a real field relative to it. */
  readonly record: JsonPath;
  readonly field: JsonPath;
  readonly content: "nonempty-text" | "restricted";
  /** Exercise numeric fields as numbers, not just as the wrong type on text. */
  readonly count?: JsonPath;
}

function compactPublish(): EnvelopeTypeById["awsf.publish-output/v1"] {
  // Publication embeds the same status twice. Use a compact synthetic status
  // so the entire nested specimen (including the hostile bytes) fits Budget H.
  const status: EnvelopeTypeById["awsf.publish-output/v1"]["result"]["status"] = {
    schema: "awsf/attempt-status/v1",
    sessionId: "s",
    project: "p",
    taskId: "T01",
    continuesTask: null,
    attempt: 1,
    repository: ".",
    worktree: null,
    workflow: "build",
    tier: 1,
    request: "Publish",
    configSnapshotJson: "{}",
    lifecycleState: "PUBLISHED",
    baseSha: null,
    candidateSha: "b".repeat(40),
    phase: null,
    budget: { attempt: 1, callsSpent: 1, callsReserved: 0, correctionsAuto: 0, correctionsOwner: 0,
      ownerReentries: 0, allowance: { auto: 0, owner: 0, ownerReentries: 0 } },
    ceilingGrants: [],
    model: null,
    lastActivityAt: "2026-12-03",
    lastActivity: "OK",
    nextAction: "-",
    gatesPass: true,
    requiredReviewPresent: false,
    journeyApproved: true,
    protectedApprovalsValid: true,
    process: null,
    landingApproval: null,
    blocker: null,
    revision: 1,
    lastSourceSeq: 1,
  };
  return {
    schema: "awsf.publish-output/v1", producerStatus: "success", summary: "OK", artifacts: [], notesForNextPhase: "",
    kind: PUBLISH_OUTPUT_KIND, terminalLines: ["OK"], result: { outcome: "published", status, outcomes: ["created"] },
    finalStatusBytes: JSON.stringify(status),
  };
}

/** The builders also serve as T13's positive wire controls. */
export const ENVELOPE_FIXTURES: { readonly [K in EnvelopeSchemaId]: EnvelopeFixture<K> } = {
  "awsf.plan-author-output/v1": { build: VALID_ENVELOPES["awsf.plan-author-output/v1"],
    record: ["runtimeFiles"], field: ["plan"], content: "restricted" },
  "awsf.plan-output/v1": { build: VALID_ENVELOPES["awsf.plan-output/v1"],
    record: ["implementationSteps", 0], field: ["files", 0], content: "nonempty-text" },
  "awsf.build-output/v1": { build: VALID_ENVELOPES["awsf.build-output/v1"],
    record: ["commandsRun", 0], field: ["argv", 0], content: "nonempty-text", count: ["commandsRun", 0, "exitCode"] },
  "awsf.test-output/v1": { build: VALID_ENVELOPES["awsf.test-output/v1"],
    record: ["commands", 0], field: ["gateId"], content: "nonempty-text", count: ["commands", 0, "durationMs"] },
  "awsf.review-output/v1": { build: VALID_ENVELOPES["awsf.review-output/v1"],
    record: ["findings", 0], field: ["file"], content: "nonempty-text", count: ["findings", 0, "line"] },
  "awsf.review-context/v1": { build: VALID_ENVELOPES["awsf.review-context/v1"],
    record: ["testOutput", "commands", 0], field: ["gateId"], content: "nonempty-text", count: ["testOutput", "commands", 0, "durationMs"] },
  "awsf.design-context/v1": { build: VALID_ENVELOPES["awsf.design-context/v1"],
    record: ["targets", 0], field: ["path"], content: "restricted" },
  "awsf.design-output/v1": { build: VALID_ENVELOPES["awsf.design-output/v1"],
    record: ["invariants", 0], field: ["id"], content: "restricted" },
  "awsf.architecture-review-output/v1": { build: VALID_ENVELOPES["awsf.architecture-review-output/v1"],
    record: ["findings", 0], field: ["detail"], content: "nonempty-text" },
  "awsf.plan-context/v1": { build: VALID_ENVELOPES["awsf.plan-context/v1"],
    record: ["identifierSet", "acceptanceCriteria", 0], field: ["verifiedBy"], content: "nonempty-text" },
  "awsf.design-plan-output/v1": { build: VALID_ENVELOPES["awsf.design-plan-output/v1"],
    record: ["steps", 0], field: ["buildPrompt"], content: "nonempty-text" },
  "awsf.document-output/v1": { build: VALID_ENVELOPES["awsf.document-output/v1"],
    record: ["runReport"], field: ["path"], content: "restricted" },
  "awsf.scout-output/v1": { build: VALID_ENVELOPES["awsf.scout-output/v1"],
    record: ["findings", 0], field: ["file"], content: "nonempty-text" },
  "awsf.intake-output/v1": { build: VALID_ENVELOPES["awsf.intake-output/v1"],
    record: ["ticket"], field: ["workflow"], content: "restricted" },
  "awsf.init-output/v1": { build: () => ({ ...VALID_ENVELOPES["awsf.init-output/v1"](),
    artifacts: [{ path: "sample.txt", kind: "source", description: "Sample" }] }),
    record: ["artifacts", 0], field: ["path"], content: "nonempty-text" },
  "awsf.project-register-output/v1": { build: VALID_ENVELOPES["awsf.project-register-output/v1"],
    record: ["resolvedProject", "repositories", "plans"], field: ["path"], content: "nonempty-text" },
  "awsf.publish-output/v1": { build: compactPublish,
    record: ["result"], field: ["outcome"], content: "restricted", count: ["result", "status", "lastSourceSeq"] },
};
