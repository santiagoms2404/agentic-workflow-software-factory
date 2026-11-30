# W04 plan review, first candidate, 2026-11-29

**Status:** review record. Nothing in this file is a rule. It applies Q146 and Q147 of `specs/reviews/2026-11-27-plan-review-backtest.md` to W04's first factory-authored plan, and records why that candidate was cancelled.

**Written:** 2026-11-30, in a direct session with the owner. Built on: anthropic:claude-opus-5-5 (this record and the grounding reviewer).

**Ruled:** Q154 and WD1 to WD7 as recommended, by the owner on 2026-11-30. W04 is authored again as a new task that continues `w04-session-record`, and its author reads this record first.

## 1. The candidate

| Item | Value |
| --- | --- |
| Attempt | `w04-session-record` attempt 1, plan-author, tier 2, 2 of 5 calls |
| Routes | author `codex/openai-codex/gpt-6.2-astra@xhigh`, reviewer `claude/anthropic/claude-opus-5-5@high`, both chosen by the owner |
| Candidate | `da2a6c61d451b8976697d85154f7f597fae99253` on `453d43f`, 16 new files and nothing else |
| Gates | all five passed: unit 319.7 s, typecheck 35.7 s, lint 0.5 s, journeys 829.6 s, traps 64.8 s |
| Shape | plan 69,774 bytes, build prompts 48,337 bytes, 13 tickets, six milestones of 3, 2, 3, 3, 1 and 1 tickets, seven questionables W04-Q1 to Q7, every marker idle |
| End | cancelled by the owner, cause `model`, no trap: it reached AWAITING_OWNER and was declined at review |

## 2. The first live plan-author run

No attempt had run the plan-author workflow before, so this is the first measure of what W03-Q8 left open.

| Phase | Usage events | Input tokens | Cached tokens | Output tokens | Wall time |
| --- | --- | --- | --- | --- | --- |
| plan-author | 35 | 231,238 | 4,288,256 | 44,261 | 1,081 s |
| reviewer | 1 | 50 | 2,882,066 read, 140,645 written | 23,325 | 276 s |

The run report's partial cost is $5.34, because the author's route reports no money figure. The grounding reviewer ran outside the factory and reported no token count.

## 3. Findings

FR is the factory's reviewer, which returned a concern. G is the grounding review, run by hand from the candidate's worktree with the brief of section 7 of the backtest, in a fresh session that had no memory index. It found no blocker.

