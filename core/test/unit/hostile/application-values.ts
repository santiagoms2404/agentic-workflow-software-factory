import assert from "node:assert/strict";
import { stringify } from "yaml";
import { assertNewShiftSelection } from "../../../src/cli/commands/new.ts";
import { buildMinimalConfig, InvalidProjectSlugError } from "../../../src/config/init-template.ts";
import { loadConfig } from "../../../src/config/load.ts";
import { sealShiftManifest, type ShiftManifest } from "../../../src/contracts/shift-selection-record.ts";
import { classifyShiftTaskSource, shiftTaskClasses } from "../../../src/metrics/task-class.ts";
import { eventValue, narrativeValue, proposalValue, referenceValue } from "../../../src/planning/schema.ts";
import { loadCatalog } from "../../../src/registry/catalog.ts";
import { loadContractProjection } from "../../../src/registry/contracts.ts";
import { loadPlacement } from "../../../src/registry/placement.ts";
import { assertShiftBriefIntent, compileShift, type ShiftBriefPhase } from "../../../src/workflow/shift/compile.ts";
import { parseVisualBinding } from "../../../src/workflow/visual-references.ts";
import { applicationRecord, applicationSites, reuseApplication, type Binding } from "./application-adapter.ts";
import { HOSTILE_CASES, type HostileCase } from "./cases.ts";
import { AT, DIGEST, SHA } from "./record-fixtures.ts";
import type { Expectation, Witness } from "./runner.ts";
import { planControl, syntheticManifest, YAML_WITNESSES } from "./yaml-witnesses.ts";

const reference = () => ({ path: "example.md", sha256: DIGEST, repository: "example", revision: SHA,
  locator: "L1", kind: "text" });
const narrative = () => ({ title: "Example", explanation: "Explanation", changes: "Changes", reason: "Reason", friction: "",
  tasks: ["example"], references: [reference()] });
const proposal = () => ({ id: "example", base: 0, narrative: narrative(), alternatives: [], changes: [{ kind: "close", reason: "Done" }] });
const event = () => ({ schema: "awsf/group-event/v1", group: "example", project: "example", id: "example", base: 0,
  at: new Date(AT).toISOString(), previous: "", digest: DIGEST, operation: { kind: "propose", proposal: proposal() } });

const planning = [
  applicationRecord("planning/schema", "eventValue", { event: { build: event, field: ["base"],
    check: eventValue, refusal: /^invalid group event schema$/u } }),
  applicationRecord("planning/schema", "proposalValue", { proposal: { build: proposal, field: ["base"],
    check: proposalValue, refusal: /^invalid proposal schema$/u } }),
  applicationRecord("planning/schema", "narrativeValue", { narrative: { build: narrative, field: ["tasks", 0],
    check: narrativeValue, refusal: /^invalid narrative schema$/u } }),
  applicationRecord("planning/schema", "referenceValue", { reference: { build: reference, field: ["sha256"],
    check: referenceValue, refusal: /^invalid reference schema$/u } }),
];

const goodSlug = Buffer.from('"synthetic"');
const slugOk = { outcome: "unchanged", value: "synthetic", effects: [] } as const;
const slugBad = { outcome: "refused", reason: "invalid project slug", effects: [] } as const;
const initConfig: Witness = {
  boundary: "buildMinimalConfig",
  sites: applicationSites("config/init-template", "buildMinimalConfig"),
  control: { bytes: goodSlug, expect: slugOk },
  cases: Object.fromEntries<Expectation>(HOSTILE_CASES.map(name => [name, name === "crlf" ? slugOk : slugBad])) as Record<HostileCase, Expectation>,
  exercise(bytes, name) {
    // The constructor receives a value, not document bytes. Frame the line
    // separators before parsing; an invalid UTF-8 byte is not a valid slug either.
    const text = name === "crlf" ? goodSlug.toString() + bytes.toString() : bytes.toString();
    const slug: unknown = JSON.parse(name === "embedded-newline" ? JSON.stringify(text.slice(1, -1)) : text);
    try {
      const config = buildMinimalConfig(slug as string);
      assert.deepEqual(loadConfig(stringify(config)), config);
      return { outcome: "accepted", value: config.project.slug, effects: [] };
    } catch (error) {
      if (error instanceof InvalidProjectSlugError) return slugBad;
      throw error;
    }
  },
};

const ticket = Buffer.from(planControl.replace("state: \"todo\"", 'task_class: bounded-source-change\nstate: "todo"'));
const manifest = () => syntheticManifest(ticket);
const bodies = new Map([["T02", ticket]]);
const prompts = { prompts: { builder: "builder", reviewer: "reviewer" } };
const compile = (shift: unknown) => compileShift(shift as ShiftManifest, bodies, prompts);
const source = (shift: unknown) => ({ repository: "/synthetic/repo", baseSha: SHA, shift: shift as ShiftManifest });
const binding = (check: Binding["check"], refusal: RegExp): Binding => ({ build: manifest,
  field: ["tickets", 0, "digest"], check, refusal });
const compiled = binding(shift => {
  const recipe = compile(shift);
  assert.equal(recipe.manifestDigest, (shift as ShiftManifest).manifestDigest);
  assert.equal((recipe.phases[0] as ShiftBriefPhase).intent.goals.length, 1);
}, /^shift manifest is invalid:/u);

