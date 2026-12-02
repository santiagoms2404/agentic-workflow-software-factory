import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";
import type { InterruptedTurnCheckpoint, TurnCheckpointReference } from "../../../src/contracts/interrupted-turn.ts";
import { InterruptedTurnRefused, continuityDigest } from "../../../src/contracts/interrupted-turn.ts";
import { CONTINUITY_SCHEMA, ContinuityStore, ContinuityStoreUnavailable, InterruptedTurnStore } from "../../../src/execution/continuity-store.ts";
import { decodeLaunchPayload, HandshakeFailed, parseIdentityLine, PayloadInvalid, RegistrationFailed, runLauncherBarrier } from "../../../src/execution/launcher-barrier.ts";
import { assertNoExecutionController } from "../../../src/execution/operation-lease.ts";
import { inspectProtectedPublication } from "../../../src/git/protected-reconcile.ts";
import type { ProtectedCommitIntent } from "../../../src/git/protected-commit.ts";
import type { ProtectedGrant, ProtectedGrantConsumption, ProtectedGrantSubject } from "../../../src/contracts/protected-grant.ts";
import { inspectProtectedCandidate, verifyConsumedProtectedGrant, type ProtectedState } from "../../../src/workflow/protected-grants.ts";
import { provingGroundItemDigest, type ProvingGroundItem } from "../../../src/contracts/proving-ground.ts";
import { bindProveRecipe, PROVING_GROUND_DIR } from "../../../src/workflow/prove/bind.ts";
import { readProvingGroundItem } from "../../../src/workflow/prove/corpus.ts";
import { ProveItemInvalid } from "../../../src/workflow/prove/compile.ts";
import { deliverReviewDiff, type ReviewDeliveryLocation } from "../../../src/workflow/review-diff-delivery.ts";
import { readPlanAuthorInput } from "../../../src/workflow/plan-author-input.ts";
import type { PlanAuthorOutput } from "../../../src/contracts/plan-author-output.ts";
import { PlanAdmissionRefused } from "../../../src/registry/plan-admission.ts";
import { renderPlanDocument } from "../../../src/registry/plan-render.ts";
import { assertRouteDeliversImages, parseRecordedVisualBoundLine, verifyVisualReferences, visualBindingDigest, VisualReferenceRefused } from "../../../src/workflow/visual-references.ts";
import { protectedBlobId } from "../../../src/workflow/protected-files.ts";
import type { VisualReferenceBinding, VisualReferencesBound } from "../../../src/contracts/visual-references.ts";
import { validDesignPlanOutput, validPlanContext } from "../contracts/fixtures.ts";
import { HOSTILE_CASES, MAX_CASE_BYTES, MAX_CONTROL_BYTES, type HostileCase } from "./cases.ts";
import { SHARD_SITES } from "./inventory.ts";
import type { Expectation, Observation, Witness } from "./runner.ts";

const root = resolve("synthetic-run-control");
const sha = "a".repeat(40);
const tip = "b".repeat(40);
const hex = "a".repeat(64);
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const slot = "synthetic-slot";
const accepted = (value: unknown, effects: readonly unknown[] = []): Observation => ({ outcome: "accepted", value, effects });
const unchanged = (value: unknown, effects: readonly unknown[] = []): Extract<Expectation, { outcome: "unchanged" }> => ({ outcome: "unchanged", value, effects });
const normalized = (name: string, value: unknown, effects: readonly unknown[]): Expectation => ({ outcome: "normalized", name, value, effects });
const refused = (reason: string, effects: readonly unknown[] = []): Extract<Observation, { outcome: "refused" }> => ({ outcome: "refused", reason, effects });
type Specimen = HostileCase | "control";

/** Budget H: frame the raw specimen without decoding it. Bound the framed packet too. */
function splice(bytes: Buffer, prefix: string, suffix: string): Buffer {
  const size = Buffer.byteLength(prefix) + bytes.length + Buffer.byteLength(suffix);
  assert.ok(size <= MAX_CASE_BYTES, `framed specimen exceeds budget H (${size} bytes)`);
  return Buffer.concat([Buffer.from(prefix), bytes, Buffer.from(suffix)]);
}

