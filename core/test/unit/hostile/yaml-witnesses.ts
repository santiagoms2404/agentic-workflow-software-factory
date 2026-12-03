import assert from "node:assert/strict";
import { stringify, YAMLParseError } from "yaml";
import { ClosureTreeError, ticketFrontmatter, treeText } from "../../../src/closure/tree.ts";
import { buildMinimalConfig } from "../../../src/config/init-template.ts";
import { ConfigError, loadConfig } from "../../../src/config/load.ts";
import { sealShiftManifest } from "../../../src/contracts/shift-selection-record.ts";
import { ticketFileDigest } from "../../../src/persistence/plan-ticket-body.ts";
import { parsePlanTicketData } from "../../../src/persistence/plan-tickets.ts";
import { parseStoredTicket } from "../../../src/persistence/ticket-store.ts";
import { parseRegisteredTicket } from "../../../src/planning/evidence.ts";
import { CatalogError, loadCatalog } from "../../../src/registry/catalog.ts";
import { ContractProjectionError, loadContractProjection } from "../../../src/registry/contracts.ts";
import { loadPlacement, PlacementError } from "../../../src/registry/placement.ts";
import { compileShift, ShiftTicketUnreadable, type ShiftBriefPhase } from "../../../src/workflow/shift/compile.ts";
import { parseVisualBinding, VisualReferenceRefused } from "../../../src/workflow/visual-references.ts";
import { HOSTILE_CASES, MAX_CASE_BYTES, MAX_CONTROL_BYTES, type HostileCase } from "./cases.ts";
import { SHARD_SITES } from "./inventory.ts";
import type { Expectation, Observation, Witness } from "./runner.ts";

const slot = "synthetic-yaml-slot";
const path = "synthetic/T02.md";
const utf8Error = "persistence record is not valid UTF-8";
const refused = (reason: string): Extract<Observation, { outcome: "refused" }> => ({ outcome: "refused", reason, effects: [] });
const accepted = (value: unknown): Observation => ({ outcome: "accepted", value, effects: [] });
const unchanged = (value: unknown): Witness["control"]["expect"] => ({ outcome: "unchanged", value, effects: [] });
const normalized = (name: string, value: unknown): Expectation => ({ outcome: "normalized", name, value, effects: [] });
const invalidUtf8 = refused(utf8Error);
const badQuote = refused("YAML:MISSING_CHAR");

export const promptText = "First instruction.\n  Keep this indentation.  ";
export const promptBlock = `\`\`\`\n${promptText}\n\`\`\``;
export const planBody = `## Handoff\n\nSynthetic note.\n\n## Build prompt\n\n${promptBlock}\n`;
const front = (yaml: string, body = planBody): string => `---\n${yaml}---\n${body}`;

/** Budget H: check the final document size before building an input buffer. */
function frame(limit: number, ...parts: (string | Buffer)[]): Buffer {
  const size = parts.reduce((n, part) => n + (typeof part === "string" ? Buffer.byteLength(part) : part.length), 0);
  assert.ok(size <= limit, "framed YAML unavailable (over byte budget H)");
  return Buffer.concat(parts.map(part => typeof part === "string" ? Buffer.from(part) : part), size);
}

function field(template: string, value: Buffer, limit: number): Buffer {
  const at = template.indexOf(slot);
  assert.ok(at >= 0 && at === template.lastIndexOf(slot), "one field per YAML specimen");
  return frame(limit, template.slice(0, at), value, template.slice(at + slot.length));
}

