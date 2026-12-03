import assert from "node:assert/strict";
import type { AttemptStatus } from "../../../src/cli/commands/attempt.ts";
import { redactConfigSnapshotJson } from "../../../src/config/effective-config.ts";
import { assertTurnCheckpoint, InterruptedTurnRefused, reconcileToolCheckpoint, type ToolCheckpoint } from "../../../src/contracts/interrupted-turn.ts";
import { sha256 } from "../../../src/contracts/owner-amendment.ts";
import { parseEnvelope } from "../../../src/contracts/parse-envelope.ts";
import { jsonParses } from "../../../src/gates/artifacts.ts";
import { verdictConsistent } from "../../../src/gates/review.ts";
import { parsePlanTicketBody, parsePlanTicketHandoff, PlanTicketBodyError } from "../../../src/persistence/plan-ticket-body.ts";
import { assertAttemptProjection } from "../../../src/planning/evidence.ts";
import { scrubJsonText } from "../../../src/policy/redaction.ts";
import { parseAwsfPlanHtmlV1, PlanGrammarMismatchError } from "../../../src/registry/plan-source.ts";
import { toolCheckpoint, turnCheckpoint } from "../../fixtures/interrupted-turn.ts";
import { validBuildOutput, validReviewContext, validReviewOutput } from "../contracts/fixtures.ts";
import { HOSTILE_CASES, MAX_CASE_BYTES, MAX_CONTROL_BYTES, type HostileCase } from "./cases.ts";
import { PENDING_SITES, SHARD_SITES } from "./inventory.ts";
import type { Expectation, Observation, Witness } from "./runner.ts";

type Prepare = (bytes: Buffer, name: HostileCase) => Buffer;
const accepted = (value: unknown, effects: readonly unknown[] = []): Observation => ({ outcome: "accepted", value, effects });
const unchanged = (value: unknown, effects: readonly unknown[] = []): Witness["control"]["expect"] => ({ outcome: "unchanged", value, effects });
const refused = (reason: string, effects: readonly unknown[] = []): Extract<Observation, { outcome: "refused" }> => ({ outcome: "refused", reason, effects });
const normalized = (name: string, value: unknown, effects: readonly unknown[] = []): Expectation => ({ outcome: "normalized", name, value, effects });
const text = (bytes: Buffer): string => bytes.toString("utf8");
const json = (value: unknown): string => JSON.stringify(value);
const slot = "T06-synthetic-field";
const slotJson = json(slot);

/** Budget H: bound the full synthetic document, before allocating the wrapper. */
function document(...parts: readonly (string | Buffer)[]): Buffer {
  const length = parts.reduce((total, part) => total + (typeof part === "string" ? Buffer.byteLength(part) : part.length), 0);
  assert.ok(length <= MAX_CASE_BYTES, "synthetic document unavailable (over byte budget H)");
  return Buffer.concat(parts.map(part => typeof part === "string" ? Buffer.from(part) : part), length);
}

function fill(template: unknown, bytes: Buffer): Buffer {
  const source = json(template);
  const offset = source.indexOf(slotJson);
  assert.ok(offset >= 0 && offset === source.lastIndexOf(slotJson), "one field per specimen");
  return document(source.slice(0, offset), bytes, source.slice(offset + slotJson.length));
}

function witness(boundary: string, sites: readonly string[], control: string, good: Witness["control"]["expect"],
  fallback: Expectation, cases: Partial<Record<HostileCase, Expectation>>, exercise: Witness["exercise"], prepare: Prepare): Witness {
  assert.ok(Buffer.byteLength(control) <= MAX_CONTROL_BYTES, `${boundary}: control over budget H`);
  return {
    boundary, sites, control: { bytes: Buffer.from(control), expect: good },
    cases: Object.fromEntries(HOSTILE_CASES.map(name => [name, cases[name] ?? fallback])) as Record<HostileCase, Expectation>,
    exercise: (bytes, name) => exercise(name === "control" ? bytes : prepare(bytes, name), name),
  };
}

