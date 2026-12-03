import assert from "node:assert/strict";
import { test } from "node:test";
import { agreementTicket, ClosureTreeError, sectionBBlocks, ticketFrontmatter } from "../../../src/closure/tree.ts";
import { parsePlanTicketBody, parsePlanTicketIdentity, ticketFileDigest } from "../../../src/persistence/plan-ticket-body.ts";
import { parsePlanTicketData } from "../../../src/persistence/plan-tickets.ts";
import { parseRegisteredTicket } from "../../../src/planning/evidence.ts";
import { compileShift, ShiftTicketDigestMismatch } from "../../../src/workflow/shift/compile.ts";
import { MAX_CASE_BYTES } from "./cases.ts";
import { assertShardWitnesses, runShard } from "./runner.ts";
import { planControl, promptBlock, syntheticManifest, YAML_WITNESSES } from "./yaml-witnesses.ts";

/** Extra budget H controls: one small synthetic document per assertion. */
function bounded(text: string): Buffer {
  assert.ok(Buffer.byteLength(text) <= MAX_CASE_BYTES, "synthetic YAML unavailable (over byte budget H)");
  return Buffer.from(text);
}

test("T07 witnesses all ten production YAML sites on the hostile byte table", () => runShard("T07", YAML_WITNESSES));

test("T07 the YAML shard refuses each missing witness", () => {
  for (const witness of YAML_WITNESSES) {
    assert.throws(() => assertShardWitnesses("T07", YAML_WITNESSES.filter(item => item !== witness)),
      error => error instanceof Error && /unwitnessed sites/u.test(error.message) && error.message.includes(witness.sites[0]!));
  }
});

test("T07 duplicate YAML keys are not resolved by taking the first or last value", async () => {
  for (const witness of YAML_WITNESSES) {
    const source = Buffer.from(witness.control.bytes).toString("utf8");
    const start = source.startsWith("---\n") ? 4 : 0;
    const end = source.indexOf("\n", start);
    const line = source.slice(start, end);
    assert.match(line, /^\w+: .+/u, witness.boundary);
    const duplicate = `${source.slice(0, start)}${line}\n${source.slice(start)}`;
    const result = await witness.exercise(bounded(duplicate), "control");
    assert.equal(result.outcome, "refused", witness.boundary);
  }
});

test("T07 state words, folding, comments and line endings retain each ticket reader's grammar", () => {
  for (const state of ["todo", "wip", "done", "failed"]) {
    const source = planControl.replace('"todo"', `'${state}'`);
    assert.equal(parsePlanTicketData(source)?.state, state);
    const { stateStart, stateEnd } = ticketFrontmatter(source, "synthetic");
    assert.equal(source.slice(stateStart - 1, stateEnd + 1), `'${state}'`);
    const crlf = source.replaceAll("\n", "\r\n");
    assert.equal(ticketFrontmatter(crlf, "synthetic", true).state, state);
    assert.throws(() => ticketFrontmatter(crlf, "synthetic"), { message: "synthetic: missing frontmatter block" });
  }
  const mixedCase = planControl.replace('"todo"', '"Done"');
  assert.equal(parsePlanTicketData(mixedCase), null);
  assert.throws(() => ticketFrontmatter(mixedCase, "synthetic"), ClosureTreeError);
  const escaped = planControl.replace('"todo"', String.raw`"t\u006fdo"`);
  assert.equal(parsePlanTicketData(escaped)?.state, "todo");
  assert.throws(() => ticketFrontmatter(escaped, "synthetic"), { message: "synthetic: state must be a literal single-line word" });
  const folded = planControl.replace("'Example title'", "'Example\n  title'");
  assert.equal(parsePlanTicketIdentity(folded)?.title, "Example title");
  assert.equal(parsePlanTicketData(folded)?.title, "Example title");
  assert.throws(() => parseRegisteredTicket(bounded("---\nnull\n---\n")), { message: "registered ticket frontmatter must be a mapping" });
});

test("T07 equal YAML values cannot substitute different bytes in the ticket brief", () => {
  const bytes = bounded(planControl);
  const alternateText = planControl.replace("'T01'", '"T01"');
  const alternate = bounded(alternateText);
  assert.deepEqual(parsePlanTicketData(bytes), parsePlanTicketData(alternate));
  assert.deepEqual(parseRegisteredTicket(bytes).ticket, parseRegisteredTicket(alternate).ticket);
  const sectionB = sectionBBlocks(`# Section B — Task prompts (recommended)\n\n### T02 — Example title\n\n${promptBlock}\n`);
  assert.equal(agreementTicket(planControl, "synthetic").prompt, sectionB.get(2)?.prompt);
  assert.equal(parsePlanTicketBody(planControl).prompt, promptBlock);
  assert.equal(parsePlanTicketBody(alternateText).prompt, promptBlock);
  const sealed = syntheticManifest(bytes);
  assert.notEqual(ticketFileDigest(alternate), sealed.tickets[0]!.digest);
  const options = { prompts: { builder: "builder", reviewer: "reviewer" } };
  assert.doesNotThrow(() => compileShift(sealed, new Map([["T02", bytes]]), options));
  assert.throws(() => compileShift(sealed, new Map([["T02", alternate]]), options), ShiftTicketDigestMismatch);
});