| Code | Severity | Defect | Evidence | Consequence |
| --- | --- | --- | --- | --- |
| G1 | major | Immutable per-event files published by link, with no new cleanup site (T03, W04-Q2, AC-1, T07, T10) | `core/test/unit/meta/no-destructive-paths.test.ts:75-103` pins every delete in core/src to its file and line. Link publication unlinks its temporary. | Each writer needs an invariant 8 amendment no gate schedules, or leaves a temporary per event. Creating the final file exclusively instead leaves a torn file that T07's rule then refuses forever. T03 and T07 stop mid-shift. |
| G2 | major | One build, T01, runs every parser and contract against the hostile table | 65 `JSON.parse` lines in 45 files at `453d43f`, eight YAML parse calls, 65 TypeBox check sites in 38 files | About 140 adapters in one call with one correction for the shift. M1 is likely to block. |
| G3 = FR1 | major | The owner's migrations at M3 → M4 hold tables and indexes that M4's tasks first define (T10's scratch rows and cached facts, T11's postings) | `core/test/unit/meta/sqlite-write-fence.test.ts:7-15`, migrations are protected, T10 forbids a migration | The owner designs storage with no task output to go on, and the first mismatch stops M4. |
| G4 | major | W04 delivers the permitted-asks-captured measure | `docs/driving/marimba/settings.example.json` has only the PreToolUse guard and the SessionStart banner. Nothing observes a submitted prompt, and `docs/driving/**` is protected. | Real sessions show unknown coverage until W08's native capture, and the plan does not say so. |
| G5 | major | Both harness transcript readers can be built from tracked material | The provider fixtures are stream captures: `core/test/fixtures/providers/codex/PROVENANCE.md:25` runs with `--no-session`. No tracked file holds a saved session or a compaction marker. | T07's allowed fallback, refusal, is the likely outcome, and M3's acceptance cannot be met. |
| G6 | major | Stop on any event over 64 KiB (budget I) | A Claude transcript holds a whole tool result in one line. This session's own transcript has 275 of 13,134 lines over 64 KiB, the longest 5.2 MB (lengths measured, no content read). | Import halts at the first large tool result, before the first compaction, so AC-6's three cycles never appear on a real session. |
| FR2 | low | The M2 → M3 gate confirms v1 compatibility before any ingest | v1 is defined by T06, and the ingest is T07, both inside M3 | The check confirms nothing, or pauses M3 mid-shift. |
| G7 | minor | Eight schema-version pins in three files | also `queries-b4-13.test.ts:31,47`, the table list in `sqlite.test.ts:19-29,45`, and `sqlite-b4-16.test.ts`, which opens the real migrations | At least 11 pins in four files. The owner's migration goes red on its first try. |
| G8 | minor | Shares are added to `awsf metrics` text and JSON | `--json` is the `GET /api/v1/metrics` body, pinned at `metrics-parity.test.ts:166`, with a closed schema and a literal `awsf.route-metrics/v1` | T10 changes W18's public API with no versioning decision. |
| G9 | minor | Scrubbing hostile text is linear | the Basic pattern's lookahead (`dashboard/shared/credential-patterns.ts:14`): 46, 174 and 697 ms at 16, 32 and 64 KiB | About 0.7 s per 64 KiB field, which byte-counting tests cannot see. |
| G10 | minor | Callers migrate freely to the new durable writer (T03) | `core/src/cli/commands/durable-file.ts` serves adopt, production-run and rework, cannot be imported below cli, and is pinned by `production-run-b7-fixes.test.ts:487-500` | Migrating its callers turns B7-43 red. |

The direct session checked G1, G3, G4, G5 and G6 at the cited lines, measured G2's count again, and did not check G7 to G10 one by one.

The grounding review also considered and dropped ten claims, with evidence: shift budgets fit, adoption and closure claims hold, the closing rows fit after LANDED, design binding and image limits match, the owner-act count is right, the state layout collides with nothing, the oxlint limits are an ordinary constraint, fences cannot share results across files, the 15 upward imports are all present, and four other stated facts are correct.

## 4. What the two reviews showed

The factory's reviewer found FR1 and FR2. The grounding review found FR1 again as G3, and nine defects the factory's reviewer did not, five of them major. This is the first measure for Q147: on W04, the grounding review by hand paid.

## 5. Rulings, 2026-11-30

**Q154: Cancel and author again, or land and amend?** Cancel attempt 1 and author again as a new task with `--continues w04-session-record`, after this record is committed. Amending after landing would rewrite about half of the plan and its 13 prompts by hand.

The new author applies these as decided:

| Code | Ruling | From |
| --- | --- | --- |
| WD1 | Events append to a JSONL journal in the manner of `core/src/persistence/journal.ts`, with no new delete site. Per-event files only with an invariant 8 amendment at an owner gate on a milestone boundary. | G1 |
| WD2 | T01 is split so that no build covers more than one area of parsers or contracts. | G2 |
| WD3 | A task defines each table or format in milestone k, the owner's migration or check follows at the boundary after it, and the code that uses it comes in k+1. No gate depends on a later milestone's definition. | G3, FR1, FR2 |
| WD4 | W04 counts permitted asks only where capture is known. Real sessions show unknown coverage until W08, and the Purpose and the KPI say so. No new hook. | G4 |
| WD5 | Before the reader's milestone, an owner step commits one synthetic saved-session specimen per harness, with the real structure and every text value replaced. A direct session prepares them. | G5 |
| WD6 | An overlong line is skipped in bounded memory and recorded as a gap with its byte count, and import continues. | G6 |
| WD7 | G7 to G10 are known facts: 11 schema pins in four files, the metrics JSON as W18's public API, the quadratic Basic pattern, and `durable-file.ts` with its B7-43 pin. | G7 to G10 |