function appendWhitespace(control: string): Prepare {
  return (bytes, name) => name === "crlf" ? document(control, bytes) : bytes;
}

function addOwnKey(control: string, bytes: Buffer): Buffer {
  // The table deliberately supplies an own key via defineProperty. Merge its
  // JSON bytes into the wrapper without evaluating it as an object literal.
  return document(control.slice(0, -1), ",", bytes.subarray(1));
}

const snapshot = '{"retained":"sample"}';
const config = witness("effective config snapshot", [SHARD_SITES.T06[0]], snapshot, unchanged(snapshot),
  refused("config snapshot is not valid JSON"), {
    "json-null": unchanged("null"), "own-proto": unchanged('{"retained":"sample","__proto__":{"marker":true}}'),
    "own-constructor": unchanged('{"retained":"sample","constructor":{"marker":true}}'), "dot-dot-name": unchanged('"..name"'),
    "split-surrogate": unchanged(String.raw`"\ud83d"`), crlf: unchanged(snapshot), "empty-string": unchanged('""'),
    "invalid-utf8": normalized("replacement character already present at the string boundary", '"�("'),
    "unsafe-integer": normalized("native JSON number serialization", "9007199254740992"),
  }, bytes => {
    try { return accepted(redactConfigSnapshotJson(text(bytes))); }
    catch (error) {
      if (error instanceof SyntaxError && error.message === "config snapshot is not valid JSON") return refused(error.message);
      throw error;
    }
  }, (bytes, name) => name === "own-proto" || name === "own-constructor" ? addOwnKey(snapshot, bytes) : appendWhitespace(snapshot)(bytes, name));

const checkpointRefusal = refused("checkpoint-invalid: private checkpoint schema or frontier is inconsistent");
function observeCheckpoint(tool: ToolCheckpoint, proof: Parameters<typeof reconcileToolCheckpoint>[1], value: string): Observation {
  const input = { ...turnCheckpoint(), tools: [tool] };
  try { assertTurnCheckpoint(input); }
  catch (error) {
    if (error instanceof InterruptedTurnRefused && error.code === "checkpoint-invalid") return refused(error.message);
    throw error;
  }
  // Proves the decision; this does not dispatch a tool or send a result.
  return accepted({ decision: reconcileToolCheckpoint(input.tools[0]!, proof), bytes: value });
}

const ready = toolCheckpoint();
const dispatch = (bytes: string) => unchanged({ decision: "dispatch-original", bytes });
const argsTemplate = { path: slot };
const args = witness("checkpoint tool arguments", [SHARD_SITES.T06[1]], ready.argumentsJson, dispatch(ready.argumentsJson), checkpointRefusal, {
  "own-proto": dispatch('{"path":"partial.txt","__proto__":{"marker":true}}'),
  "own-constructor": dispatch('{"path":"partial.txt","constructor":{"marker":true}}'),
  "dot-dot-name": dispatch('{"path":"..name"}'), "split-surrogate": dispatch(String.raw`{"path":"\ud83d"}`),
  crlf: dispatch(`${ready.argumentsJson}\r\n`), "unsafe-integer": dispatch('{"path":9007199254740993}'),
}, bytes => {
  const argumentsJson = text(bytes);
  return observeCheckpoint({ ...ready, argumentsJson, argumentsDigest: sha256(argumentsJson) },
    { neverDispatched: true, idempotentResultDelivery: false, transactionalOutcomeLookup: false }, argumentsJson);
}, (bytes, name) => {
  if (name === "own-proto" || name === "own-constructor") return addOwnKey(ready.argumentsJson, bytes);
  if (name === "dot-dot-name" || name === "split-surrogate" || name === "unsafe-integer" || name === "embedded-newline") return fill(argsTemplate, bytes);
  return appendWhitespace(ready.argumentsJson)(bytes, name);
});

