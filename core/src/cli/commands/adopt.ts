// Adopt one completed candidate from a sealed attempt into a new continuation.
//
// The source is read-only throughout. The target is a different task and a new
// managed worktree materialized directly from the recorded commit object. No
// source envelope, gate row, approval, provider locator, or attempt-private
// byte is copied. The target runs current gates, buys a cold review on its
// explicit route (pausing for an owner grant if same-provider), then requires a
// fresh owner journey and landing authorization. The target carries freshly
// entered owner intent rather than the source request.
//
// When canonical HEAD has advanced past the source base, the target is pinned
// instead to canonical HEAD and a host-written two-parent merge of the exact
// source candidate over it (git/integration.ts). The source pair stays recorded
// beside that integration pair, and gates and review measure the merge's diff.

import { randomUUID } from "node:crypto";
import { clipText } from "../../../../dashboard/shared/text-safety.ts";
import { scrubAndClip } from "../../contracts/scrubbed-text.ts";
import { isDeepStrictEqual } from "node:util";
import { argvDigest, gateConfigDigest, gatesConfigDigest, COMMAND_LEDGER_PROTOCOL_VERSION } from "../../contracts/command-ledger.ts";
import { ledgerGovernanceFailure, planCommandRecovery } from "../../workflow/command-ledger.ts";
import { occurrenceKeyForAdoption, readCommandLedger, retainedOutputDigest } from "../../workflow/command-ledger-store.ts";
import { existsSync, promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { gateEnv } from "../../adapters/env.ts";
import { registeredAdapter } from "../../adapters/registry.ts";
import { writeSystemPromptFile } from "../../adapters/system-prompt-file.ts";
import type { AwsfConfig } from "../../config/schema.ts";
import { toConfigSnapshotJson } from "../../config/effective-config.ts";
import type { EnvelopeBase } from "../../contracts/envelope-base.ts";
import type { CandidateAdoptionEvidence, CandidateIntegration, ShiftAdoptionSource } from "../../contracts/candidate-adoption.ts";
import { parseEnvelope } from "../../contracts/parse-envelope.ts";
import { TEST_OUTPUT_TAIL_MAX_CHARS, type TestOutput } from "../../contracts/test-output.ts";
import { wrapEnvelope } from "../../contracts/stored-envelope.ts";
import { CallBudget } from "../../execution/call-budget.ts";
import type { BarrierRecord, ProcessIdentity, TerminationReport } from "../../execution/launcher-barrier.ts";
import { createHostPort } from "../../execution/process-controller.ts";
import { ProcessTransportBroker, runSystemCommand } from "../../execution/transport-broker.ts";
import { candidateHygiene } from "../../gates/candidate-hygiene.ts";
import { commandsPass } from "../../gates/commands.ts";
import { noProtectedPaths, writesWithinGlobs } from "../../gates/git-diff.ts";
import { GateReport, gateKindFor } from "../../gates/interface.ts";
import { assertClean, isWorktreeClean, runGit, systemGitRunner, type GitResult } from "../../git/changes.ts";
import { HOST_AUTHOR } from "../../git/commit.ts";
import {
  IntegrationRefused,
  planIntegration,
  verifyIntegrationCommit,
  writeIntegrationCommit,
  type IntegrationPlan,
} from "../../git/integration.ts";
import {
  createWorktree,
  seedWorktreePaths,
} from "../../git/worktrees.ts";
import { scrubCredentialString } from "../../policy/redaction.ts";
import type { AttemptEvidence, PhaseEvidenceRecord } from "../../observability/attempt-evidence.ts";
import { diagnoseRecovery } from "../../observability/recovery-diagnostics.ts";
import { writeRunReport } from "../../observability/run-report.ts";
import { attemptDir as attemptDirectory } from "../../persistence/platform-paths.ts";
import { transition, type EdgeId, type TaskState } from "../../state/task-machine.ts";
import { ceilingFor, callCeilingsOf } from "../../state/tiers.ts";
import type { WorkflowRecipe } from "../../workflow/compiler.ts";
import { isCompiledWorkflowId } from "../../workflow/compiled-ids.ts";
import { buildReviewWorkflow } from "../../workflow/recipes/build-review.ts";
import { assertRoutesReachWorkflow, parseRouteFlags, type PhaseRouteOverrides } from "../../workflow/route-flags.ts";
import { simpleSdlcWorkflow } from "../../workflow/recipes/simple-sdlc.ts";
import type { OwnerTerminal } from "../tty.ts";
import {
  latestAttemptNumber,
  nextRevision,
  persistAttempt,
  readAttempt,
  taskRoot,
  type AttemptAdvancementGuard,
  type AttemptEvent,
  type AttemptProjector,
  type AttemptStatus,
} from "./attempt.ts";
import { requestOutput } from "./production-run.ts";
import { newCommand } from "./new.ts";
import { writeDurableFile } from "./durable-file.ts";
import { enforceK1 } from "./start.ts";
import { candidateGateEvidence, readAttemptEvidence, recordedReviews, recordedRoutes } from "./review-record.ts";
import {
  REVIEW_HEADROOM_CALLS,
  lastTestOutputFrom,
  ReviewRecordMissing,
  createReviewRunState,
  prepareReview,
  resolveReviewRoute,
  reviewFailureBlocker,
  reviewPhasesOf,
  type ReviewPhaseInfrastructure,
  type ObservedProcessOutcome,
} from "./review-phase.ts";
import { candidatePathsBetween } from "../../workflow/review-evidence.ts";
import { completedShift } from "../../workflow/candidate-seed.ts";

const { mkdir, readFile, realpath, writeFile } = fs;

/**
 * Observe the candidate pins without throwing; see the note on the twin in
 * production-run.ts.
 */
function observePins(worktree: string, candidateSha: string): { clean: boolean; head: string | null } {
  try {
    const runner = systemGitRunner(worktree);
    const clean = isWorktreeClean(runner);
    const head = runGit(runner, ["rev-parse", "HEAD"]).trim();
    return { clean: clean && head === candidateSha, head: /^[0-9a-f]{40}$/u.test(head) ? head : null };
  } catch {
    return { clean: false, head: null };
  }
}

/** This dispatch site's ledger identity. */
const ADOPT_DISPATCHER = "adopt/adoption-tests" as const;

/**
 * A configured command whose recovery the ledger refuses to decide, or a ledger
 * write that failed.
 *
 * Its own class so the surrounding catch-all can let it through. Absorbing it
 * would report "the gates failed" for something that is not a gate failure, and
 * leave a half-written occurrence that makes the next recovery refuse citing a
 * dispatch that never happened.
 */
class CommandLedgerRefusal extends Error {
  constructor(gateId: string, reason: string) {
    super(`configured command ${gateId} cannot be recovered: ${reason}`);
    this.name = "CommandLedgerRefusal";
  }
}

/**
 * Run one ledger read or write so that its failure keeps its own identity.
 *
 * Without this the surrounding catch-all converts a torn journal or a failed
 * append into "fresh adoption gates aborted" — indistinguishable from a real
 * gate failure, and leaving a half-written occurrence for the next recovery to
 * misread as an unknown dispatch.
 */
async function ledgerStep<T>(what: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    throw new CommandLedgerRefusal(what, safeFailure(error).message);
  }
}
const SUPPORTED = new Map<string, WorkflowRecipe>([
  [buildReviewWorkflow.id, buildReviewWorkflow],
  [simpleSdlcWorkflow.id, simpleSdlcWorkflow],
]);

export class CandidateAdoptionRejected extends Error {
  constructor(detail: string) {
    super(`candidate adoption rejected: ${detail}`);
    this.name = "CandidateAdoptionRejected";
  }
}

export interface AdoptionCommandInfrastructure extends ReviewPhaseInfrastructure {
  runCommand(executable: string, argv: readonly string[], options: {
    readonly timeoutMs: number;
    readonly cwd: string;
    readonly maxBuffer: number;
    readonly env: Readonly<Record<string, string>>;
  }): GitResult;
  sessionId(): string;
  pidIsLive(pid: number, expected?: ProcessIdentity): boolean;
}

