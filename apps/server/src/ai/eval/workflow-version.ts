// Kept apart from interview-workflow.ts so the CLI and the quality-gate evaluator stay free of its DB imports.
/**
 * /6: declaration replay uses incremental chunks and preserves the planner IDs of repeated step names.
 * /5: `checks.ownership` also accepts a catalog file whose change comes from the key-user
 * field exception (ADR-0041) for the department alone, read on the planned base, as it
 * accepts the `maintainedBy` exception (ADR-0026).
 * /4: findings parity leaves out the findings about the evaluated department's KPIs and
 * reports on both sides and discloses them as `leftOutKpiFindings`.
 * /3: findings parity remaps the step-id params of the expected findings through the step
 * matches and discloses them as `remappedStepParams`.
 * /2: `d4` is `applied_by_interview_d4`, `checks.bpmn` also requires every BPMN the
 * expectation requires, and findings parity discloses `aliasedForeignReferences`. /1
 * reports carry `d4: "pending"`.
 */
export const INTERVIEW_WORKFLOW_VERSION = "interview-workflow/6" as const;