const delivered = (bytes: string) => unchanged({ decision: "deliver-retained-result", bytes });
const resultJson = '{"written":true}';
const result = witness("checkpoint tool result", [SHARD_SITES.T06[2]], resultJson, delivered(resultJson), checkpointRefusal, {
  "json-null": delivered("null"), "own-proto": delivered('{"written":true,"__proto__":{"marker":true}}'),
  "own-constructor": delivered('{"written":true,"constructor":{"marker":true}}'), "dot-dot-name": delivered('"..name"'),
  "split-surrogate": delivered(String.raw`"\ud83d"`), crlf: delivered(`${resultJson}\r\n`), "empty-string": delivered('""'),
  "unsafe-integer": delivered("9007199254740993"),
  "invalid-utf8": normalized("retained result string already contains replacement character", { decision: "deliver-retained-result", bytes: '"�("' }),
}, bytes => {
  const resultJson = text(bytes);
  return observeCheckpoint({ ...ready, effect: "known", state: "result-durable", resultJson, resultDigest: sha256(resultJson) },
    { neverDispatched: false, idempotentResultDelivery: true, transactionalOutcomeLookup: false }, resultJson);
}, (bytes, name) => name === "own-proto" || name === "own-constructor" ? addOwnKey(resultJson, bytes) : appendWhitespace(resultJson)(bytes, name));

const build = validBuildOutput();
const buildJson = json(build);
const buildPass = (payload: typeof build) => unchanged({ extraction: "exact", payload });
const envelope = witness("phase document extraction", [SHARD_SITES.T06[3]], buildJson, buildPass(build), refused("not-json"), {
  "json-null": refused("not-an-object"), "empty-string": refused("not-an-object"), "unsafe-integer": refused("not-an-object"),
  "own-proto": refused("schema-mismatch:/__proto__"), "own-constructor": refused("schema-mismatch:/constructor"),
  "dot-dot-name": buildPass({ ...build, changedFiles: ["..name"] }), crlf: buildPass(build),
  "split-surrogate": buildPass({ ...build, summary: "\ud83d" }),
  "invalid-utf8": normalized("model output already delivered as a string", { extraction: "exact", payload: { ...build, summary: "�(" } }),
}, bytes => {
  const parsed = parseEnvelope(text(bytes), build.schema);
  if (parsed.valid) return accepted({ extraction: parsed.extraction, payload: parsed.payload });
  assert.equal(parsed.violations.length, 1);
  const issue = parsed.violations[0]!;
  if (issue.kind === "not-json") {
    assert.match(issue.message, /^final message is not a single JSON object, with or without fences(?:; the outermost object did not parse: invalid JSON syntax(?: at position \d+)?)?$/u);
  }
  return refused(issue.path === "" ? issue.kind : `${issue.kind}:${issue.path}`);
}, (bytes, name) => {
  if (name === "own-proto" || name === "own-constructor") return addOwnKey(buildJson, bytes);
  if (name === "dot-dot-name") return fill({ ...build, changedFiles: [slot] }, bytes);
  if (name === "split-surrogate" || name === "embedded-newline" || name === "invalid-utf8") return fill({ ...build, summary: slot }, bytes);
  return appendWhitespace(buildJson)(bytes, name);
});