function framed(bytes: Buffer, specimen: Specimen, good: Buffer, nested: unknown, own = false): Buffer {
  assert.ok(good.length <= MAX_CONTROL_BYTES);
  if (specimen === "control") return bytes;
  if (specimen === "crlf") return splice(bytes, good.toString(), "");
  if (own && (specimen === "own-proto" || specimen === "own-constructor")) {
    return splice(bytes.subarray(1, -1), "{", `,${good.toString().slice(1)}`);
  }
  const template = JSON.stringify(nested);
  const marker = JSON.stringify(slot);
  const at = template.indexOf(marker);
  assert.ok(at !== -1 && template.lastIndexOf(marker) === at);
  return splice(bytes, template.slice(0, at), template.slice(at + marker.length));
}

function witness(routine: string, control: unknown, expect: Witness["control"]["expect"], failure: Expectation,
  exercise: Witness["exercise"], overrides: Partial<Record<HostileCase, Expectation>> = {}, boundary = routine): Witness {
  const sites = SHARD_SITES.T03.filter(site => site.split(" :: ")[1] === routine);
  assert.equal(sites.length, 1, routine);
  const cases = Object.fromEntries(HOSTILE_CASES.map(name => [name, overrides[name] ?? failure])) as Record<HostileCase, Expectation>;
  return { boundary, sites, control: { bytes: json(control), expect }, cases, exercise };
}

async function observed(run: () => unknown | Promise<unknown>, classify: (error: unknown) => string | undefined,
  effects: readonly unknown[] = []): Promise<Observation> {
  try { return accepted(await run(), effects); }
  catch (error) {
    const reason = classify(error);
    if (reason === undefined) throw error;
    return refused(reason, effects);
  }
}

const launch = { executable: "/synthetic-executable", argv: ["offer"] };
const launchPayload = witness("decodeLaunchPayload", launch, unchanged(launch), refused("bad-payload"), (bytes, specimen) =>
  observed(() => decodeLaunchPayload(framed(bytes, specimen, json(launch), { ...launch, argv: [slot] }, true).toString("base64url")),
    error => error instanceof PayloadInvalid ? "bad-payload" : undefined), {
  crlf: unchanged(launch), "dot-dot-name": unchanged({ ...launch, argv: ["..name"] }), "empty-string": unchanged({ ...launch, argv: [""] }),
});

const identity = { pid: 13, pgid: 13, startIdentity: "identity", startIdentitySource: "synthetic" };
const noSignal = { termSent: false, killSent: false, survivors: [], terminated: true, skipped: null } as const;
const handshake = witness("parseIdentityLine", identity, unchanged(identity, ["register", "release"]), refused("handshake", ["abandon"]), (bytes, specimen) => {
  const nested = specimen === "unsafe-integer" ? { ...identity, pid: slot } : { ...identity, startIdentity: slot };
  const line = framed(bytes, specimen, json(identity), nested, true);
  const effects: string[] = [];
  return observed(async () => (await runLauncherBarrier({
    settlement: "correction",
    record: { runId: "test", reservationId: "reservation", command: [], cwd: root, edge: null },
    start: async () => ({ identify: async () => parseIdentityLine(line.toString("utf8")),
      release: async () => { effects.push("release"); }, abandon: async () => { effects.push("abandon"); return noSignal; } }),
    register: async () => { effects.push("register"); },
    ledger: { spendOnGo: assert.fail, releaseOnRegistrationFailure: assert.fail },
  })).identity, error => error instanceof RegistrationFailed && error.cause instanceof HandshakeFailed ? "handshake" : undefined, effects);
}, { "json-null": unchanged({ ...identity, startIdentity: null }, ["register", "release"]),
  "dot-dot-name": unchanged({ ...identity, startIdentity: "..name" }, ["register", "release"]), crlf: unchanged(identity, ["register", "release"]) });

const lease = { id: "claim", pid: 13, startIdentity: "identity" };
const leaseCheck = witness("holder", lease, unchanged("clear", ["execution-lease.json", "census"]),
  refused("ambiguous execution lease", ["execution-lease.json"]), (bytes, specimen) => {
    const nested = specimen === "unsafe-integer" ? { ...lease, pid: slot } : { ...lease, startIdentity: slot };
    const effects: string[] = [];
    return observed(async () => {
      await assertNoExecutionController(root, {
        read: async path => { effects.push(basename(path)); return framed(bytes, specimen, json(lease), nested, true); },
        census: () => { effects.push("census"); return []; },
      });
      return "clear";
    }, error => error instanceof Error && error.message === "ambiguous execution lease" ? error.message : undefined, effects);
  }, { "dot-dot-name": unchanged("clear", ["execution-lease.json", "census"]), crlf: unchanged("clear", ["execution-lease.json", "census"]) });

