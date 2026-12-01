# W04 plan review, landed candidate, 2026-12-01

**Status:** review record. Nothing in this file is a rule. It records the two reviews of W04's landed deep plan, `795df92`, the direct session's check of each finding against the code, and the owner's rulings. The fixes are applied in W04's G04-S amendment, in the same owner commit as this record.

**Written:** 2026-12-01, in a direct session with the owner. Built on: anthropic:claude-opus-5-5 (this record and the amendment).

**Ruled:** by the owner on 2026-12-01, recorded at revision 13 of group `w04-plan-author-drive-2` (input `ask-13`): land `795df92`, then fix every finding in one G04-S amendment before the M1 shift. After reading this record's draft, the owner also accepted FR-F2's consequence (section 6), took W04-Q1 to W04-Q10 as recommended, and took the recommended handling of the T24 overlap (section 7). Not reopened here: WD1 to WD7 and Q151 to Q154 of `specs/reviews/2026-11-29-w04-grounding-review.md`.

## 1. The candidate

| Item | Value |
| --- | --- |
| Attempt | `w04-session-record-4` attempt 2, plan-author, tier 2, 4 of 5 calls |
| Routes | author `claude/anthropic/claude-opus-5-5@high`, reviewer `codex/openai-codex/gpt-6.2-sol@high`, both chosen by the owner |
| Draft | authored from the unreviewed draft `d6df49a` of attempt 1, whose gates passed before its review was cut on Codex quota |
| Candidate | `795df9265dc58d4c9af94826a8d1ece5018bbcef` on `9fc8c28`, 28 new files and nothing else |
| Gates | all five passed: unit 363.6 s, typecheck 39.1 s, lint 1.0 s, journeys 883.2 s, traps 75.3 s |
| Shape | plan 130,499 bytes, build prompts 77,883 bytes, 25 tickets in four milestones of 12, 4, 6 and 3, ten questionables W04-Q1 to Q10, every marker idle |
| End | journey, land and close by the owner: LANDED as `795df92`, spine row W04 closed as `4e76574` |

A landed plan takes owner amendments. Factory admission is create-only (`core/src/registry/plan-admission.ts:357-361` refuses an existing ticket directory or target), and W03 took eight dated amendments after it landed, one of them moving T07 and T08 between milestones (`0b33c6e`). So the grounding reviewer's premise that changes need a replacement holds only before landing.

## 2. Measured cost of the four tasks

| Attempt | Author | Author tokens (cache-read / output) | Review |
| --- | --- | --- | --- |
| `w04-session-record` #1 | astra xhigh | 4,288,256 / 44,261, 1,081 s | Opus high, 276 s, declined |
| `-2` #1 | astra xhigh | 5,339,392 / 53,588, cut at about 21 min | none |
| `-3` #1 | astra xhigh | 5,009,408 / 51,685, cut at about 22 min | none |
| `-4` #1 | Opus high | 15,026,564 / 152,654, 25 min, gates passed | cut on Codex quota, 0 tokens |
| `-4` #2 | Opus high | 17,372,268 / 137,982, about 21 min | sol high: 8,079,360 / 18,187, 551 s, concern |

Source: the `usage` events of each attempt's journal, summed per phase. Opus reports one aggregated usage event per phase; the Codex routes report one per turn (35, 40, 34 and 35 events). `-2` #1, `-3` #1 and `-4` #1 ended BLOCKED with `quota-exhausted` from the Codex 5-hour window. The grounding reviewer ran outside the factory and reported no token count.

## 3. Findings

FR is the factory's reviewer, who returned a concern. G is the zero-context grounding review, run by hand in the candidate's worktree with the brief of section 7 of `specs/reviews/2026-11-27-plan-review-backtest.md`. The direct session checked every finding below against the code at `4e76574`, which holds the same `core/src` as `9fc8c28`. The last column says what it found.

### Factory review

