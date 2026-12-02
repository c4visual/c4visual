/**
 * The rows of „Was hängt an diesem System?“: the
 * dependents of one system (`dependentsOf`, or `compareDependents` when a scenario is compared)
 * as one list in the table's order: Bericht, lokaler Bericht, Kennzahl, Prozessschritt, Rolle,
 * eingehende Schnittstelle, DWH-Tabelle, each kind in the analysis' order. Nothing is derived
 * here beyond flattening; the counts of the Überblick link are the same lists' lengths.
 */
import type {
  DependentsComparison,
  ElementKey,
  InterfaceDependent,
  LocalReportDependent,
  MeasureDependent,
  ReportDependent,
  RoleDependent,
  ScenarioMark,
  StepDependent,
  SystemDependents,
  TableDependent,
} from "@c4visual/model";

/** The section's id: the Überblick link and the Berichtswesen tile open the page at it. */
export const DEPENDENTS_ID = "dependents";

/** The Art of a row, in the table's order. */
export type DependentArt =
  | "report"
  | "localReport"
  | "measure"
  | "step"
  | "role"
  | "interface"
  | "table";

/** One row: its Art, the dependent, and with a compared scenario its mark. */
export type DependentRow = {
  /** Unique within the list: the element's key, a step as `<process> <step>`. */
  readonly id: string;
  /** Absent without a compared scenario. */
  readonly mark?: ScenarioMark;
} & (
  | { readonly art: "report"; readonly dependent: ReportDependent }
  | { readonly art: "localReport"; readonly dependent: LocalReportDependent }
  | { readonly art: "measure"; readonly dependent: MeasureDependent }
  | { readonly art: "step"; readonly dependent: StepDependent }
  | { readonly art: "role"; readonly dependent: RoleDependent }
  | { readonly art: "interface"; readonly dependent: InterfaceDependent }
  | { readonly art: "table"; readonly dependent: TableDependent }
);

function mark(dependent: object): { readonly mark?: ScenarioMark } {
  return "scenario" in dependent
    ? { mark: (dependent.scenario as { readonly mark: ScenarioMark }).mark }
    : {};
}

/** Every dependent as a row, in the table's order. */
export function dependentRows(
  dependents: SystemDependents | DependentsComparison,
): readonly DependentRow[] {
  const rows: DependentRow[] = [];
  for (const dependent of dependents.reports) {
    rows.push({ art: "report", id: dependent.report, dependent, ...mark(dependent) });
  }
  for (const dependent of dependents.localReports) {
    rows.push({ art: "localReport", id: dependent.report, dependent, ...mark(dependent) });
  }
  for (const dependent of dependents.measures) {
    rows.push({ art: "measure", id: dependent.measure, dependent, ...mark(dependent) });
  }
  for (const dependent of dependents.steps) {
    const id = `${dependent.process} ${dependent.step}`;
    rows.push({ art: "step", id, dependent, ...mark(dependent) });
  }
  for (const dependent of dependents.roles) {
    rows.push({ art: "role", id: dependent.role, dependent, ...mark(dependent) });
  }
  for (const dependent of dependents.interfaces) {
    rows.push({ art: "interface", id: dependent.interface, dependent, ...mark(dependent) });
  }
  for (const dependent of dependents.tables) {
    rows.push({ art: "table", id: dependent.table, dependent, ...mark(dependent) });
  }
  return rows;
}

/** The element a row names (a step: its process). */
export function rowElement(row: DependentRow): ElementKey {
  switch (row.art) {
    case "report":
    case "localReport":
      return row.dependent.report;
    case "measure":
      return row.dependent.measure;
    case "step":
      return row.dependent.process;
    case "role":
      return row.dependent.role;
    case "interface":
      return row.dependent.interface;
    case "table":
      return row.dependent.table;
  }
}

/**
 * The rows split for the compared look: what stays on the system first, then the
 * rest (moved or removed), which the table collapses into one group.
 */
export function splitByMark(rows: readonly DependentRow[]): {
  readonly stays: readonly DependentRow[];
  readonly gone: readonly DependentRow[];
} {
  return {
    stays: rows.filter((row) => row.mark === "stays"),
    gone: rows.filter((row) => row.mark !== undefined && row.mark !== "stays"),
  };
}

/** The numbers of the Überblick link's count line: reports, KPIs, steps and every dependent. */
export interface DependentsSummary {
  readonly reports: number;
  readonly measures: number;
  readonly steps: number;
  readonly total: number;
}

export function dependentsSummary(dependents: SystemDependents): DependentsSummary {
  return {
    reports: dependents.reports.length + dependents.localReports.length,
    measures: dependents.measures.length,
    steps: dependents.steps.length,
    total: dependentRows(dependents).length,
  };
}