const conversation = { handle: "continuity:builder", phaseId: "builder", adapter: "fixture", provider: "fixture",
  model: "fixture", providerSessionId: "synthetic-id", storeDir: null, openedAt: "2026-12-02T00:00:00Z", turns: 1 };
const mirror = (entry: unknown) => ({ schema: CONTINUITY_SCHEMA, records: { [conversation.handle]: entry } });
const mirrorRead = ["continuity.json"];
const reference = { providerSessionId: conversation.providerSessionId, storeDir: null };
const continuity = witness("ContinuityStore.load", mirror(conversation), unchanged(reference, mirrorRead), refused("mirror", mirrorRead), (bytes, specimen) => {
  const entry = specimen === "unsafe-integer" ? { ...conversation, turns: slot } : { ...conversation, providerSessionId: slot };
  const effects: string[] = [];
  const store = new ContinuityStore({ path: join(root, "continuity.json"), readMirror: async path => {
    effects.push(basename(path));
    return framed(bytes, specimen, json(mirror(conversation)), mirror(entry), true);
  } });
  return observed(async () => {
    try { await store.load(); }
    catch (error) { assert.deepEqual(store.locators(), []); throw error; }
    store.assertCorrectable(conversation.handle, conversation);
    return store.ref(conversation.handle);
  }, error => error instanceof ContinuityStoreUnavailable ? "mirror" : undefined, effects);
}, { "dot-dot-name": unchanged({ ...reference, providerSessionId: "..name" }, mirrorRead), crlf: unchanged(reference, mirrorRead) });

const checkpoint: InterruptedTurnCheckpoint = {
  schema: "awsf.interrupted-turn-checkpoint/v1", generation: 1, priorDigest: null, continuityHandle: "continuity:b",
  binding: { interruptedTurnEnabled: true, taskSessionId: "s", workflowId: "w", phaseKey: "b", phaseOrdinal: 1,
    correctionRound: 0, logicalTurnId: "t", originOperationId: "o", originAuthorizationId: "a", originReservationId: "r",
    originalLaunchKind: "agent-phase", originalRequestDigest: hex, originalPromptBundleDigest: hex, compiledRecipeDigest: hex,
    originalTurnInputDigest: hex, effectiveInputDigest: hex, ownerAmendmentDigest: null, configDigest: hex, routeAndExecutableDigest: hex,
    toolsAndSandboxDigest: hex, protectedGrantGeneration: null, adapterId: "a", provider: "p", model: "m", effort: "e",
    role: "b", lifecycle: "RUNNING", candidateSha: null, reviewContextDigest: null, preWriteHeadSha: sha, permissionBaselineDigest: hex },
  providerIdentity: { conversationId: null, requestId: null, acceptance: "not-sent", checkpointLineage: null },
  output: { text: "", digest: hash(""), acceptedBytes: 0, cursor: null, toolIdMap: [], nextSequence: 1 },
  tools: [], worktreeContentDigest: hex, indexDigest: hex, providerAcknowledgementFrontier: null, completed: false, terminalResultDigest: null,
};
const checkpointRead = ["generation:1"];
const interrupted = witness("InterruptedTurnStore.read", checkpoint, unchanged(checkpoint, checkpointRead), refused("checkpoint-invalid", checkpointRead),
  (bytes, specimen) => {
    const nested = specimen === "unsafe-integer" ? { ...checkpoint, output: { ...checkpoint.output, nextSequence: slot } }
      : { ...checkpoint, binding: { ...checkpoint.binding, logicalTurnId: slot } };
    const packet = framed(bytes, specimen, json(checkpoint), nested, true);
    const binding = specimen === "dot-dot-name" ? { ...checkpoint.binding, logicalTurnId: "..name" } : checkpoint.binding;
    const ref: TurnCheckpointReference = { schema: "awsf.turn-checkpoint-ref/v1", logicalTurnId: binding.logicalTurnId,
      bindingDigest: continuityDigest(binding), digest: hash(packet), generation: 1 };
    const effects: string[] = [];
    const store = new InterruptedTurnStore(root, async (_root, directory, generation) => {
      assert.equal(directory, join(root, hash(binding.logicalTurnId)));
      effects.push(`generation:${generation}`);
      return packet;
    });
    return observed(() => store.read(ref), error => error instanceof InterruptedTurnRefused ? error.code : undefined, effects);
  }, { crlf: unchanged(checkpoint, checkpointRead), "dot-dot-name": unchanged({ ...checkpoint, binding: { ...checkpoint.binding, logicalTurnId: "..name" } }, checkpointRead) });

