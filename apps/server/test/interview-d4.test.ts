import { INTERVIEW_FOCUS_AREAS } from "@c4visual/api-contract";
import { generateBpmn, parseBpmnFiles } from "@c4visual/bpmn";
import { compile } from "@c4visual/engine";
import type { InterviewOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  applyD4,
  applyD4Run,
  D4_FOCUS_COMPLETENESS,
  D4_GATE_IDS,
  D4_GENERAL_COMPLETENESS,
  D4_KPI_CATEGORIES,
  d4CompletenessPopulations,
  INTERVIEW_D4_VERSION,
} from "../src/ai/eval/interview-d4.ts";
import { type ScoringPopulation, scoreInterview } from "../src/ai/eval/interview-score.ts";
import {
  bpmnCheck,
  INTERVIEW_WORKFLOW_VERSION,
  type InterviewWorkflowReport,
  type WorkflowCheck,
} from "../src/ai/eval/interview-workflow.ts";
import { PERSONA_HELP } from "../src/ai/eval/persona-cli.ts";
import { PERSONA_COST_NOTICE } from "../src/ai/eval/persona-options.ts";
import type { PersonaRun } from "../src/ai/eval/persona-report.ts";

// Real compiled populations, synthetic workflow checks: the evaluator reads retained reports only.
const PATH = "departments/sales/processes/fulfil.bpmn";
const DSL = `department sales "Sales" {
 role clerk "Clerk" { count 2 uses crm "Capture orders" }
 role lead "Lead" { count 1 }
 process fulfil "Fulfil order" {
  step A "Receive" { role clerk system crm }
  step B "Deliver" { role clerk manual }
 }
}`;
const BPMN_DSL = DSL.replace(
  'process fulfil "Fulfil order" {',
  'process fulfil "Fulfil order" { bpmn "processes/fulfil.bpmn" lane Lane { role clerk }',
)
  .replace('step A "Receive" { role clerk', 'step A "Receive" {')
  .replace('step B "Deliver" { role clerk', 'step B "Deliver" {');
