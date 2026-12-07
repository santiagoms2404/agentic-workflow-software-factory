# W16 plan review, before the first commit, 2026-12-07

**Status:** review record. Nothing in this file is a rule. It records the grounding review of the v3 W16 deep plan set, `specs/awsf-v3-w16-shift-checkpoints.html` with its build prompts and tickets, the driving session's check of each finding against the code, and the owner's rulings. The fixes are applied in W16's 2026-12-07 Amendment, in the same commit as this record.

**Written:** 2026-12-07, in a marimba driving session with the owner. Built on: anthropic:claude-opus-5-5 (this record and the amendment).

**Ruled:** by the owner on 2026-12-07, recorded at revision 5 of group `shift-checkpoints-plan` (input `ask-5`): W16-Q2 takes the L16 option; light T28 stays open; no second review pass; every other finding is fixed as the driving session proposed. W16-Q1 is not ruled here and stays open until gate G16-1. Not reopened: the thirteen rulings of 2026-12-06 in the plan's Decisions already taken.

## 1. The review

| Item | Value |
| --- | --- |
| Reviewed | the plan set uncommitted on `600a6da`: deep plan, build prompts, T01–T17, the spine amendment, the v2 W17 and W18 Amendments and the T28 note |
| Reviewer | a Codex session with no part in authoring, launched by the owner, read-only, with the brief the driving session prepared (ruling 13) |
| Lens | grounding: the plan's claims against the code, with checks on milestone sealing, kept records, input sizes, legacy byte identity, W16-Q1 and W16-Q2, the repairer's config pins and T08's start refusal |
| Result | five blockers, eleven majors, one minor; seven candidates considered and dropped |
| Authored | in the driving session, not through the factory's plan-author workflow |

## 2. Findings

The driving session checked fifteen of the seventeen against the code at `600a6da`. F10 and F16 are gaps in the plan's specification and were fixed without a separate check.

