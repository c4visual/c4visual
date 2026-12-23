# Value stream maturity

Read before changing `analysis/value-stream-maturity.ts`, its dimensions, weights, criteria or
loss reasons (#396, phase 1 of the value stream assessment; the AI review report of phase 2
reads this breakdown and never sets the number).

- **API:** `valueStreamMaturity(model, valueStreamKey, context?)` (undefined for an unknown key)
  and `valueStreamMaturities(model, context?, options?)` (every stream, `valueStreamsInOrder`). `context` is
  a `ProcessRuleContext` (a `CompileResult` is one): the BPMN step order the Medienbrüche follow;
  without it written order, as in the rules. Not a diagnostic: no code, no finding, and it never
  changes a compile's diagnostics.
- **The stream's processes:** its active core processes (`isCoreProcess`, not
  `isArchivedProcess`) whose counted place (`processHandOffs`) is on one of its stages; management
  and support processes stand in the map's bands, not on stages. Without stages the stream is
  `assessable: false`, `reason: "noStages"`; without such a process `"noProcesses"`.
- **Score:** each criterion counts `met` of `total` units; a dimension's score is the mean of
  its criteria with `total > 0` (rounded to three decimals in the output), and 0 with `empty: true`
  when none counts anything (a stream whose processes have no steps or data: nothing supports it
  yet). The stream's score is `1 + 9 × Σ(weight × unrounded score) / Σ weight`, rounded to one
  decimal: 1.0 to 10.0.
- **The table** `MATURITY_DIMENSIONS` (the six always present add up to 100; `targetFit` carries
  `onlyWithTarget` and is left out of a stream that states no `expects`/`avoids`, so its score is
  unchanged) and one counter per criterion in
  `COUNTERS`. Adding a criterion (as #402's `processesApproved` in Coverage) is one id in
  the table, one counter, its reason in `MATURITY_LOSS_REASONS`, the i18n texts
  (`explore.processMap.maturity.criterion.*`, `.reason.*`) and the docs; the demo company's pinned
  scores (`packages/engine/test/demo-layer.test.ts`) then move deliberately.

| Dimension | Weight | Criteria (unit) |
|---|---|---|
| `coverage` | 20 | `stagesWithProcess` (stage, C4V-VS-005), `coreProcessesPlaced` (core process of the stream's departments, C4V-VS-006; one without a place that a placed process calls is no unit, `placedThroughCaller`, spec 1.5), `processesWithBpmn` (process with `bpmn`), `processesApproved` (process whose `review_status` is `approved`, `isApprovedProcess`; none is not approved, #402) |
| `flow` | 20 | `handOffsResolved` (follow-up or decline between the stream's processes, against the open hints on the stream, C4V-VS-004; a hint a call answers is no unit, spec 1.5), `processesConnected` (process with a predecessor and a follow-up; the first stage with a process needs no predecessor, the last no follow-up), `followUpsActive` (a `triggers` entry naming a process that is not archived, C4V-VS-009) |
| `systemSupport` | 20 | `stepsWithSystem` (step not `manual`), `handoversWithoutMedienbruch` (handover of the journey, C4V-PR-003), `systemsNotLocal` (system, collapsed with `systemOf`, or `via` interface a step uses that is not `local`) |
| `data` | 15 | `dataReadLater` (transaction data written on the stream that another process of it reads at the same or a later stage; header and lines count as one; data written only at the last stage with a process is not counted), `groupsWithOneLeadingSystem` (group read; an object read counts each group, an object without groups itself), `fieldsDescribed` (field of the written transaction data and of the Stammdaten read, with a `description`; an object without fields is one unmet unit) |
| `steering` | 10 | `dataWithMeasure` (written transaction data a `measure` aggregates through `from` or its formula's operands; header and lines count as one), `processesWithOwner` (a non-blank `business_owner` property), `processesWithLifecycle` (a non-blank `lifecycle`) |
| `consistency` | 15 | `withoutFindings` (the stream, its stages and processes without a C4V-VS-001, -002, -003, -007 or -008 finding, the rules run inside the analysis) |
| `targetFit` („Zielbild“, spec 1.4, only with a target) | 15 beside the 100 | `stepsOnTarget` (step with a system of a stream's process on a stage whose `stageTarget` expects or avoids anything; met: `targetFit` is `expected` or `free`; misses `stepOutsideTarget`, `stepOnAvoidedSystem`, `stepOnLocalSystem`, `related` = stage, system, then the expected or avoided systems, `categories` the expected or avoided categories) |

- **Weights as shares:** the score divides by the weights present (100 or 115), so the readers
  (web panel, `c4visual assess`) show `maturityWeightPercent` (17 %, 13 % with a target), MCP and
  `--json` the fixed weights. The target analysis (`stageTarget`, `targetFit`,
  `valueStreamHasTarget`) is `analysis/value-stream-targets.ts`, shared with C4V-VS-010.

- **Losses:** one `MaturityLoss` per unmet unit (`reason`, `key`, and `step`, `related` or
  `code` where the reason has them, see the type), sorted per criterion by key, step, related,
  code, in criterion order; at most `MAX_MATURITY_LOSSES` (100) per dimension, `lossCount` all; `valueStreamMaturities`' `options.maxLosses` lifts the cap for a reader that needs one element's every loss (the process interview's score points, #426).
- **Tests:** `test/analysis/maturity/` holds one file per dimension with tiny fixtures and
  `score.test.ts` (weights, bounds, rounding, not assessable, archived, cap, determinism); the
  demo company's scores for its three refs are pinned in the engine's demo-layer test.