function classify(shift: unknown, strict: boolean): void {
  const calls: string[][] = [];
  const git = (argv: readonly string[]) => { calls.push([...argv]); return { status: 0, stdout: ticket, stderr: "", error: null }; };
  let classes;
  try {
    // Use a new runner identity for each invocation, so a cached prior control
    // cannot stand in for the production check or the sealed-ticket read.
    if (strict) classes = shiftTaskClasses(source(shift), git);
    else {
      const result = classifyShiftTaskSource(source(shift), git);
      if (result.diagnostics.length > 0) {
        assert.deepEqual(result.diagnostics.map(row => row.code), ["shift-selection-invalid"]);
        assert.equal(result.classes.size, 0);
        throw new Error("invalid sealed selection");
      }
      classes = result.classes;
    }
  } catch (error) {
    assert.deepEqual(calls, [], "a refused selection must not read ticket bytes");
    throw error;
  }
  assert.deepEqual(calls, [["cat-file", "blob", `${SHA}:${manifest().tickets[0]!.path}`]]);
  assert.deepEqual([...classes], [["t02-build", "bounded-source-change"]]);
}

const tolerant = applicationRecord("metrics/task-class", "compileWithDiagnostics", {
  selection: binding(shift => classify(shift, false), /^invalid sealed selection$/u),
});
const shift = [
  applicationRecord("workflow/shift/compile", "compileShift", { manifest: compiled }),
  applicationRecord("workflow/shift/compile", "assertShiftBriefIntent", { brief: {
    build: () => (compile(manifest()).phases[0] as ShiftBriefPhase).intent,
    field: ["producerStatus"], check: value => assertShiftBriefIntent("T02", value),
    refusal: /^ticket T02 cannot be compiled: its brief is not a valid plan output$/u,
  } }),
  applicationRecord("cli/commands/new", "assertNewShiftSelection", {
    selection: binding(value => assertNewShiftSelection("shift", value), /^shift selection is not a sealed awsf\.shift-manifest\/v1$/u),
  }),
  applicationRecord("metrics/task-class", "shiftTaskClasses", {
    selection: binding(value => classify(value, true), /^invalid sealed selection$/u),
  }),
  { ...tolerant, sites: [...tolerant.sites, ...applicationSites("metrics/task-class", "immutableInputKey")] },
];

// These byte tables already cross both production boundaries in the same call.
const loaders = [
  reuseApplication(YAML_WITNESSES, "effective configuration YAML", "config/load", "loadConfig"),
  reuseApplication(YAML_WITNESSES, "project catalog YAML", "registry/catalog", "assertStructure"),
  reuseApplication(YAML_WITNESSES, "contract projection YAML", "registry/contracts", "assertStructure"),
  reuseApplication(YAML_WITNESSES, "local placement YAML", "registry/placement", "assertStructure"),
  applicationRecord("workflow/visual-references", "parseVisualBinding", { indexPath: {
    build: () => ({ schema: "awsf.visual-reference-binding/v1", root: "/synthetic", index: "index.json", digests: "digests.json",
      phases: ["review"], selection: { frames: ["frame"] } }),
    field: ["index"], text: ["dot-dot-name", "invalid-utf8"],
    check: value => { assert.deepEqual(parseVisualBinding(JSON.stringify(value)), value); },
    refusal: /^visual references refused \(binding-invalid\):/u,
  } }),
];

export const APPLICATION_VALUE_WITNESSES = [...planning, initConfig, ...shift, ...loaders];

/** A valid shape can still fail a contextual check. Only the named diagnostic passes. */
export function checkApplicationValueRefinements(): void {
  const sealed = manifest();
  const changed = sealShiftManifest({ ...sealed, tickets: [{ ...sealed.tickets[0]!, digest: DIGEST }] });
  assert.throws(() => compile(changed), /changed since selection/u);
  for (const validate of [compile, (value: unknown) => assertNewShiftSelection("shift", value),
    (value: unknown) => classify(value, true), (value: unknown) => classify(value, false)]) {
    assert.throws(() => validate({ ...sealed, manifestDigest: DIGEST }), /manifestDigest does not cover|not a sealed|invalid sealed selection/u);
    assert.doesNotThrow(() => validate(sealed));
  }
  assert.throws(() => assertNewShiftSelection("shift", undefined), /requires a sealed shift selection/u);
  assert.throws(() => assertNewShiftSelection("intake", sealed), /cannot carry a sealed shift selection/u);

  const config = buildMinimalConfig("demo");
  assert.throws(() => loadConfig(stringify({ ...config, runtime: { ...config.runtime, seed_paths: ["../outside"] } })),
    { code: "E_CONFIG_INVALID_SEED_PATH" });
  assert.throws(() => loadConfig(stringify({ ...config, routing: { ...config.routing, default_worker: "missing" } })),
    { code: "E_CONFIG_UNKNOWN_ADAPTER_REF" });
  const catalog = { version: "awsf.project/v1", project: { slug: "demo" }, repositories: { repo: { role: "plan", default_branch: "main" } },
    plans: { root: "specs", format: "awsf-plan-html/v1" } };
  assert.throws(() => loadCatalog(stringify({ ...catalog, repositories: { repo: { role: "source", default_branch: "main" } } })),
    { code: "E_CATALOG_PLAN_ROLE_CARDINALITY" });
  assert.throws(() => loadContractProjection(stringify({ version: "awsf.contracts/v1", contracts: [{ id: "example", role: "produces",
    path: "../outside.json", digest: `sha256:${DIGEST}` }] })), { code: "E_CONTRACT_PROJECTION_PATH" });
  assert.throws(() => loadPlacement(stringify({ version: "awsf.placement/v1", project: "demo", repositories: { repo: { path: "~/relative" } } })),
    { code: "E_PLACEMENT_RELATIVE_PATH" });
  assert.throws(() => parseVisualBinding(stringify({ schema: "awsf.visual-reference-binding/v1", root: "/synthetic",
    index: "index.json", digests: "digests.json", phases: ["review", "review"], selection: { frames: ["frame"] } })),
  /phases may not repeat/u);
}
