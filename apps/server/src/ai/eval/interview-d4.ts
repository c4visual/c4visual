import { INTERVIEW_FOCUS_AREAS, type InterviewFocusArea } from "@c4visual/api-contract";
import {
  ALL_SCORE_CATEGORIES,
  INTERVIEW_SCORE_VERSION,
  KPI_SCORE_CATEGORIES,
  type ScoreCategory,
  VALUE_STREAM_SCORE_CATEGORIES,
} from "./interview-score.ts";
import type { InterviewWorkflowReport, WorkflowCheck } from "./interview-workflow.ts";
import { PERSONA_REPETITIONS } from "./persona-options.ts";
import type { PersonaRun } from "./persona-report.ts";
import { stableOrder } from "./score-matching.ts";
import { INTERVIEW_WORKFLOW_VERSION } from "./workflow-version.ts";

/**
 * The interview quality gates (`apps/server/notes/offline-interview-workflow-scoring.md`), applied to
 * retained run reports. Independent gates only: no weights, no combined grade and no automatic
 * acceptance. A failed gate fails; a missing, unavailable or not_run required gate blocks. The
 * Freitext padding review stays a manual flag, so the best automated outcome is
 * `awaiting_manual_review`, never a pass.
 *
 * /2: `bpmn.coverage` (from `checks.bpmn`), `errors.introduced` (from `checks.initialGate`)
 * and `merge.findingsParity` read only their `checks.*` fields (the aliased parity population in the
 * reason), and only `interview-workflow/2` reports are evaluated.
 *
 * /3: only `interview-workflow/3` reports are evaluated, and the `merge.findingsParity`
 * reason also counts the remapped step-id params (`remapped_steps:<n>`).
 *
 * /4: the `claims.*`/`fidelity.*` gates read literal claims whitespace-collapsed, so only
 * `interview-score/4` scoring is evaluated (an older report blocks with
 * `unsupported_scoring_version`).
 *
 * /5: the `lanePerformers` gates count a step performed by its own department (the
 * department lane for an unknown performer) as no performer, so only `interview-score/5` scoring
 * is evaluated.
 *
 * /6: only `interview-workflow/4` reports are evaluated, and the `merge.findingsParity`
 * reason also counts the findings about the department's KPIs and reports that the parity left
 * out (`kpi_findings_left_out:<n>`).
 *
 * /7: only `interview-workflow/5` reports (whose ownership check counts the key-user field
 * exception) with `interview-score/6` scoring are evaluated. Beside the approved gates, every run,
 * department and batch carries `proposed`: the gates proposed for the KPI, report and field
 * populations (`D4_PROPOSED_GATE_IDS`), computed and reported but awaiting approval, so
 * they never change `automatedOutcome` or the CLI's exit code.
 *
 * /8: those gates are approved. The `claims.*` gates of the KPI, report
 * and field populations (`D4_KPI_CATEGORIES`) and their `fidelity.*` gates are approved gates
 * like the others: they decide `automatedOutcome` and the CLI's exit code, and the `proposed`
 * block is gone. The workflow and scoring versions it evaluates are unchanged.
 *
 * /9: completeness only in the focus: the completeness
 * gates (`fidelity.*.recall`, `fidelity.*.f1`, `structure.*.falseNegatives`) bind only for the
 * populations the run's focus covers (`D4_FOCUS_COMPLETENESS`; without a focus every population
 * but KPIs, reports and fields, `D4_GENERAL_COMPLETENESS`). Outside it a measured gate is
 * `informational` with its value and the reason `outside_focus`, never `fail`. The `claims.*`
 * gates (false positives 0, precision 1) and every other gate bind in every run as before. Every
 * evaluation records its `focus` and `completenessPopulations`. The workflow and scoring versions
 * it evaluates are unchanged.
 *
 * /10: evaluation requires workflow /6 and scoring /7 so the normalization gate uses
 * the corrected declaration and step identities. The gate thresholds are unchanged.
 *
 * /11: evaluation requires scoring /8 (the populations `stages` and `followUps`,
 * `D4_VALUE_STREAM_CATEGORIES`); the workflow version (/6) is unchanged. Their
 * `claims.*` and `fidelity.*` gates have the bars of the other populations; their completeness
 * gates bind only with the focus `value-stream`, never in the general interview (as KPIs,
 * reports and fields since /9). ADR-0017 update 2026-12-06.
 */