| Code | Severity | Defect | Evidence | Re-check |
| --- | --- | --- | --- | --- |
| FR-F1 = G-F1 | high | M1's DO blocks fail the shift write-boundary check | T11 and T12 name a bare `core/src/` under DO | confirmed, see G-F1 |
| FR-F2 | high | The census takes the recorded build base as the start of what a landing introduced | `core/src/cli/commands/land.ts:222,320` pin the pre-landing base only for seeded or protected work; `core/src/git/land.ts` accepts any clean canonical HEAD that is an ancestor of the candidate | confirmed. The LANDED transition journals only `candidateSha`, the post-landing `headSha` and `checkoutClean` (`land.ts:137-151`); `795df92`'s own journal holds no pre-landing HEAD. Owner commits on `main` between build base and landing would be credited to the factory |
| FR-F3 | high | A crash leaves the record stream locked with no planned recovery | `AttemptLock.withLock` links a lock file and unlinks it only when the callback unwinds; reclaiming is the separate `reclaimLock` | confirmed. `reclaimLock` (`core/src/persistence/attempt-lock.ts:72-92`) exists and its lines are in `ALLOWED_DELETES`, but no command calls it; `doctor.ts:35-41` only reports a stale lock |
| FR-F4 = G-F10 | high | The session rebuild still depends on whole legacy journals | `rebuildCommand` passes every discovered attempt to `rebuildDatabase` | confirmed, see G-F10 |
| FR-F5 | medium | Adopted closure lacks the built ticket selection | `close.ts:157` falls back to every registered ticket when there is neither a sealed selection nor `--ticket`; commit mode skips `builtTickets` | confirmed |
| FR-F6 | medium | G04-3 leaves a known pin unchanged | `core/test/unit/meta/owner-act-list-b5-05.test.ts:42` asserts exactly 15 case-arm acts | confirmed; `record` makes it 16 |
| FR-F7 | medium | T12's helper checks less than the status writer it would replace | `tempMatches` in `core/src/persistence/status-store.ts:26-34` checks device, inode, mode, link count and the exact bytes; T12 asked for inode and size | confirmed |
| FR-F8 | medium | T02 applies writer-tail adoption to closure readers | `closure-tail.ts:44` refuses a chunk not ending in LF; `project-closure-journal.ts:52,72` refuse a torn tail | confirmed |
| FR-F9 | medium | The metrics readout has no project or cut selector | `core/src/cli/main.ts:642-651` passes only the database path, the clock and the legacy filters to `metricsCommand` | confirmed; overlaps G-F5's second half |
| FR-F10 | medium | The v1 handoff does not join observed asks to captured asks | `input` carried no submission key; `observation.window` lists submission identifiers | confirmed in the plan text (Solution, event kinds) |
| FR-F11 | medium | Start does not enforce the M4 visual binding | `core/src/cli/commands/start.ts:343` checks a binding only when `--visual-references` is given; the shift compiler carries no required-binding field | confirmed |

The factory reviewer read the two large files whole outside its inline diff, and used the host's gate results without rerunning them.

### Grounding review

