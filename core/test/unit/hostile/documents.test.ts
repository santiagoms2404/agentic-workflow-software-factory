import assert from "node:assert/strict";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildEffectiveConfig } from "../../../src/config/effective-config.ts";
import type { AwsfConfig } from "../../../src/config/schema.ts";
import { parsePlanTicketBody, parsePlanTicketHandoff, PlanTicketBodyError, readPlanTicketFile, ticketFileDigest } from "../../../src/persistence/plan-ticket-body.ts";
import { scrubCredentials } from "../../../src/policy/redaction.ts";
import { repoRoot } from "../meta/_walk.ts";
import { hostileBytes, MAX_CASE_BYTES } from "./cases.ts";
import { DOCUMENT_WITNESSES, SCRUB_PENDING_KEY } from "./document-witnesses.ts";
import { PENDING_SITES } from "./inventory.ts";
import { assertShardWitnesses, runShard } from "./runner.ts";

test("T06 witnesses each structured-document decoder on the hostile table", () => runShard("T06", DOCUMENT_WITNESSES));

test("T06 witness check refuses each missing document boundary", () => {
  for (const witness of DOCUMENT_WITNESSES) {
    const expected = witness.sites[0] ?? witness.boundary;
    assert.throws(() => assertShardWitnesses("T06", DOCUMENT_WITNESSES.filter(item => item !== witness)),
      error => error instanceof Error && /unwitnessed/u.test(error.message) && error.message.includes(expected));
  }
});

test("T06 effective config keeps nested own keys and the original prototypes", () => {
  // Budget H: a single synthetic leaf, not a real configuration or machine path.
  const node = Object.defineProperties({ retained: "sample" }, {
    ["__proto__"]: { value: { marker: true }, enumerable: true },
    constructor: { value: "ordinary data", enumerable: true },
  });
  const input = { nested: node };
  const output = buildEffectiveConfig(input as unknown as AwsfConfig) as unknown as typeof input;
  assert.notEqual(output.nested, node);
  assert.equal(Object.getPrototypeOf(output.nested), Object.prototype);
  assert.deepEqual(output, input);
  assert.ok(Object.hasOwn(output.nested, "__proto__"));
  assert.ok(Object.hasOwn(output.nested, "constructor"));
});

test("T06 the protected scrubber's own-key defect is pending only on its exact line", () => {
  const pending = PENDING_SITES.get(SCRUB_PENDING_KEY);
  if (pending !== undefined) {
    // Budget S: one specified source file; do not walk a corpus.
    const fd = openSync(join(repoRoot(), pending.path), "r");
    try {
      const stat = fstatSync(fd);
      assert.ok(stat.isFile() && stat.size <= 1024 * 1024, "pending source line unavailable (over budget S)");
      const bytes = Buffer.alloc(stat.size);
      assert.equal(readSync(fd, bytes), bytes.length, "pending source line unavailable (short read)");
      assert.equal(fstatSync(fd).size, stat.size, "pending source changed during read");
      assert.equal(bytes.toString("utf8").split("\n").filter(line => line.trim() === pending.line).length, 1,
        "remove the pending entry when the owner replaces the exact line");
    } finally { closeSync(fd); }
  }
  // Budget H: one own enumerable field and its ordinary sibling.
  const input = Object.defineProperty({ retained: "sample" }, "__proto__", { value: { marker: true }, enumerable: true });
  const output = scrubCredentials(input);
  assert.ok(Object.hasOwn(input, "__proto__"), "original input is not changed");
  assert.equal(Object.getPrototypeOf(input), Object.prototype);
  assert.equal(output.retained, "sample");
  assert.notEqual(output, input);
  assert.equal(Object.hasOwn(output, "__proto__"), pending === undefined);
  if (pending === undefined) assert.deepEqual(output, input);
  else assert.deepEqual(Object.getPrototypeOf(output), { marker: true });
});

const ticketHeader = "---\nid: T01\n---\n## Handoff\n\nexample note\n\n## Build prompt\n\n```\n";
const ticketTail = "\n```\n";

function hasTicketCode(code: PlanTicketBodyError["code"]) {
  return (error: unknown) => error instanceof PlanTicketBodyError && error.code === code;
}

test("T06 a newline cannot introduce a second ticket prompt, fenced block or handoff", () => {
  // Budget H: one tiny synthetic ticket per assertion.
  const good = `${ticketHeader}one\ntwo${ticketTail}`;
  assert.equal(parsePlanTicketBody(good).text, "one\ntwo");
  assert.equal(parsePlanTicketHandoff(good), "example note");
  assert.throws(() => parsePlanTicketBody(`${ticketHeader}one\n\`\`\`\n\n\`\`\`\ntwo${ticketTail}`), hasTicketCode("E_PLAN_TICKET_PROMPT_NOT_FENCED"));
  assert.throws(() => parsePlanTicketBody(`${good}## Build prompt\n\n\`\`\`\nother${ticketTail}`), hasTicketCode("E_PLAN_TICKET_MULTIPLE_BUILD_PROMPTS"));
  assert.throws(() => parsePlanTicketHandoff(good.replace("## Build prompt", "## Handoff\n\nother\n\n## Build prompt")),
    hasTicketCode("E_PLAN_TICKET_MULTIPLE_HANDOFFS"));
});

test("T06 the ticket file entry refuses bad UTF-8 without changing the digest-bound bytes", async () => {
  // Budget H: two synthetic files, no registered ticket or journal.
  const dir = await mkdtemp(join(tmpdir(), "awsf-document-"));
  const write = async (label: string, value: Buffer) => {
    assert.ok(Buffer.byteLength(ticketHeader) + value.length + Buffer.byteLength(ticketTail) <= MAX_CASE_BYTES);
    const bytes = Buffer.concat([Buffer.from(ticketHeader), value, Buffer.from(ticketTail)]);
    const path = join(dir, label);
    await writeFile(path, bytes, { flag: "wx" });
    return { path, bytes };
  };
  const good = await write("good.md", Buffer.from("one\ntwo"));
  assert.deepEqual(await readPlanTicketFile(good.path), { body: { prompt: "```\none\ntwo\n```", text: "one\ntwo" }, digest: ticketFileDigest(good.bytes) });
  const bad = await write("bad.md", hostileBytes("invalid-utf8"));
  await assert.rejects(readPlanTicketFile(bad.path), hasTicketCode("E_PLAN_TICKET_INVALID_UTF8"));
  assert.deepEqual(await readFile(bad.path), bad.bytes);
});