const XML = (() => {
  const result = generateBpmn({
    id: "fulfil",
    name: "Fulfil order",
    department: "org:sales",
    pool: { id: "Pool" },
    lanes: [{ id: "Lane", name: "Clerk", performer: "role:sales.clerk" }],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane" },
      { id: "A", kind: "task", name: "Receive", lane: "Lane" },
      { id: "B", kind: "task", name: "Deliver", lane: "Lane", links: { manual: true } },
      { id: "End", kind: "noneEnd", lane: "Lane" },
    ],
    flows: [
      { id: "f0", source: "Start", target: "A" },
      { id: "f1", source: "A", target: "B" },
      { id: "f2", source: "B", target: "End" },
    ],
    openPoints: [],
  });
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.xml;
})();
async function population(dsl: string, xml?: string): Promise<ScoringPopulation> {
  const files = new Map([
    ["c4visual.json", '{"dslVersion":"0"}'],
    ["catalog/base.c4v", 'company demo "Demo" {} system crm "CRM" { owner sales }'],
    ["departments/sales/sales.c4v", dsl],
  ]);
  if (xml) files.set(PATH, xml);
  const compiled = await compile(files);
  expect(compiled.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return { compiled, ...(xml ? { bpmn: await parseBpmnFiles(files, [PATH]) } : {}) };
}
let golden: ScoringPopulation, partial: ScoringPopulation, bpmn: ScoringPopulation;
beforeAll(async () => {
  [golden, partial, bpmn] = await Promise.all([
    population(DSL),
    population(DSL.replace(' role lead "Lead" { count 1 }', "")),
    population(BPMN_DSL, XML),
  ]);
});
const verified: WorkflowCheck = { status: "verified" };
type CheckName = keyof InterviewWorkflowReport["checks"];
function workflow(
  expected: ScoringPopulation,
  actual: ScoringPopulation,
  checks: Partial<Record<CheckName, WorkflowCheck>> = {},
  operations: readonly InterviewOperation[] = [],
): InterviewWorkflowReport {
  const { integration: _unrun, ...scoring } = scoreInterview({
    department: "org:sales",
    expected,
    actual,
    activeOperations: operations,
  });
  // The raw BPMN check as the evaluator computes it, unless a case overrides it.
  const bpmnRaw = bpmnCheck({
    department: "org:sales",
    expected: expected.compiled,
    actual: actual.compiled,
    actualBpmn: actual.bpmn ?? new Map(),
    matches: scoring.matching.elements.matches,
  });
  return {
    version: INTERVIEW_WORKFLOW_VERSION,
    interviewId: "00000000-0000-4000-8000-000000000001",
    department: "org:sales",
    status: "measured",
    checks: {
      association: verified,
      retainedEvidence: verified,
      initialContent: verified,
      workerReplay: verified,
      ownership: verified,
      initialGate: { status: "verified", evidence: { introducedErrors: [] } },
      bpmn: bpmnRaw,
      mergeSimulation: verified,
      findingsParityAfterMerge: verified,
      refsUnchanged: verified,
      ...checks,
    },
    scoring,
    d4: "applied_by_interview_d4",
    realModelQuality: "not_run",
  };
}
const run = (
  repetition: number,
  report?: InterviewWorkflowReport,
  state: PersonaRun["state"] = "measured",
): PersonaRun => ({
  department: "org:sales",
  repetition,
  state,
  ...(report ? { workflow: report } : {}),
  turns: 1,
  recoveries: 0,
  promptHashes: [],
  resolvedModels: [],
});
const three = (report: () => InterviewWorkflowReport) => [1, 2, 3].map((n) => run(n, report()));
const gateOf = (gates: readonly { id: string }[], id: string) => {
  const found = gates.find((g) => g.id === id);
  if (!found) throw new Error(`Missing gate ${id}`);
  return found;
};

describe("applyD4 (interview-d4/11)", () => {
  test("the scripted partial result (roles recall 0.5) fails the gates although every run was measured", () => {
    const d4 = applyD4({
      runs: three(() => workflow(golden, partial)),
      requiredDepartments: ["org:sales"],
    });
    expect(d4).toMatchObject({ version: INTERVIEW_D4_VERSION, grade: "none" });
    expect(d4.automatedOutcome).toBe("failed");
    expect(d4).not.toHaveProperty("passed");
    const department = d4.departments[0];
    if (!department) throw new Error("Missing department");
    expect(gateOf(department.gates, "execution.repeated")).toMatchObject({
      status: "pass",
      value: 3,
    });
    expect(gateOf(department.gates, "fidelity.roles.recall")).toMatchObject({
      status: "fail",
      direction: "minimum",
      bar: 0.9,
      value: 0.5,
      observedRuns: 3,
    });
    expect(gateOf(department.gates, "fidelity.roles.f1")).toMatchObject({ status: "fail" });
    // Precision is fine and an empty population is not an invented 100%.
    expect(gateOf(department.gates, "claims.roles.falsePositives")).toMatchObject({
      status: "pass",
      value: 0,
    });
    expect(gateOf(department.gates, "fidelity.localSystems.recall")).toMatchObject({
      status: "not_applicable",
      value: null,
    });
    expect(gateOf(department.gates, "bpmn.coverage")).toMatchObject({ status: "not_applicable" });
    expect(department.runs.map((r) => r.automatedOutcome)).toEqual(Array(3).fill("failed"));
  });

  test("a faithful result passes every automated gate and still awaits the manual padding review", () => {
    const d4 = applyD4({
      runs: three(() => workflow(golden, golden)),
      requiredDepartments: ["org:sales"],
    });
    expect(d4.automatedOutcome).toBe("awaiting_manual_review");
    expect(d4.manual).toEqual([
      expect.objectContaining({ id: "freeText.paddingReview", status: "manual_review_required" }),
    ]);
    const department = d4.departments[0];
    expect(department?.gates.filter((g) => g.status === "fail" || g.status === "not_run")).toEqual(
      [],
    );
    expect(department?.gates.map((g) => g.id)).toEqual(["execution.repeated", ...D4_GATE_IDS]);
    expect(JSON.stringify(d4)).not.toMatch(/"(passed|score|grade)":(true|\d)/);
  });

  test("a not_run, unavailable or stopped run blocks, and a missing required department blocks", () => {
    const replay = applyD4Run(
      run(1, workflow(golden, golden, { workerReplay: { status: "unavailable", reason: "x" } })),
    );
    expect(replay.automatedOutcome).toBe("blocked");
    expect(gateOf(replay.gates, "provenance.workerReplay")).toMatchObject({ status: "not_run" });
    const parity = applyD4Run(
      run(
        1,
        workflow(golden, golden, {
          findingsParityAfterMerge: {
            status: "not_run",
            reason: "prerequisite_unavailable",
          },
        }),
      ),
    );
    expect(gateOf(parity.gates, "merge.findingsParity")).toMatchObject({ status: "not_run" });
    // An interview-workflow/1 report's raw checks followed other rules: it is not evaluated.
    const older = applyD4Run(
      run(1, { ...workflow(golden, golden), version: "interview-workflow/1" } as never),
    );
    expect(older.automatedOutcome).toBe("blocked");
    expect(gateOf(older.gates, "bpmn.coverage")).toMatchObject({
      status: "not_run",
      reason: "unsupported_workflow_version:interview-workflow/1",
    });
    // interview-score/3 compared literal claims with their line breaks: not evaluated.
    const current = workflow(golden, golden);
    const olderScoring = applyD4Run(
      run(1, {
        ...current,
        scoring: { ...current.scoring, version: "interview-score/3" },
      } as never),
    );
    expect(olderScoring.automatedOutcome).toBe("blocked");
    expect(gateOf(olderScoring.gates, "claims.processes.falsePositives")).toMatchObject({
      status: "not_run",
      reason: "unsupported_scoring_version:interview-score/3",
    });
    // interview-score/4 scored a department lane (an unknown performer) as a performer.
    const before = applyD4Run(
      run(1, {
        ...current,
        scoring: { ...current.scoring, version: "interview-score/4" },
      } as never),
    );
    expect(gateOf(before.gates, "fidelity.lanePerformers.recall")).toMatchObject({
      status: "not_run",
      reason: "unsupported_scoring_version:interview-score/4",
    });
    const stopped = applyD4({
      runs: [
        run(1, workflow(golden, golden)),
        run(2, workflow(golden, golden)),
        run(3, undefined, "stopped"),
      ],
      requiredDepartments: ["org:sales"],
    });
    expect(stopped.automatedOutcome).toBe("blocked");
    expect(gateOf(stopped.departments[0]?.gates ?? [], "execution.repeated")).toMatchObject({
      status: "not_run",
      value: 2,
      reason: "runs_not_measured",
    });
    const missing = applyD4({
      runs: three(() => workflow(golden, golden)),
      requiredDepartments: ["org:sales", "org:it"],
    });
    expect(missing.automatedOutcome).toBe("blocked");
    expect(missing.departments.find((d) => d.department === "org:it")).toMatchObject({
      required: true,
      automatedOutcome: "blocked",
      gates: expect.arrayContaining([
        expect.objectContaining({ id: "execution.repeated", reason: "department_not_run" }),
      ]),
    });
  });

  test("introduced errors and out-of-scope writes fail, with the adverse maximum across runs", () => {
    const failing = workflow(golden, golden, {
      initialGate: {
        status: "failed",
        reason: "introduced_errors",
        evidence: { introducedErrors: [{ code: "C4V-REF-001" }, { code: "C4V-REF-001" }] },
      },
      ownership: { status: "failed", reason: "out_of_scope_paths" },
    });
    const d4 = applyD4({
      runs: [run(1, workflow(golden, golden)), run(2, failing), run(3, workflow(golden, golden))],
      requiredDepartments: ["org:sales"],
    });
    expect(d4.automatedOutcome).toBe("failed");
    expect(gateOf(d4.departments[0]?.gates ?? [], "errors.introduced")).toMatchObject({
      status: "fail",
      direction: "maximum",
      value: 2,
      runs: [
        { repetition: 1, status: "pass", value: 0 },
        { repetition: 2, status: "fail", value: 2 },
        { repetition: 3, status: "pass", value: 0 },
      ],
    });
    expect(gateOf(d4.departments[0]?.gates ?? [], "scope.ownership")).toMatchObject({
      status: "fail",
    });
    // The verdict comes from the check: a verified gate with listed errors is inconsistent, not a fail.
    const inconsistent = applyD4Run(
      run(
        1,
        workflow(golden, golden, {
          initialGate: { status: "verified", evidence: { introducedErrors: [{}] } },
        }),
      ),
    );
    expect(gateOf(inconsistent.gates, "errors.introduced")).toMatchObject({
      status: "not_run",
      value: 1,
      reason: "gate_evidence_inconsistent",
    });
  });

  test("Sales: an expected BPMN process produced DSL-only fails the BPMN gate from checks.bpmn", () => {
    const report = workflow(bpmn, golden);
    expect(report.checks.bpmn).toMatchObject({
      status: "failed",
      reason: "missing_or_incomplete_bpmn",
      evidence: { dslOnly: ["process:fulfil"], missing: ["process:fulfil"], coverage: [] },
    });
    const omitted = applyD4Run(run(1, report));
    expect(gateOf(omitted.gates, "bpmn.coverage")).toMatchObject({
      status: "fail",
      value: null,
      reason: "missing_or_incomplete_bpmn:process:fulfil",
    });
    expect(omitted.automatedOutcome).toBe("failed");
    const covered = applyD4Run(run(1, workflow(bpmn, bpmn)));
    expect(gateOf(covered.gates, "bpmn.coverage")).toMatchObject({ status: "pass", value: 1 });
    expect(gateOf(covered.gates, "structure.measurable")).toMatchObject({ status: "pass" });
  });

  test("the BPMN gate never derives a verdict that checks.bpmn states differently", () => {
    const gateFor = (check: WorkflowCheck) =>
      gateOf(applyD4Run(run(1, workflow(bpmn, golden, { bpmn: check }))).gates, "bpmn.coverage");
    // checks.bpmn is the single source: its statuses map one to one, whatever the scorer saw.
    expect(gateFor({ status: "not_run", reason: "no_referenced_bpmn" })).toMatchObject({
      status: "not_applicable",
      reason: "no_referenced_bpmn",
    });
    expect(gateFor({ status: "not_run", reason: "prerequisite_unavailable" })).toMatchObject({
      status: "not_run",
      reason: "prerequisite_unavailable",
    });
    expect(gateFor({ status: "unavailable" })).toMatchObject({ status: "not_run" });
    // A verified check without its coverage evidence is no coverage proof.
    expect(gateFor(verified)).toMatchObject({
      status: "not_run",
      reason: "coverage_evidence_missing",
    });
    const full = workflow(bpmn, bpmn).checks.bpmn;
    expect(gateFor(full)).toMatchObject({ status: "pass", value: 1 });
    // Coverage comes from evidence.coverage: a partial covered process gives its ratio.
    expect(
      gateFor({
        status: "failed",
        reason: "missing_or_incomplete_bpmn",
        evidence: {
          missing: ["process:fulfil"],
          coverage: [{ process: "process:fulfil", total: 4, mapped: ["A"], unmapped: ["B"] }],
        },
      }),
    ).toMatchObject({
      status: "fail",
      value: 0.25,
      reason: "missing_or_incomplete_bpmn:process:fulfil",
    });
  });

  test("unsupported or unparsed flows leave structure unmeasured, which blocks", () => {
    const unparsed = applyD4Run(run(1, workflow(bpmn, { compiled: bpmn.compiled })));
    expect(gateOf(unparsed.gates, "structure.measurable")).toMatchObject({
      status: "not_run",
      reason: "actual:process:fulfil:not_supplied",
    });
    expect(unparsed.automatedOutcome).not.toBe("awaiting_manual_review");
  });

  test("Freitext share above 0.10 fails, with the maximum across runs", () => {
    const text: InterviewOperation[] = [
      { op: "addRole", department: "org:sales", id: "clerk", name: "Clerk" },
      {
        op: "writeDepartmentText",
        mode: "append",
        path: "departments/sales/sales.c4v",
        text: "// note",
      },
    ];
    const d4 = applyD4({
      runs: [
        run(1, workflow(golden, golden)),
        run(2, workflow(golden, golden, {}, text)),
        run(3, workflow(golden, golden, {}, text.slice(0, 1))),
      ],
      requiredDepartments: ["org:sales"],
    });
    expect(gateOf(d4.departments[0]?.gates ?? [], "freeText.share")).toMatchObject({
      status: "fail",
      direction: "maximum",
      bar: 0.1,
      value: 0.5,
      observedRuns: 2,
    });
    expect(d4.automatedOutcome).toBe("failed");
  });

  test("the CLI notice is current and the help states what each exit code means", () => {
    // The live quality evidence was measured (notes/interview-quality-evidence.md).
    expect(PERSONA_COST_NOTICE).toContain(
      "Quality gates in force; this run measures its own live quality.",
    );
    expect(PERSONA_COST_NOTICE).not.toContain("pending");
    expect(PERSONA_COST_NOTICE).not.toContain("not measured");
    expect(PERSONA_HELP).toContain("0 = every requested measurement finished and every automated");
    expect(PERSONA_HELP).toContain(
      "1 = measurements finished but a quality gate failed or is not_run",
    );
    expect(PERSONA_HELP).toContain("a --department subset is always blocked and exits 1");
  });
});

describe("the KPI, report and field gates (interview-d4/8; in their focus since /9)", () => {
  // The quality gates: binding gates like the others, deciding
  // automatedOutcome and the CLI's exit code.
  const KPI = DSL.replace(
    ' role lead "Lead" { count 1 }',
    ` role lead "Lead" { count 1 }
 measure intake "Order intake" { description "Orders entered in the month." unit "EUR" target "1 M EUR" }
 report monthly "Monthly report" { system crm measures intake recipients lead trigger schedule "monthly" }`,
  );
  const INVENTED = KPI.replace(
    " report monthly",
    ` measure backlog "Order backlog" { description "Open orders at month end." unit "EUR" }
 report monthly`,
  );
  let kpiGolden: ScoringPopulation,
    wrongTarget: ScoringPopulation,
    invented: ScoringPopulation,
    noReport: ScoringPopulation;
  beforeAll(async () => {
    [kpiGolden, wrongTarget, invented, noReport] = await Promise.all([
      population(KPI),
      population(KPI.replace('target "1 M EUR"', 'target "2 M EUR"')),
      population(INVENTED),
      population(KPI.replace(/\n report monthly[^\n]*/, "")),
    ]);
  });
  const KPI_FOCUS = ["kpis-and-reports"] as const;
  const KPI_GATE_IDS = ["measures", "reports", "fields"].flatMap((c) => [
    `claims.${c}.falsePositives`,
    `claims.${c}.precision`,
    `fidelity.${c}.recall`,
    `fidelity.${c}.f1`,
  ]);

  test("the twelve gates are approved gates; a faithful KPI draft passes, an empty population is not applicable", () => {
    expect(D4_KPI_CATEGORIES).toEqual(["measures", "reports", "fields"]);
    for (const id of KPI_GATE_IDS) expect(D4_GATE_IDS).toContain(id);
    const d4 = applyD4({
      runs: three(() => workflow(kpiGolden, kpiGolden)),
      requiredDepartments: ["org:sales"],
      focus: KPI_FOCUS,
    });
    expect(d4.automatedOutcome).toBe("awaiting_manual_review");
    expect(d4).not.toHaveProperty("proposed");
    const department = d4.departments[0];
    expect(department).not.toHaveProperty("proposed");
    expect(gateOf(department?.gates ?? [], "fidelity.measures.recall")).toMatchObject({
      status: "pass",
      bar: 0.9,
      value: 1,
      observedRuns: 3,
    });
    expect(gateOf(department?.gates ?? [], "claims.reports.precision")).toMatchObject({
      status: "pass",
      value: 1,
    });
    // The department describes no field on either side: not applicable, never an invented 100%.
    for (const id of KPI_GATE_IDS.filter((g) => g.includes(".fields.")))
      expect(gateOf(department?.gates ?? [], id)).toMatchObject({
        status: "not_applicable",
        value: null,
      });
    // A department without KPIs, reports or fields: all twelve gates are not applicable.
    const none = applyD4Run(run(1, workflow(golden, golden)));
    expect(none.automatedOutcome).toBe("awaiting_manual_review");
    for (const id of KPI_GATE_IDS)
      expect(gateOf(none.gates, id)).toMatchObject({ status: "not_applicable", reason: "empty" });
  });

  test("a scripted focus run that invents a KPI fails on claims.measures.falsePositives", () => {
    const d4 = applyD4({
      runs: three(() => workflow(kpiGolden, invented)),
      requiredDepartments: ["org:sales"],
      focus: KPI_FOCUS,
    });
    expect(d4.automatedOutcome).toBe("failed");
    const department = d4.departments[0];
    expect(department?.automatedOutcome).toBe("failed");
    expect(department?.gates.filter((g) => g.status === "fail").map((g) => g.id)).toEqual([
      "claims.measures.falsePositives",
      "claims.measures.precision",
      "fidelity.measures.f1",
    ]);
    expect(gateOf(department?.gates ?? [], "claims.measures.falsePositives")).toMatchObject({
      status: "fail",
      direction: "maximum",
      bar: 0,
      value: 1,
      observedRuns: 3,
    });
    // The golden KPI is still there: recall holds.
    expect(gateOf(department?.gates ?? [], "fidelity.measures.recall")).toMatchObject({
      status: "pass",
      value: 1,
    });
  });

  test("a scripted focus run that misses a report fails on fidelity.reports.recall", () => {
    const evaluated = applyD4Run({ ...run(1, workflow(kpiGolden, noReport)), focus: KPI_FOCUS });
    expect(evaluated.automatedOutcome).toBe("failed");
    expect(evaluated.gates.filter((g) => g.status === "fail").map((g) => g.id)).toEqual([
      "fidelity.reports.recall",
      "fidelity.reports.f1",
    ]);
    expect(gateOf(evaluated.gates, "fidelity.reports.recall")).toMatchObject({
      status: "fail",
      direction: "minimum",
      bar: 0.9,
      value: 0,
    });
    // No drafted report: precision has no denominator, so it is not applicable, not a pass.
    expect(gateOf(evaluated.gates, "claims.reports.precision")).toMatchObject({
      status: "not_applicable",
      reason: "no_actual_claims",
    });
  });

  test("a wrong KPI target fails on the KPI gates in their focus", () => {
    const d4 = applyD4({
      runs: three(() => workflow(kpiGolden, wrongTarget)),
      requiredDepartments: ["org:sales"],
      focus: KPI_FOCUS,
    });
    expect(d4.automatedOutcome).toBe("failed");
    const department = d4.departments[0];
    expect(gateOf(department?.gates ?? [], "claims.measures.falsePositives")).toMatchObject({
      status: "fail",
      value: 1,
    });
    expect(gateOf(department?.gates ?? [], "fidelity.measures.recall")).toMatchObject({
      status: "fail",
      value: 0,
    });
    expect(gateOf(department?.gates ?? [], "claims.reports.precision")).toMatchObject({
      status: "pass",
      value: 1,
    });
  });

  test("older scoring blocks every gate, the KPI gates included", () => {
    const report = workflow(kpiGolden, kpiGolden);
    const older = {
      ...report,
      scoring: { ...report.scoring, version: "interview-score/5" },
    } as unknown as InterviewWorkflowReport;
    const evaluated = applyD4Run(run(1, older));
    expect(evaluated.automatedOutcome).toBe("blocked");
    for (const id of KPI_GATE_IDS)
      expect(gateOf(evaluated.gates, id)).toMatchObject({
        status: "not_run",
        reason: "unsupported_scoring_version:interview-score/5",
      });
  });
});

describe("completeness gates bind only in the interview's focus (interview-d4/9)", () => {
  // The quality gates: the claims gates bind
  // everywhere; recall, F1 and structure misses bind only in the populations of the run's focus.
  const KPI = DSL.replace(
    ' role lead "Lead" { count 1 }',
    ` role lead "Lead" { count 1 }
 measure intake "Order intake" { description "Orders entered in the month." unit "EUR" target "1 M EUR" }
 report monthly "Monthly report" { system crm measures intake recipients lead trigger schedule "monthly" }`,
  );
  const STEP_B = '  step B "Deliver" { role clerk manual }';
  let kpiGolden: ScoringPopulation, missedStep: ScoringPopulation, inventedStep: ScoringPopulation;
  beforeAll(async () => {
    [kpiGolden, missedStep, inventedStep] = await Promise.all([
      population(KPI),
      population(KPI.replace(`\n${STEP_B}`, "")),
      population(KPI.replace(STEP_B, `${STEP_B}\n  step C "Invoice" { role clerk manual }`)),
    ]);
  });
  const failing = (gates: readonly { id: string; status: string }[]) =>
    gates.filter((g) => g.status === "fail").map((g) => g.id);

  test("the map: each focus area binds its populations, the general interview all but KPIs, reports and fields", () => {
    expect(D4_FOCUS_COMPLETENESS).toEqual({
      "process-review": [
        "processes",
        "steps",
        "links",
        "lanePerformers",
        "order",
        "branches",
        "gatewayTypes",
        "branchLabels",
      ],
      "master-data": ["maintenance"],
      systems: ["usages"],
      "tools-and-spreadsheets": ["localSystems", "localInterfaces"],
      "roles-and-people": ["roles", "lanePerformers"],
      capabilities: [],
      "kpis-and-reports": ["measures", "reports", "fields"],
      "value-stream": ["stages", "followUps"],
    });
    expect(Object.keys(D4_FOCUS_COMPLETENESS)).toEqual([...INTERVIEW_FOCUS_AREAS]);
    expect(D4_GENERAL_COMPLETENESS).toEqual([
      "roles",
      "usages",
      "localSystems",
      "localInterfaces",
      "maintenance",
      "processes",
      "steps",
      "links",
      "lanePerformers",
      "order",
      "branches",
      "gatewayTypes",
      "branchLabels",
    ]);
    expect(d4CompletenessPopulations([])).toEqual(D4_GENERAL_COMPLETENESS);
    expect(d4CompletenessPopulations(["capabilities"])).toEqual([]);
    // Several areas bind their union, in the stable population order.
    expect(d4CompletenessPopulations(["kpis-and-reports", "roles-and-people"])).toEqual([
      "roles",
      "lanePerformers",
      "measures",
      "reports",
      "fields",
    ]);
  });

  test("a scripted focus run that misses process steps but invents nothing passes the gates", () => {
    const d4 = applyD4({
      runs: three(() => workflow(kpiGolden, missedStep)),
      requiredDepartments: ["org:sales"],
      focus: ["kpis-and-reports"],
    });
    expect(d4).toMatchObject({
      version: INTERVIEW_D4_VERSION,
      focus: ["kpis-and-reports"],
      completenessPopulations: ["measures", "reports", "fields"],
      automatedOutcome: "awaiting_manual_review",
    });
    const department = d4.departments[0];
    expect(failing(department?.gates ?? [])).toEqual([]);
    expect(department?.runs.map((r) => r.focus)).toEqual(Array(3).fill(["kpis-and-reports"]));
    // The missed step stays visible as information, with its value and bar.
    for (const id of [
      "fidelity.steps.recall",
      "fidelity.steps.f1",
      "fidelity.lanePerformers.recall",
      "structure.order.falseNegatives",
    ])
      expect(gateOf(department?.gates ?? [], id)).toMatchObject({ status: "informational" });
    expect(gateOf(department?.runs[0]?.gates ?? [], "fidelity.steps.recall")).toMatchObject({
      status: "informational",
      direction: "minimum",
      bar: 0.9,
      value: 0.5,
      reason: "outside_focus",
    });
    // In the focus the KPI and report gates bind and pass.
    expect(gateOf(department?.gates ?? [], "fidelity.measures.recall")).toMatchObject({
      status: "pass",
      value: 1,
    });
    // The same runs in a focus that covers the process, or without a focus, fail on the miss.
    for (const scope of [["process-review", "kpis-and-reports"] as const, undefined]) {
      const bound = applyD4({
        runs: three(() => workflow(kpiGolden, missedStep)),
        requiredDepartments: ["org:sales"],
        ...(scope ? { focus: scope } : {}),
      });
      expect(bound.automatedOutcome).toBe("failed");
      expect(gateOf(bound.departments[0]?.gates ?? [], "fidelity.steps.recall")).toMatchObject({
        status: "fail",
        value: 0.5,
      });
    }
  });

  test("a scripted focus run that invents a step fails on the claims gates", () => {
    const evaluated = applyD4Run({
      ...run(1, workflow(kpiGolden, inventedStep)),
      focus: ["kpis-and-reports"],
    });
    expect(evaluated.automatedOutcome).toBe("failed");
    const failed = failing(evaluated.gates);
    expect(failed).toEqual(expect.arrayContaining(["claims.steps.falsePositives"]));
    expect(failed.every((id) => id.startsWith("claims."))).toBe(true);
    expect(gateOf(evaluated.gates, "claims.steps.falsePositives")).toMatchObject({
      status: "fail",
      value: 1,
    });
    // F1 counts the invented step too, but outside the focus it only informs.
    expect(gateOf(evaluated.gates, "fidelity.steps.f1")).toMatchObject({
      status: "informational",
      reason: "outside_focus",
    });
  });

  test("a scripted run without focus does not fail the KPI, report and field completeness gates", () => {
    const d4 = applyD4({
      runs: three(() => workflow(kpiGolden, golden)),
      requiredDepartments: ["org:sales"],
    });
    expect(d4).toMatchObject({
      focus: [],
      completenessPopulations: [...D4_GENERAL_COMPLETENESS],
      automatedOutcome: "awaiting_manual_review",
    });
    const gates = d4.departments[0]?.gates ?? [];
    expect(failing(gates)).toEqual([]);
    for (const id of [
      "fidelity.measures.recall",
      "fidelity.measures.f1",
      "fidelity.reports.recall",
      "fidelity.reports.f1",
    ])
      expect(gateOf(gates, id)).toMatchObject({ status: "informational", value: 0 });
    // An empty population stays not applicable, also outside the focus.
    expect(gateOf(gates, "fidelity.fields.recall")).toMatchObject({
      status: "not_applicable",
      value: null,
    });
    // The process populations bind without a focus and pass here.
    expect(gateOf(gates, "fidelity.steps.recall")).toMatchObject({ status: "pass", value: 1 });
  });

  test("a scripted run without focus still fails an invented KPI", () => {
    const evaluated = applyD4Run(run(1, workflow(golden, kpiGolden)));
    expect(evaluated).toMatchObject({ focus: [], automatedOutcome: "failed" });
    expect(failing(evaluated.gates)).toEqual([
      "claims.measures.falsePositives",
      "claims.measures.precision",
      "claims.reports.falsePositives",
      "claims.reports.precision",
    ]);
    expect(gateOf(evaluated.gates, "fidelity.measures.f1")).toMatchObject({
      status: "informational",
      value: 0,
      reason: "outside_focus",
    });
  });

  test("an unmeasured run still blocks every gate, in or outside the focus", () => {
    const stopped = applyD4Run({ ...run(1, undefined, "stopped"), focus: ["kpis-and-reports"] });
    expect(stopped.automatedOutcome).toBe("blocked");
    expect(gateOf(stopped.gates, "fidelity.steps.recall")).toMatchObject({ status: "not_run" });
  });
});
