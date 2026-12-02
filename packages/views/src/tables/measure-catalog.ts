import {
  type CompanyModel,
  compareElementKeys,
  type DataPath,
  type Diagnostic,
  type DiagnosticCode,
  type ElementKey,
  elementsOfKind,
  fieldPathText,
  type Measure,
  type MeasureKey,
  type OrgKey,
  type ReportKey,
  type Severity,
  type SourceLocation,
} from "@c4visual/model";
import { compareStrings, sortedUnique } from "../compare";
import { compact, maxSeverity } from "../graph-builder";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import {
  dslPath,
  key,
  nameOf,
  namesOf,
  type TableLabelRows,
  TECHNICAL_COLUMNS,
  technicalCells,
  text,
} from "./labels";
import { searchWords } from "./search";

/**
 * The KPI catalogue (docs/product/views.md, „Kennzahlen und Daten“): every measure
 * of the model as one row, "which KPIs do we have, who owns them, which reports show them, are
 * they linked to data". A table, not a graph (ADR-0015 derived, no layout, no audience). No
 * scenario overlay.
 */
export interface MeasureCatalog {
  /** By name, then key (`compareNames` of `deriveMeasureCatalog`). */
  readonly rows: readonly MeasureCatalogRow[];
  /** Every key the rows reference that resolves: the measures, departments and reports. */
  readonly refs: ViewElementRefs;
}

/** Findings about one measure (diagnostics whose target it is), per severity. */
export interface MeasureFindingCounts {
  readonly error: number;
  readonly warning: number;
  readonly info: number;
}

export interface MeasureCatalogRow {
  readonly measure: MeasureKey;
  readonly name: string;
  /** Other names the business uses, in source order: the search finds a measure by them. */
  readonly aliases: readonly string[];
  /** The declaring department: the owner. */
  readonly department: OrgKey;
  /** `unit`, as written. */
  readonly unit?: string;
  /**
   * `unit <field path>` (spec 1.1): the unit is given row by row by the field the path ends at.
   * At most one of `unit` and `unitPath` is present.
   */
  readonly unitPath?: DataPath;
  /** `target`, free text („≥ 95 %“), never checked against data. */
  readonly targetValue?: string;
  /** The reports whose `measures` name it, by name, then key. */
  readonly reports: readonly ReportKey[];
  /**
   * Linked to data: a `from` field or a `formula` over other KPIs. The Daten
   * column reads „verknüpft“, else „ohne Daten“.
   */
  readonly linked: boolean;
  /** The findings whose target is the measure, per severity (the Befunde column). */
  readonly findings: MeasureFindingCounts;
  /** Highest severity of the findings; absent without one. */
  readonly severity?: Severity;
  /** Their codes, sorted; absent without one. */
  readonly codes?: readonly DiagnosticCode[];
  /** The declaration block, for the Expert source link. */
  readonly declaredAt: SourceLocation;
}

/** What `filterMeasureCatalog` narrows by; every part is optional and they combine with "and". */
export interface MeasureCatalogFilter {
  /** Free text: every word (case-insensitive) in the measure's id, name or an alias. */
  readonly text?: string;
  /** The owning department. */
  readonly department?: OrgKey;
  /** „Nur ohne Daten“: only measures not linked to data. */
  readonly withoutData?: boolean;
}

/**
 * Whether a measure is linked to data: its `from` or its `formula` over other
 * KPIs, as C4V-KPI-002 reads it. The Kennzahlenhandbuch's "Daten" column
 * (`linkedToData` of `packages/import/src/template.ts`) says the same: change them together.
 */
function linkedToData(measure: Measure): boolean {
  return measure.from !== undefined || measure.formula !== undefined;
}

/**
 * The catalogue of every measure of `model`, with the findings of `diagnostics` whose target the
 * measure is. Rows are sorted by name with `compareNames` (default: code units, so the result is
 * the same in every runtime; a page passes its locale's collator), then by key; a row's reports
 * the same way.
 */
