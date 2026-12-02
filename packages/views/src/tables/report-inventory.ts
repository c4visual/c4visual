import {
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  elementsOfKind,
  type LandscapeKey,
  type MeasureKey,
  type OrgKey,
  type PerformerKey,
  type Report,
  type ReportKey,
  type SourceLocation,
  type Trigger,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { compact } from "../graph-builder";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import {
  dslPath,
  key,
  nameOf,
  namesOf,
  rhythmLabel,
  type TableLabelRows,
  TECHNICAL_COLUMNS,
  technicalCells,
  text,
} from "./labels";
import { searchWords } from "./search";

/**
 * The report inventory (docs/product/views.md, „Kennzahlen und Daten“): every report
 * of the model as one row, "which reports exist, who makes them in which tool, which KPIs they
 * show, who receives them how often". A table, not a graph (ADR-0015 derived, no layout, no
 * audience). No scenario overlay.
 */
export interface ReportInventory {
  /** By name, then key (`compareNames` of `deriveReportInventory`). */
  readonly rows: readonly ReportInventoryRow[];
  /**
   * Every key the rows reference that resolves: the reports, departments, tools (a module with
   * its system), KPIs and recipients.
   */
  readonly refs: ViewElementRefs;
}

export interface ReportInventoryRow {
  readonly report: ReportKey;
  readonly name: string;
  /** Other names the business uses, in source order: the search finds a report by them. */
  readonly aliases: readonly string[];
  /** The declaring department: the owner. */
  readonly department: OrgKey;
  /** The tool it runs on (`system`), as declared. */
  readonly tool?: LandscapeKey;
  /**
   * The tool is a `local` element (reporting in Excel or another tool IT does not know,
   * C4V-KPI-010): the Werkzeug column's „lokal“ tag.
   */
  readonly local: boolean;
  /** The KPIs it shows (`measures`), in source order. */
  readonly measures: readonly MeasureKey[];
  /** Its `recipients` (departments, roles, actors), in source order. */
  readonly recipients: readonly PerformerKey[];
  /** Its rhythm (`trigger`): a schedule's text, else `ondemand`, `event` or `manual`. */
  readonly trigger?: Trigger;
  /** The declaration block, for the Expert source link. */
  readonly declaredAt: SourceLocation;
}

/** What `filterReportInventory` narrows by; every part is optional and they combine with "and". */
export interface ReportInventoryFilter {
  /** Free text: every word (case-insensitive) in the report's id, name or an alias. */
  readonly text?: string;
  /** The owning department. */
  readonly department?: OrgKey;
}

/**
 * The inventory of every report of `model`. Rows are sorted by name with `compareNames` (default:
 * code units, the same in every runtime; a page passes its locale's collator), then by key.
 */
export function deriveReportInventory(
  model: CompanyModel,
  compareNames: (a: string, b: string) => number = compareStrings,
): ReportInventory {
  const rows = [...elementsOfKind(model, "report")]
    .sort((a, b) => compareNames(a.name, b.name) || compareElementKeys(a.key, b.key))
    .map((report) => inventoryRow(model, report));
  const referenced: ElementKey[] = rows.flatMap((row) => [
    row.report,
    row.department,
    ...(row.tool === undefined ? [] : [row.tool]),
    ...row.measures,
    ...row.recipients,
  ]);
  return { rows, refs: elementRefs(model, referenced) };
}

function inventoryRow(model: CompanyModel, report: Report): ReportInventoryRow {
  const tool = report.system === undefined ? undefined : model.elements[report.system];
  return compact({
    report: report.key,
    name: report.name,
    aliases: report.aliases,
    department: report.department,
    tool: report.system,
    local: tool?.provenance.local === true,
    measures: report.measures,
    recipients: report.recipients,
    trigger: report.trigger,
    declaredAt: { file: report.provenance.file, range: report.provenance.range },
  });
}

/**
 * The rows of `inventory` that pass `filter`, in the inventory's order. An empty filter keeps
 * every row.
 */
export function filterReportInventory(
  inventory: ReportInventory,
  filter: ReportInventoryFilter,
): ReportInventoryRow[] {
  const words = searchWords(filter.text);
  return inventory.rows.filter((row) => {
    if (filter.department !== undefined && row.department !== filter.department) return false;
    if (words.length === 0) return true;
    const searched = [dslPath(row.report), row.name, ...row.aliases].join("\n").toLowerCase();
    return words.every((word) => searched.includes(word));
  });
}

/** The columns of the report inventory, in order. */
export const REPORT_INVENTORY_COLUMNS = [
  "report",
  "department",
  "tool",
  "measures",
  "recipients",
  "rhythm",
] as const;

/** Werkzeug: the tool's name, a local one with „lokal“ („Schichtplan (lokal)“). */
function toolLabel(refs: ViewElementRefs, row: ReportInventoryRow): ViewLabel {
  if (row.tool === undefined) return text("");
  const name = nameOf(refs, row.tool);
  return row.local ? key("views.table.reports.localTool", { tool: name }) : text(name);
}

/**
 * The report inventory's download as label rows (`tableTexts` → `tableCsv`, the web's `.xlsx`):
 * the header, then one row per report of `rows` (the shown ones, in their order) with the table's
 * columns, in Expert mode (`technical`) also the DSL path and the source.
 */
export function reportInventoryLabels(
  inventory: ReportInventory,
  rows: readonly ReportInventoryRow[] = inventory.rows,
  technical = false,
): TableLabelRows {
  const { refs } = inventory;
  const header = [
    ...REPORT_INVENTORY_COLUMNS.map((column) => key(`views.table.reports.column.${column}`)),
    ...(technical ? TECHNICAL_COLUMNS.map((column) => key(`views.table.column.${column}`)) : []),
  ];
  return [
    header,
    ...rows.map((row) => [
      text(row.name),
      text(nameOf(refs, row.department)),
      toolLabel(refs, row),
      namesOf(refs, row.measures),
      namesOf(refs, row.recipients),
      rhythmLabel(row.trigger),
      ...(technical ? technicalCells(row.report, row.declaredAt) : []),
    ]),
  ];
}
