# Process journey

From `processJourney(model, process, sequenceOf(context, process.key))` (`model`); no groups, no
filters, interfaces never aggregated.

- **Nodes:** `ProcessJourney.elements` (systems, assets, actors touched) and every step's element
  as written, nested in its system (ERP › Vertrieb); `details.steps` on the node a step runs on.
- **Edges:** `interface` per interface of the journey (step `via` and handover interfaces) between
  the nodes of its declared endpoints, `details.steps` = its `via` steps and the reading steps of
  its handovers; `handover` per pair of step nodes with a Medienbruch, label = the data name,
  `details.carries` = the data (every audience), `details.steps` = the reading steps.
- **`journey` (`ViewJourney`):** `process`, `bpmnFile?` (to load the BPMN pane, not for display),
  `steps` (`ViewJourneyStep`: `number`, `id` = BPMN flow-node id or DSL id, `name?` (the model's
  `ProcessStep.name`: the DSL name, else the engine's BPMN flow-node name), `element?`, `system?`,
  `node?`, `performer?` (step role, else its lane's), `reads`, `writes`, `via`, `manual`,
  `calls?` (the process that describes the step, only when it resolves), `severity?`, `codes?` of
  the step's findings), `handovers` (`data`, `from`/`to` step numbers,
  systems, `interfaces`, `medienbruch`, `edges` that draw it), `unplacedSteps` (not in the BPMN
  order), `called?`, `refs`.
- **Called processes** (`calls`, ADR-0048): `called` (`ViewCalledProcess[]`) has each process the
  steps call once, by key: `department`, `archived`, `reviewStatus?`, the `systems` its own journey
  touches (assets too, no actors), what its steps `reads` and `writes` (unplaced steps too); `refs` names all of it. Absent
  without a call. One level deep, and never compared with the calling step. A call adds no node,
  edge, badge or handover: the graph is the same with and without it (`test/journey.test.ts`).
