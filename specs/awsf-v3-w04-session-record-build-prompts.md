# AWSF v3 W04 — Session record: build prompts

Plan: `specs/awsf-v3-w04-session-record.html`. Tickets: `specs/tickets/awsf-v3-w04-session-record/`.

Section A holds the conventions every ticket shares. Section B holds one build prompt per task. Section B is the single prompt source: each ticket carries its block byte for byte, and any Handoff an owner adds to a ticket sits above `## Build prompt`, never inside or after it.

# Section A — Conventions

## Execution

- Each milestone runs as one managed shift: `awsf new --workflow shift --plan awsf-v3-w04-session-record --milestone Mx` seals the whole milestone on its base. Builds run serially on the accumulating head; the host commits each build after its five gates pass; one opposite-provider review covers the milestone.
- A shift cannot pause inside a milestone. Every owner commit and check sits at a boundary (G04-S, G04-1, G04-2, G04-3, G04-E in the plan's Execution section) and is in the base before the next milestone is sealed. A build that finds a missing owner prerequisite stops and reports it; it never asks for an owner repair mid-shift.
- A build never commits, lands, closes, publishes, attests a journey, raises a ceiling, edits a plan, a ticket or a marker, or writes a Handoff. It returns its findings, dated, in its envelope's notes.

## Write boundary

- The builder writes `core/src/**`, `core/test/**`, `dashboard/**`, `prompts/**` and `docs/cheatsheet.html`, minus every protected path. W04 needs no file under `prompts/`.
- Protected, read only: `AGENTS.md`, `awsf.config.yaml`, `awsf.project.yaml`, `core/src/state/**`, `core/src/policy/**`, `core/src/observability/migrations/**`, `core/src/execution/transport-broker.ts`, `dashboard/shared/credential-patterns.ts`, `.oxlintrc.json`, `docs/driving/**`, `specs/*.html`, `specs/*-build-prompts.md`, `specs/tickets/*/**`. Also never written: `README.md`, `package.json` and the rest of `specs/**`.
- New source files go only in parts of `core/src` that `risk.paths` in `awsf.config.yaml` already names. A new top-level part fails `core/test/unit/meta/risk-map.test.ts` and needs a protected change, so it stops the shift.
- A ticket's DO block names only builder-writable paths, spelled in full, because K1's write-boundary field (TR-16) reads every path-shaped word in it. Protected files appear only under READ FIRST or DO NOT.
- New and changed shipped functions stay within `.oxlintrc.json`: at most 150 lines, complexity at most 30, depth at most 4, and no import of `cli` from below `cli`. Tests are exempt from size. No exception can be added; the file is protected.

## Never

- A new dependency (invariant 7). `node:child_process` outside the broker, or `shell: true` (invariants 3, 4).
- A new delete, truncation, force or push site (invariant 8, WD1). The fourteen `ALLOWED_DELETES` lines in `core/test/unit/meta/no-destructive-paths.test.ts` stay byte-identical, each in its own file.
- A SQL write outside `core/src/observability/sqlite.ts` and `core/src/observability/projector.ts`; a table outside an owner migration (invariant 6).
- A committed runtime record, receipt or manifest (invariant 10); a credential-shaped value (invariant 9) — scrub probes are generated at run time; a real transcript, private data or a machine path.
- A capture hook, a trained retriever, a goal store, a daemon, or any new authority for planning decisions or factory state.
- An agent, model or tool named in a commit identity, message or trailer (invariant 11).

## On-touch rule (C2, IM9)

A build that edits a file holding one of W04's fifteen upward imports moves that import in the same build. The fifteen: contracts attribution-record and traps-readout to traps; design-context, design-output, preview-record and project-register-output to registry; next-steps to state; publish-output to publish; persistence delegate-replays and task-delegate to delegate; plan-tickets and ticket-store to registry; registry plan-admission to closure; git closure to closure and to registry. T13 and T14 remove the rest and prove zero.

## Cheapest check and fences

- Name the first check that can refuse a wrong result, in this order: compiler, lint rule, fence over source, unit test, several parts running, browser, reviewer. Use a later one only when no earlier one can see the fault. `.oxlintrc.json` is protected, so where a lint rule would be cheapest the build writes a fence and the owner adds the rule at a boundary.
- A fence is a test file in `core/test/unit/meta/`, registered by file name in `core/test/unit/meta/_fences.ts` with its rule, areas, roots and plant test names; `scope-registry.test.ts` refuses a registration whose file is elsewhere and a fence with no live rule test separate from its plants. A fence carries one planted violation for every spelling it claims (including import aliases and namespace forms) with a legal control beside it, and refuses an empty or missing scan root. A legacy exception names its file, its whole trimmed line and its count, in a list that may only shrink (`core/test/unit/meta/_ratchet.ts`).

## Read budgets

Every new reader, readout, check and test states its budget, checks it before allocating, and reports incomplete or unavailable on overflow. No new code reads a whole journal; new code never calls `scanJournal`.

| Key | Per operation, and as the corpus grows |
| --- | --- |
| S, source scans | shipped code under `core/src`, `dashboard/src`, `dashboard/shared`, code files in `docs/driving`; at most 4,096 files, 1 MiB each by size check, 64 MiB per pass, one file in memory. 446 files today; grows with shipped code only, never with plans, tickets, fixtures or journals |
| H, hostile cases | ten cases of at most 2 KiB, one good control of at most 16 KiB per boundary, at most 64 boundaries per shard. About 140 boundaries today |
| J, session streams | rows at most 64 KiB with newline; append tail at most 192 KiB in 64 KiB reads (`TAIL_CHUNK_BYTES`); replay pages at most 128 rows or 1 MiB plus one carried row. Append cost is fixed however long a stream grows |
| I, saved input | one sealed generation; 16 KiB reads; at most 64 KiB kept per line; at most 128 lines or 1 MiB per slice, also while draining. Longer transcripts cost slices, not memory |
| P, served pages | keyset seek; at most 64 candidates examined, 32 results, 64 KiB response, 8 KiB per fragment, 8 references per item. Independent of total rows |
| G, Git and landings | pinned repository, base, tip; broker `maxBuffer` at most 256 KiB, 30 s timeout, at most 128 commits per slice, no patches; per attempt status at most 2 MiB, then a backward read to `LANDED` in 64 KiB chunks with a 2 MiB cap that `closure-tail.ts` lacks. Shift journals of 158-332 MB are never loaded |
| D, documents | one admitted blob of at most 1 MiB by size check, scrubbed whole, indexed in 32 KiB slices, at most 128 postings per transaction; query words at most 64 bytes. Nothing is crawled |
| F, test fixtures | at most 2 linked sessions, 128 events, 4 documents, 12 commits, 6 attempts; saved specimens at most 32 KiB; long inputs generated at run time in 16 KiB pieces. Fixed |
| T, test time | each new test file at most 5 s on the gate host; M1's hostile layer at most 30 s in all; T25's journey at most 30 s. The unit gate allows 600 s and took 319.7 s on the first W04 candidate; no W04 test reads plans, journals or attempts, so its time does not grow with them |

## Builder ready, for every ticket

The named cheapest refusal fails on its planted case and passes on its control; the focused tests pass; `npm run test:unit`, `npm run typecheck`, `npm run lint`, `npm run test:journeys` and `npm run test:traps` pass on the host's candidate. The host's results are the evidence, not the builder's statement.

## Kept records

Each ticket's KEPT line names the Git files a later step reads. Inside the shift they are read in the accumulating head. After landing they are in `main`, beside the attempt journal's `LANDED` transition, base, candidate and sealed selection. After adoption they are in the target attempt's candidate; its journal carries no ticket selection, so the owner closes with `awsf close --commit`. After closure the closure record and marker commit join them. Publication changes nothing. No later step reads an attempt's private files. Runtime session streams belong to the project, not to an attempt.

## Markers and handoff

Builders flip nothing. After a milestone lands, the owner moves its rows and ticket states together with `awsf close`. Findings go in the envelope's notes, dated; the owner records any Handoff above `## Build prompt` at a boundary.

# Section B — Task prompts (recommended)

### T01 — The hostile-input table and the boundary inventory

```
TASK 1 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 1.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  LC2's infrastructure (C1, Q131), with no parser rollout (WD2). At 9fc8c28: 63 JSON.parse
  calls in 44 code files under core/src, two more lines in one patch file that are data, two
  in dashboard/src; ten YAML parse or parseDocument calls in ten files; G2 counted 65 TypeBox
  check sites in 38 files at 453d43f. Count executable sites, not grep lines.

PREDECESSORS
  None inside W04. G04-S done: the plan landed and its questionables are settled.

BASELINE
  Record the unit test count at your base. A red base is reported, not fixed here.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  specs/awsf-v3-w04-session-record.html - Solution, Read budgets, task 1
  specs/tickets/awsf-v3-plan/W04.md - Handoff C1
  core/test/unit/meta/_fences.ts, _ratchet.ts, _scope.ts, _walk.ts, scope-registry.test.ts
  core/src/contracts/registry.ts, core/src/contracts/typebox.ts

DO
  Create the shared case table, the site inventory and the runner under core/test/unit/hostile/
  Create the coverage fence core/test/unit/meta/hostile-coverage.test.ts and register it in
    core/test/unit/meta/_fences.ts

DETAILS
  Ten cases, held as bytes until the layer under test: JSON null; an own __proto__ key; an
  own constructor key; a ..name path component; a split surrogate; CRLF; bytes that are not
  UTF-8; an embedded newline; an empty string; a number past Number.MAX_SAFE_INTEGER. Build
  own keys deliberately, not by object literal. Each adapter states the expected outcome
  per case: refused, normalized to a named value, or accepted unchanged, with side effects.
  The inventory assigns every parse and runtime contract site in shipped code to exactly one
  of T02 to T10, by file and site; patch data is excluded by extension. A site whose input
  is produced in the same expression (the clones at core/src/contracts/typebox.ts:74 and
  core/src/planning/views.ts:16) is classified internal by exact line, in a list that may
  only shrink. Sites assigned to a shard that has not landed are listed, not yet witnessed;
  each shard switches its own witness check on. An adapter that refuses everything fails
  its good control; one that accepts everything fails its cases.

DO NOT
  Change product code. Read a plan, ticket, fixture corpus or journal. Write the 140-odd
  boundary adapters here. Put a fence file outside core/test/unit/meta/.

CHEAPEST CHECK
  Fence over source: an unassigned site fails. Plant one violation for each claimed
  spelling (JSON.parse, yaml parse under an import alias, parseDocument, Value.Check, a
  compiled Check) and refuse an empty or missing root. Register the plant tests and one
  live rule test in _fences.ts.

READS
  Budget S over shipped code only: 446 files today, growing with shipped code, never with
  plans, tickets or journals. Time within budget T.

BUILDER READY
  The fence refuses each plant and the empty root; scope-registry passes; the runner's
  always-refuse and always-accept adapters fail; the five gates pass.

OWNER ACCEPTANCE
  At G04-1: the inventory matches the shipped sites and T10's global assertion is green.

COMMIT
  Proposed: test(core): add the hostile-input table and boundary inventory
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands. Edit neither the plan nor this ticket.

KEPT AND HANDOFF
  KEPT: core/test/unit/hostile/ (table, inventory, runner) and the coverage fence, read by
  T02 to T11 and T15. Return dated counts per shard and the internal list.
```

### T02 — Persistence decoders face the table

```
TASK 2 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 2.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One parser area (WD2): the eleven JSON decode calls in core/src/persistence (attempt-lock,
  closure-tail, journal, project-closure-journal, replay, status-store).

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/unit/hostile/ - the table and the persistence entries of the inventory
  core/src/persistence/journal.ts, replay.ts, status-store.ts, attempt-lock.ts,
    closure-tail.ts, project-closure-journal.ts
  core/test/unit/meta/no-destructive-paths.test.ts - the allowed delete lines

DO
  Add the persistence shard adapters under core/test/unit/hostile/
  Isolate decode seams where a case needs one, in core/src/persistence/

DETAILS
  Each adapter calls the production decoder through its real seam, with one synthetic row
  or positioned tail. Check object shape and a safe sequence number before trust. Every
  journal reader keeps three cases apart: a terminated line that does not parse is
  corruption and refuses; an unterminated whole record is adopted; an unterminated partial
  line is a torn tail, reported and kept. Switch on this shard's witness check.

DO NOT
  Change terminal sealing, file modes or an allowed delete line. Call scanJournal or use a
  journal file as a fixture. Touch another shard's sites.

CHEAPEST CHECK
  Unit test: the decoder's runtime outcome is what can be wrong; no type or source scan
  sees it.

READS
  Budget H, plus one positioned tail of at most 192 KiB. Fixed cost however large real
  journals grow.

BUILDER READY
  Removing one witness fails the shard; accepting a corrupt sequence fails a test; the five
  gates pass.

OWNER ACCEPTANCE
  At G04-1: corruption, adoption and torn tail stay distinct.

COMMIT
  Proposed: test(persistence): run journal and status decoders on hostile input
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the persistence adapters and recovery controls, read by T17. Return the dated list
  of seams and outcomes.
```

### T03 — Run-control decoders face the table

```
TASK 3 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 3.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One parser area (WD2): JSON sites in core/src/execution (continuity-store,
  launcher-barrier, operation-lease), core/src/workflow (plan-author-input, protected-grants,
  prove/bind, prove/corpus, review-diff-delivery, visual-references) and
  core/src/git/protected-reconcile.ts. YAML in visual-references belongs to T07.

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/unit/hostile/ - the run-control entries of the inventory
  the source files named in SCOPE

DO
  Add the run-control shard adapters under core/test/unit/hostile/
  Correct decode seams a case shows wrong, in core/src/execution/ core/src/workflow/ and
    core/src/git/protected-reconcile.ts

DETAILS
  One synthetic packet, checkpoint or record per decoder, including a JSON field nested in
  a valid container. Test through an injected seam the real caller uses, recording effects.
  Invalid input launches nothing, claims no lease, trusts no reference and authorizes
  nothing; each valid control still works. Switch on this shard's witness check.

DO NOT
  Edit the broker, rewrite recovery, broaden a permission or build an archive reader.

CHEAPEST CHECK
  Unit test through an injected seam; types do not constrain incoming bytes.

READS
  Budget H. No process, private directory, attempt listing or journal, so cost does not
  grow with attempts.

BUILDER READY
  A planted false accept fails; the five gates pass.

OWNER ACCEPTANCE
  At G04-1: invalid input has no external effect.

COMMIT
  Proposed: test(execution): run control-record decoders on hostile input
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the run-control adapters, read by T10's global assertion. Return the dated
  boundary and refusal map.
```

### T04 — Transport decoders face the table

```
TASK 4 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 4.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One parser area (WD2): core/src/adapters (claude-code-stream, pi-codex-stream, pi-codex,
  stub), core/src/quota/parse.ts, core/src/decision/jev-transport.ts, core/src/doctor/quota.ts.
  These read provider streams, not saved sessions (G5): both provider fixture sets were
  recorded with session persistence off.

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/unit/hostile/ - the transport entries of the inventory
  the source files named in SCOPE
  core/test/fixtures/providers/claude/PROVENANCE.md and codex/PROVENANCE.md, line 25

DO
  Add the transport shard adapters under core/test/unit/hostile/
  Isolate parse seams a case needs, in core/src/adapters/ core/src/quota/ core/src/decision/
    and core/src/doctor/

DETAILS
  Test bad UTF-8 at framing and the hostile values at nested event fields inside a valid
  envelope, and in quota and decision bodies. An ignored or malformed event never becomes a
  success, an affirmative decision or a measured zero. Use an injected transport. Switch on
  this shard's witness check.

DO NOT
  Call a provider or the network. Change credential access. Build a saved-session reader
  or author a WD5 specimen.

CHEAPEST CHECK
  Unit test with an injected transport.

READS
  Budget H. No provider session, production response or journal, so cost does not grow
  with transcripts.

BUILDER READY
  Each refusal and valid routing control holds; the five gates pass.

OWNER ACCEPTANCE
  At G04-1: transport formats stay distinct from save formats.

COMMIT
  Proposed: test(adapters): run transport decoders on hostile input
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the transport adapters and stream controls, read by T18 and T19. Return dated
  decoder paths.
```

### T05 — Readout decoders face the table

```
TASK 5 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 5.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One parser area (WD2): values decoded for readouts. core/src/api/routes.ts;
  core/src/cli/commands (group, preview, review-record, rework); core/src/metrics
  (phase-facts, role-rows, route-arm-replays, task-class); core/src/observability
  (projector, queries); core/src/closure/readout.ts; core/src/planning/views.ts;
  dashboard/src (theme, canvas-pins). WD7: the metrics JSON is W18's public API.

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/unit/hostile/ - the readout entries of the inventory
  the source files named in SCOPE
  core/test/unit/metrics-parity.test.ts, core/src/metrics/payload.ts

DO
  Add the readout shard adapters under core/test/unit/hostile/
  Correct readout decoders a case shows wrong, in core/src/api/ core/src/cli/commands/
    core/src/metrics/ core/src/observability/ core/src/closure/ core/src/planning/ and
    dashboard/src/

DETAILS
  One hostile field per row inside a valid wrapper; where a reader splits a file, extract
  the single-row seam and show the caller uses it. Name which values are unavailable,
  refused or deliberately ignored; an absent row never becomes a valid zero. Valid output
  stays unchanged. Switch on this shard's witness check.

DO NOT
  Change awsf.route-metrics/v1, the API's route vocabulary or a migration. Add SQL writes
  outside sqlite.ts and projector.ts.

CHEAPEST CHECK
  Unit test.

READS
  Budget H, one row of at most 16 KiB per boundary. No attempt inventory, journal or plan,
  so cost does not grow with attempts.

BUILDER READY
  The metrics parity test passes unchanged; negative witnesses fail when removed; the five
  gates pass.

OWNER ACCEPTANCE
  At G04-1: no malformed value reads as success.

COMMIT
  Proposed: test(observability): run readout decoders on hostile input
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the readout adapters, read by T10 and T20. Return the dated fallback map.
```

### T06 — Structured-document decoders face the table

```
TASK 6 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 6.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One parser area (WD2): documents parsed into values. core/src/config/effective-config.ts;
  core/src/contracts (interrupted-turn, parse-envelope); core/src/gates (artifacts, review);
  the JSON site in core/src/planning/evidence.ts; the plan HTML parser in
  core/src/registry/plan-source.ts; the non-YAML ticket body parsing in
  core/src/persistence/plan-ticket-body.ts; and the protected scrubber through its public
  functions only.

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/unit/hostile/ - the document entries of the inventory
  the source files named in SCOPE
  core/src/policy/redaction.ts (protected, read only): line 43 writes output[key] on a
    plain object, so an own __proto__ key is dropped or replaces the prototype

DO
  Add the document shard adapters under core/test/unit/hostile/
  Correct unprotected document seams a case shows wrong, in core/src/config/
    core/src/contracts/ core/src/gates/ core/src/planning/ core/src/registry/ and
    core/src/persistence/

DETAILS
  Feed each case through the production entry and follow it to its first trust decision.
  An embedded newline creates no second record; an own __proto__ key neither sets a
  prototype nor drops a field. Record the scrubber's own-key defect as one exact pending
  entry in the inventory; the owner removes it with the fix at G04-1. Log no malformed
  content. Switch on this shard's witness check.

DO NOT
  Edit protected policy. Loosen a contract. Take YAML sites (T07) or contract rollout
  (T08 to T10).

CHEAPEST CHECK
  Unit test.

READS
  Budget H, one synthetic document per case. Never the registered plan or ticket corpus,
  so cost does not grow with plans.

BUILDER READY
  A changed accept or refuse outcome fails; the pending entry is exact; the five gates pass.

OWNER ACCEPTANCE
  At G04-1: the pending entry is the only open one in this shard.

COMMIT
  Proposed: test(contracts): run structured-document decoders on hostile input
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the document adapters and the pending entry, read by the owner at G04-1. Return the
  dated production-to-test map.
```

### T07 — YAML parsers face the table

```
TASK 7 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 7.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One parser area (WD2): the ten YAML calls in core/src/closure/tree.ts,
  core/src/config/load.ts, core/src/persistence (plan-ticket-body, plan-tickets,
  ticket-store), core/src/planning/evidence.ts, core/src/registry (catalog, contracts,
  placement) and core/src/workflow/visual-references.ts. Enumerate the sites; do not trust
  an older count.

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/unit/hostile/ - the YAML entries of the inventory
  the source files named in SCOPE

DO
  Add the YAML shard adapters under core/test/unit/hostile/
  Correct YAML seams a case shows wrong, in core/src/closure/ core/src/config/
    core/src/persistence/ core/src/planning/ core/src/registry/ and core/src/workflow/

DETAILS
  One minimal valid document per format, plus the ten cases at nested fields. Duplicate
  keys, CRLF, quoting and ticket state literals keep today's meaning; bad bytes are tested
  before decoding; a ..name component is not by itself parent traversal. Ticket byte
  agreement holds. If you edit plan-tickets or ticket-store, move its registry import
  (on-touch rule). Switch on this shard's witness check.

DO NOT
  Add a second grammar. Edit a real ticket or protected configuration.

CHEAPEST CHECK
  Unit test.

READS
  Budget H, one synthetic document of at most 16 KiB per case. Never the registered plans
  or tickets, so cost does not grow with them.

BUILDER READY
  Valid documents and named refusals pass; byte agreement tests pass; the five gates pass.

OWNER ACCEPTANCE
  At G04-1: every YAML site is witnessed.

COMMIT
  Proposed: test(registry): run YAML parsers on hostile input
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the YAML adapters, read by T14. Return dated witness paths and any import moved.
```

### T08 — Phase envelopes face the table

```
TASK 8 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 8.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One contract area (WD2): the 17 ENVELOPE_SCHEMAS members in core/src/contracts/registry.ts.
  RECORD_SCHEMAS belongs to T09.

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/src/contracts/registry.ts, parse-envelope.ts, typebox.ts, stored-envelope.ts
  existing minimal envelope builders in core/test/unit/

DO
  Add envelope fixtures keyed by EnvelopeSchemaId and their adapters under
    core/test/unit/hostile/
  Correct unprotected envelope seams a case shows wrong, in core/src/contracts/

DETAILS
  Key the fixture map by EnvelopeSchemaId so a missing member is a type error. Each member
  gets a minimal good envelope and the ten cases at the root and at meaningful nested
  fields. Legal free text with CRLF may pass; pin its value. Dispatch must reach the
  intended schema, not any schema. Switch on this shard's witness check.

DO NOT
  Change a schema version, merge the record and envelope tables, or roll out host records.

CHEAPEST CHECK
  Compiler for a missing member; unit test for runtime acceptance.

READS
  Budget H: 17 members today, one more fixture per new envelope. No provider output,
  journal or plan.

BUILDER READY
  Removing one key from the fixture map fails typecheck (shown, then restored); a
  wrong-schema dispatch fails a test; the five gates pass.

OWNER ACCEPTANCE
  At G04-1: positive and negative dispatch for every member.

COMMIT
  Proposed: test(contracts): run every phase envelope on hostile input
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the envelope builders, read by T13 to prove wire shapes unchanged. Return the dated
  key list.
```

### T09 — Host records face the table

```
TASK 9 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 9.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One contract area (WD2): the 16 RECORD_SCHEMAS members and the unregistered host schemas
  in core/src/contracts, including refinements that run after the schema check.

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/src/contracts/registry.ts and the host record files it imports
  core/src/contracts/command-ledger.ts, interrupted-turn.ts, visual-references.ts

DO
  Add host-record fixtures and adapters under core/test/unit/hostile/
  Correct unprotected host-record seams a case shows wrong, in core/src/contracts/

DETAILS
  Typed key coverage for registered records; explicit bindings for unregistered and
  generic host schemas, one per real instantiation. Each gets a good constructor, a
  changed field inside an otherwise valid wrapper, and the root cases. A validator must
  execute, not only emit schema JSON. Switch on this shard's witness check.

DO NOT
  Merge the record and envelope tables. Copy a real journal. Change protected state
  authority.

CHEAPEST CHECK
  Compiler for registered keys; unit test for acceptance.

READS
  Budget H: 16 members today, one more fixture per new record. No journal or plan.

BUILDER READY
  A missing registered or unregistered witness fails; the five gates pass.

OWNER ACCEPTANCE
  At G04-1: host-record coverage is complete.

COMMIT
  Proposed: test(contracts): run host record contracts on hostile input
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the host-record builders, read by T13 and T15. Return the dated binding map.
```

### T10 — Application contracts face the table, and coverage closes

```
TASK 10 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 10.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  One contract area (WD2): contract checks in core/src/planning/schema.ts, core/src/config
  (load, init-template), core/src/registry (catalog, contracts, placement, plan-admission,
  plan-agreement), core/src/workflow/shift/compile.ts, core/src/metrics/task-class.ts and
  the check sites in core/src/cli/commands. Then the global coverage assertion.

PREDECESSORS
  T02 to T09 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/unit/hostile/ - the inventory and every shard
  the source files named in SCOPE
  core/test/unit/meta/no-destructive-paths.test.ts - plan-admission's two allowed lines

DO
  Add the application shard adapters and the global coverage test under
    core/test/unit/hostile/
  Correct application validators a case shows wrong, in core/src/planning/
    core/src/config/ core/src/registry/ core/src/workflow/ core/src/metrics/ and
    core/src/cli/commands/

DETAILS
  Each distinct application contract or refinement runs on its valid wrapper and the ten
  cases. A wire call site may point to a T08 or T09 witness; a context-specific refinement
  needs its own. A site mapped to a test that never calls its production boundary is
  refused. Switch on the global assertion: zero unassigned and zero unwitnessed sites
  across all shards, except exact pending and internal entries. If you edit registry
  plan-admission, move its closure import and keep its two allowed delete lines
  byte-identical.

DO NOT
  Add another shard, drop a hard case, edit protected policy or read live configuration.

CHEAPEST CHECK
  Unit test for acceptance; T01's fence over source for coverage.

READS
  Budgets H and S. No live configuration, registered plan or journal, so cost grows only
  with shipped code.

BUILDER READY
  Removing one application witness and one earlier shard's witness each fail; the five
  gates pass.

OWNER ACCEPTANCE
  At G04-1: the global assertion is green on main.

COMMIT
  Proposed: test(core): close hostile-input coverage over every boundary
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the global coverage test, checked by the owner at G04-1. Return dated coverage
  counts by shard and the pending and internal entries.
```

### T11 — Five unsafe shapes get one helper and one fence each

```
TASK 11 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 11.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  LC4's five W04 shapes, as W04-Q10 was settled at G04-S (recommended: a text cut that can
  split a surrogate pair; a byte cut that can split a UTF-8 character; a plain object used
  as a map with untrusted keys; a pattern with two open repeats over the same text; text
  clipped before the credential scrub). C1's candidates at 44ff534: 43 cuts in 31 files,
  19 maps in 19 files (five null-prototype), three patterns. Not every candidate is a
  fault. Two defects sit in protected files and are prepared here for the owner (WD3): the
  Basic pattern (46, 174 and 697 ms at 16, 32 and 64 KiB near-misses, WD7) and the
  scrubber's own-key write.

PREDECESSORS
  T01 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  specs/awsf-v3-w04-session-record.html - W04-Q10 and its ruling
  dashboard/shared/credential-patterns.ts (protected, read only) - line 14
  core/src/policy/redaction.ts (protected, read only) - line 43
  specs/reviews/2026-11-29-w04-grounding-review.md - G9, WD7
  core/test/unit/meta/_fences.ts, _ratchet.ts, scope-registry.test.ts

DO
  Add one helper per shape in core/src/contracts/ and migrate unsafe unprotected callers in
    core/src/ and dashboard/src/
  Add the five fence files under core/test/unit/meta/ and register them in
    core/test/unit/meta/_fences.ts
  Add helper tests, the two replacement candidates and their oracle and cost tests under
    core/test/unit/hostile/

DETAILS
  Text cuts by Unicode scalar; byte cuts on a UTF-8 boundary; untrusted maps as Map or
  null-prototype objects with own-key reads; open-repeat scans bounded; redaction-sensitive
  text scrubbed whole before any cut. Binary slices stay. Classify each candidate; ratchet
  justified sites as exact exceptions. The two protected defects become exact pending
  entries. Replacement 1: a Basic pattern with no open repeat inside a lookahead, equal to
  today's on a generated oracle set of matches and near-misses. Replacement 2: a scrubber
  body that keeps an own __proto__ key as data and sets no prototype. Both live as test
  material; the owner copies them into the protected files at G04-1. If a caller cannot
  import from core/src/contracts/ without an upward import, report it instead of creating
  a new part.

DO NOT
  Edit a protected file, the linter configuration or driving files. Create a new top-level
  part under core/src. Copy the credential vocabulary into a helper. Commit a
  credential-shaped literal.

CHEAPEST CHECK
  Fence over source, one per shape, each with plants per claimed spelling and empty-root
  refusal; the open-repeat fence is what flags today's Basic pattern. Unit tests for
  helper behaviour, and a cost witness: the ratio of median times at 64 KiB to 16 KiB
  near-misses stays under 8 for the candidate (linear gives about 4, quadratic about 16).
  No fixed millisecond threshold.

READS
  Budget S for the fences, 446 files today, growing only with shipped code; inputs
  generated at run time, at most 64 KiB each. Time within budget T: today's pattern runs
  once at 64 KiB.

BUILDER READY
  Each fence refuses its plants; scope-registry passes; the candidate passes oracle and
  cost; today's pattern fails the cost witness when run against it in the test; the five
  gates pass.

OWNER ACCEPTANCE
  At G04-1: the owner commits both replacements and removes both pending entries.

COMMIT
  Proposed: fix(core): fence unsafe cuts, maps, patterns and pre-scrub clips
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: helpers, fences, pending entries and both replacements, read by the owner at G04-1
  and by T15 and T17. Return the dated diff the owner applies to each protected file.
```

### T12 — One durable replacement helper, with no new delete

```
TASK 12 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M1, task 12.
REPOSITORY: this checkout (AWSF). Managed: one build in the M1 shift.

SCOPE
  LC5 (C1): one helper for replacing a mutable file, and a fence on the raw spelling. C1
  at 44ff534: 13 exclusive creates in 10 files, 16 renames or links in 12 files, three
  private copies of a directory sync. WD1: W04's records append and never use this helper.
  WD7: core/src/cli/commands/durable-file.ts and its callers adopt, production-run and
  rework are pinned by B7-43.

PREDECESSORS
  None inside M1.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/src/persistence/status-store.ts, journal.ts, attempt-lock.ts
  core/src/cli/commands/durable-file.ts, preview.ts
  core/src/execution/operation-lease.ts, continuity-store.ts
  core/src/persistence/ticket-store.ts, core/src/registry/placement.ts
  core/test/unit/cli/production-run-b7-fixes.test.ts lines 487-500
  core/test/unit/meta/no-destructive-paths.test.ts lines 75-104

DO
  Add the replacement helper in core/src/persistence/ and use it at matching unprotected
    replacement sites in core/src/
  Add the raw-spelling fence under core/test/unit/meta/ and register it in
    core/test/unit/meta/_fences.ts
  Add failure tests under core/test/unit/

DETAILS
  Create a private temporary exclusively, write to completion, sync it, confirm it is
  still the file created (inode and size), rename it over the target, sync the directory.
  The helper never deletes: a failed replacement leaves its temporary and names it in the
  error. A caller that has an allowed cleanup line today keeps that exact line in its own
  file. Report a sync failure after the rename as uncertain, never as success. Lock-by-link,
  Git index locks, no-overwrite publication by link and append are distinct protocols and
  become exact classified exceptions.

DO NOT
  Add a delete or truncation, propose an invariant change, write a per-event file, touch
  durable-file.ts or its callers adopt, production-run and rework, or import from cli
  below cli.

CHEAPEST CHECK
  Fence over source on raw exclusive-create flags, rename and link calls and directory
  syncs, with plants per spelling and empty-root refusal. Unit tests: short write, zero
  write, collision (never owned), replaced inode, failed sync.

READS
  Budget S, 446 files today, growing only with shipped code. Test values at most 4 KiB;
  verification reads at most the value length plus one byte, in reads of at most 16 KiB.

BUILDER READY
  The fence refuses its plants; scope-registry passes; ALLOWED_DELETES is unchanged; B7-43
  passes; the five gates pass.

OWNER ACCEPTANCE
  At G04-1, the WD1 check: no new delete, and the record path stays append-only.

COMMIT
  Proposed: refactor(persistence): share one durable replacement helper
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M1 lands.

KEPT AND HANDOFF
  KEPT: the helper, its fence and failure tests, read by the owner at G04-1. Return the
  dated list of migrated and classified sites.
```

### T13 — Contracts stop importing what they describe

```
TASK 13 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M2, task 13.
REPOSITORY: this checkout (AWSF). Managed: one build in the M2 shift.

SCOPE
  The eight contract edges of C2: attribution-record and traps-readout to traps/catalogue;
  design-context, preview-record and project-register-output to registry/catalog-schema;
  design-output to registry/plan-spine; next-steps to state/task-machine; publish-output to
  publish/argv. Some may already be gone by the on-touch rule.

PREDECESSORS
  T08 and T09 landed in M1. G04-1 done.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  specs/brainstorms/2026-11-25-hardening.md - section 6
  core/src/state/task-machine.ts (protected, read only)
  .oxlintrc.json (protected, read only)
  the eight contract files and their targets

DO
  Move pure wire vocabulary below its users, or compose values at the higher caller, in
    core/src/contracts/ core/src/traps/ core/src/registry/ and core/src/publish/
  Add the zero-edge fence under core/test/unit/meta/ and register it in
    core/test/unit/meta/_fences.ts
  Add the equality tests under core/test/unit/

DETAILS
  For next-steps, the state machine stays the authority: the wire lists live in contracts
  and a test asserts they equal ACTORS, TASK_STATES and LEGAL_EDGES. Emitted schemas stay
  byte-identical, optional fields included. A new barrel must not hide an upward path. The
  publish argv lines pinned by the publish fence and by no-destructive-paths stay
  unchanged. Deliver the zero-edge fence even if every edge already moved.

DO NOT
  Edit state, policy, the linter configuration or any plan.

CHEAPEST CHECK
  Fence over source: the eight edges as an exact list that is now empty, with planted
  static, type, re-export and dynamic imports and empty-root refusal. A lint rule would be
  cheaper; the owner adds it at G04-2.

READS
  Budget S, growing only with shipped code; T08 and T09 controls of at most 16 KiB each.

BUILDER READY
  Zero edges; scope-registry passes; wire controls unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G04-2: the owner turns the zero into layer bans.

COMMIT
  Proposed: refactor(contracts): keep wire vocabulary below its implementations
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M2 lands.

KEPT AND HANDOFF
  KEPT: the moved modules, equality tests and the empty list, read by the owner at G04-2.
  Return the dated lint rule the owner should add.
```

### T14 — Storage, registry and Git stop reaching up

```
TASK 14 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M2, task 14.
REPOSITORY: this checkout (AWSF). Managed: one build in the M2 shift.

SCOPE
  The seven remaining C2 edges: persistence delegate-replays and task-delegate to delegate;
  persistence plan-tickets and ticket-store to registry; registry plan-admission to
  closure/tree; git closure to closure (delta, tree) and to registry/catalog. Type-only
  imports count.

PREDECESSORS
  T07 and T10 landed in M1. G04-1 done.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  the seven source files and their targets
  core/test/unit/meta/no-destructive-paths.test.ts - plan-admission's two allowed lines
  .oxlintrc.json (protected, read only)

DO
  Separate storage and Git plumbing from higher policy in core/src/persistence/
    core/src/registry/ core/src/git/ core/src/closure/ core/src/delegate/ and their callers
  Add the zero-edge fence under core/test/unit/meta/ and register it in
    core/test/unit/meta/_fences.ts
  Add behaviour tests under core/test/unit/

DETAILS
  Inject validation or classification from the higher caller, or move shared pure parsing
  below both users. Do not duplicate the Section B grammar. Keep plan-admission's two
  allowed delete lines byte-identical in that file. Prove admission, rollback and the
  closure delta unchanged.

DO NOT
  Edit protected configuration, move an allowed delete line, or take an edge assigned to
  another plan.

CHEAPEST CHECK
  Fence over source: the seven edges as an exact empty list, plants per spelling, empty-root
  refusal. The owner's lint rule follows at G04-2.

READS
  Budget S, growing only with shipped code; one synthetic tree of at most 32 KiB and one
  ticket of at most 4 KiB, never the registered plans.

BUILDER READY
  Zero edges; scope-registry passes; admission and closure controls pass; ALLOWED_DELETES
  unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G04-2: together with T13, zero W04 edges.

COMMIT
  Proposed: refactor(core): compose record and Git policy above storage
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M2 lands.

KEPT AND HANDOFF
  KEPT: the ports and the empty list, read by the owner at G04-2 and by T21. Return the
  dated callers changed.
```

### T15 — The record contract, version 1

```
TASK 15 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M2, task 15.
REPOSITORY: this checkout (AWSF). Managed: one build in the M2 shift.

SCOPE
  Define the session record v1 and its pure policy (Q4, AM1, AM2, WD4). No storage, no
  reader, no consumer: the owner checks the definition at G04-2 before anything uses it
  (WD3).

PREDECESSORS
  T09 and T11 landed in M1. G04-1 done: the shared scrubber has the owner's fixes.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  specs/awsf-v3-w04-session-record.html - Solution: The record, Privacy and use
  specs/awsf-v3-intent.md - AM1, AM2
  core/src/contracts/registry.ts, core/src/persistence/journal.ts
  core/src/planning/schema.ts - the planning store's revisions, for decision references

DO
  Create core/src/contracts/session-record.ts and register it in core/src/contracts/registry.ts
  Add conformance vectors under core/test/fixtures/session-record/v1/ and tests under
    core/test/unit/

DETAILS
  Schema id awsf.session-record/v1, in RECORD_SCHEMAS only. The record line is the journal
  shape: source_seq, recorded_at, event. Event kinds, closed: generation opened, sealed or
  invalidated; input; interpretation; tool (name and outcome); compaction; link; group
  reference (a run group, never a goal); correction; usage; decision reference; evidence
  reference; policy; gap; and in the project stream direct reason, cut, document admitted,
  observation window. A reference is project, session, generation, position, part; never a
  hash of wording, a provider-private identifier, a time or a row number. Specify field
  limits so an encoded row with newline fits 64 KiB, the expected-sequence and retry rules,
  and refusal of an unknown version. Wording states: original, scrubbed, partial,
  unavailable. An accepted decision is only a reference to the planning store's applied
  revision; execution evidence only a reference to a host journal entry and commit. A pure
  eligibility check per leaf reference and use (context, retrieval, export, dataset,
  evaluation, training) denies by default and on stale, missing, retired or wrong-project
  evidence. Capture coverage is captured over observed permitted asks inside a closed
  window, with misses, exclusions and unmeasured intervals apart; no window, no percentage.
  Runtime location, for the record: projects/PROJECT/driving/SESSION/journal.jsonl and
  projects/PROJECT/record/journal.jsonl under the state root.

DO NOT
  Implement storage, import, projection, migration, goal association, a hook or a UI.
  Register the record in ENVELOPE_SCHEMAS.

CHEAPEST CHECK
  Compiler: an exhaustive switch over event kinds, and a private input type that is not
  assignable to an admitted event. Then unit tests for encoded size, the eligibility truth
  table, and the hostile table on the new validator (it joins T09's shard).

READS
  Budget F, fixed: at most 128 events and 2 linked sessions in the vectors. No journal,
  saved session or plan.

BUILDER READY
  Every kind has a positive and a negative vector; the eligibility table is complete; the
  five gates pass.

OWNER ACCEPTANCE
  At G04-2: the definition and vectors, not a future importer.

COMMIT
  Proposed: feat(contracts): define the session record and its use eligibility
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M2 lands.

KEPT AND HANDOFF
  KEPT: the contract and vectors, read by the owner at G04-2, by T16 to T25 and by W08, W09
  and W10. Return the dated interface: kinds, reference, limits, eligibility.
```

### T16 — The projection blueprint, tested before the migration

```
TASK 16 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M2, task 16.
REPOSITORY: this checkout (AWSF). Managed: one build in the M2 shift.

SCOPE
  Give the owner an executable design for migration 0010 (WD3). Migrations end at
  0009-metrics-event-type-indexes.sql. Test-only SQL; production schema unchanged.

PREDECESSORS
  T15 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/src/contracts/session-record.ts and its vectors
  core/src/observability/sqlite.ts, projector.ts, queries.ts, rebuild.ts
  core/test/unit/meta/sqlite-write-fence.test.ts
  core/test/unit/observability/sqlite.test.ts, migration-0004.test.ts,
    queries-b4-13.test.ts, sqlite-b4-16.test.ts

DO
  Add the blueprint SQL, the query matrix and the pin list under
    core/test/unit/observability/session-record-blueprint/

DETAILS
  For each table: columns, types, nullability, keys, checks, indexes, its writer and the
  authoritative source it is rebuilt from. Cover stream checkpoints (sequence and byte
  offset), sources and parts, cycles, links, group references, corrections, current policy,
  usage, observation windows and coverage, document sections and postings, the Git census
  frontier and visited set, landing ranges, code-commit facts, direct reasons and finalized
  cut totals. No fact lives only in a staging row. The matrix runs every M3 and M4 read and
  write with expected rows and EXPLAIN QUERY PLAN showing index seeks; a LIMIT after a scan
  is not a bound. Check duplicates, wrong project, stale policy, incomplete generation,
  omitted landing and repeated reason. Pin list (WD7), recounted at your head:
  sqlite.test.ts 41, 90, 121, 156, 189, ALL_TABLES (19-29, compared at 45) and the title
  at 35; migration-0004.test.ts 126, 173; queries-b4-13.test.ts 31, 47;
  sqlite-b4-16.test.ts 147-156 (its contention fixture must move to 0011 at user version
  11).

DO NOT
  Add a migration, change a pinned test, a production query or the API.

CHEAPEST CHECK
  Unit test on in-memory SQLite.

READS
  Budget F, fixed; rows at most 64 KiB; pages within budget P.

BUILDER READY
  The matrix passes on the blueprint; a dropped index or constraint fails it; the five
  gates pass.

OWNER ACCEPTANCE
  At G04-2: the owner writes 0010 from this blueprint and moves the pins in the same commit.

COMMIT
  Proposed: test(observability): specify session record tables and read bounds
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M2 lands.

KEPT AND HANDOFF
  KEPT: the blueprint, matrix and pin list, read by the owner at G04-2 and by T20 to T22.
  Return the dated table list and pin list.
```

### T17 — Append records under a lock and import in bounded slices

```
TASK 17 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M3, task 17.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  The writer, the shared input framer and the owner command function, unwired (WD1, WD6).
  The owner wires the command at G04-3.

PREDECESSORS
  T02 and T11 landed in M1; T15 landed in M2. G04-2 done: migration 0010 and both WD5
  specimens are in the base.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/src/contracts/session-record.ts and its vectors
  core/src/persistence/journal.ts, attempt-lock.ts, project-closure-journal.ts,
    path-containment.ts
  core/src/policy/redaction.ts (protected, read only)
  core/test/unit/meta/no-destructive-paths.test.ts

DO
  Create core/src/persistence/session-record-journal.ts and add a bounded tail reader in
    core/src/persistence/journal.ts
  Create core/src/adapters/saved-session-framer.ts
  Create core/src/cli/commands/record.ts, unwired
  Add tests under core/test/unit/

DETAILS
  Writer: AttemptLock on the stream's lock file; under it read at most 192 KiB of tail in
  64 KiB reads, check the expected next sequence and the last acknowledged position and
  part, then one append and sync with the newline-first rule of journal.ts. A complete
  record that lost its newline is adopted; a torn or corrupt tail refuses and stays as
  found. A retry with the same reference and bytes is a no-op; different bytes refuse. New
  directories are private and synced. No link, rename, temporary file, truncation or
  delete; the lock's own lines are already allowed.
  Framer: one sealed generation; its device, inode, size and modification time rechecked
  on the open handle every slice; a change invalidates the generation. Lines over 64 KiB
  are drained without holding them, counted (newline excluded, CR included), and become one
  gap at their position; import continues. A crash mid-drain cannot produce two gaps.
  Allowed fields are scrubbed whole, then split into parts with T11's cut helpers.
  Command function: admit and seal a generation, import it, grant, revoke or restore a use,
  record a direct reason, admit a document revision, declare a cut. Each takes an injected
  owner terminal; add no case arm to main.ts, so no owner-terminal claim exists until G04-3.

DO NOT
  Add a hook, an API write route, a migration, a main.ts arm or a delete. Read a real
  transcript. Change the legacy journal readers' behaviour.

CHEAPEST CHECK
  Unit test at injected file-system and sink ports: two writers, a crash before and after
  acknowledgement, a torn tail, a retry, and a synthetic private sentinel that reaches no
  sink.

READS
  Budgets J and I, fixed however long streams and transcripts grow. A 6 MiB line generated
  in 16 KiB pieces, with peak live bytes measured. No whole journal.

BUILDER READY
  Concurrency, crash, retry, drain and refusal tests pass; ALLOWED_DELETES unchanged; the
  boundary-claims fence passes unchanged; the five gates pass.

OWNER ACCEPTANCE
  At G04-3: the writer imports both specimens; the owner wires the command.

COMMIT
  Proposed: feat(persistence): append session records with bounded recovery
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: writer, framer and command function, read by the owner at G04-3 and by T18 to
  T22. Runtime rows stay in the state root. Return the dated command signature for G04-3.
```

### T18 — Claude Code saved sessions

```
TASK 18 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M3, task 18.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  One saved-session structure, from the owner's synthetic specimen (WD5), not a stream
  adapter.

PREDECESSORS
  T04 landed in M1; T17 in this shift. G04-2 committed the Claude Code specimen.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/fixtures/session-record/saved/ - the Claude Code specimen and its provenance
  core/src/contracts/session-record.ts, core/src/adapters/saved-session-framer.ts
  core/src/adapters/claude-code-stream.ts - for the difference only

DO
  Create core/src/adapters/saved-session-claude-code.ts and connect it in
    core/src/cli/commands/record.ts
  Add mapping tests under core/test/unit/

DETAILS
  Read only through T17's framer. Map owner asks, assistant interpretations, tool calls by
  name only, genuine compaction boundaries and known usage. Never admit thinking text, tool
  bodies or provider-private locators; never take a grant from transcript text. An
  interpretation is never a decision. An unknown format version refuses the generation.
  Reimport resumes at the acknowledged position without double counting. Generate the
  overlong line in the test by inserting it into an in-memory copy of the specimen.

DO NOT
  Open or copy a real transcript, infer permission from a file's presence, borrow stream
  fixtures, edit the specimen, or ask for a specimen mid-shift.

CHEAPEST CHECK
  Unit test: dropping the compaction mapping turns the three-cycle test red; a generated
  6 MiB line yields one exact gap followed by a real compaction and ask.

READS
  Budget I on the specimen of at most 32 KiB. A real transcript of any length costs more
  slices, not more memory. No journal read to check output.

BUILDER READY
  Mapping, unknown-version, gap and retry tests pass; the five gates pass.

OWNER ACCEPTANCE
  At G04-3: references match the specimen's positions.

COMMIT
  Proposed: feat(adapters): import permitted Claude Code saved sessions
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the reader, its mapping version and expected references, read by T24 and T25.
  Return the dated supported and refused shapes.
```

### T19 — pi saved sessions

```
TASK 19 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M3, task 19.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  One saved-session structure, from the owner's synthetic pi specimen (WD5). The codex
  provider fixtures were recorded with --no-session and are not a saved session.

PREDECESSORS
  T04 landed in M1; T17 in this shift. G04-2 committed the pi specimen.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/test/fixtures/session-record/saved/ - the pi specimen and its provenance
  core/src/contracts/session-record.ts, core/src/adapters/saved-session-framer.ts
  core/src/adapters/pi-codex.ts, pi-codex-stream.ts - for the difference only

DO
  Create core/src/adapters/saved-session-pi.ts and connect it in
    core/src/cli/commands/record.ts
  Add lineage and cursor tests under core/test/unit/

DETAILS
  Map compaction entries and branch or parent lineage to stable positions. An ancestor's
  ask is counted once across branches; a branch switch never duplicates an ask or
  redefines a link. Provider identifiers are used only transiently, with at most 128 parent
  mappings cached; a parent not resolved within that bound stays unresolved, never invented
  from time. Same-session ancestry is not a cross-session link. Usage when known, else
  unknown.

DO NOT
  Implement stream capture, keep a provider identifier, add a hook, edit the specimen or
  wait for an owner fix inside M3.

CHEAPEST CHECK
  Unit test: a lost compaction or a double-counted ancestor turns it red; the generated
  overlong line case as in T18.

READS
  Budget I on the specimen of at most 32 KiB; lineage memory stays at 128 mappings however
  long a session grows.

BUILDER READY
  Lineage, gap and retry tests pass; the five gates pass.

OWNER ACCEPTANCE
  At G04-3: positions match the specimen.

COMMIT
  Proposed: feat(adapters): import permitted pi saved sessions
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the reader and its lineage fixtures, read by T24 and T25. Return the dated lineage
  limits.
```

### T20 — Projection and rebuild

```
TASK 20 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M3, task 20.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  Live projection and awsf db rebuild for session streams, on the owner's migration 0010.
  The legacy rebuild loads whole attempt journals through scanJournal; the W04 contributor
  does not.

PREDECESSORS
  T16 landed in M2; T17 in this shift. G04-2 committed migration 0010.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/src/observability/migrations/0010-session-record.sql (protected, read only)
  core/test/unit/observability/session-record-blueprint/
  core/src/observability/sqlite.ts, projector.ts, queries.ts, rebuild.ts
  core/test/unit/meta/sqlite-write-fence.test.ts

DO
  Add session projection in core/src/observability/projector.ts and
    core/src/observability/sqlite.ts, reads in core/src/observability/queries.ts and the
    rebuild contributor in core/src/observability/rebuild.ts
  Add tests under core/test/unit/observability/

DETAILS
  Each event and its stream checkpoint (sequence and byte offset) in one transaction. An
  exact repeat is a no-op; a conflict or skipped sequence refuses. Links resolve by
  reference, not arrival order; a forward reference stays unresolved until its target
  arrives. Keyset queries for session and cycle pages and per-leaf current-use lookups;
  freshness is checked against each contributing stream's size and generation, and a stale
  view never serves text. The rebuild contributor pages each stream (at most 128 rows or
  1 MiB) into the fresh candidate before its integrity check and swap, through the
  projector, listing directories at most 32 entries at a time, and refuses an incomplete
  generation. A failed rebuild leaves the live database untouched. Provide a seam for T21
  and T22 derived facts.

DO NOT
  Write SQL outside sqlite.ts and projector.ts, add a table, gather all streams in memory,
  or call scanJournal for session streams.

CHEAPEST CHECK
  Unit test against the real migrated SQLite: pages compared before and after a fresh
  rebuild; duplicates, conflicts, link order, stale denial and read counters.

READS
  Budgets J and P; fixtures F with no legacy attempt journal. More streams mean more pages
  with the same memory.

BUILDER READY
  Live and rebuilt pages equal; the old database survives a failed rebuild; the five gates
  pass.

OWNER ACCEPTANCE
  At G04-3: two rebuilds serve identical pages.

COMMIT
  Proposed: feat(observability): project and rebuild session records
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the projector, queries and rebuild contributor, read by T21 to T25. The database is
  never kept. Return the dated freshness rule.
```

### T21 — Direct-commit accounting

```
TASK 21 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M3, task 21.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  Q11 as decided: a direct session is a code commit on main that no factory landing
  produced; each needs a journaled reason, and one without is unexplained. The code rule is
  W04-Q4 as the owner settled it.

PREDECESSORS
  T14 and T16 landed in M2; T20 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  specs/awsf-v3-w04-session-record.html - W04-Q4 and its ruling
  core/src/git/changes.ts, core/src/git/closure.ts
  core/src/persistence/closure-tail.ts, project-closure-journal.ts, status-store.ts
  core/src/cli/commands/land.ts, adopt.ts, close.ts

DO
  Create core/src/metrics/direct-commits.ts, extend Git reads in core/src/git/, connect
    the cut and reason subcommands in core/src/cli/commands/record.ts, and write derived
    facts in core/src/observability/projector.ts
  Add tests under core/test/unit/

DETAILS
  For a pinned repository, base and tip: commits reachable from the tip and not the base,
  each tested by its first-parent diff against the code rule (root against the empty tree),
  merges once. A commit is factory-produced when it lies in a verified LANDED
  base-to-candidate range of this project and repository: shift intermediates and
  adoption targets count, a published landing is still landed, marker-only closures are not
  code. Landing evidence: the status file as locator, then a backward read to LANDED in
  64 KiB chunks, as closure-tail.ts reads, with a 2 MiB cap it lacks; a torn, stale or
  oversized tail makes that attempt unknown. A non-landed attempt counts as not landed
  only when its final transition proves it. Missing or ambiguous evidence keeps the cut
  incomplete; it never makes a commit direct. Reasons come from the project stream; a
  correction is a new reason that names the old one. Stage the frontier and visited set in
  SQLite and publish a cut only when complete.

DO NOT
  Use author identity, trailers, session flags, review results or closure as evidence. Add
  a migration or a W18 JSON field. Call a whole-journal reader.

CHEAPEST CHECK
  Unit test with injected Git ranges and landing evidence for the set arithmetic, then
  extraction through the broker.

READS
  Budget G: broker maxBuffer at most 256 KiB, 30 s timeout, at most 128 commits per slice,
  status at most 2 MiB and tail at most 2 MiB per attempt. Shift journals are 158-332 MB
  today and are never loaded; more attempts and commits cost more slices, not memory.
  Fixtures: at most 12 commits and 6 attempts, with virtual long prefixes.

BUILDER READY
  A dropped intermediate commit, a duplicate commit, a stale cut and a missing reason each
  fail a test; the five gates pass.

OWNER ACCEPTANCE
  At G04-3: a covered cut refreshed twice gives the same totals; an incomplete cut gives no
  share.

COMMIT
  Proposed: feat(metrics): reconcile main's code commits with factory landings
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the classifier and census code, read by T23; totals are reproducible from Git, the
  attempts' landing evidence and the project stream. Return the dated population rule and
  coverage limits.
```

### T22 — Word search by heading

```
TASK 22 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M3, task 22.
REPOSITORY: this checkout (AWSF). Managed: one build in the M3 shift.

SCOPE
  C3 and Q116: exact word search returns the section under a heading. No trained or
  semantic retriever. 356 of 495 tracked Markdown documents under specs and docs have three
  or more headings; none is reparsed at search time.

PREDECESSORS
  T16 landed in M2; T20 in this shift.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  specs/awsf-v3-w04-session-record.html - W04-Q6 and its ruling
  core/src/contracts/session-record.ts - document admission and eligibility
  core/test/unit/observability/session-record-blueprint/ - sections and postings
  core/src/persistence/path-containment.ts

DO
  Create core/src/observability/sections.ts, write postings in
    core/src/observability/projector.ts, connect document admission in
    core/src/cli/commands/record.ts
  Add tests under core/test/unit/

DETAILS
  Index only admitted Git revisions and eligible record text. A section runs from an ATX
  heading outside fenced code to the next, with a root section before the first heading;
  duplicate headings stay distinct by ordinal. Scrub the whole admitted text before
  tokenizing; if scrubbing changes length, keep the original heading ordinal. Case-folded
  exact words. Postings keyed by revision; a rebuild drops old revisions. Queries seek by
  project, word and section; eligibility of every leaf is checked before a title or text
  leaves; an all-denied page still returns a continuation. A long section is served in
  fragments or marked unavailable, never cut silently.

DO NOT
  Infer permission from a repository path, crawl specs, add a dependency or a table.

CHEAPEST CHECK
  Unit test: a hit under the second heading, duplicate headings, a pseudo-heading in a
  fence, a changed revision, a wrong project and a revoked grant.

READS
  Budgets D and P; at most 4 fixture documents; counted virtual postings show page cost
  stays flat as indexed documents grow.

BUILDER READY
  Wrong-section and stale-eligibility mutants fail; cold and incremental indexes agree; the
  five gates pass.

OWNER ACCEPTANCE
  At G04-3: a cited heading reads across pages.

COMMIT
  Proposed: feat(observability): return bounded sections under their headings
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M3 lands.

KEPT AND HANDOFF
  KEPT: the splitter and fixtures, read by T24 and by W09. The index itself is disposable.
  Return the dated scope.
```

### T23 — awsf metrics prints the direct share and capture coverage

```
TASK 23 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M4, task 23.
REPOSITORY: this checkout (AWSF). Managed: one build in the M4 shift.

SCOPE
  A section in the unfiltered text output of awsf metrics (W04-Q5). WD7: --json is the
  GET /api/v1/metrics body, pinned by metrics-parity.test.ts:166, and stays unchanged. WD4:
  real sessions show unknown coverage until W08.

PREDECESSORS
  T20 and T21 landed in M3. G04-3 done.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/src/cli/commands/metrics.ts, core/src/metrics/payload.ts
  core/test/unit/metrics-parity.test.ts, core/test/unit/cli/commands.test.ts
  specs/awsf-v3-w04-session-record.html - Purpose and its KPI table

DO
  Add the section to core/src/cli/commands/metrics.ts with its formatter in
    core/src/metrics/
  Add tests under core/test/unit/

DETAILS
  Print repository, cut and coverage; code commits, factory and direct shares, explained and
  unexplained counts, and up to 32 unexplained commits with their reason status. An
  incomplete cut, a zero denominator or a partial census prints no percentage. Capture
  coverage per observation window: captured over observed permitted asks, known misses,
  deliberate exclusions outside the denominator, unmeasured intervals; none observed is not
  applicable. Real sessions: unknown until W08. The historical 41% is labelled not
  comparable. Filtered and proving-ground output stay unchanged. The --json path branches
  before any W04 query. Existing text tests match lines, so keep their lines as they are.

DO NOT
  Add a JSON field, a hook, a migration or a writer. Count anything from private text.

CHEAPEST CHECK
  Unit test with the fixed example: 4 code commits, 2 factory, 1 explained and 1
  unexplained direct gives 50% direct; 3 observed permitted asks, 2 captured, 1 known miss,
  1 exclusion and 1 unmeasured interval.

READS
  One finalized cut summary and at most 32 detail rows (budget P). No Git, journal, plan or
  ticket read, so cost is flat as history grows.

BUILDER READY
  Known, unknown, empty and stale cases pass; the parity test passes unchanged; the five
  gates pass.

OWNER ACCEPTANCE
  At G04-E: a number on covered evidence and unknown for unmeasured sessions.

COMMIT
  Proposed: feat(cli): print direct code share and capture coverage
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M4 lands.

KEPT AND HANDOFF
  KEPT: the formatter, its fixtures and the unchanged parity test, read by T25. Return the
  dated metric definitions.
```

### T24 — The dashboard shows cycles and cited sections

```
TASK 24 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M4, task 24.
REPOSITORY: this checkout (AWSF). Managed: one build in the M4 shift.

SCOPE
  A14: read-only, project-scoped session pages. The owner's binding at M4's start selects
  the frames mp-s4-runs, mp-s9-session and mp-s45-journal for this build (t24-build) and
  for shift-review; the host delivers them. No design index changes.

PREDECESSORS
  T18, T19, T20 and T22 landed in M3. G04-3 done.

BASELINE
  Record the unit test count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  specs/design/awsf-v3-plan/frame-index.json and the three bound images
  core/src/contracts/visual-references.ts
  core/src/api/routes.ts, dashboard/src/components/SessionRoute.vue, SessionGroupRow.vue
  core/test/unit/meta/no-write-route.test.ts, no-land-route.test.ts

DO
  Add GET routes in core/src/api/, read models in dashboard/src/ and views in
    dashboard/src/components/
  Add route and render tests under core/test/unit/

DETAILS
  A session picker; three ordered cycles from two compactions; roles; original or scrubbed
  labels; correction links into the earlier cycle; gaps, unavailable and denied states; the
  explicit link to a run group, never a goal. A word hit opens its cited section, paged.
  Escaped text only; empty and unsupported states; an old request is cancelled and the view
  cleared on a project or policy change. Every page checks eligibility; no snippet for a
  denied reference. Update the exact route-table tests; keep the one legacy POST, add no
  write.

DO NOT
  Edit the design index, add an owner control or a write route, change the metrics JSON or
  invent a transcript.

CHEAPEST CHECK
  Unit test for the API, keyset paging and view model. The browser check is the shift's
  visual review against the three frames, only for layout and navigation, which a unit test
  cannot see.

READS
  Budget P; one current page and one pending request; fixtures F; images within
  VISUAL_REFERENCE_LIMITS. Page cost does not grow with sessions. No journal or corpus read.

BUILDER READY
  Route, paging and render tests pass; missing visual evidence is a refusal; the five gates
  pass.

OWNER ACCEPTANCE
  At G04-E: follow a correction into its earlier cycle and open a cited section.

COMMIT
  Proposed: feat(dashboard): show driving cycles and cited sections
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M4 lands.

KEPT AND HANDOFF
  KEPT: routes, views and render fixtures, read by T25 and the owner's M4 review. Return the
  dated routes and their limits.
```

### T25 — Linked sessions through writer, projection, rebuild and consumer

```
TASK 25 of 25. Plan: specs/awsf-v3-w04-session-record.html, milestone M4, task 25.
REPOSITORY: this checkout (AWSF). Managed: one build in the M4 shift.

SCOPE
  The conformance journey for the producer and consumer boundary, and the evidence for the
  handoff to W08, W09 and W10. Not their products.

PREDECESSORS
  T18, T19, T20 and T22 landed in M3; T23 in this shift. G04-3 done.

BASELINE
  Record the journey count at your base.

READ FIRST
  Section A of specs/awsf-v3-w04-session-record-build-prompts.md
  core/src/contracts/session-record.ts, core/test/fixtures/session-record/
  core/src/persistence/session-record-journal.ts, the two saved-session readers
  core/src/observability/queries.ts, sections.ts
  specs/awsf-v3-w04-session-record.html - Notes, the planned interface

DO
  Add the journey under core/test/journeys/ and reusable vectors under
    core/test/fixtures/session-record/

DETAILS
  On isolated synthetic state: both saved specimens and native v1 events through the
  writer, journal, projection and consumer reads, then a fresh rebuild. Two linked
  sessions, two compactions, three cycles; ordered cycles, references, roles, usage, prior
  and corrected wording, current policy, group, decision and evidence references compare
  equal before and after, as keyed tuples. A broken link or a removed policy join fails; an
  eligible source does appear. A synthetic private sentinel reaches no sink, checked at
  each sink's write. Retained-but-excluded material is denied for context, retrieval,
  export, dataset, evaluation and training until a named restore, then denied after
  retirement and for a wrong project. Known and unknown capture windows both show. State
  the limits: forgetting, provider copies, unresolved ancestry, oversized input, native
  observation.

DO NOT
  Implement goal threads, a conversation interface, training, a hook or a migration.
  Transfer or delete the old archive.

CHEAPEST CHECK
  Several parts running: only the whole path shows divergence between append, replay,
  policy and delivery.

READS
  Budgets F, I, J and P, fixed; at most 30 s (budget T). No live project, real plan or paid
  call.

BUILDER READY
  The journey passes; each negative control fails when planted; the five gates pass.

OWNER ACCEPTANCE
  At G04-E: three cycles, stable references, eligible output and honest readouts; then the
  owner appends the findings to W08, W09 and W10.

COMMIT
  Proposed: test(journeys): prove linked session records across rebuilds
  Never name an agent, model or tool in an identity, a message or a trailer.

MARKERS
  Owner-side by awsf close after M4 lands.

KEPT AND HANDOFF
  KEPT: the journey and vectors, read by the owner at G04-E and by W08, W09 and W10.
  Return dated findings naming the record's schema id, the two stream locations, the
  reference, the eligibility check, the fixture paths, verified versions and limits.
```
