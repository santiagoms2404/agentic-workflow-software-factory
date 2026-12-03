import { test } from "node:test";
import { assertRatchet } from "./_ratchet.ts";
import { assertEmptyRoots, assertPlants, mapWrite, scanShape } from "./_text-shapes.ts";

const PENDING = 'core/src/policy/redaction.ts :: output[key] = credentialKey(key) ? REDACTED_VALUE : visit(child); :: 1';
// T11's DO block excludes both of these. Leave the existing reads and writes
// intact and pin them separately from the proven finite-key assignments below.
const OUTSIDE_SCOPE = [
  'core/src/backlog.ts :: milestone[row.milestone] = (milestone[row.milestone] ?? 0) + 1; :: 1',
  'dashboard/shared/route-metrics.ts :: for (const key of keys) counts[key] = (counts[key] ?? 0) + 1; :: 1',
] as const;
const FINITE_KEYS = [
  'core/src/adapters/stream/usage.ts :: usage[field] = value; :: 1',
  'core/src/api/routes.ts :: if (pattern.startsWith(":")) params[pattern.slice(1)] = actual; :: 1',
  'core/src/backlog.ts :: if (row.tier !== undefined) tier[`T${row.tier}`] += 1; :: 1',
  'core/src/cli/commands/production-run.ts :: if (value !== null) totals[field] = (totals[field] ?? 0) + value; :: 1',
  'core/src/cli/commands/review-phase.ts :: for (const field of fields) if (event.usage[field] !== null) totals[field] = (totals[field] ?? 0) + event.usage[field]!; :: 1',
  'core/src/cli/commands/rework.ts :: for (const field of fields) if (event.usage[field] !== null) totals[field] = (totals[field] ?? 0) + event.usage[field]!; :: 1',
  'core/src/contracts/json-schema.ts :: out[id] = emitEnvelopeJsonSchema(id); :: 1',
  'core/src/execution/process-environment.ts :: filtered[key] = admitEnvironmentEntry(adapter, key, value); :: 1',
  'core/src/persistence/landing-summary.ts :: values[keyFor(heading)] = value; :: 1',
  'dashboard/src/metrics-lens.ts :: if (value !== undefined) off[id] = readList(value); :: 1',
  'dashboard/src/run-failures.ts :: for (const failure of failures) counts[failure.failure] += 1; :: 1',
] as const;

test("plain-object dynamic map writes are classified", () => {
  assertRatchet(scanShape(mapWrite), [...FINITE_KEYS, ...OUTSIDE_SCOPE, PENDING]);
});

test("own-map fence refuses plain writes, aliases and empty roots", t => {
  assertPlants(mapWrite, [
    'const map = {}; map[key] = data;', 'const map = { ...old }; map[key] ??= data;',
    'const map = {} as Record<string, number>; const alias = map; alias[key] += 1;',
    'const map = {}; map["__proto__"] = data;', 'const map = {}; map.__proto__ = data;',
  ], ['const map = new Map(); map.set(key, data);', 'const map = Object.create(null); map[key] = data;',
    'const map = { __proto__: null }; map[key] = data;', 'const map = {}; map[0] = data;']);
  assertEmptyRoots(t, mapWrite);
});