export const INTERVIEW_D4_VERSION = "interview-d4/11" as const;
/** `informational`: a completeness gate outside the run's focus; its value is kept, it never fails. */
export type D4GateStatus = "pass" | "fail" | "not_applicable" | "not_run" | "informational";
/** `minimum`: the value must reach the bar; `maximum`: it must not exceed it; `check`: verified. */
export type D4Direction = "minimum" | "maximum" | "check";
export type D4Outcome = "failed" | "blocked" | "awaiting_manual_review";
export interface D4Gate {
  readonly id: string;
  readonly status: D4GateStatus;
  readonly direction: D4Direction;
  readonly bar: number | "verified";
  readonly value: number | null;
  readonly reason?: string;
}
/** Recall and F1 must reach this value in every applicable fidelity population. */
export const D4_FIDELITY_BAR = 0.9;
/** The Freitext share of the semantic mutation targets must not exceed this value. */
export const D4_FREE_TEXT_BAR = 0.1;
/**
 * The KPI, report and field populations of the focus „Kennzahlen und Berichte“ (the fields a key
 * user may describe, ADR-0041), with the bars of the other populations (0 false positives,
 * precision 1, recall and F1 at least 0.90).
 */
export const D4_KPI_CATEGORIES = KPI_SCORE_CATEGORIES;
/** The populations of the focus „Prozesskette und Übergaben“: stages and follow-ups. */
export const D4_VALUE_STREAM_CATEGORIES = VALUE_STREAM_SCORE_CATEGORIES;
export const D4_FIDELITY_CATEGORIES = [
  "roles",
  "usages",
  "localSystems",
  "localInterfaces",
  "maintenance",
  "processes",
  "steps",
  "links",
  "lanePerformers",
  ...D4_KPI_CATEGORIES,
  ...D4_VALUE_STREAM_CATEGORIES,
] as const satisfies readonly ScoreCategory[];
export const D4_STRUCTURE_CATEGORIES = [
  "order",
  "branches",
  "gatewayTypes",
  "branchLabels",
] as const satisfies readonly ScoreCategory[];
/**
 * The completeness populations each interview focus area binds, following the focus areas'
 * meaning in the interview prompt (ADR-0017): `process-review` the processes with their steps,
 * links, performers and structure;
 * `master-data` what the department maintains; `systems` the system usages;
 * `tools-and-spreadsheets` the local tools and their interfaces; `roles-and-people` the roles and
 * who performs which step; `capabilities` none (no population scores capabilities);
 * `kpis-and-reports` the KPIs, reports and fields; `value-stream` the stages and follow-ups.
 * Several areas bind their union.
 */
export const D4_FOCUS_COMPLETENESS = {
  "process-review": ["processes", "steps", "links", "lanePerformers", ...D4_STRUCTURE_CATEGORIES],
  "master-data": ["maintenance"],
  systems: ["usages"],
  "tools-and-spreadsheets": ["localSystems", "localInterfaces"],
  "roles-and-people": ["roles", "lanePerformers"],
  capabilities: [],
  "kpis-and-reports": [...D4_KPI_CATEGORIES],
  "value-stream": [...D4_VALUE_STREAM_CATEGORIES],
} as const satisfies Record<InterviewFocusArea, readonly ScoreCategory[]>;
const COMPLETENESS_CATEGORIES: readonly ScoreCategory[] = [
  ...D4_FIDELITY_CATEGORIES,
  ...D4_STRUCTURE_CATEGORIES,
];
const FOCUS_ONLY_CATEGORIES: readonly ScoreCategory[] = [
  ...D4_KPI_CATEGORIES,
  ...D4_VALUE_STREAM_CATEGORIES,
];
/**
 * Without a focus (the general interview): every completeness population but KPIs, reports,
 * fields, stages and follow-ups.
 */
