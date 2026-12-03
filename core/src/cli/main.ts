#!/usr/bin/env -S node --experimental-strip-types

import { randomUUID } from "node:crypto";
import { assertPreparationCheckout } from "../preflight/checkout.ts";
import { CLI_BOOLEAN_FLAGS, CLI_COMMANDS } from "./command-table.ts";
export { CLI_BOOLEAN_FLAGS, CLI_COMMANDS } from "./command-table.ts";
import { existsSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import { toConfigSnapshotJson } from "../config/effective-config.ts";
import { loadConfig } from "../config/load.ts";
import { loadCatalog } from "../registry/catalog.ts";
import { resolvePlanSources } from "../registry/plan-source.ts";
import { resolveStateRoot } from "../persistence/platform-paths.ts";
import { PlanTicketReader } from "../persistence/plan-tickets.ts";
import { callCeilingsOf, type Tier } from "../state/tiers.ts";
import { resolveTicketPlanSources } from "../api/routes.ts";
import { selectShiftTickets, type ShiftSelection } from "../workflow/shift/select.ts";
import { SHIFT_TIER_FLOOR, SHIFT_WORKFLOW_ID } from "../workflow/shift/compile.ts";
import { processOwnerTerminal, type OwnerTerminal } from "./tty.ts";
import { adoptCommand } from "./commands/adopt.ts";
import { backlogCommand } from "./commands/backlog.ts";
import { alsoLightLine, alsoPlanLine, lightBacklogLines, lightCountLine, lightTierLabel } from "./commands/light-tickets.ts";
import { cancelCommand } from "./commands/cancel.ts";
import { doctorCommand } from "./commands/doctor.ts";
import { gatherDoctorRows } from "../doctor/gather.ts";
import { buildDoctorReport } from "../doctor/report.ts";
import { jevDoctorRow } from "../decision/jev-doctor.ts";
import { dashCommand, gcCommand, rebuildCommand } from "./commands/operator.ts";
import { createDashboardProjection } from "./commands/dashboard-projection.ts";
import { journeyCommand } from "./commands/journey.ts";
import { previewCommand } from "./commands/preview.ts";
import { initCommand } from "./commands/init.ts";
import { listProjects, registerProject, showProject, verifyRegisteredProject } from "./commands/project.ts";
import { landCommand } from "./commands/land.ts";
import { renderDegradationAdvice } from "../lifecycle/renderer.ts";
import { nextCommand } from "./commands/next.ts";
import { preflightCommand, renderPreflightLines } from "./commands/preflight.ts";
import { newCommand } from "./commands/new.ts";
import { parseTicketSelection, sealPlanTicketSelection, sealLightTicketSelection, lightTicketStore } from "./commands/ticket-selection.ts";
import { closeCommand } from "./commands/close.ts";
import { PlanRefUnknown, resolvePlanRef } from "./commands/plan-ref.ts";
import { relateCommand } from "./commands/relate.ts";
import { publishCommand } from "./commands/publish.ts";
import { grantCommand } from "./commands/grant.ts";
import { raiseCommand } from "./commands/raise.ts";
import { degradeReviewCommand } from "./commands/degrade-review.ts";
import { attributeCommand } from "./commands/attribute.ts";
import { confirmCommand } from "./commands/confirm.ts";
import { proveCommand } from "./commands/prove.ts";
import { routesListCommand } from "./commands/routes.ts";
import { METRICS_USAGE, metricsCommand } from "./commands/metrics.ts";
import { METRICS_EXPORT_USAGE, metricsExportCommand } from "./commands/metrics-export.ts";
import { advisoryRole, metricsAdviceCommand } from "./commands/metrics-advisory.ts";
import { assertRoutesReachWorkflow, formatRouteOverride, parseRouteFlags, predictSameProviderReviewFor } from "../workflow/route-flags.ts";
import { quotaCommand } from "./commands/quota.ts";
import { TRAPS_USAGE, trapsCommand } from "./commands/traps.ts";
import { stageCommand } from "./commands/stage.ts";
import { locateAttempt, readAttempt } from "./commands/attempt.ts";
import { recordShadowProposal } from "../delegate/shadow.ts";
import type { DecisionRecord } from "../contracts/decision-record.ts";
import { retryCommand } from "./commands/retry.ts";
import { seedCommand } from "./commands/seed.ts";
import { reviewCommand } from "./commands/review.ts";
import { reworkCommand } from "./commands/rework.ts";
import { runStubCommand } from "./commands/run.ts";
import { runProductionCommand, resumeProductionCommand, stopFactsPhases, type ProductionRunOptions } from "./commands/production-run.ts";
import { defaultWorktreeRoot, startCommand, type StartCommandOptions } from "./commands/start.ts";
import { statusCommand, statusJson } from "./commands/status.ts";
import { intakeRequest, listTickets, showTicket, ticketStoreFor, ticketStoreForPlan } from "./commands/ticket.ts";
import { watchCommand } from "./commands/watch.ts";
import { selectWorkflow, workflowsCommand } from "./commands/workflows.ts";
import { assertShiftAdmission, assessShiftAdmission, parseMilestoneSelection, sealShiftSelection, shiftPlanReadout } from "./commands/shift.ts";

const USAGE = `usage: awsf init [path] --project <slug>\n       awsf <${CLI_COMMANDS.join("|")}> [task] [options]`;

interface ParsedArgs {
  readonly positionals: readonly string[];
  readonly flags: Readonly<Record<string, string>>;
  readonly repositories: readonly string[];
  readonly files: readonly string[];
  /** Repeatable: one `--route` per phase, in the order they were written. */
  readonly routes: readonly string[];
  /**
   * Repeatable: `--milestone M4 --milestone M5` and `--milestone M4,M5` spell
   * the same ordered selection; `parseMilestoneSelection` (shift.ts) splits
   * each entry on its commas, so either form — or a mix of both — lands here
   * as one flat list before that split runs.
   */
  readonly milestones: readonly string[];
  readonly tickets: readonly string[];
  /** Repeatable: `awsf preflight`'s three driver inputs, each kept in the order written. */
  readonly where: readonly string[];
  readonly read: readonly string[];
  readonly consulted: readonly string[];
  readonly noTrap?: { readonly because: string; readonly reason: string };
}

export function parseArgs(args: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string>();
  const repositories: string[] = [];
  const files: string[] = [];
  const routes: string[] = [];
  const milestones: string[] = [];
  const tickets: string[] = [];
  const lists = { where: [] as string[], read: [] as string[], consulted: [] as string[] };
  const assign = (key: string, value: string): void => {
    if (key === "repository") repositories.push(value);
    else if (key === "route") routes.push(value);
    else if (key === "file") files.push(value);
    else if (key === "milestone") milestones.push(value);
    else if (key === "ticket") tickets.push(value);
    else if (Object.hasOwn(lists, key)) lists[key as keyof typeof lists].push(value);
    else flags.set(key, value);
  };
  let noTrap: ParsedArgs["noTrap"];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const linkKey = equals > 2 ? arg.slice(2, equals) : arg.slice(2);
    if (linkKey === "no-trap") {
      if (noTrap !== undefined) throw new Error("--no-trap may be given only once");
      const because = equals > 2 ? arg.slice(equals + 1) : args[++index];
      const reason = args[++index];
      if (because === undefined || because.startsWith("--") || reason === undefined || reason.startsWith("--")) {
        throw new Error('--no-trap requires <kind> "<why>"');
      }
      noTrap = { because, reason };
      continue;
    }
    if (linkKey === "trap" && flags.has("trap")) throw new Error("--trap may be given only once");
    if (equals > 2) {
      const key = arg.slice(2, equals);
      const value = arg.slice(equals + 1);
      assign(key, value);
      continue;
    }
    const key = arg.slice(2);
    const value = args[index + 1];
    if (CLI_BOOLEAN_FLAGS.has(key)) {
      // `--stub true`, `--tier T2`, `--live-ms 0`: the value spelling is what
      // every other flag in this CLI uses, so a driver types `--evidence true`
      // and used to bind the task id to `true` — silently, with the error
      // telling them to create a task by that name. Consume the token when it
      // IS the boolean, and only then; `--evidence TASK` must still leave TASK
      // a positional. A task literally named `true` or `false` is spelled
      // `--evidence=true TASK`.
      const spelled = value === "true" || value === "false";
      flags.set(key, spelled ? value : "true");
      if (spelled) index += 1;
      continue;
    }
    if (value === undefined || value.startsWith("--")) throw new Error(`--${key} requires a value`);
    assign(key, value);
    index += 1;
  }
  return { positionals, flags: Object.fromEntries(flags), repositories, routes, files, milestones, tickets, ...lists,
    ...(noTrap === undefined ? {} : { noTrap }) };
}