type Exercise = (document: Buffer) => Observation;
function witness(index: number, boundary: string, template: string, good: string, expected: Witness["control"]["expect"],
  fallback: Expectation, cases: Partial<Record<HostileCase, Expectation>>, exercise: Exercise,
  alternateFields: Partial<Record<HostileCase, string>> = {}): Witness {
  const control = field(template, Buffer.from(good), MAX_CONTROL_BYTES);
  return {
    boundary, sites: [SHARD_SITES.T07[index]!], control: { bytes: control, expect: expected },
    cases: Object.fromEntries(HOSTILE_CASES.map(name => [name, cases[name] ?? (name === "crlf" ? expected : fallback)])) as Record<HostileCase, Expectation>,
    exercise: (bytes, name) => {
      if (name === "control") return exercise(bytes);
      if (name === "crlf") {
        let lines = 0;
        for (const byte of control) if (byte === 0x0a) lines++;
        assert.ok(control.length + lines * (bytes.length - 1) <= MAX_CASE_BYTES, "CRLF YAML unavailable (over byte budget H)");
        return exercise(Buffer.from(control.toString("utf8").replaceAll("\n", bytes.toString("ascii"))));
      }
      return exercise(field(alternateFields[name] ?? template, bytes, MAX_CASE_BYTES));
    },
  };
}

function loader<T>(parse: (bytes: Buffer) => T): Exercise {
  return bytes => {
    try { return accepted(parse(bytes)); }
    catch (error) {
      if (error instanceof YAMLParseError) return refused(`YAML:${error.code}`);
      if (error instanceof SyntaxError && error.message === utf8Error) return invalidUtf8;
      if (error instanceof ConfigError || error instanceof CatalogError || error instanceof ContractProjectionError || error instanceof PlacementError) {
        return refused(error.code);
      }
      if (error instanceof VisualReferenceRefused && error.code === "binding-invalid") {
        if (error.message === `visual references refused (binding-invalid): the binding does not parse: ${utf8Error}`) return invalidUtf8;
        if (error.message.includes("the binding does not parse: Missing closing")) return badQuote;
        if (error.message.includes("the binding does not parse: Map keys must be unique")) return refused("YAML:DUPLICATE_KEY");
        if (error.message.includes("the binding does not match awsf.visual-reference-binding/v1")) return refused("binding schema");
      }
      throw error;
    }
  };
}

const ownKey = (key: string): object => Object.defineProperty({}, key, { value: { marker: true }, enumerable: true });
const details = (annotation: unknown) => ({ fields: { state: "todo", details: { annotation } }, body: planBody, state: "todo" });
const closure = witness(0, "closure ticket frontmatter", front(`state: 'todo' # keep this comment\ndetails:\n  annotation: ${slot}\n`),
  "'example'", unchanged(details("example")), refused("invalid YAML frontmatter"), {
    "json-null": unchanged(details(null)), "own-proto": unchanged(details(ownKey("__proto__"))),
    "own-constructor": unchanged(details(ownKey("constructor"))), "dot-dot-name": unchanged(details("..name")),
    "split-surrogate": unchanged(details("\ud83d")), "empty-string": unchanged(details("")),
    "invalid-utf8": refused("invalid UTF-8"), crlf: refused("missing frontmatter block"),
    "unsafe-integer": normalized("YAML number rounding in ignored metadata", details(9007199254740992)),
  }, bytes => {
    try {
      const text = treeText(new Map([[path, bytes]]), path);
      const { stateStart, stateEnd, ...result } = ticketFrontmatter(text, path);
      assert.equal(text.slice(stateStart - 1, stateEnd + 1), "'todo'");
      assert.equal(Object.getPrototypeOf(result.fields.details), Object.prototype);
      return accepted(result);
    } catch (error) {
      if (error instanceof ClosureTreeError && error.path === path) return refused(error.message.slice(path.length + 2));
      throw error;
    }
  });

const baseConfig = buildMinimalConfig("synthetic");
const configDoc = (value: string) => ({ ...baseConfig, runtime: { ...baseConfig.runtime, seed_paths: [value] } });
const config = witness(1, "effective configuration YAML", stringify(configDoc(slot)), "'seed'", unchanged(configDoc("seed")),
  refused("E_CONFIG_SCHEMA"), {
    "dot-dot-name": unchanged(configDoc("..name")), "split-surrogate": unchanged(configDoc("\ud83d")),
    "empty-string": refused("E_CONFIG_SCHEMA"), "embedded-newline": badQuote, "invalid-utf8": invalidUtf8,
  }, loader(loadConfig));

