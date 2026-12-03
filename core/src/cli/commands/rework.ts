import { existsSync, promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import { scrubAndClip } from "../../contracts/scrubbed-text.ts";
import { canonicalJson, composeOwnerAmendment, createOwnerAmendment, ownerText, sha256, type ReworkOwnerAmendment, type OwnerAmendmentDelivery } from "../../contracts/owner-amendment.ts";
import { argvDigest, gateConfigDigest, gatesConfigDigest, COMMAND_LEDGER_PROTOCOL_VERSION } from "../../contracts/command-ledger.ts";
import { ledgerGovernanceFailure, planCommandRecovery } from "../../workflow/command-ledger.ts";
import { occurrenceKeyForRework, readCommandLedger, retainedOutputDigest } from "../../workflow/command-ledger-store.ts";
import { withExecutionLease, assertOwnExecutionLease } from "../../execution/operation-lease.ts";
import { dirname, join, relative } from "node:path";
import { isContainedRelativePath } from "../../persistence/path-containment.ts";
import type {
  AdapterEntry,
  AgentDefinition,
  AwsfConfig,
} from "../../config/schema.ts";
import type {
  BrokerProcessRegistration,
  HarnessAdapter,
  ModelInfo,
  ModelRequest,
  ProcessSpec,
  ProcessTransport,
  TransportBroker,
} from "../../adapters/interface.ts";
import { AdapterError, reservationIdOf } from "../../adapters/interface.ts";
import { ExecutableNotFound, SpawnRegistrationInvalid } from "../../execution/transport-broker.ts";
import { IllegalSpawnSite } from "../../state/errors.ts";
import { renderHeadroomAdvice, renderOwnerAlternatives, type AdviceSelector } from "../../lifecycle/renderer.ts";
import { gateEnv } from "../../adapters/env.ts";
import { registeredAdapter } from "../../adapters/registry.ts";
import { assertPrivateSystemPrompt, writeSystemPromptFile } from "../../adapters/system-prompt-file.ts";
import { injectOutputSchema, PREVIOUS_ENVELOPE_PLACEHOLDER } from "../../contracts/json-schema.ts";
import { parseEnvelope } from "../../contracts/parse-envelope.ts";
import { wrapEnvelope } from "../../contracts/stored-envelope.ts";
import { BUILD_OUTPUT_SCHEMA_ID, type BuildOutput } from "../../contracts/build-output.ts";
import { readoutAtom, readoutClaimPath, readoutObject, readoutText } from "../../observability/readout-values.ts";
import { decodePersistenceUtf8, isPositiveSafeSequence } from "../../persistence/record-bytes.ts";
import type { RouteSelectionProvenance } from "../../contracts/route-selection.ts";
import {
  UNREPORTED_TOKEN_USAGE,
  type ModelResolutionProvenance,
  type NormalizedEvent,
  type TokenUsage,
} from "../../contracts/normalized-events.ts";
import { type TestOutput, TEST_OUTPUT_TAIL_MAX_CHARS } from "../../contracts/test-output.ts";
import { CallBudget } from "../../execution/call-budget.ts";
import type { BarrierRecord, TerminationReport } from "../../execution/launcher-barrier.ts";
import {
  ProcessTransportBroker,
  runSystemCommand,
  type BrokerOptions,
  type SystemCommandOptions,
} from "../../execution/transport-broker.ts";
import { artifactsExist, filesNonEmpty, jsonParses } from "../../gates/artifacts.ts";
import { candidateHygiene } from "../../gates/candidate-hygiene.ts";
import { commandsPass } from "../../gates/commands.ts";
import { envelopeValid } from "../../gates/envelope.ts";
import { diffMatchesClaims, headAdvanced, noProtectedPaths, writesWithinGlobs } from "../../gates/git-diff.ts";
import { GateReport, gateKindFor } from "../../gates/interface.ts";
import { assertClean, captureChangeSet, changedPaths, isWorktreeClean, runGit, systemGitRunner, worktreeStatus } from "../../git/changes.ts";
import { commitAsHost, HOST_AUTHOR } from "../../git/commit.ts";
import type { AttemptEvidence, PhaseEvidenceRecord } from "../../observability/attempt-evidence.ts";
import { writeRunReport } from "../../observability/run-report.ts";
import { PermissionBreach } from "../../policy/path-policy.ts";
import {
  REDACTED_VALUE,
  scrubCredentialString,
  scrubCredentials,
} from "../../policy/redaction.ts";
import { openPermissionSession, type SandboxProbe } from "../../policy/sandbox-broker.ts";
import { refuseUndeliveredVisualPhases } from "../../workflow/visual-references.ts";
import { assertReworkOwnerAmendmentActivation } from "../../workflow/resume-instruction.ts";
import { transition, type EdgeId, type TaskState } from "../../state/task-machine.ts";
import { ceilingFor } from "../../state/tiers.ts";
import { PHASE_SILENCE_TIMEOUT_REASON, PhaseSilenceTimeout, phaseBlocker } from "./phase-blocker.ts";
import { writeDurableFile } from "./durable-file.ts";
import type { WorkflowRecipe } from "../../workflow/compiler.ts";
import { composePromptBundle, type PromptBundle } from "../../workflow/prompt-composition.ts";
import { PhaseGateFailure } from "../../workflow/engine.ts";
import {
  effectivePhaseRoute,
  requestedPhaseRoute,
  retainedRolePolicy,
  routeSelectionProvenance,
} from "../../workflow/phase-routing.ts";
import { buildReviewWorkflow } from "../../workflow/recipes/build-review.ts";
import { simpleSdlcWorkflow } from "../../workflow/recipes/simple-sdlc.ts";
import type { OwnerTerminal } from "../tty.ts";
import {
  nextRevision,
  persistAttempt,
  readAttempt,
  type AttemptAdvancementGuard,
  type AttemptEvent,
  type AttemptProjector,
  type AttemptStatus,
} from "./attempt.ts";
import {
  // The one realpath-contained artifact reader (H11: B8-02); rework keeps no copy.
  artifactReader,
  assertProductionConfigSnapshot,
  // The silence timer's cancel, which must never become an unhandled rejection (H15, H17).
  cancelOrRecord,
  ProductionRouteUnavailable,
  ProductionWorkflowUnsupported,
  requestOutput,
} from "./production-run.ts";
import {
  REVIEW_HEADROOM_CALLS,
  ReplacementReviewEvidenceInvalid,
  coalescedPersistableEvents,
  createReviewRunState,
  planIntentFrom,
  prepareReview,
  resolveReviewRoute,
  reviewFailureBlocker,
  reviewPhasesOf,
  type PreparedReview,
  type ReviewRoute,
} from "./review-phase.ts";
import {
  assertPromptCompositionCurrent,
  candidateGateEvidence,
  journalEvidenceRows,
  readAttemptEvidence,
  recordedReviews,
  recordedRoutes,
  type RecordedRoute,
} from "./review-record.ts";

const { chmod, mkdir, readFile, realpath, writeFile } = fs;

/**
 * Observe the worktree pins without throwing; see the note on the twin in
 * production-run.ts. An observation that fails must not strand the occurrence
 * holding an intent with no result.
 */
function observePins(worktree: string): { clean: boolean; head: string | null } {
  try {
    const runner = systemGitRunner(worktree);
    const clean = isWorktreeClean(runner);
    const head = runGit(runner, ["rev-parse", "HEAD"]).trim();
    return { clean, head: /^[0-9a-f]{40}$/u.test(head) ? head : null };
  } catch {
    return { clean: false, head: null };
  }
}

/** This dispatch site's ledger identity. */
const REWORK_DISPATCHER = "rework/owner-gates" as const;

/** A configured command whose recovery the ledger refuses to decide. Never an ordinary gate failure. */
class CommandLedgerRefusal extends Error {
  constructor(gateId: string, reason: string) {
    super(`configured command ${gateId} cannot be recovered: ${reason}`);
    this.name = "CommandLedgerRefusal";
  }
}

/**
 * The tier fork, as the lifecycle already draws it.
 *
 * A T1 rework is the builder phase and the host gates, and L12 carries it home.
 * A T2 rework is the same builder phase plus the opposite-provider review the
 * tier bought — `guards.ts` makes L11 require `tier >= 2` and makes L12 forbid
 * it, so there is no third shape either branch could take.
 */
const T1_SUPPORTED = new Set(["build", "plan-build-test"]);
const T2_SUPPORTED = new Map<string, WorkflowRecipe>([
  [buildReviewWorkflow.id, buildReviewWorkflow],
  [simpleSdlcWorkflow.id, simpleSdlcWorkflow],
]);
const OWNER = HOST_AUTHOR;
const MAX_EVIDENCE = 4_000;

export function nextReworkPhaseOrdinal(evidence: readonly AttemptEvidence[]): number {
  return evidence.reduce(
    (highest, record) => record.type === "phase" ? Math.max(highest, record.phase.ordinal) : highest,
    0,
  ) + 1;
}

const HOST = globalThis as unknown as {
  process: { env: Readonly<Record<string, string>> };
  AbortController: new () => { signal: Parameters<TransportBroker["startProcess"]>[2]; abort(reason?: unknown): void };
  setTimeout(callback: () => void, milliseconds: number): unknown;
  clearTimeout(timer: unknown): void;
};

/** The abort and cancel reason the builder's silence timer gives; `blocker` reads it as `silence`. */

export class OwnerReworkDefectRequired extends Error {
  constructor() {
    super("awsf rework requires a concrete named defect, not blank or generic retry text");
    this.name = "OwnerReworkDefectRequired";
  }
}

export class OwnerReworkCredentialRejected extends Error {
  constructor(source: string) {
    super(`owner rework rejected ${source}: credential-shaped data is never persisted or sent to a provider`);
    this.name = "OwnerReworkCredentialRejected";
  }
}

export class ReworkCandidateMismatch extends Error {
  constructor(detail: string) {
    super(`owner rework candidate relationship mismatch: ${detail}`);
    this.name = "ReworkCandidateMismatch";
  }
}

export class ReworkRouteMismatch extends Error {
  constructor(detail: string) {
    super(`configured builder route mismatch: ${detail}; no fallback or substitution is permitted`);
    this.name = "ReworkRouteMismatch";
  }
}

/**
 * The attempt's tier and its workflow's tier disagree, so neither branch is the
 * one this attempt bought.
 *
 * This used to refuse T2 outright, on the reasoning that a reworked candidate
 * no review had read could never satisfy L20. That was true of the COMMAND and
 * never of the contract — L11 has demanded `tier >= 2` out of GATING all along
 * — and the missing half is now built: a T2 rework runs the builder, re-composes
 * the review context, runs the opposite-provider review, and takes L15 home.
 * What remains refused here is a genuine mismatch, where the recorded tier is
 * not the tier of the recipe the rework would have to re-run.
 */
export class ReworkTierUnsupported extends Error {
  readonly tier: number;
  constructor(tier: number, workflow: string, recipeTier: number, attempt: AdviceSelector) {
    super(
      `this attempt records tier ${tier} but workflow ${JSON.stringify(workflow)} is a tier-${recipeTier} recipe, ` +
        `so owner rework cannot tell which branch it bought; ${renderOwnerAlternatives(attempt)}; a fresh attempt must use the intended tier`,
    );
    this.name = "ReworkTierUnsupported";
    this.tier = tier;
  }
}

/**
 * A T2 rework buys three calls before it starts: the builder, the review, and
 * the review's single permitted retry.
 *
 * Refused BEFORE anything is spent, in words, the way the replacement review
 * already does. Without it the builder's call is spent and the attempt then
 * strands in GATING holding a candidate it cannot afford to have reviewed —
 * which is the exact failure the ceiling was supposed to prevent, arriving one
 * call too late to prevent it.
 */
export class ReworkHeadroomInsufficient extends Error {
  constructor(remaining: number, required: number, tier: number, attempt: AdviceSelector) {
    super(
      `a T${tier} owner rework needs ${required} calls of headroom — one for the builder, one for the review, and one for its single permitted retry — ` +
        `and this attempt has ${remaining}; insufficient headroom; ${renderHeadroomAdvice(attempt, Math.max(1, required - remaining))}`,
    );
    this.name = "ReworkHeadroomInsufficient";
  }
}

export interface ReworkInfrastructure {
  adapterFor(entry: AdapterEntry, adapterId: string, config: AwsfConfig): HarnessAdapter | null;
  createBroker(options: BrokerOptions): TransportBroker;
  runCommand(executable: string, argv: readonly string[], options: SystemCommandOptions): ReturnType<typeof runSystemCommand>;
  writeSystemPrompt(text: string, directory: string): Promise<string>;
  now(): string;
  sandboxProbe?: SandboxProbe;
}

const DEFAULT_INFRASTRUCTURE: ReworkInfrastructure = {
  adapterFor: (_entry, adapterId, config) => registeredAdapter(config.adapters, adapterId, config.runtime),
  createBroker: (options) => new ProcessTransportBroker(options),
  runCommand: (executable, argv, options) => runSystemCommand(executable, argv, options),
  writeSystemPrompt: writeSystemPromptFile,
  now: () => new Date().toISOString(),
};

export interface ReworkCommandOptions {
  readonly attemptDir: string;
  /** Masked inside the sandbox namespace; see `policy/sandbox-broker.ts`. */
  readonly stateRoot: string;
  readonly defect: string;
  readonly instruction?: string;
  readonly terminal: OwnerTerminal;
  readonly config: AwsfConfig;
  readonly configPath: string;
  readonly projectRecord?: AttemptProjector;
  readonly assertAdvancement?: AttemptAdvancementGuard;
  readonly assertLaunchProjection?: (sessionId: string) => void;
  readonly infrastructure?: Partial<ReworkInfrastructure>;
}

export interface ReworkCommandResult {
  readonly status: AttemptStatus;
  readonly confirmed: boolean;
}

interface PriorBuild {
  readonly envelopeId: string;
  readonly summary: string;
  readonly changedFiles: readonly string[];
}

interface Route extends PromptBundle {
  readonly agent: AgentDefinition;
  readonly adapterId: string;
  readonly adapter: HarnessAdapter;
  readonly model: ModelInfo;
  readonly provenance: RouteSelectionProvenance;
}

interface CandidateInspection {
  readonly candidate: string;
  readonly summary: string;
}

interface ObservedProcessOutcome {
  readonly status: "EXITED" | "FAILED" | "CANCELLED";
  readonly exitCode: number | null;
  readonly endedAt: string;
  /** True only when the adapter already settled the process outcome. */
  readonly settled: boolean;
}

function observedProcessOutcome(event: NormalizedEvent, endedAt: string): ObservedProcessOutcome | null {
  switch (event.kind) {
    case "run.completed":
      return {
        status: event.exitCode === null ? "FAILED" : "EXITED",
        exitCode: event.exitCode,
        endedAt,
        settled: event.exitCode !== null,
      };
    case "run.failed":
      return { status: "FAILED", exitCode: null, endedAt, settled: true };
    case "run.cancelled":
      return { status: "CANCELLED", exitCode: null, endedAt, settled: true };
    default:
      return null;
  }
}

function bounded(value: string, maximum = MAX_EVIDENCE): string {
  return scrubAndClip(value, maximum);
}

function safeTail(value: string, maximum = TEST_OUTPUT_TAIL_MAX_CHARS): string {
  return scrubAndClip(value, maximum, "", "end");
}

function credentialSafeText(value: string, source: string, rejectPriorRedaction = false): string {
  const scrubbed = scrubCredentialString(value);
  if (scrubbed !== value || (rejectPriorRedaction && value.includes(REDACTED_VALUE))) {
    throw new OwnerReworkCredentialRejected(source);
  }
  return scrubbed;
}

function credentialSafeValue<T>(value: T, source: string): T {
  const scrubbed = scrubCredentials(value);
  if (JSON.stringify(scrubbed) !== JSON.stringify(value)) {
    throw new OwnerReworkCredentialRejected(source);
  }
  return scrubbed;
}

function safeFailure(error: unknown): Error {
  const failure = error instanceof Error ? error : new Error(String(error));
  return scrubCredentialString(`${failure.name}: ${failure.message}`) === `${failure.name}: ${failure.message}`
    ? failure
    : new OwnerReworkCredentialRejected("failure detail");
}

export function assertConcreteReworkDefect(defect: string): string {
  const normalized = defect.trim().replace(/\s+/g, " ");
  const generic = /^(?:please\s+)?(?:fix(?:\s+it)?|retry|try\s+again|rework|redo|do\s+better|make\s+it\s+better)[.!]?$/i;
  if (normalized.length < 8 || normalized.split(" ").length < 2 || generic.test(normalized)) {
    throw new OwnerReworkDefectRequired();
  }
  return credentialSafeText(normalized, "owner defect");
}

/** Owner-rework seam retained for the three-path prompt-bundle characterization. */
export async function readReworkPromptPair(
  configPath: string,
  agent: AgentDefinition,
): Promise<PromptBundle> {
  return composePromptBundle({ configPath, agent });
}

export function decodePriorBuildRow(bytes: Uint8Array): PriorBuild | null {
  const malformed = "owner rework refuses a malformed prior-build journal row";
  let record: unknown;
  try { record = JSON.parse(decodePersistenceUtf8(bytes)); }
  catch { throw new Error(malformed); }
  if (!readoutObject(record) || !readoutObject(record.event) ||
      (Object.hasOwn(record, "source_seq") && !isPositiveSafeSequence(record.source_seq))) throw new Error(malformed);
  const evidence = record.event.evidence;
  if (evidence === undefined) return null;
  if (!readoutObject(evidence)) throw new Error(malformed);
  if (evidence.type !== "envelope") return null;
  const envelope = evidence.envelope;
  if (!readoutObject(envelope)) throw new Error(malformed);
  if (envelope.schemaId !== BUILD_OUTPUT_SCHEMA_ID || envelope.valid === false) return null;
  const payload = envelope.payload;
  if (envelope.valid !== true || !readoutAtom(envelope.envelopeId) || !readoutObject(payload) ||
      payload.schema !== BUILD_OUTPUT_SCHEMA_ID || (payload.producerStatus !== "success" && payload.producerStatus !== "failure") ||
      !readoutText(payload.summary) || payload.summary.length === 0 || !Array.isArray(payload.changedFiles) ||
      !payload.changedFiles.every(readoutClaimPath)) throw new Error(malformed);
  return {
    envelopeId: credentialSafeText(envelope.envelopeId, "prior envelope reference", true),
    summary: bounded(credentialSafeText(payload.summary, "prior envelope summary", true), 1_000),
    changedFiles: Object.freeze(payload.changedFiles.slice(0, 100).map((path) =>
      credentialSafeText(path, "prior envelope file declaration", true))),
  };
}

async function priorBuild(attemptDir: string): Promise<PriorBuild> {
  const bytes = await readFile(join(attemptDir, "journal.jsonl"));
  let latest: PriorBuild | null = null;
  for (const row of journalEvidenceRows(bytes)) latest = decodePriorBuildRow(row) ?? latest;
  if (latest !== null) return latest;
  throw new Error("owner rework requires the retained valid prior build envelope; none was found in the journal");
}

function inspectCandidate(status: AttemptStatus): CandidateInspection {
  if (status.worktree === null || status.baseSha === null || status.candidateSha === null) {
    throw new ReworkCandidateMismatch("attempt does not record a managed worktree, base, and candidate");
  }
  const canonical = systemGitRunner(status.repository);
  const worktree = systemGitRunner(status.worktree);
  assertClean(status.repository, "before", canonical);
  assertClean(status.worktree, "before", worktree);
  const canonicalHead = runGit(canonical, ["rev-parse", "HEAD"]).trim();
  const canonicalBase = runGit(canonical, ["rev-parse", `${status.baseSha}^{commit}`]).trim();
  const observedBase = runGit(worktree, ["rev-parse", `${status.baseSha}^{commit}`]).trim();
  const observedCandidate = runGit(worktree, ["rev-parse", `${status.candidateSha}^{commit}`]).trim();
  const worktreeHead = runGit(worktree, ["rev-parse", "HEAD"]).trim();
  if (canonicalHead !== status.baseSha || canonicalBase !== status.baseSha || observedBase !== status.baseSha) {
    throw new ReworkCandidateMismatch(`canonical HEAD/base must all equal recorded base ${status.baseSha}; observed ${canonicalHead}, ${canonicalBase}, ${observedBase}`);
  }
  if (observedCandidate !== status.candidateSha || worktreeHead !== status.candidateSha) {
    throw new ReworkCandidateMismatch(`recorded candidate and worktree HEAD must both equal ${status.candidateSha}; observed ${observedCandidate}, ${worktreeHead}`);
  }
  const ancestry = worktree(["merge-base", "--is-ancestor", status.baseSha, status.candidateSha]);
  if (ancestry.status !== 0) throw new ReworkCandidateMismatch("recorded candidate is not descended from the canonical base");
  const identities = runGit(worktree, ["show", "-s", "--format=%an <%ae>|%cn <%ce>", status.candidateSha]).trim();
  if (identities !== `${OWNER}|${OWNER}`) throw new ReworkCandidateMismatch(`prior candidate is not host-created under the owner identity: ${identities}`);
  return {
    candidate: status.candidateSha,
    summary: bounded(credentialSafeText(
      runGit(worktree, ["show", "--stat", "--oneline", "--format=%s", status.candidateSha]).trim(),
      "candidate summary",
      true,
    ), 2_000),
  };
}

/** The T2 recipe this rework must re-run and review, or `null` for the T1 branch. */
function validateAttempt(status: AttemptStatus, config: AwsfConfig): WorkflowRecipe | null {
  const t2 = T2_SUPPORTED.get(status.workflow);
  if (t2 === undefined && !T1_SUPPORTED.has(status.workflow)) {
    throw new ProductionWorkflowUnsupported(status.workflow, "owner rework re-runs a single writable builder phase");
  }
  if (!config.workflows.enabled.includes(status.workflow)) {
    throw new ProductionWorkflowUnsupported(status.workflow, "not enabled by the effective config");
  }
  const recipeTier = t2?.tier ?? 1;
  if (status.tier !== recipeTier) throw new ReworkTierUnsupported(status.tier, status.workflow, recipeTier, status);
  if (config.project.slug !== status.project) throw new Error("attempt and config project do not match");
  assertProductionConfigSnapshot(config, status.configSnapshotJson);
  return t2 ?? null;
}

async function resolveRoute(
  status: AttemptStatus,
  config: AwsfConfig,
  configPath: string,
  infra: ReworkInfrastructure,
  governingBuilder: RecordedRoute | null,
): Promise<Route> {
  const role = config.agents.find((candidate) => candidate.name === "builder");
  if (role === undefined || role.writes.length === 0) throw new ProductionRouteUnavailable("builder", "supported owner rework requires the configured writable builder phase");
  const selection = requestedPhaseRoute(config, "builder", role, status.routeOverrides);
  const agent = selection.agent;
  if (!retainedRolePolicy(selection.policy, agent)) throw new ReworkRouteMismatch("phase routing changed the builder's role policy");
  const entry = config.adapters[agent.harness.adapter];
  if (entry === undefined || entry.enabled === false) throw new ProductionRouteUnavailable(agent.harness.adapter, "route is disabled or undeclared");
  const adapter = infra.adapterFor(entry, agent.harness.adapter, config);
  if (adapter === null) throw new ProductionRouteUnavailable(agent.harness.adapter, "adapter kind has no production binding");
  const available = await adapter.isAvailable();
  if (available.status !== "available") throw new ProductionRouteUnavailable(agent.harness.adapter, available.detail ?? available.code ?? "blocked");
  const model = credentialSafeValue(await adapter.getModelInfo(agent.model), "configured model route");
  const effective = effectivePhaseRoute(selection.requested, adapter.id, model);
  const provenance = routeSelectionProvenance({ requested: selection.requested, effective });
  const prompts = await readReworkPromptPair(configPath, agent);
  assertPromptCompositionCurrent(prompts, governingBuilder, "builder");
  return {
    agent,
    adapterId: agent.harness.adapter,
    adapter,
    model,
    provenance,
    ...prompts,
  };
}

function reworkPrompt(status: AttemptStatus, defect: string, prior: PriorBuild, route: Route): string {
  const request = bounded(credentialSafeText(status.request, "persisted original request", true), 2_000);
  const userPrompt = injectOutputSchema(route.userPrompt, "awsf.build-output/v1", {
    [PREVIOUS_ENVELOPE_PLACEHOLDER]: "See the exact retained envelope reference and bounded summary above.",
  });
  const handoff = [
    userPrompt,
    "",
    "Owner-authorized fresh rework call (L19). This is not a same-session correction.",
    `Concrete defect: ${defect}`,
    `Exact prior candidate: ${status.candidateSha}`,
    `Prior build envelope reference: ${prior.envelopeId}`,
    `Bounded prior build summary: ${prior.summary}`,
    `Prior declared files: ${prior.changedFiles.join(", ") || "(none)"}`,
    `Original bounded request: ${request}`,
    `Write policy: ${route.agent.writes.join(", ")}`,
    "Edit only the named defect on top of the exact prior candidate. Do not commit, change HEAD, route work, broaden scope, or touch protected paths. The host owns Git and all gates.",
  ].join("\n");
  return credentialSafeText(handoff, "final provider prompt", true);
}

async function validateMaterializedSystemPrompt(
  adapterId: string,
  runtimeDir: string,
  systemPromptPath: string,
  expectedText: string,
): Promise<void> {
  credentialSafeText(systemPromptPath, "private system prompt path", true);
  assertPrivateSystemPrompt(adapterId, systemPromptPath);
  const runtimePhysical = await realpath(runtimeDir);
  const promptPhysical = await realpath(systemPromptPath);
  const fromRuntime = relative(runtimePhysical, promptPhysical);
  if (!isContainedRelativePath(fromRuntime)) {
    throw new AdapterError(adapterId, "E_REDACTION", "the private system prompt file is outside its session runtime");
  }
  const materialized = credentialSafeText(
    await readFile(promptPhysical, "utf8"),
    "materialized system prompt",
    true,
  );
  if (materialized !== expectedText) {
    throw new AdapterError(adapterId, "E_REDACTION", "the materialized system prompt differs from the credential-checked prompt");
  }
}

function preflightDescriptor(
  route: Route,
  request: ModelRequest,
  finalize: (spec: ProcessSpec) => ProcessSpec,
): ProcessSpec {
  const path = request.systemPromptPath;
  if (path === undefined) throw new Error("owner rework requires a private system prompt path");
  credentialSafeText(path, "private system prompt path", true);
  assertPrivateSystemPrompt(route.adapter.id, path);
  const spec = credentialSafeValue(finalize(route.adapter.buildSpec(request)), "final process descriptor");
  if (spec.shell !== false || spec.stdin !== request.prompt || spec.cwd !== request.cwd) {
    throw new AdapterError(route.adapter.id, "E_REDACTION", "the final owner-rework descriptor changed its prompt, cwd, or shell policy");
  }
  if (spec.argv.filter((argument) => argument === path).length !== 1) {
    throw new AdapterError(route.adapter.id, "E_REDACTION", "the final owner-rework descriptor must reference the one validated private system prompt path exactly once");
  }
  const privateText = [request.prompt, route.systemPrompt, route.userPrompt];
  if (spec.argv.some((argument) => privateText.some((text) =>
    text.length > 0 && (argument === text || (text.length >= 32 && argument.includes(text)))))) {
    throw new AdapterError(route.adapter.id, "E_REDACTION", "private prompt content appeared in argv");
  }
  return spec;
}

function sumUsage(events: readonly NormalizedEvent[]): TokenUsage {
  const fields = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "reasoningTokens"] as const;
  const totals: Record<(typeof fields)[number], number | null> = {
    inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null,
  };
  let reasoningRelation: TokenUsage["reasoningRelation"] = "unknown";
  for (const event of events) {
    if (event.kind !== "usage") continue;
    reasoningRelation = event.usage.reasoningRelation;
    for (const field of fields) if (event.usage[field] !== null) totals[field] = (totals[field] ?? 0) + event.usage[field]!;
  }
  return { ...totals, reasoningRelation };
}

