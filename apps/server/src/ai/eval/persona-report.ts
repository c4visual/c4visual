import type { AiSettings } from "@c4visual/api-contract";
import type { InterviewSessionOpenPoint } from "../session-types.ts";
import { ALL_SCORE_CATEGORIES } from "./interview-score.ts";
import type { InterviewWorkflowReport } from "./interview-workflow.ts";
import type { PersonaModelCall } from "./persona-calls.ts";
import {
  PERSONA_BASELINE_VERSIONS,
  PERSONA_REPETITIONS,
  PERSONA_REPORT_VERSION,
} from "./persona-options.ts";
import type { workflowAccounting } from "./workflow-accounting.ts";

export interface PersonaRun {
  readonly department: string;
  readonly repetition: number;
  readonly state: "measured" | "stopped" | "not_run";
  readonly reason?: string;
  readonly workflow?: InterviewWorkflowReport;
  readonly accounting?: Awaited<ReturnType<typeof workflowAccounting>>;
  readonly turns: number;
  readonly completedTurns?: number;
  readonly draftOpenPoints?: readonly InterviewSessionOpenPoint[];
  readonly appliedSettings?: AiSettings;
  readonly recoveries: number;
  readonly promptHashes: readonly string[];
  /** Tool names and refusal codes per model call; absent for a run that never started. */
  readonly modelCalls?: readonly PersonaModelCall[];
  readonly resolvedModels: readonly string[];
  readonly usage?: {
    readonly chargedTokens: string;
    readonly reservedTokens: string;
    readonly unknownCalls: number;
    readonly callsWithoutKnownUsage: number;
    readonly completeUsage: boolean;
  };
}
/** Null is mathematically undefined/unavailable, not an invented zero or a passing percentage. */
export function metricStatistics(
  values: readonly (number | null)[],
  expectedRuns = PERSONA_REPETITIONS,
) {
  if (values.length !== expectedRuns) throw new Error("Wrong metric repetition count");
  const present = values.filter((x): x is number => x !== null);
  if (present.some((x) => !Number.isFinite(x))) throw new Error("Invalid evaluation metric");
  const minimum = present.length ? Math.min(...present) : null,
    maximum = present.length ? Math.max(...present) : null;
  return {
    expectedRuns,
    observedRuns: present.length,
    undefinedOrUnavailableRuns: expectedRuns - present.length,
    mean: present.length ? present.reduce((a, b) => a + b, 0) / present.length : null,
    minimum,
    maximum,
    spread: minimum === null || maximum === null ? null : maximum - minimum,
    complete: present.length === expectedRuns,
  };
}
export function summarizePersonaRuns(runs: readonly PersonaRun[]) {
  const departments = [...new Set(runs.map((r) => r.department))].sort();
  return {
    version: PERSONA_REPORT_VERSION,
    minimumBasis:
      "Arithmetic minimum of observed values for EACH metric; no weighted worst-run selection. Undefined and failed runs remain visible/unavailable, never zero or passing." as const,
    departments: departments.map((department) => {
      const repeated = runs
        .filter((r) => r.department === department)
        .sort((a, b) => a.repetition - b.repetition);
      if (
        repeated.length !== PERSONA_REPETITIONS ||
        new Set(repeated.map((r) => r.repetition)).size !== PERSONA_REPETITIONS ||
        repeated.some(
          (r) =>
            !Number.isInteger(r.repetition) ||
            r.repetition < 1 ||
            r.repetition > PERSONA_REPETITIONS,
        )
      )
        throw new Error("Expected exactly three distinct runs per persona");
      const scores = (
        category: (typeof ALL_SCORE_CATEGORIES)[number],
        metric: "tp" | "fp" | "fn" | "precision" | "recall" | "f1",
        identity = false,
      ) =>
        metricStatistics(
          repeated.map((r) => {
            if (r.state !== "measured" || !r.workflow?.scoring) return null;
            const population = identity
              ? r.workflow.scoring.identityCoverage[category]
              : r.workflow.scoring.categories[category];
            return population?.[metric] ?? null;
          }),
        );
      const metrics = ["tp", "fp", "fn", "precision", "recall", "f1"] as const;
      const summary = (identity = false) =>
        Object.fromEntries(
          ALL_SCORE_CATEGORIES.filter(
            (c) =>
              !identity ||
              [
                "roles",
                "localSystems",
                "localInterfaces",
                "processes",
                "steps",
                "measures",
                "reports",
              ].includes(c),
          ).map((c) => [c, Object.fromEntries(metrics.map((m) => [m, scores(c, m, identity)]))]),
        );
      const charged = repeated.flatMap((r) => (r.usage ? [BigInt(r.usage.chargedTokens)] : []));
      const orderedCharged = [...charged].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const minimumCharge = orderedCharged[0] ?? null,
        maximumCharge = orderedCharged.at(-1) ?? null;
      return {
        department,
        runs: repeated,
        allRunsMeasured: repeated.every((r) => r.state === "measured"),
        categories: summary(),
        identityCoverage: summary(true),
        findingsParity: repeated.map((r) => ({
          repetition: r.repetition,
          status: r.workflow?.checks.findingsParityAfterMerge.status ?? "not_run",
          // A parity reached through aliased foreign references or remapped step-id
          // params stays visible here.
          aliasedForeignReferences: disclosedCount(
            r.workflow?.checks.findingsParityAfterMerge,
            "aliasedForeignReferences",
          ),
          remappedStepParams: disclosedCount(
            r.workflow?.checks.findingsParityAfterMerge,
            "remappedStepParams",
          ),
          // The findings about the department's KPIs and reports left out.
          leftOutKpiFindings: disclosedCount(
            r.workflow?.checks.findingsParityAfterMerge,
            "leftOutKpiFindings",
          ),
        })),
        chargedTokens: {
          observedRuns: charged.length,
          sum: charged.length ? charged.reduce((n, x) => n + x, 0n).toString() : null,
          minimum: minimumCharge?.toString() ?? null,
          maximum: maximumCharge?.toString() ?? null,
          spread:
            minimumCharge === null || maximumCharge === null
              ? null
              : (maximumCharge - minimumCharge).toString(),
          mean: charged.length
            ? {
                numerator: charged.reduce((n, x) => n + x, 0n).toString(),
                denominator: charged.length,
              }
            : null,
        },
        currency: "not_computed" as const,
      };
    }),
  };
}
/** The size of a disclosed population of a parity check; null when it never ran. */
function disclosedCount(
  check: { readonly evidence?: unknown } | undefined,
  population: "aliasedForeignReferences" | "remappedStepParams" | "leftOutKpiFindings",
): number | null {
  const evidence = check?.evidence;
  if (typeof evidence !== "object" || evidence === null) return null;
  const disclosed: unknown = Reflect.get(evidence, population);
  return Array.isArray(disclosed) ? disclosed.length : null;
}
/** Read only finite known metric fields; never copy arbitrary baseline data or secrets. */
const metricNames = ["tp", "fp", "fn", "precision", "recall", "f1"] as const;
const statisticNames = [
  "mean",
  "minimum",
  "maximum",
  "spread",
  "observedRuns",
  "expectedRuns",
  "undefinedOrUnavailableRuns",
] as const;
function finiteMetric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function categorySnapshot(value: unknown) {
  return Object.fromEntries(
    ALL_SCORE_CATEGORIES.map((category) => {
      const record =
        typeof value === "object" && value !== null ? Reflect.get(value, category) : null;
      return [
        category,
        Object.fromEntries(
          metricNames.map((metric) => {
            const stats =
              typeof record === "object" && record !== null ? Reflect.get(record, metric) : null;
            return [
              metric,
              Object.fromEntries(
                statisticNames.map((name) => [
                  name,
                  finiteMetric(
                    typeof stats === "object" && stats !== null ? Reflect.get(stats, name) : null,
                  ),
                ]),
              ),
            ];
          }),
        ),
      ];
    }),
  );
}
/** Semantic metric deltas, not random session/call IDs or a weighted passing grade. */
export function personaBaselineDiff(
  current: ReturnType<typeof summarizePersonaRuns>,
  baseline: unknown,
) {
  if (
    typeof baseline !== "object" ||
    baseline === null ||
    !PERSONA_BASELINE_VERSIONS.includes(String(Reflect.get(baseline, "version")))
  )
    return { status: "unavailable" as const, reason: "unsupported_baseline" };
  const previous = Reflect.get(baseline, "summary");
  if (
    typeof previous !== "object" ||
    previous === null ||
    !Array.isArray(Reflect.get(previous, "departments"))
  )
    return { status: "unavailable" as const, reason: "invalid_baseline" };
  const rows = Reflect.get(previous, "departments") as unknown[];
  if (rows.length > 100) return { status: "unavailable" as const, reason: "invalid_baseline" };
  return {
    status: "measured" as const,
    departments: current.departments.map((now) => {
      const before = rows.find(
        (r) =>
          typeof r === "object" && r !== null && Reflect.get(r, "department") === now.department,
      );
      const left = categorySnapshot(
          typeof before === "object" && before !== null ? Reflect.get(before, "categories") : null,
        ),
        right = categorySnapshot(now.categories);
      return {
        department: now.department,
        state: before === undefined ? "new" : "compared",
        before: before === undefined ? null : left,
        after: right,
        deltas: Object.fromEntries(
          ALL_SCORE_CATEGORIES.map((category) => [
            category,
            Object.fromEntries(
              metricNames.map((metric) => [
                metric,
                Object.fromEntries(
                  statisticNames.map((statistic) => {
                    const a = left[category]?.[metric]?.[statistic],
                      b = right[category]?.[metric]?.[statistic];
                    return [
                      statistic,
                      typeof a === "number" && typeof b === "number" ? b - a : null,
                    ];
                  }),
                ),
              ]),
            ),
          ]),
        ),
      };
    }),
  };
}