export const D4_GENERAL_COMPLETENESS: readonly ScoreCategory[] = ALL_SCORE_CATEGORIES.filter(
  (c) => COMPLETENESS_CATEGORIES.includes(c) && !FOCUS_ONLY_CATEGORIES.includes(c),
);
/** The focus areas in `INTERVIEW_FOCUS_AREAS` order, each once; empty: the general interview. */
const focusOf = (focus: readonly InterviewFocusArea[] | undefined): InterviewFocusArea[] =>
  INTERVIEW_FOCUS_AREAS.filter((area) => focus?.includes(area));
/** The completeness populations whose gates bind for this focus, in `ALL_SCORE_CATEGORIES` order. */
export function d4CompletenessPopulations(
  focus: readonly InterviewFocusArea[] | undefined,
): ScoreCategory[] {
  const areas = focusOf(focus);
  if (!areas.length) return [...D4_GENERAL_COMPLETENESS];
  const bound = new Set<ScoreCategory>(areas.flatMap((a) => D4_FOCUS_COMPLETENESS[a]));
  return ALL_SCORE_CATEGORIES.filter((c) => bound.has(c));
}
/** Each completeness gate id with its population. */
const COMPLETENESS_GATES: ReadonlyMap<string, ScoreCategory> = new Map([
  ...D4_FIDELITY_CATEGORIES.flatMap((c): [string, ScoreCategory][] => [
    [`fidelity.${c}.recall`, c],
    [`fidelity.${c}.f1`, c],
  ]),
  ...D4_STRUCTURE_CATEGORIES.map((c): [string, ScoreCategory] => [
    `structure.${c}.falseNegatives`,
    c,
  ]),
]);
/** A measured completeness gate outside the focus keeps its value and never fails. */
function scoped(gates: readonly D4Gate[], bound: readonly ScoreCategory[]): D4Gate[] {
  return gates.map((g) => {
    const category = COMPLETENESS_GATES.get(g.id);
    if (category === undefined || bound.includes(category)) return g;
    if (g.status !== "pass" && g.status !== "fail") return g;
    return { ...g, status: "informational", reason: "outside_focus" };
  });
}
export const D4_MANUAL_FLAGS = [
  {
    id: "freeText.paddingReview",
    status: "manual_review_required",
    reason:
      "Review the active intent for distinct-target no-op padding of the Freitext denominator; no automated no-op detection is claimed.",
  },
] as const;
const CHECK_GATES = {
  "provenance.association": "association",
  "provenance.retainedEvidence": "retainedEvidence",
  "provenance.initialContent": "initialContent",
  "provenance.workerReplay": "workerReplay",
  "provenance.refsUnchanged": "refsUnchanged",
  "scope.ownership": "ownership",
  "merge.simulation": "mergeSimulation",
} as const satisfies Record<string, keyof InterviewWorkflowReport["checks"]>;
type Spec = Pick<D4Gate, "direction" | "bar">;
const CHECK: Spec = { direction: "check", bar: "verified" };
const ZERO: Spec = { direction: "maximum", bar: 0 };
/** Every per-run gate with its direction and bar, in a stable order. */
const SPECS: ReadonlyMap<string, Spec> = new Map<string, Spec>([
  ["execution.measured", CHECK],
  ...Object.keys(CHECK_GATES)
    .filter((id) => !id.startsWith("merge."))
    .map((id): [string, Spec] => [id, CHECK]),
  ["errors.introduced", ZERO],
  ...ALL_SCORE_CATEGORIES.flatMap((c): [string, Spec][] => [
    [`claims.${c}.falsePositives`, ZERO],
    [`claims.${c}.precision`, { direction: "minimum", bar: 1 }],
  ]),
  ...D4_FIDELITY_CATEGORIES.flatMap((c): [string, Spec][] => [
    [`fidelity.${c}.recall`, { direction: "minimum", bar: D4_FIDELITY_BAR }],
    [`fidelity.${c}.f1`, { direction: "minimum", bar: D4_FIDELITY_BAR }],
  ]),
  ...D4_STRUCTURE_CATEGORIES.map((c): [string, Spec] => [`structure.${c}.falseNegatives`, ZERO]),
  ["structure.measurable", CHECK],
  ["bpmn.coverage", { direction: "minimum", bar: 1 }],
  ["merge.simulation", CHECK],
  ["merge.findingsParity", CHECK],
  ["freeText.normalization", CHECK],
  ["freeText.share", { direction: "maximum", bar: D4_FREE_TEXT_BAR }],
]);
export const D4_GATE_IDS: readonly string[] = [...SPECS.keys()];
const gate = (id: string, status: D4GateStatus, value: number | null, reason?: string): D4Gate => {
  const spec = SPECS.get(id);
  if (!spec) throw new Error(`Unknown quality gate ${id}`);
  return { id, status, ...spec, value, ...(reason ? { reason } : {}) };
};
/** A value gate: `null` means the population has no denominator in this run. */
const bar = (id: string, value: number | null, emptyReason: string): D4Gate => {
  const spec = SPECS.get(id);
  if (value === null || !spec || typeof spec.bar !== "number")
    return gate(id, "not_applicable", value, emptyReason);
  const ok = spec.direction === "maximum" ? value <= spec.bar : value >= spec.bar;
  return gate(id, ok ? "pass" : "fail", value);
};
const fromCheck = (id: string, check: WorkflowCheck | undefined): D4Gate =>
  check?.status === "verified"
    ? gate(id, "pass", null)
    : gate(
        id,
        check?.status === "failed" ? "fail" : "not_run",
        null,
        check ? (check.reason ?? check.status) : "check_missing",
      );