export function deriveMeasureCatalog(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[] = [],
  compareNames: (a: string, b: string) => number = compareStrings,
): MeasureCatalog {
  const findings = new Map<ElementKey, Diagnostic[]>();
  for (const diagnostic of diagnostics) {
    if (diagnostic.target === undefined) continue;
    const list = findings.get(diagnostic.target);
    if (list === undefined) findings.set(diagnostic.target, [diagnostic]);
    else list.push(diagnostic);
  }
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
  const rows = [...elementsOfKind(model, "measure")]
    .sort(byName)
    .map((measure) =>
      catalogRow(measure, reportsOf.get(measure.key) ?? [], findings.get(measure.key) ?? []),
    );
  const referenced: ElementKey[] = rows.flatMap((row) => [
    row.measure,
    row.department,
    ...row.reports,
    ...(row.unitPath ?? []).slice(-1),
  ]);
  return { rows, refs: elementRefs(model, referenced) };
}

function catalogRow(
  measure: Measure,
  reports: readonly ReportKey[],
  findings: readonly Diagnostic[],
): MeasureCatalogRow {
  const count = (severity: Severity) => findings.filter((d) => d.severity === severity).length;
  return compact({
    measure: measure.key,
    name: measure.name,
    aliases: measure.aliases,
    department: measure.department,
    unit: measure.unit,
    unitPath: measure.unitPath,
    targetValue: measure.targetValue,
    reports,
    linked: linkedToData(measure),
    findings: { error: count("error"), warning: count("warning"), info: count("info") },
    severity: findings.length === 0 ? undefined : maxSeverity(findings.map((d) => d.severity)),
    codes: findings.length === 0 ? undefined : sortedUnique(findings.map((d) => d.code)),
    declaredAt: { file: measure.provenance.file, range: measure.provenance.range },
  });
}

/**
 * The rows of `catalog` that pass `filter`, in the catalogue's order. An empty filter keeps every
 * row.
 */
export function filterMeasureCatalog(
  catalog: MeasureCatalog,
  filter: MeasureCatalogFilter,
): MeasureCatalogRow[] {
  const words = searchWords(filter.text);
  return catalog.rows.filter((row) => {
    if (filter.withoutData === true && row.linked) return false;
    if (filter.department !== undefined && row.department !== filter.department) return false;
    if (words.length === 0) return true;
    const searched = [dslPath(row.measure), row.name, ...row.aliases].join("\n").toLowerCase();
    return words.every((word) => searched.includes(word));
  });
}

/** The columns of the KPI catalogue, in order. */
export const MEASURE_CATALOG_COLUMNS = [
  "measure",
  "department",
  "unit",
  "target",
  "reports",
  "data",
  "findings",
] as const;

/**
 * The Einheit cell: the literal unit, or for a unit path the name of the field it ends at (Experts
 * the path as written, `rechnungsposition.mengeneinheit`); empty without a unit.
 */
function measureUnitText(row: MeasureCatalogRow, refs: ViewElementRefs, technical = false): string {
  const path = row.unitPath;
  if (path === undefined) return row.unit ?? "";
  if (technical) return fieldPathText(path);
  const end = path[path.length - 1];
  return end === undefined ? "" : nameOf(refs, end);
}

/** The number of findings, empty for none (the table shows the severity chips). */
function findingCount(row: MeasureCatalogRow): ViewLabel {
  const total = row.findings.error + row.findings.warning + row.findings.info;
  return text(total === 0 ? "" : String(total));
}

/**
 * The KPI catalogue's download as label rows (`tableTexts` → `tableCsv`, the web's `.xlsx`): the
 * header, then one row per measure of `rows` (the shown ones, in their order) with the table's
 * columns, in Expert mode (`technical`) also the DSL path and the source.
 */
export function measureCatalogLabels(
  catalog: MeasureCatalog,
  rows: readonly MeasureCatalogRow[] = catalog.rows,
  technical = false,
): TableLabelRows {
  const { refs } = catalog;
  const header = [
    ...MEASURE_CATALOG_COLUMNS.map((column) => key(`views.table.measures.column.${column}`)),
    ...(technical ? TECHNICAL_COLUMNS.map((column) => key(`views.table.column.${column}`)) : []),
  ];
  return [
    header,
    ...rows.map((row) => [
      text(row.name),
      text(nameOf(refs, row.department)),
      text(measureUnitText(row, refs, technical)),
      text(row.targetValue ?? ""),
      namesOf(refs, row.reports),
      key(`views.table.measures.data.${row.linked ? "linked" : "missing"}`),
      findingCount(row),
      ...(technical ? technicalCells(row.measure, row.declaredAt) : []),
    ]),
  ];
}