/** The shift selection both `awsf shift plan` and `awsf new --workflow shift` read, and the tier it derives. */
async function shiftSelectionFor(
  cwd: string,
  stem: string,
  milestones: readonly string[],
): Promise<{ selection: ShiftSelection; tier: Tier }> {
  const reader = new PlanTicketReader(resolveTicketPlanSources(cwd));
  const records = (await reader.load()).flatMap((group) => group.records);
  const selection = selectShiftTickets(stem, milestones, records);
  const tier: Tier = selection.tier === null ? SHIFT_TIER_FLOOR : (Math.max(SHIFT_TIER_FLOOR, selection.tier) as Tier);
  return { selection, tier };
}

function commandEnvironment(env: NodeJS.ProcessEnv): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

class PlanSelectionRequiredError extends Error {
  readonly candidates: readonly string[];

  constructor(candidates: readonly string[]) {
    super("--plan is required when this catalog has no default plan");
    this.name = "PlanSelectionRequiredError";
    this.candidates = candidates;
  }
}

/**
 * The line that heads a listing read from the flat store because the
 * repository has no awsf.project.yaml (B7-05, owner call O8). That store is
 * the light tier and belongs to no plan (inv 12), so the listing says so
 * rather than passing for a plan's ticket set; a `--plan` it could not
 * resolve is named, not silently dropped.
 */
export function lightTierListingLabel(requestedPlan: string | undefined): string {
  const label = "light tier: no awsf.project.yaml, so this is the flat specs/tickets set, which belongs to no plan";
  return requestedPlan === undefined ? label : `${label}; --plan ${requestedPlan} was not resolved`;
}

/**
 * The refusal for a declared default plan whose registered ticket directory
 * does not exist (B7-06, owner call O8). The flat specs/tickets set is not
 * substituted for it: that set is the light tier and belongs to no plan.
 */
export class DefaultPlanTicketsMissing extends Error {
  constructor(planStem: string, directory: string) {
    super(`default plan ${JSON.stringify(planStem)} has no ticket directory at ${JSON.stringify(directory)}; `
      + "the flat specs/tickets set is the light tier and belongs to no plan, so it is not listed in its place");
    this.name = "DefaultPlanTicketsMissing";
  }
}

interface TicketListing {
  readonly store: ReturnType<typeof ticketStoreFor>;
  readonly plan?: string;
  /** Printed before the listing when the store is not a resolved plan's set. */
  readonly label?: string;
}

/** Uses a catalog when present, while retaining the original self-placed store otherwise. */
async function ticketStoreForList(repository: string, requestedPlan: string | undefined): Promise<TicketListing> {
  let source: string;
  try {
    source = await readFile(resolve(repository, "awsf.project.yaml"), "utf8");
  } catch (error) {
    // Owner call O8 (R): with no catalog the flat store stays readable, labelled light tier.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { store: ticketStoreFor(repository), label: lightTierListingLabel(requestedPlan) };
    }
    throw error;
  }

  const catalog = loadCatalog(source);
  const resolved = resolvePlanSources(resolve(repository, "awsf.project.yaml"), catalog);
  const candidates = resolved.map((plan) => basename(plan.planPath, ".html"));
  const planStem = requestedPlan ?? catalog.plans.default;
  if (planStem === undefined) {
    if (candidates.length > 1) throw new PlanSelectionRequiredError(candidates);
    if (candidates.length === 0) throw new Error(`catalog ${JSON.stringify(resolve(repository, "awsf.project.yaml"))} resolved no plan sources`);
    const plan = candidates[0]!;
    return { store: ticketStoreForPlan(resolved, plan), plan };
  }

  const store = ticketStoreForPlan(resolved, planStem);
  // B7-06, owner call O8 (R): this used to fall back to the flat store "until
  // Task 20 moves the existing flat default set". W04 task 20 has landed
  // (b4fca7a), so the shim's reason is gone, and reading the flat set here
  // would present the light tier, which belongs to no plan, as the default
  // plan's tickets — pairing by directory existence, which inv 12 forbids.
  if (!existsSync(store.directory) && planStem === catalog.plans.default) {
    throw new DefaultPlanTicketsMissing(planStem, store.directory);
  }
  return { store, plan: planStem };
}

async function ticketReadSelection(repository: string, flags: ParsedArgs["flags"]): Promise<TicketListing> {
  if (flags.light !== "true") return ticketStoreForList(repository, flags.plan);
  if (flags.plan !== undefined) {
    throw new Error("--light reads the flat light store, which belongs to no plan; it cannot be combined with --plan");
  }
  const store = await lightTicketStore(repository);
  const label = existsSync(resolve(repository, "awsf.project.yaml"))
    ? lightTierLabel(repository, store)
    : lightTierListingLabel(undefined);
  return { store, label };
}

function ownerTerminal(provided: OwnerTerminal | undefined): OwnerTerminal {
  return provided ?? processOwnerTerminal();
}

export function cliWorktreeRoot(flag: string | undefined, envVal: string | undefined, stateRoot: string): string {
  const envClean = envVal !== undefined && envVal.trim() !== "" ? envVal : undefined;
  return resolve(flag ?? envClean ?? defaultWorktreeRoot(stateRoot));
}

export interface CliMainOptions {
  readonly argv?: readonly string[];
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly terminal?: OwnerTerminal;
  readonly writeOut?: (line: string) => void;
  readonly writeError?: (line: string) => void;
  /** In-process stub route for intake journeys; start still enforces K1. */
  readonly intakeExecution?: {
    readonly preflight: NonNullable<StartCommandOptions["preflight"]>;
    readonly infrastructure: NonNullable<ProductionRunOptions["infrastructure"]>;
  };
}

/**
 * The shadow owner (W19 task 5): after a run or resume returns, record what
 * the Delegate would propose at the stop it reached. It never changes the
 * command's result or output. Under the test runner (NODE_TEST_CONTEXT) the key
 * is withheld, so no test run can make a live Jev call; the proposal records
 * jev-unavailable instead.
 */
export function shadowStopEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  underTest = process.env.NODE_TEST_CONTEXT !== undefined,
): Readonly<Record<string, string | undefined>> {
  return underTest || env.NODE_TEST_CONTEXT !== undefined
    ? { ...env, OPENROUTER_API_KEY: undefined }
    : env;
}

export async function shadowStop(
  attemptDir: string,
  config: Parameters<typeof stopFactsPhases>[0]["config"],
  configPath: string,
  env: Readonly<Record<string, string | undefined>>,
  projectDecision?: (record: DecisionRecord) => void,
): Promise<void> {
  try {
    const jevEnv = shadowStopEnvironment(env);
    await recordShadowProposal({
      attemptDir,
      env: jevEnv,
      phases: async () => {
        const { phases, roles } = await stopFactsPhases({ config, configPath }, await readAttempt(attemptDir));
        return { config: { phases }, roles };
      },
      ...(projectDecision === undefined ? {} : { projectDecision }),
    });
  } catch {
    // The shadow owner only observes. A failure here leaves the run exactly as it returned.
  }
}