type Scoring = NonNullable<InterviewWorkflowReport["scoring"]>;
const emptyIn = (scoring: Scoring) => (c: ScoreCategory) =>
  scoring.categories[c].expected === 0 && scoring.categories[c].actual === 0;
function categoryGates(scoring: Scoring): D4Gate[] {
  const gates: D4Gate[] = [];
  const empty = emptyIn(scoring);
  for (const c of ALL_SCORE_CATEGORIES) {
    const score = scoring.categories[c];
    gates.push(
      bar(`claims.${c}.falsePositives`, empty(c) ? null : score.fp, "empty"),
      bar(`claims.${c}.precision`, score.precision, empty(c) ? "empty" : "no_actual_claims"),
    );
  }
  for (const c of D4_FIDELITY_CATEGORIES) {
    const score = scoring.categories[c];
    // Expected-empty but actual output: recall has no denominator; FP, precision and F1 fail.
    gates.push(
      bar(`fidelity.${c}.recall`, score.recall, empty(c) ? "empty" : "no_expected_claims"),
      bar(`fidelity.${c}.f1`, score.f1, "empty"),
    );
  }
  for (const c of D4_STRUCTURE_CATEGORIES)
    gates.push(
      bar(`structure.${c}.falseNegatives`, empty(c) ? null : scoring.categories[c].fn, "empty"),
    );
  return gates;
}
/** Unsupported or unparsed flows leave order/branch populations unmeasured: that blocks. */
function structureGate(scoring: Scoring): D4Gate {
  const { structure } = scoring;
  const unmeasured = [
    ...structure.expected.map((s) => ({ side: "expected", ...s })),
    ...structure.actual.map((s) => ({ side: "actual", ...s })),
    ...structure.bpmn.expected.map((s) => ({ side: "expected", ...s })),
    ...structure.bpmn.actual.map((s) => ({ side: "actual", ...s })),
  ].filter((s) => s.status === "not_run");
  if (unmeasured.length)
    return gate(
      "structure.measurable",
      "not_run",
      null,
      [...new Set(unmeasured.map((s) => `${s.side}:${s.process}:${s.reason ?? "not_run"}`))]
        .sort(stableOrder)
        .join(","),
    );
  return structure.expected.length + structure.actual.length > 0
    ? gate("structure.measurable", "pass", null)
    : gate("structure.measurable", "not_applicable", null, "no_processes");
}
const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const stringsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
/**
 * `checks.bpmn` is the single source: it already applies the rule that every BPMN the
 * expectation requires or the actual result references needs 100% task coverage, and that an
 * expected BPMN process that is omitted, unmatched or DSL-only is missing. The gate maps its status
 * and reads its value from `evidence.coverage`: the minimum task ratio, or null when a missing
 * process has no non-empty coverage. A verified check without coverage evidence is no proof.
 */