const artifact = { path: "example.json", kind: "report", description: "synthetic document" } as const;
const artifactPass = (type: string) => unchanged(`parses; top-level type=${type}`, [artifact.path]);
const artifacts = witness("artifact JSON gate", [SHARD_SITES.T06[4]], snapshot, artifactPass("object"), refused("invalid or unreadable JSON", [artifact.path]), {
  "json-null": artifactPass("null"), "own-proto": artifactPass("object"), "own-constructor": artifactPass("object"),
  "dot-dot-name": artifactPass("string"), "split-surrogate": artifactPass("string"), crlf: artifactPass("object"),
  "empty-string": artifactPass("string"), "unsafe-integer": artifactPass("number"),
  "invalid-utf8": normalized("syntax check on the captured UTF-8 replacement string", "parses; top-level type=string", [artifact.path]),
}, bytes => {
  const reads: string[] = [];
  const report = jsonParses([artifact], path => {
    reads.push(path);
    // This gate consumes the host's decoded string, not a file or a byte stream.
    return { exists: true, size: bytes.length, content: text(bytes) };
  });
  assert.equal(report.checks.length, 1);
  return report.passed ? accepted(report.checks[0]!.note, reads) : refused(report.checks[0]!.note, reads);
}, appendWhitespace(snapshot));

const review = { ...validReviewOutput(), verdict: "accept" as const, findings: [], limitations: [] };
const deliveredFile = "entry.diff";
const candidateFile = "sample.ts";
const requested = json({ path: deliveredFile });
const limitationCheck = "bounded or omitted evidence has a specific limitation";
const reviewRead = witness("observed delivered review read", [SHARD_SITES.T06[5]], requested, unchanged("one omitted diff read"),
  refused(`bounded evidence requires a limitation naming: ${candidateFile}`), {
    "dot-dot-name": unchanged("one omitted diff read"), crlf: unchanged("one omitted diff read"),
  }, (bytes, name) => {
    const file = name === "dot-dot-name" ? "..name" : deliveredFile;
    const context = { ...validReviewContext(), candidateSha: review.reviewedSha, changedFiles: [candidateFile],
      diff: "", diffTruncated: true, diffOmittedChars: 1, diffOmittedFiles: [candidateFile],
      diffDelivery: { directory: ".", indexFile: "index.json", indexSha256: "d".repeat(64),
        files: [{ path: candidateFile, file, bytes: 1, inlineOmitted: true, inlineTruncated: false }] } };
    const event = { runId: "synthetic-review", hostAt: "now", providerAt: null, toolCallId: "t1" };
    const report = verdictConsistent(review, { candidateSha: review.reviewedSha, candidatePaths: context.changedFiles,
      reviewContext: context, runId: event.runId, observedEvents: [
        { ...event, kind: "tool.requested", seq: 1, name: "Read", inputSummary: text(bytes) },
        { ...event, kind: "tool.completed", seq: 2, outcome: "ok", durationMs: 0, resultSnippet: "example" },
      ] });
    const check = report.checks.find(check => check.item === limitationCheck);
    assert.ok(check);
    assert.equal(report.passed, check.ok, "the only changed decision is credit for the omitted diff");
    return report.passed ? accepted("one omitted diff read") : refused(check.note);
  }, (bytes, name) => {
    if (name === "own-proto" || name === "own-constructor") {
      // Keep the tested own key, but use the real delivered path as its value.
      const i = bytes.indexOf(0x3a);
      return document(bytes.subarray(0, i + 1), json(deliveredFile), "}");
    }
    if (name === "embedded-newline") return document(json("unrelated.diff"), bytes.subarray(bytes.indexOf(0x0a), bytes.indexOf(0x0a) + 1), requested);
    return appendWhitespace(requested)(bytes, name);
  });