const shiftConfig = { prompts: { builder: "synthetic build", reviewer: "synthetic review" } };
export const syntheticManifest = (bytes: Buffer) => sealShiftManifest({ plan: "synthetic", milestones: ["M1"],
  tickets: [{ id: "T02", path, digest: ticketFileDigest(bytes) }] });
const brief = (title: string) => ({ summary: `T02: ${title}`, goals: [promptText], notes: "Handoff for T02, written after its build prompt. Where the two disagree, this wins:\n\nSynthetic note." });
const identity = witness(2, "shift ticket identity YAML", front(`id: T02\ntitle: ${slot}\n`), "'Example title'",
  unchanged(brief("Example title")), refused("ticket T02 cannot be compiled: its frontmatter is missing or invalid"), {
    "dot-dot-name": unchanged(brief("..name")), "split-surrogate": unchanged(brief("\ud83d")),
    "invalid-utf8": refused("ticket T02 cannot be compiled: its bytes are not valid UTF-8"),
    crlf: refused("ticket T02 cannot be compiled: its frontmatter is missing or invalid"),
  }, bytes => {
    try {
      const recipe = compileShift(syntheticManifest(bytes), new Map([["T02", bytes]]), shiftConfig);
      const { summary, goals, notesForNextPhase } = (recipe.phases[0] as ShiftBriefPhase).intent;
      return accepted({ summary, goals, notes: notesForNextPhase });
    } catch (error) {
      if (error instanceof ShiftTicketUnreadable && error.ticket === "T02") return refused(error.message);
      throw error;
    }
  });

const planFields = { id: "T02", title: "Example title", milestone: "M1", state: "todo", depends_on: ["T01"] } as const;
const planTemplate = `id: T02\ntitle: 'Example title'\nmilestone: M1\nstate: "todo" # keep as written\ndepends_on:\n  - ${slot}\n`;
export const planControl = front(planTemplate.replace(slot, "'T01'"));
const invalidTitle = { "invalid-utf8": planControl.replace("'Example title'", slot) };
const invalidPlan = refused("invalid plan ticket frontmatter");
const plan = witness(3, "plan ticket listing YAML", front(planTemplate), "'T01'", unchanged(planFields), invalidPlan,
  { crlf: invalidPlan }, bytes => {
    const parsed = parsePlanTicketData(bytes);
    return parsed === null ? invalidPlan : accepted(parsed);
  }, invalidTitle);

const lightBaseline = { ...planFields, tier: 0, workflow: "intake", outcome: "one outcome", context: [], acceptance: [], non_goals: [] };
const lightTemplate = front(planTemplate + "tier: 0\nworkflow: 'intake'\noutcome: one outcome\ncontext: []\nacceptance: []\nnon_goals: []\n", "Synthetic intake body.\n");
const light = witness(4, "flat ticket store YAML", lightTemplate, "'T01'", unchanged({ frontmatter: lightBaseline, ticket: lightBaseline,
  body: "Synthetic intake body.\n" }), refused("/depends_on/0: invalid dependency"), {
  "embedded-newline": badQuote, "invalid-utf8": refused("ticket is not valid UTF-8"),
  crlf: unchanged({ frontmatter: lightBaseline, ticket: lightBaseline, body: "Synthetic intake body.\r\n" }),
}, bytes => {
  const { frontmatter, ticket, body, violations } = parseStoredTicket(bytes, path);
  if (ticket !== null) {
    assert.deepEqual(violations, []);
    return accepted({ frontmatter, ticket, body });
  }
  const first = violations[0];
  if (first?.path === "/depends_on/0") return refused("/depends_on/0: invalid dependency");
  if (first?.message.startsWith('Missing closing "quote')) return badQuote;
  if (first?.message.startsWith("Map keys must be unique")) return refused("YAML:DUPLICATE_KEY");
  assert.deepEqual(violations, [{ path: "/", message: "ticket is not valid UTF-8" }]);
  assert.equal(frontmatter, null);
  assert.equal(body, "");
  return refused(first!.message);
}, { "invalid-utf8": lightTemplate.replace(slot, "'T01'").replace("'Example title'", slot) });

