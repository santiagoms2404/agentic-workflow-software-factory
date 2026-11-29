# Plan review backtest on W03 (A12), 2026-11-27

**Status:** review record. Nothing in this file is a rule. It answers D35 of `specs/brainstorms/2026-11-09-liquid-software.md`: a zero-context review of plans is backtested first, on W03, and where the review then lives is decided after.

**Written:** 2026-11-27, in a direct session with the owner, who asked for A12 after T31 closed. Built on: anthropic:claude-opus-5-5 (this record and both reviewers).

**Ruled:** Q146 and Q147 as recommended, by the owner on 2026-11-28. Section 7 holds the brief W04's review uses.

## 1. Method

| Step | What was done |
| --- | --- |
| Material | The repository exported at `3f7b551`, the commit that first committed W03's plan, build prompts and 15 tickets, with no Git history. |
| Answer key | Written before either review ran, from W03's Amendments at `fb1408d`: 12 places where the plan as first committed turned out wrong, incomplete or underpriced (K1 to K12), and 5 events no plan review could see (X1 to X5). |
| Reviewers | Two fresh agents, Opus 5.5, each told to read only the export and to report any outside knowledge. Grounding: the plan's claims against the code. Readiness: whether a builder holding only one ticket could do the work, with the trap catalogue as checklist. |
| Scoring | A hit names the same defect at the same place, or the same consequence. A partial names the place or mechanism but not the consequence. Recall counts a partial as half. Each finding outside the key was checked against the code, at `3f7b551` and as built. |

**Limit.** Both reviewers declared outside knowledge: the memory index given to every session mentions later W03 events. Both said they did not use it. Grounding said its G5 and G8 touch ground those notes cover, and readiness set one finding aside. Without G8, grounding's recall falls by one key.

## 2. Recall against the key

