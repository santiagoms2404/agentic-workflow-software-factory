import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPins } from "../../../../dashboard/src/canvas-pins.ts";
import { decodeLabPalette } from "../../../../dashboard/src/theme-preferences.ts";
import { decodeCompiledPrompt } from "../../../src/api/routes.ts";
import { readGroupJson } from "../../../src/cli/commands/group.ts";
import { decodePreviewLease, decodePreviewRecord, PreviewRefused } from "../../../src/cli/commands/preview.ts";
import { decodeAttemptEvidenceRow } from "../../../src/cli/commands/review-record.ts";
import { decodePriorBuildRow } from "../../../src/cli/commands/rework.ts";
import { tornClaimsLanding } from "../../../src/closure/readout.ts";
import { BUILD_OUTPUT_SCHEMA_ID } from "../../../src/contracts/build-output.ts";
import { REVIEW_CONTEXT_SCHEMA_ID } from "../../../src/contracts/review-context.ts";
import { sealShiftManifest } from "../../../src/contracts/shift-selection-record.ts";
import { decodeModelFact, decodeRouteFact } from "../../../src/metrics/phase-facts.ts";
import { decodeOwnerAttribution, decodeRunReplay } from "../../../src/metrics/role-rows.ts";
import { decodeCommandChecks, findingsOf } from "../../../src/metrics/route-arm-replays.ts";
import { decodeShiftClassStatus } from "../../../src/metrics/task-class.ts";
import { resolvePhaseRoute } from "../../../src/observability/phase-route.ts";
import { decodePendingRoute, decodePhaseRouteEvent, decodeRouteSnapshot } from "../../../src/observability/projector.ts";
import { decodeCandidateDiffStat, decodeRouteReadout } from "../../../src/observability/queries.ts";
import { narrativeValue } from "../../../src/planning/schema.ts";
import { OPUS_HIGH } from "../_metrics-journal.ts";
import { HOSTILE_CASES, MAX_CASE_BYTES, MAX_CONTROL_BYTES, type HostileCase } from "./cases.ts";
import { SHARD_SITES } from "./inventory.ts";
import type { Expectation, Observation, Witness } from "./runner.ts";

const SLOT = "t05-single-test-field";
const slotText = JSON.stringify(SLOT);
const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
const baseSha = "a".repeat(40);
const candidateSha = "b".repeat(40);
const at = "2026-12-02T00:00:00.000Z";
const accepted = (value: unknown, effects: readonly unknown[] = []): Observation => ({ outcome: "accepted", value, effects });
const unchanged = (value: unknown, effects: readonly unknown[] = []): Witness["control"]["expect"] => ({ outcome: "unchanged", value, effects });
const refused = (reason: string, effects: readonly unknown[] = []): Extract<Observation, { outcome: "refused" }> => ({ outcome: "refused", reason, effects });
const normalized = (name: string, value: unknown): Expectation => ({ outcome: "normalized", name, value, effects: [] });
const available = (value: unknown, reason: string): Observation => value === null ? refused(reason) : accepted(value);

type Specimen = HostileCase | "control";
type Options = {
  readonly templateFor?: (name: HostileCase) => unknown;
  readonly overrides?: Partial<Record<HostileCase, Expectation>>;
  readonly effects?: readonly unknown[];
};

/** Budget H: use just one bounded synthetic row. CRLF frames the good row; every other case replaces exactly one field. */
function packet(bytes: Buffer, name: Specimen, control: Buffer, template: unknown): Buffer {
  if (name === "control") return bytes;
  if (name === "crlf") {
    assert.ok(control.length + bytes.length <= MAX_CASE_BYTES);
    return Buffer.concat([control, bytes]);
  }
  const text = JSON.stringify(template);
  const at = text.indexOf(slotText);
  assert.ok(at >= 0 && at === text.lastIndexOf(slotText), "expected exactly one field slot");
  const prefix = text.slice(0, at), suffix = text.slice(at + slotText.length);
  assert.ok(Buffer.byteLength(prefix) + bytes.length + Buffer.byteLength(suffix) <= MAX_CASE_BYTES);
  return Buffer.concat([Buffer.from(prefix), bytes, Buffer.from(suffix)]);
}

