# Join approximation evidence

**No longer produced.** The analysis counts every reaching writer (ADR-0030,
update 2026-11-16), so each case below is exact and `processJoinApproximations` is gone. The
`ProcessJoinApproximation` type, `PROCESS_APPROXIMATION_REASONS` and the `approximate` flag stay so
sessions and proposals stored before still parse and render their points; new drafts have none.
What follows describes how the points were made.

`processJoinApproximations(validatedDescription)` returns sorted plain
`ProcessJoinApproximation { kind:"approximation", reason, process, split, join, data, writers }`
records; `PROCESS_APPROXIMATION_REASONS` pins `reason`: `multiple_branch_writers` (XOR joins,
below), `parallel_branch_writers` and `loop_writers`. One forward pass in topological order tracks the last
writers of each **exact data/group key** on leaving each node (a writing task replaces them, every
other node passes on the union of its inputs). A paired XOR join gets a point when its incoming
flows carry at least two different non-empty last-writer sets for the same key: two writing
branches, or a writer before the split (also earlier in an enclosing branch) plus one rewriting
branch (the ADR-0030 clarification of 2026-11-10). `writers` are the union of those last
writers, so an overwritten earlier writer on the same branch is not listed. A flow on which no
step writes the key is not evidence, nor are multiple incoming flows alone, different groups or
separately terminal choices. Nested joins retain separate points. The pass never enumerates
execution paths, and it leaves out each loop's repeat flow, so it follows one run through a loop.
A paired parallel join gets `parallel_branch_writers` when at least two of its branches write the
key themselves: every branch runs, so a branch that only passes on the split's writers is
overwritten and is no evidence. A loop gets `loop_writers` (split = the loop split, join = the
loop join) with the tasks of its repeated part that write a key another task of that part reads
without coming after them along the forward flows: that read sees the write in the next pass,
which ADR-0030 counts only when the writer comes first in the drawn order.
`ProcessDraftOpenPoint` and `ProcessDraftSummary` are model-owned carry-forward types, also
re-exported by the engine, so later session/proposal contracts need no engine dependency.
These points record ADR-0030's remaining approximation: downstream analysis can choose only one
reaching writer after a join. They are not a new C4V diagnostic, a replacement reaching-definitions
algorithm or invented architecture facts. The engine returns them for later session/proposal
persistence; user-facing rendering remains an integration responsibility. Runtime export identity,
nested/same-group/negative cases, determinism, no mutation and JSON output are tested.