| Key | What the plan got wrong | Grounding | Readiness |
| --- | --- | --- | --- |
| K1 | T01 priced the plan-file protection at two red tests, and four went red. | hit (G3) | |
| K2 | W03-Q9 could not stand: taking design-to-plan out of the enabled list turned 9 more tests red. | hit (G3, "at least 9") | hit (R3) |
| K3 | Gate G03-C sat inside M4, and a shift cannot pause inside a milestone. | | |
| K4 | The closure vocabulary rule read every value of a changed file, so an unrelated `[f]` refused every closure. | hit (G13, 11 `[f]` in 5 plans) | |
| K5 | K1's closure cut was undefined: a ticket cannot know its own landing time. | hit (G7) | hit (R4) |
| K6 | An adopted landing carries no ticket selection, so close refuses it. | | |
| K7 | T11 made intake a five-step DRAFT that no prompt asked for. | | |
| K8 | Closure readouts parsed whole journals: one K1 scan took 240 s and 2.2 GB. | | |
| K9 | G03-W was priced as one role, and turned 11 unit tests and 5 journeys red. | hit (G8) | partial (R3's fix names the cheatsheet entry) |
| K10 | Nothing compares a ticket selection's digest after `awsf new` (later T20). | | |
| K11 | The corpus tests grow with every plan (later T21). | considered and dropped | |
| K12 | Publish refuses after close (later T30). | partial (G12, the reverse order) | |
| **Recall** | | **5.5 of 12, 46%** | **2.5 of 12, 21%** |

Together the two lenses reach 5.5 of 12, the same as grounding alone. Readiness found no key that grounding missed.

## 3. Findings outside the key

| Finding | Verdict | Evidence |
| --- | --- | --- |
| G1: the closure record cannot go in a LANDED attempt's journal, which `persistAttempt` seals | true, met in the build | the builder added `core/src/persistence/closure-journal.ts`, beside `persistAttempt` |
| G4 and R1: K1's duplicate check sees only shift selections, so a second `--plan --ticket` start would be refused | true, met in the build | `preflight.ts:216-217` at `3f7b551`. Today `preflight.ts:221-223` also reads `ticketSelection` |
| G5 and R2: T15's deliverable invites a candidate with no diff, which fails `head_advanced` after spend | true, avoided by the driver | seed S38. T15's request asked for one test |
| G10: light tickets are invisible to `ticket list`, `show` and `backlog` | true, found again 7 weeks later | NF36 of the hardening record, fixed by T31 on 2026-11-27 |
| G11 and R11: no project-level journal exists for `close --commit` | true, met in the build | the builder added `core/src/persistence/project-closure-journal.ts` |
| G6 and R6: an owner correction between base and closure makes a landing unclosable, and K1 then blocks every start | plausible, not met | no such correction happened in W03 |
| G9 and R9: "M2 and M3 may run in parallel" cannot hold, because landing is fast-forward only | true by the code | W03 ran serially, so it cost nothing |
| G2, G12, R5, R7, R8, R10, R13 to R15 | plausible, not verified | each names a real code site at `3f7b551`. None appears in the Amendments |
| R12: no permission profile fits the plan-author role | false | the role landed with an existing profile and `writes: []`. Grounding dropped the same claim for that reason |

Five findings outside the key were true. Three of them were met by the builder with no Amendment: G1, G4 and G11. Those are decisions the plan left open and the builder made alone, which is what readiness reviews exist to catch. One, G10, cost a separate ticket 7 weeks later.

Seven of readiness's 15 findings repeat a grounding finding.

## 4. What both lenses missed

| Key | Kind |
| --- | --- |
| K3, K6 | How shifts and adoption behave at run time: a shift's sealed milestones, and what adoption keeps. |
| K8, K11 | Scale: how large a journal grows, and how a test over every plan grows. Grounding saw K11 and judged the plan's sampling enough. |
| K7 | A build that does more than its ticket asks. A plan review cannot see it. Only a candidate's review can. |
| K10 | A check that should run after `awsf new` and never does. |

The first two kinds are checkable before a build, and a checklist line each would point a reviewer at them.

## 5. Cost

| Lens | Tokens | Tool calls | Time |
| --- | --- | --- | --- |
| Grounding | 323,169 | 129 | 1,252 s |
| Readiness | 264,691 | 79 | 925 s |

They ran in parallel, about 21 minutes in all. For comparison, W03's own corrections took one test-only follow-up task (`486d190`), one closure-read fix (`4c75b5c`), a re-scope of T01, T02 and T12, and three later light tickets (T20, T21, T30).

## 6. Questions

**Q146: Does a zero-context review join plan authoring, and with which lens?**

- **Recommendation:** the grounding lens only, before the owner approves each deep plan, starting with W04. Its brief gains three checklist lines from section 4: milestone boundaries against shift sealing and owner gates, what adoption and closure keep, and the size of every input a new readout or test reads. Readiness added no key here, and seven of its findings repeated grounding's.
- **Alternative:** both lenses, about 590,000 tokens per plan. Readiness's distinct findings are plausible but none was verified here.
- **ELI:** one careful reader who checks the plan against the code caught almost half of what went wrong later. A second reader caught nothing extra.

**Q147: Where does it run?**

- **Recommendation:** by hand for W04. A fresh session reviews plan-author's candidate with the grounding brief, the findings go into the plan's review record, and the owner decides before landing. It moves into the factory, as Orquesta's grounding reviewer (P4 of `specs/brainstorms/2026-11-18-small-agent-teams.md`), only after W04 shows it pays.
- **Alternative:** build it into the plan-author workflow now, as a review phase. That is a factory change, a ticket of its own, before W04's plan can be authored.
- **ELI:** try it by hand on the next plan, then build it in if it keeps paying.

**Ruling, 2026-11-28:** both as recommended. W04's deep plan gets the grounding review of section 7, by hand, before the owner lands plan-author's candidate. Readiness is not run.

## 7. The grounding brief

A fresh session, with no part in authoring the plan, gets this brief with the candidate's paths filled in. Its report goes into a review record beside this one, and the owner rules on each blocker and major before landing.

> You are a zero-context reviewer of one implementation plan. Your lens is grounding: check the plan's claims against the code they rely on, and find where the plan is wrong, incomplete or underpriced before anyone builds it. Read the deep plan, its build prompts and its tickets in the candidate's worktree, and the code they name or rely on. Do not modify any file.
>
> Look for, with evidence from the code (file and line):
> 1. Claims about the code that are false: a file, function, behaviour or flag that does not exist or works differently.
> 2. Costs the plan underprices: a change it says turns N tests red or takes one step, where the code shows more. Count the tests that pin any list or value the plan changes.
> 3. Mechanics the plan assumes and the factory does not provide or forbids: attempts, shifts, milestones, gates, landing, adoption, closure, publication, preflight, journals.
> 4. Decisions whose recommended option the code would not let stand.
> 5. Interactions with existing tests, fences, traps or configuration the plan does not mention.
>
> Check these three every time:
> 6. Every milestone boundary against shift sealing and owner gates: a shift seals whole milestones and cannot pause inside one for an owner commit.
> 7. What each landing, adoption and closure keeps: which records a later step reads, and whether an adopted or published attempt still has them.
> 8. The size of every input a new readout, check or test reads, today and as the corpus grows: journals, plans, tickets, attempts.
>
> Report style is not a finding. Each finding is a defect a builder or the owner would hit. Report a table, most severe first: id, severity (blocker, major, minor), where in the plan, the claim, what the code shows, and the consequence. Then at most ten findings considered and dropped, with the reason.
