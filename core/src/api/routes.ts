import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { emptyLightBacklog, queryLightBacklog, queryPlanBacklog } from "../backlog.ts";
import { lightTicketStore } from "../cli/commands/ticket-selection.ts";
import { adapterFor } from "../adapters/registry.ts";
import { PlanTicketReader } from "../persistence/plan-tickets.ts";
import { loadCatalog } from "../registry/catalog.ts";
import type { ProjectCatalog } from "../registry/catalog-schema.ts";
import type { Placement } from "../registry/placement-schema.ts";
import { resolvePlanSources, type ResolvedPlanSource } from "../registry/plan-source.ts";
import { classifyPlans } from "../registry/plan-kind.ts";
import { readLandingSummary } from "../persistence/landing-summary.ts";
import { locateRunReport } from "../observability/run-report.ts";
import { attemptDir } from "../persistence/platform-paths.ts";
import { TASK_STATES } from "../state/task-machine.ts";
import type { DatabaseSync } from "../observability/sqlite.ts";
import { openDatabase, setSessionArchived } from "../observability/sqlite.ts";
import {
  agentsForSession,
  backlogSessionCosts,
  candidateDiffStatForSession,
  compactActivityForSession,
  compiledPromptEvents,
  configSnapshotForSession,
  envelopesForPhase,
  gatesForSession,
  getSession,
  listSessions,
  phaseForSession,
  phasesForSession,
  pollEvents,
  processesForSession,
  projectionHealth,
  replayPayloadsForSession,
  transitionsForSession,
  type AgentRow,
  type EventRow,
  type GateRow,
  type PhaseRow,
  type ProcessRow,
  type SessionRow,
} from "../observability/queries.ts";
import { buildEffectiveConfig } from "../config/effective-config.ts";
import { createMetricsPayloadReader } from "../metrics/payload.ts";
import { assertReplayRecord } from "../contracts/proving-ground.ts";
import { readoutAtom, readoutCount, readoutObject, readoutText } from "../observability/readout-values.ts";
import type { AwsfConfig } from "../config/schema.ts";
import type {
  ActivityPoint,
  AdapterHealth,
  AdaptersResponse,
  AgentSummary,
  ArchiveResponse,
  CostAuthority,
  EnvelopeRound,
  EventItem,
  EventsResponse,
  GateSummary,
  HealthResponse,
  LifecycleState,
  LightTicketSourceResponse,
  MetricsResponse,
  PhaseDetailResponse,
  PhaseStatus,
  PhaseSummary,
  PlanResolutionError,
  ProcessSummary,
  GroupsResponse,
  GroupTree,
  SessionCard,
  SessionDetailResponse,
  SessionPlan,
  SessionsResponse,
  SettingsResponse,
  UsageTotals,
  TicketsResponse,
  TicketSourceResponse,
} from "../../../dashboard/shared/types.ts";
import { listGroupSummaries, readGroupDecisionTree } from "./planning-route.ts";
import { ApiRequestError, jsonResponse, safely, verbatimJsonResponse, type ApiHandler, type ApiResponse, type HandlerRequest } from "./responses.ts";
import { decodePathSegments, validateAuthority } from "./security.ts";

export const API_ROUTE_TABLE = Object.freeze([
  { method: "GET", path: "/api/v1/health", name: "health" },
  { method: "GET", path: "/api/v1/sessions", name: "sessions" },
  { method: "GET", path: "/api/v1/sessions/:id", name: "session" },
  { method: "GET", path: "/api/v1/sessions/:id/phases/:phaseId", name: "phase" },
  { method: "GET", path: "/api/v1/sessions/:id/events", name: "events" },
  { method: "GET", path: "/api/v1/settings", name: "settings" },
  { method: "GET", path: "/api/v1/adapters", name: "adapters" },
  { method: "GET", path: "/api/v1/tickets", name: "tickets" },
  { method: "GET", path: "/api/v1/groups", name: "groups" },
  { method: "GET", path: "/api/v1/metrics", name: "metrics" },
  { method: "POST", path: "/api/v1/sessions/:id/archive", name: "archive" },
] as const);

export type ApiRouteName = (typeof API_ROUTE_TABLE)[number]["name"];

// The machine's own vocabulary, so a state the machine adds (PUBLISHED, B13-16)
// is filterable without a second copy here to fall behind.
const LIFECYCLE_STATES: readonly LifecycleState[] = TASK_STATES;