const policy = { profile: "managed-worker", tools: ["read"], writes: ["core/**"], protectedPaths: ["core/owned.ts"] };
const snapshot = (path: unknown) => ({ policy: { protected_paths: [path] },
  agents: [{ name: "builder", writes: policy.writes, tools: { profile: policy.profile, allow: policy.tools } }] });
const subject: ProtectedGrantSubject = { project: "synthetic", taskId: "task", sessionId: "session", attempt: 1, repository: root,
  commonGitDir: join(root, ".git"), worktree: root, worktreeGitDir: join(root, ".git"), roots: [], integrationBaseSha: sha,
  preWriteHeadSha: sha, phaseKey: "builder", phaseOrdinal: 1, bindingDigest: hex };
const grant: ProtectedGrant = { schema: "awsf.protected-grant/v1", id: "grant", generationId: "generation", subject,
  files: [], anchorRevision: 1, reason: "synthetic", confirmedAt: "2026-12-02", digest: hex };
const consumption: ProtectedGrantConsumption = { id: "consumption", grantId: grant.id, grantDigest: hex, generationId: grant.generationId,
  operationId: "operation", reservationId: "reservation", phaseKey: subject.phaseKey, phaseOrdinal: 1 };
const intent: ProtectedCommitIntent = { binding: { schema: "awsf.protected-candidate-binding/v1", id: "binding", grantId: grant.id,
  grantDigest: hex, consumptionId: consumption.id, generationId: grant.generationId, operationId: consumption.operationId,
  phaseKey: subject.phaseKey, phaseOrdinal: 1, parentSha: sha, treeSha: sha, candidateSha: tip,
  deltas: [], sandboxBadge: "os-enforced", createdAt: "2026-12-02", digest: hex },
  beforeIndexDigest: hash("index"), stagedIndexDigest: hash("staged index") };
function protectedState(bytes: Buffer, specimen: Specimen, active: boolean): ProtectedState {
  // State is already reconstructed by the caller; the JSON text is the nested untrusted field.
  const status = { configSnapshotJson: framed(bytes, specimen, json(snapshot(policy.protectedPaths[0])), snapshot(slot), true).toString(),
    baseSha: sha, worktree: root, activeOperation: consumption.operationId, budget: { callsReserved: 1 } } as ProtectedState["status"];
  return { status, records: [], grants: [grant], consumptions: active ? [consumption] : [], bindings: [], intents: [], witnesses: [] };
}
const snapshotError = (error: unknown) => error instanceof SyntaxError || (error instanceof Error && error.message === "invalid protected configuration snapshot")
  ? "snapshot" : undefined;
const gitValue = (stdout: string) => ({ status: 0, stdout, stderr: "", error: null });
const grantPolicy = witness("verifyConsumedProtectedGrant", snapshot(policy.protectedPaths[0]), unchanged(policy, ["read-state", "verify-baseline"]),
  refused("snapshot", ["read-state"]), (bytes, specimen) => {
    const effects: string[] = [];
    return observed(async () => (await verifyConsumedProtectedGrant({ attemptDir: root, subject, operationId: consumption.operationId,
      reservationId: consumption.reservationId }, {
      readState: () => { effects.push("read-state"); return protectedState(bytes, specimen, true); },
      verifyBaseline: exact => { assert.equal(exact, grant); effects.push("verify-baseline"); },
    })).policy, snapshotError, effects);
  }, { crlf: unchanged(policy, ["read-state", "verify-baseline"]),
    "dot-dot-name": unchanged({ ...policy, protectedPaths: ["..name"] }, ["read-state", "verify-baseline"]) });
