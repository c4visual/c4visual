# Linked processes (ADR-0048, #489)

A step's `calls` names the process that describes it. The page shows the link in both directions and
never compares the two: data is not checked across it, and the card says so.

- **Data:** `journey.called` and `ViewJourneyStep.calls` of packages/views, not the model again.
  „Genutzt von“ is `processCallers` of packages/model (`used-by.ts`): active callers only, one entry
  per step, never the process itself.
- **Marker:** `bpmnTasks` (`journey-data.ts`) gives the diagram `linkedProcess`, for the journey, the
  presentation, the flow export and the process editor; `reviewTasks`
  (`proposals/process-changes-panel.tsx`) is the second builder of that map, for the proposal review:
  change them together. The step list has `LinkedProcessChip`. The label is always the process's
  name, for Experts too (`linkedProcessName`, not `refLabel`). No link inside a step's button.
- **Findings:** C4V-PR-010 and C4V-PR-011 stand at the process and name no step.
  `shownStepFindings` (`journey-data.ts`) adds them (`calledProcessFindings`) to the step that names
  the process, in the step details and in both builders of the diagram's map. The step list without a
  diagram colours a step by the view's own severity, which does not count them.
- **Card:** `LinkedProcessCard` in the step details. Management gets the name only, there and in
  `UsedBySection` (process and step), as in „Vorher / Nachher“.
- **`?step=`:** the page keeps the chosen step's id in its own state and mirrors it to the address
  (`lib/use-selection-param.ts`, also the process editor's `?task=`): with `replace`, so Back returns to the
  step, and `resetScroll: false`, or every click would jump to the top. Written inside
  `oneForm.claim`, so „Weiter bearbeiten“ leaves the address alone. An address changed from outside
  goes through the same claim. An id the journey does not have chooses nothing and stays in the
  address.
- **Dialogs:** `removeProcessView` reads the raw `calls` of every process, archived ones too: their
  references break and the gate refuses. `archiveProcessView.calledBy` names active callers, the
  ones that get C4V-PR-011.
- **Tests:** `test/linked-process.test.tsx`, `test/process-journey.test.tsx` (diagram),
  `test/remove-process.test.tsx`, `test/archive-process.test.tsx`, `e2e/process-calls.spec.ts` (it
  adds calls to the model the page reads: the example's own call is on a process without BPMN).