| Code | Severity | Defect | Evidence | Re-check |
| --- | --- | --- | --- | --- |
| G-F1 | blocker | Every DO path is not builder-writable | `core/src/preflight/fields.ts:306-322` strips the slash and tests `core/src` against `core/src/**`, which needs a segment after `src` | confirmed by running the real `evaluateWriteBoundary` with the real config on all 25 DO blocks: T11 and T12 fail on `core/src/`, the other 23 pass |
| G-F2 | major | Coverage is closed in M1 and nothing after it keeps it closed | T10 switches the global assertion on; builds run in (milestone, id) order (`core/src/workflow/shift/select.ts:197-208`), so T11 and T12 already follow it; no later prompt carries the inventory | confirmed |
| G-F3 | major | Word search by ATX heading cannot open a plan's section | `awsf.project.yaml:24` declares `awsf-plan-html/v1`; 126 HTML files are tracked under `specs` and `docs` | confirmed |
| G-F4 | major | The layer bans cannot hold with no exception | `.oxlintrc.json` turns `no-restricted-imports` off for 22 files; `persistence/closure-tail.ts:4` and `persistence/closure-journal.ts:7` import `../cli/commands/attempt.ts` | confirmed; no other file in a banned layer is in that block. Light ticket T24 (the attempt record moves below cli, `todo`) also covers both lines |
| G-F5 | minor | Adding a text section is not free, and the project is undefined | `core/test/unit/metrics-parity.test.ts:223` pins the SHA-256 of the unfiltered `metricsReadout`; `main.ts:615-650` takes no project | confirmed |
| G-F6 | minor | One helper home cannot serve the dashboard | `dashboard/src/metrics-run.ts:247` says the dashboard cannot import core | confirmed; `dashboard/shared/` is importable from both (`core/src/api/routes.ts` imports it) |
| G-F7 | minor | Eight TypeBox checks fall in no shard's area | `run-report.ts:115-116`, `candidate-seed.ts:298`, `visual-references.ts:125,240,251,270`, `plan-author-input.ts:36` | confirmed, 8 sites in 4 files |
| G-F8 | minor | The fences table leaves out `t22-fences.test.ts:177-235` | its Git-start, `Date.now()` budget and raw `..` prefix rules | confirmed; `maxBuffer` is an allowed key of a Git start (line 84), so a 256 KiB runner passes when spelled with literal options |
| G-F9 | minor | The on-touch rule pulls refactors into M1 | `persistence/ticket-store.ts:6` imports registry, and T12 lists it as a candidate caller; T07 and T10 touch `plan-tickets`, `ticket-store` and `plan-admission` | confirmed |
| G-F10 | minor | The rebuild is not bounded on real state | `core/src/observability/rebuild.ts:464-480` reads every legacy journal whole before the candidate opens | confirmed |
| G-F11 | minor | Corpus counts are stale | Markdown 542 and 427 against the plan's 495 and 356; `JSON.parse` on 64 code lines against 63 | confirmed in part: 542 tracked Markdown files under `specs` and `docs`, 427 with three or more headings, the same with or without skipping fenced code. **Not reproduced:** `JSON.parse(` sits on 63 code lines in 44 files under `core/src` at `4e76574`, plus two lines in one patch file; the plan's 63 stands. Ten YAML calls in ten files and 65 TypeBox check lines in 38 files also hold |

The grounding reviewer also considered and dropped ten claims, with evidence: the shift and raise arithmetic, the eleven schema pins, `ALLOWED_DELETES`, rebuild discovery walking only `tasks/`, owner-terminal claims before G04-3, adopted closure by commit, the M4 visual binding's form, adding the record to `RECORD_SCHEMAS`, the junk-drawer fence and `.jsonl` fixtures, and the parity test's line (166 is its title; the assertion is at 170–173). The direct session did not re-check those one by one; the amendment cites the parity test as lines 166–173.

## 4. What the two reviews showed

Two findings were found by both: the K1 blocker (FR-F1 = G-F1) and the legacy rebuild (FR-F4 = G-F10). FR-F9 and G-F5 overlap on the missing project selector. The factory reviewer alone found the landing-base, lock-recovery, closure-selection, owner-act pin, temporary-check, closure-tail and coverage-join defects. The grounding review alone found the coverage duty, the HTML plans, the lint exception block, the fences, the unassigned sites and the stale counts. This time each review caught defects the other missed, and both caught the blocker. On W04's first candidate the factory reviewer found two items and the grounding review ten.

No finding was structural: milestone shape, gate placement and WD1 to WD7 hold, which is why the owner chose land and amend over authoring a fifth time.

## 5. Rulings, 2026-12-01, and how they were applied