function bpmnGate(check: WorkflowCheck | undefined): D4Gate {
  const id = "bpmn.coverage";
  if (!check) return gate(id, "not_run", null, "check_missing");
  if (check.status === "not_run" && check.reason === "no_referenced_bpmn")
    return gate(id, "not_applicable", null, check.reason);
  if (check.status !== "failed" && check.status !== "verified")
    return gate(id, "not_run", null, check.reason ?? check.status);
  const evidence = recordOf(check.evidence),
    missing = stringsOf(evidence.missing).sort(stableOrder);
  const ratios = new Map<string, number>();
  for (const row of Array.isArray(evidence.coverage) ? evidence.coverage : []) {
    const { process, total, mapped } = recordOf(row);
    if (typeof process === "string" && typeof total === "number" && total > 0)
      ratios.set(process, stringsOf(mapped).length / total);
  }
  const value =
    ratios.size > 0 && missing.every((p) => ratios.has(p)) ? Math.min(...ratios.values()) : null;
  if (check.status === "failed")
    return gate(
      id,
      "fail",
      value,
      `${check.reason ?? "failed"}${missing.length ? `:${missing.join(",")}` : ""}`,
    );
  return value === null
    ? gate(id, "not_run", null, "coverage_evidence_missing")
    : gate(id, "pass", value);
}
/**
 * `checks.findingsParityAfterMerge` with its disclosed populations: a parity reached through
 * aliased foreign references, remapped step-id params or with findings about the
 * department's KPIs and reports left out passes with the reason `verified_with_<parts>`,
 * the parts `aliases:<n>`, `remapped_steps:<n>` and `kpi_findings_left_out:<n>` joined by a comma
 * (`verified_with_aliases:2`, `verified_with_remapped_steps:3`,
 * `verified_with_remapped_steps:2,kpi_findings_left_out:7`).
 */
function parityGate(check: WorkflowCheck | undefined): D4Gate {
  const result = fromCheck("merge.findingsParity", check);
  const evidence = recordOf(check?.evidence);
  const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);
  const parts = [
    ["aliases", count(evidence.aliasedForeignReferences)],
    ["remapped_steps", count(evidence.remappedStepParams)],
    ["kpi_findings_left_out", count(evidence.leftOutKpiFindings)],
  ].flatMap(([name, n]) => (n ? [`${name}:${n}`] : []));
  return result.status === "pass" && parts.length > 0
    ? gate(result.id, "pass", null, `verified_with_${parts.join(",")}`)
    : result;
}
function freeTextGates(scoring: Scoring): D4Gate[] {
  const free = scoring.freeText;
  return [
    free.complete
      ? gate("freeText.normalization", "pass", null)
      : gate("freeText.normalization", "fail", null, "unresolved_targets"),
    free.share === null && !free.complete
      ? gate("freeText.share", "not_run", null, "unresolved_targets")
      : bar("freeText.share", free.share, "no_mutation_targets"),
  ];
}
function errorGate(check: WorkflowCheck): D4Gate {
  const evidence = check.evidence;
  const errors =
    typeof evidence === "object" && evidence !== null
      ? Reflect.get(evidence, "introducedErrors")
      : undefined;
  const count = Array.isArray(errors) ? errors.length : null;
  // The check states the verdict; the count only gives its value.
  if (check.status === "failed")
    return gate("errors.introduced", "fail", count, check.reason ?? "introduced_errors");
  if (check.status === "verified")
    return count === 0
      ? gate("errors.introduced", "pass", 0)
      : gate(
          "errors.introduced",
          "not_run",
          count,
          count === null ? "gate_evidence_missing" : "gate_evidence_inconsistent",
        );
  return gate("errors.introduced", "not_run", count, check.reason ?? check.status);
}
export interface D4RunInput {
  readonly department?: string;
  readonly repetition?: number;
  readonly state: PersonaRun["state"];
  readonly reason?: string;
  readonly workflow?: InterviewWorkflowReport;
  /** The focus areas the run's invitation set (ADR-0017); absent or empty: the general interview. */
  readonly focus?: readonly InterviewFocusArea[];
}
const outcomeOf = (statuses: readonly D4GateStatus[]): D4Outcome =>
  statuses.includes("fail")
    ? "failed"
    : statuses.includes("not_run")
      ? "blocked"
      : "awaiting_manual_review";
