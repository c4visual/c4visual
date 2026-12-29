# What helps a value stream next (#727)

`valueStreamNextSteps(model, valueStream, input)` in `src/analysis/value-stream-next-steps.ts`: where each process of a stream stands in six checks, and at most three steps by fixed rules. It stands beside the maturity
score: it reads no score and changes no finding.

- **Input from outside the model** is handed in: how the texts of the documents stand and the open reports of readers. What is left out is `unknown`, which counts as neither met nor open and makes no step.
- **Six checks** (`NEXT_STEP_CHECKS`), in the order in which a process gets there. An instruction counts as in `processesWithoutInstruction`: of the process, of a step, of a process a step calls. One with a `url` is not judged; a
  department set to `never` (ADR-0050) has no checks on instructions. `ProcessStanding.reasons` says why beside each `notApplicable`, and beside an approval
  that is `open` because there is no instruction yet; the page joins checks with the same reason and never guesses it. An open report counts in every case; with a `propertyScale review_status` nobody can say which word means agreed.
- **One step per process:** what is wrong again (`instructionChanged`, `reportOpen`, `rework`), else its first open check. Then the order: wrong again, open, a stage without a process; within each what the goal asks for first, then the fewest open
  checks, then the flow (stages in order, within one a predecessor before its follow-up).
- **The order is an assumption.** Nobody measures what people do with it (C4visual sends no usage data), so it has to be asked for.
- **`mark`** names a step and what it rests on, by keys and a digest. A step about a text is the same for all processes the text serves, so it is shown and put aside once. It changes when that does, so a step that was put aside comes back.
- No texts: a rule is a code, its sentence stands in `packages/i18n` (`explore.processMap.nextSteps`).
