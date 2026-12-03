import { test } from "node:test";
import { assertRatchet } from "./_ratchet.ts";
import { assertEmptyRoots, assertPlants, scanShape, textCut } from "./_text-shapes.ts";

// Exact classified non-text cuts (arrays of rows, paths, arguments or scalars),
// ASCII IDs/dates, parser delimiters, and the already scrubbed line window.
const EXCEPTIONS = [
  'core/src/api/routes.ts :: const page = hasMore ? rows.slice(0, limit) : rows; :: 1',
  'core/src/api/routes.ts :: .slice(-96); :: 1',
  'core/src/cli/commands/close.ts :: const message = `chore(specs): close ${plan ?? "light"} ${primary.tickets.join(",")} after ${candidate.slice(0, 7)}`; :: 1',
  'core/src/cli/commands/preview.ts :: const tail = scrubCredentialString(`${result.stderr}${result.stdout}`).trim().split("\\n").slice(-5).join(" | "); :: 1',
  'core/src/cli/commands/preview.ts :: options.write(`Diff ${status.baseSha.slice(0, 7)}..${status.candidateSha.slice(0, 7)}:`); :: 2',
  'core/src/cli/commands/review-record.ts :: const selected = errors.slice(0, 64); :: 1',
  'core/src/cli/commands/review-record.ts :: for (const superseded of reviews.slice(0, -1)) { :: 1',
  'core/src/cli/commands/rework.ts :: changedFiles: Object.freeze(payload.changedFiles.slice(0, 100).map((path) => :: 1',
  'core/src/cli/commands/shift-readout.ts :: const short = (sha: string): string => sha.slice(0, 7); :: 1',
  'core/src/cli/main.ts :: : `Recorded light ${record.lightState.ticket} in ${record.commitSha.slice(0, 7)}: state ${record.lightState.oldValue} -> ${record.lightState.newValue}.`); :: 1',
  'core/src/cli/main.ts :: ? `Closed ${record.plan} ${record.tickets.join(",")} in ${record.commitSha.slice(0, 7)}: ${record.rowsClosed.length} row(s) closed, ${record.rowsLeftOpen.length} left open.` :: 1',
  'core/src/contracts/route-arm.ts :: if (segments.length < 3 || segments.slice(0, 2).some((segment) => segment.length === 0) || modelSegments.some((segment) => segment.length === 0)) { :: 1',
  'core/src/delegate/replay.ts :: facts = buildStopFacts(status, input.records.slice(0, index + 1), input.phases.config); :: 1',
  'core/src/git/changes.ts :: const visible = paths.slice(0, 5).join(", "); :: 1',
  'core/src/git/changes.ts :: contentHash = ":" + createHash("sha256").update(diffOutput).digest("hex").slice(0, 16); :: 1',
  'core/src/git/protected-delta.ts :: const fields = raw.slice(0, -1).split("\\0"); :: 1',
  'core/src/git/publish.ts :: const authority = end === -1 ? rest : rest.slice(0, end); :: 1',
  'core/src/git/publish.ts :: hostname = hostPort.slice(0, close + 1); :: 1',
  'core/src/persistence/replay.ts :: const previous = derive(scan.records.slice(0, -1)); :: 1',
  'core/src/planning/views.ts :: return { id, taskId: current.taskId, current: revision(current), superseded: records.slice(0, -1).map(revision) }; :: 1',
  'core/src/policy/sandbox-broker.ts :: return end < parts.length ? parts.slice(0, end).join(sep) : null; :: 1',
  'core/src/registry/plan-admission.ts :: for (const component of path.split("/").slice(0, -1)) { :: 1',
  'core/src/workflow/candidate-seed.ts :: for (const [index, phase] of phases.slice(0, through + 1).entries()) { :: 1',
  'core/src/workflow/candidate-seed.ts :: for (const phase of phases.slice(0, through + 1)) { :: 1',
  'core/src/workflow/protected-files.ts :: for (const part of parts.slice(0, -1)) { :: 1',
  'dashboard/src/components/SessionBoardSection.vue :: return isOpened(member) ? member.stacks : member.stacks.slice(0, COLLAPSED_STACK_LIMIT); :: 1',
  'dashboard/src/components/SessionCard.vue :: const visibleLanes = computed(() => overflowing.value ? lanes.value.slice(0, 3) : lanes.value.slice(0, 4)); :: 2',
  'dashboard/src/metrics-run.ts :: override: run.ownerAttribution === null ? null : { ...run.ownerAttribution, date: run.ownerAttribution.at.slice(0, 10) }, :: 1',
  'dashboard/src/presentation.ts :: return characters.length <= budget ? first : `${characters.slice(0, budget - 1).join("")}…`; :: 1',
  'dashboard/src/session-stacks.ts :: const peeks = ordered.slice(0, -1); :: 1',
  'dashboard/src/session-stacks.ts :: return expanded ? ordered.slice(0, -1) : sessionPeekWindow(ordered).visible; :: 1',
] as const;

test("fixed source cuts use scalar-safe text clipping or an exact exception", () => {
  assertRatchet(scanShape(textCut), EXCEPTIONS);
});

test("scalar cut fence refuses raw head and tail spellings and empty roots", t => {
  assertPlants(textCut, [
    'text.slice(0, 15);', 'text["slice"](0, limit);', 'text.slice(-16);',
    'text.slice(text.length - width);', 'text.substring(0, cap);', 'text.substr(2, width);',
    'const cut = text.slice; cut(0, 16);', 'const { substring: cut } = text; cut(0, 16);',
    'const cut = text.slice.bind(text); cut(0, width);', 'String.prototype.slice.call(text, 0, 16);',
  ], ['clipText(text, 15);', 'text.slice(0, text.indexOf(":"));', 'const doc = "text.slice(0, 15)";']);
  assertEmptyRoots(t, textCut);
});