function contextTokens(usage: TokenUsage): number | null {
  return usage.inputTokens === null && usage.outputTokens === null ? null : (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
}

function reportWith(report: GateReport, prefix: string, other: GateReport): GateReport {
  for (const check of other.checks) report.check(`${prefix}:${check.item}`, check.ok, check.note);
  return report;
}

function routeEventExact(event: NormalizedEvent, route: Route): void {
  if (event.kind === "run.started") {
    if (event.adapter !== route.adapter.id || event.requestedModel !== route.model.requestedModel) {
      throw new ReworkRouteMismatch(`run.started reported ${event.adapter}/${event.requestedModel}, expected ${route.adapter.id}/${route.model.requestedModel}`);
    }
  }
  if (event.kind === "model.resolved") {
    if (event.adapter !== route.adapter.id || event.provider !== route.model.provider || event.requestedModel !== route.model.requestedModel) {
      throw new ReworkRouteMismatch(`model.resolved reported ${event.adapter}/${event.provider}/${event.requestedModel}, expected ${route.adapter.id}/${route.model.provider}/${route.model.requestedModel}`);
    }
  }
}

function blocker(error: unknown): { code: string; detail: string } {
  const failure = safeFailure(error);
  const detail = `${failure.name}: ${failure.message}`;
  if (failure instanceof PermissionBreach) return { code: "permission-breach", detail };
  if (failure instanceof AdapterError && failure.code === "E_QUOTA_EXHAUSTED") return { code: "quota-exhausted", detail };
  return phaseBlocker(error, detail) ?? phaseBlocker(failure, detail) ?? { code: "phase-abort", detail };
}

/** Owner-facing production implementation of the literal L19 spawn edge. */
async function runReworkCommand(options: ReworkCommandOptions): Promise<ReworkCommandResult> {
  const defect = assertConcreteReworkDefect(options.defect);
  const instructionText = options.instruction === undefined ? null : ownerText(options.instruction);
  credentialSafeValue(options.config, "configured owner rework data");
  const configuredInfra: ReworkInfrastructure = { ...DEFAULT_INFRASTRUCTURE, ...options.infrastructure };
  const delegatedReservations = new Set<string>();
  const uncertainReservations = new Set<string>();
  const infra: ReworkInfrastructure = { ...configuredInfra, createBroker: brokerOptions => {
    const delegate = configuredInfra.createBroker(brokerOptions);
    return { startProcess: async (registration, spec, signal) => {
      const reservationId = reservationIdOf(registration);
      try {
        const transport = await delegate.startProcess(registration, spec, signal);
        delegatedReservations.add(reservationId);
        return transport;
      } catch (error) {
        // These typed broker refusals all happen before the launcher barrier creates a child.
        // Every other rejection has an unknown effect: keep any held liability and never retry.
        if (!(error instanceof SpawnRegistrationInvalid || error instanceof ExecutableNotFound || error instanceof IllegalSpawnSite)) {
          uncertainReservations.add(reservationId);
        }
        throw new ReworkRouteMismatch(`broker launch outcome is uncertain: ${error instanceof Error ? error.message : String(error)}`);
      }
    } };
  } };
  let status = await readAttempt(options.attemptDir);
  credentialSafeText(status.request, "persisted original request", true);

  // Ask the normative machine before Git or route I/O. This is a decision only;
  // the reservation is not made until after the human confirms.
  transition({
    from: status.lifecycleState, to: "RUNNING", actor: "human", tier: status.tier,
    reason: { source: "human", detail: defect }, interactive: options.terminal.interactive,
    budget: status.budget, spawn: { cost: 1 },
    evidence: { candidateSha: status.candidateSha ?? "", reworkRequest: defect, gatesInvalidated: true, reviewInvalidated: true },
  });
  const recipe = validateAttempt(status, options.config);
  const firstInspection = inspectCandidate(status);
  const prior = await priorBuild(options.attemptDir);
  const governingEvidence = await readAttemptEvidence(options.attemptDir);
  // A rework rebuilds the candidate, so every visual verdict it could carry
  // would come from a phase that never received the bound references.
  await refuseUndeliveredVisualPhases(options.attemptDir, "all", "rework");
  const governingReviewPhaseIds = new Set(
    recordedReviews(governingEvidence, status.sessionId).map((review) => review.phaseId),
  );
  const governingRoutes = recordedRoutes(governingEvidence, governingReviewPhaseIds);
  const route = await resolveRoute(status, options.config, options.configPath, infra, governingRoutes.worker);
  // A T2 rework will spend on both sides. Validate its review selection now,
  // before the owner confirms and before L19 can reserve the builder call; the
  // route is resolved again against the newly recorded builder immediately
  // before review so a post-confirmation drift still fails closed.
  let previewReviewRoute: ReviewRoute | null = null;
  if (recipe !== null) {
    const phases = reviewPhasesOf(recipe);
    previewReviewRoute = await resolveReviewRoute({
      config: options.config,
      configPath: options.configPath,
      infra,
      recipe,
      reviewPhaseId: phases.review,
      workerProvider: route.model.provider,
      priorReview: governingRoutes.review,
      routeOverrides: status.routeOverrides,
      degraded: status.reviewDegradation !== null,
      // Selection only. The review does not launch here, so a reviewer that is
      // momentarily unavailable must not refuse the rework the owner has not
      // even confirmed yet; the pre-review resolution asks for availability.
      requireAvailable: false,
    });
  }
  const displayedRevision = status.revision;
  const displayedOrdinal = nextReworkPhaseOrdinal(governingEvidence);
  const originalBundle = await readReworkPromptPair(options.configPath, route.agent);
  if (originalBundle.systemPrompt !== route.systemPrompt || originalBundle.userPrompt !== route.userPrompt) throw new ReworkRouteMismatch("prompt changed during preflight");
  const originalInput = reworkPrompt(status, defect, prior, route);
  const remainingCalls = ceilingFor(status.tier, status.budget.ceiling) - status.budget.callsSpent - status.budget.callsReserved;
  const remainingOwner = status.budget.allowance.ownerReentries - status.budget.ownerReentries;
  // The T2 branch buys a review as well as a builder, so its whole cost is
  // refused up front rather than one call into it. The T1 branch is left
  // exactly as it was: it buys one call, and the ledger refuses that itself.
  if (recipe !== null) {
    const required = 1 + REVIEW_HEADROOM_CALLS;
    if (remainingCalls < required) {
      throw new ReworkHeadroomInsufficient(remainingCalls, required, status.tier, status);
    }
  }
  options.terminal.write(`Candidate SHA: ${firstInspection.candidate}`);
  options.terminal.write(`Summary: ${firstInspection.summary}`);
  options.terminal.write(`Route: ${route.adapterId} / ${route.model.provider} / ${route.agent.model}`);
  options.terminal.write(`Budget: ${remainingCalls} call(s) and ${remainingOwner} owner re-entry allowance(s) remain`);
  options.terminal.write("This act spends one owner re-entry, invalidates every candidate gate and review, and gives up the option to land or cancel the current candidate unchanged.");
  if (recipe !== null) {
    const reviewLabel = previewReviewRoute!.provenance.review.mode === "same-provider-degraded"
      ? "EXPLICIT DEGRADED same-provider review (reduced independence)"
      : "mandatory opposite-provider review";
    options.terminal.write(
      `This T${status.tier} rework spends one call on the builder and one on the ${reviewLabel} of the new candidate, ` +
        "and holds one more for that review's single permitted retry.",
    );
    options.terminal.write("The end-user journey attestation does not survive a new candidate; `awsf journey` runs again before landing.");
  } else {
    options.terminal.write("This T1 rework spends exactly one builder call; any correction would require separate remaining allowance and call headroom.");
  }
  options.terminal.write(`Defect: ${defect}`);
  if (instructionText !== null) options.terminal.write(`Supplement recipient: owner-rework-${status.budget.ownerReentries + 1}, phase ${displayedOrdinal}. Exact instruction (JSON string): ${JSON.stringify(instructionText)}\nThis is separate from the defect and grants no extra calls, corrections, tools or write access.`);
  const confirmed = await options.terminal.confirm(`Rework exact candidate ${firstInspection.candidate}?`);
  if (!confirmed) return { status, confirmed: false };

  return withExecutionLease(options.attemptDir, async () => {
    if ((await readAttempt(options.attemptDir)).revision !== displayedRevision) throw new ReworkCandidateMismatch("rework anchor changed after confirmation");
  }, async operationId => {
  // Close every display-to-launch race before the L19 record becomes durable.
  status = await readAttempt(options.attemptDir);
  if (status.revision !== displayedRevision || canonicalJson(await priorBuild(options.attemptDir)) !== canonicalJson(prior) ||
      canonicalJson(await readReworkPromptPair(options.configPath, route.agent)) !== canonicalJson(originalBundle)) throw new ReworkCandidateMismatch("rework input changed after confirmation");
  credentialSafeText(status.request, "persisted original request", true);
  validateAttempt(status, options.config);
  const secondInspection = inspectCandidate(status);
  if (secondInspection.candidate !== firstInspection.candidate) throw new ReworkCandidateMismatch("candidate changed after confirmation");
  // Evidence can advance while the owner is considering the prompt. Derive the
  // ordinal from the journal state this confirmed launch actually proceeds on.
  const launchEvidence = await readAttemptEvidence(options.attemptDir);
  const builderOrdinal = nextReworkPhaseOrdinal(launchEvidence);
  const available = await route.adapter.isAvailable();
  if (available.status !== "available") throw new ProductionRouteUnavailable(route.adapterId, available.detail ?? available.code ?? "route became unavailable");
  const repeatedModel = credentialSafeValue(
    await route.adapter.getModelInfo(route.agent.model),
    "post-confirmation model route",
  );
  if (
    repeatedModel.adapter !== route.model.adapter ||
    repeatedModel.provider !== route.model.provider ||
    repeatedModel.requestedModel !== route.model.requestedModel
  ) {
    throw new ReworkRouteMismatch("adapter/provider/model changed after confirmation");
  }

  if (builderOrdinal !== displayedOrdinal || reworkPrompt(status, defect, prior, route) !== originalInput) throw new ReworkCandidateMismatch("rework phase input changed after confirmation");
  const anticipatedKey = `owner-rework-${status.budget.ownerReentries + 1}`;
  const ownerAmendment: ReworkOwnerAmendment | null = instructionText === null ? null : createOwnerAmendment({
    id: randomUUID(), text: instructionText, confirmedAt: infra.now(), binding: {
      entry: "rework", project: status.project, taskId: status.taskId, attempt: status.attempt, sessionId: status.sessionId,
      authorizationId: randomUUID(), operationId, phaseKey: anticipatedKey, phaseOrdinal: builderOrdinal,
      anchorId: `${status.sessionId}:candidate:${firstInspection.candidate}`, anchorRevision: displayedRevision,
      candidateSha: firstInspection.candidate, defectDigest: sha256(defect), ownerReentry: status.budget.ownerReentries + 1,
      logicalTurnId: `${status.sessionId}:${anticipatedKey}:run`, correctionRound: 0, priorAmendmentDigest: null,
      originalRequestDigest: sha256(status.request), originalPromptBundleDigest: sha256(canonicalJson(originalBundle)), deliveryFrontier: "rework-input",
    },
  });
  const composedInput = composeOwnerAmendment(originalInput, ownerAmendment);
  const prompt = composedInput.composedText;
  // Generation-qualified by the OWNER RE-ENTRY counter, which is the one this
  // command is about to charge. Naming it after the per-phase owner counter
  // would collide the moment a second rework ran in the same attempt, because
  // the phase in between had already zeroed that counter.
  const runtimeDir = join(options.attemptDir, "private", `owner-rework-${status.budget.ownerReentries + 1}`);
  // Private to the owner, as the review and production runtime directories are.
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  const systemPromptPath = await infra.writeSystemPrompt(route.systemPrompt, runtimeDir);
  await validateMaterializedSystemPrompt(route.adapter.id, runtimeDir, systemPromptPath, route.systemPrompt);
  const permission = openPermissionSession({
    canonicalRepository: status.repository,
    worktree: status.worktree!,
    sessionRuntime: runtimeDir,
    stateRoot: options.stateRoot,
    profile: route.agent.tools.profile,
    tools: route.agent.tools.allow,
    writes: route.agent.writes,
    protectedPaths: options.config.policy.protected_paths,
    // B10-02: seeded, Git-ignored inputs stay immutable to the rework phase.
    seedPaths: options.config.runtime.seed_paths,
    providerWritableRoots: route.adapter.providerWritableRoots?.(HOST.process.env) ?? [],
    ...(infra.sandboxProbe === undefined ? {} : { sandboxProbe: infra.sandboxProbe }),
  });
  const request: ModelRequest = {
    model: route.agent.model, prompt, systemPromptPath, cwd: status.worktree!, env: HOST.process.env,
    effort: route.agent.thinking, profile: route.agent.tools.profile, tools: route.agent.tools.allow,
  };
  // This is the actual final request and sandboxed descriptor, including the
  // materialized private path. It is validated before L19 can become durable.
  const preflightGrant = permission.sandbox(route.adapter.buildSpec(request));
  const preflightSpec = preflightDescriptor(route, request, () => preflightGrant.spec);
  const budget = new CallBudget({
    taskId: status.taskId, tier: status.tier, allowance: status.budget.allowance,
    // The attempt's own ceiling, including any owner grant.
    ...(status.budget.ceiling === undefined ? {} : { ceiling: status.budget.ceiling }),
    carried: {
      attempt: status.attempt,
      callsSpent: status.budget.callsSpent,
      correctionsAuto: status.budget.correctionsAuto,
      correctionsOwner: status.budget.correctionsOwner,
      ownerReentries: status.budget.ownerReentries,
    },
  });
  const authorization = budget.authorize({
    from: status.lifecycleState, to: "RUNNING", actor: "human", reason: { source: "human", detail: defect }, interactive: true,
    spawn: { cost: 1 },
    evidence: { candidateSha: status.candidateSha!, reworkRequest: defect, gatesInvalidated: true, reviewInvalidated: true },
  });
  const reservation = authorization.reservation!;
  const reworkNumber = budget.snapshot().ownerReentries;
  const phaseKey = `owner-rework-${reworkNumber}`;
  if (phaseKey !== anticipatedKey) throw new ReworkCandidateMismatch("owner re-entry changed before activation");
  const phaseId = `${status.sessionId}:${phaseKey}`;
  const runId = `${phaseId}:run`;
  const createdAt = infra.now();
  // The host measurement and review phases follow the post-confirmation
  // builder ordinal in order.
  let phase: PhaseEvidenceRecord = {
    phaseId, ordinal: builderOrdinal, key: phaseKey, name: "builder rework",
    kind: "agent", owner: route.agent.name,
    description: `Repair the owner-named defect on exact candidate ${status.candidateSha}`,
    status: "QUEUED", correctionCount: 0, maxCorrections: 0, errorCode: null, errorMessage: null,
    startedAt: null, endedAt: null, createdAt,
  };
  let instructionIntent = false;
  let instructionSubmitted = false;
  let processRecord: BarrierRecord | null = null;
  let processSettled = false;
  let observedProcess: ObservedProcessOutcome | null = null;
  let releasedAt: string | null = null;
  const activeTransport: { current: ProcessTransport | null } = { current: null };
  let transitionOrdinal = status.revision + 1;
  let writeQueue: Promise<void> = Promise.resolve();
  // What the shared review phase observed, when this rework reaches one. The
  // builder's own bookkeeping above stays separate: two phases in one command
  // settle two different processes, and merging them would let a builder that
  // exited cleanly answer for a reviewer that did not.
  const reviewState = createReviewRunState();
  let reviewRoute: ReviewRoute | null = null;
  let reviewPhaseDb: string | null = null;

  const persist = async (kind: AttemptEvent["kind"], update: Partial<AttemptStatus>, evidence?: AttemptEvidence): Promise<void> => {
    const operation = writeQueue.then(async () => {
      const next = nextRevision(status, update);
      status = await persistAttempt(options.attemptDir, status.revision, { kind, next, ...(evidence === undefined ? {} : { evidence }) }, options.projectRecord);
    });
    writeQueue = operation.catch(() => undefined);
    await operation;
  };
  const persistTransition = async (
    from: TaskState, to: TaskState, edgeId: EdgeId, actor: "host" | "human", source: string,
    code: string | null, detail: string | null, spawnSite: boolean, update: Partial<AttemptStatus>, amendment?: ReworkOwnerAmendment,
  ): Promise<void> => {
    const at = infra.now();
    const seq = transitionOrdinal++;
    await persist("attempt.transitioned", { lifecycleState: to, lastActivityAt: at, ...update }, {
      type: "transition", ...(amendment === undefined ? {} : {
        ownerAmendment: amendment,
        ownerApprovalId: amendment.binding.authorizationId,
        ownerOperationId: operationId,
      }), id: `${status.sessionId}:${edgeId}:${seq}`, seq,
      from, to, actor, edgeId, reasonSource: source, reasonCode: code, reasonDetail: detail, spawnSite, at,
    });
  };
  const persistPhase = async (state: string, error: Error | null = null): Promise<void> => {
    const at = infra.now();
    phase = {
      ...phase, status: state,
      startedAt: phase.startedAt ?? (state === "RUNNING" ? at : null),
      endedAt: ["SUCCEEDED", "FAILED", "CANCELLED"].includes(state) ? at : null,
      errorCode: error?.name ?? null, errorMessage: error?.message ?? null,
    };
    await persist("attempt.updated", {
      phase: { name: phase.name, state, round: 0, maximumRounds: 0 },
      lastActivityAt: at, lastActivity: `${phase.key} is ${state}`,
    }, { type: "phase", phase });
  };
  const persistGate = async (report: GateReport, candidateSha: string | null, exitCode: number | null = null, outputPath: string | null = null): Promise<void> => {
    const at = infra.now();
    await persist("attempt.updated", {}, {
      type: "gate", id: `${phaseId}:${report.gateId}`, phaseId, round: 0,
      gateId: report.gateId, kind: gateKindFor(report.gateId), candidateSha,
      passed: report.passed, exitCode, checks: report.checks,
      violations: report.checks.filter((check) => !check.ok).map((check) => `${check.item}: ${check.note}`),
      outputPath, startedAt: at, endedAt: at,
    });
  };

  try {
    // L19 and its held reservation are durable before createBroker can create a child.
    await persistTransition(authorization.result.from, "RUNNING", authorization.result.edge, "human", "human", null, defect, true, {
    budget: budget.snapshot(), gatesPass: false, requiredReviewPresent: false,
    journeyApproved: false, protectedApprovalsValid: false, blocker: null, phase: null,
    lastActivity: `L19 human rework request accepted; call ${reservation.id} held before launch`,
  }, ownerAmendment ?? undefined);
  if (ownerAmendment !== null) {
    const activation = (await readAttemptEvidence(options.attemptDir)).findLast((record) =>
      record.type === "transition" && record.edgeId === "L19" && record.ownerAmendment?.id === ownerAmendment.id);
    const expected: ReworkOwnerAmendment["binding"] = {
      entry: "rework", project: status.project, taskId: status.taskId, attempt: status.attempt, sessionId: status.sessionId,
      authorizationId: ownerAmendment.binding.authorizationId, operationId, phaseKey, phaseOrdinal: builderOrdinal,
      anchorId: `${status.sessionId}:candidate:${firstInspection.candidate}`, anchorRevision: displayedRevision,
      candidateSha: firstInspection.candidate, defectDigest: sha256(defect), ownerReentry: status.budget.ownerReentries,
      logicalTurnId: runId, correctionRound: 0, priorAmendmentDigest: null,
      originalRequestDigest: sha256(status.request), originalPromptBundleDigest: sha256(canonicalJson(originalBundle)),
      deliveryFrontier: "rework-input",
    };
    const activated = assertReworkOwnerAmendmentActivation(activation, expected, defect);
    if (activated.digest !== ownerAmendment.digest || composeOwnerAmendment(originalInput, activated).composedText !== prompt) {
      throw new Error("rework owner supplement differs from its persisted activation input");
    }
  }
  await persist("attempt.updated", {}, { type: "phase", phase });
  await persist("attempt.updated", {}, {
    type: "compiled-prompt", phaseId, name: "system", text: route.systemPrompt,
    ...route.evidence,
    lineCount: route.systemPrompt.split(/\r?\n/).length, at: infra.now(),
  });
  await persist("attempt.updated", {}, {
    type: "compiled-prompt", phaseId, name: "user", text: originalInput,
    lineCount: originalInput.split(/\r?\n/).length, at: infra.now(),
  });
  if (ownerAmendment !== null) await persist("attempt.updated", {}, { type: "compiled-prompt", phaseId,
    name: "user+owner-amendment", text: prompt, lineCount: prompt.split(/\r?\n/).length, at: infra.now() });

  const broker = infra.createBroker({
    ledger: budget,
    terminate: { graceMs: options.config.runtime.process_grace_seconds * 1_000 },
    register: async (record) => {
      processRecord = record;
      const registeredAt = infra.now();
      await persist("attempt.updated", {
        process: record.identity, budget: budget.snapshot(), lastActivityAt: registeredAt,
        lastActivity: `process ${record.runId} registered before GO`,
      }, {
        type: "process", phaseId, adapterId: route.adapterId, role: route.agent.name,
        record, status: "REGISTERED", registeredAt, releasedAt: null, endedAt: null, exitCode: null, exitSignal: null,
      });
      options.assertLaunchProjection?.(status.sessionId);
    },
    onSpent: async (record) => {
      releasedAt = infra.now();
      await persist("attempt.updated", {
        budget: budget.snapshot(), lastActivityAt: releasedAt,
        lastActivity: `L19 call ${record.reservationId} spent immediately before GO`,
      }, {
        type: "process", phaseId, adapterId: route.adapterId, role: route.agent.name,
        record, status: "RUNNING", registeredAt: releasedAt, releasedAt, endedAt: null, exitCode: null, exitSignal: null,
      });
    },
  } as BrokerOptions);

  const capturingBroker: TransportBroker = {
    startProcess: async (registration, spec, signal) => {
      const launchGrant = permission.sandbox(spec);
      const finalSpec = credentialSafeValue(launchGrant.spec, "launch process descriptor");
      if (
        JSON.stringify(finalSpec) !== JSON.stringify(preflightSpec) ||
        launchGrant.badge !== preflightGrant.badge ||
        launchGrant.mechanism !== preflightGrant.mechanism
      ) {
        throw new ReworkRouteMismatch("launch descriptor or sandbox grant changed after its privacy preflight");
      }
      const launchAt = infra.now();
      await persist("attempt.updated", {
        lastActivityAt: launchAt,
        lastActivity: `${phaseKey}: route and sandbox grant recorded before GO`,
      }, {
        type: "agent-start", phaseId, agent: route.agent.name, adapterId: route.adapterId,
        provider: route.model.provider, color: route.agent.color, requestedModel: route.agent.model,
        sandboxBadge: launchGrant.badge, sandboxMechanism: launchGrant.mechanism,
        route: route.provenance, at: launchAt,
      });
      let delivery: OwnerAmendmentDelivery | null = null;
      if (ownerAmendment !== null) {
        if (instructionIntent || finalSpec.stdin !== prompt || registration.runId !== runId) throw new ReworkRouteMismatch("owner instruction input was changed or already submitted");
        delivery = { schema: "awsf.owner-amendment-delivery/v1", amendmentId: ownerAmendment.id, amendmentDigest: ownerAmendment.digest,
          bindingDigest: sha256(canonicalJson(ownerAmendment.binding)), operationId, logicalTurnId: runId,
          originalInputDigest: composedInput.originalInputDigest, composedDigest: composedInput.composedDigest,
          state: "intent", providerAcknowledgementDigest: null };
        await persist("attempt.updated", {}, { type: "rework-instruction-delivery", phaseId, delivery, at: infra.now() });
        instructionIntent = true;
      }
      activeTransport.current = await broker.startProcess(registration, finalSpec, signal);
      if (delivery !== null) {
        await persist("attempt.updated", {}, { type: "rework-instruction-delivery", phaseId, delivery: { ...delivery, state: "submitted" }, at: infra.now() });
        instructionSubmitted = true;
      }
      return activeTransport.current;
    },
  };

    await persistPhase("RUNNING");
    const registration: BrokerProcessRegistration = {
      runId, sessionId: status.sessionId, from: "AWAITING_OWNER", to: "RUNNING", edge: "L19",
      reservationId: reservation.id, adapterId: route.adapterId, role: route.agent.name,
    };
    const controller = new HOST.AbortController();
    // The builder's silence bound from production-run.ts, which this loop
    // lacked (H17: B8-03). A provider that stays alive and writes nothing never
    // resumes the for-await, so without it `awsf rework` held the attempt in
    // RUNNING with the execution lease and the process record open, forever.
    // The adapter reads the signal only once stdout ends, so the abort alone
    // does not end the stream; the cancel does. The timer cannot await that
    // cancel, so it is held here, and a failed cancel becomes the turn's error.
    // Either way the turn fails with the silence reason and the catch below
    // settles the process and takes L8, which admits `silence`.
    const silence: { elapsed: boolean; cancelled: Promise<void>; failure: Error | null } = {
      elapsed: false, cancelled: Promise.resolve(), failure: null,
    };
    const silenceFailure = (): Error => new PhaseSilenceTimeout(silence.failure?.message ??
      `${PHASE_SILENCE_TIMEOUT_REASON}: no provider event for ${String(options.config.runtime.silence_timeout_seconds)} s`);
    let idle: unknown | null = null;
    const arm = (): void => {
      if (idle !== null) HOST.clearTimeout(idle);
      idle = HOST.setTimeout(() => {
        silence.elapsed = true;
        controller.abort(new PhaseSilenceTimeout());
        silence.cancelled = cancelOrRecord(activeTransport.current ?? undefined, PHASE_SILENCE_TIMEOUT_REASON, (failure) => { silence.failure = failure; });
      }, options.config.runtime.silence_timeout_seconds * 1_000);
      (idle as { unref?: () => void }).unref?.();
    };
    const events: NormalizedEvent[] = [];
    let output = "";
    let resolved: { model: string; provenance: ModelResolutionProvenance } | null = null;
    let terminal: NormalizedEvent | null = null;
    arm();
    try {
      for await (const event of route.adapter.execute(request, capturingBroker, registration, controller.signal)) {
        arm();
        // Accumulate original deltas before scrubbing: a shape can span any boundary.
        if (event.kind === "text.delta") output += event.text;
        const safeEvent = scrubCredentials(event);
        routeEventExact(safeEvent, route);
        events.push(safeEvent);
        if (safeEvent.kind === "model.resolved") resolved = { model: safeEvent.resolvedModel, provenance: safeEvent.provenance };
        const outcome = observedProcessOutcome(safeEvent, safeEvent.hostAt);
        if (outcome !== null) {
          terminal = safeEvent;
          observedProcess = outcome;
        }
      }
    } catch (error) {
      await silence.cancelled;
      throw silence.elapsed ? silenceFailure() : error;
    } finally {
      if (idle !== null) HOST.clearTimeout(idle);
    }
    await silence.cancelled;
    const endedAt = infra.now();
    if (observedProcess !== null) observedProcess = { ...observedProcess, endedAt };
    // Provider output is evidence, not owner input. Scrub rather than abort.
    // Consolidate text into the last delta so retained fragments cannot reassemble
    // a credential that no individual delta matched. Keep the event order/metadata.
    output = scrubCredentialString(output);
    for (const event of coalescedPersistableEvents(events, output)) {
      await persist("attempt.updated", { lastActivityAt: event.hostAt, lastActivity: `${phaseKey}: ${event.kind}` }, {
        type: "normalized-event", phaseId, event,
      });
    }
    if (processRecord !== null) {
      const outcome = observedProcess ?? {
        status: "FAILED" as const, exitCode: null, endedAt, settled: false,
      };
      await persist("attempt.updated", { process: null, lastActivityAt: outcome.endedAt }, {
        type: "process", phaseId, adapterId: route.adapterId, role: route.agent.name,
        record: processRecord, status: outcome.status,
        registeredAt: releasedAt ?? outcome.endedAt, releasedAt, endedAt: outcome.endedAt,
        exitCode: outcome.exitCode, exitSignal: null,
      });
      processSettled = true;
    }
    // What the provider said before going quiet is recorded above; the turn
    // still fails as silence, never as the missing terminal that follows from it.
    if (silence.elapsed) throw silenceFailure();
    if (terminal?.kind === "run.failed") throw new AdapterError(route.adapter.id, terminal.errorCode, terminal.message);
    if (terminal?.kind === "run.cancelled") throw new AdapterError(route.adapter.id, "E_CANCELLED", terminal.reason);
    if (terminal?.kind !== "run.completed") throw new AdapterError(route.adapter.id, "E_TERMINAL_MISSING", "adapter event stream ended without a terminal");
    if (terminal.exitCode !== 0) throw new AdapterError(route.adapter.id, "E_BACKEND_FAILURE", `provider exited ${String(terminal.exitCode)}`);
    if (resolved === null) throw new AdapterError(route.adapter.id, "E_MODEL_UNRESOLVED", "adapter emitted no resolved model evidence");
    const usage = events.some((event) => event.kind === "usage") ? sumUsage(events) : UNREPORTED_TOKEN_USAGE;
    await persist("attempt.updated", { model: { resolved: resolved.model, provenance: resolved.provenance } }, {
      // Purpose is written as production writes it for a builder, so the review
      // inversion is taken against this builder and never the superseded one.
      type: "agent", phaseId, agent: route.agent.name, adapterId: route.adapterId, purpose: "build",
      provider: route.model.provider, color: route.agent.color, requestedModel: route.agent.model,
      resolvedModel: resolved.model, modelProvenance: resolved.provenance,
      contextWindow: route.model.contextWindow, usageAuthority: route.model.usageAuthority,
      usage, contextTokens: contextTokens(usage), costUsd: null, costAuthority: route.model.costAuthority, at: endedAt,
    });

    if (ownerAmendment !== null && !instructionSubmitted) throw new ReworkRouteMismatch("owner instruction never reached the actual launch");
    await persistPhase("VALIDATING");
    const parsed = parseEnvelope(output, "awsf.build-output/v1");
    const envelope = wrapEnvelope({
      envelopeId: `${phaseId}:0`, sessionId: status.sessionId, phaseId, correctionRound: 0,
      agent: route.agent.name, schemaId: "awsf.build-output/v1", createdAt: endedAt,
      rawOutputPath: join("raw", `${phaseKey}.txt`),
    }, parsed);
    const rawPath = join(options.attemptDir, envelope.rawOutputPath);
    await mkdir(dirname(rawPath), { recursive: true });
    await writeFile(rawPath, output, { mode: 0o600 });
    await chmod(rawPath, 0o600);
    const envelopePath = join(options.attemptDir, "envelopes", `${phaseKey}.json`);
    await mkdir(dirname(envelopePath), { recursive: true });
    if (existsSync(envelopePath)) throw new Error(`immutable envelope already exists: ${envelopePath}`);
    await writeFile(envelopePath, JSON.stringify(envelope), { mode: 0o600 });
    await persist("attempt.updated", {}, { type: "envelope", phaseId, envelope });

    const payload = envelope.payload as BuildOutput | null;
    const agentHead = runGit(systemGitRunner(status.worktree!), ["rev-parse", "HEAD"]).trim();
    if (agentHead !== firstInspection.candidate) {
      throw new ReworkCandidateMismatch(`agent changed HEAD to ${agentHead}; agents never commit`);
    }
    const reader = artifactReader(status.worktree!);
    const mutations = changedPaths(permission.before, captureChangeSet(status.worktree!));
    const structural = [
      envelopeValid(parsed),
      artifactsExist(payload?.artifacts ?? [], reader),
      filesNonEmpty(payload?.artifacts ?? [], reader),
      jsonParses(payload?.artifacts ?? [], reader),
      noProtectedPaths(mutations, options.config.policy.protected_paths),
      writesWithinGlobs(mutations, route.agent.writes),
      diffMatchesClaims(mutations, payload?.changedFiles ?? []),
    ];
    try { permission.enforce(); } catch (error) {
      for (const report of structural) await persistGate(report, null);
      throw error;
    }
    if (payload === null || structural.some((report) => !report.passed)) {
      for (const report of structural) await persistGate(report, null);
      throw new PhaseGateFailure(phaseKey, structural);
    }
    const beforeCommitHead = runGit(systemGitRunner(status.worktree!), ["rev-parse", "HEAD"]).trim();
    if (beforeCommitHead !== firstInspection.candidate) throw new ReworkCandidateMismatch(`agent changed HEAD to ${beforeCommitHead}; agents never commit`);
    // The default runner pins all four GIT_AUTHOR_*/GIT_COMMITTER_* to HOST_AUTHOR (H9: B8-04).
    const candidate = commitAsHost({ repository: status.worktree!, message: "fix: address owner rework request" });
    const git = systemGitRunner(status.worktree!);
    const candidateIdentities = runGit(git, ["show", "-s", "--format=%an <%ae>|%cn <%ce>", candidate]).trim();
    if (candidateIdentities !== `${OWNER}|${OWNER}`) {
      throw new ReworkCandidateMismatch(`new candidate is not host-created under the owner identity: ${candidateIdentities}`);
    }
    const parent = runGit(git, ["rev-parse", `${candidate}^`]).trim();
    if (parent !== firstInspection.candidate) throw new ReworkCandidateMismatch(`new candidate parent ${parent} is not prior candidate ${firstInspection.candidate}`);
    await persist("attempt.updated", {
      candidateSha: candidate, budget: budget.snapshot(), lastActivityAt: infra.now(),
      lastActivity: `host created owner-identity candidate ${candidate} on prior candidate ${firstInspection.candidate}`,
    });
    for (const report of structural) await persistGate(report, candidate);
    const hostCommitExists = git(["cat-file", "-e", `${candidate}^{commit}`]).status === 0;
    const advanced = headAdvanced({ baseSha: firstInspection.candidate, headSha: candidate, hostCommitExists });
    await persistGate(advanced, candidate);
    if (!advanced.passed) throw new PhaseGateFailure(phaseKey, [advanced]);
    const headBeforeHygiene = runGit(git, ["rev-parse", "HEAD"]).trim();
    const cleanBeforeHygiene = isWorktreeClean(git);
    const hygieneResult = git(["diff", "--check", `${status.baseSha!}..${candidate}`, "--"]);
    const headAfterHygiene = runGit(git, ["rev-parse", "HEAD"]).trim();
    const cleanAfterHygiene = isWorktreeClean(git);
    await assertOwnExecutionLease(options.attemptDir);
    // Read before this run's own hygiene record exists, so a dispatch point in
    // the snapshot belongs to an earlier run.
    const ledger = await readCommandLedger(options.attemptDir);
    const hygiene = candidateHygiene({
      expectedBaseSha: status.baseSha!, observedBaseSha: runGit(git, ["rev-parse", status.baseSha!]).trim(),
      expectedCandidateSha: candidate, headBefore: headBeforeHygiene, headAfter: headAfterHygiene,
      cleanBefore: cleanBeforeHygiene, cleanAfter: cleanAfterHygiene,
      exitCode: hygieneResult.status ?? -1,
      output: `${hygieneResult.stdout}${hygieneResult.stderr}${hygieneResult.error === null ? "" : `\n${hygieneResult.error}`}`,
    });
    await persistGate(hygiene, candidate, hygieneResult.status ?? -1);
    if (!hygiene.passed) throw new PhaseGateFailure(phaseKey, [hygiene]);

    const commands: TestOutput["commands"] = [];
    const commandReports: GateReport[] = [];
    const failures: string[] = [];
    let outputTail = "";
    const occurrenceKey = occurrenceKeyForRework(phaseKey, candidate);
    // Decided before the opening is written; see the note at the same point in
    // production-run.ts. A refusal must not leave behind its own exculpation.
    const ungoverned = ledgerGovernanceFailure(ledger, REWORK_DISPATCHER, occurrenceKey);
    if (ungoverned !== null) throw new CommandLedgerRefusal("owner rework gates", ungoverned);
    // Built before the opening, as in production-run.ts: gates get the
    // allowlisted env, never the host's whole environment (O6, B7-03).
    const gateEnvironment = gateEnv(HOST.process.env);
    await persist("attempt.updated", {}, { type: "command-occurrence-opened", opening: {
      schema: "awsf.command-occurrence-opened/v1", dispatcherId: REWORK_DISPATCHER,
      occurrenceKey, protocolVersion: COMMAND_LEDGER_PROTOCOL_VERSION, openedAt: infra.now(),
    } });
    const gateIds = Object.keys(options.config.gates);
    const gatesDigest = gatesConfigDigest(options.config.gates);
    const worktreeRealPath = await realpath(status.worktree!);
    for (const [gateId, configured] of Object.entries(options.config.gates)) {
      const started = performance.now();
      const cleanBefore = isWorktreeClean(git) && runGit(git, ["rev-parse", "HEAD"]).trim() === candidate;
      const outputRelative = join("raw", `command-${phaseKey}-${candidate}-${gateId}.txt`);
      const planned = planCommandRecovery(ledger, {
        dispatcherId: REWORK_DISPATCHER, occurrenceKey, gateId, gateIds,
        argvDigest: argvDigest(configured.argv), gateConfigDigest: gateConfigDigest(configured),
        gatesConfigDigest: gatesDigest, cwd: status.worktree!, worktreeRealPath,
        timeoutMs: configured.timeout_seconds * 1_000, maxOutputBytes: options.config.runtime.max_output_bytes,
        candidateSha: candidate, attempt: status.attempt, sessionId: status.sessionId,
      });
      if (planned.action === "refuse") throw new CommandLedgerRefusal(gateId, planned.reason);
      let rawCommandOutput: string;
      let exit: number;
      let durationMs: number;
      if (planned.action === "restore") {
        rawCommandOutput = await readFile(join(options.attemptDir, planned.result.outputRef!), "utf8");
        exit = planned.result.exitCode;
        durationMs = planned.result.durationMs;
      } else {
        const intentId = randomUUID();
        await persist("attempt.updated", {}, { type: "command-dispatch-intent", intent: {
          schema: "awsf.command-dispatch-intent/v1", intentId, dispatcherId: REWORK_DISPATCHER,
          occurrenceKey, gateId, origin: "phase-dispatch", phaseKey, phaseOrdinal: 0, round: 0,
          attempt: status.attempt, sessionId: status.sessionId,
          argv: [...configured.argv], argvDigest: argvDigest(configured.argv),
          cwd: status.worktree!, worktreeRealPath, timeoutMs: configured.timeout_seconds * 1_000,
          maxOutputBytes: options.config.runtime.max_output_bytes,
          gateConfigDigest: gateConfigDigest(configured), gatesConfigDigest: gatesDigest,
          candidateSha: candidate, headBefore: candidate, cleanBefore,
          dispatchedAt: infra.now(),
        } });
        const [executable, ...argv] = configured.argv;
        const result = infra.runCommand(executable!, argv, {
          timeoutMs: configured.timeout_seconds * 1_000, cwd: status.worktree!, maxBuffer: options.config.runtime.max_output_bytes,
          env: gateEnvironment,
        });
        rawCommandOutput = `${result.stdout}${result.stderr}${result.error === null ? "" : `\n${result.error}`}`;
        exit = result.status ?? -1;
        durationMs = Math.round(performance.now() - started);
        try {
          credentialSafeText(rawCommandOutput, "configured gate output");
        } catch (error) {
          // The command already ran. Without a result record this occurrence would
          // hold an intent forever and every later recovery would refuse citing an
          // unknown effect, when the actual cause is that the bytes were refused.
          const withheldPins = observePins(status.worktree!);
          await persist("attempt.updated", {}, { type: "command-dispatch-result", result: {
            schema: "awsf.command-dispatch-result/v1", intentId, outcome: "withheld",
            exitCode: exit, durationMs, outputRef: null, outputBytes: null, outputDigest: null,
            headAfter: withheldPins.head ?? candidate, cleanAfter: withheldPins.clean && withheldPins.head !== null,
            descendantQuiescence: "unproved", settledAt: infra.now(),
          } });
          throw error;
        }
        // The COMPLETE output is retained, not the bounded rendering: a bounded
        // file cannot answer a restore, so an intent recorded against one could
        // never be settled from its own evidence.
        const outputAbsolute = join(options.attemptDir, outputRelative);
        await writeDurableFile(outputAbsolute, rawCommandOutput);
        const pins = observePins(status.worktree!);
        await persist("attempt.updated", {}, { type: "command-dispatch-result", result: {
          schema: "awsf.command-dispatch-result/v1", intentId,
          outcome: result.status === null || pins.head === null ? "no-exit" : "exited",
          exitCode: exit, durationMs, outputRef: outputRelative,
          outputBytes: Buffer.byteLength(rawCommandOutput), outputDigest: retainedOutputDigest(rawCommandOutput),
          headAfter: pins.head ?? candidate,
          cleanAfter: pins.clean && pins.head !== null, descendantQuiescence: "unproved", settledAt: infra.now(),
        } });
      }
      const commandOutput = safeTail(rawCommandOutput, TEST_OUTPUT_TAIL_MAX_CHARS);
      commands.push({ gateId, argv: [...configured.argv], exitCode: exit, durationMs, outputRef: outputRelative });
      if (exit !== 0) failures.push(`${gateId} exited ${exit}`);
      outputTail = safeTail(outputTail.length === 0 ? commandOutput : `${outputTail}\n${commandOutput}`, TEST_OUTPUT_TAIL_MAX_CHARS);
      const cleanAfter = isWorktreeClean(git) && runGit(git, ["rev-parse", "HEAD"]).trim() === candidate;
      if (!cleanAfter) {
        // The remaining gates are withheld on purpose: they must not run against
        // a tree a prior command corrupted. Recording that keeps a later
        // recovery from reading their absence as work to resume.
        await persist("attempt.updated", {}, { type: "command-occurrence-closed", closure: {
          schema: "awsf.command-occurrence-closed/v1", dispatcherId: REWORK_DISPATCHER, occurrenceKey,
          reason: `${gateId} left the worktree dirty or moved the candidate`, closedAt: infra.now(),
        } });
      }
      const partial: TestOutput = {
        schema: "awsf.test-output/v1", producerStatus: exit === 0 ? "success" : "failure", summary: `${gateId} host command`,
        artifacts: [], notesForNextPhase: "owner rework host gates", passed: exit === 0,
        candidateSha: candidate, commands: [...commands], failures: [...failures], outputTail,
      };
      const report = commandsPass(partial, { gateId, argv: configured.argv }, { candidateSha: candidate, cleanBefore, cleanAfter });
      commandReports.push(report);
      if (!cleanAfter) break;
    }
    const testOutput: TestOutput = {
      schema: "awsf.test-output/v1", producerStatus: failures.length === 0 ? "success" : "failure",
      summary: failures.length === 0 ? "all configured owner-rework commands passed" : "owner-rework commands failed",
      artifacts: [], notesForNextPhase: failures.length === 0 ? "return exact candidate to owner" : "inspect retained command evidence",
      passed: failures.length === 0 && commandReports.every((report) => report.passed), candidateSha: candidate,
      commands, failures, outputTail,
    };
    const aggregate = new GateReport("commands_pass");
    for (const [index, report] of commandReports.entries()) reportWith(aggregate, commands[index]?.gateId ?? String(index), report);
    if (Object.keys(options.config.gates).length === 0) aggregate.check("configured commands", true, "no commands configured");
    await persistGate(aggregate, candidate, testOutput.passed ? 0 : -1);
    if (!testOutput.passed || !aggregate.passed) throw new PhaseGateFailure(phaseKey, [aggregate]);
    await persistPhase("SUCCEEDED");

    /**
     * The T2 half, composed while the attempt is still RUNNING.
     *
     * Everything a review needs — the persisted measurement of THIS candidate,
     * the inverted route, the composed evidence, the materialized private
     * prompt and the swept descriptor — is built before L7, so a rework that
     * could not have been reviewed halts on L8 with its candidate retained
     * rather than one call later, from a state whose only other exit is a
     * projection hold.
     */
    let prepared: PreparedReview | null = null;
    if (recipe !== null) {
      // Rework used to build this `TestOutput` in memory and never write it
      // down. The reviewer would then have been handed the retained evidence of
      // the SUPERSEDED candidate — `lastTestOutputFrom` reads the last one on
      // record and refuses anything that names another SHA — so the envelope
      // goes down before anything composes from it.
      //
      // It gets a host phase of its own, exactly as the recipes' own `tests`
      // phase does: the envelopes table is `UNIQUE (phase_id, correction_round)`
      // and the builder's own build-output already holds the builder phase's
      // round 0, so hanging a second envelope there would be refused.
      const testsKey = `${phaseKey}-tests`;
      const testsPhaseId = `${status.sessionId}:${testsKey}`;
      const testsAt = infra.now();
      const testsPhase = (state: string): PhaseEvidenceRecord => ({
        phaseId: testsPhaseId, ordinal: builderOrdinal + 1, key: testsKey, name: testsKey,
        kind: "code", owner: "host",
        description: `Retain the host measurement of reworked candidate ${candidate} for the review that judges it`,
        status: state, correctionCount: 0, maxCorrections: 0, errorCode: null, errorMessage: null,
        startedAt: testsAt, endedAt: state === "SUCCEEDED" ? infra.now() : null, createdAt: testsAt,
      });
      await persist("attempt.updated", {}, { type: "phase", phase: testsPhase("RUNNING") });
      const testsRaw = join("raw", `host-${testsKey}.txt`);
      const testsEnvelope = wrapEnvelope({
        envelopeId: `${testsPhaseId}:0`, sessionId: status.sessionId, phaseId: testsKey,
        correctionRound: 0, agent: "host", schemaId: "awsf.test-output/v1", createdAt: testsAt,
        rawOutputPath: testsRaw,
      }, parseEnvelope(JSON.stringify(testOutput), "awsf.test-output/v1"));
      await mkdir(join(options.attemptDir, "raw"), { recursive: true });
      await writeFile(join(options.attemptDir, testsRaw), JSON.stringify(testOutput), { mode: 0o600 });
      await chmod(join(options.attemptDir, testsRaw), 0o600);
      const testsEnvelopePath = join(options.attemptDir, "envelopes", `${testsKey}-0.json`);
      await mkdir(dirname(testsEnvelopePath), { recursive: true });
      if (existsSync(testsEnvelopePath)) throw new Error(`immutable envelope already exists: ${testsEnvelopePath}`);
      await writeFile(testsEnvelopePath, JSON.stringify(testsEnvelope), { mode: 0o600 });
      await persist("attempt.updated", {}, { type: "envelope", phaseId: testsPhaseId, envelope: testsEnvelope });
      await persist("attempt.updated", {
        lastActivityAt: infra.now(), lastActivity: `${testsKey}: retained the host measurement of ${candidate}`,
      }, { type: "phase", phase: testsPhase("SUCCEEDED") });

      const evidenceRecords = await readAttemptEvidence(options.attemptDir);
      const reviewPhaseIds = new Set(recordedReviews(evidenceRecords, status.sessionId).map((review) => review.phaseId));
      const recorded = recordedRoutes(evidenceRecords, reviewPhaseIds);
      const phases = reviewPhasesOf(recipe);
      // The inversion is taken against the call that produced THIS candidate —
      // the rework's own builder, whose route record was written moments ago —
      // and never against an older one.
      reviewRoute = await resolveReviewRoute({
        config: options.config, configPath: options.configPath, infra, recipe,
        reviewPhaseId: phases.review,
        workerProvider: recorded.worker?.provider,
        priorReview: recorded.review,
        routeOverrides: status.routeOverrides,
        degraded: status.reviewDegradation !== null,
      });
      const intent = planIntentFrom(evidenceRecords) ?? requestOutput(status, options.config);
      prepared = await prepareReview({
        subject: {
          attemptDir: options.attemptDir, stateRoot: options.stateRoot, sessionId: status.sessionId,
          repository: status.repository, worktree: status.worktree!,
          baseSha: status.baseSha!, candidateSha: candidate,
        },
        config: options.config, infra, recipe, reviewPhaseId: phases.review, route: reviewRoute,
        // The OWNER RE-ENTRY counter again, the same one the builder's runtime
        // directory carries, so a second rework's review can never overwrite a
        // first one's artefacts or collapse onto its gate rows.
        generation: `rw${String(reworkNumber)}`,
        intent: {
          // The owner's own words. The DEFECT is deliberately absent: the
          // builder was told what to fix, and a reviewer told what to find is
          // not a reviewer.
          request: status.request,
          goals: intent.goals,
          nonGoals: intent.nonGoals,
          acceptanceCriteria: intent.implementationSteps.flatMap((step) => step.acceptanceCriteria),
          testStrategy: intent.testStrategy,
        },
        testOutput,
        workerProvider: recorded.worker!.provider,
      });
      reviewPhaseDb = `${status.sessionId}:${prepared.phaseKey}`;
    }

    const l7 = transition({
      from: "RUNNING", to: "GATING", actor: "host", tier: status.tier, reason: { source: "git" }, interactive: false,
      budget: budget.snapshot(), evidence: { requiredPhasesTerminalSuccess: true, hostCommitCreated: true, baseSha: status.baseSha!, candidateSha: candidate },
    });
    await persistTransition("RUNNING", "GATING", l7.edge, "host", "git", null, `owner rework produced exact candidate ${candidate}`, false, {
      candidateSha: candidate, budget: budget.snapshot(), phase: null, lastActivity: "L7 entered host gating on the new exact candidate",
    });

    if (recipe === null) {
      options.assertAdvancement?.(status.sessionId, "AWAITING_OWNER");
      const l12 = transition({
        from: "GATING", to: "AWAITING_OWNER", actor: "host", tier: status.tier, reason: { source: "gate" }, interactive: false,
        budget: budget.snapshot(), evidence: { gatesPass: true, candidateSha: candidate },
      });
      await persistTransition("GATING", "AWAITING_OWNER", l12.edge, "host", "gate", null, "all fresh owner-rework gates passed", false, {
        candidateSha: candidate, budget: budget.snapshot(), gatesPass: true, requiredReviewPresent: false,
        journeyApproved: true, protectedApprovalsValid: true, blocker: null,
        lastActivity: "fresh L19 candidate and gates passed; awaiting owner",
      });
      return { status, confirmed: true };
    }

    /**
     * L11 — the spawn site the lifecycle has always had, now with a caller.
     *
     * The call is held on the exact candidate the fresh gates just cleared, and
     * the provider is the one the inversion derived by exclusion. The candidate
     * is re-read immediately before GO and again after the review answers: a
     * clean checkout of a DIFFERENT commit is invisible to `assertClean`, so
     * both reads are SHA comparisons.
     */
    const worktree = status.worktree!;
    const baseSha = status.baseSha!;
    const assertCandidatePinned = (when: string, afterAnswer: boolean): void => {
      const observed = systemGitRunner(worktree);
      const canonicalRunner = systemGitRunner(status.repository);
      const problems: string[] = [];
      const head = runGit(observed, ["rev-parse", "HEAD"]).trim();
      if (head !== candidate) problems.push(`worktree HEAD is ${head}, not the candidate ${candidate}`);
      const canonicalHead = runGit(canonicalRunner, ["rev-parse", "HEAD"]).trim();
      if (canonicalHead !== baseSha) problems.push(`canonical HEAD is ${canonicalHead}, not the recorded base ${baseSha}`);
      const dirty = worktreeStatus(observed).trim();
      if (dirty.length > 0) problems.push(`the managed worktree is not clean: ${bounded(dirty, 400)}`);
      // The same canonical read review and adoption make: a dirty checkout would
      // otherwise reach AWAITING_OWNER and be refused only at landing.
      const canonicalDirty = worktreeStatus(canonicalRunner).trim();
      if (canonicalDirty.length > 0) problems.push(`the canonical checkout is not clean: ${bounded(canonicalDirty, 400)}`);
      if (problems.length === 0) return;
      const detail = `the candidate under review moved ${when}: ${problems.join("; ")}`;
      // After the answer this is host-deterministic evidence that the tree the
      // reviewer read is not the tree the guard would approve, which is what
      // L17 admits as `review-evidence-invalid`. Before GO nothing was bought,
      // so it is an ordinary refusal instead.
      throw afterAnswer ? new ReplacementReviewEvidenceInvalid(detail) : new ReworkCandidateMismatch(detail);
    };

    const gateEvidence = candidateGateEvidence(await readAttemptEvidence(options.attemptDir), candidate, status.sessionId);
    const l11 = budget.authorize({
      from: "GATING", to: "REVIEWING", actor: "host", reason: { source: "gate" }, interactive: false,
      evidence: { gatesPass: true, candidateSha: candidate, gateEvidence }, spawn: { cost: 1 },
    });
    await persistTransition("GATING", "REVIEWING", l11.result.edge, "host", "gate", null,
      `held one call for the ${reviewRoute!.model.provider} review of the reworked candidate`, true, {
        candidateSha: candidate, budget: budget.snapshot(), gatesPass: true, requiredReviewPresent: false,
        protectedApprovalsValid: true, blocker: null,
        lastActivity: `L11 held one call for the mandatory ${reviewRoute!.model.provider} review of ${candidate}`,
      });

    const reviewOutput = await prepared!.run({
      budget,
      reservation: l11.reservation!,
      retrySubject: `${recipe.id}:${prepared!.phaseKey}:retry`,
      registration: { from: "GATING", to: "REVIEWING", edge: "L11" },
      ordinal: builderOrdinal + 2,
      state: reviewState,
      persist,
      assertBeforeGo: () => { assertCandidatePinned("between preflight and GO", false); },
      assertAfterAnswer: () => { assertCandidatePinned("between the review and L15", true); },
      ...(options.assertLaunchProjection === undefined ? {} : { assertLaunchProjection: options.assertLaunchProjection }),
    });

    options.assertAdvancement?.(status.sessionId, "AWAITING_OWNER");
    const l15 = transition({
      from: "REVIEWING", to: "AWAITING_OWNER", actor: "host", tier: status.tier, reason: { source: "gate" }, interactive: false,
      budget: budget.snapshot(),
      evidence: {
        gatesPass: true, candidateSha: candidate,
        review: { verdict: reviewOutput.verdict, reviewedSha: reviewOutput.reviewedSha, findings: reviewOutput.findings },
      },
    });
    // `journeyApproved` goes back to false, unlike the replacement review's:
    // that one changed no tree, and this one changed the tree the owner
    // attested against. L20 demands the attestation at T2, so `awsf journey`
    // runs again against the new candidate before this can land.
    await persistTransition("REVIEWING", "AWAITING_OWNER", l15.edge, "host", "gate", null,
      `${reviewRoute!.model.provider} review of the reworked candidate returned ${reviewOutput.verdict}`, false, {
        candidateSha: candidate, budget: budget.snapshot(), gatesPass: true,
        requiredReviewPresent: true, journeyApproved: false, protectedApprovalsValid: true,
        blocker: null, phase: null, process: null,
        lastActivity: `${reviewRoute!.provenance.review.mode === "same-provider-degraded" ? "DEGRADED same-provider" : "opposite-provider"} review on ${reviewRoute!.model.provider} of reworked candidate ${candidate} returned ${reviewOutput.verdict} with ${String(reviewOutput.findings.length)} finding(s)`,
      });
    return { status, confirmed: true };
  } catch (error) {
    await writeQueue;
    const failure = safeFailure(error);
    let survivorReport: TerminationReport | null = null;
    // Whichever phase was in flight owns the survivor question. Once the review
    // has a transport it is that one: the builder's already exited, and letting
    // a clean builder exit answer for a reviewer that did not would be a
    // survivor claim about the wrong process.
    const failedTransport = reviewState.activeTransport ?? activeTransport.current;
    const failedObservation = reviewState.activeTransport === null ? observedProcess : reviewState.observed;
    const processExitAlreadyObserved = failedObservation?.settled === true && failedObservation.status === "EXITED";
    if (failedTransport !== null && !processExitAlreadyObserved) {
      try { survivorReport = await failedTransport.cancel("owner rework failed closed"); }
      catch { survivorReport = null; }
    }
    // An unused reservation is released only when the broker was never asked or
    // returned a typed preflight refusal. A rejected launch with unknown effect
    // remains held; a settled launch is already spent/released in the ledger.
    for (const held of budget.outstanding()) {
      if (!delegatedReservations.has(held.id) && !uncertainReservations.has(held.id)) {
        budget.releaseOnRegistrationFailure(held.id);
      }
    }

    // persistAttempt may throw after journal+status are already durable (the
    // projector is deliberately the last fallible step). Always recover the
    // observed revision before deciding which legal halt remains available.
    status = await readAttempt(options.attemptDir);
    const recoveryAt = (() => {
      try { return credentialSafeText(infra.now(), "recovery timestamp"); }
      catch { return createdAt; }
    })();
    const recoverPersist = async (
      kind: AttemptEvent["kind"],
      update: Partial<AttemptStatus>,
      evidence?: AttemptEvidence,
    ): Promise<void> => {
      const current = await readAttempt(options.attemptDir);
      const next = nextRevision(current, update);
      const event = { kind, next, ...(evidence === undefined ? {} : { evidence }) } as AttemptEvent;
      try {
        status = await persistAttempt(options.attemptDir, current.revision, event, options.projectRecord);
      } catch {
        const observed = await readAttempt(options.attemptDir);
        if (observed.revision === next.revision) {
          status = observed;
          return;
        }
        if (observed.revision !== current.revision) {
          throw new Error("owner rework recovery found an unexpected durable revision");
        }
        // Nothing committed, so the same write is retried whole. Projection
        // stays on: a skipped projection is invisible to the projector's gap
        // check whenever it was the session's last write.
        status = await persistAttempt(options.attemptDir, current.revision, event, options.projectRecord);
      }
    };

    if (status.lifecycleState === "RUNNING") {
      if (phase.status !== "SUCCEEDED") {
        const failedPhase: PhaseEvidenceRecord = {
          ...phase, status: "FAILED", startedAt: phase.startedAt ?? recoveryAt, endedAt: recoveryAt,
          errorCode: failure.name, errorMessage: failure.message,
        };
        try {
          await recoverPersist("attempt.updated", {
            phase: { name: failedPhase.name, state: "FAILED", round: 0, maximumRounds: 0 },
            budget: budget.snapshot(), process: null, lastActivityAt: recoveryAt,
            lastActivity: `${failedPhase.key} failed closed`,
          }, { type: "phase", phase: failedPhase });
        } catch { /* L8 below is the mandatory durable settlement. */ }
      }

      // Refresh again because even a thrown phase projection may have committed.
      status = await readAttempt(options.attemptDir);
      if (
        status.lifecycleState === "RUNNING" && processRecord !== null &&
        (!processSettled || observedProcess?.settled === false)
      ) {
        const recoveryOutcome: ObservedProcessOutcome = observedProcess?.settled === true
          ? observedProcess
          : survivorReport?.terminated === true
            ? { status: "CANCELLED", exitCode: null, endedAt: recoveryAt, settled: true }
            : { status: "FAILED", exitCode: observedProcess?.exitCode ?? null, endedAt: recoveryAt, settled: false };
        try {
          await recoverPersist("attempt.updated", {
            budget: budget.snapshot(), process: null, lastActivityAt: recoveryOutcome.endedAt,
            lastActivity: `registered process ${processRecord.runId} settled ${recoveryOutcome.status}`,
          }, {
            type: "process", phaseId, adapterId: route.adapterId, role: route.agent.name,
            record: processRecord, status: recoveryOutcome.status,
            registeredAt: releasedAt ?? recoveryOutcome.endedAt, releasedAt, endedAt: recoveryOutcome.endedAt,
            exitCode: recoveryOutcome.exitCode, exitSignal: null,
          });
        } catch { /* L8 below remains the mandatory durable settlement. */ }
      }

      status = await readAttempt(options.attemptDir);
      if (status.lifecycleState === "RUNNING") {
        const terminationFailure = !processExitAlreadyObserved && activeTransport.current !== null && survivorReport === null
          ? new Error(`${failure.message}; registered process termination could not be verified`)
          : !processExitAlreadyObserved && survivorReport !== null && !survivorReport.terminated
            ? new Error(`${failure.message}; surviving processes [${survivorReport.survivors.join(", ")}]`)
            : failure;
        const reason = blocker(terminationFailure);
        const l8 = transition({
          from: "RUNNING", to: "BLOCKED", actor: "host", tier: status.tier,
          reason: { source: "process", code: reason.code, detail: reason.detail }, interactive: false,
          budget: budget.snapshot(),
        });
        const seq = transitionOrdinal++;
        await recoverPersist("attempt.transitioned", {
          lifecycleState: "BLOCKED", budget: budget.snapshot(), process: null,
          blocker: { code: reason.code, detail: reason.detail, ahead: null, behind: null },
          lastActivityAt: recoveryAt, lastActivity: reason.detail,
        }, {
          type: "transition", id: `${status.sessionId}:L8:${seq}`, seq,
          from: "RUNNING", to: "BLOCKED", actor: "host", edgeId: l8.edge,
          reasonSource: "process", reasonCode: reason.code, reasonDetail: reason.detail,
          spawnSite: false, at: recoveryAt,
        });
      }
      status = await readAttempt(options.attemptDir);
      if (status.lifecycleState !== "BLOCKED" || status.budget.callsReserved !== budget.snapshot().callsReserved || status.process !== null) {
        throw new Error("owner rework recovery did not retain the accounted liability at a BLOCKED halt");
      }
      return { status, confirmed: true };
    }
    /**
     * The T2 review failed, and REVIEWING is where the attempt is.
     *
     * An answer whose projection failed is held for database rebuild. Every
     * exited review failure takes L17 with its host-observed classification, so
     * no dead review sojourn survives after the command returns.
     */
    if (status.lifecycleState === "REVIEWING") {
      if (reviewState.answered) {
        await recoverPersist("attempt.updated", {
          budget: budget.snapshot(), process: null,
          blocker: { code: "sqlite-projection-failed", detail: failure.message, ahead: null, behind: null },
          lastActivityAt: recoveryAt, lastActivity: "owner rework review advancement held at REVIEWING until observability rebuild",
        });
        return { status, confirmed: true };
      }
      if (reviewState.phase !== null) {
        const failedReviewPhase: PhaseEvidenceRecord = {
          ...reviewState.phase, status: "FAILED",
          startedAt: reviewState.phase.startedAt ?? recoveryAt, endedAt: recoveryAt,
          errorCode: failure.name, errorMessage: failure.message,
        };
        try {
          await recoverPersist("attempt.updated", {
            phase: { name: failedReviewPhase.name, state: "FAILED", round: 0, maximumRounds: 0 },
            budget: budget.snapshot(), process: null, lastActivityAt: recoveryAt,
            lastActivity: `${failedReviewPhase.key} failed closed`,
          }, { type: "phase", phase: failedReviewPhase });
        } catch { /* the halt below is the mandatory durable settlement. */ }
      }
      status = await readAttempt(options.attemptDir);
      const registered = reviewState.processRecord as BarrierRecord | null;
      if (registered !== null && (!reviewState.processSettled || reviewState.observed?.settled === false)) {
        const outcome: ObservedProcessOutcome = reviewState.observed?.settled === true
          ? reviewState.observed
          : survivorReport?.terminated === true
            ? { status: "CANCELLED", exitCode: null, endedAt: recoveryAt, settled: true }
            : { status: "FAILED", exitCode: reviewState.observed?.exitCode ?? null, endedAt: recoveryAt, settled: false };
        try {
          await recoverPersist("attempt.updated", {
            budget: budget.snapshot(), process: null, lastActivityAt: outcome.endedAt,
            lastActivity: `registered process ${registered.runId} settled ${outcome.status}`,
          }, {
            type: "process", phaseId: reviewPhaseDb!, adapterId: reviewRoute!.adapterId, role: reviewRoute!.agent.name,
            record: registered, status: outcome.status,
            registeredAt: reviewState.releasedAt ?? outcome.endedAt, releasedAt: reviewState.releasedAt,
            endedAt: outcome.endedAt, exitCode: outcome.exitCode, exitSignal: null,
          });
        } catch { /* the halt below is the mandatory durable settlement. */ }
      }
      status = await readAttempt(options.attemptDir);
      const terminationFailure = !processExitAlreadyObserved && failedTransport !== null && survivorReport === null
        ? new Error(`${failure.message}; registered process termination could not be verified`)
        : !processExitAlreadyObserved && survivorReport !== null && !survivorReport.terminated
          ? new Error(`${failure.message}; surviving processes [${survivorReport.survivors.join(", ")}]`)
          : failure;
      const named = safeFailure(terminationFailure);
      const detail = `${named.name}: ${named.message}`;
      const reason = reviewFailureBlocker(named, detail) ?? { code: "phase-abort", detail, edge: "L17" as const };
      const l17 = transition({
        from: "REVIEWING", to: "BLOCKED", actor: "host", tier: status.tier,
        reason: { source: "process", code: reason.code, detail: reason.detail },
        interactive: false, budget: budget.snapshot(),
        evidence: { reviewTransportRetries: reviewState.transportRetries, reviewFailure: reason.code },
      });
      const seq = transitionOrdinal++;
      await recoverPersist("attempt.transitioned", {
        lifecycleState: "BLOCKED", budget: budget.snapshot(), process: null,
        blocker: { code: reason.code, detail: reason.detail, ahead: null, behind: null },
        lastActivityAt: recoveryAt, lastActivity: reason.detail,
      }, {
        type: "transition", id: `${status.sessionId}:L17:${seq}`, seq,
        from: "REVIEWING", to: "BLOCKED", actor: "host", edgeId: l17.edge,
        reasonSource: "process", reasonCode: reason.code, reasonDetail: reason.detail,
        spawnSite: false, at: recoveryAt,
      });
      return { status, confirmed: true };
    }
    if (status.lifecycleState === "GATING") {
      await recoverPersist("attempt.updated", {
        budget: budget.snapshot(), blocker: { code: "sqlite-projection-failed", detail: failure.message, ahead: null, behind: null },
        lastActivityAt: recoveryAt, lastActivity: "owner rework advancement held at GATING until observability rebuild",
      });
      return { status, confirmed: true };
    }
    if (status.lifecycleState === "BLOCKED") return { status, confirmed: true };
    throw failure;
  }
  });
}


/**
 * Keep the readable projection level with the record this act just moved.
 *
 * A projection is disposable and Git plus the journal remain authoritative, so
 * this is deliberately last and deliberately cheap. It is not optional: a
 * report naming a superseded candidate while `awsf status` calls it current is
 * how an owner reads the wrong review of the wrong change.
 */
async function refreshRunReport(attemptDir: string, status: AttemptStatus): Promise<void> {
  await writeRunReport(attemptDir, status, await readAttemptEvidence(attemptDir));
}

/**
 * The final advance commits before its lock is released, so a failure there can
 * leave a candidate awaiting the owner while the command still reports failure.
 * The readable report must name that candidate anyway, or it describes the
 * superseded one. Best effort: the failure the owner must see is the one thrown.
 */
async function refreshReportIfAwaitingOwner(attemptDir: string): Promise<void> {
  try {
    const durable = await readAttempt(attemptDir);
    if (durable.lifecycleState === "AWAITING_OWNER") await refreshRunReport(attemptDir, durable);
  } catch {
    /* the thrown failure below is the one the owner must see. */
  }
}

export async function reworkCommand(options: ReworkCommandOptions): Promise<ReworkCommandResult> {
  try {
    const result = await runReworkCommand(options);
    if (result.confirmed) await refreshRunReport(options.attemptDir, result.status);
    return result;
  } catch (error) {
    await refreshReportIfAwaitingOwner(options.attemptDir);
    throw safeFailure(error);
  }
}

export { safeTail };