export interface AdoptCommandOptions {
  readonly sourceAttemptDir: string;
  readonly stateRoot: string;
  readonly targetTaskId: string;
  /** Fresh owner intent for the target. Source request bytes never transfer. */
  readonly request: string;
  readonly routes?: readonly string[];
  /**
   * The driving session minting the TARGET. Not taken from the source: an
   * adopted task is a new task, created now, by whoever is adopting. Absent
   * records NULL.
   */
  readonly groupId?: string;
  readonly worktreeRoot: string;
  readonly terminal: OwnerTerminal;
  readonly config: AwsfConfig;
  readonly configPath: string;
  readonly projectRecord?: AttemptProjector;
  readonly assertAdvancement?: AttemptAdvancementGuard;
  readonly assertLaunchProjection?: (sessionId: string) => void;
  readonly infrastructure?: Partial<AdoptionCommandInfrastructure>;
}

export interface AdoptCommandResult {
  readonly source: AttemptStatus;
  readonly status: AttemptStatus | null;
  readonly attemptDir: string | null;
  readonly confirmed: boolean;
  /** True only when this invocation continued the already-granted target. */
  readonly reusedTarget: boolean;
}

interface SealedCandidate {
  readonly source: AttemptStatus;
  readonly evidence: readonly AttemptEvidence[];
  /** The recipe the target runs: the source's own, or build-review for a shift. */
  readonly recipe: WorkflowRecipe;
  /** The recipe that produced the candidate, whose writers the diff is revalidated against. */
  readonly sourceRecipe: WorkflowRecipe;
  /** Which of a source shift's tickets the candidate completes; null for a shipped source. */
  readonly shift: ShiftAdoptionSource | null;
  /** The source base. */
  readonly baseSha: string;
  /** The exact source candidate. */
  readonly candidateSha: string;
  /** Canonical HEAD when inspected: the source base, or the head an integration merges onto. */
  readonly canonicalHead: string;
  /** Null when canonical HEAD is the source base; otherwise the merge still to be written. */
  readonly integration: IntegrationPlan | null;
  readonly workerProvider: string;
  readonly summary: string;
}

/** The exact pair a target is pinned to: the source pair, or canonical HEAD and the host merge. */
interface TargetPair {
  readonly baseSha: string;
  readonly candidateSha: string;
}

type PidProbe = (pid: number) => void;
type ProcessIdentityProbe = (pid: number) => ProcessIdentity | null;

function observeHostIdentity(pid: number): ProcessIdentity | null {
  const port = createHostPort({ command: runSystemCommand });
  const row = port.census().find((candidate) => candidate.pid === pid && candidate.alive);
  return row === undefined ? null : {
    pid, pgid: row.pgid ?? pid, startIdentity: row.startIdentity, startIdentitySource: port.identitySource,
  };
}

/** EPERM is uncertain, not dead. A comparable start identity resolves PID reuse; unknown stays fail-closed. */
export function recordedControllerIsLive(
  expected: ProcessIdentity,
  probe: PidProbe = (pid) => { process.kill(pid, 0); },
  observe: ProcessIdentityProbe = observeHostIdentity,
): boolean {
  try {
    probe(expected.pid);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code !== "EPERM") return true;
  }
  try {
    const current = observe(expected.pid);
    if (current === null) return true;
    if (expected.startIdentity !== null && current.startIdentity !== null) {
      return expected.startIdentity === current.startIdentity;
    }
    return true;
  } catch {
    // A failed identity observation cannot turn a possibly-live controller into a dead one.
    return true;
  }
}

const DEFAULT_INFRASTRUCTURE: AdoptionCommandInfrastructure = {
  adapterFor: (_entry, adapterId, config) => registeredAdapter(config.adapters, adapterId, config.runtime),
  createBroker: (options) => new ProcessTransportBroker(options),
  writeSystemPrompt: writeSystemPromptFile,
  runCommand: (executable, argv, options) => runSystemCommand(executable, argv, options),
  now: () => new Date().toISOString(),
  sessionId: randomUUID,
  pidIsLive: (pid, expected) => expected === undefined
    ? recordedControllerIsLive({ pid, pgid: pid, startIdentity: null, startIdentitySource: "unknown" })
    : recordedControllerIsLive(expected),
};

/** Persist target-defining tokens, not a hand-written sentence or the source route. */
function repeatAdoptionArgv(options: AdoptCommandOptions, source: AttemptStatus): readonly string[] {
  return ["awsf", "retry", source.taskId, "--attempt", String(source.attempt), "--adopt-as", options.targetTaskId,
    "--request", options.request.trim(), "--config", options.configPath,
    "--state-root", options.stateRoot, "--worktree-root", options.worktreeRoot,
    ...(options.groupId === undefined ? [] : ["--group", options.groupId]),
    ...(options.routes ?? []).flatMap(route => ["--route", route]),
  ];
}

function bounded(value: string, maximum = 2_000): string {
  if (maximum <= 0) return "";
  const safe = scrubCredentialString(value);
  return safe.length <= maximum ? clipText(safe, maximum) : `${clipText(safe, maximum - 1)}…`;
}

function safeTail(value: string, maximum = TEST_OUTPUT_TAIL_MAX_CHARS): string {
  return scrubAndClip(value, maximum, "", "end");
}

function credentialSafeGateOutput(value: string): string {
  if (scrubCredentialString(value) !== value) {
    throw new CandidateAdoptionRejected(
      "configured gate output contains credential-shaped data and cannot be retained or reviewed",
    );
  }
  return value;
}