const status: AttemptStatus = {
  schema: "awsf/attempt-status/v1", sessionId: "example-session", project: "example-project", taskId: "example-task",
  attempt: 1, revision: 1, lastSourceSeq: 1, continuesTask: null, groupId: null, planRef: null, repository: ".", worktree: null,
  workflow: "example", tier: 1, request: "one synthetic request", configSnapshotJson: "{}", lifecycleState: "DRAFT",
  baseSha: null, candidateSha: null, phase: null, model: null, ceilingGrants: [], routeOverrides: {}, reviewDegradation: null,
  budget: { attempt: 1, ceiling: 1, callsSpent: 0, callsReserved: 0, correctionsAuto: 0, correctionsOwner: 0,
    ownerReentries: 0, allowance: { auto: 0, owner: 0, ownerReentries: 0 } },
  lastActivityAt: "2026-12-03T00:00:00.000Z", lastActivity: "created", nextAction: "prepare", gatesPass: false,
  requiredReviewPresent: false, journeyApproved: false, protectedApprovalsValid: false, process: null, landingApproval: null, blocker: null,
};
const statusJson = json(status);
const matches = unchanged("matches replayed status");
const notJson = "execution projection is not valid UTF-8 JSON";
const notRecord = "persistence status is not a record object";
const stale = "stale execution projection or concurrent write";
const projection = witness("planning attempt projection", [SHARD_SITES.T06[6]], statusJson, matches, refused(stale), {
  "json-null": refused(notRecord), "own-proto": refused(notRecord), "own-constructor": refused(notRecord), crlf: matches,
  "invalid-utf8": refused(notJson), "embedded-newline": refused(notJson), "unsafe-integer": refused("invalid persistence status revision"),
}, (bytes, name) => {
  // A read that silently substituted U+FFFD would now appear to match replay.
  const replayed = name === "invalid-utf8" ? { ...status, request: "�(" } : status;
  try { assertAttemptProjection(bytes, replayed); }
  catch (error) {
    if (error instanceof Error && [notRecord, notJson, stale, "invalid persistence status revision"].includes(error.message)) return refused(error.message);
    throw error;
  }
  return accepted("matches replayed status");
}, (bytes, name) => {
  if (name === "own-proto" || name === "own-constructor") return addOwnKey(statusJson, bytes);
  if (name === "unsafe-integer") return fill({ ...status, revision: slot }, bytes);
  if (name === "dot-dot-name" || name === "split-surrogate" || name === "invalid-utf8" || name === "empty-string" || name === "embedded-newline") {
    return fill({ ...status, request: slot }, bytes);
  }
  return appendWhitespace(statusJson)(bytes, name);
});

export const SCRUB_PENDING_KEY = "T06:scrubCredentials/own-proto";
const pendingScrub = PENDING_SITES.has(SCRUB_PENDING_KEY);
const scrubControl = '{"retained":"sample","password":"synthetic secret"}';
const scrubbed = '{"retained":"sample","password":"[REDACTED]"}';
const scrub = witness("protected JSON scrubber", [SHARD_SITES.T06[7]], scrubControl, { outcome: "normalized", name: "credential field redacted", value: scrubbed, effects: [] },
  refused("unexpected scrubber refusal"), {
    "json-null": unchanged("null"),
    "own-proto": pendingScrub ? normalized("pending G04-1: only the own prototype key is dropped", scrubbed)
      : normalized("credential field redacted; own prototype key kept", '{"retained":"sample","password":"[REDACTED]","__proto__":{"marker":true}}'),
    "own-constructor": normalized("credential field redacted; constructor data kept", '{"retained":"sample","password":"[REDACTED]","constructor":{"marker":true}}'),
    "dot-dot-name": unchanged('"..name"'), "split-surrogate": unchanged(String.raw`"\ud83d"`),
    crlf: normalized("credential field redacted and framing whitespace removed", scrubbed),
    "invalid-utf8": normalized("replacement character already present at the string boundary", '"�("'),
    "embedded-newline": normalized("malformed JSON treated as one escaped string", String.raw`"\"first\nsecond\""`),
    "empty-string": unchanged('""'), "unsafe-integer": normalized("native JSON number serialization", "9007199254740992"),
  }, bytes => accepted(scrubJsonText(text(bytes))),
  (bytes, name) => name === "own-proto" || name === "own-constructor" ? addOwnKey(scrubControl, bytes) : appendWhitespace(scrubControl)(bytes, name));