const evidence = (dependency: unknown) => ({ ticket: { ...planFields, depends_on: [dependency] }, body: planBody });
const registered = witness(5, "planning registered ticket YAML", front(planTemplate), "'T01'", unchanged(evidence("T01")), badQuote, {
  "json-null": unchanged(evidence(null)), "own-proto": unchanged(evidence(ownKey("__proto__"))),
  "own-constructor": unchanged(evidence(ownKey("constructor"))), "dot-dot-name": unchanged(evidence("..name")),
  "split-surrogate": unchanged(evidence("\ud83d")), "empty-string": unchanged(evidence("")),
  "invalid-utf8": invalidUtf8, crlf: refused("registered ticket or task missing"),
  "unsafe-integer": normalized("YAML number rounding before the agreement checks", evidence(9007199254740992)),
}, bytes => {
  try { return loader(parseRegisteredTicket)(bytes); }
  catch (error) {
    if (error instanceof Error && error.message === "registered ticket or task missing") return refused(error.message);
    throw error;
  }
});

const catalogDoc = (root: string) => ({ version: "awsf.project/v1", project: { slug: "synthetic" },
  repositories: { example: { role: "plan", default_branch: "main" } }, plans: { root, format: "awsf-plan-html/v1" } });
const catalog = witness(6, "project catalog YAML", stringify(catalogDoc(slot)), "'documents'", unchanged(catalogDoc("documents")),
  refused("E_CATALOG_SCHEMA"), { "dot-dot-name": unchanged(catalogDoc("..name")), "split-surrogate": unchanged(catalogDoc("\ud83d")),
    "embedded-newline": badQuote, "invalid-utf8": invalidUtf8 }, loader(loadCatalog));

const projectionDoc = (file: string) => ({ version: "awsf.contracts/v1", contracts: [{ id: "example", role: "produces", path: file, digest: `sha256:${"c".repeat(64)}` }] });
const projection = witness(7, "contract projection YAML", stringify(projectionDoc(slot)), "'example.json'", unchanged(projectionDoc("example.json")),
  refused("E_CONTRACT_PROJECTION_SCHEMA"), { "dot-dot-name": unchanged(projectionDoc("..name")), "split-surrogate": unchanged(projectionDoc("\ud83d")),
    "embedded-newline": badQuote, "invalid-utf8": invalidUtf8 }, loader(loadContractProjection));

const placementDoc = (file: string) => ({ version: "awsf.placement/v1", project: "synthetic", repositories: { example: { path: file } } });
const placement = witness(8, "local placement YAML", stringify(placementDoc(slot)), "'/synthetic/example'", unchanged(placementDoc("/synthetic/example")),
  refused("E_PLACEMENT_SCHEMA"), { "dot-dot-name": refused("E_PLACEMENT_RELATIVE_PATH"), "split-surrogate": refused("E_PLACEMENT_RELATIVE_PATH"),
    "embedded-newline": badQuote, "invalid-utf8": invalidUtf8 }, loader(loadPlacement));

const bindingDoc = (frameId: string, index = "..name/index.json") => ({ schema: "awsf.visual-reference-binding/v1", root: "/synthetic/visuals",
  index, digests: "digests.json", selection: { frames: [frameId] }, phases: ["review"] });
const visual = witness(9, "visual reference binding YAML", stringify(bindingDoc(slot)), "'frame-1'", unchanged(bindingDoc("frame-1")),
  refused("binding schema"), { "embedded-newline": badQuote, "invalid-utf8": invalidUtf8 }, loader(parseVisualBinding),
  { "invalid-utf8": stringify(bindingDoc("frame-1", slot)) });

export const YAML_WITNESSES: readonly Witness[] = [closure, config, identity, plan, light, registered, catalog, projection, placement, visual];
