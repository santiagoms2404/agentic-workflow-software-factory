import assert from "node:assert/strict";
import type { PlanAuthorOutput } from "../../../src/contracts/plan-author-output.ts";
import { planAdmissionDocuments, type PlanAdmissionInput } from "../../../src/registry/plan-admission.ts";
import { lightTicketAgreement } from "../../../src/registry/plan-agreement.ts";
import { readAdoptionCreation } from "../../../src/workflow/candidate-seed.ts";
import { readPlanAuthorInput } from "../../../src/workflow/plan-author-input.ts";
import { MAX_CASE_BYTES } from "./cases.ts";
import { applicationRecord } from "./application-adapter.ts";
import { ENVELOPE_FIXTURES } from "./envelope-fixtures.ts";
import { adoption } from "./record-context-fixtures.ts";

const stem = "synthetic";
const planHtml = '<h3><code class="status">[]</code> Milestone M1: Example</h3>\n' +
  '<h4>1. Example</h4>\n<ul><li><code class="status">[]</code> One check</li></ul>\n';
const buildPrompts = "# Section B — Task prompts (recommended)\n\n### T01 — Example\n\n```\nExample instructions.\n```\n";
const row = () => ({ id: "T01", title: "Example", milestone: "M1", depends_on: [], serves: [] });
const input = (tickets: unknown): PlanAdmissionInput => ({ stem, planHtml, buildPrompts, tickets: [tickets] as PlanAdmissionInput["tickets"] });
const ticket = () => ({ id: "T01", title: "Example", milestone: "M1", tier: 0, state: "todo", depends_on: [], workflow: "intake",
  outcome: "Example", context: [], acceptance: [], non_goals: [] });
const light = (frontmatter: unknown) => ({ path: "synthetic/T01.md", frontmatter });

function author() { return { ...ENVELOPE_FIXTURES["awsf.plan-author-output/v1"].build(), stem }; }
function authorCheck(output: unknown): void {
  const effects: string[] = [];
  const files = new Map([["tickets.json", JSON.stringify([row()])], ["plan.html", planHtml], ["build-prompts.md", buildPrompts]]);
  try {
    const result = readPlanAuthorInput("/synthetic/author", output as PlanAuthorOutput, {
      assertRoot: path => { assert.equal(path, "/synthetic/author"); effects.push("root"); },
      read: (runtime, name, max) => {
        assert.equal(runtime, "/synthetic/author");
        const text = files.get(name);
        assert.notEqual(text, undefined);
        const bytes = Buffer.byteLength(text!);
        assert.ok(bytes <= max && bytes <= MAX_CASE_BYTES);
        effects.push(name);
        return Buffer.from(text!);
      },
    });
    assert.deepEqual(result, input(row()));
  } catch (error) {
    assert.deepEqual(effects, [], "a refused author envelope must not read private files");
    throw error;
  }
  assert.deepEqual(effects, ["root", "tickets.json", "plan.html", "build-prompts.md"]);
}

const integrationRecords = (value: unknown): Parameters<typeof readAdoptionCreation>[0] => [{
  event: { kind: "attempt.created", evidence: { type: "candidate-adoption", adoption: value } },
}] as unknown as Parameters<typeof readAdoptionCreation>[0];

export const APPLICATION_REGISTRY_WITNESSES = [
  applicationRecord("registry/plan-admission", "planAdmissionDocuments", { tableRow: {
    build: row, field: ["milestone"], check: value => {
      const documents = planAdmissionDocuments(input(value));
      assert.equal(documents.size, 4);
      assert.match(documents.get("specs/tickets/synthetic/T01.md")!, /^state: todo$/mu);
      assert.match(documents.get("specs/tickets/synthetic/T01.md")!, /Example instructions\./u);
    }, refusal: /invalid frontmatter table \(state is host-owned\)$/u,
  } }),
  applicationRecord("registry/plan-agreement", "lightTicketAgreement", { lightTicket: {
    build: ticket, field: ["state"], check: value => {
      const violations = lightTicketAgreement([light(value)]);
      if (violations.length === 0) return;
      assert.ok(violations.every(problem => problem.rule === "VOCABULARIES" && problem.message.startsWith("synthetic/T01.md")));
      throw new Error("invalid light ticket vocabulary");
    }, refusal: /^invalid light ticket vocabulary$/u,
  } }),
  applicationRecord("workflow/plan-author-input", "readPlanAuthorInput", { author: {
    build: author, field: ["runtimeFiles", "tickets"], check: authorCheck, refusal: /invalid author envelope \(64 KiB maximum, no repository artifacts\)$/u,
  } }),
  applicationRecord("workflow/candidate-seed", "readAdoptionCreation", {
    integration: { build: adoption, field: ["integration", "integratedCandidateSha"],
      check: value => { assert.deepEqual(readAdoptionCreation(integrationRecords(value)).adoption, value); },
      refusal: /adoption evidence is not exactly one valid host creation record$/u },
    shift: { build: adoption, field: ["shift", "remainingTickets", 0],
      check: value => { assert.deepEqual(readAdoptionCreation(integrationRecords(value)).adoption, value); },
      refusal: /adoption evidence is not exactly one valid host creation record$/u },
  }),
];

export function checkApplicationRegistryRefinements(): void {
  assert.throws(() => planAdmissionDocuments(input({ ...row(), id: "T02" })), /ids must be ordered/u);
  assert.throws(() => planAdmissionDocuments(input({ ...row(), title: "Mismatch" })), /Section B title or prompt differs/u);
  assert.deepEqual(lightTicketAgreement([light({ ...ticket(), depends_on: ["T02"] })]).map(row => row.rule), ["DEPENDENCIES"]);
  assert.deepEqual(lightTicketAgreement([light(ticket()), light(ticket())]).map(row => row.message), ["duplicate light ticket T01"]);
  assert.throws(() => authorCheck({ ...author(), producerStatus: "failure" }), /invalid author envelope/u);
  assert.throws(() => authorCheck({ ...author(), artifacts: [{ path: "sample.md", kind: "plan", description: "Sample" }] }), /invalid author envelope/u);
  assert.throws(() => readAdoptionCreation([...integrationRecords(adoption()), ...integrationRecords(adoption())]), /not exactly one/u);
}
