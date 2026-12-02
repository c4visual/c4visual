import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type ElementKey,
  elementsOfKind,
  type FieldKey,
  formulaOperands,
  type LandscapeKey,
  type Measure,
  type MeasureKey,
  type MeasurePhysicalOrigin,
  type OrgKey,
  type ReportKey,
  type SchemaKey,
  type SemanticModel,
  semanticModel,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import { columnText, dslPath, key, nameOf, namesOf, type TableLabelRows, text } from "./labels";
import { searchWords } from "./search";

/**
 * The coverage report „Herkunft der Kennzahlen“ (docs/product/views.md, „The coverage report
 *“): every KPI with whether its origin is traced to a source column and, for a
 * traced one, the source columns its number comes from, for an untraced one what it lacks. It
 * wraps `PhysicalCoverage.sourced` and `MeasurePhysicalOrigin` and derives no
 * coverage of its own: a KPI is traced when it reaches a source column (a DWH table is not
 * required). A table, not a graph (ADR-0015 derived, no layout, no audience).
 */
export interface MeasureCoverage {
  /** The untraced KPIs first, then the traced ones, each by name, then key. */
  readonly rows: readonly MeasureCoverageRow[];
  /** Every key the rows reference that resolves. */
  readonly refs: ViewElementRefs;
}

export interface MeasureCoverageRow {
  readonly measure: MeasureKey;
  readonly name: string;
  /** Other names the business uses: the search finds a KPI by them. */
  readonly aliases: readonly string[];
  /** The declaring department: the owner. */
  readonly department: OrgKey;
  /** The reports whose `measures` name it, by name, then key. */
  readonly reports: readonly ReportKey[];
  /** The origin reaches a source column (`PhysicalCoverage.sourced`). */
  readonly sourced: boolean;
  /**
   * „Gespeichert in“ of a traced KPI: one line per system, in the order of the physical model's storage
   * (leading first); a formula lists its operands' sources in formula order. Empty when untraced.
   */
  readonly storedIn: readonly CoverageLine[];
  /** Why an untraced KPI is not traced; absent for a traced one. */
  readonly reason?: CoverageReason;
}

/** The sources of one system: a column („TABELLE.SPALTE“) or, for a record count, a table. */
export interface CoverageLine {
  /** The system (at system level); absent for tables whose schema names no system that resolves. */
  readonly system?: LandscapeKey;
  readonly sources: readonly CoverageSource[];
}

export interface CoverageSource {
  readonly table: SchemaKey;
  /** The column; absent for a table that stores the records a count counts. */
  readonly column?: SchemaKey;
}

/**
 * Why a KPI is not traced to a source (derived from the coverage rule):
 * - `field`: its `from` field is stored in no source column („Nettowert (Auftragsposition) in
 *   keiner Quelltabelle“; `data` is the field's record);
 * - `records`: a record count whose data no source table stores („Lieferscheinposition in keiner
 *   Quelltabelle“);
 * - `formula`: a formula with untraced operands, only those, in formula order („berechnet aus der
 *   nicht belegten Kennzahl Bestandswert“);
 * - `withoutData`: linked to no data („ohne Daten“, the KPI catalogue's words), also for a `from`
 *   that names nothing and a formula without operands.
 */
export type CoverageReason =
  | { readonly kind: "field"; readonly field: FieldKey; readonly data: DataKey }
  | { readonly kind: "records"; readonly data: DataKey }
  | { readonly kind: "formula"; readonly operands: readonly MeasureKey[] }
  | { readonly kind: "withoutData" };

/** What `filterMeasureCoverage` narrows by; the parts combine with "and". */
export interface MeasureCoverageFilter {
  /** Free text: every word (case-insensitive) in the KPI's id, name or an alias. */
  readonly text?: string;
  /** The owning department. */
  readonly department?: OrgKey;
  /** A report that shows the KPI. */
  readonly report?: ReportKey;
  /** The segment „Belegt“ (`true`) or „Nicht belegt“ (`false`); absent for „Alle“. */
  readonly sourced?: boolean;
}

/**
 * The coverage report of every measure of `model` from `semantic` (default:
 * `semanticModel(model)`; a caller that has it passes it). Names compare with `compareNames`
 * (default: code units, the same in every runtime; a page passes its locale's collator).
 */
