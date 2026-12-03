import assert from "node:assert/strict";
import type { TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { HOSTILE_CASES, MAX_CASE_BYTES, MAX_CONTROL_BYTES, MAX_SHARD_BOUNDARIES, type HostileCase } from "./cases.ts";
import { SHARD_SITES } from "./inventory.ts";
import type { Expectation, Observation, Witness } from "./runner.ts";

type Path = readonly [string, ...(string | number)[]];
type Site = (typeof SHARD_SITES.T09 | typeof SHARD_SITES.T10)[number];
type Check = (record: unknown) => void;
const effects: readonly unknown[] = []; // Checks are pure; no journal or command is opened.
const unchanged = (value: unknown): Witness["control"]["expect"] => ({ outcome: "unchanged", value, effects });
const refused = (reason: string): Observation => ({ outcome: "refused", reason, effects });

export interface RecordBinding {
  readonly build: () => unknown;
  readonly field: Path;
  readonly check: Check;
  readonly refusal: RegExp;
  readonly sites?: readonly Site[];
  /** Some shared schema components are deliberately open (e.g. an index read as a subset). */
  readonly open?: { readonly root?: boolean; readonly nested?: boolean };
  /** Presence, not normalization: these text forms are legal in this field. */
  readonly text?: readonly HostileCase[];
  /** The selected field can carry a meaningful null, even though the root cannot. */
  readonly nullable?: boolean;
}

export function shape(build: RecordBinding["build"], field: Path, schema: TSchema,
  options: Pick<RecordBinding, "open" | "text"> = {}): RecordBinding {
  return { build, field, ...options, refusal: /^invalid record shape$/u,
    check(value) { if (!Value.Check(schema, value)) throw new Error("invalid record shape"); } };
}

function observe(binding: RecordBinding, value: unknown): Observation {
  try { binding.check(value); }
  catch (error) {
    if (!(error instanceof Error) || !binding.refusal.test(error.message)) throw error;
    return refused("record validation");
  }
  return { outcome: "accepted", value, effects };
}

const ownKey = { "own-proto": "__proto__", "own-constructor": "constructor" } as const;
const textValues = { "dot-dot-name": "..name", "split-surrogate": "\ud83d", crlf: "first\r\nsecond",
  "invalid-utf8": "�(", "embedded-newline": "first\nsecond", "empty-string": "" } as const;

function at(value: unknown, path: readonly (string | number)[]): Record<string | number, unknown> {
  for (const part of path) {
    assert.ok(value !== null && typeof value === "object" && Object.hasOwn(value, part), `missing fixture path ${path.join("/")}`);
    value = (value as Record<string | number, unknown>)[part];
  }
  assert.ok(value !== null && typeof value === "object");
  return value as Record<string | number, unknown>;
}

function change(control: unknown, field: Path, value: unknown): unknown {
  const copy = structuredClone(control);
  const record = at(copy, field.slice(0, -1));
  const key = field.at(-1)!;
  assert.ok(Object.hasOwn(record, key), `missing fixture field ${field.join("/")}`);
  record[key] = value;
  return copy;
}

function withOwnKey(control: unknown, path: readonly (string | number)[], key: string, value: unknown): unknown {
  const copy = structuredClone(control);
  const record = at(copy, path);
  assert.ok(!Array.isArray(record) && !Object.hasOwn(record, key));
  // The validation input has an enumerable own field, never a prototype setter.
  Object.defineProperty(record, key, { value, enumerable: true });
  return copy;
}

function boundedJson(value: unknown, max: number): string {
  const text = JSON.stringify(value);
  assert.ok(Buffer.byteLength(text) <= max, "record specimen unavailable (over byte budget H)");
  return text;
}

function withRawField(control: unknown, field: Path, text: string): unknown {
  const slot = "T09-record-fixture-slot";
  const marker = JSON.stringify(slot);
  const template = boundedJson(change(control, field, slot), MAX_CONTROL_BYTES);
  const offset = template.indexOf(marker);
  assert.ok(offset >= 0 && offset === template.lastIndexOf(marker), "expected exactly one insertion slot");
  const size = Buffer.byteLength(template) - Buffer.byteLength(marker) + Buffer.byteLength(text);
  assert.ok(size <= MAX_CASE_BYTES, "nested record specimen unavailable (over byte budget H)");
  // In particular, keep the original decimal token until the single JSON decode.
  return JSON.parse(template.slice(0, offset) + text + template.slice(offset + marker.length));
}

const isOwnCase = (name: HostileCase): name is keyof typeof ownKey => Object.hasOwn(ownKey, name);
const accepted = (value: unknown): Observation => ({ outcome: "accepted", value, effects });

function rootCase(binding: RecordBinding, control: unknown, bytes: Buffer, name: HostileCase): Observation {
  const text = bytes.toString("utf8");
  if (name === "embedded-newline") {
    // A malformed JSON root has no value for the host validator to check.
    assert.throws(() => JSON.parse(text), SyntaxError);
    return refused("invalid specimen framing");
  }
  if (name === "crlf") {
    const json = boundedJson(control, MAX_CASE_BYTES - bytes.length);
    return observe(binding, JSON.parse(json + text));
  }
  const specimen: unknown = JSON.parse(text);
  if (!isOwnCase(name)) return observe(binding, specimen);
  const key = ownKey[name];
  return observe(binding, JSON.parse(boundedJson(withOwnKey(control, [], key, at(specimen, [])[key]), MAX_CASE_BYTES)));
}

function keyContainer(field: Path): readonly (string | number)[] {
  // An array-element field gets its extra key in the object that owns the array.
  return field.slice(0, typeof field.at(-1) === "number" ? -2 : -1);
}

function nestedCase(binding: RecordBinding, control: unknown, bytes: Buffer, name: HostileCase): Observation {
  const text = bytes.toString("utf8"); // These APIs consume values, not UTF-8 bytes.
  if (isOwnCase(name)) {
    const key = ownKey[name];
    const wrapper = withOwnKey(control, keyContainer(binding.field), key, at(JSON.parse(text), [])[key]);
    return observe(binding, JSON.parse(boundedJson(wrapper, MAX_CASE_BYTES)));
  }
  const token = name === "crlf" ? JSON.stringify(`first${text}second`)
    : name === "embedded-newline" ? JSON.stringify(text.slice(1, -1)) // Encode the newline as field data.
    : text;
  return observe(binding, withRawField(control, binding.field, token));
}

function rootExpected(binding: RecordBinding, control: unknown, name: HostileCase): Observation {
  if (name === "crlf") return accepted(control);
  if (name === "embedded-newline") return refused("invalid specimen framing");
  if (isOwnCase(name) && binding.open?.root) return accepted(withOwnKey(control, [], ownKey[name], { marker: true }));
  return refused("record validation");
}

function nestedExpected(binding: RecordBinding, control: unknown, name: HostileCase): Observation {
  if (isOwnCase(name) && binding.open?.nested) return accepted(withOwnKey(control, keyContainer(binding.field), ownKey[name], { marker: true }));
  if (name === "json-null" && binding.nullable) return accepted(change(control, binding.field, null));
  if (binding.text?.includes(name) && Object.hasOwn(textValues, name)) {
    return accepted(change(control, binding.field, textValues[name as keyof typeof textValues]));
  }
  return refused("record validation");
}

/** One table boundary per validator family. Each real variant gets its own bounded
 * control and every case at both locations; the result retains each verdict. */
export function recordWitness(boundary: string, variants: Readonly<Record<string, RecordBinding>>): Witness {
  const keys = Object.keys(variants);
  assert.ok(keys.length >= 1 && keys.length <= MAX_SHARD_BOUNDARIES, `${boundary}: invalid variant count (budget H)`);
  const entries = keys.map(id => {
    const binding = variants[id]!;
    const value = binding.build();
    // Both root and nested cases carry only one control, never a concatenated corpus.
    const json = boundedJson(value, MAX_CONTROL_BYTES);
    return { id, binding, value, json };
  });
  const expectations = Object.fromEntries(HOSTILE_CASES.map(name => [name, unchanged(entries.map(({ id, binding, value }) => ({
    id, root: rootExpected(binding, value, name), nested: nestedExpected(binding, value, name),
  })))])) as Record<HostileCase, Expectation>;
  const controls = entries.map(({ id, value }) => ({ id, control: accepted(value) }));
  return {
    boundary,
    sites: [...new Set(entries.flatMap(({ binding }) => binding.sites ?? []))],
    control: { bytes: Buffer.from(entries[0]!.json), expect: unchanged(controls) },
    cases: expectations,
    exercise(bytes, name) {
      if (name === "control") return accepted(entries.map(({ id, binding, json }, index) => ({ id,
        control: observe(binding, JSON.parse(index === 0 ? bytes.toString("utf8") : json)),
      })));
      return accepted(entries.map(({ id, binding, value }) => ({ id,
        root: rootCase(binding, value, bytes, name), nested: nestedCase(binding, value, bytes, name),
      })));
    },
  };
}
