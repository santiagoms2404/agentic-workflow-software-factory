import assert from "node:assert/strict";
import { basename, join, resolve } from "node:path";
import { ClaudeCodeAdapter } from "../../../src/adapters/claude-code.ts";
import { AdapterError, type ProcessTransport } from "../../../src/adapters/interface.ts";
import { PiCodexAdapter } from "../../../src/adapters/pi-codex.ts";
import { StubAdapter } from "../../../src/adapters/stub.ts";
import type { NormalizedEvent } from "../../../src/contracts/normalized-events.ts";
import { JEV_KEY_ENV, JevTransport, parseJevRequestBody, QuestionValidationError } from "../../../src/decision/jev-transport.ts";
import { quotaDiagnostics } from "../../../src/doctor/quota.ts";
import { parseQuotaReadout } from "../../../src/quota/parse.ts";
import { HOSTILE_CASES, MAX_CASE_BYTES, MAX_CONTROL_BYTES, type HostileCase } from "./cases.ts";
import { SHARD_SITES } from "./inventory.ts";
import type { Expectation, Observation, Witness } from "./runner.ts";

const NOW = "2026-12-02T00:00:00.000Z";
const SLOT = "transport-specimen-slot";
const slotText = JSON.stringify(SLOT);
const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
const line = (value: unknown): string => `${JSON.stringify(value)}\n`;
const accepted = (value: unknown, effects: readonly unknown[] = []): Observation => ({ outcome: "accepted", value, effects });
const unchanged = (value: unknown, effects: readonly unknown[] = []): Witness["control"]["expect"] => ({ outcome: "unchanged", value, effects });
const normalized = (name: string, value: unknown, effects: readonly unknown[] = []): Expectation => ({ outcome: "normalized", name, value, effects });
const refused = (reason: string, effects: readonly unknown[] = []): Extract<Observation, { outcome: "refused" }> => ({ outcome: "refused", reason, effects });
type Specimen = HostileCase | "control";

/** Budget H: splice the original bytes, including bad encoding, without decoding or repairing them. */
function frame(bytes: Buffer, prefix: string, suffix: string): Buffer {
  assert.ok(Buffer.byteLength(prefix) + bytes.length + Buffer.byteLength(suffix) <= MAX_CASE_BYTES,
    "framed transport specimen exceeds budget H");
  return Buffer.concat([Buffer.from(prefix), bytes, Buffer.from(suffix)]);
}

function packet(bytes: Buffer, specimen: Specimen, control: Buffer, template: string): Buffer {
  if (specimen === "control") return bytes;
  if (specimen === "crlf") return frame(bytes, control.toString("utf8").replace(/\n$/, ""), "");
  const at = template.indexOf(slotText);
  assert.ok(at !== -1 && at === template.lastIndexOf(slotText), "expected a single nested specimen slot");
  return frame(bytes, template.slice(0, at), template.slice(at + slotText.length));
}

function witness(routine: string, bytes: Buffer, expect: Witness["control"]["expect"], bad: Expectation,
  exercise: Witness["exercise"], overrides: Partial<Record<HostileCase, Expectation>> = {}): Witness {
  const sites = SHARD_SITES.T04.filter(site => site.split(" :: ")[1] === routine);
  assert.equal(sites.length, 1, routine);
  assert.ok(bytes.length <= MAX_CONTROL_BYTES, "transport control exceeds budget H");
  const cases = Object.fromEntries(HOSTILE_CASES.map(name => [name, overrides[name] ?? bad])) as Record<HostileCase, Expectation>;
  return { boundary: routine, sites, control: { bytes, expect }, cases, exercise };
}

// Live stdout only, split across byte boundaries. No process, broker, session
// store or provider fixture is opened. The exit is injected independently.
function transport(bytes: Buffer): ProcessTransport {
  return {
    runId: "synthetic-transport",
    identity: { pid: 1, pgid: 1, startIdentity: "synthetic", startIdentitySource: "synthetic" },
    stdout: (async function* () {
      for (let start = 0; start < bytes.length; start += 1) yield bytes.subarray(start, start + 1);
    })(),
    stderr: (async function* () {})(),
    exit: Promise.resolve({ code: 0, signal: null }),
    cancel: async () => assert.fail("no process to cancel"),
  };
}