function witness(routine: string, control: unknown, template: unknown, expected: unknown, fallback: Expectation,
  exercise: Witness["exercise"], options: Options = {}): Witness {
  const sites = SHARD_SITES.T05.filter(site => site.split(" :: ")[1] === routine);
  assert.equal(sites.length, 1, routine);
  const bytes = json(control);
  assert.ok(bytes.length <= MAX_CONTROL_BYTES);
  const good = unchanged(expected, options.effects);
  const cases = Object.fromEntries(HOSTILE_CASES.map(name => [name, options.overrides?.[name] ?? (name === "crlf" ? good : fallback)])) as Record<HostileCase, Expectation>;
  return { boundary: routine, sites, control: { bytes, expect: good }, cases,
    exercise: (specimen, name) => exercise(packet(specimen, name, bytes,
      name === "control" ? template : options.templateFor?.(name) ?? template), name) };
}

// SQLite TEXT and localStorage already deliver strings. At those seams the
// malformed byte spelling has become a non-domain field, not a byte stream the
// decoder can recover. File boundaries below receive bytes (or real file I/O).
const text = (bytes: Buffer): string => bytes.toString("utf8");

const prompt = (lineCount: unknown) => ({ text: "first\nsecond", lineCount });
const noPrompt = "compiled prompt unavailable";
const api = witness("parseJson", prompt(2), prompt(SLOT), prompt(2), refused(noPrompt),
  bytes => available(decodeCompiledPrompt(text(bytes)), noPrompt));

const narrative = { title: "Example", explanation: "A synthetic readout", changes: "None", reason: "Check shape", friction: "", tasks: ["t01"], references: [] };
const groupEffects = ["input left unchanged", "no other file"];
const group = witness("readGroupJson", narrative, { ...narrative, tasks: [SLOT] }, narrative, refused("group input refused", groupEffects), async bytes => {
  const dir = await mkdtemp(join(tmpdir(), "awsf-readout-"));
  const file = join(dir, "input.json");
  await writeFile(file, bytes, { flag: "wx" });
  try { return accepted(await readGroupJson(file, narrativeValue), groupEffects); }
  catch (error) {
    if (error instanceof SyntaxError || (error instanceof TypeError && /not valid for encoding/i.test(error.message)) ||
      (error instanceof Error && /invalid (narrative schema|Unicode or NUL)/.test(error.message))) return refused("group input refused", groupEffects);
    throw error;
  } finally {
    assert.deepEqual(await readFile(file), bytes);
    assert.deepEqual(await readdir(dir), ["input.json"]);
  }
}, { effects: groupEffects, templateFor: name => name === "invalid-utf8" || name === "split-surrogate" ? { ...narrative, title: SLOT } : undefined });

const lease = { schema: "awsf.preview-server/v1", pid: 12, startIdentity: "start", state: "released", url: null, task: "example", candidateSha };
const leaseRefusal = "preview lease refused; do not assume the slot is free";
const previewLease = witness("decodePreviewLease", lease, { ...lease, pid: SLOT }, lease, refused(leaseRefusal), (bytes) => {
  try { return accepted(decodePreviewLease(bytes)); }
  catch (error) {
    if (error instanceof PreviewRefused && error.message.includes("refusing to assume no server is running")) return refused(leaseRefusal);
    throw error;
  }
}, { templateFor: name => name === "invalid-utf8" ? { ...lease, task: SLOT } : undefined });

const preview = { schema: "awsf.preview/v1", posture: "none", form: "diff-readout", visual: false, reason: "Diff only", baseSha, candidateSha,
  changedPaths: 0, visualPaths: [], recordedAt: at, build: null, server: null };
const noPreview = "preview record unavailable";
const previewRecord = witness("decodePreviewRecord", preview, { ...preview, changedPaths: SLOT }, preview, refused(noPreview),
  bytes => available(decodePreviewRecord(bytes), noPreview),
  { templateFor: name => name === "invalid-utf8" ? { ...preview, reason: SLOT } : undefined });

const gate = { type: "gate", id: "gate", phaseId: "review", round: 0, gateId: "review_evidence_present", kind: "structural", candidateSha,
  passed: true, exitCode: null, checks: [], violations: [], outputPath: null, startedAt: at, endedAt: at };
const journal = (evidence: unknown, extra = "unused") => ({ source_seq: 1, recorded_at: at, event: { evidence, extra } });
const ignoredEvidence = normalized("ignored evidence row", null);
const review = witness("decodeAttemptEvidenceRow", journal(gate), journal({ ...gate, passed: SLOT }), gate, ignoredEvidence,
  bytes => accepted(decodeAttemptEvidenceRow(bytes)), { templateFor: name => name === "invalid-utf8" ? journal(gate, SLOT) : undefined });