const htmlStart = '<section><h3><code class="status">[]</code> Milestone M1: Example</h3>\n<h4>';
const htmlEnd = '</h4>\n<code class="serves">AC-1</code>\n<code class="status">[wip]</code>\n</section>\n';
const htmlControl = `${htmlStart}1. Example${htmlEnd}`;
const htmlShape = unchanged({ tasks: [{ number: 1, milestone: "M1", marker: "", checklist: ["wip"], serves: ["AC-1"] }], declarations: [] });
const htmlRefusal = "plan grammar has no task";
const unsafeTask = "plan task number is not safe";
const html = witness("plan HTML task layout", [], htmlControl, htmlShape, htmlShape, {
  "json-null": refused(htmlRefusal), "unsafe-integer": refused(unsafeTask),
}, bytes => {
  try {
    const parsed = parseAwsfPlanHtmlV1(text(bytes), "synthetic");
    return accepted({ tasks: parsed.map(t => ({ number: t.number, milestone: t.milestone, marker: t.milestoneMarker,
      checklist: t.checklist, serves: t.serves })), declarations: parsed.declarations });
  } catch (error) {
    if (error instanceof PlanGrammarMismatchError) {
      if (error.message.endsWith("contains a task number outside the safe integer range")) return refused(unsafeTask);
      if (error.message.endsWith("contains no Milestone M<digits> headings")) return refused(htmlRefusal);
    }
    throw error;
  }
}, (bytes, name) => {
  if (name === "crlf") return document(htmlControl.replaceAll("\n", text(bytes)));
  if (name === "json-null" || name === "unsafe-integer") return document(htmlStart, bytes, ". Example", htmlEnd);
  return document(htmlStart, "1. ", bytes, htmlEnd);
});

const front = "---\nid: T01\n---\n";
const prompt = (body: string) => `\`\`\`\n${body}\n\`\`\``;
const heading = "## Build prompt\n\n";
const handoffHeading = "## Handoff\n\n";
const ticket = `${front}${handoffHeading}note\n\n${heading}${prompt("example")}\n`;
const promptValue = (body: string) => unchanged({ prompt: prompt(body), text: body });
const ticketCases = (under: (body: string) => Expectation) => ({
  "json-null": under("null"), "own-proto": under('{"__proto__":{"marker":true}}'), "own-constructor": under('{"constructor":{"marker":true}}'),
  "dot-dot-name": under('"..name"'), "split-surrogate": under(String.raw`"\ud83d"`), "invalid-utf8": under('"�("'),
  "embedded-newline": under('"first\nsecond"'), "empty-string": under('""'), "unsafe-integer": under("9007199254740993"),
  crlf: refused("E_PLAN_TICKET_NO_FRONTMATTER"),
});
const body = witness("ticket build prompt", [], ticket, promptValue("example"), refused("E_PLAN_TICKET_NO_BUILD_PROMPT"), ticketCases(promptValue),
  bytes => observeTicket(() => parsePlanTicketBody(text(bytes))), (bytes, name) => name === "crlf" ? document(ticket.replaceAll("\n", text(bytes)))
    : document(front, handoffHeading, "note\n\n", heading, "```\n", bytes, "\n```\n"));
const handoff = witness("ticket handoff section", [], ticket, unchanged("note"), refused("E_PLAN_TICKET_NO_FRONTMATTER"), ticketCases(unchanged),
  bytes => observeTicket(() => parsePlanTicketHandoff(text(bytes))), (bytes, name) => name === "crlf" ? document(ticket.replaceAll("\n", text(bytes)))
    : document(front, handoffHeading, bytes, "\n\n", heading, prompt("example"), "\n"));

function observeTicket(parse: () => unknown): Observation {
  try { return accepted(parse()); }
  catch (error) {
    if (error instanceof PlanTicketBodyError) return refused(error.code);
    throw error;
  }
}

export const DOCUMENT_WITNESSES: readonly Witness[] = [config, args, result, envelope, artifacts, reviewRead, projection, scrub, html, body, handoff];