const candidate = witness("inspectProtectedCandidate", snapshot(policy.protectedPaths[0]), unchanged([], ["read-state", "diff"]),
  refused("snapshot", ["read-state"]), (bytes, specimen) => {
    const effects: string[] = [];
    return observed(() => inspectProtectedCandidate(root, tip, undefined, {
      readState: () => { effects.push("read-state"); return protectedState(bytes, specimen, false); },
      git: () => argv => { effects.push(argv[0]!); assert.equal(argv[0], "diff"); return gitValue(""); },
    }).deltas, snapshotError, effects);
  }, { crlf: unchanged([], ["read-state", "diff"]), "dot-dot-name": unchanged([], ["read-state", "diff"]) });

const unpublished = { outcome: "unpublished", candidateSha: tip };
const publicationEffects = ["context", "cat-file", "rev-list", "rev-parse", "diff", "rev-parse", "read-index"];
const publication = witness("inspectProtectedPublication", snapshot(policy.protectedPaths[0]), unchanged(unpublished, publicationEffects),
  refused("invalid protected configuration snapshot"), (bytes, specimen) => {
    const effects: string[] = [];
    const result = inspectProtectedPublication(protectedState(bytes, specimen, true), intent, {
      context: () => { effects.push("context"); return { binding: intent.binding, grant, consumption, root, indexPath: join(root, "index") }; },
      git: () => argv => {
        effects.push(argv[0]!);
        switch (argv[0]) {
          case "rev-list": return gitValue(`${tip} ${sha}`);
          case "rev-parse": return gitValue(sha);
          case "cat-file": case "diff": return gitValue("");
          default: return assert.fail("unexpected Git effect");
        }
      },
      readIndex: () => { effects.push("read-index"); return Buffer.from("index"); },
    });
    return result.outcome === "refused" ? refused(result.reason, effects) : accepted(result, effects);
  }, { crlf: unchanged(unpublished, publicationEffects), "dot-dot-name": unchanged(unpublished, publicationEffects) });

const plan = validDesignPlanOutput();
const author: PlanAuthorOutput = { schema: "awsf.plan-author-output/v1", producerStatus: "success", stem: "synthetic-plan",
  summary: "Synthetic author control", artifacts: [], notesForNextPhase: "", runtimeFiles: { plan: "plan.html", buildPrompts: "build-prompts.md", tickets: "tickets.json" } };
const planDocs = renderPlanDocument({ stem: author.stem, plan, identifierSet: validPlanContext().identifierSet });
const tickets = plan.steps.map(step => ({ id: step.id, title: step.title, milestone: step.milestone, depends_on: step.dependsOn, serves: step.serves }));
const authorRead = ["check-root", "tickets.json"];
const authorSuccess = [...authorRead, "plan.html", "build-prompts.md"];
const planInput = witness("readPlanAuthorInput", tickets, unchanged(tickets, authorSuccess), refused("plan-input", authorSuccess), (bytes, specimen) => {
  const effects: string[] = [];
  const rows = [{ ...tickets[0], title: slot }, ...tickets.slice(1)];
  const raw = framed(bytes, specimen, json(tickets), rows);
  return observed(() => readPlanAuthorInput(root, author, {
    assertRoot: path => { assert.equal(path, root); effects.push("check-root"); },
    read: (_runtime, name) => {
      effects.push(name);
      if (name === "tickets.json") return raw;
      const file = name === "plan.html" ? "html" : "md";
      return Buffer.from(planDocs.get(file === "html" ? `specs/${author.stem}.html` : `specs/${author.stem}-build-prompts.md`)!);
    },
  }).tickets, error => error instanceof PlanAdmissionRefused ? "plan-input" : undefined, effects);
}, { crlf: unchanged(tickets, authorSuccess), "own-proto": refused("plan-input", authorRead),
  "own-constructor": refused("plan-input", authorRead), "split-surrogate": refused("plan-input", authorRead),
  "invalid-utf8": refused("plan-input", authorRead), "embedded-newline": refused("plan-input", authorRead), "unsafe-integer": refused("plan-input", authorRead) });

const item: ProvingGroundItem = { schema: "awsf.proving-ground-item/v1", id: "synthetic-item", kind: "build",
  taskClass: "bounded-feature", role: "builder", baseSha: sha, request: "A synthetic change", gates: ["test"], acceptance: ["A result"] };