export async function main(options: CliMainOptions = {}): Promise<number> {
  const argv = options.argv ?? process.argv.slice(2);
  const cwd = resolve(options.cwd ?? process.cwd());
  const env = options.env ?? process.env;
  const out = options.writeOut ?? ((line: string): void => { process.stdout.write(`${line}\n`); });
  const err = options.writeError ?? ((line: string): void => { process.stderr.write(`${line}\n`); });
  try {
    const command = argv[0];
    if (command === undefined) throw new Error(USAGE);
    const parsed = parseArgs(argv.slice(1));
    if (parsed.flags["state-root"] !== undefined && parsed.flags["state-root"].trim() === "") throw new Error("--state-root must not be empty");
    if (parsed.flags["worktree-root"] !== undefined && parsed.flags["worktree-root"].trim() === "") throw new Error("--worktree-root must not be empty");
    if (parsed.tickets.length > 0 && command !== "new" && command !== "close") throw new Error("--ticket is supported only by awsf new and awsf close");
    const stateRoot = parsed.flags["state-root"] === undefined
      ? resolveStateRoot(env)
      : resolve(parsed.flags["state-root"]);
    if (command === "group") {
      // Loaded only on the planning route. Ordinary attempts never read a group or packet.
      const { groupCommand } = await import("./commands/group.ts");
      const text = await groupCommand({ args: argv.slice(1), stateRoot, cwd,
        ...(options.terminal === undefined ? {} : { terminal: options.terminal }) });
      if (options.writeOut) options.writeOut(text);
      else process.stdout.write(text);
      return 0;
    }
    if (command === "traps") {
      if (parsed.positionals.length > 0 || Object.keys(parsed.flags).some(key => key !== "json" && key !== "state-root")
        || parsed.noTrap !== undefined || parsed.repositories.length > 0 || parsed.files.length > 0 || parsed.routes.length > 0
        || parsed.milestones.length > 0 || parsed.where.length > 0 || parsed.read.length > 0 || parsed.consulted.length > 0) {
        throw new Error(TRAPS_USAGE);
      }
      const result = await trapsCommand(stateRoot);
      for (const line of parsed.flags.json === "true" ? [JSON.stringify(result.model)] : result.lines) out(line);
      return result.exitCode;
    }
    if (command === "doctor") {
      const [operatorDoctor, decisionDoctor] = await Promise.all([
        doctorCommand(stateRoot),
        jevDoctorRow({ catalogPath: resolve(cwd, "awsf.project.yaml"), env }),
      ]);
      const report = buildDoctorReport(
        operatorDoctor,
        decisionDoctor,
        await gatherDoctorRows({ cwd, stateRoot, env: commandEnvironment(env) }),
      );
      for (const line of parsed.flags.json === "true" ? [JSON.stringify(report)] : report.lines) out(line);
      return report.healthy ? 0 : 1;
    }
    if (command === "gc") {
      const candidates = await gcCommand(stateRoot);
      if (candidates.length === 0) out("No cleanup candidates. awsf gc lists only and deletes nothing.");
      else for (const candidate of candidates) out(candidate);
      return 0;
    }
    if (command === "dash") {
      const configPath = resolve(parsed.flags.config ?? `${cwd}/awsf.config.yaml`);
      const config = loadConfig(await readFile(configPath, "utf8"));
      const port = parsed.flags.port === undefined ? undefined : Number(parsed.flags.port);
      if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65_535)) throw new Error("--port must be an integer from 1 through 65535");
      return (await dashCommand({ cwd, write: out, config, dbPath: resolve(stateRoot, "awsf.db"), ...(port === undefined ? {} : { port }) })) === "not-built" ? 1 : 0;
    }
    if (command === "db") {
      if (parsed.positionals[0] !== "rebuild" || parsed.positionals.length !== 1) throw new Error("usage: awsf db rebuild [--state-root PATH]");
      const report = await rebuildCommand(stateRoot);
      if (report.ok) {
        out(`Rebuilt ${report.targetPath}: ${report.sessions} session(s), ${report.records} record(s).`);
        return 0;
      }
      out(`Rebuild refused: ${report.reason}; candidate retained at ${report.candidatePath}`);
      return 1;
    }
    if (command === "quota") {
      if (parsed.positionals.length !== 0) throw new Error("usage: awsf quota [--catalog PATH] [--state-root PATH]");
      const report = await quotaCommand({
        catalogPath: resolve(parsed.flags.catalog ?? `${cwd}/awsf.project.yaml`),
        stateRoot,
        env: commandEnvironment(env),
      });
      for (const line of report.lines) out(line);
      return 0;
    }
    if (command === "stage") {
      const unsupportedFlags = Object.keys(parsed.flags).filter((flag) => flag !== "catalog" && flag !== "state-root");
      if (parsed.positionals.length !== 0 || parsed.repositories.length !== 0 || unsupportedFlags.length !== 0) {
        throw new Error("usage: awsf stage [--catalog PATH] [--state-root PATH]");
      }
      for (const line of await stageCommand({
        catalogPath: resolve(parsed.flags.catalog ?? `${cwd}/awsf.project.yaml`),
        stateRoot,
      })) out(line);
      return 0;
    }
    if (command === "backlog") {
      if (parsed.positionals.length !== 0) throw new Error("usage: awsf backlog [--state-root PATH] [--plan <stem> | --light]");
      try {
        const listing = await ticketReadSelection(cwd, parsed.flags);
        if (listing.label !== undefined) out(listing.label);
        const lines = listing.plan === undefined
          ? await lightBacklogLines(listing.store)
          : await backlogCommand(listing.store, resolve(stateRoot, "awsf.db"));
        for (const line of lines) out(line);
        if (listing.plan !== undefined) {
          const light = await lightCountLine(cwd);
          if (light !== null) out(light);
        }
        return 0;
      } catch (error) {
        if (!(error instanceof PlanSelectionRequiredError)) throw error;
        out(`plan candidates: ${error.candidates.join(", ")}`);
        return 1;
      }
    }
    if (command === "ticket") {
      const action = parsed.positionals[0];
      if (action === "list" && parsed.positionals.length === 1) {
        try {
          const listing = await ticketReadSelection(cwd, parsed.flags);
          if (listing.label !== undefined) out(listing.label);
          for (const line of await listTickets(listing.store)) out(line);
          if (listing.plan !== undefined) {
            const light = await lightCountLine(cwd);
            if (light !== null) out(light);
          }
          return 0;
        } catch (error) {
          if (!(error instanceof PlanSelectionRequiredError)) throw error;
          out(`plan candidates: ${error.candidates.join(", ")}`);
          return 1;
        }
      }
      if (action === "show" && parsed.positionals.length === 2) {
        const listing = await ticketReadSelection(cwd, parsed.flags);
        const id = parsed.positionals[1]!;
        if (listing.label !== undefined) out(listing.label);
        for (const line of await showTicket(listing.store, id)) out(line);
        if (listing.plan !== undefined) {
          const other = await alsoLightLine(cwd, listing.plan, id);
          if (other !== null) out(other);
        } else if (parsed.flags.light === "true") {
          // An explicit light read does not depend on plan resolution succeeding.
          try {
            const plan = await ticketStoreForList(cwd, undefined);
            if (plan.plan !== undefined) {
              const other = await alsoPlanLine(plan.store, plan.plan, id);
              if (other !== null) out(other);
            }
          } catch { /* No readable default plan to name. */ }
        }
        return 0;
      }
      if (action !== "new" && action !== "refine") {
        throw new Error("usage: awsf ticket <new ID INTENT|refine ID INTENT|list [--light]|show ID [--light]>");
      }
      const id = parsed.positionals[1] ?? "";
      const intent = parsed.positionals.slice(2).join(" ");
      if (parsed.flags.plan !== undefined) throw new Error("ticket new/refine use the flat light store, never a paired --plan ticket");
      // Creation/refinement always use the flat store, not the catalog's default paired plan.
      const store = await lightTicketStore(cwd);
      const loaded = await store.load();
      const existing = loaded.find((record) => record.ticket?.id === id);
      if (action === "new" && existing !== undefined) throw new Error(`ticket ${id} already exists; use awsf ticket refine`);
      const request = intakeRequest(action, id, intent, existing, relative(cwd, resolve(store.directory, `${id}.md`)).split(sep).join("/"));
      const configPath = resolve(parsed.flags.config ?? `${cwd}/awsf.config.yaml`);
      const config = loadConfig(await readFile(configPath, "utf8"));
      if (!config.workflows.enabled.includes("intake")) throw new Error("the intake workflow is not enabled");
      await assertPreparationCheckout({ repository: cwd });
      const project = parsed.flags.project ?? config.project.slug;
      // Each intake/refinement is a distinct task-lifetime budget. Reusing a
      // prior T0 task would either collide or make a second refinement inherit
      // its already-spent one-call ceiling.
      const taskId = `ticket-${action}-${id}-${randomUUID()}`;
      const projection = createDashboardProjection(stateRoot, err);
      try {
        const created = await newCommand({
          stateRoot, project, taskId, repository: cwd, request, workflow: "intake", tier: 0,
          configSnapshotJson: toConfigSnapshotJson(config),
          callCeilings: callCeilingsOf(config.risk.call_ceiling),
          allowance: config.risk.correction_allowance,
          projectRecord: projection.project,
        });
        // Intake remains one step: freshness is exempt, but start always
        // enforces K1's closure field before preparing a tree or buying a call.
        await startCommand({
          attemptDir: created.attemptDir,
          worktreeRoot: cliWorktreeRoot(parsed.flags["worktree-root"], env.AWSF_WORKTREE_ROOT, stateRoot),
          configPath,
          ...(options.intakeExecution === undefined ? {} : { preflight: options.intakeExecution.preflight }),
          projectRecord: projection.project,
        });
        let status;
        try {
          status = await runProductionCommand({
            attemptDir: created.attemptDir, stateRoot, config, configPath,
            ...(options.intakeExecution === undefined ? {} : { infrastructure: options.intakeExecution.infrastructure }),
            projectRecord: projection.project,
            assertAdvancement: projection.assertAdvancement,
            assertLaunchProjection: projection.assertLaunchPermitted,
          });
        } catch (error) {
          // A run that seals the attempt and then reports it by throwing still stopped (B7-36).
          await shadowStop(created.attemptDir, config, configPath, env, projection.projectDecision);
          throw error;
        }
        await shadowStop(created.attemptDir, config, configPath, env, projection.projectDecision);
        out(`${status.lifecycleState}: ${status.nextAction}`);
        if (status.lifecycleState === "AWAITING_OWNER") out(`Validated intake result for ${id}; ${status.nextAction}`);
        return status.lifecycleState === "AWAITING_OWNER" ? 0 : 1;
      } finally {
        projection.close();
      }
    }

    if (command === "init") {
      if (parsed.positionals.length > 1) throw new Error("usage: awsf init [path] --project <slug>");
      const slug = parsed.flags.project;
      if (slug === undefined) throw new Error("usage: awsf init [path] --project <slug>");
      const result = await initCommand({ path: parsed.positionals[0] ?? cwd, slug });
      out(result.line);
      return 0;
    }

    if (command === "workflows") {
      if (parsed.positionals.length !== 0 || parsed.repositories.length !== 0) {
        throw new Error("usage: awsf workflows [--config PATH]");
      }
      const configPath = resolve(parsed.flags.config ?? `${cwd}/awsf.config.yaml`);
      const config = loadConfig(await readFile(configPath, "utf8"));
      for (const line of workflowsCommand(config)) out(line);
      return 0;
    }

    if (command === "shift") {
      // Read-only pre-flight: it reads the catalog, tickets, config and metrics.
      // The task-class join reads sealed status metadata and may launch Git to
      // read ticket blobs at the recorded base. No agent phase runs, no call is
      // reserved and no manifest is written: `awsf new --workflow shift` seals
      // the same selection and binds it to the attempt it creates.
      if (parsed.positionals[0] !== "plan" || parsed.positionals.length !== 2) {
        throw new Error("usage: awsf shift plan <stem> --milestone <Mx>[,<My>,...] [--config PATH]");
      }
      const stem = parsed.positionals[1]!;
      const milestones = parseMilestoneSelection(parsed.milestones);
      const { selection, tier } = await shiftSelectionFor(cwd, stem, milestones);
      const configPath = resolve(parsed.flags.config ?? `${cwd}/awsf.config.yaml`);
      const config = loadConfig(await readFile(configPath, "utf8"));
      const admission = assessShiftAdmission(selection.tickets.length + 1, tier, callCeilingsOf(config.risk.call_ceiling));
      for (const line of shiftPlanReadout({
        plan: stem,
        milestones: selection.milestones,
        tickets: selection.tickets.map((record) => ({ id: record.ticket.id, title: record.ticket.title })),
        admission,
      })) out(line);
      for (const line of await metricsAdviceCommand({
        dbPath: resolve(stateRoot, "awsf.db"), extractedAt: new Date().toISOString(),
        config, selection, allowUnavailableProjection: true,
      })) out(line);
      assertShiftAdmission(admission, `shift plan ${stem} --milestone ${milestones.join(",")}`);
      return 0;
    }

    if (command === "routes") {
      // Read-only vocabulary. It starts no process, runs no phase and reserves
      // no call, so a driving session may consult it as often as it needs to.
      if (parsed.positionals[0] !== "list" || parsed.positionals.length !== 1) {
        throw new Error("usage: awsf routes list [--config PATH]");
      }
      const configPath = resolve(parsed.flags.config ?? `${cwd}/awsf.config.yaml`);
      const config = loadConfig(await readFile(configPath, "utf8"));
      for (const line of await routesListCommand({ config })) out(line);
      return 0;
    }

    if (command === "metrics") {
      // Read-only: projection and sealed ticket blobs only; no agent starts or state changes.
      if (parsed.positionals[0] === "export") {
        if (parsed.positionals.length !== 1 || parsed.milestones.length !== 0 || parsed.repositories.length !== 0 ||
            Object.keys(parsed.flags).some((flag) => !["output", "state-root"].includes(flag))) {
          throw new Error(METRICS_EXPORT_USAGE);
        }
        for (const line of metricsExportCommand({ stateRoot, extractedAt: new Date().toISOString(), repository: cwd,
          ...(parsed.flags.output === undefined ? {} : { output: parsed.flags.output }),
        })) out(line);
        return 0;
      }
      const advise = parsed.flags.advise === "true";
      const allowedFlags = advise
        ? ["advise", "plan", "role", "config", "state-root"]
        : ["role", "task-class", "source", "started-before", "json", "state-root", "advise"];
      const unsupportedFlags = Object.keys(parsed.flags).filter((flag) => !allowedFlags.includes(flag));
      if (advise && parsed.flags.json !== undefined) throw new Error("--advise cannot be combined with --json");
      if (parsed.positionals.length !== 0 || unsupportedFlags.length !== 0) throw new Error(METRICS_USAGE);
      if (advise) {
        const role = advisoryRole(parsed.flags.role);
        const milestones = parseMilestoneSelection(parsed.milestones);
        if ((parsed.flags.plan === undefined) !== (milestones.length === 0)) {
          throw new Error("--advise selection requires both --plan <stem> and --milestone <Mx>[,...]");
        }
        const selected = parsed.flags.plan === undefined ? undefined : await shiftSelectionFor(cwd, parsed.flags.plan, milestones);
        const config = loadConfig(await readFile(resolve(parsed.flags.config ?? `${cwd}/awsf.config.yaml`), "utf8"));
        for (const line of await metricsAdviceCommand({
          dbPath: resolve(stateRoot, "awsf.db"), extractedAt: new Date().toISOString(), config,
          ...(role === undefined ? {} : { role }),
          ...(selected === undefined ? {} : { selection: selected.selection }),
        })) out(line);
        return 0;
      }
      if (parsed.milestones.length !== 0) throw new Error("--milestone requires --advise and --plan");
      for (const line of metricsCommand({
        dbPath: resolve(stateRoot, "awsf.db"),
        extractedAt: new Date().toISOString(),
        json: parsed.flags.json === "true",
        ...(parsed.flags.role === undefined ? {} : { role: parsed.flags.role }),
        ...(parsed.flags["task-class"] === undefined ? {} : { taskClass: parsed.flags["task-class"] }),
        ...(parsed.flags.source === undefined ? {} : { source: parsed.flags.source }),
        ...(parsed.flags["started-before"] === undefined ? {} : { startedBefore: parsed.flags["started-before"] }),
      })) out(line);
      return 0;
    }

    if (command === "project") {
      const action = parsed.positionals[0];
      if (action === "register" && parsed.positionals.length === 1) {
        const catalogPath = parsed.flags.catalog;
        if (catalogPath === undefined || parsed.repositories.length === 0) {
          throw new Error("usage: awsf project register --catalog <path> --repository <id>=<absolute-path> [...]");
        }
        const result = await registerProject({ stateRoot, catalogPath: resolve(catalogPath), repositories: parsed.repositories });
        out(result.line);
        return 0;
      }
      if (action === "list" && parsed.positionals.length === 1) {
        for (const line of await listProjects(stateRoot)) out(line);
        return 0;
      }
      if (action === "show" && parsed.positionals.length === 2) {
        for (const line of await showProject(stateRoot, parsed.positionals[1]!)) out(line);
        return 0;
      }
      if (action === "verify" && parsed.positionals.length === 2) {
        const report = await verifyRegisteredProject(stateRoot, parsed.positionals[1]!);
        for (const line of report.lines) out(line);
        return report.ok ? 0 : 1;
      }
      throw new Error("usage: awsf project <register|list|show|verify> [options]");
    }

    // `awsf close --commit` closes owner-gate rows on a commit's evidence and names
    // no task; every other command below takes one.
    const taskId = command === "close" && parsed.flags.commit !== undefined ? "" : parsed.positionals[0];
    if (taskId === undefined) throw new Error(USAGE);
    const configPath = resolve(parsed.flags.config ?? `${cwd}/awsf.config.yaml`);
    const config = loadConfig(await readFile(configPath, "utf8"));
    const project = parsed.flags.project ?? config.project.slug;
    const selectedAttempt = parsed.flags.attempt === undefined ? undefined : Number(parsed.flags.attempt);
    // next is intentionally before projection construction, which can write SQLite.
    if (command === "next") {
      const allowed = new Set(["attempt", "json", "project", "state-root", "config", "worktree-root"]);
      if (parsed.positionals.length !== 1 || parsed.repositories.length !== 0 || parsed.files.length !== 0 ||
          parsed.routes.length !== 0 || parsed.milestones.length !== 0 || Object.keys(parsed.flags).some(flag => !allowed.has(flag))) {
        throw new Error("usage: awsf next <task> [--attempt n] [--json]");
      }
      const located = await locateAttempt(stateRoot, project, taskId, selectedAttempt);
      const result = await nextCommand(located.attemptDir, {
        stateRoot, config,
        worktreeRoot: cliWorktreeRoot(parsed.flags["worktree-root"], env.AWSF_WORKTREE_ROOT, stateRoot),
      });
      if (parsed.flags.json === "true") out(JSON.stringify(result.model));
      else for (const line of result.lines) out(line);
      return 0;
    }
    const projection = createDashboardProjection(stateRoot, err);

    try {
    if (command === "seed") {
      const allowed = new Set(["from", "source-attempt", "sha", "request", "instruction", "workflow", "config", "project", "state-root"]);
      if (parsed.positionals.length !== 1 || parsed.repositories.length !== 0 || Object.keys(parsed.flags).some((key) => !allowed.has(key) || argv.filter((arg) => arg === `--${key}`).length > 1) ||
          parsed.flags.from === undefined || parsed.flags["source-attempt"] === undefined || parsed.flags.sha === undefined || parsed.flags.request === undefined) {
        throw new Error('usage: awsf seed <new-task> --from <source-task> --source-attempt <n> --sha <full-SHA> --request "<fresh intent>" [--workflow <T2-workflow>] [--instruction "<supplement>"] [--route <phase>=<adapter>/<provider>/<model>@<effort>]...');
      }
      const result = await seedCommand({ stateRoot, project, repository: cwd, targetTaskId: taskId,
        sourceTaskId: parsed.flags.from, sourceAttempt: Number(parsed.flags["source-attempt"]), candidateSha: parsed.flags.sha,
        request: parsed.flags.request, workflow: parsed.flags.workflow ?? "build-review",
        ...(parsed.flags.instruction === undefined ? {} : { instruction: parsed.flags.instruction }),
        routes: parsed.routes, config, configPath, terminal: ownerTerminal(options.terminal), projectRecord: projection.project,
      });
      if (!result.confirmed) { out("Seed declined. No target created and no call spent."); return 1; }
      out(`Created ${project}/${taskId} in DRAFT, seeded from exact candidate ${result.status.seed!.seedCandidateSha}.`);
      out(result.status.nextAction);
      return 0;
    }
    if (command === "new") {
      if (parsed.repositories.length !== 0) throw new Error("--repository is not supported by awsf new");
      const request = parsed.positionals.slice(1).join(" ").trim();
      if (request.length === 0) throw new Error("awsf new requires a request after the task id");
      const selection = selectWorkflow(
        config,
        parsed.flags.workflow ?? config.project.default_workflow,
        parsed.flags.tier,
      );
      const { workflow } = selection;
      let { tier } = selection;
      if (parsed.tickets.length > 0) {
        if (workflow === SHIFT_WORKFLOW_ID) throw new Error("--ticket cannot select a shift; use --milestone");
      }
      // A shift seals its selection here, from `--plan` and `--milestone`,
      // and the attempt stores the manifest (Q5). Its tier is derived from
      // the selected tickets, so a `--tier` that disagrees is refused before
      // the attempt exists rather than when `awsf start` compiles it.
      let shift: Awaited<ReturnType<typeof sealShiftSelection>> | undefined;
      if (workflow === SHIFT_WORKFLOW_ID) {
        if (parsed.flags.plan === undefined || parsed.milestones.length === 0) {
          throw new Error(`workflow ${JSON.stringify(workflow)} requires --plan <stem> and --milestone <Mx>[,<My>,...]`);
        }
        const selected = await shiftSelectionFor(cwd, parsed.flags.plan, parseMilestoneSelection(parsed.milestones));
        if (parsed.flags.tier !== undefined && selected.tier !== tier) {
          throw new Error(`this selection derives T${String(selected.tier)}; got --tier ${parsed.flags.tier}`);
        }
        tier = selected.tier;
        shift = await sealShiftSelection(cwd, selected.selection);
      } else if (parsed.milestones.length > 0) {
        throw new Error(`--milestone selects a shift; workflow ${JSON.stringify(workflow)} takes none`);
      }
      const routeOverrides = parseRouteFlags(parsed.routes);
      assertRoutesReachWorkflow(routeOverrides, workflow);
      const planRef = parsed.flags.plan === undefined
        ? undefined
        : await resolvePlanRef({ repository: cwd, stateRoot, project, stem: parsed.flags.plan });
      const ticketSelection = parsed.tickets.length === 0 ? undefined : planRef === undefined
        ? await sealLightTicketSelection(cwd, parsed.tickets)
        : await sealPlanTicketSelection({ repository: cwd, stateRoot, project, stem: planRef }, parsed.tickets);
      const result = await newCommand({
        stateRoot,
        project,
        taskId,
        ...(ticketSelection === undefined ? {} : { ticketSelection }),
        ...(parsed.flags.continues === undefined ? {} : { continuesTask: parsed.flags.continues }),
        ...(parsed.flags.group === undefined ? {} : { groupId: parsed.flags.group }),
        // Resolved against the catalog BEFORE the attempt exists, so a task is
        // never created carrying a plan label that points at nothing.
        ...(planRef === undefined ? {} : { planRef }),
        repository: cwd,
        request,
        workflow,
        tier,
        ...(shift === undefined ? {} : { shift }),
        configSnapshotJson: toConfigSnapshotJson(config),
        routeOverrides,
        callCeilings: callCeilingsOf(config.risk.call_ceiling),
        allowance: config.risk.correction_allowance,
        projectRecord: projection.project,
      });
      out(`Created ${project}/${taskId} attempt ${result.status.attempt} in DRAFT.`);
      if (shift !== undefined) {
        out(`Shift: ${shift.plan} ${shift.milestones.join(",")}, ${String(shift.tickets.length)} ticket(s) sealed as ${shift.manifestDigest}.`);
      }
      if (ticketSelection !== undefined) out(`Tickets: ${ticketSelection.plan ?? "light"} ${ticketSelection.tickets.map(ticket => ticket.id).join(",")} sealed as ${ticketSelection.selectionDigest}.`);
      if (result.status.groupId !== null) out(`Group: ${result.status.groupId} — this run is recorded as part of that driving session.`);
      if (result.status.planRef !== null) out(`Plan: ${result.status.planRef} — this run is recorded against that registered plan.`);
      for (const [phaseId, selected] of Object.entries(routeOverrides)) {
        out(`Route: ${formatRouteOverride(phaseId, selected)}`);
      }
      // The attempt is created either way. Refusing here would leave nothing
      // for `awsf degrade-review` to act on, so the notice names the act and
      // the run is what refuses until the owner has taken it.
      const collapsed = predictSameProviderReviewFor(config, routeOverrides, workflow);
      if (collapsed !== null && config.routing.review !== "same-provider-degraded") {
        out(
          `Review independence: ${collapsed.reviewPhaseId} and ${collapsed.workerPhaseId} both resolve to ` +
            `${collapsed.provider}, so this attempt buys a review from the provider that wrote the candidate.`,
        );
        out(`The run refuses that until the owner allows it: ${renderDegradationAdvice(taskId)}`);
      }
      out(result.status.nextAction);
      return 0;
    }

    if (command === "relate") {
      // Deliberately NOT a `case` arm taking an owner terminal. `awsf relate`
      // declares a relationship a driving session may already declare at
      // `awsf new --continues`, so giving it a terminal would invent a seventh
      // owner act out of an authority the session already holds.
      const continues = parsed.flags.continues ?? "";
      const reason = parsed.flags["reason"] ?? "";
      if (continues.trim().length === 0 || reason.trim().length === 0) {
        throw new Error('usage: awsf relate <task> --continues <prior task> --reason "<why this continues it>"');
      }
      const related = await relateCommand({
        stateRoot, project, taskId, continues, reason,
        projectRelation: projection.projectRelation,
      });
      out(`${project}/${taskId} continues ${project}/${related.continuesTask}; the declaration and your reason are journalled.`);
      out(`Recorded on the task, not on an attempt, so it applies to all ${related.attempts} attempt(s) and reopened none of them.`);
      return 0;
    }

    switch (command) {
      // An owner act that creates its task, so it runs before an attempt is
      // located. It is a `case` arm like every other owner act, because the
      // owner acts are derived from the arms that construct an owner terminal.
      case "prove": {
        const itemId = parsed.flags["item"] ?? "";
        const arm = parsed.flags["arm"] ?? "";
        const reason = parsed.flags["reason"] ?? "";
        if (itemId.trim().length === 0 || arm.trim().length === 0 || parsed.flags.rep === undefined || reason.trim().length === 0) {
          throw new Error('usage: awsf prove <task> --item <id> --arm "<adapter>/<provider>/<model>@<effort>" --rep <n> [--order <k>] --reason "<why>"');
        }
        // The command writes what it created and the start and cancel commands to the owner's terminal.
        const result = await proveCommand({
          stateRoot, project, taskId, repository: cwd, itemId, arm, repetition: Number(parsed.flags.rep),
          ...(parsed.flags.order === undefined ? {} : { order: Number(parsed.flags.order) }),
          reason, terminal: ownerTerminal(options.terminal), config, projectRecord: projection.project,
        });
        if (!result.confirmed) {
          out(`Replay declined; ${project}/${taskId} was not created and nothing was recorded.`);
          return 1;
        }
        return 0;
      }
      // Follows a landing and never runs inside one (W03-Q1). The task form closes
      // the rows of a LANDED attempt's sealed tickets; --commit closes owner-gate
      // rows on the evidence of a commit reachable from HEAD, journalled at the
      // project (W03-Q6). Neither form accepts a lease, and every refusal comes
      // before a byte is written.
      case "close": {
        const byCommit = parsed.flags.commit !== undefined;
        const allowed = new Set(byCommit ? ["commit", "plan", "project", "state-root", "config"] : ["attempt", "project", "state-root", "config"]);
        if (parsed.positionals.length !== (byCommit ? 0 : 1) || parsed.repositories.length !== 0 || parsed.files.length !== 0 ||
            parsed.routes.length !== 0 || parsed.milestones.length !== 0 || parsed.where.length !== 0 || parsed.read.length !== 0 ||
            parsed.consulted.length !== 0 || parsed.noTrap !== undefined || (byCommit ? parsed.flags.plan === undefined : parsed.tickets.length !== 0) ||
            Object.keys(parsed.flags).some(flag => !allowed.has(flag))) {
          throw new Error("usage: awsf close <task> [--attempt <n>] | awsf close --commit <sha> --plan <stem> [--ticket <id>[,<id>...]]");
        }
        const terminal = ownerTerminal(options.terminal);
        const result = byCommit
          ? await closeCommand({
            commit: parsed.flags.commit!, repository: cwd, projectDir: join(stateRoot, "projects", project), project,
            plan: parsed.flags.plan!,
            ...(parsed.tickets.length === 0 ? {} : { tickets: parseTicketSelection(parsed.tickets) }),
            terminal,
          })
          : await closeCommand({
            attemptDir: (await locateAttempt(stateRoot, project, taskId, selectedAttempt)).attemptDir,
            terminal, projectRecord: projection.project,
          });
        if (!result.confirmed || result.record === null) {
          out("Closure declined; no byte was written and nothing was recorded.");
          return 1;
        }
        const record = result.record;
        out(record.lightState === undefined
          ? `Closed ${record.plan} ${record.tickets.join(",")} in ${record.commitSha.slice(0, 7)}: ${record.rowsClosed.length} row(s) closed, ${record.rowsLeftOpen.length} left open.`
          : `Recorded light ${record.lightState.ticket} in ${record.commitSha.slice(0, 7)}: state ${record.lightState.oldValue} -> ${record.lightState.newValue}.`);
        if (record.notClosable.length > 0) out(`Not closable (no host-recorded build in the landed candidate): ${record.notClosable.join(", ")}.`);
        out("Nothing was pushed.");
        return 0;
      }
    }

    const located = await locateAttempt(stateRoot, project, taskId, selectedAttempt);
    switch (command) {
      case "start": {
        if (parsed.routes.length !== 0) throw new Error("--route is not supported by awsf start");
        const status = await startCommand({
          attemptDir: located.attemptDir,
          worktreeRoot: cliWorktreeRoot(parsed.flags["worktree-root"], env.AWSF_WORKTREE_ROOT, stateRoot),
          configPath,
          // --stub replaces only adapter availability. K1 and configured prompt
          // path/containment checks remain production checks before any worktree.
          // The attempt mark is persistent (owner call O7): only a marked attempt
          // takes `run --stub true`, and its attestations cannot satisfy T2 land.
          stub: parsed.flags.stub === "true",
          ...(parsed.flags["visual-references"] === undefined ? {} : { visualReferences: parsed.flags["visual-references"] }),
          projectRecord: projection.project,
        });
        out(`Prepared ${taskId} at ${status.baseSha}.`);
        out(status.nextAction);
        return 0;
      }
      case "preflight": {
        // Not an owner act: no owner terminal is constructed here, and no flag
        // can mark a field passed. Every K1 field is measured by the command.
        const allowed = new Set(["attempt", "json", "project", "state-root", "config", "worktree-root"]);
        if (parsed.positionals.length !== 1 || parsed.repositories.length !== 0 || parsed.files.length !== 0 ||
            parsed.routes.length !== 0 || parsed.milestones.length !== 0 || Object.keys(parsed.flags).some(flag => !allowed.has(flag))) {
          throw new Error("usage: awsf preflight <task> --where <glob>... [--read <path>...] [--consulted <session-id>...] [--json]");
        }
        const result = await preflightCommand({
          attemptDir: located.attemptDir,
          stateRoot,
          worktreeRoot: cliWorktreeRoot(parsed.flags["worktree-root"], env.AWSF_WORKTREE_ROOT, stateRoot),
          configPath,
          where: parsed.where,
          read: parsed.read,
          consulted: parsed.consulted,
          projectRecord: projection.project,
        });
        if (parsed.flags.json === "true") out(JSON.stringify(result.record));
        else for (const line of renderPreflightLines(result)) out(line);
        return result.measuredPassed ? 0 : 1;
      }
      case "run": {
        if (parsed.routes.length !== 0) throw new Error("--route is not supported by awsf run");
        if (parsed.flags.stub === "true") {
          const liveMs = parsed.flags["live-ms"] === undefined ? 0 : Number(parsed.flags["live-ms"]);
          if (!Number.isInteger(liveMs) || liveMs < 0 || liveMs > 60_000) throw new Error("--live-ms must be an integer from 0 through 60000");
          const status = await runStubCommand(located.attemptDir, {
            liveMs,
            projectRecord: projection.project,
            assertAdvancement: projection.assertAdvancement,
          });
          out(`${status.lifecycleState}: ${status.nextAction}`);
          return 0;
        }
        let status;
        try {
          status = await runProductionCommand({
            attemptDir: located.attemptDir,
            stateRoot,
            config,
            configPath,
            projectRecord: projection.project,
            assertAdvancement: projection.assertAdvancement,
            assertLaunchProjection: projection.assertLaunchPermitted,
            terminal: ownerTerminal(options.terminal),
          });
        } catch (error) {
          // A run that seals the attempt and then reports it by throwing still stopped.
          await shadowStop(located.attemptDir, config, configPath, env, projection.projectDecision);
          throw error;
        }
        await shadowStop(located.attemptDir, config, configPath, env, projection.projectDecision);
        out(`${status.lifecycleState}: ${status.nextAction}`);
        const reportLine = (await statusCommand(located.attemptDir)).find((line) => line.startsWith("Run report:"));
        if (reportLine !== undefined) out(reportLine);
        return status.lifecycleState === "AWAITING_OWNER" ? 0 : 1;
      }
      case "resume": {
        if (parsed.routes.length !== 0) throw new Error("--route is not supported by awsf resume");
        if (parsed.flags.stub !== undefined) throw new Error("resume does not support stub execution");
        let result;
        try {
          result = await resumeProductionCommand({ attemptDir: located.attemptDir, stateRoot, config, configPath,
            reason: parsed.flags.reason ?? "", ...(parsed.flags.instruction === undefined ? {} : { instruction: parsed.flags.instruction }),
            terminal: ownerTerminal(options.terminal),
            projectRecord: projection.project, assertAdvancement: projection.assertAdvancement,
            assertLaunchProjection: projection.assertLaunchPermitted });
        } catch (error) {
          // A resume that seals the attempt and then reports it by throwing still stopped (B7-37).
          await shadowStop(located.attemptDir, config, configPath, env, projection.projectDecision);
          throw error;
        }
        if (result.confirmed) await shadowStop(located.attemptDir, config, configPath, env, projection.projectDecision);
        out(`${result.status.lifecycleState}: ${result.status.nextAction}`);
        return result.confirmed && result.status.lifecycleState === "AWAITING_OWNER" ? 0 : 1;
      }
      case "status":
        if (parsed.flags.json === "true") out(JSON.stringify(await statusJson(located.attemptDir)));
        else for (const line of await statusCommand(located.attemptDir, { evidence: parsed.flags.evidence === "true" })) out(line);
        return 0;
      case "watch":
        await watchCommand({ attemptDir: located.attemptDir, pollMs: config.observability.poll_ms, write: out });
        return 0;
      case "rework": {
        const defect = parsed.positionals.slice(1).join(" ");
        const result = await reworkCommand({
          attemptDir: located.attemptDir,
          stateRoot,
          defect, ...(parsed.flags.instruction === undefined ? {} : { instruction: parsed.flags.instruction }),
          terminal: ownerTerminal(options.terminal),
          config,
          configPath,
          projectRecord: projection.project,
          assertAdvancement: projection.assertAdvancement,
          assertLaunchProjection: projection.assertLaunchPermitted,
        });
        if (!result.confirmed) {
          out("Rework declined; state remains AWAITING_OWNER and no call was spent.");
          return 1;
        }
        out(`${result.status.lifecycleState}: ${result.status.nextAction}`);
        return result.status.lifecycleState === "AWAITING_OWNER" ? 0 : 1;
      }
      case "review": {
        const reason = parsed.flags["reason"] ?? "";
        if (reason.trim().length === 0) {
          throw new Error('usage: awsf review <task> --reason "<why the recorded review is not evidence>"');
        }
        const result = await reviewCommand({
          attemptDir: located.attemptDir,
          stateRoot,
          reason,
          terminal: ownerTerminal(options.terminal),
          config,
          configPath,
          projectRecord: projection.project,
          assertAdvancement: projection.assertAdvancement,
          assertLaunchProjection: projection.assertLaunchPermitted,
        });
        if (!result.confirmed) {
          out("Replacement review declined; state remains AWAITING_OWNER and no call was spent.");
          return 1;
        }
        out(`${result.status.lifecycleState}: ${result.status.nextAction}`);
        return result.status.lifecycleState === "AWAITING_OWNER" ? 0 : 1;
      }
      case "grant": {
        const result = await grantCommand({ attemptDir: located.attemptDir, config, configPath, stateRoot,
          phase: parsed.flags.phase ?? "", files: parsed.files, reason: parsed.flags.reason ?? "",
          terminal: ownerTerminal(options.terminal), projectRecord: projection.project });
        out(result.confirmed ? "Exact one-use protected grant recorded. Landing still requires separate approval." : "Protected grant declined; nothing recorded.");
        return result.confirmed ? 0 : 1;
      }
      case "raise": {
        const reason = parsed.flags["reason"] ?? "";
        const calls = parsed.flags["calls"] === undefined ? 1 : Number(parsed.flags["calls"]);
        if (reason.trim().length === 0) {
          throw new Error('usage: awsf raise <task> --calls <n> --reason "<why this task is worth more calls>"');
        }
        const result = await raiseCommand({
          attemptDir: located.attemptDir,
          calls,
          reason,
          terminal: ownerTerminal(options.terminal),
          projectRecord: projection.project,
        });
        if (!result.confirmed) {
          out(`Raise declined; the ceiling remains ${result.ceiling} call(s) and nothing was recorded.`);
          return 1;
        }
        out(`Ceiling raised to ${result.ceiling} call(s) for ${taskId}; the grant and your reason are journalled.`);
        out(result.status.nextAction);
        return 0;
      }
      case "degrade-review": {
        const reason = parsed.flags["reason"] ?? "";
        if (reason.trim().length === 0) {
          throw new Error('usage: awsf degrade-review <task> --reason "<why this attempt is worth a less independent review>"');
        }
        const result = await degradeReviewCommand({
          attemptDir: located.attemptDir,
          reason,
          terminal: ownerTerminal(options.terminal),
          projectRecord: projection.project,
        });
        if (!result.confirmed) {
          out(`Degradation declined; ${taskId} still requires an opposite-provider review and nothing was recorded.`);
          return 1;
        }
        out(`${taskId} may now buy a same-provider review; the grant and your reason are journalled.`);
        out(result.status.nextAction);
        return 0;
      }
      case "confirm": {
        // The owner's attestation of a DRAFT attempt's request and its --where
        // and --read (K1's confirmation field). No flag can stand in for the
        // terminal; confirmCommand refuses a non-interactive one before it reads.
        const allowed = new Set(["attempt", "project", "state-root", "config"]);
        if (parsed.positionals.length !== 1 || parsed.repositories.length !== 0 || parsed.files.length !== 0 ||
            parsed.routes.length !== 0 || parsed.milestones.length !== 0 || parsed.where.length !== 0 ||
            parsed.read.length !== 0 || parsed.consulted.length !== 0 || Object.keys(parsed.flags).some(flag => !allowed.has(flag))) {
          throw new Error("usage: awsf confirm <task> [--attempt <n>]");
        }
        const result = await confirmCommand({
          stateRoot, project, taskId, attempt: located.attempt,
          terminal: ownerTerminal(options.terminal),
          projectRecord: projection.project,
        });
        if (!result.confirmed) {
          out(`Confirmation declined; ${project}/${taskId} attempt ${located.attempt} has no new confirmation and nothing was recorded.`);
          return 1;
        }
        out(`${project}/${taskId} attempt ${located.attempt}: the request and its --where and --read are confirmed; the record is journalled.`);
        out("Editing the request or re-running preflight with other paths leaves this confirmation bound to the old words.");
        return 0;
      }
      case "attribute": {
        const cause = parsed.flags["cause"] ?? "";
        const reason = parsed.flags["reason"] ?? "";
        if (parsed.flags.attempt === undefined || cause.trim().length === 0 || reason.trim().length === 0) {
          throw new Error('usage: awsf attribute <task> --attempt <n> --cause <model|factory|environment|driver|owner|unknown> --reason "<why>" [--trap TR-NN | --no-trap <kind> "<why>"]');
        }
        const attempt = Number(parsed.flags.attempt);
        const result = await attributeCommand({
          stateRoot, project, taskId, attempt, cause, reason,
          ...(parsed.flags.trap === undefined ? {} : { trap: parsed.flags.trap }),
          ...(parsed.noTrap === undefined ? {} : { noTrap: parsed.noTrap }),
          terminal: ownerTerminal(options.terminal),
          projectAttribution: projection.projectAttribution,
        });
        if (!result.confirmed) {
          out(`Attribution declined; ${taskId} attempt ${attempt} keeps the attribution it had and nothing was recorded.`);
          return 1;
        }
        out(`${project}/${taskId} attempt ${attempt} is attributed to ${cause}; the record and your reason are journalled.`);
        out("Recorded on the task, not on the attempt, so the sealed attempt was not reopened.");
        return 0;
      }
      case "journey": {
        const journeyId = parsed.flags["journey"] ?? "";
        const observedSha = parsed.flags["sha"] ?? "";
        if (journeyId.trim().length === 0 || observedSha.trim().length === 0) {
          throw new Error("usage: awsf journey <task> --journey <id> --sha <revision you exercised>");
        }
        const result = await journeyCommand({
          attemptDir: located.attemptDir,
          terminal: ownerTerminal(options.terminal),
          journeyId,
          observedSha,
          projectRecord: projection.project,
        });
        if (!result.confirmed) {
          out("Journey not attested; journeyApproved remains false and nothing was recorded.");
          return 1;
        }
        out(`journey recorded: ${result.status.nextAction}`);
        return 0;
      }
      case "preview": {
        // The owner's look at the candidate, in the form the repository's
        // delivery posture declares. It builds fresh or refuses, and the one
        // clock it records is read here, outside the workstream's modules.
        const port = parsed.flags.port === undefined ? undefined : Number(parsed.flags.port);
        if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65_535)) throw new Error("--port must be an integer from 1 through 65535");
        await previewCommand({
          attemptDir: located.attemptDir, stateRoot, write: out, now: () => new Date().toISOString(),
          ...(port === undefined ? {} : { port }),
        });
        return 0;
      }
      case "land": {
        const result = await landCommand({
          attemptDir: located.attemptDir,
          terminal: ownerTerminal(options.terminal),
          projectRecord: projection.project,
          assertAdvancement: projection.assertAdvancement,
        });
        if (!result.confirmed) {
          out("Landing declined; state remains AWAITING_OWNER.");
          return 1;
        }
        out(`${result.status.lifecycleState}: ${result.status.lastActivity}`);
        return result.status.lifecycleState === "LANDED" ? 0 : 1;
      }
      case "publish": {
        const result = await publishCommand({
          attemptDir: located.attemptDir,
          stateRoot,
          terminal: ownerTerminal(options.terminal),
          projectRecord: projection.project,
          assertAdvancement: projection.assertAdvancement,
        });
        if (result.outcome === "declined") {
          out("Publication declined; state remains LANDED and nothing was pushed or recorded.");
          return 1;
        }
        if (result.outcome !== "published") {
          out(result.detail);
          return 1;
        }
        out(`${result.status.lifecycleState}: ${result.status.lastActivity}`);
        return result.status.lifecycleState === "PUBLISHED" ? 0 : 1;
      }
      case "cancel": {
        const cause = parsed.flags.cause ?? "";
        const reason = parsed.flags.reason ?? "";
        if (cause.trim().length === 0 || reason.trim().length === 0) {
          throw new Error('usage: awsf cancel <task> --cause <model|factory|environment|driver|owner|unknown> --reason "<why>" [--trap TR-NN | --no-trap <kind> "<why>"]');
        }
        const result = await cancelCommand({
          attemptDir: located.attemptDir, cause, reason,
          ...(parsed.flags.trap === undefined ? {} : { trap: parsed.flags.trap }),
          ...(parsed.noTrap === undefined ? {} : { noTrap: parsed.noTrap }),
          terminal: ownerTerminal(options.terminal),
          projectRecord: projection.project,
          projectAttribution: projection.projectAttribution,
        });
        out(`${result.status.lifecycleState}: survivors [${result.report.survivors.join(", ")}]`);
        return result.status.lifecycleState === "CANCELLED" ? 0 : 1;
      }
      case "retry": {
        const targetTaskId = parsed.flags["adopt-as"];
        if (targetTaskId === undefined && parsed.routes.length > 0) throw new Error("--route on retry requires --adopt-as");
        if (targetTaskId !== undefined) {
          const adopted = await adoptCommand({
            sourceAttemptDir: located.attemptDir,
            stateRoot,
            targetTaskId,
            request: parsed.flags.request ?? "",
            routes: parsed.routes,
            ...(parsed.flags.group === undefined ? {} : { groupId: parsed.flags.group }),
            worktreeRoot: cliWorktreeRoot(parsed.flags["worktree-root"], env.AWSF_WORKTREE_ROOT, stateRoot),
            terminal: ownerTerminal(options.terminal),
            config,
            configPath,
            projectRecord: projection.project,
            assertAdvancement: projection.assertAdvancement,
            assertLaunchProjection: projection.assertLaunchPermitted,
          });
          if (!adopted.confirmed || adopted.status === null) {
            out("Adoption declined; no target was created and the source is unchanged.");
            return 1;
          }
          out(`${adopted.reusedTarget ? "Resumed existing" : "Created"} ${project}/${targetTaskId} continuing ${taskId} at exact candidate ${adopted.status.candidateSha}.`);
          out(`${adopted.status.lifecycleState}: ${adopted.status.nextAction}`);
          return adopted.status.lifecycleState === "AWAITING_OWNER" ? 0 : 1;
        }
        const result = await retryCommand({
          attemptDir: located.attemptDir,
          stateRoot,
          configSnapshotJson: toConfigSnapshotJson(config),
          callCeilings: callCeilingsOf(config.risk.call_ceiling),
          allowance: config.risk.correction_allowance,
          ...(parsed.flags.group === undefined ? {} : { groupId: parsed.flags.group }),
          projectRecord: projection.project,
        });
        out(`Created attempt ${result.status.attempt} in DRAFT with ${result.status.budget.callsSpent} spent call(s) carried.`);
        out(result.status.groupId === null
          ? "Group: none — a retry inherits no group; pass --group to record the driving session minting this attempt."
          : `Group: ${result.status.groupId} — recorded from this invocation, not carried from the prior attempt.`);
        if (result.status.planRef !== null) {
          out(`Plan: ${result.status.planRef} — carried from attempt ${result.status.attempt - 1}; a retry is more work on the same plan.`);
        }
        out(result.status.nextAction);
        return 0;
      }
      default:
        throw new Error(USAGE);
    }
    } finally {
      projection.close();
    }
  } catch (error) {
    if (error instanceof PlanRefUnknown && error.candidates.length > 0) {
      err(`${error.name}: ${error.message}`);
      err(`plan candidates: ${error.candidates.join(", ")}`);
      return 1;
    }
    err(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    return 1;
  }
}

function isDirectRun(): boolean {
  const invokedPath = process.argv[1];
  if (invokedPath === undefined) return false;
  try {
    // npm bin links leave argv[1] symlinked while the module URL is resolved.
    // Compare file identities, not their spellings, without executing on import.
    return realpathSync(invokedPath) === realpathSync(new URL(import.meta.url));
  } catch {
    // Eval/import hosts may supply an argv[1] that is not a resolvable file.
    return false;
  }
}

if (isDirectRun()) {
  process.exitCode = await main();
}