/** Every approved gate for one run. A run without a measured workflow blocks every gate. */
export function applyD4Run(run: D4RunInput) {
  const workflow = run.workflow,
    scoring = workflow?.scoring,
    focus = focusOf(run.focus),
    completenessPopulations = d4CompletenessPopulations(focus);
  let gates: D4Gate[];
  if (
    run.state !== "measured" ||
    workflow?.status !== "measured" ||
    !scoring ||
    workflow.version !== INTERVIEW_WORKFLOW_VERSION ||
    scoring.version !== INTERVIEW_SCORE_VERSION
  ) {
    const reason =
      run.state !== "measured"
        ? `run_${run.state}${run.reason ? `:${run.reason}` : ""}`
        : workflow?.status !== "measured"
          ? `workflow_${workflow?.status ?? "missing"}${workflow?.reason ? `:${workflow.reason}` : ""}`
          : !scoring
            ? "scoring_missing"
            : workflow.version !== INTERVIEW_WORKFLOW_VERSION
              ? // Older raw checks used other BPMN and parity rules: never read them as /2.
                `unsupported_workflow_version:${String(workflow.version)}`
              : // Older scoring compared literal claims with their line breaks.
                `unsupported_scoring_version:${String(scoring.version)}`;
    gates = D4_GATE_IDS.map((id) => gate(id, "not_run", null, reason));
  } else {
    const checks = workflow.checks;
    const check = (id: keyof typeof CHECK_GATES) => fromCheck(id, checks[CHECK_GATES[id]]);
    gates = scoped(
      [
        gate("execution.measured", "pass", null),
        check("provenance.association"),
        check("provenance.retainedEvidence"),
        check("provenance.initialContent"),
        check("provenance.workerReplay"),
        check("provenance.refsUnchanged"),
        check("scope.ownership"),
        errorGate(checks.initialGate),
        ...categoryGates(scoring),
        structureGate(scoring),
        bpmnGate(checks.bpmn),
        check("merge.simulation"),
        parityGate(checks.findingsParityAfterMerge),
        ...freeTextGates(scoring),
      ],
      completenessPopulations,
    );
  }
  if (gates.map((g) => g.id).join() !== D4_GATE_IDS.join())
    throw new Error("Quality gate order drift");
  return {
    version: INTERVIEW_D4_VERSION,
    ...(run.department === undefined ? {} : { department: run.department }),
    ...(run.repetition === undefined ? {} : { repetition: run.repetition }),
    focus,
    completenessPopulations,
    automatedOutcome: outcomeOf(gates.map((g) => g.status)),
    gates,
    manual: D4_MANUAL_FLAGS,
  };
}
export type D4RunEvaluation = ReturnType<typeof applyD4Run>;
/** Minimum for precision/recall/F1/coverage, maximum for errors/FP/FN/Freitext, over observed runs. */
function acrossRuns(id: string, runs: readonly D4RunEvaluation[]) {
  const spec = SPECS.get(id) ?? CHECK;
  const per = runs.map((r) => {
    const g = r.gates.find((x) => x.id === id);
    if (!g) throw new Error(`Missing quality gate ${id}`);
    return {
      repetition: r.repetition ?? null,
      status: g.status,
      value: g.value,
      ...(g.reason ? { reason: g.reason } : {}),
    };
  });
  const values = per.flatMap((p) => (p.value === null ? [] : [p.value]));
  const statuses = per.map((p) => p.status);
  return {
    id,
    status: (statuses.includes("fail")
      ? "fail"
      : statuses.length === 0 || statuses.includes("not_run")
        ? "not_run"
        : statuses.every((s) => s === "not_applicable")
          ? "not_applicable"
          : statuses.includes("informational")
            ? "informational"
            : "pass") as D4GateStatus,
    ...spec,
    value: values.length
      ? spec.direction === "maximum"
        ? Math.max(...values)
        : Math.min(...values)
      : null,
    observedRuns: values.length,
    runs: per,
  };
}
/**
 * Applies the interview quality gates to a batch: every gate in every run, exactly three measured runs per
 * department and every required department present. Not a grade: any failed gate fails, any
 * not_run gate blocks, and passing automated gates still await the manual review.
 */