async function observeStream(stream: AsyncIterable<NormalizedEvent>): Promise<Observation> {
  const events: NormalizedEvent[] = [];
  for await (const event of stream) events.push(event);
  const final = events.at(-1);
  assert.equal(events.filter(event => event.kind === "run.failed" || event.kind === "run.completed" || event.kind === "run.cancelled").length, 1);
  const effects = events.map(event => {
    if (event.kind === "notice") return event.code;
    if (event.kind === "model.resolved") return event.resolvedModel;
    if (event.kind === "text.delta") return event.text;
    if (event.kind === "usage") return event.usage;
    return event.kind;
  });
  if (final?.kind === "run.failed") return refused(final.errorCode, effects);
  assert.equal(final?.kind, "run.completed", "stream must settle exactly once with a completion or named refusal");
  assert.ok(final?.kind === "run.completed");
  return accepted(final.exitCode, effects);
}

const start = ["run.started", "fixture"];
const streamSuccess = unchanged(0, [...start, "run.completed"]);
const terminalMissing = (...notices: string[]): Expectation => refused("E_TERMINAL_MISSING", [...start, ...notices, "run.failed"]);
const backendFailure = refused("E_BACKEND_FAILURE", [...start, "run.failed"]);
const claude = new ClaudeCodeAdapter({ now: () => NOW });
const claudeInit = line({ type: "system", subtype: "init", model: "fixture" });
const claudeResult = (isError: unknown, result = "done"): string => line({ type: "result", subtype: "success", is_error: isError, result });
const claudeGood = Buffer.from(claudeInit + claudeResult(false));
const claudeStream = witness("ClaudeStreamDecoder.decode", claudeGood, streamSuccess, terminalMissing("unknown-provider-event"), (bytes, name) => {
  const tested = name === "invalid-utf8" ? claudeResult(false, SLOT) : claudeResult(SLOT);
  return observeStream(claude.parse(transport(packet(bytes, name, claudeGood, claudeInit + tested)), undefined, { requestedModel: "fixture" }));
}, { crlf: streamSuccess, "invalid-utf8": terminalMissing("non-json-output"), "embedded-newline": terminalMissing("non-json-output", "non-json-output") });

const pi = new PiCodexAdapter({ now: () => NOW });
const piStart = line({ type: "message_start", message: { role: "assistant", provider: "openai-codex", model: "fixture" } });
const piEnd = (stopReason: unknown): string => line({ type: "turn_end", message: { role: "assistant", stopReason } });
const piSettled = line({ type: "agent_settled" });
const piGood = Buffer.from(piStart + piEnd("stop") + piSettled);
const piStream = witness("PiStreamDecoder.decode", piGood, streamSuccess, backendFailure, (bytes, name) => {
  const tested = name === "invalid-utf8" || name === "embedded-newline"
    ? piEnd("stop") + line({ type: "agent_settled", extra: SLOT }) : piEnd(SLOT) + piSettled;
  return observeStream(pi.parse(transport(packet(bytes, name, piGood, piStart + tested)), undefined, { requestedModel: "fixture" }));
}, { crlf: streamSuccess, "invalid-utf8": terminalMissing("non-json-output"), "embedded-newline": terminalMissing("non-json-output", "non-json-output") });

const stub = new StubAdapter({ providerPath: "unused", sideEffectPath: "unused", now: () => NOW });
const stubStart = line({ type: "started", script: "success" });
const stubModel = (model: unknown): string => line({ type: "model", model });
const stubResult = line({ type: "result" });
const stubGood = Buffer.from(stubStart + stubModel("fixture") + stubResult);
// The stub protocol is flat: its required model field is inside a recognized
// model event, and its terminal is not trusted merely because the process exited 0.
const stubStream = witness("StubAdapter.<computed>", stubGood, streamSuccess, refused("E_MODEL_UNRESOLVED", ["run.started", "run.failed"]), (bytes, name) => {
  const tested = name === "invalid-utf8" || name === "embedded-newline"
    ? stubModel("fixture") + line({ type: "result", extra: SLOT }) : stubModel(SLOT) + stubResult;
  return observeStream(stub.parse(transport(packet(bytes, name, stubGood, stubStart + tested))));
}, { crlf: streamSuccess, "invalid-utf8": terminalMissing("non-json-output"), "embedded-newline": terminalMissing("non-json-output", "non-json-output") });

/** A malformed frame is local to one line. A later real terminal, and a valid
 * multibyte delta split over chunks, must still route normally. */
