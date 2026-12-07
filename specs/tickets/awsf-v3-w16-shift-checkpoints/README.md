# Tickets — awsf-v3-w16-shift-checkpoints

Plan: [`../../awsf-v3-w16-shift-checkpoints.html`](../../awsf-v3-w16-shift-checkpoints.html). Build prompts: [`../../awsf-v3-w16-shift-checkpoints-build-prompts.md`](../../awsf-v3-w16-shift-checkpoints-build-prompts.md).

Frontmatter is derived from the plan's milestones and identifier spine; every state starts todo.
Build prompts are copied byte-for-byte from Section B, never authored separately. A Handoff, when the owner adds one, sits above `## Build prompt`.

Each milestone runs as one managed shift: `awsf new --workflow shift --plan awsf-v3-w16-shift-checkpoints --milestone Mx --group <group>`.

| Ticket | Milestone | Title | Depends on | Serves |
| --- | --- | --- | --- | --- |
| T01 | M1 | The shift shape: phase kinds, presets and the call range | — | INV-1, INV-7, AC-1 |
| T02 | M1 | DESIGN INPUTS, and a ticket's owner judgments and routes | — | INV-5, AC-3, AC-4, AC-6 |
| T03 | M1 | Evidence bound per ticket: binding v2 and per-instance frames | T01, T02 | INV-1, INV-5, AC-3 |
| T04 | M1 | Review and repair contracts, and the repairer and checkpoint prompts | T01 | INV-3, INV-4, AC-2 |
| T05 | M1 | The design coverage fence, folded from light ticket T28 | T02 | AC-7 |
| T06 | M2 | The compiler builds the shape, and the legacy shape stays byte-identical | T01, T04 | INV-1, INV-3, AC-1 |
| T07 | M2 | Routes per phase instance | T01, T02 | INV-6, AC-4 |
| T08 | M2 | Selection seals the shape, checks independence and shows the call range | T03, T06, T07 | INV-2, INV-7, AC-1, AC-4 |
| T09 | M2 | degrade-review per review instance | T08 | INV-2, AC-6 |
| T10 | M3 | The runner executes checkpoint reviews and bounded repair rounds | T06, T08 | INV-3, INV-4, INV-7, AC-2 |
| T11 | M3 | Each phase instance receives its frozen evidence | T03, T10 | INV-5, AC-3 |
| T12 | M3 | Shift Review repairs and re-issues its verdict; owner judgments are collected | T09, T10, T11 | INV-3, INV-4, AC-2, AC-6 |
| T13 | M3 | Status shows the shape, the rounds and the owner's checklist | T12 | INV-4, INV-7, AC-6 |
| T14 | M4 | Metrics count every phase kind and four outcomes | T10 | AC-5 |
| T15 | M4 | awsf metrics prints the shift outcomes | T14 | AC-5 |
| T16 | M4 | The two-ticket proof, and the new stops' traps | T12, T13, T14 | INV-2, INV-3, INV-4, AC-2 |
| T17 | M4 | A Smart Health W01-sized shift admits, and the default becomes dependencies | T15, T16 | INV-1, AC-1, AC-3 |