export function deriveMeasureCoverage(
  model: CompanyModel,
  semantic: SemanticModel = semanticModel(model),
  compareNames: (a: string, b: string) => number = compareStrings,
): MeasureCoverage {
  const byName = (a: { name: string; key: ElementKey }, b: { name: string; key: ElementKey }) =>
    compareNames(a.name, b.name) || compareElementKeys(a.key, b.key);
  const reportsOf = new Map<MeasureKey, ReportKey[]>();
  for (const report of [...elementsOfKind(model, "report")].sort(byName)) {
    for (const measure of new Set(report.measures)) {
      const list = reportsOf.get(measure);
      if (list === undefined) reportsOf.set(measure, [report.key]);
      else list.push(report.key);
    }
  }
  const sourced = new Set<MeasureKey>(semantic.physical.coverage.sourced);
  const origins = new Map(semantic.physical.measures.map((origin) => [origin.measure, origin]));
  const measures = new Map(elementsOfKind(model, "measure").map((m) => [m.key, m]));
  const sorted = [...measures.values()].sort(byName);
  const rows = [
    ...sorted.filter((measure) => !sourced.has(measure.key)),
    ...sorted.filter((measure) => sourced.has(measure.key)),
  ].map((measure): MeasureCoverageRow => {
    const traced = sourced.has(measure.key);
    const base = {
      measure: measure.key,
      name: measure.name,
      aliases: measure.aliases,
      department: measure.department,
      reports: reportsOf.get(measure.key) ?? [],
      sourced: traced,
    };
    return traced
      ? { ...base, storedIn: sourceLines(measure, measures, origins) }
      : { ...base, storedIn: [], reason: reasonOf(model, measure, origins, sourced) };
  });
  const referenced: ElementKey[] = rows.flatMap((row) => [
    row.measure,
    row.department,
    ...row.reports,
    ...row.storedIn.flatMap((line) => [
      ...(line.system === undefined ? [] : [line.system]),
      ...line.sources.flatMap((source) =>
        source.column === undefined ? [source.table] : [source.table, source.column],
      ),
    ]),
    ...reasonKeys(row.reason),
  ]);
  return { rows, refs: elementRefs(model, referenced) };
}

function reasonKeys(reason: CoverageReason | undefined): ElementKey[] {
  switch (reason?.kind) {
    case "field":
      return [reason.field, reason.data];
    case "records":
      return [reason.data];
    case "formula":
      return [...reason.operands];
    default:
      return [];
  }
}

/** The sources of one KPI's own origin: its field's source columns, else its data's tables. */
function ownSources(origin: MeasurePhysicalOrigin | undefined): {
  system?: LandscapeKey;
  source: CoverageSource;
}[] {
  if (origin === undefined) return [];
  if (origin.field !== undefined) {
    return origin.sourceColumns.map((column) => ({
      ...(column.system === undefined ? {} : { system: column.system }),
      source: { table: column.table, column: column.column },
    }));
  }
  return origin.sourceTables.map((table) => ({
    ...(table.system === undefined ? {} : { system: table.system }),
    source: { table: table.table },
  }));
}

/**
 * „Gespeichert in“ of a traced KPI: its own sources, or for a formula its operands' (depth
 * first, in formula order, each source once), grouped per system in the order they first appear.
 */
function sourceLines(
  measure: Measure,
  measures: ReadonlyMap<MeasureKey, Measure>,
  origins: ReadonlyMap<MeasureKey, MeasurePhysicalOrigin>,
): CoverageLine[] {
  const lines = new Map<LandscapeKey | undefined, CoverageSource[]>();
  const seen = new Set<string>();
  const visited = new Set<MeasureKey>();
  const visit = (current: Measure) => {
    if (visited.has(current.key)) return;
    visited.add(current.key);
    const own = ownSources(origins.get(current.key));
    // A formula's number comes from its operands' sources.
    if (own.length === 0 && current.formula !== undefined) {
      for (const operand of formulaOperands(current.formula)) {
        const next = measures.get(operand);
        if (next !== undefined) visit(next);
      }
      return;
    }
    for (const { system, source } of own) {
      const id = source.column ?? source.table;
      if (seen.has(id)) continue;
      seen.add(id);
      const line = lines.get(system);
      if (line === undefined) lines.set(system, [source]);
      else line.push(source);
    }
  };
  visit(measure);
  return [...lines].map(([system, sources]) => ({
    ...(system === undefined ? {} : { system }),
    sources,
  }));
}

/** Why `measure` is not traced (see `CoverageReason`). */
function reasonOf(
  model: CompanyModel,
  measure: Measure,
  origins: ReadonlyMap<MeasureKey, MeasurePhysicalOrigin>,
  sourced: ReadonlySet<MeasureKey>,
): CoverageReason {
  const origin = origins.get(measure.key);
  if (origin?.field !== undefined) {
    const field = model.elements[origin.field];
    if (field?.kind === "field") return { kind: "field", field: origin.field, data: field.parent };
  }
  if (origin?.data !== undefined) return { kind: "records", data: origin.data };
  if (measure.from === undefined && measure.formula !== undefined) {
    const operands = formulaOperands(measure.formula).filter((operand) => !sourced.has(operand));
    if (operands.length > 0) return { kind: "formula", operands };
  }
  return { kind: "withoutData" };
}