const build = (valid: unknown, paths = ["core/main.ts"]) => ({ type: "envelope", phaseId: "build", envelope: {
  schemaId: BUILD_OUTPUT_SCHEMA_ID, valid, envelopeId: "retained", sessionId: "fixture", phaseId: "build", correctionRound: 0,
  agent: "builder", createdAt: at, violations: [], rawOutputPath: "raw/build.json", payload: {
    schema: BUILD_OUTPUT_SCHEMA_ID, producerStatus: "success", summary: "Built the example", changedFiles: paths,
    artifacts: [], notesForNextPhase: "", implementationNotes: [], commandsRun: [], proposedCommitMessage: "Build the example",
  },
} });
const prior = { envelopeId: "retained", summary: "Built the example", changedFiles: ["core/main.ts"] };
const malformedPrior = "owner rework refuses a malformed prior-build journal row";
const rework = witness("decodePriorBuildRow", journal(build(true)), journal(build(SLOT)), prior, refused(malformedPrior), bytes => {
  try { return accepted(decodePriorBuildRow(bytes)); }
  catch (error) {
    if (error instanceof Error && error.message === malformedPrior) return refused(malformedPrior);
    throw error;
  }
}, { templateFor: name => name === "invalid-utf8" ? journal(build(true), SLOT)
  : name === "dot-dot-name" ? journal(build(true, [SLOT])) : undefined,
  overrides: { "dot-dot-name": unchanged({ ...prior, changedFiles: ["..name"] }) } });

const landing = (state: unknown, extra = "unused") => ({ source_seq: 1, recorded_at: at, event: { kind: "attempt.transitioned", next: { lifecycleState: state }, extra } });
const closure = witness("tornClaimsLanding", landing("LANDED"), landing(SLOT), true, normalized("no landing claim", false),
  bytes => accepted(tornClaimsLanding(bytes)), { templateFor: name => name === "invalid-utf8" ? landing("LANDED", SLOT) : undefined });

const model = (provenance: unknown) => ({ resolvedModel: "example-model", provenance });
const noModel = "observed model unavailable";
const modelFact = witness("decodeModelFact", model("stream-authoritative"), model(SLOT), model("stream-authoritative"), refused(noModel),
  bytes => available(decodeModelFact(text(bytes)), noModel));

const route = OPUS_HIGH;
const routePacket = { ...route, effective: { ...route.effective, effort: SLOT } };
function routeWitness(routine: string, decode: (input: string) => typeof route | null, unavailable: string): Witness {
  return witness(routine, route, routePacket, route, refused(unavailable), bytes => available(decode(text(bytes)), unavailable));
}
const routeFact = routeWitness("decodeRouteFact", decodeRouteFact, "metrics route unavailable");
const phaseRoute = routeWitness("decodePhaseRouteEvent", decodePhaseRouteEvent, "journal route unavailable; try the snapshot");
const pendingRoute = routeWitness("decodePendingRoute", decodePendingRoute, "route attachment unavailable; leave the event untouched");
const queryRoute = routeWitness("decodeRouteReadout", decodeRouteReadout, "route provenance unavailable; omit the row");

const owner = (cause: unknown) => ({ cause, reason: "Human explanation", at });
const noOwner = "owner attribution unavailable";
const attribution = witness("decodeOwnerAttribution", owner("factory"), owner(SLOT), owner("factory"), refused(noOwner),
  bytes => available(decodeOwnerAttribution(text(bytes)), noOwner));

const replay = (order: unknown) => ({ itemId: "example", arm: "claude/opus@high", repetition: 1, order, itemDigest: "c".repeat(64), baseSha });
const noReplay = "replay identity unavailable";
const replayRow = witness("decodeRunReplay", replay(1), replay(SLOT), { itemId: "example", arm: "claude/opus@high", repetition: 1, order: 1 }, refused(noReplay),
  bytes => available(decodeRunReplay(text(bytes)), noReplay));

const findings = (line: unknown, file = "core/main.ts") => ({ findings: [{ file, line }] });
const noFindings = "findings unavailable, not a measured empty list";
const reviewFindings = witness("findingsOf", findings(7), findings(SLOT), findings(7).findings, refused(noFindings),
  bytes => available(findingsOf(text(bytes)), noFindings),
  { templateFor: name => name === "dot-dot-name" ? findings(7, SLOT) : undefined,
    overrides: { "json-null": unchanged(findings(null).findings), "dot-dot-name": unchanged(findings(7, "..name").findings) } });