| Item | Ruling | Applied in |
| --- | --- | --- |
| G-F1 = FR-F1 | T11 and T12 name exact directories, never bare `core/src/` or `dashboard/src/` | T11 and T12 DO blocks; plan task 11, K1 row. K1 passes on all 25 |
| G-F2 | Every prompt that adds or moves a parse or check site carries the inventory and witness duty, priced; saved-session readers get their own shard | Section A "Inventory duty"; T01, T11–T14, T17–T22, T24; plan tasks 1, 13, 14, 17–21, 24, budget H, Shift budget |
| G-F3 | W04-Q6 ties section search to PS4's Markdown plans; until then plan sections are unavailable; AC-6 must not pass on Markdown fixtures alone | W04-Q6, AC-6, T22, budget D, Notes (W09), out of scope |
| G-F4 | An M2 task moves the `cli` imports out of `closure-tail.ts:4` and `closure-journal.ts:7` before G04-2 | T14 (nine edges), G04-2 owner commit 5 takes both files out of the exception block |
| FR-F2 | The landing census reads the pinned pre-landing base, not the recorded build base | T21: every landing journals the HEAD its fast-forward moved from; an unpinned landing is unknown; Risks row |
| FR-F3 | T17 plans recovery of a dead holder's stream lock, with a crash test that meets a retained lock | T17: owner reclaim through the existing `reclaimLock`; Writing and recovery |
| FR-F4 = G-F10 | T20 and budget J state that rebuild still reads legacy journals whole; AC-4 is synthetic only; bounding is a follow-up | T20, budget J (plan and Section A), AC-4, out of scope |
| FR-F5 | as the finding says | Kept records (plan and Section A): close with `--ticket` naming the built tickets |
| FR-F6 | G04-3 updates the pin at `owner-act-list-b5-05.test.ts:42` | G04-3 owner commit 6 |
| FR-F7 | as the finding says | T12 and plan task 12: exact-byte check, same-inode same-size test |
| FR-F8 | as the finding says | T02 and plan task 2: closure readers keep refusing any unterminated tail |
| FR-F9 | as the finding says | T23: `main.ts` passes the config's project and repository; another project's cut is never shown |
| FR-F10 | as the finding says | event kinds and Coverage join, T15, Notes (W08) |
| FR-F11 | as the finding says | G04-3 binding paragraph, milestone table, T24: start does not require the binding; T24 stops and reports without frames |
| G-F5 | T23 keeps the hash pin at `metrics-parity.test.ts:223` in mind | T23: the section is appended after `metricsReadout` |
| G-F6 to G-F9 | as each finding says | T11 (`dashboard/shared/text-safety.ts`); T01 and T10 (eight sites to T10); Section A, fences table, T17, T20, T21, T24 (t22 rules); T12 and Shift budget (on-touch in M1) |
| G-F11 | refresh the counts at the amendment's base | budget D, T22 and T01 at `4e76574`; the 64 is not applied (section 6) |

## 6. Dropped or narrowed on re-check

- **G-F11, the `JSON.parse` count.** The code has 63 call lines in 44 files under `core/src` at `4e76574` (67 lines if four comments that mention `JSON.parse` are counted), plus two in the patch file `core/src/metrics/proving-ground/review-01.patch`, two in `dashboard/src` and none in `docs/driving`. The plan's 63 is right and was not changed.
- **FR-F2's scope.** Applying the ruling needed one addition the finding implied but did not name: an ordinary landing records no pre-landing HEAD today, so T21 adds that record to `land.ts`. Every landing before T21 stays unknown, and the first complete window starts after M3 has landed. The owner accepted this on 2026-12-01.

## 7. Follow-ups outside W04

- Bounding `awsf db rebuild`'s whole reads of legacy attempt journals (FR-F4, G-F10). Intake.
- Making `awsf start` require a visual binding for a selection that needs one (FR-F11). Intake.
- Light ticket T24 and W04's T14 both move `closure-tail.ts` and `closure-journal.ts` below `cli`. Whichever lands first does it; the other proves zero. Ruled so by the owner on 2026-12-01; T24's own text needs no change, since its outcome (no file outside `cli` imports `cli`) holds either way.
- W04-Q1 to W04-Q10: settled by the owner on 2026-12-01, all as recommended, in the G04-S amendment.

## 8. Checks run on the amended plan set

- `core/test/unit/meta/ticket-plan-sync.test.ts`: 17 of 17 pass.
- K1: `evaluateWriteBoundary` with the real `awsf.config.yaml` builder writes and protected paths on all 25 DO blocks, read through `ticketDoBlock` and `parsePlanTicketBody` as preflight reads them: 25 pass, 0 fail. Before the amendment, T11 and T12 failed.
- The full unit suite under `env -i HOME="$HOME" PATH="$PATH"` on `4e76574` plus the amendment: 4,846 of 4,847 pass in 1,727 s, against 364 s on the gate host. The one failure is `core/test/unit/closure/tree.test.ts:40`, whose child process hit its fixed 30 s `spawnSync` timeout (`ETIMEDOUT`) on the loaded machine. It builds its own synthetic tree and reads no file this amendment changes, and the file passes 7 of 7 when run alone.
