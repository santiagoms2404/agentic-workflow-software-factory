// The SQLite projector — the only place besides `sqlite.ts` and the
// migrations that may write to the database (enforced by
// `sqlite-write-fence.test.ts`). Projection is a pure function of the
// journal: given the same `JournalRecord` twice, the second application is a
// no-op, and a failure never throws into the caller's phase — it degrades.

import { existsSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { JournalRecord } from "../persistence/journal.ts";
import { assertPlanAdmissionRecord, type PlanAdmissionRecord } from "../contracts/plan-admission.ts";
import type { NormalizedEvent } from "../contracts/normalized-events.ts";
import { isPersistableKind } from "../contracts/normalized-events.ts";
import { rollbackAfterFailure, type DatabaseSync } from "./sqlite.ts";
import type { AttemptEvidence, RecordedAgentPurpose } from "./attempt-evidence.ts";
import type { RouteSelectionProvenance } from "../contracts/route-selection.ts";
import { assertAttributionRecord, attributionRecordDigest, type AttributionRecord } from "../contracts/attribution-record.ts";
import type { ReplayRecord } from "../contracts/proving-ground.ts";
import type { DecisionRecord } from "../contracts/decision-record.ts";
import { projectedRoute, resolvePhaseRoute } from "./phase-route.ts";
import { readoutObject } from "./readout-values.ts";
import {
  scrubCredentialString,
  scrubCredentials,
  scrubJsonText,
  stringifyRedacted,
} from "../policy/redaction.ts";

export interface ProjectionContext {
  sessionId: string;
  runId: string;
  /** `null` for session-level events not attached to any phase. */
  phaseId: string | null;
}

export interface ProjectionOutcome {
  ok: boolean;
  /** `false` when the record was already applied (idempotent no-op). */
  applied: boolean;
  /**
   * The session's observability is degraded — the projection no longer
   * matches the journal. True on every failure, INCLUDING one so bad that
   * the flag could not be written into the database itself: a session is
   * degraded because the projection failed, not because a row says so.
   */
  degraded: boolean;
  /**
   * Whether `sessions.observability_degraded` was actually set. `false` with
   * `degraded: true` means the database could not even record its own
   * illness — the caller's journaled notice is then the only durable flag,
   * and `awsf db rebuild` is the only exit.
   */
  flagPersisted: boolean;
  notice?: { code: "sqlite-projection-failed"; message: string; detail: string | null };
}

/** The minimum a caller must supply to mint a `sessions` row before projecting its events. */
export interface SessionInit {
  sessionId: string;
  projectSlug: string;
  taskId: string;
  continuesTask: string | null;
  /** The driving session this run came out of, or NULL when none was recorded. */
  groupId: string | null;
  /** The registered plan this run belongs to, or NULL when none was named. */
  planRef: string | null;
  attempt: number;
  workflowId: string;
  riskTier: 0 | 1 | 2;
  isProtected: boolean;
  requestText: string;
  callCeiling: number;
  configSnapshotJson: string;
  journalPath: string;
  startedAt: string;
}

/**
 * Inserts the `sessions` row a session's events are projected against.
 * `INSERT OR IGNORE` so re-running session creation for the same id is a
 * no-op rather than a constraint-violation throw.
 */
export interface AttemptStatusProjection extends SessionInit {
  lifecycleState: string;
  baseSha: string | null;
  candidateSha: string | null;
  callsSpent: number;
  callsReserved: number;
  correctionsAuto: number;
  correctionsOwner: number;
  /** Attempt-scoped owner re-entries, separate from the per-phase pair above. */
  ownerReentries: number;
  workerModelResolved: string | null;
  updatedAt: string;
  endedAt: string | null;
  stateRevision: number;
  evidence?: AttemptEvidence;
  admission?: PlanAdmissionRecord;
  /** The proving-ground replay the attempt measures (`awsf prove`); absent or `null` on every other attempt. */
  replay?: ReplayRecord | null;
}

/**
 * Projects one canonical CLI attempt record into its session summary.
 *
 * The journal sequence is also the projection cursor. Re-applying a record is
 * a no-op; skipping a record degrades rather than manufacturing a complete
 * summary. Like provider-event projection, failure never throws into the
 * lifecycle command that already durably journaled its transition.
 */
/**
 * Which agent records may write the columns that prove the review inversion.
 *
 * `build` is the candidate-producing phase and always writes: there is exactly
 * one per workflow, so it cannot race itself.
 *
 * `support` — a planner, a documenter, a scout — writes only into an empty
 * column. That keeps a worker on record for a read-only recipe that has no
 * build phase at all, while making it impossible for the documenter that runs
 * *after* the builder to overwrite the builder's provider. That overwrite is
 * the defect this clause exists for: `simple-sdlc` ran its builder on one
 * provider and its reviewer on the other, and projected both columns as
 * `anthropic`, so the dashboard showed a correctly inverted run as uninverted.
 *
 * An absent purpose, and the legacy `worker` spelling, always write. Journals
 * predating this split recorded one worker call and meant the columns to come
 * from it; a rebuild must project them the way it always did rather than invent
 * a distinction the journal never carried.
 */
function workerColumnClause(purpose: RecordedAgentPurpose | undefined): string {
  return purpose === "support" ? " AND worker_provider IS NULL" : "";
}

function projectRoleRoute(db: DatabaseSync, sessionId: string, purpose: RecordedAgentPurpose | undefined,
  provider: string, requestedModel: string, resolvedModel: string | null): void {
  const safeProvider = scrubCredentialString(provider);
  if (purpose === "review") {
    db.prepare("UPDATE sessions SET review_provider=? WHERE session_id=?").run(safeProvider, sessionId);
    return;
  }
  db.prepare(`UPDATE sessions SET worker_provider=?, worker_model_requested=?, worker_model_resolved=?
    WHERE session_id=?${workerColumnClause(purpose)}`).run(
    safeProvider, scrubCredentialString(requestedModel), resolvedModel === null ? null : scrubCredentialString(resolvedModel), sessionId);
}

export function persistDegradedMarker(
  journalOrAttemptPath: string,
  sessionId: string,
  detail: unknown,
): void {
  try {
    let dir = journalOrAttemptPath;
    try {
      if (!statSync(dir).isDirectory()) {
        dir = dirname(dir);
      }
    } catch {
      dir = dirname(dir);
    }
    const marker = JSON.stringify({
      sessionId,
      degradedAt: new Date().toISOString(),
      detail: detail instanceof Error ? detail.message : String(detail ?? ""),
    });
    writeFileSync(join(dir, ".degraded"), marker, "utf8");
    writeFileSync(join(dir, "observability-degraded"), marker, "utf8");
  } catch {
    // Best-effort durable marker
  }
}

export function hasDegradedMarker(journalOrAttemptPath: string): boolean {
  try {
    let dir = journalOrAttemptPath;
    try {
      if (!statSync(dir).isDirectory()) {
        dir = dirname(dir);
      }
    } catch {
      dir = dirname(dir);
    }
    return (
      existsSync(join(dir, ".degraded")) ||
      existsSync(join(dir, "observability-degraded")) ||
      existsSync(join(dir, ".observability-degraded"))
    );
  } catch {
    return false;
  }
}

export function projectAttemptStatus(
  db: DatabaseSync,
  status: AttemptStatusProjection,
  sourceSeq: number,
): ProjectionOutcome {
  try {
    const session = db.prepare("SELECT 1 AS present FROM sessions WHERE session_id = ?").get(status.sessionId);
    if (session === undefined) createSession(db, status);
    const lastSeq = getLastProjectedSeq(db, status.sessionId);
    if (lastSeq === null) throw new Error(`no session row for ${status.sessionId}`);
    if (sourceSeq <= lastSeq) {
      return { ok: true, applied: false, degraded: false, flagPersisted: false };
    }
    if (sourceSeq !== lastSeq + 1 || status.stateRevision !== sourceSeq) {
      throw new Error(
        `non-contiguous attempt projection: cursor ${lastSeq}, source_seq ${sourceSeq}, revision ${status.stateRevision}`,
      );
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      if (status.evidence !== undefined) applyAttemptEvidence(db, status.sessionId, sourceSeq, status.evidence);
      if (status.admission !== undefined) {
        assertPlanAdmissionRecord(status.admission);
        db.prepare(`INSERT OR IGNORE INTO events
          (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name, payload_json, started_at)
          VALUES (?, ?, NULL, ?, ?, 'notice', 'plan-admission', ?, ?)`)
          .run(`${status.sessionId}:plan-admission:${sourceSeq}`, status.sessionId, sourceSeq, sourceSeq,
            stringifyRedacted(status.admission), status.admission.at);
      }
      if (status.replay != null) projectReplay(db, status.sessionId, sourceSeq, status.replay, status.updatedAt);
      // `call_ceiling` is written on every record, not only at session creation:
      // an owner raise moves it mid-attempt, and a column that only ever held
      // the creation-time number would make the dashboard's `spent/ceiling`
      // meter say the run is over a ceiling it was granted past.
      db.prepare(`UPDATE sessions SET
          lifecycle_state = ?, base_sha = ?, candidate_sha = ?, call_ceiling = ?, calls_spent = ?, calls_reserved = ?,
          corrections_auto = ?, corrections_owner = ?, owner_reentries = ?, worker_model_resolved = ?,
          updated_at = ?, ended_at = ?, state_revision = ?, last_projected_seq = ?
        WHERE session_id = ?`).run(
        status.lifecycleState,
        status.baseSha,
        status.candidateSha,
        status.callCeiling,
        status.callsSpent,
        status.callsReserved,
        status.correctionsAuto,
        status.correctionsOwner,
        status.ownerReentries,
        status.workerModelResolved === null ? null : scrubCredentialString(status.workerModelResolved),
        status.updatedAt,
        status.endedAt,
        status.stateRevision,
        sourceSeq,
        status.sessionId,
      );
      db.exec("COMMIT");
    } catch (error) {
      rollbackAfterFailure(db);
      throw error;
    }
    return { ok: true, applied: true, degraded: false, flagPersisted: false };
  } catch (error) {
    let flagPersisted = false;
    try {
      setDegraded(db, status.sessionId);
      flagPersisted = true;
    } catch {
      // The journal still owns the failed record when SQLite cannot flag itself.
    }
    if (!flagPersisted && status.journalPath) {
      persistDegradedMarker(status.journalPath, status.sessionId, error);
    }
    return {
      ok: false,
      applied: false,
      degraded: true,
      flagPersisted,
      notice: {
        code: "sqlite-projection-failed",
        message: `attempt projection failed for session ${status.sessionId} at source_seq ${sourceSeq}`,
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

/**
 * Projects one `awsf relate` declaration onto every session of that task.
 *
 * Task-scoped, so every attempt of the task carries the edge: the declaration
 * is about the task, and a projection that set it on the newest attempt alone
 * would make the same task answer "what do you continue" two different ways
 * depending on which run you opened.
 *
 * Separate from `projectAttemptStatus` because it has no attempt journal behind
 * it. `relate` writes no attempt record — that is the whole point of the
 * task-scoped store — so there is no `source_seq` to advance and no cursor to
 * move. The notice row carries the reason, which the column cannot.
 */
export function projectTaskRelation(
  db: DatabaseSync,
  relation: { project: string; taskId: string; continuesTask: string; reason: string; at: string },
): void {
  const taskId = scrubCredentialString(relation.taskId);
  const project = scrubCredentialString(relation.project);
  db.prepare("UPDATE sessions SET continues_task = ? WHERE project_slug = ? AND task_id = ?")
    .run(scrubCredentialString(relation.continuesTask), project, taskId);
  const sessions = db.prepare("SELECT session_id FROM sessions WHERE project_slug = ? AND task_id = ?")
    .all(project, taskId) as unknown as Array<{ session_id: string }>;
  for (const row of sessions) {
    db.prepare(`INSERT OR IGNORE INTO events
      (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
       payload_json, started_at) VALUES (?, ?, NULL, 1, 1, 'task_relation', 'task continuation declared', ?, ?)`)
      .run(`${row.session_id}:task-relation:${relation.at}`, row.session_id,
        stringifyRedacted({ taskId, continuesTask: relation.continuesTask, reason: relation.reason }), relation.at);
  }
}

/**
 * Projects one owner attribution (`awsf attribute`) of a BLOCKED or CANCELLED
 * attempt onto its session: one session-level `events` row of type `attribution`.
 *
 * Like `projectTaskRelation`, it has no attempt journal behind it, so there is
 * no `source_seq` to advance: the record lives in the task's
 * `attributions.jsonl`, and `awsf db rebuild` replays that file through this
 * same function. The row's id is derived from the record, so projecting it
 * twice is a no-op and two different records never collide. The latest row
 * for a session is the attribution in force; earlier rows stay.
 *
 * An attempt with no projected session gets no row. The record is still
 * durable in the task's file, and the next rebuild places it.
 */
export function projectAttribution(db: DatabaseSync, record: AttributionRecord): void {
  assertAttributionRecord(record);
  const row = db.prepare("SELECT session_id FROM sessions WHERE project_slug = ? AND task_id = ? AND attempt = ?")
    .get(scrubCredentialString(record.project), scrubCredentialString(record.taskId), record.attempt) as
    | { session_id: string } | undefined;
  if (row === undefined) return;
  db.prepare(`INSERT OR IGNORE INTO events
    (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
     payload_json, started_at) VALUES (?, ?, NULL, 1, 1, 'attribution', 'owner attribution recorded', ?, ?)`)
    .run(`${row.session_id}:attribution:${attributionRecordDigest(record)}`, row.session_id,
      stringifyRedacted({ attempt: record.attempt, cause: record.cause, reason: record.reason, at: record.at,
        ...(record.schema === "awsf.attribution/v2" ? { trap: record.trap } : {}) }), record.at);
}

/**
 * The replay an attempt measures, as one session-level `events` row of type
 * `replay` (W18 task 13). Every record of a replay attempt carries the same
 * record and the row's id is the session's, so the first record writes it and
 * every later one, live or in a rebuild, is a no-op. The role-rows read it back
 * for the replay's item, arm, repetition and order.
 */
function projectReplay(db: DatabaseSync, sessionId: string, sourceSeq: number, replay: ReplayRecord, at: string): void {
  db.prepare(`INSERT OR IGNORE INTO events
    (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
     payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'replay', 'proving-ground replay recorded', ?, ?)`)
    .run(`${sessionId}:replay`, sessionId, sourceSeq, sourceSeq, stringifyRedacted({
      itemId: replay.itemId, itemDigest: replay.itemDigest, arm: replay.arm, repetition: replay.repetition,
      order: replay.order, baseSha: replay.baseSha,
    }), at);
}

/**
 * Projects one Jev decision record (W19 DD3) as one session-level `events` row
 * of type `decision`. Task-scoped storage like an attribution: the record lives
 * in the task's `decisions.jsonl`, `awsf db rebuild` replays that file through
 * this same function, and the row id is the record's id, so projecting it twice
 * is a no-op. No migration: decisions ride the existing events table.
 *
 * The row goes on the session of the attempt the record names; a task-level
 * record (attempt null) goes on the task's newest attempt. A task with no
 * projected session gets no row; the record is still durable, and the next
 * rebuild places it.
 */
export function projectDecision(db: DatabaseSync, record: DecisionRecord): void {
  const project = scrubCredentialString(record.project);
  const taskId = scrubCredentialString(record.taskId);
  const row = (record.attempt === null
    ? db.prepare("SELECT session_id FROM sessions WHERE project_slug = ? AND task_id = ? ORDER BY attempt DESC LIMIT 1")
      .get(project, taskId)
    : db.prepare("SELECT session_id FROM sessions WHERE project_slug = ? AND task_id = ? AND attempt = ?")
      .get(project, taskId, record.attempt)) as { session_id: string } | undefined;
  if (row === undefined) return;
  db.prepare(`INSERT OR IGNORE INTO events
    (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
     payload_json, started_at) VALUES (?, ?, NULL, 1, 1, 'decision', ?, ?, ?)`)
    .run(`${row.session_id}:decision:${scrubCredentialString(record.id)}`, row.session_id,
      `${record.questionSet.id}@${String(record.questionSet.version)} ${record.outcome}`,
      stringifyRedacted(record), record.at);
}

export function createSession(db: DatabaseSync, init: SessionInit): void {
  const projectSlug = scrubCredentialString(init.projectSlug);
  const taskId = scrubCredentialString(init.taskId);
  let continuesTask = init.continuesTask === null ? null : scrubCredentialString(init.continuesTask);
  if (continuesTask === null) {
    const inherited = db.prepare(
      "SELECT continues_task FROM sessions WHERE project_slug = ? AND task_id = ? AND continues_task IS NOT NULL LIMIT 1",
    ).get(projectSlug, taskId) as { continues_task: string } | undefined;
    if (inherited?.continues_task) {
      continuesTask = inherited.continues_task;
    }
  }

  db.prepare(
    `INSERT OR IGNORE INTO sessions
       (session_id, project_slug, task_id, continues_task, group_id, plan_ref, attempt, workflow_id, risk_tier, is_protected,
        lifecycle_state, request_text, call_ceiling, started_at, updated_at, config_snapshot_json, journal_path)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?)`,
  ).run(
    init.sessionId,
    projectSlug,
    taskId,
    continuesTask,
    // Written once, at session creation, because that is when it is decided.
    // Nothing later moves a run between groups.
    init.groupId === null ? null : scrubCredentialString(init.groupId),
    init.planRef === null ? null : scrubCredentialString(init.planRef),
    init.attempt,
    scrubCredentialString(init.workflowId),
    init.riskTier,
    init.isProtected ? 1 : 0,
    scrubCredentialString(init.requestText),
    init.callCeiling,
    init.startedAt,
    init.startedAt,
    scrubJsonText(init.configSnapshotJson),
    scrubCredentialString(init.journalPath),
  );
}

function getLastProjectedSeq(db: DatabaseSync, sessionId: string): number | null {
  const row = db.prepare("SELECT last_projected_seq FROM sessions WHERE session_id = ?").get(sessionId) as
    | { last_projected_seq: number }
    | undefined;
  return row?.last_projected_seq ?? null;
}

function setDegraded(db: DatabaseSync, sessionId: string): void {
  db.prepare("UPDATE sessions SET observability_degraded = 1, updated_at = ? WHERE session_id = ?").run(
    new Date().toISOString(),
    sessionId,
  );
}

function totalTokens(usage: { inputTokens: number | null; outputTokens: number | null; reasoningTokens: number | null; reasoningRelation: string }): number | null {
  if (usage.inputTokens === null && usage.outputTokens === null && usage.reasoningTokens === null) return null;
  const base = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
  return usage.reasoningRelation === "additive" ? base + (usage.reasoningTokens ?? 0) : base;
}

function insertEnvelope(
  db: DatabaseSync,
  sessionId: string,
  phaseId: string,
  envelope: Extract<AttemptEvidence, { type: "envelope" }>["envelope"],
): void {
  db.prepare(`INSERT OR IGNORE INTO envelopes
    (envelope_id, session_id, phase_id, agent, schema_id, correction_round, valid,
     producer_status, payload_json, violations_json, file_path, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    envelope.envelopeId,
    sessionId,
    phaseId,
    scrubCredentialString(envelope.agent),
    envelope.schemaId,
    envelope.correctionRound,
    envelope.valid ? 1 : 0,
    envelope.payload?.producerStatus ?? null,
    stringifyRedacted(envelope.payload),
    stringifyRedacted(envelope.violations),
    scrubCredentialString(envelope.rawOutputPath),
    envelope.createdAt,
  );
}

function phaseProjectionPosition(
  db: DatabaseSync,
  sessionId: string,
  phaseId: string,
  requestedOrdinal: number,
): { ordinal: number; relocated: boolean } {
  const existing = db.prepare("SELECT ordinal FROM phases WHERE phase_id = ?").get(phaseId) as
    | { ordinal: number }
    | undefined;
  if (existing !== undefined) return { ordinal: existing.ordinal, relocated: false };

  const occupied = db.prepare(
    "SELECT ordinal FROM phases WHERE session_id = ? AND ordinal >= ? ORDER BY ordinal",
  ).all(sessionId, requestedOrdinal) as unknown as { ordinal: number }[];
  let ordinal = requestedOrdinal;
  for (const row of occupied) {
    if (row.ordinal === ordinal) ordinal += 1;
    else if (row.ordinal > ordinal) break;
  }
  return { ordinal, relocated: ordinal !== requestedOrdinal };
}

/**
 * Fills migration 0007's route columns on one agent phase: from the phase's
 * latest `route_resolution` event when it has one, else from the session's
 * config snapshot. A snapshot-derived value never replaces a journal-derived
 * one, so a phase record journaled after its route event cannot demote it.
 * Both inputs are already scrubbed where they are stored.
 */
function projectPhaseRoute(db: DatabaseSync, sessionId: string, phaseId: string): void {
  const phase = db.prepare("SELECT phase_key, owner FROM phases WHERE phase_id = ? AND kind = 'agent'").get(phaseId) as
    | { phase_key: string; owner: string }
    | undefined;
  if (phase === undefined) return;
  const event = db.prepare(`SELECT payload_json FROM events
      WHERE session_id = ? AND phase_id = ? AND type = 'route_resolution'
      ORDER BY event_row DESC LIMIT 1`).get(sessionId, phaseId) as { payload_json: string } | undefined;
  const session = db.prepare("SELECT config_snapshot_json FROM sessions WHERE session_id = ?").get(sessionId) as
    | { config_snapshot_json: string }
    | undefined;
  const route = resolvePhaseRoute({
    phase: { key: phase.phase_key, owner: phase.owner },
    routeEvent: event === undefined ? null : decodePhaseRouteEvent(event.payload_json),
    configSnapshot: session === undefined ? null : decodeRouteSnapshot(session.config_snapshot_json),
  });
  db.prepare(`UPDATE phases SET route_adapter = ?, route_provider = ?, route_model = ?, route_effort = ?, effort_source = ?
      WHERE phase_id = ? AND (? = 'journal' OR effort_source IS NULL OR effort_source <> 'journal')`).run(
    route.adapterId, route.provider, route.model, route.effort, route.effortSource, phaseId, route.effortSource,
  );
}

export function decodePhaseRouteEvent(payloadJson: string): RouteSelectionProvenance | null {
  try { return projectedRoute(JSON.parse(payloadJson)); }
  catch { return null; }
}

export function decodeRouteSnapshot(snapshotJson: string): Record<string, unknown> | null {
  try {
    const snapshot: unknown = JSON.parse(snapshotJson);
    return readoutObject(snapshot) ? snapshot : null;
  } catch { return null; }
}

/** Only a complete unobserved route is eligible for the provider completion. */
export function decodePendingRoute(payloadJson: string): RouteSelectionProvenance | null {
  try {
    const route = projectedRoute(JSON.parse(payloadJson));
    return route?.observed === null ? route : null;
  } catch { return null; }
}

function applyAttemptEvidence(db: DatabaseSync, sessionId: string, sourceSeq: number, evidence: AttemptEvidence): void {
  switch (evidence.type) {
    case "closure-intent":
    case "closure-prepared":
    case "closure-record":
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name, payload_json, started_at)
        VALUES (?, ?, NULL, ?, ?, 'notice', ?, ?, ?)`)
        .run(`${sessionId}:${evidence.type}:${sourceSeq}`, sessionId, sourceSeq, sourceSeq, evidence.type,
          stringifyRedacted(evidence.type === "closure-intent" ? evidence.intent : evidence.record),
          evidence.type === "closure-intent" ? evidence.intent.at : evidence.record.at);
      return;
    case "phase-accepted":
    case "phase-result-ready":
    case "resume-activation":
    case "quota-pause":
    case "ceiling-pause":
    case "ticket-block": {
      if (evidence.type !== "quota-pause" && evidence.type !== "ceiling-pause" && evidence.type !== "ticket-block" && evidence.phase !== null) applyAttemptEvidence(db, sessionId, sourceSeq, { type: "phase", phase: evidence.phase });
      const startedAt =
        evidence.type === "quota-pause" || evidence.type === "ceiling-pause" || evidence.type === "ticket-block"
          ? evidence.checkpoint.createdAt
          : evidence.type === "phase-result-ready"
            ? (evidence.checkpoint.createdAt ?? evidence.phase.startedAt ?? evidence.phase.createdAt)
            : evidence.type === "phase-accepted"
              ? (evidence.phase.endedAt ?? evidence.phase.startedAt ?? evidence.phase.createdAt)
              : (evidence.phase?.startedAt ?? evidence.phase?.createdAt ?? evidence.ownerInstruction?.amendment.confirmedAt ?? new Date().toISOString());
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name, payload_json, started_at)
        VALUES (?, ?, NULL, ?, ?, 'notice', ?, ?, ?)`)
        .run(`${sessionId}:recovery:${sourceSeq}:${evidence.type}`, sessionId, sourceSeq, sourceSeq, evidence.type, stringifyRedacted(evidence), startedAt);
      if (evidence.type === "resume-activation" && evidence.ownerInstruction != null) {
        const amendment = evidence.ownerInstruction.amendment;
        db.prepare(`INSERT OR IGNORE INTO events
          (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name, payload_json, started_at)
          VALUES (?, ?, NULL, ?, ?, 'notice', 'owner amendment', ?, ?)`)
          .run(`${sessionId}:owner-amendment:${amendment.id}`, sessionId, sourceSeq, sourceSeq, stringifyRedacted(amendment), amendment.confirmedAt);
      }
      return;
    }
    case "phase-validation-started":
    case "phase-result-unsaved":
    case "owner-correction-authorization":
      return;
    case "resume-instruction-delivery":
    case "rework-instruction-delivery":
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name, payload_json, started_at)
        VALUES (?, ?, ?, ?, ?, 'notice', ?, ?, ?)`)
        .run(`${sessionId}:${evidence.type === "resume-instruction-delivery" ? "resume-instruction" : "rework-instruction"}:${evidence.delivery.amendmentId}:${evidence.delivery.state}`, sessionId, evidence.phaseId,
          sourceSeq, sourceSeq, evidence.type === "resume-instruction-delivery" ? "resume instruction delivery" : "rework instruction delivery", stringifyRedacted(evidence.delivery), evidence.at);
      return;
    case "candidate-seed":
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'notice', 'candidate seeded', ?, ?)`)
        .run(`${sessionId}:candidate-seed`, sessionId, sourceSeq, sourceSeq,
          stringifyRedacted(evidence.seed), evidence.seed.confirmedAt);
      if (evidence.seed.ownerAmendment !== null) {
        const amendment = evidence.seed.ownerAmendment;
        db.prepare(`INSERT OR IGNORE INTO events
          (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
           payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'notice', 'owner amendment', ?, ?)`)
          .run(`${sessionId}:owner-amendment:${amendment.id}`, sessionId, sourceSeq, sourceSeq,
            stringifyRedacted(amendment), amendment.confirmedAt);
      }
      return;
    case "owner-amendment-delivery":
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, ?, ?, ?, 'notice', 'owner amendment delivered', ?, ?)`)
        .run(`${sessionId}:owner-amendment-delivery:${evidence.amendmentId}`, sessionId, evidence.phaseId, sourceSeq, sourceSeq,
          stringifyRedacted(evidence), evidence.at);
      return;
    case "visual-references-bound":
    case "visual-references-delivered":
    case "visual-reference-inspection": {
      // Digests, frame ids and outcomes only: the evidence carries no path and
      // no pixels by construction. The phase column stays NULL because delivery
      // is recorded before the phase row necessarily exists.
      const key = evidence.type === "visual-references-bound" ? "" : `:${evidence.runId}`;
      const name = evidence.type === "visual-references-bound" ? "visual references bound"
        : evidence.type === "visual-references-delivered" ? "visual references delivered" : "visual reference inspection";
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'notice', ?, ?, ?)`)
        .run(`${sessionId}:${evidence.type}${key}`, sessionId, sourceSeq, sourceSeq, name, stringifyRedacted(evidence), evidence.at);
      return;
    }
    case "candidate-adoption":
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'notice', 'candidate adopted', ?, ?)`)
        .run(`${sessionId}:candidate-adoption`, sessionId, sourceSeq, sourceSeq,
          stringifyRedacted(evidence.adoption), evidence.adoption.verifiedAt);
      return;
    case "driver-preflight":
      // One session-level row per record, keyed by its journal position, so a
      // second preflight of the same attempt is a second row and a rebuild
      // replays each to the same id.
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'notice', 'driver preflight', ?, ?)`)
        .run(`${sessionId}:driver-preflight:${sourceSeq}`, sessionId, sourceSeq, sourceSeq,
          stringifyRedacted(evidence.record), evidence.record.at);
      return;
    case "request-confirmation":
      // Keyed by journal position like the preflight row: a later confirmation
      // of edited text is a second row, and the earlier one stays on file.
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'notice', 'request confirmation', ?, ?)`)
        .run(`${sessionId}:request-confirmation:${sourceSeq}`, sessionId, sourceSeq, sourceSeq,
          stringifyRedacted(evidence.record), evidence.record.at);
      return;
    case "preflight-refused":
      // Keyed by journal position: each refused start is its own row, and the
      // attempt's lifecycle row is untouched because the attempt stays DRAFT.
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'notice', 'preflight refused', ?, ?)`)
        .run(`${sessionId}:preflight-refused:${sourceSeq}`, sessionId, sourceSeq, sourceSeq,
          stringifyRedacted(evidence.record), evidence.record.at);
      return;
    case "grant-refused":
      // Keyed by journal position like a refused start: the runner moved no
      // edge, so the lifecycle row is untouched and this row is the trace.
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'notice', 'grant refused', ?, ?)`)
        .run(`${sessionId}:grant-refused:${sourceSeq}`, sessionId, sourceSeq, sourceSeq,
          stringifyRedacted(evidence.record), evidence.record.at);
      return;
    case "transition":
      db.prepare(`INSERT OR IGNORE INTO transitions
        (transition_id, session_id, seq, from_state, to_state, actor, edge_id, reason_source,
         reason_code, reason_detail, spawn_site, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(evidence.id, sessionId, evidence.seq, evidence.from, evidence.to, evidence.actor,
          evidence.edgeId, evidence.reasonSource, evidence.reasonCode, evidence.reasonDetail,
          evidence.spawnSite ? 1 : 0, evidence.at);
      if (evidence.ownerAmendment !== undefined) {
        const amendment = evidence.ownerAmendment;
        db.prepare(`INSERT OR IGNORE INTO events
          (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name, payload_json, started_at)
          VALUES (?, ?, NULL, ?, ?, 'notice', 'owner amendment', ?, ?)`)
          .run(`${sessionId}:owner-amendment:${amendment.id}`, sessionId, sourceSeq, sourceSeq, stringifyRedacted(amendment), amendment.confirmedAt);
      }
      return;
    case "protected-activation":
    case "phase": {
      const phase = evidence.phase;
      // A phase-id match is the ordinary status-update path: retain its stored
      // position. Only a NEW identity asking for an occupied position moves,
      // and it takes the first free ordinal after the one it requested.
      const position = phaseProjectionPosition(db, sessionId, phase.phaseId, phase.ordinal);
      db.prepare(`INSERT INTO phases
        (phase_id, session_id, ordinal, phase_key, name, kind, owner, description, status,
         correction_count, max_corrections, error_code, error_message, started_at, ended_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(phase_id) DO UPDATE SET status=excluded.status,
          correction_count=excluded.correction_count, error_code=excluded.error_code,
          error_message=excluded.error_message, started_at=excluded.started_at, ended_at=excluded.ended_at`)
        .run(phase.phaseId, sessionId, position.ordinal, phase.key, phase.name, phase.kind, phase.owner,
          phase.description, phase.status, phase.correctionCount, phase.maxCorrections, phase.errorCode,
          phase.errorMessage, phase.startedAt, phase.endedAt, phase.createdAt);
      projectPhaseRoute(db, sessionId, phase.phaseId);
      if (position.relocated) {
        // Keep the phase row's identity and content intact. A deterministic
        // notice in the existing events projection exposes both positions
        // without changing the protected schema.
        db.prepare(`INSERT INTO events
          (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
           payload_json, started_at)
          VALUES (?, ?, ?, ?, ?, 'notice', 'phase ordinal relocated', ?, ?)`).run(
          `projection:${sessionId}:phase-ordinal-relocated:${sourceSeq}`,
          sessionId,
          phase.phaseId,
          sourceSeq,
          sourceSeq,
          stringifyRedacted({
            code: "phase-ordinal-relocated",
            message: `Requested phase ordinal ${phase.ordinal} was occupied; assigned ordinal ${position.ordinal} instead.`,
            phaseId: phase.phaseId,
            requestedOrdinal: phase.ordinal,
            assignedOrdinal: position.ordinal,
          }),
          phase.createdAt,
        );
      }
      return;
    }
    case "normalized-event":
      applyEvent(db, { sessionId, runId: evidence.event.runId, phaseId: evidence.phaseId }, {
        source_seq: sourceSeq,
        recorded_at: evidence.event.hostAt,
        event: evidence.event,
      });
      return;
    case "compiled-prompt":
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, ?, ?, ?, 'compiled_prompt', ?, ?, ?)`)
        .run(`${sessionId}:prompt:${sourceSeq}`, sessionId, evidence.phaseId, sourceSeq, sourceSeq,
          evidence.name, stringifyRedacted({
            text: evidence.text,
            lineCount: evidence.lineCount,
            ...(evidence.roleSystemDigest === undefined ? {} : { roleSystemDigest: evidence.roleSystemDigest }),
            ...(evidence.sharedBlockDigest === undefined ? {} : { sharedBlockDigest: evidence.sharedBlockDigest }),
            ...(evidence.composedSystemDigest === undefined ? {} : { composedSystemDigest: evidence.composedSystemDigest }),
            ...(evidence.compositionVersion === undefined ? {} : { compositionVersion: evidence.compositionVersion }),
          }), evidence.at);
      return;
    case "process": {
      const record = evidence.record;
      db.prepare(`INSERT INTO processes
        (process_id, session_id, phase_id, run_id, adapter_id, role, transport, pid, pgid,
         process_start_identity, status, command_json, cwd_display, registered_at, released_at,
         ended_at, exit_code, exit_signal)
        VALUES (?, ?, ?, ?, ?, ?, 'process', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(process_id) DO UPDATE SET status=excluded.status, released_at=excluded.released_at,
          ended_at=excluded.ended_at, exit_code=excluded.exit_code, exit_signal=excluded.exit_signal`)
        .run(`${sessionId}:${record.runId}`, sessionId, evidence.phaseId, record.runId,
          evidence.adapterId, evidence.role, record.identity.pid,
          record.identity.pgid, record.identity.startIdentity, evidence.status,
          stringifyRedacted(record.command), scrubCredentialString(record.cwd), evidence.registeredAt,
          evidence.releasedAt, evidence.endedAt, evidence.exitCode, evidence.exitSignal);
      return;
    }
    case "envelope":
      insertEnvelope(db, sessionId, evidence.phaseId, evidence.envelope);
      return;
    case "gate":
      db.prepare(`INSERT OR REPLACE INTO gate_results
        (gate_result_id, session_id, phase_id, correction_round, gate_id, gate_kind, candidate_sha,
         passed, exit_code, checks_json, violations_json, output_path, started_at, ended_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(evidence.id, sessionId, evidence.phaseId, evidence.round, evidence.gateId, evidence.kind,
          evidence.candidateSha, evidence.passed ? 1 : 0, evidence.exitCode,
          stringifyRedacted(evidence.checks), stringifyRedacted(evidence.violations),
          evidence.outputPath === null ? null : scrubCredentialString(evidence.outputPath),
          evidence.startedAt, evidence.endedAt);
      return;
    case "agent-start": {
      if (evidence.persistence !== undefined) {
        db.prepare(`INSERT OR IGNORE INTO events
          (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
           payload_json, started_at) VALUES (?, ?, ?, ?, ?, 'notice', 'turn persistence', ?, ?)`)
          .run(`${sessionId}:turn-persistence:${sourceSeq}`, sessionId, evidence.phaseId, sourceSeq, sourceSeq,
            stringifyRedacted(evidence.persistence), evidence.at);
      }
      db.prepare(`INSERT INTO agent_sessions
        (session_id, agent, adapter_id, provider, color, requested_model, resolved_model,
         model_provenance, call_count, sandbox_badge, sandbox_mechanism, created_at, last_used_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL, 'route-attributed', 0, ?, ?, ?, ?)
        ON CONFLICT(session_id, agent) DO UPDATE SET adapter_id=excluded.adapter_id,
          provider=excluded.provider, color=excluded.color, requested_model=excluded.requested_model,
          resolved_model=NULL, model_provenance='route-attributed', context_tokens=NULL,
          context_window=NULL, input_tokens=NULL, output_tokens=NULL, cache_read_tokens=NULL,
          cache_write_tokens=NULL, reasoning_tokens=NULL, total_tokens=NULL, estimated_cost_usd=NULL,
          cost_authority='unavailable', sandbox_badge=excluded.sandbox_badge,
          sandbox_mechanism=excluded.sandbox_mechanism, last_used_at=excluded.last_used_at`)
        .run(sessionId, scrubCredentialString(evidence.agent), scrubCredentialString(evidence.adapterId),
          scrubCredentialString(evidence.provider), evidence.color, scrubCredentialString(evidence.requestedModel),
          evidence.sandboxBadge, evidence.sandboxMechanism, evidence.at, evidence.at);
      // Route provenance is stored in the existing generic event surface. No
      // schema migration is needed, and every process attempt keeps its own
      // requested/effective record rather than being collapsed by agent name.
      const route = evidence.route;
      if (route !== undefined) {
        db.prepare(`INSERT OR IGNORE INTO events
          (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
           payload_json, started_at)
          VALUES (?, ?, ?, ?, ?, 'route_resolution', ?, ?, ?)`).run(
          `${sessionId}:route:${sourceSeq}`,
          sessionId,
          evidence.phaseId,
          sourceSeq,
          sourceSeq,
          route.phaseId,
          stringifyRedacted(route),
          evidence.at,
        );
        // The launch's own effective route now outranks whatever the snapshot said.
        projectPhaseRoute(db, sessionId, evidence.phaseId);
      }
      // The worker columns belong to the phase the review is inverted against.
      // A review call reaching them would overwrite the very fact the inversion
      // is proved from; so would a second and a third *worker*, which is what
      // `simple-sdlc` actually does — see `workerColumnClause`.
      projectRoleRoute(db, sessionId, evidence.purpose, evidence.provider, evidence.requestedModel, null);
      return;
    }
    case "agent": {
      const usage = evidence.usage;
      const total = totalTokens(usage);
      db.prepare(`INSERT INTO agent_sessions
        (session_id, agent, adapter_id, provider, color, requested_model, resolved_model,
         model_provenance, context_tokens, context_window, call_count, input_tokens, output_tokens,
         cache_read_tokens, cache_write_tokens, reasoning_tokens, total_tokens, estimated_cost_usd,
         cost_authority, created_at, last_used_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, agent) DO UPDATE SET resolved_model=excluded.resolved_model,
          model_provenance=excluded.model_provenance, context_tokens=excluded.context_tokens,
          context_window=excluded.context_window, call_count=agent_sessions.call_count + 1,
          input_tokens=excluded.input_tokens, output_tokens=excluded.output_tokens,
          cache_read_tokens=excluded.cache_read_tokens, cache_write_tokens=excluded.cache_write_tokens,
          reasoning_tokens=excluded.reasoning_tokens, total_tokens=excluded.total_tokens,
          estimated_cost_usd=excluded.estimated_cost_usd, cost_authority=excluded.cost_authority,
          last_used_at=excluded.last_used_at`)
        .run(sessionId, scrubCredentialString(evidence.agent), scrubCredentialString(evidence.adapterId),
          scrubCredentialString(evidence.provider), evidence.color, scrubCredentialString(evidence.requestedModel),
          evidence.resolvedModel === null ? null : scrubCredentialString(evidence.resolvedModel), evidence.modelProvenance,
          evidence.contextTokens, evidence.contextWindow, usage.inputTokens, usage.outputTokens,
          usage.cacheReadTokens, usage.cacheWriteTokens, usage.reasoningTokens, total,
          evidence.costUsd, evidence.costAuthority, evidence.at, evidence.at);
      const current = db.prepare(`SELECT input_tokens, output_tokens, cache_read_tokens,
          cache_write_tokens, reasoning_tokens, total_tokens, estimated_cost_usd, cost_authority,
          cost_partial, usage_authority FROM sessions WHERE session_id=?`).get(sessionId) as {
            input_tokens: number | null; output_tokens: number | null; cache_read_tokens: number | null;
            cache_write_tokens: number | null; reasoning_tokens: number | null; total_tokens: number | null;
            estimated_cost_usd: number | null; cost_authority: "provider" | "catalog-estimate" | "unavailable";
            cost_partial: number; usage_authority: "provider" | "partial" | "none";
          };
      const add = (left: number | null, right: number | null): number | null =>
        right === null ? left : (left ?? 0) + right;
      const hadPrior = current.input_tokens !== null || current.output_tokens !== null || current.usage_authority !== "none";
      const mixedCost = current.cost_partial === 1 || (hadPrior && current.cost_authority !== evidence.costAuthority);
      const usageAuthority = current.usage_authority === "none"
        ? evidence.usageAuthority
        : current.usage_authority === evidence.usageAuthority ? current.usage_authority : "partial";
      // Usage accumulates across every call the session made, because the
      // session's cost is the sum of both sides. Route identity does not: only
      // the worker names the worker columns, and only a review names its own.
      db.prepare(`UPDATE sessions SET
          input_tokens=?, output_tokens=?, cache_read_tokens=?, cache_write_tokens=?, reasoning_tokens=?,
          total_tokens=?, reasoning_relation=?, usage_authority=?, estimated_cost_usd=?, cost_authority=?, cost_partial=?
        WHERE session_id=?`).run(
          add(current.input_tokens, usage.inputTokens), add(current.output_tokens, usage.outputTokens),
          add(current.cache_read_tokens, usage.cacheReadTokens), add(current.cache_write_tokens, usage.cacheWriteTokens),
          add(current.reasoning_tokens, usage.reasoningTokens), add(current.total_tokens, total),
          usage.reasoningRelation, usageAuthority, add(current.estimated_cost_usd, evidence.costUsd),
          evidence.costAuthority, mixedCost ? 1 : 0, sessionId);
      const pendingRoute = db.prepare(`SELECT event_id, payload_json FROM events
          WHERE session_id=? AND phase_id=? AND type='route_resolution'
            AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.observed') IS NULL ELSE 0 END
          ORDER BY event_row DESC LIMIT 1`).get(sessionId, evidence.phaseId) as
        | { event_id: string; payload_json: string }
        | undefined;
      const route = pendingRoute === undefined ? null : decodePendingRoute(pendingRoute.payload_json);
      if (pendingRoute !== undefined && route !== null) {
        db.prepare("UPDATE events SET payload_json=?, last_source_seq=?, ended_at=? WHERE event_id=?").run(
          stringifyRedacted({
            ...route,
            observed: {
              adapterKind: route.effective.adapterKind,
              provider: evidence.provider,
              requestedModel: route.effective.model,
              resolvedModel: evidence.resolvedModel,
              modelProvenance: evidence.modelProvenance,
            },
          }),
          sourceSeq,
          evidence.at,
          pendingRoute.event_id,
        );
      }
      projectRoleRoute(db, sessionId, evidence.purpose, evidence.provider, evidence.requestedModel, evidence.resolvedModel);
      return;
    }
    case "ceiling-grant":
      // Session-level, so `phase_id` is deliberately NULL: the owner raised
      // what the TASK may cost, not what any one phase did. `sessions.call_ceiling`
      // is carried by the status projection below, so this row exists to answer
      // the question that column cannot — who raised it, by how much, and why.
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'ceiling_grant', 'owner call-ceiling raise', ?, ?)`)
        .run(`${sessionId}:ceiling-grant:${sourceSeq}`, sessionId, sourceSeq, sourceSeq,
          stringifyRedacted({
            calls: evidence.calls, from: evidence.from, to: evidence.to,
            reason: evidence.reason, attempt: evidence.attempt,
          }), evidence.at);
      return;
    case "publish":
      // Historical publication records carry only the remote facts. New ones
      // also carry the validated host-command envelope on this same final
      // journal row, because PUBLISHED seals the attempt against a later write.
      if (evidence.phaseId === undefined && evidence.envelope === undefined) return;
      if (evidence.phaseId === undefined || evidence.envelope === undefined) {
        throw new Error("publish evidence must carry phaseId and envelope together");
      }
      db.prepare(`INSERT OR IGNORE INTO phases
        (phase_id, session_id, ordinal, phase_key, name, kind, owner, description, status,
         correction_count, max_corrections, error_code, error_message, started_at, ended_at, created_at)
        SELECT ?, ?, COALESCE(MAX(ordinal), 0) + 1, 'publish', 'publish', 'code', 'host',
          'Validate and retain the awsf publish host-command result.', 'SUCCEEDED',
          0, 0, NULL, NULL, ?, ?, ? FROM phases WHERE session_id = ?`).run(
        evidence.phaseId, sessionId, evidence.at, evidence.at, evidence.at, sessionId,
      );
      insertEnvelope(db, sessionId, evidence.phaseId, evidence.envelope);
      return;
    case "review":
      // The verdict is the reviewer's own finding, recorded beside the provider
      // that produced it so the inversion is checkable from one row.
      db.prepare(`UPDATE sessions SET review_provider=?, review_verdict=? WHERE session_id=?`)
        .run(scrubCredentialString(evidence.provider), evidence.verdict, sessionId);
      return;
    case "review-degradation":
      db.prepare(`INSERT OR IGNORE INTO events
        (event_id, session_id, phase_id, first_source_seq, last_source_seq, type, name,
         payload_json, started_at) VALUES (?, ?, NULL, ?, ?, 'review_degradation', 'owner review-degradation grant', ?, ?)`)
        .run(`${sessionId}:review-degradation:${sourceSeq}`, sessionId, sourceSeq, sourceSeq,
          stringifyRedacted({
            reason: evidence.reason, attempt: evidence.attempt,
          }), evidence.at);
      return;
    case "command-occurrence-opened":
    case "command-dispatch-intent":
    case "command-dispatch-result":
    case "command-occurrence-closed":
    case "protected-commit-intent":
    case "protected-lock-witness":
    case "protected-grant":
    case "protected-candidate":
    case "protected-landing":
    case "quota-snapshot":
    case "trusted-contract-baseline":
      return;
    default: {
      const _exhaustive: never = evidence;
      return _exhaustive;
    }
  }
}