function parseJson(value: string): unknown {
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

/** Compiled prompts are read-only evidence; a malformed count is not a zero-line prompt. */
export function decodeCompiledPrompt(value: string): { text: string; lineCount: number } | null {
  const payload = parseJson(value);
  return readoutObject(payload) && readoutText(payload.text) && readoutCount(payload.lineCount)
    ? { text: payload.text, lineCount: payload.lineCount }
    : null;
}

function usage(row: SessionRow): UsageTotals {
  return {
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheWriteTokens: row.cache_write_tokens,
    reasoningTokens: row.reasoning_tokens,
    totalTokens: row.total_tokens,
    reasoningRelation: row.reasoning_relation,
    usageAuthority: row.usage_authority,
    estimatedCostUsd: row.estimated_cost_usd,
    costAuthority: row.cost_authority,
    costPartial: row.cost_partial === 1,
  };
}

function phaseUsage(db: DatabaseSync, sessionId: string, phaseId: string): UsageTotals {
  const row = db.prepare(`SELECT
      SUM(CASE WHEN type = 'usage' THEN json_extract(payload_json, '$.usage.inputTokens') END) AS input_tokens,
      SUM(CASE WHEN type = 'usage' THEN json_extract(payload_json, '$.usage.outputTokens') END) AS output_tokens,
      SUM(CASE WHEN type = 'usage' THEN json_extract(payload_json, '$.usage.cacheReadTokens') END) AS cache_read_tokens,
      SUM(CASE WHEN type = 'usage' THEN json_extract(payload_json, '$.usage.cacheWriteTokens') END) AS cache_write_tokens,
      SUM(CASE WHEN type = 'usage' THEN json_extract(payload_json, '$.usage.reasoningTokens') END) AS reasoning_tokens,
      MIN(CASE WHEN type = 'usage' THEN json_extract(payload_json, '$.usage.reasoningRelation') END) AS reasoning_relation,
      SUM(CASE WHEN type = 'usage' THEN json_extract(payload_json, '$.costUsd') END) AS estimated_cost_usd
    FROM events WHERE session_id = ? AND phase_id = ?`).get(sessionId, phaseId) as {
      input_tokens: number | null;
      output_tokens: number | null;
      cache_read_tokens: number | null;
      cache_write_tokens: number | null;
      reasoning_tokens: number | null;
      reasoning_relation: string | null;
      estimated_cost_usd: number | null;
    } | undefined;

  const input = row?.input_tokens ?? null;
  const output = row?.output_tokens ?? null;
  const cacheRead = row?.cache_read_tokens ?? null;
  const cacheWrite = row?.cache_write_tokens ?? null;
  const reasoning = row?.reasoning_tokens ?? null;
  const relation = (row?.reasoning_relation as "included-in-output" | "additive" | "unknown") ?? "unknown";

  let total: number | null = null;
  if (input !== null || output !== null || reasoning !== null) {
    const base = (input ?? 0) + (output ?? 0);
    total = relation === "additive" ? base + (reasoning ?? 0) : base;
  }

  const hasUsage = total !== null;
  return {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    reasoningTokens: reasoning,
    totalTokens: total,
    reasoningRelation: relation,
    usageAuthority: hasUsage ? "provider" : "none",
    estimatedCostUsd: row?.estimated_cost_usd ?? null,
    costAuthority: row?.estimated_cost_usd !== null && row?.estimated_cost_usd !== undefined ? "provider" : "unavailable",
    costPartial: false,
  };
}

function phase(row: PhaseRow): PhaseSummary {
  return {
    phaseId: row.phase_id,
    ordinal: row.ordinal,
    key: row.phase_key,
    name: row.name,
    kind: row.kind,
    owner: row.owner,
    description: row.description,
    status: row.status as PhaseStatus,
    correctionCount: row.correction_count,
    maxCorrections: row.max_corrections,
    error: row.error_code === null && row.error_message === null
      ? null
      : { code: row.error_code, message: row.error_message },
    startedAt: row.started_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
  };
}

function agent(row: AgentRow): AgentSummary {
  return {
    agent: row.agent,
    adapterId: row.adapter_id,
    provider: row.provider,
    color: row.color,
    requestedModel: row.requested_model,
    resolvedModel: row.resolved_model,
    modelProvenance: row.model_provenance,
    contextTokens: row.context_tokens,
    contextWindow: row.context_window,
    callCount: row.call_count,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheWriteTokens: row.cache_write_tokens,
    reasoningTokens: row.reasoning_tokens,
    totalTokens: row.total_tokens,
    estimatedCostUsd: row.estimated_cost_usd,
    costAuthority: row.cost_authority,
    sandboxBadge: row.sandbox_badge,
    sandboxMechanism: row.sandbox_mechanism,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

function activity(db: DatabaseSync, sessionId: string, phases: readonly PhaseSummary[]): ActivityPoint[] {
  const points: ActivityPoint[] = [];
  for (const item of phases) {
    if (item.startedAt === null) {
      points.push({ id: `${item.phaseId}:queued`, phaseId: item.phaseId, source: "phase", type: "phase_queued", status: item.status, startedAt: item.createdAt, endedAt: null });
    } else {
      points.push({ id: `${item.phaseId}:start`, phaseId: item.phaseId, source: "phase", type: "phase_start", status: "RUNNING", startedAt: item.startedAt, endedAt: null });
    }
    if (item.endedAt !== null) points.push({ id: `${item.phaseId}:end`, phaseId: item.phaseId, source: "phase", type: "phase_end", status: item.status, startedAt: item.endedAt, endedAt: item.endedAt });
  }
  for (const item of compactActivityForSession(db, sessionId, 80)) {
    points.push({ id: `event:${item.event_row}`, phaseId: item.phase_id, source: "event", type: item.type, status: item.status, startedAt: item.started_at, endedAt: item.ended_at });
  }
  return points
    .sort((left, right) => left.startedAt.localeCompare(right.startedAt) || left.id.localeCompare(right.id))
    .slice(-96);
}

function replay(db: DatabaseSync, sessionId: string): SessionCard["replay"] {
  const rows = replayPayloadsForSession(db, sessionId);
  for (const row of rows) {
    const payload = parseJson(row.payload_json);
    try { assertReplayRecord(payload); } catch { continue; }
    if (!readoutCount(payload.repetition) || !readoutCount(payload.order) || !readoutAtom(payload.arm)) continue;
    return { itemId: payload.itemId, arm: payload.arm, repetition: payload.repetition, order: payload.order };
  }
  return null;
}

function card(db: DatabaseSync, row: SessionRow): SessionCard {
  const phases = phasesForSession(db, row.session_id).map(phase);
  return {
    sessionId: row.session_id,
    project: row.project_slug,
    taskId: row.task_id,
    continuesTask: row.continues_task,
    groupId: row.group_id,
    planRef: row.plan_ref,
    replay: replay(db, row.session_id),
    attempt: row.attempt,
    workflowId: row.workflow_id,
    riskTier: row.risk_tier,
    protected: row.is_protected === 1,
    state: row.lifecycle_state as LifecycleState,
    request: row.request_text,
    callCeiling: row.call_ceiling,
    callsReserved: row.calls_reserved,
    callsSpent: row.calls_spent,
    observabilityDegraded: row.observability_degraded === 1,
    archived: row.archived === 1,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
    usage: usage(row),
    phases,
    agents: agentsForSession(db, row.session_id).map(agent),
    activity: activity(db, row.session_id, phases),
  };
}

function gate(row: GateRow): GateSummary {
  return {
    id: row.gate_result_id,
    phaseId: row.phase_id,
    round: row.correction_round,
    gateId: row.gate_id,
    kind: row.gate_kind,
    candidateSha: row.candidate_sha,
    passed: row.passed === 1,
    exitCode: row.exit_code,
    checks: parseJson(row.checks_json),
    violations: parseJson(row.violations_json),
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}

function processSummary(row: ProcessRow): ProcessSummary {
  return {
    id: row.process_id,
    phaseId: row.phase_id,
    runId: row.run_id,
    adapterId: row.adapter_id,
    role: row.role,
    transport: row.transport,
    status: row.status,
    registeredAt: row.registered_at,
    releasedAt: row.released_at,
    endedAt: row.ended_at,
    exitCode: row.exit_code,
    exitSignal: row.exit_signal,
  };
}

function event(row: EventRow): EventItem {
  return {
    row: row.event_row,
    id: row.event_id,
    phaseId: row.phase_id,
    runId: row.run_id,
    parentEventId: row.parent_event_id,
    firstSourceSeq: row.first_source_seq,
    lastSourceSeq: row.last_source_seq,
    type: row.type,
    name: row.name,
    status: row.status,
    payload: row.redaction_level === "private-ref" ? {} : parseJson(row.payload_json),
    startedAt: row.started_at,
    endedAt: row.ended_at,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheWriteTokens: row.cache_write_tokens,
    reasoningTokens: row.reasoning_tokens,
    totalTokens: row.total_tokens,
    estimatedCostUsd: row.estimated_cost_usd,
    costAuthority: row.cost_authority as CostAuthority | null,
  };
}

function requireSession(db: DatabaseSync, id: string): SessionRow {
  const found = getSession(db, id);
  if (found === null) throw new ApiRequestError(404, "session-not-found", "session not found");
  return found;
}

function searchParams(request: HandlerRequest, allowed: readonly string[]): URLSearchParams {
  const params = new URL(request.url, "http://127.0.0.1").searchParams;
  for (const key of params.keys()) {
    if (!allowed.includes(key)) throw new ApiRequestError(400, "invalid-query", `unknown query parameter: ${key}`);
    if (params.getAll(key).length !== 1) throw new ApiRequestError(400, "invalid-query", `duplicate query parameter: ${key}`);
  }
  return params;
}

function boundedInteger(params: URLSearchParams, key: string, fallback: number, minimum: number, maximum: number): number {
  const raw = params.get(key);
  if (raw === null) return fallback;
  if (!/^(?:0|[1-9][0-9]*)$/.test(raw)) throw new ApiRequestError(400, "invalid-query", `${key} must be an integer`);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ApiRequestError(400, "invalid-query", `${key} is outside its allowed range`);
  }
  return parsed;
}

function allowedNextActions(state: string): string[] {
  if (state === "DRAFT") return ["prepare in terminal"];
  if (state === "PREPARED") return ["run in terminal"];
  if (state === "AWAITING_OWNER") return ["inspect owner gate in terminal"];
  if (["RUNNING", "GATING", "REVIEWING", "LANDING"].includes(state)) return ["watch"];
  // The owner's publish act (L27) is open from LANDED, and nothing else said so (B13-17).
  if (state === "LANDED") return ["publish in terminal"];
  return [];
}

export interface ApiRouterOptions {
  readonly dbPath: string;
  readonly config: AwsfConfig;
  /** Resolved catalog plans; the list response never receives paths or bodies. */
  readonly planSources?: readonly ResolvedPlanSource[] | undefined;
  /** Checkout whose catalog is re-resolved on each read when `planSources` is absent. */
  readonly repository?: string | undefined;
  /** Defaults to the directory containing the projection database. */
  readonly stateRoot?: string | undefined;
  readonly open?: typeof openDatabase | undefined;
}

export interface ApiRouter {
  dispatch(request: HandlerRequest): Promise<ApiResponse>;
  close(): void;
}

const CATALOG_FILE = "awsf.project.yaml";

/**
 * The catalog text, or null when the checkout has none. Only the catalog file's
 * own absence is null: an ENOENT from resolving the plans root it declares is a
 * plan that cannot be resolved, which inv 12 makes a failure (B2-03, B2-04).
 */
function readCatalogText(catalogPath: string): string | null {
  try {
    return readFileSync(catalogPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function repositoryPlacement(catalog: ProjectCatalog, repository: string): Placement {
  const planRepo = Object.entries(catalog.repositories).find(([, r]) => r.role === "plan");
  const repositoryId = planRepo ? planRepo[0] : "plans";
  return {
    version: "awsf.placement/v1",
    project: catalog.project.slug,
    repositories: {
      [repositoryId]: { path: resolve(repository) },
    },
  };
}

/** Resolves dashboard ticket stores through the repository's declared catalog. */
export function resolveTicketPlanSources(repository = process.cwd()): readonly ResolvedPlanSource[] {
  const catalogPath = resolve(repository, CATALOG_FILE);
  const text = readCatalogText(catalogPath);
  if (text === null) return Object.freeze([]);
  const catalog = loadCatalog(text);
  const plansRoot = resolve(repository, catalog.plans.root);
  readdirSync(plansRoot);
  return resolvePlanSources(catalogPath, catalog, repositoryPlacement(catalog, repository));
}

/**
 * The board's resolution. Unlike the CLI's, a checkout with no catalog is not
 * an empty plan set: the board needs a catalog to locate both its plan sets
 * and the plans root's separate light store (B2-02).
 */
interface BoardPlanResolution {
  readonly sources: readonly ResolvedPlanSource[];
  readonly watchPaths: readonly string[];
}

function resolveBoardPlanSources(repository: string): BoardPlanResolution {
  const catalogPath = resolve(repository, CATALOG_FILE);
  const text = readCatalogText(catalogPath);
  if (text === null) {
    throw new Error(`no ${CATALOG_FILE} in this checkout: the board shows catalog plans and their plans root's light tickets, `
      + "so the flat specs/tickets set here is listed by `awsf backlog --light` and `awsf ticket list --light`, not here");
  }
  const catalog = loadCatalog(text);
  const plansRoot = resolve(repository, catalog.plans.root);
  readdirSync(plansRoot);
  const sources = resolvePlanSources(catalogPath, catalog, repositoryPlacement(catalog, repository));
  // A declared default plan whose ticket directory is missing used to read as
  // an empty group, so the board was empty with HTTP 200 (B2-02's second case).
  // The CLI refuses the same layout since W04 task 20 landed (B7-06, owner call
  // O8), so the board does too rather than show the default plan as ticketless.
  // A non-default plan with no directory yet is only a plan not ticketed yet.
  const defaultSource = sources.find((source) => basename(source.planPath, ".html") === catalog.plans.default);
  if (defaultSource !== undefined && !existsSync(defaultSource.ticketsPath)) {
    throw new Error(`default plan ${JSON.stringify(catalog.plans.default)} has no ticket directory at `
      + `${JSON.stringify(defaultSource.ticketsPath)}; the board does not show it as a plan with no tickets`);
  }
  return {
    sources,
    // Plan discovery reads the catalog and plan-root entries. The tickets
    // parents are watched too, so creating or removing a plan's ticket
    // directory invalidates the cache without rereading stable catalog data.
    watchPaths: [...new Set([catalogPath, plansRoot, ...sources.map((source) => dirname(source.ticketsPath))])],
  };
}

function pathFingerprint(path: string): string {
  try {
    const metadata = statSync(path, { bigint: true });
    return [metadata.dev, metadata.ino, metadata.size, metadata.mtimeNs, metadata.ctimeNs].join(":");
  } catch (error) {
    return `!${(error as NodeJS.ErrnoException).code ?? "unreadable"}`;
  }
}

function planSourcesFingerprint(paths: readonly string[]): string {
  return paths.map((path) => `${path}\0${pathFingerprint(path)}`).join("\n");
}

const PLAN_UNRESOLVED = "PlanUnresolved" satisfies PlanResolutionError["code"];

/** The resolver's own message, with the checkout path shown as `.`: plan reads never send paths. */
function planResolutionError(error: unknown, repository: string): PlanResolutionError {
  const message = error instanceof Error ? error.message : String(error);
  const escapedRepo = JSON.stringify(repository).slice(1, -1);
  const normalizedRepo = repository.replace(/\\/g, "/");
  let sanitized = message
    .split(escapedRepo).join(".")
    .split(repository).join(".")
    .split(normalizedRepo).join(".");
  sanitized = sanitized.replace(/(['"]?)\.(\\[^'"\s]+)(['"]?)/g, (_match, q1, pathPart, q2) => {
    return `${q1}.${pathPart.replace(/\\/g, "/")}${q2}`;
  });
  sanitized = sanitized.replace(/\/{2,}/g, "/");
  return Object.freeze({ code: PLAN_UNRESOLVED, message: sanitized });
}

interface PlanCatalog {
  readonly key: string;
  readonly reader: PlanTicketReader;
  readonly sessionPlans: readonly SessionPlan[];
}

function planCatalogKey(sources: readonly ResolvedPlanSource[]): string {
  return sources.map((source) => `${source.planPath}\0${source.ticketsPath}`).join("\n");
}

function planCatalog(sources: readonly ResolvedPlanSource[]): PlanCatalog {
  return Object.freeze({
    key: planCatalogKey(sources),
    reader: new PlanTicketReader(sources),
    // Structural classification only: `classifyPlans` reads no plan HTML, so the
    // sessions list stays a database read plus one resolved catalog.
    sessionPlans: Object.freeze(classifyPlans(sources).map((plan) => ({
      id: plan.id, name: plan.name, kind: plan.kind,
      parentSpine: plan.parentSpine, parentSpineName: plan.parentSpineName,
    }))),
  });
}

/** One read of the plan catalog: the set to serve, if any, and why it is not fresh. */
interface PlanRead {
  readonly catalog: PlanCatalog | null;
  readonly error: PlanResolutionError | null;
}

/** The fields that say a plan list is stale, or never resolved; none when it is fresh. */
function planReadFlags(read: PlanRead): { stale?: true; planError?: PlanResolutionError } {
  if (read.error === null) return {};
  return read.catalog === null ? { planError: read.error } : { stale: true, planError: read.error };
}

/** The catalog a plan route serves, or the named refusal when none has resolved. */
function requireCatalog(read: PlanRead): PlanCatalog {
  if (read.catalog !== null) return read.catalog;
  throw new ApiRequestError(503, PLAN_UNRESOLVED, read.error?.message ?? "the plan catalog did not resolve");
}

function routeParams(routePath: string, segments: readonly string[]): Record<string, string> | null {
  const expected = routePath.split("/").slice(1);
  if (expected.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < expected.length; index += 1) {
    const pattern = expected[index] ?? "";
    const actual = segments[index] ?? "";
    if (pattern.startsWith(":")) params[pattern.slice(1)] = actual;
    else if (pattern !== actual) return null;
  }
  return params;
}

export function createApiRouter(options: ApiRouterOptions): ApiRouter {
  const opener = options.open ?? openDatabase;
  const readDb = opener(options.dbPath, { readonly: true });
  try {
    const readMetricsPayload = createMetricsPayloadReader(readDb);
    const planningStateRoot = options.stateRoot ?? dirname(options.dbPath);
    // Catalog resolution is checked against the catalog, plan-root, and ticket
    // directory metadata on each read. A changed input is re-resolved so new
    // plans reach the backlog without a restart; stable polls avoid synchronous
    // catalog parsing and directory walks. The reader is rebuilt only when the
    // resolved plan set changes, keeping its per-file cache across ordinary polls.
    //
    // A catalog that fails to resolve is never a silent skip (inv 12, owner
    // decision O4; B2-02, B2-03, B2-04, B2-17). It used to be one twice over: an
    // ENOENT anywhere became an empty board with HTTP 200, and any other failure
    // kept the last good set with nothing said. Now the dashboard stays up but
    // says what it shows: with no good set yet the plan reads refuse with
    // `PlanUnresolved` and the resolver's message, and a last good set is served
    // only beside `stale: true` and that message. The router starts either way.
    let plans: PlanCatalog | null = options.planSources === undefined ? null : planCatalog(options.planSources);
    let planError: PlanResolutionError | null = null;
    let resolvedRepository: string | null = null;
    let resolvedWatchPaths: readonly string[] | null = null;
    let resolvedFingerprint: string | null = null;
    const currentPlans = (): PlanRead => {
      if (options.planSources !== undefined) return { catalog: plans, error: null };
      const repository = resolve(options.repository ?? process.cwd());
      if (plans !== null && resolvedRepository === repository && resolvedWatchPaths !== null &&
          resolvedFingerprint === planSourcesFingerprint(resolvedWatchPaths)) {
        planError = null;
        return { catalog: plans, error: null };
      }
      try {
        const resolution = resolveBoardPlanSources(repository);
        if (plans === null || planCatalogKey(resolution.sources) !== plans.key) plans = planCatalog(resolution.sources);
        resolvedRepository = repository;
        resolvedWatchPaths = resolution.watchPaths;
        resolvedFingerprint = planSourcesFingerprint(resolvedWatchPaths);
        planError = null;
      } catch (error) {
        // Keep the last good plan set for a stale response, but retry resolution
        // on the next read rather than caching a transient or malformed failure.
        resolvedRepository = null;
        resolvedWatchPaths = null;
        resolvedFingerprint = null;
        planError = planResolutionError(error, repository);
      }
      return { catalog: plans, error: planError };
    };
    currentPlans();
    let archiveDb: DatabaseSync | null = null;

    const handlers: Readonly<Record<ApiRouteName, ApiHandler>> = {
    health: safely(() => {
      const status = projectionHealth(readDb);
      return jsonResponse({ ok: true, project: options.config.project.slug, ...status } satisfies HealthResponse);
    }),
    sessions: safely((request) => {
      const params = searchParams(request, ["limit", "before", "beforeId", "state", "archived"]);
      const limit = boundedInteger(params, "limit", 50, 1, 100);
      const before = params.get("before") ?? undefined;
      if (before !== undefined && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(before) || Number.isNaN(Date.parse(before)))) {
        throw new ApiRequestError(400, "invalid-query", "before must be an ISO timestamp");
      }
      // The database compares canonical ISO timestamps as text. Equivalent
      // inputs such as a whole-second cursor must use the same millisecond form
      // as the stored started_at values or the lexical boundary shifts.
      const canonicalBefore = before === undefined ? undefined : new Date(before).toISOString();
      const beforeId = params.get("beforeId") ?? undefined;
      if (beforeId !== undefined && (before === undefined || beforeId.length === 0 || beforeId.length > 256)) {
        throw new ApiRequestError(400, "invalid-query", "beforeId requires before and a nonempty session id of at most 256 characters");
      }
      const state = params.get("state") ?? undefined;
      if (state !== undefined && !(LIFECYCLE_STATES as readonly string[]).includes(state)) {
        throw new ApiRequestError(400, "invalid-query", "state is not a lifecycle state");
      }
      const archivedRaw = params.get("archived");
      if (archivedRaw !== null && archivedRaw !== "true" && archivedRaw !== "false") {
        throw new ApiRequestError(400, "invalid-query", "archived must be true or false");
      }
      const rows = listSessions(readDb, {
        limit,
        ...(canonicalBefore === undefined ? {} : { before: canonicalBefore }),
        ...(beforeId === undefined ? {} : { beforeId }),
        ...(state === undefined ? {} : { state }),
        archived: archivedRaw === "true",
      });
      // Runs are database rows, so a catalog that does not resolve never refuses
      // this list; the plan list beside them carries the error instead.
      const planRead = currentPlans();
      return jsonResponse({
        sessions: rows.map((row) => card(readDb, row)),
        plans: [...(planRead.catalog?.sessionPlans ?? [])],
        ...planReadFlags(planRead),
      } satisfies SessionsResponse);
    }),
    session: safely(async (_request, params) => {
      const row = requireSession(readDb, params.id ?? "");
      const base = card(readDb, row);
      const directory = attemptDir(
        options.stateRoot ?? dirname(options.dbPath),
        row.project_slug,
        row.task_id,
        String(row.attempt),
      );
      const [summary, runReport] = await Promise.all([
        readLandingSummary(directory),
        locateRunReport(directory),
      ]);
      const response: SessionDetailResponse = {
        ...base,
        baseSha: row.base_sha,
        headSha: row.head_sha,
        candidateSha: row.candidate_sha,
        workerProvider: row.worker_provider,
        workerModelRequested: row.worker_model_requested,
        workerModelResolved: row.worker_model_resolved,
        reviewProvider: row.review_provider,
        reviewVerdict: row.review_verdict,
        correctionsAuto: row.corrections_auto,
        correctionsOwner: row.corrections_owner,
        ownerReentries: row.owner_reentries,
        stateRevision: row.state_revision,
        landingSummary: summary,
        candidateDiffStat: candidateDiffStatForSession(readDb, row.session_id, row.base_sha, row.candidate_sha),
        runReportPath: runReport?.taskRelativePath ?? null,
        transitions: transitionsForSession(readDb, row.session_id).map((item) => ({
          id: item.transition_id,
          seq: item.seq,
          from: item.from_state,
          to: item.to_state,
          actor: item.actor,
          edgeId: item.edge_id,
          reason: { source: item.reason_source, code: item.reason_code, detail: item.reason_detail },
          spawnSite: item.spawn_site === 1,
          at: item.at,
        })),
        gates: gatesForSession(readDb, row.session_id).map(gate),
        processes: processesForSession(readDb, row.session_id).map(processSummary),
        allowedNextActions: allowedNextActions(row.lifecycle_state),
      };
      return jsonResponse(response);
    }),
    phase: safely((_request, params) => {
      const sessionId = params.id ?? "";
      const phaseReference = params.phaseId ?? "";
      const session = requireSession(readDb, sessionId);
      const found = phaseForSession(readDb, sessionId, phaseReference);
      if (found === null) throw new ApiRequestError(404, "phase-not-found", "phase not found");
      const phaseId = found.phase_id;
      const snapshot = configSnapshotForSession(readDb, sessionId);
      const envelopes: EnvelopeRound[] = envelopesForPhase(readDb, sessionId, phaseId).map((item) => ({
        id: item.envelope_id,
        agent: item.agent,
        schemaId: item.schema_id,
        correctionRound: item.correction_round,
        valid: item.valid === 1,
        producerStatus: item.producer_status,
        payload: parseJson(item.payload_json),
        violations: parseJson(item.violations_json),
        createdAt: item.created_at,
      }));
      const response: PhaseDetailResponse = {
        sessionId,
        requestText: found.kind === "engineer" ? session.request_text : null,
        phase: phase(found),
        effectiveConfig: snapshot === null ? {} : parseJson(snapshot),
        compiledPrompts: compiledPromptEvents(readDb, found.phase_id).flatMap((item) => {
          const payload = decodeCompiledPrompt(item.payload_json);
          return payload === null ? [] : [{ name: item.name, ...payload }];
        }),
        envelopes,
        gates: gatesForSession(readDb, sessionId, phaseId).map(gate),
        usage: phaseUsage(readDb, sessionId, phaseId),
        agents: agentsForSession(readDb, sessionId).map(agent),
        processes: processesForSession(readDb, sessionId, phaseId).map(processSummary),
      };
      return jsonResponse(response);
    }),
    events: safely((request, params) => {
      const sessionId = params.id ?? "";
      requireSession(readDb, sessionId);
      const query = searchParams(request, ["after", "limit"]);
      const after = boundedInteger(query, "after", 0, 0, Number.MAX_SAFE_INTEGER);
      const limit = boundedInteger(query, "limit", 200, 1, 500);
      const rows = pollEvents(readDb, sessionId, after, limit + 1);
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const response: EventsResponse = {
        events: page.map(event),
        cursor: page.at(-1)?.event_row ?? after,
        hasMore,
      };
      return jsonResponse(response);
    }),
    settings: safely(() => jsonResponse({ settings: buildEffectiveConfig(options.config) } satisfies SettingsResponse)),
    tickets: safely(async (request) => {
      const params = searchParams(request, ["plan", "ticket", "light"]);
      const plan = params.get("plan");
      const ticket = params.get("ticket");
      const lightId = params.get("light");
      const repository = options.repository !== undefined || options.planSources === undefined
        ? resolve(options.repository ?? process.cwd())
        : null;
      if (lightId !== null) {
        if (plan !== null || ticket !== null) {
          throw new ApiRequestError(400, "invalid-query", "light cannot be supplied with plan or ticket");
        }
        if (!/^T\d\d$/u.test(lightId)) {
          throw new ApiRequestError(400, "invalid-query", "light must be a zero-padded Tnn id");
        }
        requireCatalog(currentPlans());
        if (repository !== null) {
          const store = await lightTicketStore(repository);
          try {
            const source = await readFile(resolve(store.directory, `${lightId}.md`), "utf8");
            return verbatimJsonResponse({ uid: `light/${lightId}`, light: true, ticket: lightId, source } satisfies LightTicketSourceResponse);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
        }
        throw new ApiRequestError(404, "ticket-not-found", "light ticket not found");
      }
      if ((plan === null) !== (ticket === null)) {
        throw new ApiRequestError(400, "invalid-query", "plan and ticket must be supplied together");
      }
      if (plan !== null && ticket !== null) {
        if (!/^[TW]\d\d$/u.test(ticket)) {
          throw new ApiRequestError(400, "invalid-query", "ticket must be a zero-padded Tnn or Wnn id");
        }
        const source = await requireCatalog(currentPlans()).reader.source(plan, ticket);
        if (source === null) throw new ApiRequestError(404, "ticket-not-found", "ticket not found");
        const body = { uid: `${plan}/${ticket}`, plan, ticket, source } satisfies TicketSourceResponse;
        // Source text is explicitly exempt from response scrubbing so it stays
        // byte-exact for repository inspection.
        return verbatimJsonResponse(body);
      }

      const planRead = currentPlans();
      const backlog = await queryPlanBacklog(
        requireCatalog(planRead).reader,
        backlogSessionCosts(readDb).map((row) => ({ taskId: row.task_id, estimatedCostUsd: row.estimated_cost_usd, costAuthority: row.cost_authority })),
      );
      let light = emptyLightBacklog();
      if (repository !== null) {
        try {
          light = await queryLightBacklog(await lightTicketStore(repository));
        } catch (error) {
          light = { ...light, error: planResolutionError(error, repository).message };
        }
      }
      return jsonResponse({ ...backlog, light, ...planReadFlags(planRead) } satisfies TicketsResponse);
    }),
    groups: safely(async (request) => {
      // One route, two shapes, exactly as `tickets` above: the list without a
      // selector, one group's decision tree with it. A group id is a path-safe
      // identifier on disk, so anything else is refused before it reaches the
      // filesystem rather than being normalized into something that resolves.
      const params = searchParams(request, ["group"]);
      const group = params.get("group");
      if (group === null) {
        return jsonResponse(await listGroupSummaries({
          stateRoot: planningStateRoot, project: options.config.project.slug,
        }) satisfies GroupsResponse);
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/u.test(group)) {
        throw new ApiRequestError(400, "invalid-query", "group must be a path-safe identifier");
      }
      const tree = await readGroupDecisionTree({
        stateRoot: planningStateRoot, project: options.config.project.slug, group,
      });
      // A group a run names but the planning store never recorded replays to
      // revision 0, which `awsf group` also treats as absent: a driving session
      // minted the id and captured nothing under it. That is a missing group,
      // not an empty one, and returning a hollow tree would make the screen
      // claim a session with no decisions rather than no session at all.
      if (tree.revision === 0) throw new ApiRequestError(404, "group-not-found", "group not found");
      return jsonResponse(tree satisfies GroupTree);
    }),
    metrics: safely((request) => {
      // Read-only and unfiltered: the tab and the CLI apply their lenses to this one payload.
      searchParams(request, []);
      return jsonResponse(readMetricsPayload({ extractedAt: new Date().toISOString() }) satisfies MetricsResponse);
    }),
    adapters: safely(async () => {
      const adapters: AdapterHealth[] = await Promise.all(Object.entries(options.config.adapters).map(async ([id, entry]) => {
        const enabled = entry.enabled !== false;
        const adapter = enabled ? adapterFor(entry, options.config.runtime) : null;
        const availability = adapter === null ? null : await adapter.isAvailable(undefined, process.env);
        const blocked = availability?.status === "blocked";
        return {
          id,
          kind: entry.kind,
          provider: entry.provider ?? null,
          enabled,
          status: !enabled ? "disabled" : blocked ? "blocked" : "configured",
          code: blocked ? availability?.code ?? null : null,
        };
      }));
      return jsonResponse({ adapters } satisfies AdaptersResponse);
    }),
    archive: safely((_request, params) => {
      const sessionId = params.id ?? "";
      requireSession(readDb, sessionId);
      archiveDb ??= opener(options.dbPath);
      if (!setSessionArchived(archiveDb, sessionId)) {
        throw new ApiRequestError(404, "session-not-found", "session not found");
      }
      return jsonResponse({ archived: true } satisfies ArchiveResponse);
    }),
  };

  return {
    async dispatch(request): Promise<ApiResponse> {
      try {
        validateAuthority(request.headers);
        const segments = decodePathSegments(request.url);
        const pathMatches = API_ROUTE_TABLE.map((route) => ({ route, params: routeParams(route.path, segments) }))
          .filter((candidate) => candidate.params !== null);
        const match = pathMatches.find((candidate) => candidate.route.method === request.method);
        if (match !== undefined && match.params !== null) {
          return handlers[match.route.name](request, match.params);
        }
        if (pathMatches.length > 0) throw new ApiRequestError(405, "method-not-allowed", "method not allowed");
        throw new ApiRequestError(404, "not-found", "route not found");
      } catch (error) {
        return safely(() => { throw error; })(request, {});
      }
    },
    close(): void {
      readDb.close();
      archiveDb?.close();
    },
  };
  } catch (error) {
    readDb.close();
    throw error;
  }
}
