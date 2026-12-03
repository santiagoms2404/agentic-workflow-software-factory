import assert from "node:assert/strict";
import { validateInitOutput } from "../../../src/cli/commands/init.ts";
import { decodePreviewRecord } from "../../../src/cli/commands/preview.ts";
import { validateProjectRegisterOutput } from "../../../src/cli/commands/project.ts";
import { decodeAttemptEvidenceRow, recordedReviews } from "../../../src/cli/commands/review-record.ts";
import type { AttemptEvidence } from "../../../src/observability/attempt-evidence.ts";
import { renderRunReport } from "../../../src/observability/run-report.ts";
import { MAX_CASE_BYTES } from "./cases.ts";
import { applicationRecord, reuseApplication, type Binding } from "./application-adapter.ts";
import { validInitOutput } from "../contracts/fixtures.ts";
import { ENVELOPE_FIXTURES } from "./envelope-fixtures.ts";
import { AT, SHA } from "./record-fixtures.ts";
import { RUN_CONTROL_WITNESSES } from "./run-control-witnesses.ts";

const reviewId = "awsf.review-output/v1";
const review = ENVELOPE_FIXTURES[reviewId].build;
const fallback = "schema-mismatch";
const stored = (payload: unknown, schemaId: string = reviewId, phase = "reviewer") => ({
  envelopeId: "env", sessionId: "session", phaseId: `session:${phase}`, correctionRound: 0, agent: phase,
  schemaId, valid: true, createdAt: AT, payload, violations: [], rawOutputPath: "raw/output.txt",
});
const evidence = (envelope: ReturnType<typeof stored>) => ({ type: "envelope", phaseId: envelope.phaseId, envelope });
const rowBytes = (value: unknown) => {
  const text = JSON.stringify({ source_seq: 1, event: { evidence: { ...evidence(stored(null)), envelope: value } } });
  assert.ok(Buffer.byteLength(text) <= MAX_CASE_BYTES, "wrapped evidence unavailable (over byte budget H)");
  return Buffer.from(text);
};
const decode = (value: unknown) => decodeAttemptEvidenceRow(rowBytes(value));

function checkStoredWrapper(value: unknown): void {
  const result = decode(value);
  if (result === null) throw new Error("stored envelope refused");
  assert.equal(result.type, "envelope");
  if (!result.envelope.valid) {
    assert.equal(result.phaseId, "session:reviewer");
    assert.equal(result.envelope.schemaId, reviewId);
    assert.equal(result.envelope.payload, null);
    assert.ok(result.envelope.violations.length > 0 && result.envelope.violations.every(item => item.kind === fallback));
    throw new Error("stored envelope refused");
  }
  assert.deepEqual(result.envelope, value);
}

const asEvidence = (envelope: ReturnType<typeof stored>) => evidence(envelope) as AttemptEvidence;
function checkRecordedReview(value: unknown): void {
  const record = asEvidence(stored(value));
  const reviews = recordedReviews([record], "session");
  if (reviews.length === 0) throw new Error("review output refused");
  assert.deepEqual(reviews, [{ phaseId: "session:reviewer", phaseKey: "reviewer", output: value, evidenceDefect: "evidence-gate-absent" }]);
  assert.notStrictEqual(reviews[0]!.output, value, "the validated review is projected into its own output value");
}

const reportStatus = { taskId: "example", revision: 3, request: "Report the example", candidateSha: SHA, lifecycleState: "LANDABLE",
  blocker: null, nextAction: "Wait", budget: { callsSpent: 0, callsReserved: 0, ceiling: 3 } } as unknown as Parameters<typeof renderRunReport>[0];
const reportVariants = [
  { id: "awsf.plan-output/v1", phase: "planner", field: ["producerStatus"], marker: "Plan the envelope contracts.", nullable: false },
  { id: "awsf.build-output/v1", phase: "builder", field: ["commandsRun", 0, "exitCode"], marker: "Implemented the contracts directory.", nullable: true },
  { id: "awsf.document-output/v1", phase: "documenter", field: ["runReport", "path"], marker: "The contracts were documented after", nullable: false },
  { id: reviewId, phase: "reviewer", field: ["findings", 0, "line"], marker: "Verdict: concern", nullable: true },
] as const;
const reportBindings = Object.fromEntries(reportVariants.map(({ id, phase, field, marker, nullable }) => [id, {
  build: ENVELOPE_FIXTURES[id].build, field, nullable, check(value) {
    const result = renderRunReport(reportStatus, [asEvidence(stored(value, id, phase))]);
    if (!result.markdown.includes(marker)) throw new Error("payload omitted from report");
    assert.equal(result.renderedRevision, 3);
    assert.equal(result.documenterDraftPresent, phase === "documenter");
  }, refusal: /^payload omitted from report$/u,
} satisfies Binding]));

