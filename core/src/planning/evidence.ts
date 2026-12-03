// Read-only join. Nothing in an attempt imports planning or consumes this view.
import { readFile, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { parse } from "yaml";
import { scanJournalText } from "../persistence/replay.ts";
import { assertStoredStatus, decodePersistenceUtf8, isPersistenceObject } from "../persistence/record-bytes.ts";
import { TICKET_STATES } from "../contracts/ticket.ts";
import { LANDED_STATES } from "../state/task-machine.ts";
import { deriveAttemptStatus, withLegacyDefaults, type AttemptEvent, type AttemptStatus } from "../cli/commands/attempt.ts";
import { loadCatalog } from "../registry/catalog.ts";
import { readPlacement } from "../registry/placement.ts";
import { parseAwsfPlanHtmlV1, resolvePlanSources } from "../registry/plan-source.ts";
import { canonical, hash, safe, verifyReference } from "./store.ts";
import { currentUnit, currentUnits, type Group, type Unit } from "./model.ts";

export type Delivery = "todo" | "wip" | "done" | "unknown" | "stale" | "blocked" | "awaiting-owner";
export interface ObservedAttempt {
  taskId: string;
  attempt: number;
  sessionId: string;
  state: string;
  revision: number;
  candidateSha: string | null;
  journal: string;
  sha256: string;
}
export interface Row {
  id: string;
  revision: number;
  title: string;
  disposition: Unit["disposition"];
  delivery: Delivery;
  conditions: string[];
  observed: ObservedAttempt[];
  evidence: string[];
}
export interface Checklist {
  schema: "awsf/checklist/v1";
  group: string;
  revision: number;
  head: string;
  asOf: string;
  rows: Row[];
}
/** Trust a status snapshot only as a projection of the independently replayed attempt. */
export function assertAttemptProjection(bytes: Uint8Array, replayed: AttemptStatus): void {
  let value: unknown;
  try { value = JSON.parse(decodePersistenceUtf8(bytes)); }
  catch { throw new Error("execution projection is not valid UTF-8 JSON"); }
  assertStoredStatus(value);
  if (!isPersistenceObject(value.budget) || !isPersistenceObject(value.budget.allowance)) {
    throw new Error("execution projection budget is not a record");
  }
  const projection = withLegacyDefaults(value as unknown as AttemptStatus);
  if (canonical(replayed) !== canonical(projection)) throw new Error("stale execution projection or concurrent write");
}

export async function observedAttempts(stateRoot: string, project: string, task: string): Promise<ObservedAttempt[]> {
  const root = join(stateRoot, "projects", project, "tasks");
  // ENOENT here is unknown inventory, not proof of zero execution.
  const tasks = await readdir(root, { withFileTypes: true });
  if (!tasks.some((entry) => entry.isDirectory() && entry.name === task)) return [];
  const taskDir = join(root, task);
  const readNames = async () => (await readdir(taskDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && /^[1-9][0-9]*$/u.test(entry.name)).map((entry) => entry.name).sort((a, b) => Number(a) - Number(b));
  const names = await readNames();
  if (names.length === 0) throw new Error("task exists without a complete attempt inventory");
  const found: ObservedAttempt[] = [];
  for (const name of names) {
    const journal = join(taskDir, name, "journal.jsonl");
    const text = await readFile(journal, "utf8");
    const scan = scanJournalText<AttemptEvent>(text, journal);
    if (!scan.ok || scan.tornTail !== null) throw new Error("execution journal unavailable or incomplete");
    const status = deriveAttemptStatus(scan.records);
    if (!status || status.project !== project || status.taskId !== task || status.attempt !== Number(name)) throw new Error("execution identity mismatch");
    assertAttemptProjection(await readFile(join(taskDir, name, "status.json")), status);
    if (text !== await readFile(journal, "utf8")) throw new Error("stale execution projection or concurrent write");
    safe(status);
    found.push({ taskId: task, attempt: status.attempt, sessionId: status.sessionId, state: status.lifecycleState,
      revision: status.revision, candidateSha: status.candidateSha, journal, sha256: hash(text) });
  }
  if (canonical(names) !== canonical(await readNames())) throw new Error("concurrent attempt creation");
  return found;
}
/** A refusal of the registered plan authority. The checklist names it on the row, not as a generic lookup gap. */
class PlanAuthorityRefusal extends Error {}

interface RegisteredPlanCache {
  readonly catalogs: Map<string, Promise<ReturnType<typeof loadCatalog>>>;
  readonly placements: Map<string, Promise<Awaited<ReturnType<typeof readPlacement>>>>;
  readonly plans: Map<string, Promise<{ readonly html: string; readonly tasks: ReturnType<typeof parseAwsfPlanHtmlV1> }>>;
  readonly prompts: Map<string, Promise<{ readonly section: string; readonly blocks: RegExpMatchArray[] }>>;
  readonly tickets: Map<string, Promise<Uint8Array>>;
}

function remember<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let value = cache.get(key);
  if (value === undefined) {
    value = load();
    cache.set(key, value);
  }
  return value;
}

async function registeredPlan(unit: Unit, stateRoot: string, project: string, cache: RegisteredPlanCache): Promise<{ done: boolean; reference: string } | null> {
  try {
    return await readRegisteredPlan(unit, stateRoot, project, cache);
  } catch (error) {
    throw new PlanAuthorityRefusal((error as Error).message);
  }
}

/** Read registered ticket frontmatter without lossy decoding of authority bytes. */
export function parseRegisteredTicket(bytes: Uint8Array): { ticket: Record<string, unknown>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/u.exec(decodePersistenceUtf8(bytes));
  if (!match) throw new Error("registered ticket or task missing");
  const ticket: unknown = parse(match[1]!);
  if (ticket === null || typeof ticket !== "object" || Array.isArray(ticket)) {
    throw new Error("registered ticket frontmatter must be a mapping");
  }
  return { ticket: ticket as Record<string, unknown>, body: match[2]! };
}

async function readRegisteredPlan(unit: Unit, stateRoot: string, project: string, cache: RegisteredPlanCache): Promise<{ done: boolean; reference: string } | null> {
  if (!unit.plan) return null;
  const { catalog: path, stem, task, sourceSha256 } = unit.plan;
  const catalog = await remember(cache.catalogs, path, async () => loadCatalog(await readFile(path)));
  if (catalog.project.slug !== project) throw new Error("registered plan project mismatch");
  // Resolve through the registry, including foreign placements. Never guess adjacency.
  let sources = resolvePlanSources(path, catalog);
  if (sources.length === 0) {
    const placement = await remember(cache.placements, `${stateRoot}\u0000${project}`, () => readPlacement(stateRoot, project));
    sources = resolvePlanSources(path, catalog, placement);
  }
  const source = sources.find((value) => basename(value.planPath, ".html") === stem);
  if (!source) throw new Error("registered plan source unresolved");
  const planData = await remember(cache.plans, `${source.planPath}\u0000${stem}`, async () => {
    const html = await readFile(source.planPath, "utf8");
    return { html, tasks: parseAwsfPlanHtmlV1(html, stem) };
  });
  if (hash(planData.html) !== sourceSha256) throw new Error("registered plan source revision changed");
  // Exactly one task may carry the number, as closure requires; a duplicate is refused, never read from its first copy.
  const planTasks = planData.tasks.filter((value) => value.number === Number(task.slice(1)));
  if (planTasks.length > 1) throw new Error(`registered plan task ${task} is not unique`);
  const planTask = planTasks[0];
  const ticketPath = join(source.ticketsPath, `${task}.md`);
  const ticketBytes = await remember(cache.tickets, ticketPath, () => readFile(ticketPath));
  if (!planTask) throw new Error("registered ticket or task missing");
  const { ticket, body } = parseRegisteredTicket(ticketBytes);
  const prompt = (body.split("## Build prompt\n\n")[1] ?? "").replace(/\n+$/u, "");
  const promptData = await remember(cache.prompts, source.promptsPath, async () => {
    const section = (await readFile(source.promptsPath, "utf8")).split("# Section B — Task prompts (recommended)")[1] ?? "";
    return { section, blocks: [...section.matchAll(/^### ([TW]\d+) — (.+)$/gm)] };
  });
  const { section, blocks } = promptData;
  const index = blocks.findIndex((block) => Number(block[1]?.slice(1)) === Number(task.slice(1)));
  const block = blocks[index];
  if (!block || prompt !== section.slice(block.index! + block[0].length, blocks[index + 1]?.index ?? section.length).trim()
    || ticket.id !== task || ticket.title !== block[2]?.trim() || ticket.milestone !== planTask.milestone) throw new Error("registered plan/ticket compatibility mismatch");
  if (!(TICKET_STATES as readonly string[]).includes(String(ticket.state)) || planTask.checklist.length === 0
    || !Array.isArray(ticket.depends_on) || ticket.depends_on.some((id) => typeof id !== "string" || id >= task)
    || canonical(ticket.serves ?? []) !== canonical(planTask.serves)) throw new Error("registered plan/ticket vocabulary or coverage mismatch");
  const done = planTask.checklist.every((marker) => marker === "x");
  if ((ticket.state === "done") !== done || (planTask.milestoneMarker === "x" && !done)
    || (planTask.milestoneMarker === "" && done)) throw new Error("registered plan/ticket status mismatch");
  return { done, reference: `${source.planPath}#${task}@${sourceSha256}` };
}
function delivery(state: string): Delivery {
  if (state === "AWAITING_OWNER") return "awaiting-owner";
  if (state === "BLOCKED" || state === "CANCELLED") return "blocked";
  if (state === "DRAFT" || state === "PREPARED") return "todo";
  if (["RUNNING", "GATING", "REVIEWING", "LANDING"].includes(state)) return "wip";
  return "unknown";
}
export async function checklist(group: Group, stateRoot: string, asOf: string): Promise<Checklist> {
  const rows: Row[] = [];
  const planCache: RegisteredPlanCache = { catalogs: new Map(), placements: new Map(), plans: new Map(), prompts: new Map(), tickets: new Map() };
  for (const unit of currentUnits(group)) {
    const row: Row = { id: unit.id, revision: unit.revision, title: unit.title, disposition: unit.disposition,
      delivery: "unknown", conditions: [], observed: [], evidence: [] };
    try {
      if (unit.completion === "owner-accepted") {
        const acceptance = group.acceptances.filter((value) => value.unit === unit.id && value.revision === unit.revision && value.contract === null).at(-1);
        if (acceptance) {
          for (const ref of acceptance.evidence) await verifyReference(ref);
          row.evidence.push(`owner-decision:${acceptance.decision}`, ...acceptance.evidence.map((ref) => `${ref.path}@${ref.sha256}`));
          row.delivery = "done";
        }
      }
      try {
        row.observed = await observedAttempts(stateRoot, group.project, unit.taskId);
      } catch (error) {
        if (row.delivery !== "done") throw error;
      }
      row.evidence = row.observed.map((attempt) => `${attempt.journal}@${attempt.sha256}`);
      const plan = await registeredPlan(unit, stateRoot, group.project, planCache);
      if (plan) row.evidence.push(plan.reference);
      const binding = group.bindings.filter((value) => value.unit === unit.id && value.revision === unit.revision).at(-1);
      const latest = row.observed.at(-1);
      if (row.delivery !== "done") {
        if (!latest) row.delivery = binding ? "stale" : "todo";
        else if (!binding || binding.sessionId !== latest.sessionId || binding.attempt !== latest.attempt) {
          row.delivery = "stale";
          row.conditions.push("execution is not bound to this unit revision");
        } else {
          row.delivery = delivery(latest.state);
          if (unit.completion === "landed" && (LANDED_STATES as readonly string[]).includes(latest.state) && latest.candidateSha) row.delivery = "done";
        }
      }
      if (row.delivery === "done" && plan && !plan.done) {
        row.delivery = "awaiting-owner";
        row.conditions.push("registered plan/ticket authority does not declare completion");
      }
      for (const ref of unit.references) {
        await verifyReference(ref);
        row.evidence.push(`${ref.path}@${ref.sha256}`);
      }
    } catch (error) {
      row.delivery = /stale|changed|concurrent|mismatch/u.test((error as Error).message) ? "stale" : "unknown";
      row.conditions.push(error instanceof PlanAuthorityRefusal
        ? `registered plan refused: ${error.message}`
        : "evidence lookup incomplete: refresh execution and source references");
    }
    if (unit.decisions.length > 0) row.conditions.push(...unit.decisions.map((decision) => `unresolved: ${decision}`));
    if (unit.disposition === "deferred") row.conditions.push(`deferred: ${unit.reason}. Revisit: ${unit.revisit}. Active attempts are unchanged.`);
    if (unit.disposition === "split") row.conditions.push(`split: ${unit.reason}. This identity is retained for history.`);
    rows.push(row);
  }
  // Dependencies are an advisory condition only, never an execution authorization.
  for (const unit of currentUnits(group)) {
    const row = rows.find((value) => value.id === unit.id)!;
    for (const prerequisite of unit.prerequisites) {
      const target = currentUnit(group, prerequisite.unit);
      let satisfied = target.revision === prerequisite.revision && target.disposition === "active";
      if (prerequisite.kind === "implementation") satisfied &&= rows.find((value) => value.id === target.id)?.delivery === "done";
      else {
        const accepted = group.acceptances.filter((value) => value.unit === target.id && value.revision === prerequisite.revision && value.contract === prerequisite.contract).at(-1);
        satisfied &&= accepted !== undefined;
        if (accepted) {
          try { for (const ref of accepted.evidence) await verifyReference(ref); } catch { satisfied = false; }
        }
      }
      if (!satisfied) row.conditions.push(`blocked prerequisite: ${prerequisite.kind} ${target.id}@${prerequisite.revision}: ${prerequisite.contract}`);
    }
    if (row.delivery === "todo" && row.conditions.some((condition) => /^(blocked prerequisite|unresolved):/u.test(condition))) row.delivery = "blocked";
    if (row.delivery === "done" && row.conditions.some((condition) => condition.startsWith("unresolved:"))) row.delivery = "awaiting-owner";
  }
  return { schema: "awsf/checklist/v1", group: group.id, revision: group.revision, head: group.head, asOf, rows };
}