const itemName = `${item.id}.json`;
const itemCase = (bytes: Buffer, specimen: Specimen) => framed(bytes, specimen, json(item), { ...item, request: slot }, true);
const invalidItem = (error: unknown) => error instanceof ProveItemInvalid ? "item-invalid" : undefined;
const recipeValue = (value: ProvingGroundItem) => ({ itemId: value.id, itemDigest: provingGroundItemDigest(value, null) });
const dotItem = { ...item, request: "..name" };
const bind = witness("bindProveRecipe", item, unchanged(recipeValue(item), [itemName, "ls-tree"]), refused("item-invalid", [itemName]), (bytes, specimen) => {
  const effects: string[] = [];
  const value = specimen === "dot-dot-name" ? dotItem : item;
  return observed(async () => {
    const recipe = await bindProveRecipe({ repository: root, request: value.request, replay: { ...recipeValue(value), repetition: 1,
      order: 1, baseSha: sha, arm: "claude/anthropic/claude:opus@high" } }, { prompts: { builder: "", reviewer: "" }, gates: ["test"] }, {
      read: async path => { assert.equal(path, join(root, PROVING_GROUND_DIR, itemName)); effects.push(basename(path)); return itemCase(bytes, specimen); },
      git: () => argv => { assert.equal(argv[0], "ls-tree"); effects.push(argv[0]); return gitValue(""); },
    });
    return { itemId: recipe.itemId, itemDigest: recipe.itemDigest };
  }, invalidItem, effects);
}, { crlf: unchanged(recipeValue(item), [itemName, "ls-tree"]), "dot-dot-name": unchanged(recipeValue(dotItem), [itemName, "ls-tree"]) });
const corpus = witness("readProvingGroundItem", item, unchanged(item, [itemName]), refused("item-invalid", [itemName]), (bytes, specimen) => {
  const effects: string[] = [];
  return observed(() => readProvingGroundItem(root, item.id, {
    exists: path => { assert.equal(path, join(root, PROVING_GROUND_DIR, itemName)); return true; },
    read: path => { effects.push(basename(path)); return itemCase(bytes, specimen); },
  }), invalidItem, effects);
}, { crlf: unchanged(item, [itemName]), "dot-dot-name": unchanged(dotItem, [itemName]) });

const diff = "synthetic diff";
const sections = [{ path: "core/file.ts", text: diff }];
const diffIndex = { schema: "awsf.review-diff-index/v1", diffSha256: hash(diff), token: hex,
  files: [{ path: sections[0]!.path, file: "000001.diff", bytes: Buffer.byteLength(diff), inlineOmitted: false, inlineTruncated: false }] };
const deliveryEffects = ["directory", "write:000001.diff", "read:index.json", "write:index.json", "list"];
const fresh = { ...diffIndex, token: "b".repeat(64) };
const review = witness("deliverReviewDiff", diffIndex, unchanged(diffIndex, deliveryEffects),
  normalized("fresh index from host diff, not retained data", fresh, [...deliveryEffects.slice(0, 3), "mint", ...deliveryEffects.slice(3)]),
  async (bytes, specimen) => {
    const location: ReviewDeliveryLocation = { attemptDir: root, worktree: root, repository: root, stateRoot: root, runId: "run" };
    const effects: string[] = [];
    let written = "";
    const nested = { ...diffIndex, files: [{ ...diffIndex.files[0], bytes: slot }] };
    const result = await deliverReviewDiff(location, diff, sections, [], [], {
      directory: async actual => { assert.equal(actual, location); effects.push("directory"); return root; },
      read: async path => { effects.push(`read:${basename(path)}`); return framed(bytes, specimen, json(diffIndex), nested, true); },
      write: async (path, text) => { effects.push(`write:${basename(path)}`); if (basename(path) === "index.json") written = text; else assert.equal(text, diff); },
      list: async () => { effects.push("list"); return ["index.json", "000001.diff"]; },
      token: () => { effects.push("mint"); return fresh.token; },
    });
    assert.equal(result.indexSha256, hash(written));
    return accepted(JSON.parse(written), effects);
  }, { crlf: unchanged(diffIndex, deliveryEffects) });

