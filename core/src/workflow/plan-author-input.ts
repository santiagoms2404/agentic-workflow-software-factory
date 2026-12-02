import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { Value } from "@sinclair/typebox/value";
import { PlanAuthorOutputSchema, PLAN_AUTHOR_DOCUMENT_MAX_BYTES, PLAN_AUTHOR_ENVELOPE_MAX_BYTES, PLAN_AUTHOR_TABLE_MAX_BYTES, type PlanAuthorOutput } from "../contracts/plan-author-output.ts";
import { planAdmissionDocuments, PlanAdmissionRefused, type PlanAdmissionInput } from "../registry/plan-admission.ts";
import { decodePersistenceUtf8 } from "../persistence/record-bytes.ts";
import { assertLosslessControlJson } from "./control-json.ts";

function refuse(detail: string): never { throw new PlanAdmissionRefused(detail); }

/** A fixed basename, no redirected ancestor, link, executable, or oversized input. */
function privateFile(runtime: string, name: string, maximum: number): Buffer {
  const path = join(runtime, name);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (stat.mode & 0o111) !== 0 || stat.size === 0 || stat.size > maximum) refuse(`${name}: invalid private document or size`);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(fd);
    if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.nlink !== 1 || opened.size !== stat.size) refuse(`${name}: private document replaced`);
    // Bounded even if a concurrent writer grows this inode after the stat.
    const buffer = Buffer.alloc(maximum + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size, null);
      if (count === 0) break;
      size += count;
    }
    if (size !== opened.size || size > maximum) refuse(`${name}: private document size changed`);
    return buffer.subarray(0, size);
  } finally { closeSync(fd); }
}

function assertPrivateRoot(runtime: string): void {
  if (realpathSync(runtime) !== runtime || !lstatSync(runtime).isDirectory()) refuse("private output root is redirected");
}

function privateText(read: typeof privateFile, runtime: string, name: string, maximum: number): string {
  const bytes = read(runtime, name, maximum);
  try { return decodePersistenceUtf8(bytes); }
  catch { return refuse(`${name}: invalid UTF-8`); }
}

/** Only the host supplies runtime; no model path can redirect admission. Reads, never writes. */
export function readPlanAuthorInput(runtimeDirectory: string, output: PlanAuthorOutput,
  io = { assertRoot: assertPrivateRoot, read: privateFile }): PlanAdmissionInput {
  if (!Value.Check(PlanAuthorOutputSchema, output) || output.producerStatus !== "success" || output.artifacts.length !== 0 ||
      Buffer.byteLength(JSON.stringify(output), "utf8") > PLAN_AUTHOR_ENVELOPE_MAX_BYTES) refuse("invalid author envelope (64 KiB maximum, no repository artifacts)");
  const runtime = resolve(runtimeDirectory);
  io.assertRoot(runtime);
  let tickets: unknown;
  try {
    tickets = JSON.parse(privateText(io.read, runtime, output.runtimeFiles.tickets, PLAN_AUTHOR_TABLE_MAX_BYTES));
    assertLosslessControlJson(tickets);
  } catch (error) { if (error instanceof PlanAdmissionRefused) throw error; refuse("tickets.json must be a frontmatter array"); }
  if (!Array.isArray(tickets)) refuse("tickets.json must be a frontmatter array");
  const planHtml = privateText(io.read, runtime, output.runtimeFiles.plan, PLAN_AUTHOR_DOCUMENT_MAX_BYTES);
  const buildPrompts = privateText(io.read, runtime, output.runtimeFiles.buildPrompts, PLAN_AUTHOR_DOCUMENT_MAX_BYTES);
  const input: PlanAdmissionInput = { stem: output.stem, planHtml, buildPrompts, tickets };
  planAdmissionDocuments(input);
  return input;
}