function safeFailure(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Read-only eligibility check. In particular, this never opens the cancelled
 * attempt's worktree: the status/journal prove completion and Git objects in
 * the canonical repository prove identity.
 */
export async function inspectSealedCandidate(
  sourceAttemptDir: string,
  config: AwsfConfig,
  pidIsLive: (pid: number) => boolean,
): Promise<SealedCandidate> {
  const source = await readAttempt(sourceAttemptDir);
  const evidence = await readAttemptEvidence(sourceAttemptDir);
  if (source.lifecycleState !== "BLOCKED" && source.lifecycleState !== "CANCELLED") {
    throw new CandidateAdoptionRejected(`source attempt is ${source.lifecycleState}, not sealed BLOCKED or CANCELLED`);
  }
  if (source.budget.callsReserved !== 0) {
    throw new CandidateAdoptionRejected("source attempt retains an unsettled call reservation");
  }
  const diagnostic = diagnoseRecovery(source, evidence, pidIsLive);
  if (diagnostic.controller === "terminal-live-survivor" || diagnostic.controller === "live-process") {
    throw new CandidateAdoptionRejected(`source attempt still has live survivor pid ${String(diagnostic.pid)}`);
  }
  // A shift is admitted as a source, never as a target: its continuation is
  // ordinary build-review work over the unrun tail. A shift target would have
  // to reconcile the inherited diff with a compiled manifest, a second
  // reconciliation surface for a case build-review already serves.
  const compiled = isCompiledWorkflowId(source.workflow)
    ? await completedShift(source, evidence, (detail) => new CandidateAdoptionRejected(detail))
    : null;
  const completedSha = compiled === null ? diagnostic.candidateSha : compiled.candidateSha;
  if (completedSha === null || source.baseSha === null) {
    throw new CandidateAdoptionRejected("source records no completed candidate; partial work is never adopted");
  }
  const recipe = compiled === null ? SUPPORTED.get(source.workflow) : buildReviewWorkflow;
  if (recipe === undefined || recipe.tier !== 2 || source.tier !== 2) {
    throw new CandidateAdoptionRejected(`source workflow ${JSON.stringify(source.workflow)} is not a tier-2 review workflow`);
  }
  if (config.project.slug !== source.project) throw new CandidateAdoptionRejected("source project and current config do not match");
  if (!config.workflows.enabled.includes(recipe.id)) {
    throw new CandidateAdoptionRejected(`${compiled === null ? "source" : "continuation"} workflow ${JSON.stringify(recipe.id)} is not enabled by the current config`);
  }

  const git = systemGitRunner(source.repository);
  assertClean(source.repository, "before", git);
  const canonicalHead = runGit(git, ["rev-parse", "HEAD"]).trim();
  const baseSha = runGit(git, ["rev-parse", `${source.baseSha}^{commit}`]).trim();
  const candidateSha = runGit(git, ["rev-parse", `${completedSha}^{commit}`]).trim();
  if (baseSha !== source.baseSha || candidateSha !== completedSha) {
    throw new CandidateAdoptionRejected("recorded base or candidate does not resolve to its exact 40-hex commit");
  }
  if (git(["merge-base", "--is-ancestor", baseSha, candidateSha]).status !== 0 || baseSha === candidateSha) {
    throw new CandidateAdoptionRejected("candidate is not a non-empty descendant of its recorded base");
  }
  const identities = runGit(git, ["log", "--format=%an <%ae>|%cn <%ce>", `${baseSha}..${candidateSha}`])
    .split("\n")
    .filter((identity) => identity.length > 0);
  const foreignIdentity = identities.find((identity) => identity !== `${HOST_AUTHOR}|${HOST_AUTHOR}`);
  if (identities.length === 0 || foreignIdentity !== undefined) {
    throw new CandidateAdoptionRejected(
      `candidate range was not created entirely under the owner identity: ${foreignIdentity ?? "no candidate commit"}`,
    );
  }
  const paths = candidatePathsBetween(source.repository, baseSha, candidateSha);
  if (paths.length === 0) throw new CandidateAdoptionRejected("candidate changes no tracked path");
  let integration: IntegrationPlan | null = null;
  if (canonicalHead !== baseSha) {
    try {
      integration = planIntegration(source.repository, {
        sourceBaseSha: baseSha, sourceCandidateSha: candidateSha, integrationBaseSha: canonicalHead,
      }, git);
    } catch (error) {
      if (!(error instanceof IntegrationRefused)) throw error;
      throw new CandidateAdoptionRejected(`canonical HEAD is ${canonicalHead}, not the source base ${baseSha}, and cannot be integrated: ${error.message}`);
    }
  }

  const reviews = recordedReviews(evidence, source.sessionId);
  const routes = recordedRoutes(evidence, new Set(reviews.map((review) => review.phaseId)));
  if (routes.worker === null) {
    throw new ReviewRecordMissing("source carries no candidate-producing worker provider for cross-provider inversion");
  }
  return Object.freeze({
    source,
    evidence,
    recipe,
    sourceRecipe: compiled?.sourceRecipe ?? recipe,
    shift: compiled?.shift ?? null,
    baseSha,
    candidateSha,
    canonicalHead,
    integration,
    workerProvider: routes.worker.provider,
    summary: bounded(runGit(git, ["show", "--stat", "--oneline", "--format=%s", candidateSha]).trim()),
  });
}

function assertCandidatePinned(candidate: SealedCandidate, pair: TargetPair, worktree: string, when: string): void {
  const canonical = systemGitRunner(candidate.source.repository);
  const adopted = systemGitRunner(worktree);
  assertClean(candidate.source.repository, "before", canonical);
  assertClean(worktree, "before", adopted);
  const canonicalHead = runGit(canonical, ["rev-parse", "HEAD"]).trim();
  const targetHead = runGit(adopted, ["rev-parse", "HEAD"]).trim();
  if (canonicalHead !== pair.baseSha || targetHead !== pair.candidateSha) {
    throw new CandidateAdoptionRejected(
      `candidate moved ${when}: canonical/worktree are ${canonicalHead}/${targetHead}, expected ${pair.baseSha}/${pair.candidateSha}`,
    );
  }
}

/**
 * The pair an existing target was created on, revalidated against the source
 * and canonical HEAD as inspected now: the source pair, the integration base,
 * and the exact bytes of the recorded merge. Null when it is not exactly this
 * adoption; the caller refuses rather than guesses.
 */
function pendingPair(candidate: SealedCandidate, adoption: CandidateAdoptionEvidence): TargetPair | null {
  if (adoption.baseSha !== candidate.baseSha || adoption.candidateSha !== candidate.candidateSha) return null;
  const recorded = adoption.integration;
  if (candidate.integration === null) {
    return recorded === undefined ? { baseSha: candidate.baseSha, candidateSha: candidate.candidateSha } : null;
  }
  if (recorded === undefined) return null;
  try {
    verifyIntegrationCommit(candidate.source.repository, candidate.integration, recorded);
  } catch (error) {
    if (error instanceof IntegrationRefused) return null;
    throw error;
  }
  return { baseSha: recorded.integrationBaseSha, candidateSha: recorded.integratedCandidateSha };
}

function candidateWriteGlobs(recipe: WorkflowRecipe, reviewPhaseId: string, config: AwsfConfig): readonly string[] {
  const globs = new Set<string>();
  const owners = new Set(
    recipe.phases
      .filter((phase) => phase.kind === "agent" && phase.id !== reviewPhaseId)
      .map((phase) => phase.owner),
  );
  for (const owner of owners) {
    const agent = config.agents.find((candidate) => candidate.name === owner);
    if (agent === undefined) {
      throw new CandidateAdoptionRejected(`current config has no ${owner} route whose write boundary can be revalidated`);
    }
    for (const glob of agent.writes) globs.add(glob);
  }
  return Object.freeze([...globs]);
}

function adoptionBudget(config: AwsfConfig): AttemptStatus["budget"] {
  return {
    attempt: 1,
    callsSpent: 0,
    callsReserved: 0,
    correctionsAuto: 0,
    correctionsOwner: 0,
    ownerReentries: 0,
    // A candidate-adoption target is deliberately narrower than an ordinary
    // configured build: it has no builder phase and therefore no correction or
    // re-entry path that could change the adopted object. Zero is an honest
    // unavailable allowance; marking configured remedies as spent would invent
    // work the target never performed. L11 itself draws no correction tranche.
    allowance: { auto: 0, owner: 0, ownerReentries: 0 },
    ceiling: ceilingFor(2, callCeilingsOf(config.risk.call_ceiling)),
  };
}

/**
 * Write the integration merge, if there is one, and prove canonical HEAD did
 * not move while it was written. Until a target cites it the merge is an
 * unreferenced object, so a refusal here leaves no target and moves no ref.
 */
function integrate(candidate: SealedCandidate, committedAt: string): { readonly pair: TargetPair; readonly integration: CandidateIntegration | null } {
  if (candidate.integration === null) {
    return { pair: { baseSha: candidate.baseSha, candidateSha: candidate.candidateSha }, integration: null };
  }
  let integration: CandidateIntegration;
  try {
    integration = writeIntegrationCommit(candidate.source.repository, candidate.integration, committedAt);
  } catch (error) {
    if (!(error instanceof IntegrationRefused)) throw error;
    throw new CandidateAdoptionRejected(error.message);
  }
  const canonical = systemGitRunner(candidate.source.repository);
  assertClean(candidate.source.repository, "before", canonical);
  const head = runGit(canonical, ["rev-parse", "HEAD"]).trim();
  if (head !== integration.integrationBaseSha) {
    throw new CandidateAdoptionRejected(`canonical HEAD moved to ${head} while the integration onto ${integration.integrationBaseSha} was written`);
  }
  return { pair: { baseSha: integration.integrationBaseSha, candidateSha: integration.integratedCandidateSha }, integration };
}

async function enforceAdoptionK1(options: AdoptCommandOptions, attemptDir: string, status: AttemptStatus): Promise<void> {
  // trap-refusal-begin TR-19
  await enforceK1({ attemptDir, worktreeRoot: options.worktreeRoot, configPath: options.configPath,
    ...(options.projectRecord === undefined ? {} : { projectRecord: options.projectRecord }) }, status, options.config);
  // trap-refusal-end TR-19
}

async function createTarget(
  options: AdoptCommandOptions,
  candidate: SealedCandidate,
  infra: AdoptionCommandInfrastructure,
  routeOverrides: PhaseRouteOverrides,
): Promise<{ attemptDir: string; status: AttemptStatus; pair: TargetPair }> {
  if (options.targetTaskId === candidate.source.taskId) {
    throw new CandidateAdoptionRejected("the adoption target must be a distinct task");
  }
  const dir = attemptDirectory(options.stateRoot, candidate.source.project, options.targetTaskId, "1");
  const draft = await readAttempt(dir);
  if (draft.lifecycleState !== "DRAFT") throw new CandidateAdoptionRejected("target is no longer DRAFT");
  // Re-measure under the current anchor after the owner confirmation, before
  // integration objects, trees, gates or provider reservations can be created.
  await enforceAdoptionK1(options, dir, draft);
  const sessionId = draft.sessionId;
  const now = infra.now();
  const { pair, integration } = integrate(candidate, now);
  const worktree = createWorktree({
    repository: candidate.source.repository,
    root: options.worktreeRoot,
    attemptId: sessionId,
    baseSha: pair.candidateSha,
  });
  await seedWorktreePaths({
    repository: candidate.source.repository,
    worktree: worktree.path,
    seedPaths: options.config.runtime.seed_paths,
    protectedPaths: options.config.policy.protected_paths,
  });
  const budget = adoptionBudget(options.config);
  const status: AttemptStatus = {
    schema: "awsf/attempt-status/v1",
    sessionId,
    project: candidate.source.project,
    taskId: options.targetTaskId,
    continuesTask: candidate.source.taskId,
    groupId: options.groupId ?? null,
    // The target continues the source's work, so it inherits the source's plan
    // for the same reason a retry does. The group does not: see `groupId` above.
    planRef: candidate.source.planRef,
    attempt: 1,
    repository: candidate.source.repository,
    worktree: worktree.path,
    workflow: candidate.recipe.id,
    tier: 2,
    request: options.request.trim(),
    configSnapshotJson: toConfigSnapshotJson(options.config),
    lifecycleState: "GATING",
    baseSha: pair.baseSha,
    candidateSha: pair.candidateSha,
    phase: null,
    budget,
    ceilingGrants: [],
    // A new task takes only its own explicit route selections, never the source's.
    routeOverrides,
    reviewDegradation: null,
    model: null,
    lastActivityAt: now,
    lastActivity: `created immutable continuation from sealed ${candidate.source.taskId} attempt ${String(candidate.source.attempt)} candidate ${candidate.candidateSha}` +
      (integration === null ? "" : `, integrated onto ${pair.baseSha} as ${pair.candidateSha}`),
    nextAction: "", // persistAttempt renders the initial inventory
    gatesPass: false,
    requiredReviewPresent: false,
    journeyApproved: false,
    protectedApprovalsValid: false,
    process: null,
    landingApproval: null,
    blocker: null,
    revision: draft.revision + 1,
    lastSourceSeq: draft.lastSourceSeq + 1,
  };
  const adoption: CandidateAdoptionEvidence = {
    sourceProject: candidate.source.project,
    sourceTaskId: candidate.source.taskId,
    sourceAttempt: candidate.source.attempt,
    sourceSessionId: candidate.source.sessionId,
    sourceRevision: candidate.source.revision,
    sourceLifecycle: candidate.source.lifecycleState as "BLOCKED" | "CANCELLED",
    baseSha: candidate.baseSha,
    candidateSha: candidate.candidateSha,
    workerProvider: candidate.workerProvider,
    ...(candidate.shift === null ? {} : { shift: candidate.shift }),
    ...(integration === null ? {} : { integration }),
    targetTaskId: options.targetTaskId,
    verifiedAt: now,
    sourceEvidenceCopied: false,
    sourceApprovalsCopied: false,
  };
  return {
    attemptDir: dir,
    pair,
    status: await persistAttempt(dir, draft.revision, {
      kind: "attempt.updated",
      next: status,
      evidence: { type: "candidate-adoption", adoption },
    }, options.projectRecord),
  };
}

interface Measurement {
  readonly testOutput: TestOutput;
  readonly reports: readonly GateReport[];
  readonly passed: boolean;
}

async function executeAdoption(options: AdoptCommandOptions): Promise<AdoptCommandResult> {
  if (!options.terminal.interactive) {
    throw new CandidateAdoptionRejected("adoption requires an interactive owner terminal");
  }
  if (options.request.trim().length === 0) {
    throw new CandidateAdoptionRejected("the distinct target requires fresh owner intent; source request bytes do not transfer");
  }
  const infra: AdoptionCommandInfrastructure = { ...DEFAULT_INFRASTRUCTURE, ...options.infrastructure };
  const candidate = await inspectSealedCandidate(options.sourceAttemptDir, options.config, infra.pidIsLive);
  if (options.targetTaskId === candidate.source.taskId) {
    throw new CandidateAdoptionRejected("the adoption target must be a distinct continuing task");
  }
  const routeOverrides = parseRouteFlags(options.routes ?? []);
  assertRoutesReachWorkflow(routeOverrides, candidate.recipe.id);
  const targetRoot = taskRoot(options.stateRoot, candidate.source.project, options.targetTaskId);
  const existing = await latestAttemptNumber(targetRoot);
  const targetDir = attemptDirectory(options.stateRoot, candidate.source.project, options.targetTaskId, "1");
  const target = existing === null ? (await newCommand({ stateRoot: options.stateRoot,
    project: candidate.source.project, taskId: options.targetTaskId, continuesTask: candidate.source.taskId,
    repository: candidate.source.repository, request: options.request.trim(), workflow: candidate.recipe.id, tier: 2,
    configSnapshotJson: toConfigSnapshotJson(options.config), routeOverrides,
    callCeilings: callCeilingsOf(options.config.risk.call_ceiling), allowance: options.config.risk.correction_allowance,
    ...(options.groupId === undefined ? {} : { groupId: options.groupId }),
    ...(candidate.source.planRef === null ? {} : { planRef: candidate.source.planRef }),
    ...(options.projectRecord === undefined ? {} : { projectRecord: options.projectRecord }), now: infra.now, sessionId: infra.sessionId })).status
    : existing === 1 ? await readAttempt(targetDir) : null;
  const fresh = target?.lifecycleState === "DRAFT";
  if (fresh) {
    if (target.continuesTask !== candidate.source.taskId || target.request !== options.request.trim() ||
        target.configSnapshotJson !== toConfigSnapshotJson(options.config) || !isDeepStrictEqual(target.routeOverrides, routeOverrides)) {
      throw new CandidateAdoptionRejected(`target ${candidate.source.project}/${options.targetTaskId} already exists and is not this pending adoption (DRAFT intent or route differs)`);
    }
    await enforceAdoptionK1(options, targetDir, target);
  }
  const resumeDir = fresh ? null : existing === 1 ? targetDir : null;
  const resumed = fresh ? null : target;
  let resumedPair: TargetPair | null = null;
  if (existing !== null && !fresh) {
    const targetEvidence = resumeDir === null ? [] : await readAttemptEvidence(resumeDir);
    const adoption = targetEvidence.find((record) => record.type === "candidate-adoption");
    const grant = targetEvidence.find((record) => record.type === "review-degradation" &&
      record.attempt === resumed?.attempt && record.at === resumed.reviewDegradation?.at &&
      record.reason === resumed.reviewDegradation.reason);
    resumedPair = adoption?.type === "candidate-adoption" ? pendingPair(candidate, adoption.adoption) : null;
    if (resumed?.lifecycleState !== "GATING" || !resumed.gatesPass || resumed.reviewDegradation === null || grant === undefined ||
        resumed.budget.callsSpent !== 0 || resumed.budget.callsReserved !== 0 || resumed.process !== null || resumed.phase !== null ||
        resumedPair === null || resumed.candidateSha !== resumedPair.candidateSha || resumed.baseSha !== resumedPair.baseSha ||
        resumed.continuesTask !== candidate.source.taskId || resumed.request !== options.request.trim() ||
        resumed.configSnapshotJson !== toConfigSnapshotJson(options.config) ||
        !isDeepStrictEqual(resumed.routeOverrides, routeOverrides) ||
        adoption?.type !== "candidate-adoption" || adoption.adoption.sourceSessionId !== candidate.source.sessionId ||
        adoption.adoption.sourceTaskId !== candidate.source.taskId || adoption.adoption.targetTaskId !== options.targetTaskId ||
        adoption.adoption.sourceRevision !== candidate.source.revision) {
      throw new CandidateAdoptionRejected(`target ${candidate.source.project}/${options.targetTaskId} already exists and is not this pending adoption`);
    }
    assertCandidatePinned(candidate, resumedPair, resumed.worktree!, "before resuming review");
  }

  const phases = reviewPhasesOf(candidate.recipe);
  const route = await resolveReviewRoute({
    config: options.config,
    configPath: options.configPath,
    infra,
    recipe: candidate.recipe,
    reviewPhaseId: phases.review,
    workerProvider: candidate.workerProvider,
    routeOverrides,
    pendingDegradation: resumed === null,
    degraded: resumed?.reviewDegradation !== null && resumed?.reviewDegradation !== undefined,
  });
  const budgetShape = adoptionBudget(options.config);
  const remaining = ceilingFor(2, budgetShape.ceiling) - budgetShape.callsSpent;
  if (remaining < REVIEW_HEADROOM_CALLS) {
    throw new CandidateAdoptionRejected(`target has ${String(remaining)} call(s), but review plus its fixed-route retry require ${String(REVIEW_HEADROOM_CALLS)}`);
  }

  options.terminal.write(`Sealed source: ${candidate.source.project}/${candidate.source.taskId} attempt ${String(candidate.source.attempt)} (${candidate.source.lifecycleState})`);
  options.terminal.write(`Exact candidate: ${candidate.candidateSha} (base ${candidate.baseSha})`);
  if (candidate.integration !== null) {
    options.terminal.write(`Canonical HEAD advanced to ${candidate.canonicalHead}. ${resumed === null
      ? `After confirmation the host writes one owner-attributed merge: parent 1 canonical HEAD, parent 2 the exact candidate, conflict-free tree ${candidate.integration.treeSha}`
      : `The target holds the host merge ${resumedPair!.candidateSha} of the exact candidate onto it`}. ` +
      "The target's base is canonical HEAD and its candidate is that merge; no source attempt, ref, or canonical checkout moves.");
  }
  options.terminal.write(`Summary: ${candidate.summary}`);
  if (candidate.shift !== null) {
    const { plan, milestones, completedTickets, remainingTickets } = candidate.shift;
    options.terminal.write(`Shift ${plan} ${milestones.join(", ")}: completed ${completedTickets.join(", ")}; ` +
      `not adopted ${remainingTickets.length === 0 ? "none" : remainingTickets.join(", ")} — name the tail in the fresh intent`);
  }
  options.terminal.write(`Distinct target: ${candidate.source.project}/${options.targetTaskId}, continuing ${candidate.source.taskId}`);
  const pendingGrant = resumed === null && route.model.provider === candidate.workerProvider &&
    options.config.routing.review !== "same-provider-degraded";
  options.terminal.write(`Fresh route: ${route.adapterId} / ${route.model.provider}, ${route.model.provider === candidate.workerProvider ? "same as" : "opposite"} source builder provider ${candidate.workerProvider}`);
  if (pendingGrant) options.terminal.write(`The target will pause after fresh gates at zero calls. Grant it with awsf degrade-review ${options.targetTaskId} --reason "<why>", then repeat this exact adoption command.`);
  options.terminal.write("No source request, attempt bytes, calls, gates, reviews, journeys, protected approvals, landing approval, or provider session transfer.");
  options.terminal.write(resumed === null
    ? `The target gets a new managed worktree at the exact ${candidate.integration === null ? "commit" : "merge"}, reruns current configured gates, and requires a fresh review, journey, and landing confirmation.`
    : "The existing target retains its exact worktree and passing gates; it requires a fresh review, journey, and landing confirmation.");
  const confirmed = await options.terminal.confirm(resumed !== null
    ? `Resume the exact adopted candidate ${resumedPair!.candidateSha} in task ${options.targetTaskId}?`
    : candidate.integration === null
      ? `Adopt exact candidate ${candidate.candidateSha} into new task ${options.targetTaskId}?`
      : `Integrate exact candidate ${candidate.candidateSha} onto canonical HEAD ${candidate.canonicalHead} and adopt the merge into new task ${options.targetTaskId}?`);
  if (!confirmed) return { source: candidate.source, status: null, attemptDir: null, confirmed: false, reusedTarget: false };

  // Re-read every source fact after the human answer. No target exists until
  // this second exact validation succeeds.
  const repeated = await inspectSealedCandidate(options.sourceAttemptDir, options.config, infra.pidIsLive);
  if (
    repeated.source.sessionId !== candidate.source.sessionId ||
    repeated.source.revision !== candidate.source.revision ||
    repeated.baseSha !== candidate.baseSha ||
    repeated.candidateSha !== candidate.candidateSha ||
    repeated.workerProvider !== candidate.workerProvider
  ) {
    throw new CandidateAdoptionRejected("sealed source evidence changed after confirmation");
  }
  if (repeated.canonicalHead !== candidate.canonicalHead || repeated.integration?.treeSha !== candidate.integration?.treeSha) {
    throw new CandidateAdoptionRejected(`canonical HEAD changed after confirmation: ${candidate.canonicalHead} became ${repeated.canonicalHead}`);
  }
  const available = await route.adapter.isAvailable();
  if (available.status !== "available") {
    throw new CandidateAdoptionRejected(`review route became unavailable: ${available.detail ?? available.code ?? "blocked"}`);
  }
  const routeAgain = await route.adapter.getModelInfo(route.agent.model);
  if (
    routeAgain.adapter !== route.model.adapter ||
    routeAgain.provider !== route.model.provider ||
    routeAgain.requestedModel !== route.model.requestedModel
  ) {
    throw new CandidateAdoptionRejected("review adapter/provider/model changed after confirmation");
  }

  if (resumed !== null) {
    const current = await readAttempt(resumeDir!);
    if (current.revision !== resumed.revision || current.reviewDegradation?.at !== resumed.reviewDegradation?.at) {
      throw new CandidateAdoptionRejected("pending target changed after confirmation");
    }
    assertCandidatePinned(candidate, resumedPair!, current.worktree!, "after resume confirmation");
  }
  const created = resumed === null ? await createTarget(options, candidate, infra, routeOverrides) : null;
  let status = created?.status ?? resumed!;
  const attemptDir = created?.attemptDir ?? resumeDir!;
  // Everything below measures, reviews, and pins the target pair, never the source pair.
  const pair: TargetPair = created?.pair ?? resumedPair!;
  let writeQueue: Promise<void> = Promise.resolve();
  let transitionSeq = 0;
  const closeOccurrence = async (occurrenceKey: string, reason: string): Promise<void> => {
    await persist("attempt.updated", {}, { type: "command-occurrence-closed", closure: {
      schema: "awsf.command-occurrence-closed/v1", dispatcherId: ADOPT_DISPATCHER,
      occurrenceKey, reason, closedAt: infra.now(),
    } });
  };
  const persist = async (kind: AttemptEvent["kind"], update: Partial<AttemptStatus>, evidence?: AttemptEvidence): Promise<void> => {
    const operation = writeQueue.then(async () => {
      status = await persistAttempt(attemptDir, status.revision, {
        kind,
        next: nextRevision(status, update),
        ...(evidence === undefined ? {} : { evidence }),
      }, options.projectRecord);
    });
    writeQueue = operation.catch(() => undefined);
    await operation;
  };
  const persistTransition = async (
    from: TaskState,
    to: TaskState,
    edgeId: EdgeId,
    source: string,
    code: string | null,
    detail: string,
    spawnSite: boolean,
    update: Partial<AttemptStatus>,
  ): Promise<void> => {
    const at = infra.now();
    transitionSeq += 1;
    await persist("attempt.transitioned", {
      lifecycleState: to,
      lastActivityAt: at,
      ...update,
    }, {
      type: "transition",
      id: `${status.sessionId}:${edgeId}:${String(transitionSeq)}`,
      seq: transitionSeq,
      from,
      to,
      actor: "host",
      edgeId,
      reasonSource: source,
      reasonCode: code,
      reasonDetail: detail,
      spawnSite,
      at,
    });
  };
  const persistGate = async (phaseId: string, report: GateReport, exitCode: number | null = null, outputPath: string | null = null): Promise<void> => {
    const at = infra.now();
    await persist("attempt.updated", {}, {
      type: "gate",
      id: `${phaseId}:0:${report.gateId}`,
      phaseId,
      round: 0,
      gateId: report.gateId,
      kind: gateKindFor(report.gateId),
      candidateSha: pair.candidateSha,
      passed: report.passed,
      exitCode,
      checks: report.checks,
      violations: report.checks.filter((check) => !check.ok).map((check) => `${check.item}: ${check.note}`),
      outputPath,
      startedAt: at,
      endedAt: at,
    });
  };

  const phaseId = `${status.sessionId}:adoption-tests`;
  const phaseAt = infra.now();
  const phase = (state: string, error: Error | null = null): PhaseEvidenceRecord => ({
    phaseId,
    ordinal: 1,
    key: "adoption-tests",
    name: "adoption tests",
    kind: "code",
    owner: "host",
    description: `Run current configured gates against adopted candidate ${pair.candidateSha}`,
    status: state,
    correctionCount: 0,
    maxCorrections: 0,
    errorCode: error?.name ?? null,
    errorMessage: error?.message ?? null,
    startedAt: state === "QUEUED" ? null : phaseAt,
    endedAt: ["SUCCEEDED", "FAILED"].includes(state) ? infra.now() : null,
    createdAt: phaseAt,
  });
  let measurement: Measurement;
  if (resumed === null) {
    await persist("attempt.updated", {}, { type: "phase", phase: phase("QUEUED") });
    await persist("attempt.updated", {
      phase: { name: "adoption tests", state: "RUNNING", round: 0, maximumRounds: 0 },
      lastActivityAt: phaseAt,
      lastActivity: `running fresh configured gates against ${pair.candidateSha}`,
    }, { type: "phase", phase: phase("RUNNING") });

    const measure = async (): Promise<Measurement> => {
      assertCandidatePinned(candidate, pair, status.worktree!, "before fresh gates");
      const git = systemGitRunner(status.worktree!);
      // HEAD and cleanliness are read on both sides of the check, the same
      // bracket production runs and owner rework keep around it.
      const headBeforeHygiene = runGit(git, ["rev-parse", "HEAD"]).trim();
      const cleanBeforeHygiene = isWorktreeClean(git);
      const hygieneResult = git(["diff", "--check", `${pair.baseSha}..${pair.candidateSha}`, "--"]);
      const headAfterHygiene = runGit(git, ["rev-parse", "HEAD"]).trim();
      const cleanAfterHygiene = isWorktreeClean(git);
      // Read before this run's own hygiene record exists, so a dispatch point in
      // the snapshot belongs to an earlier run.
      const ledger = await ledgerStep("ledger read", () => readCommandLedger(attemptDir));
      const hygiene = candidateHygiene({
        expectedBaseSha: pair.baseSha,
        observedBaseSha: runGit(git, ["rev-parse", `${pair.baseSha}^{commit}`]).trim(),
        expectedCandidateSha: pair.candidateSha,
        headBefore: headBeforeHygiene,
        headAfter: headAfterHygiene,
        cleanBefore: cleanBeforeHygiene,
        cleanAfter: cleanAfterHygiene,
        exitCode: hygieneResult.status ?? -1,
        output: `${hygieneResult.stdout}${hygieneResult.stderr}${hygieneResult.error ?? ""}`,
      });
      await persistGate(phaseId, hygiene, hygieneResult.status ?? -1);
      const changed = candidatePathsBetween(status.worktree!, pair.baseSha, pair.candidateSha);
      const protectedReport = noProtectedPaths(changed, options.config.policy.protected_paths);
      await persistGate(phaseId, protectedReport);
      // L7 proves the source recipe's producer phases passed their own per-phase
      // write gates. Revalidate the cumulative immutable candidate against the
      // union of every current non-review writer in that recipe. Charging the
      // whole diff only to the builder rejects valid simple-sdlc documenter paths.
      const writesReport = writesWithinGlobs(
        changed,
        candidateWriteGlobs(candidate.sourceRecipe, reviewPhasesOf(candidate.sourceRecipe).review, options.config),
      );
      await persistGate(phaseId, writesReport);

      const commands: TestOutput["commands"] = [];
      const failures: string[] = [];
      const sections: string[] = [];
      const structuralReports = [hygiene, protectedReport, writesReport];
      // `adopt` creates this attempt directory in this process and no other
      // controller can hold its lease, so there is nothing to assert ownership
      // against — unlike the production and rework dispatchers, which run inside
      // an existing attempt another process could be driving. Two concurrent
      // adoptions of one source produce two distinct target attempts with
      // distinct directories, so neither can see the other's ledger.
      const occurrenceKey = occurrenceKeyForAdoption(phaseId, pair.candidateSha);
      // Decided before the opening is written; see the note at the same point in
      // production-run.ts. A refusal must not leave behind its own exculpation.
      const ungoverned = ledgerGovernanceFailure(ledger, ADOPT_DISPATCHER, occurrenceKey);
      if (ungoverned !== null) throw new CommandLedgerRefusal("adoption tests", ungoverned);
      // Built before the opening, as in production-run.ts: gates get the
      // allowlisted env, never the host's whole environment (O6, B7-03).
      const gateEnvironment = gateEnv(process.env);
      await ledgerStep("occurrence opening", () => persist("attempt.updated", {}, { type: "command-occurrence-opened", opening: {
        schema: "awsf.command-occurrence-opened/v1", dispatcherId: ADOPT_DISPATCHER,
        occurrenceKey, protocolVersion: COMMAND_LEDGER_PROTOCOL_VERSION, openedAt: infra.now(),
      } }));
      if (structuralReports.every((report) => report.passed)) {
        const gateIds = Object.keys(options.config.gates);
        const gatesDigest = gatesConfigDigest(options.config.gates);
        const worktreeRealPath = await realpath(status.worktree!);
        for (const [gateId, configured] of Object.entries(options.config.gates)) {
          try {
            assertCandidatePinned(candidate, pair, status.worktree!, `before ${gateId}`);
          } catch (error) {
            await closeOccurrence(occurrenceKey, `the candidate moved before ${gateId} was dispatched`);
            throw error;
          }
          const started = performance.now();
          const relative = join("raw", `command-adoption-tests-${pair.candidateSha}-${gateId}-0.txt`);
          const absolute = join(attemptDir, relative);
          const planned = planCommandRecovery(ledger, {
            dispatcherId: ADOPT_DISPATCHER, occurrenceKey, gateId, gateIds,
            argvDigest: argvDigest(configured.argv), gateConfigDigest: gateConfigDigest(configured),
            gatesConfigDigest: gatesDigest, cwd: status.worktree!, worktreeRealPath,
            timeoutMs: configured.timeout_seconds * 1_000, maxOutputBytes: options.config.runtime.max_output_bytes,
            candidateSha: pair.candidateSha, attempt: status.attempt, sessionId: status.sessionId,
          });
          if (planned.action === "refuse") throw new CommandLedgerRefusal(gateId, planned.reason);
          let output: string;
          let exitCode: number;
          let durationMs: number;
          if (planned.action === "restore") {
            output = await readFile(join(attemptDir, planned.result.outputRef!), "utf8");
            exitCode = planned.result.exitCode;
            durationMs = planned.result.durationMs;
          } else {
          const intentId = randomUUID();
          await ledgerStep(`${gateId} intent`, () => persist("attempt.updated", {}, { type: "command-dispatch-intent", intent: {
            schema: "awsf.command-dispatch-intent/v1", intentId, dispatcherId: ADOPT_DISPATCHER,
            occurrenceKey, gateId, origin: "phase-dispatch", phaseKey: "adoption-tests", phaseOrdinal: 0, round: 0,
            attempt: status.attempt, sessionId: status.sessionId,
            argv: [...configured.argv], argvDigest: argvDigest(configured.argv),
            cwd: status.worktree!, worktreeRealPath, timeoutMs: configured.timeout_seconds * 1_000,
            maxOutputBytes: options.config.runtime.max_output_bytes,
            gateConfigDigest: gateConfigDigest(configured), gatesConfigDigest: gatesDigest,
            candidateSha: pair.candidateSha, headBefore: pair.candidateSha, cleanBefore: true,
            dispatchedAt: infra.now(),
          } }));
          const [executable, ...argv] = configured.argv;
          const result = infra.runCommand(executable!, argv, {
            timeoutMs: configured.timeout_seconds * 1_000,
            cwd: status.worktree!,
            maxBuffer: options.config.runtime.max_output_bytes,
            env: gateEnvironment,
          });
          const raw = `${result.stdout}${result.stderr}${result.error === null ? "" : `\n${result.error}`}`;
          exitCode = result.status ?? -1;
          durationMs = Math.round(performance.now() - started);
          try {
            output = credentialSafeGateOutput(raw);
          } catch (error) {
            const withheldPins = observePins(status.worktree!, pair.candidateSha);
            await persist("attempt.updated", {}, { type: "command-dispatch-result", result: {
              schema: "awsf.command-dispatch-result/v1", intentId, outcome: "withheld",
              exitCode, durationMs, outputRef: null, outputBytes: null, outputDigest: null,
              headAfter: withheldPins.head ?? pair.candidateSha, cleanAfter: withheldPins.clean,
              descendantQuiescence: "unproved", settledAt: infra.now(),
            } });
            throw error;
          }
          await mkdir(dirname(absolute), { recursive: true });
          await writeDurableFile(absolute, output);
          // Observed, not assumed. Recording `cleanAfter: true` unread is how a
          // command that dirtied the tree becomes a restorable clean measurement.
          const pins = observePins(status.worktree!, pair.candidateSha);
          await ledgerStep(`${gateId} result`, () => persist("attempt.updated", {}, { type: "command-dispatch-result", result: {
            schema: "awsf.command-dispatch-result/v1", intentId,
            outcome: result.status === null || pins.head === null ? "no-exit" : "exited",
            exitCode, durationMs, outputRef: relative,
            outputBytes: Buffer.byteLength(output), outputDigest: retainedOutputDigest(output),
            headAfter: pins.head ?? pair.candidateSha, cleanAfter: pins.clean,
            descendantQuiescence: "unproved", settledAt: infra.now(),
          } }));
          }
          commands.push({ gateId, argv: [...configured.argv], exitCode, durationMs, outputRef: relative });
          sections.push(`### ${gateId} (exit ${String(exitCode)})\n${bounded(output, TEST_OUTPUT_TAIL_MAX_CHARS)}`);
          if (exitCode !== 0) failures.push(`${gateId} exited ${String(exitCode)}`);
          try {
            assertCandidatePinned(candidate, pair, status.worktree!, `after ${gateId}`);
          } catch (error) {
            failures.push(`${gateId} moved or dirtied the candidate: ${safeFailure(error).message}`);
            // The remaining gates are withheld deliberately, not left undone.
            await closeOccurrence(occurrenceKey, `${gateId} moved or dirtied the candidate`);
            break;
          }
        }
      } else {
        failures.push(...structuralReports.filter((report) => !report.passed).map((report) => `${report.gateId} failed`));
        // Hygiene passed and was recorded, so this occurrence reached its dispatch
        // point; the structural gates then withheld every command. This is the
        // ordinary outcome for a candidate that touches a protected path, and
        // without the marker its silence would read as an ungoverned dispatch.
        await closeOccurrence(occurrenceKey, "structural gates failed before any configured command was dispatched");
      }
      const testOutput: TestOutput = {
        schema: "awsf.test-output/v1",
        producerStatus: failures.length === 0 ? "success" : "failure",
        summary: failures.length === 0 ? "all current configured commands passed" : "current configured commands failed",
        artifacts: [],
        notesForNextPhase: failures.length === 0 ? "compose fresh review evidence" : "adopted candidate retained blocked",
        passed: failures.length === 0,
        candidateSha: pair.candidateSha,
        commands,
        failures,
        outputTail: safeTail(sections.join("\n\n"), TEST_OUTPUT_TAIL_MAX_CHARS),
      };
      const aggregate = new GateReport("commands_pass");
      for (const [gateId, configured] of Object.entries(options.config.gates)) {
        const report = commandsPass(testOutput, { gateId, argv: configured.argv }, {
          candidateSha: pair.candidateSha,
          cleanBefore: true,
          cleanAfter: failures.every((failure) => !failure.startsWith(`${gateId} moved or dirtied`)),
        });
        for (const check of report.checks) aggregate.check(`${gateId}:${check.item}`, check.ok, check.note);
      }
      if (Object.keys(options.config.gates).length === 0) aggregate.check("configured commands", true, "no commands configured");
      await persistGate(phaseId, aggregate, failures.length === 0 ? 0 : -1);
      const reports = Object.freeze([hygiene, protectedReport, writesReport, aggregate]);
      return { testOutput, reports, passed: reports.every((report) => report.passed) && testOutput.passed };
    };

    try {
      measurement = await measure();
    } catch (error) {
      // A ledger refusal or a failed ledger write is not a gate failure. Reporting
      // it as one would hide the real cause and leave a half-written occurrence
      // behind for the next recovery to misread.
      if (error instanceof CommandLedgerRefusal) throw error;
      const failure = safeFailure(error);
      measurement = {
        testOutput: {
          schema: "awsf.test-output/v1",
          producerStatus: "failure",
          summary: "fresh adoption gates aborted",
          artifacts: [],
          notesForNextPhase: "adopted candidate retained blocked",
          passed: false,
          candidateSha: pair.candidateSha,
          commands: [],
          failures: [failure.message],
          outputTail: "",
        },
        reports: [],
        passed: false,
      };
    }

    const rawRelative = join("raw", "host-adoption-tests.txt");
    await mkdir(dirname(join(attemptDir, rawRelative)), { recursive: true });
    await writeFile(join(attemptDir, rawRelative), JSON.stringify(measurement.testOutput), { mode: 0o600 });
    const parsedTests = parseEnvelope(JSON.stringify(measurement.testOutput), "awsf.test-output/v1");
    const storedTests = wrapEnvelope({
      envelopeId: `${status.sessionId}:adoption-tests:0`,
      sessionId: status.sessionId,
      phaseId: "adoption-tests",
      correctionRound: 0,
      agent: "host",
      schemaId: "awsf.test-output/v1",
      createdAt: infra.now(),
      rawOutputPath: rawRelative,
    }, parsedTests);
    const envelopePath = join(attemptDir, "envelopes", "adoption-tests-0.json");
    await mkdir(dirname(envelopePath), { recursive: true });
    if (existsSync(envelopePath)) throw new CandidateAdoptionRejected("immutable adoption test envelope already exists");
    await writeFile(envelopePath, JSON.stringify(storedTests), { mode: 0o600 });
    await persist("attempt.updated", {}, { type: "envelope", phaseId, envelope: storedTests as typeof storedTests & { payload: EnvelopeBase | null } });

    if (!measurement.passed) {
      const failure = new Error(measurement.testOutput.failures.join("; ") || "fresh candidate gates failed");
      await persist("attempt.updated", {
        phase: { name: "adoption tests", state: "FAILED", round: 0, maximumRounds: 0 },
        lastActivityAt: infra.now(),
        lastActivity: "fresh adoption gates failed; exact candidate retained",
      }, { type: "phase", phase: phase("FAILED", failure) });
      const detail = `immutable adopted candidate failed fresh gates: ${failure.message}`;
      const l13 = transition({
        from: "GATING",
        to: "BLOCKED",
        actor: "host",
        tier: 2,
        reason: { source: "gate", code: "correction-budget-exhausted", detail },
        interactive: false,
        budget: status.budget,
        evidence: { gatesPass: false },
      });
      await persistTransition("GATING", "BLOCKED", l13.edge, "gate", "correction-budget-exhausted", detail, false, {
        gatesPass: false,
        blocker: { code: "correction-budget-exhausted", detail, ahead: null, behind: null },
        phase: null,
        lastActivity: detail,
      });
      await writeRunReport(attemptDir, status, await readAttemptEvidence(attemptDir));
      return { source: candidate.source, status, attemptDir, confirmed: true, reusedTarget: false };
    }

    await persist("attempt.updated", {
      gatesPass: true,
      phase: null,
      protectedApprovalsValid: true,
      lastActivityAt: infra.now(),
      lastActivity: pendingGrant
        ? `fresh gates passed; awaiting explicit owner review-degradation grant for ${pair.candidateSha}`
        : `fresh current gates passed against adopted candidate ${pair.candidateSha}`,
      advice: pendingGrant ? { kind: "adoption-grant", repeatArgv: repeatAdoptionArgv(options, candidate.source) } : null,
    }, { type: "phase", phase: phase("SUCCEEDED") });
    if (pendingGrant) {
      await writeRunReport(attemptDir, status, await readAttemptEvidence(attemptDir));
      return { source: candidate.source, status, attemptDir, confirmed: true, reusedTarget: false };
    }
  } else {
    assertCandidatePinned(candidate, pair, status.worktree!, "before resumed review");
    const testOutput = lastTestOutputFrom(await readAttemptEvidence(attemptDir), pair.candidateSha);
    measurement = { testOutput, reports: [], passed: true };
  }

  let prepared;
  try {
    const intent = requestOutput(status, options.config);
    prepared = await prepareReview({
      subject: {
        attemptDir,
        stateRoot: options.stateRoot,
        sessionId: status.sessionId,
        repository: status.repository,
        worktree: status.worktree!,
        baseSha: pair.baseSha,
        candidateSha: pair.candidateSha,
      },
      config: options.config,
      infra,
      recipe: candidate.recipe,
      reviewPhaseId: phases.review,
      route,
      generation: "ad1",
      intent: {
        request: status.request,
        goals: intent.goals,
        nonGoals: intent.nonGoals,
        acceptanceCriteria: intent.implementationSteps.flatMap((step) => step.acceptanceCriteria),
        testStrategy: intent.testStrategy,
      },
      testOutput: measurement.testOutput,
      workerProvider: candidate.workerProvider,
    });
  } catch (error) {
    const detail = `fresh review preflight failed before provider spend: ${safeFailure(error).message}`;
    const l13 = transition({
      from: "GATING",
      to: "BLOCKED",
      actor: "host",
      tier: 2,
      reason: { source: "gate", code: "correction-budget-exhausted", detail },
      interactive: false,
      budget: status.budget,
      evidence: { gatesPass: false },
    });
    await persistTransition("GATING", "BLOCKED", l13.edge, "gate", "correction-budget-exhausted", detail, false, {
      gatesPass: false,
      blocker: { code: "correction-budget-exhausted", detail, ahead: null, behind: null },
      phase: null,
      lastActivity: detail,
    });
    await writeRunReport(attemptDir, status, await readAttemptEvidence(attemptDir));
    return { source: candidate.source, status, attemptDir, confirmed: true, reusedTarget: resumed !== null };
  }

  const reviewLabel = route.provenance.review.mode === "same-provider-degraded" ? "explicitly degraded same-provider" : "opposite-provider";
  const budget = new CallBudget({
    taskId: status.taskId,
    tier: 2,
    allowance: status.budget.allowance,
    ...(status.budget.ceiling === undefined ? {} : { ceiling: status.budget.ceiling }),
    carried: {
      attempt: 1,
      correctionsAuto: status.budget.correctionsAuto,
      correctionsOwner: status.budget.correctionsOwner,
      ownerReentries: status.budget.ownerReentries,
    },
  });
  const gateEvidence = candidateGateEvidence(await readAttemptEvidence(attemptDir), pair.candidateSha, status.sessionId);
  const l11 = budget.authorize({
    from: "GATING",
    to: "REVIEWING",
    actor: "host",
    reason: { source: "gate" },
    interactive: false,
    evidence: { gatesPass: true, candidateSha: pair.candidateSha, gateEvidence },
    spawn: { cost: 1 },
  });
  const reviewState = createReviewRunState();
  const reviewPhaseId = `${status.sessionId}:${prepared.phaseKey}`;
  await persistTransition("GATING", "REVIEWING", l11.result.edge, "gate", null, `held fresh ${reviewLabel} review of adopted candidate ${pair.candidateSha}`, true, {
    budget: budget.snapshot(),
    requiredReviewPresent: false,
    journeyApproved: false,
    landingApproval: null,
    lastActivity: `L11 held one call for fresh ${route.model.provider} review of adopted candidate ${pair.candidateSha}`,
  });

  try {
    const output = await prepared.run({
      budget,
      reservation: l11.reservation!,
      retrySubject: `${candidate.recipe.id}:${prepared.phaseKey}:retry`,
      registration: { from: "GATING", to: "REVIEWING", edge: "L11" },
      ordinal: 2,
      state: reviewState,
      persist,
      assertBeforeGo: () => { assertCandidatePinned(candidate, pair, status.worktree!, "between adoption validation and GO"); },
      assertAfterAnswer: () => { assertCandidatePinned(candidate, pair, status.worktree!, "between review answer and L15"); },
      ...(options.assertLaunchProjection === undefined ? {} : { assertLaunchProjection: options.assertLaunchProjection }),
    });
    options.assertAdvancement?.(status.sessionId, "AWAITING_OWNER");
    const l15 = transition({
      from: "REVIEWING",
      to: "AWAITING_OWNER",
      actor: "host",
      tier: 2,
      reason: { source: "gate" },
      interactive: false,
      budget: budget.snapshot(),
      evidence: {
        gatesPass: true,
        candidateSha: pair.candidateSha,
        review: { verdict: output.verdict, reviewedSha: output.reviewedSha, findings: output.findings },
      },
    });
    await persistTransition("REVIEWING", "AWAITING_OWNER", l15.edge, "gate", null, `fresh adopted-candidate review returned ${output.verdict}`, false, {
      candidateSha: pair.candidateSha,
      budget: budget.snapshot(),
      gatesPass: true,
      requiredReviewPresent: true,
      journeyApproved: false,
      protectedApprovalsValid: true,
      landingApproval: null,
      process: null,
      phase: null,
      blocker: null,
      lastActivity: `fresh ${reviewLabel} review on ${route.model.provider} returned ${output.verdict} with ${String(output.findings.length)} finding(s)`,
    });
  } catch (error) {
    await writeQueue;
    const failure = safeFailure(error);
    let termination: TerminationReport | null = null;
    let terminationCouldNotBeVerified = false;
    const exitObserved = reviewState.observed !== null
      && reviewState.observed.settled
      && reviewState.observed.status === "EXITED";
    if (reviewState.activeTransport !== null && !exitObserved) {
      try { termination = await reviewState.activeTransport.cancel("candidate adoption review failed closed"); }
      catch {
        termination = null;
        terminationCouldNotBeVerified = true;
      }
    }
    for (const held of budget.outstanding()) budget.releaseOnRegistrationFailure(held.id);
    status = await readAttempt(attemptDir);
    if (status.lifecycleState !== "REVIEWING") throw failure;
    const registered = reviewState.processRecord as BarrierRecord | null;
    if (registered !== null && (!reviewState.processSettled || (reviewState.observed as ObservedProcessOutcome | null)?.settled === false)) {
      const at = infra.now();
      try {
        await persist("attempt.updated", { process: null, budget: budget.snapshot(), lastActivityAt: at }, {
          type: "process",
          phaseId: reviewPhaseId,
          adapterId: route.adapterId,
          role: route.agent.name,
          record: registered,
          status: termination?.terminated === true ? "CANCELLED" : "FAILED",
          registeredAt: reviewState.releasedAt ?? at,
          releasedAt: reviewState.releasedAt,
          endedAt: at,
          exitCode: reviewState.observed?.exitCode ?? null,
          exitSignal: null,
        });
      } catch {
        // A projection fault after commit leaves the journal one revision ahead
        // of this view, so re-read before the halt below writes against it. The
        // halt is the mandatory durable settlement, so this write is not.
        status = await readAttempt(attemptDir);
      }
    }
    if (reviewState.answered) {
      await persist("attempt.updated", {
        process: null,
        budget: budget.snapshot(),
        blocker: { code: "sqlite-projection-failed", detail: failure.message, ahead: null, behind: null },
        lastActivityAt: infra.now(),
        lastActivity: "advancement held at REVIEWING until observability rebuild",
      });
      return { source: candidate.source, status, attemptDir, confirmed: true, reusedTarget: resumed !== null };
    }
    const classified = failure instanceof CandidateAdoptionRejected
      ? { code: "review-evidence-invalid", detail: failure.message }
      : reviewFailureBlocker(failure, `${failure.name}: ${failure.message}`) ?? { code: "phase-abort", detail: `${failure.name}: ${failure.message}` };
    const detail = terminationCouldNotBeVerified
      ? `${classified.detail}; registered process termination could not be verified`
      : termination !== null && !termination.terminated
        ? `${classified.detail}; surviving processes [${termination.survivors.join(", ")}]`
        : classified.detail;
    const l17 = transition({
      from: "REVIEWING",
      to: "BLOCKED",
      actor: "host",
      tier: 2,
      reason: { source: "process", code: classified.code, detail },
      interactive: false,
      budget: budget.snapshot(),
      evidence: { reviewTransportRetries: reviewState.transportRetries, reviewFailure: classified.code },
    });
    await persistTransition("REVIEWING", "BLOCKED", l17.edge, "process", classified.code, detail, false, {
      budget: budget.snapshot(),
      process: null,
      phase: null,
      requiredReviewPresent: false,
      journeyApproved: false,
      landingApproval: null,
      blocker: { code: classified.code, detail, ahead: null, behind: null },
      lastActivity: detail,
    });
  }

  await writeRunReport(attemptDir, status, await readAttemptEvidence(attemptDir));
  return { source: candidate.source, status, attemptDir, confirmed: true, reusedTarget: resumed !== null };
}

export async function adoptCommand(options: AdoptCommandOptions): Promise<AdoptCommandResult> {
  return executeAdoption(options);
}