const settings = { images: { blockImages: false } };
const settingsRead = ["settings.json"];
const visualCode = (error: unknown) => error instanceof VisualReferenceRefused ? error.code : undefined;
const route = witness("assertRouteDeliversImages", settings, unchanged("image route", settingsRead), refused("route-images-blocked", settingsRead), (bytes, specimen) => {
  const effects: string[] = [];
  return observed(async () => {
    await assertRouteDeliversImages("pi-codex", { home: undefined, cwd: root }, async path => {
      assert.equal(path, join(root, ".pi", "settings.json")); effects.push(basename(path));
      return framed(bytes, specimen, json(settings), { images: { blockImages: slot } }, true);
    });
    return "image route";
  }, visualCode, effects);
}, { crlf: unchanged("image route", settingsRead) });

const binding: VisualReferenceBinding = { schema: "awsf.visual-reference-binding/v1", root, index: "frames.json", digests: "digests.json",
  selection: { frames: ["stage"] }, phases: ["builder"] };
const frame = { id: "stage", sha256: hash("pixels"), mediaType: "image/png", bytes: 6, width: 1, height: 1 } as const;
const index = { version: 1, frames: [{ id: frame.id, image: "stage.png" }] };
const bound = (indexBytes: Buffer): VisualReferencesBound => ({ schema: "awsf.visual-references-bound/v1", bindingDigest: visualBindingDigest(binding),
  indexSha256: hash(indexBytes), indexCommit: sha, selection: binding.selection, phases: binding.phases, frames: [frame] });
const digests = (indexBytes: Buffer) => ({ indexSha256: hash(indexBytes), images: { [frame.id]: frame.sha256 } });
const visualEffects = ["resolve-root", "frames.json", "committed-blob", "commit", "digests.json"];
const frameEffects = (path: string) => [...visualEffects, path];

function visualFiles(kind: "index" | "digests"): Witness {
  const isIndex = kind === "index";
  const success = unchanged([frame], frameEffects("stage.png"));
  const failure = isIndex ? refused("index-invalid", visualEffects.slice(0, 4)) : refused("digests-invalid", visualEffects);
  return witness("parseJson", isIndex ? index : digests(json(index)), success, failure, (bytes, specimen) => {
    const effects: string[] = [];
    const indexBytes = isIndex ? framed(bytes, specimen, json(index), { ...index, frames: [{ id: frame.id, image: slot }] }, true) : json(index);
    const digestsObj = digests(indexBytes);
    const digestsBytes = isIndex ? json(digestsObj) : framed(bytes, specimen, json(digestsObj), { ...digestsObj, images: { [frame.id]: slot } }, true);
    return observed(async () => {
      const result = await verifyVisualReferences(binding, { agentPhases: ["builder"], planRef: null, previousBound: bound(json(index)),
        resolveRoot: async path => { effects.push("resolve-root"); return path; },
        git: () => argv => {
          assert.equal(argv[0], "rev-parse");
          const blob = argv.includes("--quiet"); effects.push(blob ? "committed-blob" : "commit");
          return gitValue(blob ? protectedBlobId(indexBytes) : sha);
        },
        read: async (_root, path) => {
          effects.push(path);
          if (path === binding.index) return indexBytes;
          if (path === binding.digests) return digestsBytes;
          assert.ok(path === "stage.png" || path === "..name");
          return Buffer.from("pixels");
        },
      });
      assert.equal(result.bound.indexSha256, hash(indexBytes));
      assert.deepEqual(result.images.get(frame.id), Buffer.from("pixels"));
      return result.bound.frames;
    }, visualCode, effects);
  }, { crlf: success, ...(isIndex ? { "dot-dot-name": unchanged([frame], frameEffects("..name")),
    "split-surrogate": refused("path-escape", visualEffects) } : {}) }, `visual ${kind} JSON`);
}

const recorded = (facts: unknown) => ({ event: { evidence: { type: "visual-references-bound", bound: facts } } });
const facts = bound(json(index));
const recordedBound = witness("parseRecordedVisualBoundLine", recorded(facts), unchanged(facts), refused("binding-invalid"), (bytes, specimen) => {
  const nested = { ...facts, frames: [{ ...frame, width: slot }] };
  return observed(() => parseRecordedVisualBoundLine(framed(bytes, specimen, json(recorded(facts)), recorded(nested), true).toString("utf8")), visualCode);
}, { crlf: unchanged(facts) });

export const RUN_CONTROL_WITNESSES: readonly Witness[] = [continuity, interrupted, launchPayload, handshake, leaseCheck,
  publication, planInput, candidate, grantPolicy, bind, corpus, review, route, visualFiles("index"), visualFiles("digests"), recordedBound];
