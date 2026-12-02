import assert from "node:assert/strict";
import { test } from "node:test";
import { assertInventory } from "../hostile/inventory.ts";
import { scanSources, scanText, type SourceSite } from "../hostile/source-sites.ts";
import { repoRoot } from "./_walk.ts";

const fixture = "core/src/example.ts";
const noInternal = new Map<string, string>();

function unassigned(kind: SourceSite["kind"], plants: readonly string[], legal: string, path = fixture): void {
  assert.deepEqual(scanText(path, legal), [], "legal control must not be inventoried");
  for (const plant of plants) {
    const sites = scanText(path, plant);
    assert.deepEqual(sites.map(site => site.kind), [kind], plant);
    assert.throws(() => assertInventory(sites, {}, noInternal), /new site: /u, plant);
    assert.doesNotThrow(() => assertInventory(sites, { specimen: [sites[0]!.key] }, noInternal));
  }
}

test("the hostile inventory assigns every executable parse and check site once", () => {
  assertInventory(scanSources(repoRoot()));
});

test("hostile coverage refuses unassigned JSON parse calls, including aliases", () => {
  unassigned("json", [
    "JSON.parse(text)", 'JSON["parse"](text)', "globalThis.JSON.parse(text)",
    'const { parse: decode } = JSON; decode(text)',
    String.raw`JSON.p\u0061rse(text)`,
  ], `
    // JSON.parse(text)
    const example = "JSON.parse(text)";
    function unrelated(JSON) { return JSON.parse(text); }
    JSON.stringify(text);
  `);
  const two = scanText(fixture, "JSON.parse(text); JSON.parse(text);");
  assert.deepEqual(two.map(site => [site.line, site.column]), [[1, 1], [1, 19]]);
  assert.notEqual(two[0]!.key, two[1]!.key);
});

test("hostile coverage refuses unassigned YAML parse calls through import aliases", () => {
  unassigned("yaml", [
    'import { parse } from "yaml"; parse(text)',
    'import { parse as decode } from "yaml"; decode(text)',
    'import * as Y from "yaml"; Y.parse(text)',
    'import Y from "yaml"; Y["parse"](text)',
    'const { parse: decode } = require("yaml"); decode(text)',
  ], `
    import { parse as decode, stringify } from "yaml";
    function unrelated(decode) { return decode(text); }
    stringify(data);
    function other() { const Y = { parse: String }; return Y.parse(data); }
  `);
});

test("hostile coverage refuses unassigned YAML parseDocument calls", () => {
  unassigned("yaml", [
    'import { parseDocument } from "yaml"; parseDocument(text)',
    'import { parseDocument as read } from "yaml"; read(text)',
    'import * as Y from "yaml"; Y["parseDocument"](text)',
  ], 'import { parseDocument } from "yaml"; const decode = parseDocument;');
});

test("hostile coverage refuses unassigned TypeBox Value checks and parses", () => {
  unassigned("typebox", [
    'import { Value } from "@sinclair/typebox/value"; Value.Check(schema, input)',
    'import { Value as V } from "@sinclair/typebox/value"; V["Check"](schema, input)',
    'import * as V from "@sinclair/typebox/value"; V.Value.Check(schema, input)',
    'import * as V from "@sinclair/typebox/value"; V.Check(schema, input)',
    'import { Check as validates } from "@sinclair/typebox/value"; validates(schema, input)',
    'import { Value } from "@sinclair/typebox/value"; Value.Parse(schema, input)',
    'import { Parse as read } from "@sinclair/typebox/value"; read(schema, input)',
  ], `
    import { Value as V } from "@sinclair/typebox/value";
    function other(V) { V.Check(schema, input); }
    V.Clone(input);
  `);
});

test("hostile coverage refuses unassigned compiled TypeBox checks", () => {
  unassigned("typebox", [
    'import { TypeCompiler } from "@sinclair/typebox/compiler"; const v = TypeCompiler.Compile(s); v.Check(x);',
    'import { TypeCompiler as C } from "@sinclair/typebox/compiler"; C.Compile(s)["Check"](x);',
    'import * as C from "@sinclair/typebox/compiler"; C.TypeCompiler.Compile(s).Check(x);',
  ], `
    import { TypeCompiler } from "@sinclair/typebox/compiler";
    TypeCompiler.Compile(s);
    const unrelated = { Check: Boolean }; unrelated.Check(x);
  `);
});

test("hostile coverage reads both Vue script blocks but not markup text", () => {
  const path = "dashboard/src/Example.vue";
  const prose = '<template><p>JSON.parse(text) is a call</p></template>';
  const sites = scanText(path, `${prose}\n<script>JSON.parse(text);</script>\n<script setup lang="ts">JSON.parse(text);</script>`);
  assert.deepEqual(scanText(path, prose), []);
  assert.deepEqual(sites.map(site => site.line), [2, 3]);
  assert.throws(() => assertInventory(sites, {}, noInternal), /new site: dashboard\/src\/Example\.vue/u);
});

test("hostile coverage refuses duplicate assignments, stale entries and inexact internal lines", () => {
  const source = "const clone = JSON.parse(JSON.stringify(v));";
  const sites = scanText(fixture, source);
  const key = sites[0]!.key;
  const internal = new Map([[key, source]]);
  assert.doesNotThrow(() => assertInventory(sites, {}, internal));
  assert.throws(() => assertInventory(sites, { one: [key], two: [key] }, noInternal), /duplicate site assignment/u);
  assert.throws(() => assertInventory(sites, { one: [key] }, internal), /duplicate site assignment/u);
  assert.throws(() => assertInventory([], { one: [key] }, noInternal), /stale site/u);
  assert.throws(() => assertInventory(scanText(fixture, `return ${source.slice(14)}`), {}, internal), /changed internal line/u);
});

test("hostile coverage refuses missing or empty source roots", () => {
  const root = repoRoot();
  assert.throws(() => scanSources(root, ["core/src/nonexistent-hostile-root"]), /missing or non-directory scan root/u);
  // Only SQL files live here. Non-code data cannot make a scan non-vacuous.
  assert.throws(() => scanSources(root, ["core/src/observability/migrations"]), /empty scan root/u);
  assert.throws(() => scanSources(root, []), /no scan roots/u);
});
