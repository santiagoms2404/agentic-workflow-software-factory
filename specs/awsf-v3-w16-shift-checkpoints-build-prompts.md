# AWSF v3 W16 — Shift checkpoints: build prompts

Plan: `specs/awsf-v3-w16-shift-checkpoints.html`. Tickets: `specs/tickets/awsf-v3-w16-shift-checkpoints/`.

Section A holds the conventions every ticket shares. Section B holds one build prompt per task. Section B is the single prompt source: each ticket carries its block byte for byte, and any Handoff an owner adds to a ticket sits above `## Build prompt`, never inside or after it.

# Section A — Conventions

## Execution

- Each milestone runs as one managed shift of today's shape: `awsf new --workflow shift --plan awsf-v3-w16-shift-checkpoints --milestone Mx --group <group>` seals the whole milestone on its base. Builds run serially on the accumulating head; the host commits each build after its five gates pass; one opposite-provider review covers the milestone. W16 cannot use the checkpoints it builds.
- A shift cannot pause inside a milestone. Every owner commit and check sits at a boundary (G16-S, G16-1, G16-E in the plan's Execution section) and is in the base before the next milestone is sealed. A build that finds a missing owner prerequisite stops and reports it; it never asks for an owner repair mid-shift.
- A build never commits, lands, closes, publishes, attests a journey, raises a ceiling, grants a degrade, edits a plan, a ticket or a marker, or writes a Handoff. It returns its findings, dated, in its envelope's notes.

## Write boundary

- The builder writes `core/src/**`, `core/test/**`, `dashboard/**`, `prompts/**` and `docs/cheatsheet.html`, minus every protected path. W16 writes nothing under `dashboard/src/**`: it has no UI ticket.
- Protected, read only: `AGENTS.md`, `awsf.config.yaml`, `awsf.project.yaml`, `core/src/state/**`, `core/src/policy/**`, `core/src/observability/migrations/**`, `core/src/execution/transport-broker.ts`, `dashboard/shared/credential-patterns.ts`, `.oxlintrc.json`, `docs/driving/**`, `specs/*.html`, `specs/*-build-prompts.md`, `specs/tickets/*/**`. Also never written: `README.md`, `package.json` and the rest of `specs/**`, including `specs/design/**`.
- New source files go only in parts of `core/src` that `risk.paths` in `awsf.config.yaml` already names: W16's go under `contracts`, `workflow`, `cli`, `metrics`, `registry` and `lifecycle`. A new top-level part fails `core/test/unit/meta/risk-map.test.ts` and needs a protected change, so it stops the shift.
- A ticket's DO block names only builder-writable paths, spelled in full, because K1's write-boundary field (TR-16) reads every path-shaped word in it. Protected files appear only under READ FIRST or DO NOT.
- New and changed shipped functions stay within `.oxlintrc.json`: at most 150 lines, complexity at most 30, depth at most 4, and no import of `cli` from below `cli`. Tests are exempt from size. No exception can be added; the file is protected.

## Never

- A new dependency (invariant 7). `node:child_process` outside the broker, or `shell: true` (invariants 3, 4).
- A new delete, truncation, force or push site (invariant 8). A skipped phase is a state, never a removal.
- A SQL write outside `core/src/observability/sqlite.ts` and `core/src/observability/projector.ts`; a table outside an owner migration (invariant 6). W16 needs no migration.
- A committed runtime record, receipt or manifest (invariant 10); a credential-shaped value (invariant 9); a real design image, a Smart Health file, private data or a machine path. Fixtures are synthetic.
- A lifecycle edge, actor, guard or blocker code written by a build: those are the owner's at G16-1 (`core/src/state/**` is protected).
- A silent substitution of a route, a provider or a frame list; a trimmed evidence list.
- An agent, model or tool named in a commit identity, message or trailer (invariant 11).

## Terms

- **Shape**: the sealed `awsf.shift-shape/v1` record T01 defines and T08 seals beside the selection manifest. No shape record means the legacy shape.
- **Review instance**: one checkpoint review phase, its rechecks and its repairs, named by its last ticket (`t08-checkpoint-review`). A checkpoint over more than 48 distinct frames becomes several instances.
- **Blocking finding**: severity high or critical on review-output's scale, or a required fact judged fail. Advisory findings never start a repair.
- **Checkpoint** alone keeps the runner's meaning, a recovery checkpoint (`checkpointAt`); the review kind is always spelled `checkpoint-review`.
- **Legacy**: preset `final`, no shift repair round, no plan phase; its recipe is today's byte for byte (INV-1).

## Cheapest check and fences

- Name the first check that can refuse a wrong result, in this order: compiler, lint rule, fence over source, unit test, several parts running, browser, reviewer. Use a later one only when no earlier one can see the fault.
- A fence is a test file in `core/test/unit/meta/`, registered by file name in `core/test/unit/meta/_fences.ts`; it carries one planted violation for every spelling it claims with a legal control beside it, and refuses an empty or missing scan root. A legacy exception names its file, key and count in a list that may only shrink (`core/test/unit/meta/_ratchet.ts`).
- A new parse or check site is assigned to a shard in `core/test/unit/hostile/` and witnessed in the same build: ten cases and a good control (`core/test/unit/meta/hostile-coverage.test.ts`).
- A new pre-spend refusal gets a trap test under `core/test/traps/` with its own-mutant and an entry at the next free id in `core/src/traps/catalogue.ts`; an after-spend stop gets a no-trap reason there instead.
- The metrics JSON body and `GET /api/v1/metrics` stay byte-identical, and the `metricsReadout` hash pinned in `core/test/unit/metrics-parity.test.ts` holds: new text is appended after it.

## Read budgets

Every new reader states its budget, checks it before allocating and reports incomplete or unavailable on overflow. No new code calls `scanJournal` or reads a whole journal. Image bytes are read only by the existing visual-reference reader, at most once per frame per verification; a phase's frames are at most 48. Test fixtures are synthetic and small: at most 17 tickets, 78 frame ids and 8 calls in a journey; each new test file runs in at most 5 seconds on the gate host, T16's journey in at most 60.

## Builder ready, for every ticket

The named cheapest refusal fails on its planted case and passes on its control; the focused tests pass; `npm run test:unit`, `npm run typecheck`, `npm run lint`, `npm run test:journeys` and `npm run test:traps` pass on the host's candidate. Every existing shift journey passes unchanged. The host's results are the evidence, not the builder's statement.

## Kept records

Each ticket's KEPT line names the Git files a later step reads. Inside the shift they are read in the accumulating head; after landing, in `main`. After adoption the owner closes with `awsf close --commit <sha> --plan awsf-v3-w16-shift-checkpoints --ticket <ids>`, naming exactly the tickets the source shift built. No later step reads an attempt's private files.

## Markers and handoff

Builders flip nothing. After a milestone lands, the owner moves its rows and ticket states together with `awsf close`. Findings go in the envelope's notes, dated; the owner records any Handoff above `## Build prompt` at a boundary.

# Section B — Task prompts (recommended)

### T01 — The shift shape: phase kinds, presets and the call range

```
TASK 1 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M1, task 1.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  The shift shape: a sealed, pure description of which phases a shift runs, derived from
  the sealed ticket selection and the owner's selection options. Defined and tested only.
  No command, compiler or runner reads it yet: T06, T08 and T10 do.

PREDECESSORS
  None inside W16. G16-S done.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  specs/awsf-v3-w16-shift-checkpoints.html - Solution, Identifier Spine, Execution
  core/src/workflow/shift/compile.ts - phase ids, the N + 1 assertion, serializeShiftRecipe
  core/src/contracts/shift-selection-record.ts - the sealed manifest and its digest
  core/src/workflow/shift/select.ts - in-selection depends_on and milestone order
  core/src/state/tiers.ts - MAX_CALL_CEILING, read only

DO
  Add core/src/contracts/shift-shape.ts: the shape schema and its digest
  Add core/src/workflow/shift/shape.ts: deriveShiftShape, shapeCalls and isLegacyShape, pure
  Add tests under core/test/unit/workflow/shift/ and core/test/unit/contracts/

DETAILS
  The schema id is awsf.shift-shape/v1.
  Options: preset final | milestones | dependencies | every; checkpointAfter ticket ids;
  repairRounds and shiftRepairRounds, each 0, 1 or 2, default 1; planPhase ticket ids;
  ownerJudgmentStops ticket ids; shiftReviewFrames frame ids. Inputs per ticket, in the
  manifest's order: id, milestone, in-selection depends_on, and its DESIGN INPUTS frame
  ids as a set, empty when the ticket has none.
  Placement. No checkpoint follows the last ticket: the shift review covers it. final
  places none. every places one after each other ticket. milestones places one after the
  last ticket of each milestone. dependencies walks the tickets in order with U, the built
  and not yet reviewed tickets: before a ticket with an in-selection dependency in U, it
  places one checkpoint covering U and empties U. checkpointAfter adds placements to any
  preset.
  Split. A checkpoint becomes consecutive review instances, grouped greedily in ticket
  order so each instance's distinct frame union is at most 48 (SHIFT_PHASE_FRAME_LIMIT,
  exported). A single ticket over 48 refuses with ShiftShapeEvidenceTooLarge naming the
  ticket and its count.
  Names. An instance is named by its last ticket: tNN-checkpoint-context (host) and
  tNN-checkpoint-review; round k: tNN-repair-k, tNN-repair-tests-k (host),
  tNN-recheck-context-k (host) and tNN-recheck-k. The end: shift-review-context and
  shift-review; round k: shift-repair-k, shift-repair-tests-k, shift-recheck-context-k and
  shift-recheck-k. A plan phase is tNN-plan. The ids tNN-brief, tNN-build, tNN-tests,
  shift-review-context and shift-review keep their meaning.
  Calls. minimum = builds + plan phases + review instances + 1. maximum = minimum
  + 2 x instances x repairRounds + 2 x shiftRepairRounds.
  Legacy. Preset final with shiftRepairRounds 0, and no checkpointAfter, planPhase,
  ownerJudgmentStops or shiftReviewFrames, is the legacy shape: isLegacyShape is true and
  its phase ids are today's compile order. Any one of those options makes it shaped.
  Shift-review frames. Unless shiftReviewFrames names them, the shift review and its
  rechecks get the frames of the tickets no checkpoint instance covers: the tickets after
  the last checkpoint, or every ticket under preset final. A union above 48 refuses with
  ShiftShapeEvidenceTooLarge, naming those tickets, so the owner selects with
  shiftReviewFrames.
  The record carries the options, each instance with its covered tickets and frame union
  size, the phase ids in order, the call range, and a digest over its canonical JSON that
  also covers the manifest digest.

DO NOT
  Change compile.ts, select.ts, the manifest schema or any command. Read a file, a clock
  or the environment in shape.ts. Name a call ceiling: the range is a count, not a budget.

CHEAPEST CHECK
  Unit test over a synthetic seventeen-ticket graph with Smart Health W01's in-selection
  dependencies and frame sets sized as the plan's Notes give them: dependencies places
  checkpoints after T01, T02, T03, T04, T08, T09, T12, T13 and T16; the T14-T16
  checkpoint splits into an instance for T14 (34 frames) and one for T15 and T16 (42);
  the range is 28 to 50; the shift review's default frames are T17's 32. milestones
  places 3 before splitting. Refusals: a 49-frame ticket, an unknown checkpointAfter id,
  a round count of 3, a shaped final preset over 48 frames with no shiftReviewFrames.
  final with only a checkpointAfter is not legacy.

READS
  None at run time: the caller passes every input. Linear in tickets and frames.

BUILDER READY
  The fixed example, every preset, the split, the refusals and the legacy shape pass; the
  five gates pass.

OWNER ACCEPTANCE
  At G16-1: the W01 example matches the plan's Notes.

COMMIT
  Proposed: feat(shift): derive a sealed shift shape from the selection
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the schema, the derivation and its fixtures, read by T03, T06, T07, T08 and T17.
  Return the dated phase-id table and any placement case the plan did not foresee.
```

### T02 — DESIGN INPUTS, and a ticket's owner judgments and routes

```
TASK 2 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M1, task 2.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One strict reader for a ticket's DESIGN INPUTS block (design contract DC4) and two
  optional plan-ticket frontmatter fields, owner_judgments and routes. Defined and tested;
  T03, T05, T07 and T08 consume them.

PREDECESSORS
  None inside W16. G16-S done.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  specs/brainstorms/2026-11-24-design-contract.md - DC4 and section 10
  core/src/persistence/plan-ticket-body.ts, core/src/contracts/ticket.ts
  core/src/registry/plan-agreement.ts - ticketVocabularies
  core/src/closure/tree.ts - agreementTicket
  core/src/workflow/route-flags.ts - the route grammar a routes value reuses
  core/test/unit/hostile/ and core/test/unit/meta/hostile-coverage.test.ts

DO
  Add core/src/contracts/design-inputs.ts: parseDesignInputs over a build prompt's text
  Add the plan-ticket fields owner_judgments and routes in core/src/contracts/ticket.ts or
    a sibling module under core/src/contracts/
  Extend core/src/registry/plan-agreement.ts and core/src/closure/tree.ts so the sync
    fence checks both fields' vocabularies
  Add a hostile-input witness for each new parse site under core/test/unit/hostile/, and
    tests under core/test/unit/contracts/ and core/test/unit/registry/

DETAILS
  The block starts at a line that is exactly DESIGN INPUTS at column 0 inside the prompt
  and holds two-space-indented key: value lines until the first line that is not one.
  Keys: frames, facts, by_eye, sample, index, sizes_px, viewport, overrides. frames and
  facts are required. frames, facts and by_eye are space-separated ids matching the frame
  id pattern of core/src/contracts/visual-references.ts; by_eye may be the word none.
  A repeated key, an unknown key, a duplicate id, a by_eye id not in facts, or a second
  block refuses with a reason naming the line. No block is not an error: the reader
  returns null, and the ticket carries no design evidence.
  owner_judgments: a list of { id, says }, id matching the same pattern, says one line of
  at most 200 characters, ids unique. An id equal to one of the ticket's DESIGN INPUTS
  fact ids makes that fact owner-only: no reviewer may pass it (T04).
  routes: a map from a phase kind (build, plan, checkpoint-review, repair, shift-review)
  to a route in the --route grammar, <adapter>/<provider>/<model>@<effort> with any part
  omitted, parsed by the same function the flag uses. An unknown kind or an unparsable
  route refuses.
  Both fields are optional, and every ticket in every registered plan stays valid.

DO NOT
  Change a file under specs/. Resolve frame ids against an index (T03). Apply a route
  (T07).

CHEAPEST CHECK
  Unit test: a block shaped like Smart Health W01 T03's, with synthetic ids (34 frames,
  56 facts, 7 by_eye), parses; each refusal above has a planted case; the live
  ticket-plan-sync fence passes on every registered plan.

READS
  One prompt string of at most 64 KiB per call. No file read in the reader.

BUILDER READY
  The reader, both fields, their refusals and the hostile witnesses pass; the five gates
  pass.

OWNER ACCEPTANCE
  At G16-1: Smart Health's W01 tickets parse when the owner runs the reader over them.

COMMIT
  Proposed: feat(contracts): read DESIGN INPUTS, owner judgments and ticket routes
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the reader, the fields and their vectors, read by T03, T05, T07, T08 and T12.
  Return the dated grammar as built.
```

### T03 — Evidence bound per ticket: binding v2 and per-instance frames

```
TASK 3 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M1, task 3.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  Design evidence bound per ticket for a shaped shift. Binding v2 names the root, index,
  digests and an optional facts file; the frames come from each selected ticket's DESIGN
  INPUTS. Each frame is verified and stored once, with the tickets that claim it, and each
  phase instance gets its own list of at most 48. Binding v1 stays accepted unchanged.

PREDECESSORS
  T01 and T02, in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/contracts/visual-references.ts, core/src/workflow/visual-references.ts
  core/src/workflow/visual-image.ts, core/src/gates/visual-inspection.ts
  core/src/cli/commands/start.ts - lines 340-350, where a binding is verified
  core/test/journeys/visual-references.test.ts

DO
  Extend core/src/contracts/visual-references.ts with binding v2 and bound v2, keeping
    the v1 schemas and maxFrames for v1
  Add core/src/workflow/shift/evidence.ts: assignPhaseFrames and the coverage map's
    planned half, pure
  Extend core/src/workflow/visual-references.ts to verify a v2 binding against a sealed
    shape and its tickets' DESIGN INPUTS
  Add tests under core/test/unit/workflow/ and core/test/unit/contracts/

DETAILS
  Schema ids: awsf.visual-reference-binding/v2 and awsf.visual-references-bound/v2.
  v2 binding: schema, root (absolute and private, as v1), index, digests, facts (optional,
  root-relative), mode tickets. No phases field: the shape supplies the phases.
  Verification: every frame id a selected ticket names exists in the index and hashes to
  its digest, under v1's containment, size, edge and media rules; with a facts file, every
  fact id resolves, and without one each is reported unresolved, not refused. An unknown
  frame refuses, naming the ticket and the id.
  Bound v2: each frame once (id, sha256, mediaType, bytes, width, height); claims per
  ticket (frame ids, fact ids, by_eye ids); the shift-review frame ids; the per-instance
  assignment. No per-shift frame cap: the cap of 48 is per phase instance.
  Assignment: tNN-plan and tNN-build get their ticket's frames; a checkpoint instance and
  its rechecks get the union of their tickets'; shift-review and its rechecks get the
  shape's shift-review frames (T01: the uncovered tickets' frames unless the owner named
  them); a repair's frames are decided at launch from the tickets its blocking findings
  name (T11), and a union above 48 refuses rather than being trimmed.
  Bytes: bound v2 records each instance's total image bytes, and new prints the largest,
  so the cost of a shape is read before it runs.
  Coverage map, planned half: for each ticket, its frames and facts and the instances each
  is assigned to. T11 adds what was opened and judged.
  A v1 binding naming tNN-build or shift-review verifies exactly as today.

DO NOT
  Change start.ts's flag or the v1 limits. Deliver frames to a phase (T11). Read a ticket
  file: the caller passes parsed DESIGN INPUTS.

CHEAPEST CHECK
  Unit test: a seventeen-ticket synthetic shape with 78 distinct frames, 36 on one ticket,
  verifies with each frame stored once and no assignment above 48; the v1 binding fixture
  of the visual-references journey still verifies; an unknown frame and a digest mismatch
  refuse.

READS
  The index, digests and facts files once each, at most 4 MiB, 1 MiB and 4 MiB; each image
  once, at most 4 MiB, as v1 reads it. Cost grows with distinct frames, not with claims.

BUILDER READY
  v1 and v2 vectors, the assignment, the refusals and the legacy journey pass; the five
  gates pass.

OWNER ACCEPTANCE
  At G16-1: a v2 binding over Smart Health W01's design root verifies on the owner's
  machine.

COMMIT
  Proposed: feat(visual): bind design evidence per ticket for shaped shifts
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: binding v2, bound v2, the assignment and their fixtures, read by T08, T11 and T17.
  Return the dated binding v2 shape for Smart Health's owner.
```

### T04 — Review and repair contracts, and the repairer and checkpoint prompts

```
TASK 4 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M1, task 4.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  The output contracts for a checkpoint review, a repair and the shaped shift review, and
  the prompts for the repairer role and the checkpoint reviewer. Defined and tested. The
  owner adds the repairer role to awsf.config.yaml at G16-1.

PREDECESSORS
  T01, in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/contracts/review-output.ts - verdicts, severities, BLOCKING_SEVERITIES
  core/src/contracts/build-output.ts, core/src/contracts/registry.ts
  prompts/reviewer/, prompts/builder/, prompts/shared/
  core/src/workflow/prompt-composition.ts and its tests
  awsf.config.yaml - agents.builder and agents.reviewer, read only

DO
  Add core/src/contracts/checkpoint-review-output.ts and
    core/src/contracts/repair-output.ts, registered in core/src/contracts/registry.ts
  Add prompts/repairer/system.md, prompts/repairer/user.md and
    prompts/reviewer/checkpoint.md
  Extend core/src/workflow/prompt-composition.ts and
    core/test/unit/workflow/prompt-composition.test.ts
  Add tests under core/test/unit/contracts/ and core/test/unit/workflow/

DETAILS
  Schema ids: awsf.checkpoint-review-output/v1 and awsf.repair-output/v1.
  Checkpoint review output: verdict accept or concern; findings with id, tickets,
  severity on review-output's scale (high and critical block), kind defect,
  contradiction or advisory, facts and files; factVerdicts, one per required and by_eye
  fact of each covered ticket, each pass, fail, deferred-to-owner or not-checked, with a
  reason for each that is not pass; closes, on a recheck, each earlier blocking finding
  marked closed or open; reviewedSha, the candidate commit the review judged, which the
  host checks against the candidate it delivered, as L15's guard does today.
  Host validation: an owner-judgment fact may only be deferred-to-owner; a fail with no
  finding naming it is invalid; accept with a blocking finding open is invalid; a recheck
  must mark every finding it was given. A violation is an envelope validation failure, so
  the phase's own correction round applies.
  The shaped shift review uses the same contract over all tickets, with integration
  findings that may name several tickets. The legacy shift-review keeps
  awsf.review-output/v1.
  Repair output: build-output's fields, plus addresses (finding id to files changed) and
  unaddressed (finding id to reason). Every blocking finding given to the repair appears
  in exactly one of the two.
  Repairer prompt: change only what resolves the given blocking findings; name the
  finding each change serves; leave advisory findings alone; never judge your own fix.
  Checkpoint prompt: judge the covered tickets against their briefs, DESIGN INPUTS facts,
  their plan task and milestone text and the context documents; open every assigned
  frame; give a verdict per fact; never pass an owner judgment.
  Prompt composition: ROLE_POLICIES in prompt-composition.ts has a closed list that
  rejects an unknown role, so add repairer with the common policy. The composition test's
  agent list and its expected prompt bytes accept an optional repairer, as they accept
  plan-author today, so the suite passes before and after the owner adds the role.

DO NOT
  Edit awsf.config.yaml, another role's prompts or awsf.review-output/v1.

CHEAPEST CHECK
  Compiler for the schemas, then unit tests: a valid and an invalid vector for each rule
  above, and prompt composition with and without a repairer role in a fixture config.

READS
  None at run time beyond the prompt files the role names.

BUILDER READY
  Both contracts, their validation, both prompts and the composition tests pass; the five
  gates pass.

OWNER ACCEPTANCE
  At G16-1: the owner adds agents.repairer and moves the pins this ticket lists.

COMMIT
  Proposed: feat(contracts): add checkpoint review and repair outputs and prompts
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: both contracts, both prompts and their vectors, read by T06, T10, T12 and T16.
  Return the exact agents.repairer entry to add and every test pin that adding it moves,
  found by running the suite with a fixture config that has the role.
```

### T05 — The design coverage fence, folded from light ticket T28

```
TASK 5 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M1, task 5.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  Light ticket T28, folded: a fence over the committed design indexes and over plan
  tickets that write dashboard/src. It starts green and bites on plants.

PREDECESSORS
  T02, in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  specs/tickets/T28.md - its acceptance, which this ticket carries
  specs/brainstorms/2026-11-24-design-contract.md - DC4 and section 10
  specs/design/awsf-v3-plan/frame-index.json, frame-digests.json, frame-facts.json
  specs/design/awsf-v2-w18-route-metrics/ - the per-plan index W18 kept
  core/test/unit/meta/_fences.ts, core/test/unit/meta/_ratchet.ts,
  core/test/unit/meta/scope-registry.test.ts

DO
  Add core/test/unit/meta/design-coverage.test.ts, registered in
    core/test/unit/meta/_fences.ts, using parseDesignInputs from
    core/src/contracts/design-inputs.ts

DETAILS
  For every frame index under specs/design/: every frame has its source file, its digest
  and its facts entry; no frame id or fact id repeats; every group a frame names exists;
  every board of kind screen or component is claimed by at least one ticket's DESIGN
  INPUTS, or listed unclaimed with a reason. Today no board is claimed, so the list holds
  them all. The list lives beside the fence under core/test/unit/meta/, not in an index.
  Every plan ticket whose DO block names a dashboard/src path carries a DESIGN INPUTS block
  whose ids exist in its plan's index.
  Baseline. main breaks these rules today: at 600a6da, 10 of the 13 plan tickets that
  write dashboard/src carry no DESIGN INPUTS (awsf-v3-w04-session-record T05 and T24
  among them), and specs/design/awsf-v2-w18-route-metrics/ has no facts file. Each
  existing violation goes in the shrinking ratchet with its file, rule and reason, so the
  fence starts green and refuses any new one. Measure the list on your base.
  ticketFrames: a bare key is legal only in an index whose plan field names the ticket's
  own plan. The bare keys in specs/design/awsf-v3-plan/frame-index.json name deep-plan
  tickets under the spine's plan field, so they sit in a shrinking ratchet list with file,
  key and count. The owner rekeys them to plan#Tnn at G16-1 and empties the list in the
  same commit; the resolver in core/src/contracts/visual-references.ts already reads
  plan#Tnn keys.
  A planted violation for each rule, a legal control beside it, and an empty-root refusal.

DO NOT
  Edit anything under specs/. Change the host's visual-reference resolver.

CHEAPEST CHECK
  Fence over committed files, with its plants; the live rule test passes on main's
  indexes.

READS
  Each frame index, digests and facts file under specs/design/, at most 4 MiB each, and
  each plan ticket's prompt once. Grows with indexes and tickets, never with images.

BUILDER READY
  The fence, its plants and its registration pass; the five gates pass.

OWNER ACCEPTANCE
  At G16-1: the owner rekeys the v3 index and removes its bare-key entries from the
  ratchet list in one commit. Light T28 stays open with its fold note.

COMMIT
  Proposed: test(meta): fence design coverage and plan-scoped ticket frames
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the fence and its ratchet list, read by T17 and by every later UI ticket. Return
  the exact rekey diff for the owner.
```

### T06 — The compiler builds the shape, and the legacy shape stays byte-identical

```
TASK 6 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M2, task 6.
REPOSITORY: this checkout (AWSF). Managed: one build in the M2 shift.

SCOPE
  compileShift builds a sealed shape's phases. A manifest compiled with no shape, or with
  the legacy shape, produces today's recipe byte for byte.

PREDECESSORS
  T01 and T04 landed in M1. G16-1 done.

BASELINE
  Record the unit test count at your base. Before changing compile.ts, capture
  serializeShiftRecipe's bytes for two fixture manifests as golden strings.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/workflow/shift/compile.ts IN FULL, core/src/workflow/shift/bind.ts
  core/src/workflow/compiler.ts - assertEarnedDescription, WorkflowRecipe
  core/src/workflow/phase.ts, core/src/workflow/compiled-ids.ts
  core/src/workflow/catalog.ts - compiledWorkflow, agentOwners
  core/test/journeys/shift-ceiling.test.ts

DO
  Extend core/src/workflow/shift/compile.ts and core/src/workflow/shift/bind.ts to take
    an optional sealed shape
  Extend core/src/workflow/phase.ts with the conditional field
  Extend core/src/workflow/catalog.ts and core/src/workflow/compiled-ids.ts so a shift's
    agent owners include repairer and planner when its shape names them
  Extend core/src/workflow/compiler.ts so minimumCallsFor skips conditional phases
  Add tests under core/test/unit/workflow/shift/

DETAILS
  With no shape, or isLegacyShape: every phase, description, maxCorrections and prompt is
  unchanged and serializeShiftRecipe returns the golden bytes.
  With a shape: per ticket, the brief, then tNN-plan (owner planner, awsf.plan-output/v1)
  when named, then build and tests. After the last ticket of each review instance: its
  context, its review (owner reviewer, awsf.checkpoint-review-output/v1, prompt
  prompts/reviewer/checkpoint.md), then for each round its repair (owner repairer,
  awsf.repair-output/v1), repair tests, recheck context and recheck. Then the shift review
  sequence and its rounds. Repair, repair-tests, recheck-context and recheck phases carry
  conditional: { after: <review id> }, so the runner can skip them (T10).
  maxCorrections: agent phases 1, host phases 0.
  The N + 1 assertion becomes two: agent phases equal the shape's maximum, and agent
  phases without a conditional equal its minimum. minimumCallsFor in
  core/src/workflow/compiler.ts and the agent-phase count in phase.ts count only phases
  without a conditional, so start's correction headroom funds the minimum, not skipped
  branches. A legacy recipe has none, so its numbers are unchanged.
  A shape whose digest does not cover the manifest's tickets refuses with
  ShiftShapeMismatch.
  Owners: start reads the catalog's agent owners for every shift (catalog.ts near line
  37, start.ts near line 113); a legacy shift's owners stay builder and reviewer, pinned
  by shift-catalog.test.ts unchanged.
  The tier rule is unchanged. ShiftCompileConfig.prompts gains checkpointReviewer and
  repairer, and bind.ts reads those files only when the shape needs them, so a legacy
  compile reads no new file.

DO NOT
  Change the phase machine or the task machine. Execute anything: running is T10's.

CHEAPEST CHECK
  Unit test: the golden legacy bytes, a two-ticket every shape, the W01 dependencies
  shape's phase count and call range, and a mismatched shape refused.

READS
  None beyond today's: the ticket bytes bind.ts already reads, and two prompt files only
  for a shaped shift.

BUILDER READY
  Golden bytes, shaped phases, both assertions and the refusal pass; every existing shift
  test passes unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G16-E, through T16's journeys.

COMMIT
  Proposed: feat(shift): compile checkpoint, repair and recheck phases from the shape
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M2 lands.

KEPT AND HANDOFF
  KEPT: the shaped compiler and the golden strings, read by T07, T08, T10 and T16.
```

### T07 — Routes per phase instance

```
TASK 7 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M2, task 7.
REPOSITORY: this checkout (AWSF). Managed: one build in the M2 shift.

SCOPE
  Owner routes per phase kind and per phase instance, from a ticket's routes field and
  from --route, resolved with one precedence and recorded per instance. The resolution is
  a function; T08 calls it at awsf new.

PREDECESSORS
  T01 and T02 landed in M1. G16-1 done.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/workflow/phase-routing.ts - requestedPhaseRoute, lines 83-109
  core/src/workflow/route-flags.ts - routablePhaseIds, assertRoutesReachWorkflow
  core/src/contracts/route-selection.ts, core/src/config/schema.ts - routing.phase_routes
  core/src/cli/commands/routes.ts

DO
  Extend core/src/workflow/route-flags.ts and core/src/workflow/phase-routing.ts
  Extend core/src/config/schema.ts so routing.phase_routes accepts the five kind keys
  Extend core/src/cli/commands/routes.ts to list the shift kinds and the precedence
  Add tests under core/test/unit/workflow/ and core/test/unit/cli/

DETAILS
  Kinds and the ids they reach: build, tNN-build; plan, tNN-plan; checkpoint-review,
  tNN-checkpoint-review and tNN-recheck-k; repair, tNN-repair-k and shift-repair-k;
  shift-review, shift-review and shift-recheck-k.
  Precedence, field by field as today's layering: exact-id flag; kind flag; the ticket's
  routes for that kind; config routing.phase_routes under the exact id, then the kind,
  then the role; the role's own route. A ticket's routes reach only phases that belong to
  that ticket alone: its plan and build, and a review instance or repair whose covered
  tickets are only it.
  routablePhaseIds for a shift with a shape returns its agent phase ids and the five
  kinds, so --route t02-checkpoint-review=... and --route repair=... are accepted and
  anything else is refused before the attempt exists, as today.
  The result per agent phase instance names each field's source: attempt-override,
  kind-override, ticket, phase-override, role. A resolved adapter that is disabled or
  undeclared refuses. Nothing is substituted later.
  routes list prints the five kinds and the precedence.

DO NOT
  Choose a route by quota or policy: that is W06's, inside the owner's routes. Change the
  inversion rule (T08 applies it per instance). Write awsf.config.yaml.

CHEAPEST CHECK
  Unit test: each precedence step wins over the next, field by field; a ticket route does
  not reach a two-ticket instance; an unknown id and a disabled adapter refuse.

READS
  The sealed shape and the tickets' parsed routes, passed by the caller.

BUILDER READY
  Precedence, reach, refusals and routes list pass; every existing route test passes
  unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G16-E, through T08's route table.

COMMIT
  Proposed: feat(routing): route shift phases by kind and by instance
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M2 lands.

KEPT AND HANDOFF
  KEPT: the resolution and its source labels, read by T08, T10 and T14. Return the dated
  precedence for W06 and W05 T14.
```

### T08 — Selection seals the shape, checks independence and shows the call range

```
TASK 8 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M2, task 8.
REPOSITORY: this checkout (AWSF). Managed: one build in the M2 shift.

SCOPE
  awsf new --workflow shift takes the shape options, derives and seals the shape with the
  selection, resolves every instance's route and records whether each build and repair is
  reviewed once by another provider. K1's preflight and the owner's confirm bind the
  shape and the call range. awsf start refuses a non-legacy shape until T10 lands.

PREDECESSORS
  T03 landed in M1; T06 and T07 in this shift. G16-1 done.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  specs/awsf-v3-w16-shift-checkpoints.html - W16-Q1 as the owner settled it
  core/src/cli/commands/new.ts, core/src/cli/commands/shift.ts - minimumCalls, admission
  core/src/cli/main.ts - the shift admission near line 582
  core/src/preflight/fields.ts, core/src/cli/commands/confirm.ts,
  core/src/cli/commands/start.ts
  core/src/workflow/review-routing.ts, core/src/workflow/route-flags.ts
  core/src/cli/commands/raise.ts, core/src/execution/call-budget.ts
  core/src/contracts/driver-preflight.ts - K1_FIELD_IDS
  core/src/cli/commands/production-run.ts - the adapter provider check near line 1935
  core/src/state/tiers.ts - the shift cap G16-1 added, read only

DO
  Extend core/src/cli/commands/new.ts, core/src/cli/commands/shift.ts, the shift arm of
    core/src/cli/main.ts, core/src/preflight/fields.ts, core/src/cli/commands/confirm.ts,
    core/src/cli/commands/start.ts and core/src/cli/commands/raise.ts
  Extend core/src/contracts/driver-preflight.ts and core/src/execution/call-budget.ts
  Add core/src/workflow/shift/independence.ts, pure
  Add the next free trap ids in core/src/traps/catalogue.ts with tests in core/test/traps/
  Add tests under core/test/unit/ and one journey under core/test/journeys/
  Document the flags in docs/cheatsheet.html

DETAILS
  Flags: --checkpoints <preset> (default final until T17), --checkpoint-after <ids>,
  --repair-rounds <0-2>, --shift-repair-rounds <0-2>, --plan-phase <ids>,
  --owner-judgments-stop <ids>, --shift-review-frames <ids>. Without a flag, the defaults
  derive the legacy shape until T17. The shape is derived from the sealed manifest and the
  tickets' DESIGN INPUTS and sealed beside the manifest with its digest. The manifest
  schema is unchanged; an attempt with no shape record is legacy, which keeps every
  earlier attempt and its recovery as it is.
  Independence (INV-2): each build and each repair must be covered by at least one review
  phase whose resolved provider differs from its own, or by a review instance the owner
  degraded (T09). Coverage is read in run order: a review covers a phase only if it runs
  after it on every branch. A checkpoint instance covers its tickets' builds; its recheck-k
  covers its repair-k; shift-review covers every build and checkpoint repair; only
  shift-recheck-k covers shift-repair-k. A provider is the route's explicit provider,
  else the adapter's resolved model provider, the value production-run.ts checks before
  launch; the Claude route in awsf.config.yaml names none, so the resolved one is used.
  new records each phase's provider and the result and prints each uncovered phase with
  the reviews that run after it; start refuses while one stays uncovered, so the owner
  can grant a degrade between new and start, or create a new attempt with other routes.
  Call range: admission refuses when the reachable ceiling is below the minimum, as it does
  today with N + 1. new, preflight and confirm print the minimum, the maximum and the
  ceiling, and say when the ceiling is below the maximum: a repair round may then pause the
  shift for the owner. The readout in shift.ts prints the shape's range for a shaped shift
  and today's N + 1 line, byte for byte, for a legacy one.
  One budget rule (INV-7): the funded amount is the unconditional calls plus the cold
  correction headroom start already computes; a round is funded only when it starts. Under
  W16-Q1 as recommended, the owner's confirm of a shaped shift sets its ceiling to the
  shape's maximum plus that headroom, up to the shift cap the owner wrote into
  core/src/state/tiers.ts at G16-1, and refuses above it. Every place that admits a
  ceiling for that attempt (CallBudget, confirm, start, status and raise) accepts the
  shift cap only for an attempt whose confirmed shape record it reads; every other
  attempt keeps MAX_CALL_CEILING of 20, and every test that pins 20 stays unchanged.
  K1: a shift-shape field in K1_FIELD_IDS records the shape digest, the route table, the
  independence result and the range; confirm binds it beside requestDigest and
  pathsDigest; a shape changed after confirm refuses start. The field is required only
  for a shaped attempt: a legacy record without it stays valid and fresh.
  start refuses a non-legacy shape with ShiftShapeNotRunnable; T10 removes that refusal.
  Each pre-spend refusal gets its trap and catalogue entry in this build.

DO NOT
  Spend a call, write a worktree or launch a process before these refusals. Grant a
  degrade from a flag: degrade-review is the owner's act (T09).

CHEAPEST CHECK
  Unit tests for independence over mixed-provider routes, then a journey: new with the
  dependencies preset on a three-ticket synthetic plan prints the range and the route
  table; confirm binds a ceiling above 20; start refuses with ShiftShapeNotRunnable; a
  legacy new runs exactly as today, and an ordinary attempt still refuses 21.
  Independence: a shift repair whose recheck shares its provider is uncovered even when
  an earlier review differs.

READS
  The sealed manifest, the tickets' bytes already read at selection, and the config. No
  journal read.

BUILDER READY
  Flags, sealing, independence, the range, K1's field, the start refusal and the traps
  pass; every existing shift journey passes unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G16-E, by reading T17's W01-sized admission.

COMMIT
  Proposed: feat(shift): seal the shape at selection and bind its call range
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M2 lands.

KEPT AND HANDOFF
  KEPT: the sealed shape record, the independence result and K1's field, read by T09, T10,
  T13 and T17. Return the dated flag table.
```

### T09 — degrade-review per review instance

```
TASK 9 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M2, task 9.
REPOSITORY: this checkout (AWSF). Managed: one build in the M2 shift.

SCOPE
  awsf degrade-review takes --phase on a shaped shift: one grant per review instance, or
  all, made before awsf run. Every other attempt keeps today's single grant.

PREDECESSORS
  T08, in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/cli/commands/degrade-review.ts IN FULL
  core/src/cli/commands/attempt.ts - ReviewDegradation
  core/src/workflow/review-routing.ts
  docs/driving/marimba/owner-acts.mts - read only; the verb is already an owner act

DO
  Extend core/src/cli/commands/degrade-review.ts, core/src/cli/commands/attempt.ts and the
    degrade-review arm of core/src/cli/main.ts
  Add tests under core/test/unit/cli/ and core/test/journeys/
  Document --phase in docs/cheatsheet.html

DETAILS
  --phase <id> names a review instance of the sealed shape, tNN-checkpoint-review or
  shift-review; its rechecks inherit the grant. --phase all covers every review instance.
  Repeatable, at most one grant per instance, and all excludes any other. Each grant
  records its instance ids, the reason and the owner terminal before anything else is
  persisted, exactly as today. Refused once the attempt has left PREPARED, and for an id
  that is not a review instance of the shape. On a shaped shift, the command without
  --phase refuses and lists the instances; on any other attempt it behaves as today.
  Independence (T08) and the launch check (T10) honour the grants; status lists them.

DO NOT
  Add a flag that degrades future attempts, or change routing.review. Let any path but the
  owner's terminal grant one (invariant 13: W05 T13 decides the lease form).

CHEAPEST CHECK
  Unit tests for each refusal, then a journey: a shape that start refuses for independence
  is, after the owner's grant for exactly the uncovered instance, refused only with
  ShiftShapeNotRunnable, which T10 removes. A successful start is proven in M3 (T16).

READS
  The attempt record and its sealed shape.

BUILDER READY
  Grants, refusals, status lines and the journey pass; today's degrade-review journeys pass
  unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G16-E.

COMMIT
  Proposed: feat(cli): degrade one review instance of a shaped shift
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M2 lands.

KEPT AND HANDOFF
  KEPT: the per-instance grant record, read by T10, T13 and W05 T13. Return the dated
  grant shape for W05.
```

### T10 — The runner executes checkpoint reviews and bounded repair rounds

```
TASK 10 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M3, task 10.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  The runner executes a shaped shift: checkpoint reviews in order, bounded repair rounds
  skipped when a review accepts, host gates after each repair, an independent recheck,
  and the stops the plan names. The ShiftShapeNotRunnable refusal T08 added is removed
  here.

PREDECESSORS
  T06 and T08 landed in M2. G16-1 done: the repairer role, L8's two codes with their
  coverage rows, and the shift cap are on main.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/cli/commands/production-run.ts - the shift loop, ceilingPauseBefore (near
    line 3690), the quota boundary (near line 3860), the gate-phase stop, recovery
  core/src/state/phase-machine.ts - QUEUED to SKIPPED, read only
  core/src/state/errors.ts - L8's codes as G16-1 left them, read only
  core/src/contracts/phase-recovery.ts, core/src/workflow/phase-recovery.ts
  core/src/workflow/review-routing.ts, core/src/workflow/review-evidence.ts
  core/src/workflow/output-ownership.ts, core/src/execution/call-budget.ts

DO
  Extend core/src/cli/commands/production-run.ts, core/src/workflow/phase-recovery.ts,
    core/src/contracts/phase-recovery.ts, core/src/workflow/review-routing.ts and
    core/src/workflow/output-ownership.ts
  Add core/src/workflow/shift/rounds.ts: the round decision, pure
  Remove the ShiftShapeNotRunnable refusal from core/src/cli/commands/start.ts
  Refine the evidence of the two no-trap rows G16-1 added in core/src/traps/catalogue.ts
  Add tests under core/test/unit/ and core/test/journeys/

DETAILS
  Round decision, after a review or recheck: no blocking finding open (high or critical,
  or a failed required fact) skips every remaining conditional phase of that instance;
  one open with a round left runs repair-k, repair-tests-k, recheck-context-k and
  recheck-k; one open with no round left stops; a contradiction finding stops at once.
  A skipped phase moves QUEUED to SKIPPED, and recovery treats SKIPPED as settled.
  The host commits a repair as its own candidate commit, like a build, and its gates run
  before its recheck. A red repair-tests phase is the existing gate-phase stop.
  Stops: unresolved after the last round, or with zero rounds sealed, is BLOCKED with
  checkpoint-unresolved; a contradiction is BLOCKED with checkpoint-contradiction; both on
  L8 from RUNNING, each detail naming the instance, the round (or that none was sealed)
  and the open findings. Both come after spend; G16-1 gave each a no-trap row.
  Prompts and outputs: the runner today reloads each role's prompt over the compiled one
  (production-run.ts near line 1699). For checkpoint-review, recheck and repair phases it
  keeps the compiled prompt. Its review predicate (near line 376) and the ownership table
  in output-ownership.ts learn the checkpoint review and repair schemas.
  Independence at launch: before each review or recheck starts, its resolved provider is
  checked against every build and repair it is the only cover for, as review-routing
  checks at REVIEWING. A mismatch with no degrade grant refuses before the launch and is
  never substituted.
  Budget, as T08's rule: the ceiling pause counts the remaining unconditional calls, plus
  2 before a round starts, and never pauses for a round that will be skipped. Fresh run
  (near line 2089) and resume (near line 4567) build CallBudget with the shift cap only
  for an attempt with a confirmed shape record, and resume counts only the unconditional
  phases still ahead plus a round in progress. Its remedy text names the cap that
  applies.
  The compiled order already makes a dependent build wait for its checkpoint: no
  scheduler is added.
  The shaped shift-review runs in REVIEWING as today; its rounds are T12's.

DO NOT
  Add a lifecycle edge or a blocker code (G16-1 did). Let a repair judge its own fix.
  Retry a stopped round automatically.

CHEAPEST CHECK
  Unit test of the round decision table; then journeys on the stub adapter over a
  two-ticket every shape: the checkpoint accepts (rounds skipped, 4 calls); it finds a
  blocking defect, the repair fixes it and the recheck accepts (6 calls); the recheck
  still finds it (BLOCKED, checkpoint-unresolved). A kill at each new phase kind recovers
  at the right phase. A shape whose ceiling equals its maximum plus headroom runs every
  round without a pause, and resumes at that bound; an ordinary attempt's ledger still
  refuses 21.

READS
  The attempt's status and the reviews' envelopes, as the runner reads them today. No
  scanJournal call.

BUILDER READY
  The table, the three journeys, recovery and the no-trap entries pass; every legacy shift
  journey passes unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G16-E, through T16's proof.

COMMIT
  Proposed: feat(shift): run checkpoint reviews with bounded repair rounds
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the round decision and the journeys, read by T11, T12, T13 and T16. Return the
  dated stop kinds for W05 T11 and T12.
```

### T11 — Each phase instance receives its frozen evidence

```
TASK 11 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M3, task 11.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  Each phase instance receives the evidence frozen for it: its frames, opened and proven;
  its facts' text; its tickets' plan and milestone text; the project's context documents;
  and, for a review, the right diff. The coverage map records what each instance opened
  and judged.

PREDECESSORS
  T03 landed in M1; T10 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/workflow/visual-image.ts, core/src/gates/visual-inspection.ts
  core/src/workflow/review-diff-delivery.ts, core/src/contracts/review-context.ts
  core/src/registry/catalog.ts, core/src/registry/plan-source.ts - scanAwsfPlanHtmlV1
  core/src/workflow/shift/evidence.ts

DO
  Extend core/src/workflow/visual-image.ts, core/src/gates/visual-inspection.ts,
    core/src/workflow/review-diff-delivery.ts, core/src/contracts/review-context.ts,
    core/src/registry/catalog.ts and core/src/cli/commands/production-run.ts
  Extend core/src/workflow/shift/evidence.ts with the coverage map's observed half
  Add tests under core/test/unit/ and core/test/journeys/

DETAILS
  Frames: an instance gets exactly its assignment from bound v2, and
  visual_references_inspected checks that instance's list. Each instance loads only its
  assigned frames, once, at launch; nothing loads the shift's whole frame set. A repair's
  union is decided at launch from the tickets its blocking findings name, and refused
  above 48.
  Text: each instance's envelope carries its tickets' fact ids with their text when a
  facts file was bound, by_eye and owner-judgment facts marked, and the plan task and
  milestone slices for its tickets, located with scanAwsfPlanHtmlV1 in the sealed plan
  bytes.
  Context documents: an optional catalog field, plans.context_documents, lists
  repository-relative documents such as a vision or rulings. Their digests are frozen at
  start; each review instance receives their paths and digests and reads them with its
  own tools; a document that moved refuses the review launch, as a moved ticket does.
  Diffs: a checkpoint instance gets the diff of its tickets' commits; a recheck gets the
  repair's commit and the open findings; the shaped shift-review gets the diff since the
  last checkpoint inline and every ticket's changed-file list, under the unchanged
  96,000-character cap, and reads the rest in the worktree with its read tools. An omitted
  file is listed, never dropped silently.
  Coverage map: for each ticket's frames and facts, the instances assigned, the instances
  that opened each frame (from inspection observations) and each verdict given. The
  shift-review receives the map.

DO NOT
  Raise REVIEW_CONTEXT_DIFF_MAX_CHARS or the envelope cap. Copy a design image into the
  worktree or a commit. Read a context document outside the repository.

CHEAPEST CHECK
  Unit tests for each envelope part and the map; then a journey where a checkpoint
  instance that skips one assigned frame fails visual_references_inspected, and one that
  opens all passes.

READS
  Per instance: at most 48 frames of at most 4 MiB each, its facts' text of at most
  64 KiB, plan slices of at most 32 KiB, context document digests. Cost grows with the
  instance, not with the shift.

BUILDER READY
  Every evidence part, the inspection gate per instance, the diff rules and the map pass;
  the five gates pass.

OWNER ACCEPTANCE
  At G16-E: the coverage map of T16's proof reads true.

COMMIT
  Proposed: feat(shift): deliver frozen evidence to each phase instance
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the delivery, the catalog field and the map, read by T12, T13, T16 and W07's
  capture slot. Return the dated context-document field for Smart Health's catalog.
```

### T12 — Shift Review repairs and re-issues its verdict; owner judgments are collected

```
TASK 12 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M3, task 12.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  The shaped shift review: on blocking findings with a round left, the host moves
  REVIEWING to RUNNING for shift-repair-k, gates again and issues the final verdict again
  on the new candidate. Owner-only judgments are collected for the final AWAITING_OWNER,
  or pause the run where the owner configured a stop.

PREDECESSORS
  T09 landed in M2; T10 and T11 in this shift. G16-1 done, including L16's host guard.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/state/task-machine.ts - L11, L15 and L16 as G16-1 left them, read only
  core/src/state/guards.ts - L15's candidate check and L16's host guard, read only
  core/src/cli/commands/review-record.ts, core/src/cli/commands/land.ts - review evidence
  core/src/cli/commands/production-run.ts - the review phase, checkpointAt, the quota and
    ceiling pauses
  core/src/cli/commands/review-phase.ts, core/src/contracts/phase-recovery.ts

DO
  Extend core/src/cli/commands/production-run.ts, core/src/cli/commands/review-phase.ts,
    core/src/cli/commands/review-record.ts and core/src/contracts/phase-recovery.ts
  Add core/src/workflow/shift/owner-judgments.ts, pure
  Add tests under core/test/unit/ and core/test/journeys/

DETAILS
  Rounds: an accept goes to AWAITING_OWNER as today (L15). Blocking findings with a round
  left: the host takes L16, REVIEWING to RUNNING, under the guard G16-1 added (W16-Q2,
  ruled 2026-12-07): the sealed shape has an unspent shift repair round and headroom for
  a repair and a recheck, and that re-entry draws no correction allowance;
  shift-repair-k and its gates; GATING; REVIEWING again for shift-recheck-k, which judges
  the whole candidate again and marks every earlier finding closed or open. The verdict
  the owner sees is the last recheck's, on the final candidate.
  Final outcomes: every one reaches AWAITING_OWNER through L15 with its open findings,
  contradictions included: after the last round, and with zero shift rounds sealed, and
  status says which of the two. No final-review outcome blocks; L17 keeps its codes for
  review faults only.
  Evidence: the final review's output carries reviewedSha. review-record.ts records the
  shaped review output so L15's candidate check and land.ts read the last recheck's
  verdict on the final candidate, as they read awsf.review-output/v1 today.
  Owner judgments: each owner_judgments entry of a selected ticket, and each fact a review
  returned deferred-to-owner, is collected with its ticket, frames, says text and the
  instance that deferred it, and listed at AWAITING_OWNER. A ticket named in
  --owner-judgments-stop pauses the run when the instance covering it accepts: a recovery
  checkpoint of a new kind, owner-judgment-pause, which the owner resumes with awsf resume,
  as a quota pause. A reviewer cannot pass an owner-judgment fact (T04's validation), so
  this path never meets one.

DO NOT
  Treat a collected judgment as approved. Add an owner verb or a lifecycle edge. Take L16
  as the host without a sealed, unspent round.

CHEAPEST CHECK
  Unit test of the collection; then journeys on the stub adapter: a shift review that
  finds an integration defect, repairs it and re-issues accept on the new candidate, and
  land's evidence check reads that verdict; one whose rounds are spent and one with zero
  rounds, each reaching AWAITING_OWNER with findings and the right status line; an
  owner-judgment stop that pauses and resumes. A kill between REVIEWING and the repair
  recovers.

READS
  The attempt's status, envelopes and sealed shape. No scanJournal call.

BUILDER READY
  The loop, the guard, the collection, the pause and recovery pass; legacy shift journeys
  pass unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G16-E: the collected list at AWAITING_OWNER is what the owner needs to judge.

COMMIT
  Proposed: feat(shift): repair after the shift review and collect owner judgments
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the loop, the pause kind and the collection, read by T13, T16 and W05 T11, T13
  and T15. Return the dated pause kind and edge use.
```

### T13 — Status shows the shape, the rounds and the owner's checklist

```
TASK 13 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M3, task 13.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  awsf status, status --evidence and the next action show a shaped shift: each review
  instance and the rounds it used, skipped phases, a stop with its open findings, the call
  range against the ceiling, the route per instance, degrade grants, and at AWAITING_OWNER
  the owner's checklist of collected judgments. A stopped shaped shift's accepted prefix
  can be adopted and closed exactly.

PREDECESSORS
  T12, in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/cli/commands/status.ts, core/src/lifecycle/renderer.ts,
  core/src/lifecycle/next-steps.ts
  core/src/workflow/candidate-seed.ts, core/src/cli/commands/adopt.ts,
  core/src/cli/commands/close.ts - builtTickets
  docs/driving/skills/awsf/cookbooks/run_and_observe.md - how the display is read, read
    only

DO
  Extend core/src/cli/commands/status.ts, core/src/lifecycle/renderer.ts and
    core/src/lifecycle/next-steps.ts
  Extend core/src/workflow/candidate-seed.ts and core/src/cli/commands/close.ts
  Add tests under core/test/unit/cli/ and core/test/unit/lifecycle/
  Document the display in docs/cheatsheet.html

DETAILS
  The ordinary display adds one Shape line (preset, instances, rounds used of allowed,
  calls spent within the range) and one Waiting line at AWAITING_OWNER (collected
  judgments, open advisory findings). --evidence adds the instance table: id, covered
  tickets, route, verdict per round, frames opened of assigned, and the judgments with
  their frames. A stop names the instance, the round and its open findings, and the next
  action names the owner's choices without performing one. A legacy shift prints exactly
  today's lines.
  Shaped prefix. candidate-seed.ts rebuilds a source shift's recipe from its manifest
  alone and requires SUCCEEDED for every phase in the prefix. For a source with a shape
  record it rebuilds with the sealed shape, settles SKIPPED conditional phases, and counts
  a ticket complete only when its build and tests succeeded and every checkpoint instance
  covering it accepted, at once or on a recheck; a ticket built after the last accepted
  checkpoint is outside the prefix. Adoption records the shape digest and the accepted
  instances with the prefix. builtTickets in close.ts reads the shape the same way, so the
  owner closes exactly the tickets that prefix holds. A legacy source is unchanged.

DO NOT
  Print an unrequested board, or add a write path. Change the --json status shape except
  by adding optional fields.

CHEAPEST CHECK
  Unit tests rendering a fixture status at each point: mid-shift, after a skipped round,
  at a checkpoint-unresolved stop, at an owner-judgment pause, at AWAITING_OWNER with
  judgments, and a legacy shift unchanged. Unit tests of the shaped prefix: a stop at the
  second checkpoint yields the tickets the first accepted, and a skipped round is
  settled; the legacy adoption tests pass unchanged.

READS
  One status record and the sealed shape. Flat in shift length.

BUILDER READY
  Every rendering, the legacy case and the cheatsheet fence pass; the five gates pass.

OWNER ACCEPTANCE
  At G16-E: the owner can say from status alone where the shift is and what waits for
  them.

COMMIT
  Proposed: feat(cli): show a shaped shift's progress and the owner's checklist
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the renderings and fixtures, read by T16 and by W08's harness. Return the dated
  display lines for the driving documents the owner updates at G16-E.
```

### T14 — Metrics count every phase kind and four outcomes

```
TASK 14 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M4, task 14.
REPOSITORY: this checkout (AWSF). Managed: one build in the M4 shift.

SCOPE
  Route metrics count each phase kind on its own and compute four outcomes per role, model
  and effort: first-pass acceptance, findings closed by the first repair, defects first
  found at the shift review after a checkpoint passed, and calls, tokens and time per
  accepted ticket.

PREDECESSORS
  T10 landed in M3.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/metrics/role-rows.ts, core/src/metrics/phase-facts.ts,
  core/src/metrics/payload.ts
  dashboard/shared/route-metrics.ts
  core/test/unit/metrics-parity.test.ts - the JSON body and the readout hash at line 223
  specs/awsf-v2-w18-route-metrics.html - the metric catalog

DO
  Extend core/src/metrics/phase-facts.ts
  Add core/src/metrics/shift-outcomes.ts
  Add tests under core/test/unit/metrics/

DETAILS
  phaseKind: build, plan, checkpoint-review, recheck, repair, shift-review, shift-recheck,
  derived from the phase id; legacy phases map to build and shift-review. The split lives
  only in shift-outcomes.ts, a view of its own: buildRoleRows, which the metrics payload
  and today's text both use (payload.ts near line 126), keeps its grouping, so a repairer
  appears there as a role like any other and nothing else in the JSON moves.
  First-pass acceptance: tickets whose first covering review accepted with no blocking
  finding, over tickets reviewed. Closed on first repair: blocking findings the first
  recheck closed, over those given to a first repair. Escaped: blocking findings first
  raised by shift-review or shift-recheck on a ticket a checkpoint had accepted. Cost per
  accepted ticket: calls, tokens summed from usage events rather than the last call, and
  wall time, per ticket of a landed shift. Each outcome carries its denominator and shows
  none when it is zero.
  The --json body and GET /api/v1/metrics stay byte-identical: W16 adds no field.
  Findings: the projection's envelope query carries no finding payload today
  (role-rows.ts near line 520). Name the evidence source the outcomes read, read it only
  for the window's shaped attempts, and cap one readout at 64 attempts, reporting any
  excess rather than reading it.

DO NOT
  Change the metrics JSON, the API, the dashboard or a migration. Score a review's
  quality.

CHEAPEST CHECK
  Unit tests over a fixed projection: two shifts, one with a repaired checkpoint and an
  escaped defect, give each outcome a known value; the parity test passes unchanged on a
  fixture that holds shaped phases.

READS
  The window's projection rows only, never a whole-corpus .all(), and at most 64 shaped
  attempts' finding evidence. No journal replay.

BUILDER READY
  The kinds, the four outcomes, their denominators and the unchanged parity test pass; the
  five gates pass.

OWNER ACCEPTANCE
  At G16-E, through T15's readout.

COMMIT
  Proposed: feat(metrics): count shift phase kinds and their outcomes
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M4 lands.

KEPT AND HANDOFF
  KEPT: the outcome functions and fixtures, read by T15, T16 and W06's policy. Return the
  dated definitions for W06 and W10.
```

### T15 — awsf metrics prints the shift outcomes

```
TASK 15 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M4, task 15.
REPOSITORY: this checkout (AWSF). Managed: one build in the M4 shift.

SCOPE
  The unfiltered text output of awsf metrics gains a Shift phases section appended after
  metricsReadout's lines, so the readout's hash pin holds. W04 T23's section, when it
  lands later, follows the same rule.

PREDECESSORS
  T14, in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/src/cli/commands/metrics.ts
  core/test/unit/metrics-parity.test.ts - lines 166-173 and 223
  specs/awsf-v3-w04-session-record-build-prompts.md - T23's DETAILS, which append the
    same way

DO
  Add the section to core/src/cli/commands/metrics.ts with its formatter in
    core/src/metrics/
  Add tests under core/test/unit/

DETAILS
  From T14's view, not from role rows. For the window: rows per role and phase kind with
  calls, first-pass acceptance, closed
  on first repair, escaped defects and cost per accepted ticket, each with its
  denominator; at most 32 rows; none when no shaped shift is in the window. Filtered and
  proving-ground output, and --json, are unchanged.

DO NOT
  Add a JSON field or change metricsReadout's output.

CHEAPEST CHECK
  Unit test: the fixture of T14 prints the expected section; the parity test and the hash
  pin pass unchanged.

READS
  T14's outcome rows, at most 32.

BUILDER READY
  The section, the empty case and the unchanged pins pass; the five gates pass.

OWNER ACCEPTANCE
  At G16-E: the section answers which route needs repair most often.

COMMIT
  Proposed: feat(cli): print shift phase outcomes in awsf metrics
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M4 lands.

KEPT AND HANDOFF
  KEPT: the formatter and its fixture, read by T17.
```

### T16 — The two-ticket proof, and the new stops' traps

```
TASK 16 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M4, task 16.
REPOSITORY: this checkout (AWSF). Managed: one build in the M4 shift.

SCOPE
  The first proof as a journey on the stub adapter, a trap or no-trap entry for every
  refusal and stop W16 added, and the legacy journey unchanged.

PREDECESSORS
  T12 and T13 landed in M3; T14 in this shift.

BASELINE
  Record the unit, journey and trap counts at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  core/test/journeys/shift-ceiling.test.ts, core/test/fixtures/shift-plan.ts
  core/test/traps/_harness.ts, core/src/traps/catalogue.ts
  specs/awsf-v3-w16-shift-checkpoints.html - Notes, the first proof

DO
  Add core/test/journeys/shift-checkpoints.test.ts and its fixtures under
    core/test/fixtures/
  Add any missing trap tests under core/test/traps/ and entries in
    core/src/traps/catalogue.ts

DETAILS
  Two synthetic tickets, T02 depending on T01, preset every, one round each, routes on two
  stub providers so independence holds. T01 carries a planted visual defect the configured
  gates pass: a wrong colour token in a rendered fixture no test checks. The checkpoint
  reviewer stub, reading T01's frame and fact, fails the fact; the journal shows T02's
  build has not started; the repair fixes it; the recheck closes the finding; T02 builds.
  The shift-review stub finds a separate integration defect between T01 and T02; the shift
  repair fixes it; shift-recheck accepts on the new candidate. The attempt reaches
  AWAITING_OWNER with no owner act after start, after 8 calls, and every phase sits in its
  kind's metric row.
  Variants: the legacy shape on the same tickets runs as today with N + 1 calls; an
  owner-judgment stop pauses and resumes; a second failure blocks with
  checkpoint-unresolved; a degraded instance runs on one provider and is labelled so.
  Traps: every pre-spend refusal T01 to T13 added has a trap test with its own-mutant, and
  each after-spend stop has its no-trap reason; awsf traps exits 0.

DO NOT
  Call a real provider. Copy an owner journal. Name a trap without its catalogue entry.

CHEAPEST CHECK
  The journey itself: no earlier check can show a defect caught before a dependent build.

READS
  Synthetic state only, at most 2 tickets, 2 frames, 8 calls. The journey stays under 60
  seconds.

BUILDER READY
  The proof, its variants, the traps and awsf traps pass; the five gates pass.

OWNER ACCEPTANCE
  At G16-E: the owner reads the journey's journal order and agrees it shows the catch
  before the dependent build.

COMMIT
  Proposed: test(shift): prove checkpoints catch a defect before its dependent build
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M4 lands.

KEPT AND HANDOFF
  KEPT: the journey, its fixtures and the trap entries, read by T17 and by W02's suite.
  Return the measured calls and time.
```

### T17 — A Smart Health W01-sized shift admits, and the default becomes dependencies

```
TASK 17 of 17. Plan: specs/awsf-v3-w16-shift-checkpoints.html, milestone M4, task 17.
REPOSITORY: this checkout (AWSF). Managed: one build in the M4 shift.

SCOPE
  A selection the size of Smart Health W01 admits as one shift; the default preset
  becomes dependencies with one repair round; the closing record and the handoffs are
  returned.

PREDECESSORS
  T15 and T16, in this shift.

BASELINE
  Record the unit, journey and trap counts at your base.

READ FIRST
  Section A of specs/awsf-v3-w16-shift-checkpoints-build-prompts.md
  specs/awsf-v3-w16-shift-checkpoints.html - Purpose, Notes (Smart Health W01 measured)
  core/src/cli/commands/new.ts, core/src/workflow/shift/shape.ts
  docs/cheatsheet.html

DO
  Add core/test/unit/workflow/shift/w01-size.test.ts and its synthetic fixtures under
    core/test/fixtures/
  Change the default preset and rounds in core/src/cli/commands/new.ts and
    core/src/workflow/shift/shape.ts
  Pass the legacy options in the journeys under core/test/journeys/ whose intent is a
    legacy shift
  Update docs/cheatsheet.html

DETAILS
  Property test with synthetic tickets in W01's shape: 17 tickets in 4 milestones with
  W01's in-selection dependencies, 78 distinct frames, 36 on the largest ticket, 56 facts
  on one. Selection derives 9 checkpoints and 10 review instances, no instance above 48
  frames, every frame stored once, a range of 28 to 50, the shift review assigned T17's
  32 frames, and confirm binds a ceiling of 50 plus the headroom start computes, under
  W16-Q1 as settled. A synthetic selection whose maximum exceeds the shift cap is refused
  at confirm, with the cap named.
  Default: awsf new --workflow shift with no --checkpoints derives dependencies with one
  round per checkpoint and one for the shift review; --checkpoints final --repair-rounds 0
  --shift-repair-rounds 0 derives the legacy shape. The cheatsheet says both. Journeys
  that create a shift without flags and test legacy behaviour, such as
  shift-milestone.test.ts near line 257, pass those options, so they keep testing it.
  Closing record, returned in the envelope: per milestone, landed revisions and gate
  counts; T16's measured calls and time; the note for W04's remaining milestones (seal with
  the legacy options to keep W04's budget table, or take the default); dated handoffs for
  W05, W06, W07, W08, W15 and v2 W10.

DO NOT
  Read Smart Health's repository or its images: the fixtures are synthetic. Change a plan
  or ticket.

CHEAPEST CHECK
  The property test; then the default-flip unit test and every legacy test unchanged.

READS
  Synthetic fixtures only.

BUILDER READY
  The size test, the default flip, the legacy options and the cheatsheet pass; the five
  gates pass.

OWNER ACCEPTANCE
  At G16-E: Smart Health W01 is sealed as one shift with the default and reaches the final
  AWAITING_OWNER without an owner act after start, or stops only where the plan says.

COMMIT
  Proposed: feat(shift): make dependency checkpoints the default shift shape
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M4 lands. The spine's W16 rows move only after G16-E.

KEPT AND HANDOFF
  KEPT: the size test, read by every later shift change. Return the closing record and the
  handoffs above, dated.
```