const preview = () => ({ schema: "awsf.preview/v1", posture: "service", form: "serve", visual: true, reason: "Show changed views",
  baseSha: SHA, candidateSha: "b".repeat(40), changedPaths: 1, visualPaths: ["view.ts"], recordedAt: AT,
  build: { argv: ["demo", "build"], bundle: "assets", files: 1 }, server: { url: "http://localhost:3000", pid: 1 } });
function checkPreview(value: unknown): void {
  const text = JSON.stringify(value);
  assert.ok(Buffer.byteLength(text) <= MAX_CASE_BYTES);
  const record = decodePreviewRecord(Buffer.from(text));
  if (record === null) throw new Error("preview record refused");
  assert.deepEqual(record, value);
}

export const APPLICATION_READOUT_WITNESSES = [
  applicationRecord("cli/commands/init", "validateInitOutput", { init: {
    build: validInitOutput, field: ["commitSha"], check: validateInitOutput,
    refusal: /^host composed an invalid init envelope$/u,
  } }),
  applicationRecord("cli/commands/project", "validateProjectRegisterOutput", { register: {
    build: ENVELOPE_FIXTURES["awsf.project-register-output/v1"].build, field: ["resolvedProject", "repositories", "plans", "role"],
    check: validateProjectRegisterOutput, refusal: /^host composed an invalid project register envelope$/u,
  } }),
  applicationRecord("cli/commands/preview", "decodePreviewRecord", Object.fromEntries(([
    ["build", ["build", "files"]], ["server", ["server", "pid"]], ["record", ["changedPaths"]],
  ] as const).map(([name, field]) => [name, { build: preview, field, check: checkPreview, refusal: /^preview record refused$/u } satisfies Binding]))),
  applicationRecord("cli/commands/review-record", "readEnvelopeEvidence", {
    stored: { build: () => stored(review()), field: ["correctionRound"], check: checkStoredWrapper, refusal: /^stored envelope refused$/u },
    payload: { build: () => stored(review()), field: ["payload", "findings", 0, "line"], nullable: true,
      check: checkStoredWrapper, refusal: /^stored envelope refused$/u },
  }, 2),
  applicationRecord("cli/commands/review-record", "recordedReviews", { review: {
    build: review, field: ["findings", 0, "line"], nullable: true, check: checkRecordedReview, refusal: /^review output refused$/u,
  } }, 2),
  applicationRecord("observability/run-report", "latestEnvelope", reportBindings, 2),
  ...(["index", "digests"] as const).map(kind => {
    const witness = reuseApplication(RUN_CONTROL_WITNESSES, `visual ${kind} JSON`, "workflow/visual-references", "verifyVisualReferences", 2);
    const sites = witness.sites.filter(site => site.endsWith(`, ${kind})`));
    assert.equal(sites.length, 1);
    return { ...witness, sites };
  }),
  reuseApplication(RUN_CONTROL_WITNESSES, "parseRecordedVisualBoundLine", "workflow/visual-references", "isVisualBound"),
];

export function checkApplicationReadoutRefinements(): void {
  const good = stored(review());
  const malformed = decode({ ...good, correctionRound: Number.MAX_SAFE_INTEGER + 1 });
  assert.equal(malformed?.type, "envelope");
  assert.equal(malformed.envelope.valid, false);
  assert.equal(malformed.envelope.correctionRound, 0);
  assert.equal(malformed.envelope.payload, null);
  assert.ok(malformed.envelope.violations.length > 0);
  const unknown = { ...good, schemaId: "future/v1", payload: { shape: "future" } };
  assert.deepEqual(decode(unknown), evidence(unknown));
  const validRecord = asEvidence(good);
  const invalidRecord = asEvidence(stored({ ...review(), verdict: "unknown" }));
  assert.equal(recordedReviews([invalidRecord, validRecord, validRecord], "session").length, 1);
  const report = renderRunReport(reportStatus, [validRecord, invalidRecord]);
  assert.match(report.markdown, /Verdict: concern/u);
  assert.match(renderRunReport(reportStatus, [asEvidence(stored(ENVELOPE_FIXTURES["awsf.build-output/v1"].build(),
    "awsf.build-output/v1", "not-builder"))]).markdown, /No build envelope completed\./u);
}