| Code | Severity | Defect | Evidence | Re-check and disposition |
| --- | --- | --- | --- | --- |
| G16-F1 | blocker | T05's fence cannot start green | 10 of 13 dashboard-writing plan tickets lack DESIGN INPUTS (`awsf-v3-w04-session-record` T05, T24); `specs/design/awsf-v2-w18-route-metrics/` has no facts file | confirmed. T05 ratchets every existing violation with file, rule and reason, and keeps its unclaimed-board list beside the fence |
| G16-F2 | blocker | An L28 on REVIEWING to RUNNING cannot coexist with L16 | `EDGE_BY_PAIR` keys edges by ordered pair (`core/src/state/task-machine.ts:132`); the broker selects by pair (`core/src/execution/transport-broker.ts:160`) | confirmed. Owner ruled W16-Q2 to the L16 option: L16 admits the host under a sealed-round guard, uncharged to the correction allowance; edge count stays 27 |
| G16-F3 | blocker | New L8 codes without coverage rows fail the trap catalogue test | `core/test/unit/meta/trap-catalogue.test.ts:15-19`, `core/test/fixtures/trap-fence.ts:96-109` | confirmed. Owner commit 2 at G16-1 lands each code with its no-trap row; T10 refines the evidence |
| G16-F4 | blocker | A shift cap of 64 funds nothing | `assertCeiling` refuses above `MAX_CALL_CEILING` for every ledger (`core/src/state/tiers.ts:80`, `core/src/execution/call-budget.ts:269-278`) | confirmed. Owner commit 3 gives `assertCeiling` a bound; T08 (confirm, start, status, raise, CallBudget) and T10 (run, resume) pass the shift cap only for a confirmed shape |
| G16-F5 | blocker | T09's journey asks for a start that T08 refuses on M2's base | `core/src/cli/commands/start.ts:253-314`; run needs PREPARED, resume an active attempt | confirmed. T09 proves the grant clears the independence refusal; a successful start is M3's |
| G16-F6 | major | Prompt composition rejects an unknown role | `ROLE_POLICIES` (`core/src/workflow/prompt-composition.ts:37-52,94-95`); fixture list at `core/test/unit/workflow/prompt-composition.test.ts:103-120` | confirmed. T04 adds the repairer policy and an optional repairer in the test fixture |
| G16-F7 | major | Admission counts conditional phases and resume counts every remaining one | `start.ts:301-314`; `production-run.ts:4567-4589` | confirmed. One rule: unconditional calls plus cold headroom; a round funded when it starts; T06 makes `minimumCallsFor` skip conditional phases |
| G16-F8 | major | Legacy detection and legacy surfaces are incomplete | T01's predicate ignored `checkpointAfter`; `core/src/cli/commands/shift.ts:104-120` prints N + 1; `shift-milestone.test.ts:257` creates a shift without flags | confirmed. Legacy requires no shaping option; the readout and catalog owners learn shapes; T17 pins legacy flags in legacy-intent journeys |
| G16-F9 | major | K1's field list is closed and outside T08's DO | `core/src/contracts/driver-preflight.ts:42-57` | confirmed. T08 adds the field, required only for a shaped attempt |
| G16-F10 | major | Independence could count a review that runs before the repair it certifies | T08's rule; `awsf.config.yaml:27-31` route without a provider | fixed: coverage read in run order; the resolved adapter provider is recorded and checked at launch |
| G16-F11 | major | The runner reloads role prompts over compiled ones; review recording knows only v1 | `production-run.ts:1699-1709,376-379`; `core/src/workflow/output-ownership.ts:13-40`; `review-record.ts:204-224` | confirmed. T10 keeps compiled prompts and adds ownership rows; T04 adds `reviewedSha`; T12 records the shaped review for L15 and land |
| G16-F12 | major | Final-review stops had no legal edge | L8 leaves only RUNNING; L17's codes are review faults (`core/src/state/errors.ts:77-90`) | confirmed. Every final outcome reaches AWAITING_OWNER through L15 with its findings; zero rounds and spent rounds are told apart |
| G16-F13 | major | Adoption and closure of a shaped prefix were undefined | `core/src/workflow/candidate-seed.ts:145-227` rebuilds the legacy recipe and requires SUCCEEDED | confirmed. T13 defines the prefix: build, tests and every covering checkpoint accepted; SKIPPED settles; close reads the same |
| G16-F14 | major | No review opened the last ticket's frames by default | no checkpoint after the last ticket; shift review got only named frames | confirmed. The shift review defaults to the uncovered tickets' frames; above 48 the owner names them |
| G16-F15 | major | Splitting role rows changes the metrics JSON | `buildRoleRows` feeds the payload (`core/src/metrics/payload.ts:126-139`) | confirmed. The phase-kind split is a separate view |
| G16-F16 | major | Reads were bounded in output, not input | `role-rows.ts:520-548`; image loading of the bound set | fixed: window-only reads, a 64-attempt cap with excess reported, per-instance image bytes recorded and loaded once |
| G16-F17 | minor | No closure marks a folded light ticket superseded | `core/src/cli/commands/close.ts:166-191` offers `done` or `wip` | confirmed. Owner ruled: T28 stays open with its fold note |

## 3. Considered and dropped by the reviewer

G16-D1: M2–M4 do seal as legacy shifts (selected T06–T09, T10–T13, T14–T17; 5 calls each). G16-D2: K1's write boundary passes on every DO block. G16-D3: no path runs a sealed shaped attempt past T08's refusal. G16-D4: no migration names edge ids. G16-D5: the doctor test's "27 legal edges" is synthetic text. G16-D6: legacy serialization can stay byte-identical. G16-D7: the `every` preset over 64 is refused by design.

## 4. After the fixes

The driving session re-ran on a scratch checkout of `600a6da` with the revised plan set applied, in a clean environment:

| Check | Result |
| --- | --- |
| Ticket/plan sync fence | 17 tickets pass, 0 fail |
| K1 write boundary, all 17 DO blocks | 0 paths outside the boundary |
| `npm test` | unit 4971, contract 154, simulation 102, journeys 423, traps 84; 0 failures |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0; 2 warnings, 0 errors |

The only change after that run is this section's text.
