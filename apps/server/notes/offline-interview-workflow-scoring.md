# Offline interview workflow scoring

`ai/eval/interview-workflow.ts` wraps the pure scorer in canonical completed-attempt,
initial-commit and retained-evidence checks. It is private/offline, not a route or permission
grant. Golden files stay outside prompts. Real worker replay/gate, actual Git changed entries,
the own-department maintenance exception and read-only merge/findings parity have separate
statuses; missing/pruned proof never implies a passing check. `bpmnCheck` also requires BPMN for
the matched counterpart of every expected BPMN process (`not_run/no_referenced_bpmn` only when
neither side requires it). `ai/eval/findings-parity.ts` rewrites, for parity only, a baseline
foreign-department unresolved reference to a hidden golden ID through the scorer's unambiguous
match and discloses the rewrites as `aliasedForeignReferences`. Before the delta it also
remaps the `step`/`fromStep`/`toStep` params of the expected findings through the scorer's step
matches of their `params.process` (`matching.steps`, passed as `steps`) and discloses them as
`remappedStepParams`; `missing` keeps the authored expected findings. It leaves out, on
both sides, the findings about a KPI or report of the evaluated department (its target or a param
is such a key of the golden or merged model, or a baseline foreign C4V-REF-001 names a golden
one's ID: a finding about a drafted statement, C4V-KPI-001, -008 or -010, is already scored by the binding measures and reports gates, and one about a data link is never the interview's) and discloses them as
`leftOutKpiFindings` (it takes `expectedModel` and `mergedModel` for that). The value-stream
findings (C4V-VS-*, spec 1.3) are left out on both sides as well and disclosed as
`leftOutValueStreamFindings`: the scorer's `stages` and `followUps` populations measure a
process's place and follow-ups (interview-score/8, ADR-0017 update 2026-12-06), and a general
interview asks about them only briefly. The findings about documents (C4V-DOC-*, spec 1.6) are left out on
both sides too, without a list: an interview neither writes a document nor hears of one (ADR-0049 §8), and
the evaluation compiles without the texts, so no check changes its meaning and no version moves. `findingsParityCheck`
builds that check. `checks.ownership` replays `setMaintainedBy` and the key-user field operations
on the base model (`replayMaintainedBy` with `baseModel`) and accepts a catalog path whose
change is the department's own `maintainedBy` or ADR-0041 field change alone; it asks the server's own
department check (`pathsOutsideDepartments` in `auth/permissions.ts`), never a copy of
its rule, and `test/interview-ownership.test.ts` pins both to the same cases. The free-text
share resolves a declaration without an explicit `id` (and an `addProcess` step without one) by the
key the planner gave it: `replayDeclaredTargets` (`ai/eval/declared-targets.ts`) starts with the base and the batch's
generated diagrams, then advances the files in chunks through each declaration. It retains only
the previous and current models. A refused chunk retries from the original base to preserve
same-batch file creation semantics. The scorer receives the added key and the planner's
ordered step IDs (including distinct IDs for repeated names) as `declaredTargets`, so a later rename or removal in the same draft never
makes it unresolved; only without that key does the scorer match by name in the final model
(`test/interview-declared-targets.test.ts`). The report version
(`interview-workflow/6`, in `workflow-version.ts` so the CLI
and the evaluator need no DB imports) changes with any check semantics. Later review commits do not
replace the initial AI result. `ProposalService.verifyCompletedInterviewSubmission` exposes
only the existing historical verifier, without writes or synthetic participant authority.

Accounting reads actual ledger states/optional usage with exact decimal-string aggregate token
totals. It never calls a provider or invents currency/zero unknown usage. The quality gates are in force,
and the live quality evidence was measured (every automated gate
passes, padding review passed). The workflow report stays raw
(`d4: "applied_by_interview_d4"`); `ai/eval/interview-d4.ts` (`applyD4Run`, `applyD4`,
`interview-d4/11`) applies the approved gates per run and per department, without weights or a
combined grade: a failed gate fails, a not_run/unavailable/missing gate blocks, and the Freitext
padding review stays a manual flag (best outcome `awaiting_manual_review`). A gate that a
`checks.*` field states reads only that field (`bpmn.coverage` from `checks.bpmn`,
`errors.introduced` from `checks.initialGate`, `merge.findingsParity` with
`verified_with_aliases:<n>`, `verified_with_remapped_steps:<n>`,
`verified_with_kpi_findings_left_out:<n>` or those parts comma-joined), and only
`interview-workflow/6` reports with `interview-score/7` scoring are evaluated. The KPI, report
and field populations (`D4_KPI_CATEGORIES`) have the same `claims.*` and `fidelity.*` gates as
the others, binding since `interview-d4/8` (the maintainer approved them; before,
`/7` reported them as `proposed` without deciding anything). Since `interview-d4/9` (the maintainer's decision) the completeness gates (`fidelity.*`, `structure.*.falseNegatives`)
bind only for the populations of the run's focus (`D4_FOCUS_COMPLETENESS`; without a focus
`D4_GENERAL_COMPLETENESS`, every population but KPIs, reports and fields) and are `informational`
(value kept, reason `outside_focus`) outside it; the `claims.*` gates bind in every run, and each
evaluation records its `focus` and `completenessPopulations`. The
batch summary's `findingsParity` rows count the three populations per repetition
(`interview-personas/5`, which also records the `--focus` areas). Change a gate only together with a new evaluator version and this note.