export function recoverClaudeStream(badBytes: Buffer): Promise<Observation> {
  const delta = line({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "ok 🟢 �" } } });
  const malformed = claudeResult(false, SLOT);
  const bytes = packet(badBytes, "invalid-utf8", claudeGood, claudeInit + malformed + delta + claudeResult(false));
  return observeStream(claude.parse(transport(bytes), undefined, { requestedModel: "fixture" }));
}

const cwd = resolve("synthetic-continuity-workspace");
const storeDir = join(cwd, "unused-store");
const providerSessionId = "test-continuity";
const continuityHeader = line({ type: "session", id: providerSessionId, cwd });
const continuityTurn = (role: unknown): string => line({ type: "message", message: { role } });
const continuityGood = Buffer.from(continuityHeader + continuityTurn("assistant"));
const continuityEvidence = { proof: "host-visible-session-store", detail: "1 prior assistant turn(s) in the host-owned session store" };
const fileEffects = ["list", "synthetic.jsonl"];
// Legacy correction proof only: the existing inventory site also needs a
// witness. Inject two synthetic records, not a saved-session specimen or reader.
const piContinuity = witness("readPiSessionFile", continuityGood, unchanged(continuityEvidence, fileEffects),
  refused("no assistant turn", fileEffects), (bytes, name) => {
    const tested = name === "invalid-utf8" ? line({ type: "message", message: { role: "assistant", extra: SLOT } }) : continuityTurn(SLOT);
    const effects: string[] = [];
    try {
      const proof = pi.assertResumable({ providerSessionId, storeDir }, { cwd }, {
        list: path => { assert.equal(path, storeDir); effects.push("list"); return ["synthetic.jsonl"]; },
        read: path => { effects.push(basename(path)); return packet(bytes, name, continuityGood, continuityHeader + tested); },
      });
      return accepted(proof, effects);
    } catch (error) {
      if (!(error instanceof AdapterError && error.code === "E_BACKEND_FAILURE")) throw error;
      if (error.message.includes("has no assistant turn")) return refused("no assistant turn", effects);
      if (error.message.includes("no session in the host-owned store")) return refused("no usable session", effects);
      throw error;
    }
  }, { crlf: unchanged(continuityEvidence, fileEffects), "invalid-utf8": refused("no usable session", fileEffects) });

const quota = (percent: unknown, extra = "diagnostic"): unknown => ({ extra, providers: [{ provider: "claude",
  state: { status: "fresh" }, windows: [{ id: "weekly", percentRemaining: percent }], quotaSemantics: {
    status: "known", effectiveAvailability: [{ scope: "subscription", status: "known", effectivePercentRemaining: percent, runway: { status: "unknown" } }],
  } }] });
const quotaGood = json(quota(42));
const quotaKnown = unchanged({ percent: 42, minutesToReset: null, rejected: false });
const quotaParser = witness("parseQuotaReadout", quotaGood, quotaKnown, refused("percentage unavailable"), (bytes, name) => {
  // The other copy stays valid: raw diagnostic windows must not supply a
  // substitute measurement for a malformed semantic percentage.
  const nested = { providers: [{ provider: "claude", state: { status: "fresh" }, windows: [{ id: "weekly", percentRemaining: 42 }],
    quotaSemantics: { status: "known", effectiveAvailability: [{ scope: "subscription", status: "known", effectivePercentRemaining: SLOT, runway: { status: "unknown" } }] } }] };
  const parsed = parseQuotaReadout(packet(bytes, name, quotaGood, JSON.stringify(name === "invalid-utf8" ? quota(42, SLOT) : nested)), NOW);
  const scope = parsed.readout.providers[0]?.scopes[0];
  if (!scope) {
    assert.deepEqual(parsed.readout.providers, []);
    assert.match(parsed.faults[0] ?? "", /not JSON/);
    return refused("body unreadable");
  }
  if (scope.effectivePercentRemaining === null) {
    assert.match(parsed.faults[0] ?? "", /not a percentage/);
    assert.equal(scope.rejected, false);
    return refused("percentage unavailable");
  }
  assert.deepEqual(parsed.faults, []);
  return accepted({ percent: scope.effectivePercentRemaining, minutesToReset: scope.minutesToReset, rejected: scope.rejected });
}, { crlf: quotaKnown, "invalid-utf8": refused("body unreadable"), "embedded-newline": refused("body unreadable") });

const diagnostic = (percent: unknown, extra = "diagnostic"): unknown => ({ extra,
  providers: [{ provider: "claude", windows: [{ id: "weekly", percentRemaining: percent }] }] });