export function applyD4(input: {
  readonly runs: readonly PersonaRun[];
  readonly requiredDepartments: readonly string[];
  /** The focus areas every invitation of the batch set; absent or empty: the general interview. */
  readonly focus?: readonly InterviewFocusArea[];
}) {
  const focus = focusOf(input.focus);
  const departments = [
    ...new Set([...input.requiredDepartments, ...input.runs.map((r) => r.department)]),
  ].sort(stableOrder);
  const rows = departments.map((department) => {
    const own = input.runs
      .filter((r) => r.department === department)
      .sort((a, b) => a.repetition - b.repetition);
    const runs = own.map((r) => applyD4Run({ ...r, focus }));
    const distinct = new Set(own.map((r) => r.repetition));
    const complete =
      own.length === PERSONA_REPETITIONS &&
      distinct.size === PERSONA_REPETITIONS &&
      own.every(
        (r) =>
          Number.isInteger(r.repetition) &&
          r.repetition >= 1 &&
          r.repetition <= PERSONA_REPETITIONS,
      );
    const measured = runs.filter((r) => r.gates[0]?.status === "pass").length;
    const repeated = {
      id: "execution.repeated",
      status: (complete && measured === PERSONA_REPETITIONS ? "pass" : "not_run") as D4GateStatus,
      direction: "minimum" as const,
      bar: PERSONA_REPETITIONS,
      value: measured,
      ...(complete && measured === PERSONA_REPETITIONS
        ? {}
        : {
            reason: !own.length
              ? "department_not_run"
              : complete
                ? "runs_not_measured"
                : "wrong_repetitions",
          }),
    };
    const gates = [repeated, ...D4_GATE_IDS.map((id) => acrossRuns(id, runs))];
    return {
      department,
      required: input.requiredDepartments.includes(department),
      automatedOutcome: outcomeOf(gates.map((g) => g.status)),
      gates,
      runs,
    };
  });
  const outcomes = rows.map((r) => r.automatedOutcome);
  const batchOutcome = (values: readonly D4Outcome[]): D4Outcome =>
    values.includes("failed")
      ? "failed"
      : !values.length || values.includes("blocked")
        ? "blocked"
        : "awaiting_manual_review";
  return {
    version: INTERVIEW_D4_VERSION,
    rules:
      "apps/server/notes/offline-interview-workflow-scoring.md: every gate binds, the KPI, report and field gates too; completeness gates bind only in the focus" as const,
    grade: "none" as const,
    interpretation:
      "Independent gates without weights. A failed gate fails; a not_run, unavailable or missing gate blocks; a completeness gate outside the focus is informational and never fails; passing automated gates still await the manual Freitext padding review and are no acceptance of the interview." as const,
    focus,
    completenessPopulations: d4CompletenessPopulations(focus),
    automatedOutcome: batchOutcome(outcomes),
    expectedRuns: departments.length * PERSONA_REPETITIONS,
    observedRuns: input.runs.length,
    departments: rows,
    manual: D4_MANUAL_FLAGS,
  };
}
export type D4Evaluation = ReturnType<typeof applyD4>;
