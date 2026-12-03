import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEnvelope } from "../../../src/contracts/parse-envelope.ts";
import { ENVELOPE_SCHEMA_IDS } from "../../../src/contracts/registry.ts";
import { MAX_CASE_BYTES } from "./cases.ts";
import { ENVELOPE_FIXTURES } from "./envelope-fixtures.ts";
import { ENVELOPE_WITNESSES } from "./envelope-witnesses.ts";
import { runShard } from "./runner.ts";

const rootWitnesses = ENVELOPE_WITNESSES.filter(witness => witness.boundary.endsWith(" root"));

test("T08 every registered envelope meets the hostile byte table at the root and in a nested record", async () => {
  assert.deepEqual(ENVELOPE_WITNESSES.map(witness => witness.boundary).sort(),
    ENVELOPE_SCHEMA_IDS.flatMap(id => [`${id} root`, `${id} nested`]).sort());
  await runShard("T08", ENVELOPE_WITNESSES);
});

test("T08 dispatch accepts each bounded control under its own id and rejects it under every other id", () => {
  for (const [index, id] of ENVELOPE_SCHEMA_IDS.entries()) {
    const control = rootWitnesses[index]!;
    assert.equal(control.boundary, `${id} root`);
    // Witness construction checks the Budget H control cap before encoding.
    const text = Buffer.from(control.control.bytes).toString("utf8");
    for (const requestedId of ENVELOPE_SCHEMA_IDS) {
      const observed = parseEnvelope(text, requestedId);
      if (id === requestedId) {
        assert.deepEqual(observed, control.control.expect.value, id);
      } else {
        const label = `${id} cannot satisfy ${requestedId}`;
        assert.equal(observed.extraction, "exact", label);
        assert.ok(!observed.valid, label);
        assert.ok(observed.violations.some(violation => violation.kind === "schema-mismatch" && violation.path === "/schema"), label);
      }
    }
  }
});

test("T08 envelope integers retain both signed safe limits without clamping", () => {
  const payload = ENVELOPE_FIXTURES["awsf.build-output/v1"].build();
  for (const exitCode of [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]) {
    payload.commandsRun[0]!.exitCode = exitCode;
    const text = JSON.stringify(payload);
    assert.ok(Buffer.byteLength(text) <= MAX_CASE_BYTES, "integer control unavailable (over byte budget H)");
    assert.deepEqual(parseEnvelope(text, payload.schema), { valid: true, extraction: "exact", payload });
  }
});