const diagnosticGood = json(diagnostic(42));
const diagnosticLine = (value: string): string[] => [`provider=claude; window=weekly; remaining=${value}; reset=not measured`];
const diagnosticKnown = unchanged(diagnosticLine("42%"));
const doctor = witness("quotaDiagnostics", diagnosticGood, diagnosticKnown, normalized("not measured", diagnosticLine("not measured")), (bytes, name) => {
  const result = quotaDiagnostics(packet(bytes, name, diagnosticGood, JSON.stringify(name === "invalid-utf8" ? diagnostic(42, SLOT) : diagnostic(SLOT))));
  return result.length === 0 ? refused("no diagnostics from unreadable body") : accepted(result);
}, { crlf: diagnosticKnown, "invalid-utf8": refused("no diagnostics from unreadable body"), "embedded-newline": refused("no diagnostics from unreadable body") });

const questions = { check: { type: "noul", instructions: "Check the synthetic result." } } as const;
const model = "fixture";
const request = (check: unknown, extra = "ignored"): unknown => ({ model, state: "example", questions: { check }, extra });
const requestGood = json(request(questions.check));
const requestKnown = unchanged(questions);
const requestDecoder = witness("parseJevRequestBody", requestGood, requestKnown, refused("invalid question"), (bytes, name) => {
  const template = JSON.stringify(name === "invalid-utf8" ? request(questions.check, SLOT) : request({ ...questions.check, criteria: SLOT }));
  try { return accepted(parseJevRequestBody(packet(bytes, name, requestGood, template))); }
  catch (error) {
    if (!(error instanceof QuestionValidationError)) throw error;
    if (error.message === "Invalid request JSON.") return refused("request unreadable");
    if (error.message.includes('Noul "check" criteria')) return refused("invalid question");
    throw error;
  }
}, { crlf: requestKnown, "invalid-utf8": refused("request unreadable"), "embedded-newline": refused("request unreadable") });

const response = (noul: unknown, extra = "ignored"): unknown => ({ model, usage: { input_tokens: 7, output_tokens: 3 },
  answers: { check: { type: "noul", noul } }, extra });
const responseGood = json(response(0.75));
const sendEffect = JSON.stringify({ model, state: "example", questions });
const responseKnown = unchanged({ answers: { check: { type: "noul", noul: 0.75 } }, usage: { input_tokens: 7, output_tokens: 3 },
  cost: { amount: null, source: "unknown" }, resolvedModel: model }, [sendEffect]);
const responseUnreadable = refused("Invalid response JSON.", [sendEffect]);
const responseDecoder = witness("JevTransport.ask", responseGood, responseKnown, refused("Invalid noul: check", [sendEffect]), async (bytes, name) => {
  const body = packet(bytes, name, responseGood, JSON.stringify(name === "invalid-utf8" ? response(0.75, SLOT) : response(SLOT)));
  const effects: unknown[] = [];
  const jev = new JevTransport({ projectSwitch: "on", env: { [JEV_KEY_ENV]: "synthetic" }, model, rate: null }, async (_url, init) => {
    effects.push(init.body);
    return new Response(Uint8Array.from(body));
  });
  const result = await jev.ask("example", questions);
  if (result.outcome === "contract-error") {
    assert.equal("answers" in result, false);
    assert.equal("usage" in result, false);
    return refused(result.error.message, effects);
  }
  assert.equal(result.outcome, "answered");
  const { answers, usage, cost, resolvedModel } = result;
  return accepted({ answers, usage, cost, resolvedModel }, effects);
}, { crlf: responseKnown, "invalid-utf8": responseUnreadable, "embedded-newline": responseUnreadable });

export async function checkJevWireRevalidation(): Promise<void> {
  const jev = new JevTransport({ projectSwitch: "on", env: { [JEV_KEY_ENV]: "synthetic" }, model }, async () => {
    assert.fail("must not send the malformed serialized question");
  });
  const q = { ...questions.check, toJSON: () => ({ ...questions.check, criteria: null }) };
  await assert.rejects(jev.ask("example", { check: q }), { name: "QuestionValidationError", message: /Noul "check" criteria/ });
}

export const TRANSPORT_WITNESSES: readonly Witness[] = [
  claudeStream, piStream, piContinuity, stubStream, requestDecoder, responseDecoder, doctor, quotaParser,
];
