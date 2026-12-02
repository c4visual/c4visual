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
  `severity?`, `codes?` of the step's findings), `handovers` (`data`, `from`/`to` step numbers,
  systems, `interfaces`, `medienbruch`, `edges` that draw it), `unplacedSteps` (not in the BPMN
  order), `refs`.