/**
 * The rows of `coverage` that pass `filter`, in the report's order. An empty filter keeps every
 * row.
 */
export function filterMeasureCoverage(
  coverage: MeasureCoverage,
  filter: MeasureCoverageFilter,
): MeasureCoverageRow[] {
  const words = searchWords(filter.text);
  return coverage.rows.filter((row) => {
    if (filter.sourced !== undefined && row.sourced !== filter.sourced) return false;
    if (filter.department !== undefined && row.department !== filter.department) return false;
    if (filter.report !== undefined && !row.reports.includes(filter.report)) return false;
    if (words.length === 0) return true;
    const searched = [dslPath(row.measure), row.name, ...row.aliases].join("\n").toLowerCase();
    return words.every((word) => searched.includes(word));
  });
}

/**
 * The count line „15 von 19 Kennzahlen bis zur Quelle belegt“ over `rows`: the page passes the rows
 * the search, Abteilung and Bericht leave, so the segment narrows the rows, not the count.
 */
export function measureCoverageLine(rows: readonly MeasureCoverageRow[]): ViewLabel {
  return key("views.table.sourceCoverage.line.sourced", {
    count: rows.filter((row) => row.sourced).length,
    total: rows.length,
  });
}

/** The columns of the coverage report, in order (no DSL path, no source column). */
export const MEASURE_COVERAGE_COLUMNS = [
  "measure",
  "department",
  "reports",
  "sourced",
  "storedIn",
] as const;

/**
 * The lines of a traced KPI's „Gespeichert in“ as text: „ERP · RECHNUNGSPOS.NETTO“, a system's
 * sources joined with ", "; with `systemsOnly` (every mode but Expert) the system alone, lines
 * without a system left out.
 */
export function coverageLines(
  coverage: Pick<MeasureCoverage, "refs">,
  row: MeasureCoverageRow,
  systemsOnly = false,
): string[] {
  const { refs } = coverage;
  return row.storedIn.flatMap((line) => {
    if (systemsOnly) return line.system === undefined ? [] : [nameOf(refs, line.system)];
    const sources = line.sources
      .map((source) =>
        source.column === undefined
          ? (refs[source.table]?.name ?? dslPath(source.table))
          : columnText(refs, source.column),
      )
      .join(", ");
    return [line.system === undefined ? sources : `${nameOf(refs, line.system)} · ${sources}`];
  });
}

/** An untraced KPI's reason as a label (the download's cell). */
function reasonLabel(refs: ViewElementRefs, reason: CoverageReason): ViewLabel {
  switch (reason.kind) {
    case "field":
      return key("views.table.measureCoverage.reason.field", {
        field: nameOf(refs, reason.field),
        data: nameOf(refs, reason.data),
      });
    case "records":
      return key("views.table.measureCoverage.reason.records", { data: nameOf(refs, reason.data) });
    case "formula":
      return key("views.table.measureCoverage.reason.formula", {
        count: reason.operands.length,
        measures: reason.operands.map((operand) => nameOf(refs, operand)).join(", "),
      });
    case "withoutData":
      return key("views.table.measures.data.missing");
  }
}

/**
 * The coverage report's download as label rows (`tableTexts` → `tableCsv`, the web's `.xlsx`): the
 * header, then one row per KPI of `rows` (the shown ones, in their order) with the table's
 * columns; „Gespeichert in“ holds one line per system, physical names only in Expert mode
 * (`technical`), or the reason of an untraced KPI.
 */
export function measureCoverageLabels(
  coverage: MeasureCoverage,
  rows: readonly MeasureCoverageRow[] = coverage.rows,
  technical = false,
): TableLabelRows {
  const { refs } = coverage;
  return [
    MEASURE_COVERAGE_COLUMNS.map((column) => key(`views.table.measureCoverage.column.${column}`)),
    ...rows.map((row) => [
      text(row.name),
      text(nameOf(refs, row.department)),
      namesOf(refs, row.reports),
      key(`views.table.measureCoverage.sourced.${row.sourced ? "yes" : "no"}`),
      row.reason === undefined
        ? text(coverageLines(coverage, row, !technical).join("\n"))
        : reasonLabel(refs, row.reason),
    ]),
  ];
}