const checks = (ok: unknown) => [{ item: "typecheck:ran", ok }, { item: "aggregate", ok: true }];
const noChecks = "per-command measurement unavailable";
const gateChecks = witness("decodeCommandChecks", checks(true), checks(SLOT), [["typecheck", true]], refused(noChecks),
  bytes => available(decodeCommandChecks(text(bytes)), noChecks));

const shift = sealShiftManifest({ plan: "example", milestones: ["M1"], tickets: [{ id: "T01", path: "T01.md", digest: "e".repeat(64) }] });
const status = { repository: "/synthetic", baseSha, shift };
const shiftStatus = witness("decodeShiftClassStatus", status, { ...status, baseSha: SLOT }, status, refused("shift-selection-invalid"), bytes => {
  const source = decodeShiftClassStatus(bytes);
  return typeof source === "string" ? refused(source) : accepted(source);
}, {
  templateFor: name => name === "invalid-utf8" ? { ...status, repository: SLOT } : undefined,
  overrides: { "json-null": unchanged({ ...status, baseSha: null }), "invalid-utf8": refused("shift-status-unreadable"),
    "embedded-newline": refused("shift-status-unreadable") },
});

const phase = { key: "builder", owner: "builder" };
const snapshot = (effort: unknown) => ({ routing: { phase_routes: { builder: { effort } } } });
const projected = { adapterId: null, adapterKind: null, provider: null, model: null, effort: "low", effortSource: "config-phase-route", journalSource: null };
const snapshotRoute = witness("decodeRouteSnapshot", snapshot("low"), snapshot(SLOT), projected,
  normalized("snapshot supplies no effort", { ...projected, effort: null, effortSource: "unknown" }),
  bytes => accepted(resolvePhaseRoute({ phase, routeEvent: null, configSnapshot: decodeRouteSnapshot(text(bytes)) })));

const diffPayload = (insertions: unknown) => ({ schemaId: REVIEW_CONTEXT_SCHEMA_ID, valid: true, payload: {
  schema: REVIEW_CONTEXT_SCHEMA_ID, producerStatus: "success", baseSha, candidateSha, changedFiles: ["core/main.ts"], insertions, deletions: 0,
} });
const noDiff = "candidate diff unavailable, not a zero change";
const diff = witness("decodeCandidateDiffStat", diffPayload(0), diffPayload(SLOT), { baseSha, candidateSha, files: 1, insertions: 0, deletions: 0 },
  refused(noDiff), bytes => available(decodeCandidateDiffStat(text(bytes), baseSha, candidateSha), noDiff));

const pins = (x: unknown) => ({ dot: { x, y: 1 }, retained: { x: 3, y: 4 } });
const retained = [["retained", { x: 3, y: 4 }]];
const pinEffects = ["read once"];
const pin = witness("readPins", pins(0), pins(SLOT), [["dot", { x: 0, y: 1 }], ...retained],
  { outcome: "normalized", name: "ignore only malformed pin", value: retained, effects: pinEffects }, bytes => {
    const effects: string[] = [];
    const value = readPins({ getItem: () => { effects.push("read once"); return text(bytes); }, setItem: () => assert.fail("read must not write") });
    return accepted([...value], effects);
  }, { effects: pinEffects, overrides: { "embedded-newline": { outcome: "normalized", name: "unreadable store", value: [], effects: pinEffects } } });

const paletteIds = new Set(["forest", "sunset"]);
const theme = witness("decodeLabPalette", { palette: "sunset", mode: "light" }, { palette: "sunset", mode: SLOT },
  { palette: "sunset", mode: "light" }, normalized("keep valid palette; use System mode", { palette: "sunset" }),
  bytes => accepted(decodeLabPalette(text(bytes), paletteIds)), { overrides: { "embedded-newline": normalized("unreadable store", {}) } });

export const READOUT_WITNESSES: readonly Witness[] = [api, group, previewLease, previewRecord, review, rework, closure, modelFact,
  routeFact, attribution, replayRow, reviewFindings, gateChecks, shiftStatus, pendingRoute, phaseRoute, snapshotRoute, diff, queryRoute, pin, theme];
