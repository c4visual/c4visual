# What helps a value stream next (#727, #826)

`valueStreamNextSteps(model, valueStream, input)` in `src/analysis/value-stream-next-steps.ts`: at most three real problems of a stream by fixed rules, and where each of its processes stands in six checks. It stands beside the maturity
score: it reads no score and changes no finding.

- **Input from outside the model** is handed in: how the texts of the documents stand and the open reports of readers. What is left out is `unknown`, which counts as neither met nor open and makes no step.
- **The rules, in their order** (`NEXT_STEP_RULES`): what was right and is no longer (`instructionChanged`, `reportOpen`, `rework`), `handover`, `localTool`, `undelivered`, `writeInstruction`, `placeProcess`. Within one,
  along the flow: stages in order, within one a predecessor before its follow-up.
- **A missing entry is no step.** `missing` counts them for the one line below the steps; a process to be reworked and an approval that is open because there is no instruction are not counted again.
- **The same cause is one step** (`stepsOf`): between the same two systems, around the same local tool, into the same system; every other rule is one step with all its places. So no two steps are the same sentence with another name.
- **Every changed instruction and every open report is a finding with a mark of its own** (#951): the changes are one step, the reports another, and whoever puts one aside still hears of the next, whatever came first. A report never hides behind a change, since nobody
  would have read of it. `unknown` is also true beside something known to be open, because marks are dropped only when everything is known. Where instructions are not judged (ADR-0050), a change is no step, a report is.
- **What the model knows about the work** is `workProblems` in `value-stream-problems.ts`. Handovers are those of `processJourney` with `medienbruch`, as in C4V-PR-003. A handover into or out of a local tool is that tool's problem, and the tool does not
  come again as `localTool`. What one of the two systems of a handover never gets (C4V-MD-003) is `besides`, one more sentence there, said once. `undelivered` is C4V-PR-005 and C4V-MD-003, and a part that is read where the lineage is content with another part (`isPartMissing`, #938; not while an interface into the system does not say what it carries), but only where a step of the stream reads the data in that system, and never when an interface brings it, a step of any
  process enters it there, or nobody has entered where it is kept: then only an entry is missing. Of master data with groups it names the group that is missing,
  and asks for each by itself whether that group or the whole object is entered there: another group does not bring it (`answers`, #907). The same check decides what a handover has already said, since only the part that is read and written there is carried over.
  A line comes with its header. When a whole object and parts of it are missing, the step names one of the two (`withoutRepeats`, #923): the object where nothing of it is there; the parts where only these are read,
  since another one may be entered there, or where all of them come from different systems. Both stay where neither says everything. Places and marks stay. The same holds for what is carried by hand, by what is written at its source. A line is named by its header where both come the same way (`withoutLines`, #938).
- **Six checks** (`NEXT_STEP_CHECKS`), in the order in which a process gets there. An instruction counts as in `processesWithoutInstruction`: of the process, of a step, of a process a step calls. One with a `url` is not judged; a
  department set to `never` (ADR-0050) has no checks on instructions. `ProcessStanding.reasons` says why beside each `notApplicable`, and beside an approval
  that is `open` because there is no instruction yet; the page joins checks with the same reason and never guesses it. An open report counts in every case; with a `propertyScale review_status` nobody can say which word means agreed.
- **The order is an assumption.** Nobody measures what people do with it (C4visual sends no usage data), so it has to be asked for.
- **`marks`** name what a step rests on, one per finding, by keys and a digest. A finding about a text is the same for all processes the text serves. A mark changes when its finding does, so a step that was put aside comes back, and one that has got
  more to it comes back with what is new. That something is gone brings nothing back (#983): each way in `besides` has a mark beside that of its handover, which names no handover, since it moves between them, and the finding is put aside when all its marks are; the reports at a place stay so as long as
  there are no more of them and none of a later day (`coversReports`). What was put aside with 0.6.5 stays so or comes back once.
- **`kept`** is what the page remembers from now on: without what is settled, and for reports what is open now, so that one more is noticed after others were answered. What could not be loaded settles nothing.
- **One case stays open on purpose:** at the same place and on the same day, one report is answered and another one comes, in whatever order: the new one stays put aside, or goes there when the older one is answered. A reader is told how many are open and the day of the last one, and no more
  ([ADR-0052](../../../docs/adr/0052-readers-report-mistakes-without-a-name.md) §4), so the two look the same. An id or a digest of a report in that answer would tell them apart and needs a change of the ADR first.
- No texts: a rule is a code, its sentences stand in `packages/i18n` (`explore.processMap.nextSteps`), put together in the web's `next-steps-text.ts`.