function toolCallEventId(runId: string, toolCallId: string): string {
  return `${runId}:tool:${toolCallId}`;
}

function recordEventId(runId: string, sourceSeq: number): string {
  return `${runId}:${sourceSeq}`;
}

/** Applies one journal record's projection inside the already-open transaction. */
function applyEvent(
  db: DatabaseSync,
  ctx: ProjectionContext,
  record: JournalRecord<NormalizedEvent>,
): void {
  const event = scrubCredentials(record.event);

  if (!isPersistableKind(event.kind)) {
    // Invariant 9: thinking is never persisted, streamed only. Still counts
    // as processed so the session's cursor advances past it.
    return;
  }

  if (event.kind === "tool.requested") {
    db.prepare(
      `INSERT INTO events
         (event_id, session_id, phase_id, run_id, first_source_seq, last_source_seq,
          type, name, status, payload_json, started_at)
       VALUES (?, ?, ?, ?, ?, ?, 'tool_call', ?, 'running', ?, ?)`,
    ).run(
      toolCallEventId(ctx.runId, event.toolCallId),
      ctx.sessionId,
      ctx.phaseId,
      ctx.runId,
      record.source_seq,
      record.source_seq,
      event.name,
      stringifyRedacted({ toolCallId: event.toolCallId, inputSummary: event.inputSummary }),
      event.hostAt,
    );
    return;
  }

  if (event.kind === "tool.completed") {
    db.prepare(
      `UPDATE events
         SET status = ?, last_source_seq = ?, ended_at = ?,
             payload_json = json_patch(payload_json, ?)
       WHERE event_id = ?`,
    ).run(
      event.outcome,
      record.source_seq,
      event.hostAt,
      stringifyRedacted({ outcome: event.outcome, durationMs: event.durationMs, resultSnippet: event.resultSnippet }),
      toolCallEventId(ctx.runId, event.toolCallId),
    );
    return;
  }

  db.prepare(
    `INSERT INTO events
       (event_id, session_id, phase_id, run_id, first_source_seq, last_source_seq,
        type, payload_json, started_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    recordEventId(ctx.runId, record.source_seq),
    ctx.sessionId,
    ctx.phaseId,
    ctx.runId,
    record.source_seq,
    record.source_seq,
    event.kind,
    JSON.stringify(event),
    event.hostAt,
  );
}

/**
 * Projects one journal record. Idempotent — a record whose `source_seq` is
 * already at or behind the session's `last_projected_seq` is a no-op, so
 * re-applying the same record (or replaying from an earlier cursor) never
 * double-writes. Transactional — the event write and the cursor advance
 * happen in one `BEGIN IMMEDIATE`. Never throws: a failure anywhere in the
 * transaction is caught, the session is flagged `observability_degraded`
 * (best-effort, in its own transaction), and a `sqlite-projection-failed`
 * notice is returned for the caller to journal — the run itself is never
 * killed for a projection failure.
 */
export function projectEvent(
  db: DatabaseSync,
  ctx: ProjectionContext,
  record: JournalRecord<NormalizedEvent>,
): ProjectionOutcome {
  try {
    const lastSeq = getLastProjectedSeq(db, ctx.sessionId);
    if (lastSeq === null) {
      return {
        ok: false,
        applied: false,
        degraded: true,
        flagPersisted: false,
        notice: {
          code: "sqlite-projection-failed",
          message: `no session row for ${ctx.sessionId}; cannot project`,
          detail: null,
        },
      };
    }
    if (record.source_seq <= lastSeq) {
      return { ok: true, applied: false, degraded: false, flagPersisted: false };
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      applyEvent(db, ctx, record);
      db.prepare("UPDATE sessions SET last_projected_seq = ? WHERE session_id = ?").run(
        record.source_seq,
        ctx.sessionId,
      );
      db.exec("COMMIT");
    } catch (err) {
      rollbackAfterFailure(db);
      throw err;
    }
    return { ok: true, applied: true, degraded: false, flagPersisted: false };
  } catch (err) {
    let flagPersisted = false;
    try {
      setDegraded(db, ctx.sessionId);
      flagPersisted = true;
    } catch {
      // Best-effort: if even the degraded flag can't be written, the caller
      // still gets a notice back and the provider still isn't killed.
    }
    if (!flagPersisted) {
      try {
        const row = db.prepare("SELECT journal_path FROM sessions WHERE session_id = ?").get(ctx.sessionId) as { journal_path: string } | undefined;
        if (row?.journal_path) {
          persistDegradedMarker(row.journal_path, ctx.sessionId, err);
        }
      } catch {
        // ignore
      }
    }
    return {
      ok: false,
      applied: false,
      degraded: true,
      flagPersisted,
      notice: {
        code: "sqlite-projection-failed",
        message: `projection failed for session ${ctx.sessionId} at source_seq ${record.source_seq}`,
        detail: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

/**
 * Turns a failed projection into the `notice` event the caller journals.
 *
 * The journal is the durable flag. A database corrupt enough to swallow its
 * own `observability_degraded` column cannot hide the failure, because the
 * record of it is written to the file the database is only a projection of.
 * Returns `null` for an outcome that carries no notice — a healthy
 * projection has nothing to say.
 */
export function projectionNotice(
  outcome: ProjectionOutcome,
  at: { seq: number; runId: string; hostAt: string },
): NormalizedEvent | null {
  if (outcome.notice === undefined) return null;
  return {
    kind: "notice",
    seq: at.seq,
    runId: at.runId,
    hostAt: at.hostAt,
    providerAt: null,
    code: outcome.notice.code,
    message: outcome.notice.message,
    detail: outcome.notice.detail,
  };
}
