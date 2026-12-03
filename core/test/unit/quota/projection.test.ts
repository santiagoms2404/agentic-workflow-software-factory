import assert from "node:assert/strict";
import { test } from "node:test";
import type { PercentWindowReading } from "../../../src/contracts/phase-recovery.ts";
import { measurePhasePercent, projectPhasePercent } from "../../../src/quota/projection.ts";

const reading: PercentWindowReading = { provider: "codex", scope: "all_models", windowId: "five_hour", remaining: 80,
  observedAt: "2026-12-02T00:00:00Z", resetsAt: "2026-12-02T05:00:00Z" };

test("projection uses the floor until measured, then the larger of the floor and the median", () => {
  const sample = (consumed: number) => measurePhasePercent(`build-${consumed}`, reading, { ...reading, remaining: 80 - consumed })!;
  assert.deepEqual(projectPhasePercent(9, []), { floor: 9, median: null, required: 9, inputs: [] });
  assert.equal(projectPhasePercent(9, [sample(2), sample(6)]).required, 9);
  assert.equal(projectPhasePercent(9, [sample(25), sample(0), sample(15)]).required, 15);
  const inputs = [sample(25), sample(0), sample(15), sample(8)];
  assert.deepEqual(projectPhasePercent(9, inputs), { floor: 9, median: 11.5, required: 11.5, inputs });
});

test("a refill, window rollover, or change of window or scope contributes no sample", () => {
  for (const change of [{ remaining: 81 }, { resetsAt: "2026-12-02T10:00:00Z" }, { windowId: "weekly" },
    { scope: "other" }, { provider: "claude" }]) {
    assert.equal(measurePhasePercent("build", reading, { ...reading, remaining: 50, ...change }), null);
  }
  assert.equal(measurePhasePercent("build", reading, { ...reading, resetsAt: "2026-12-02T05:00:00.000Z" })?.consumed, 0);
});
