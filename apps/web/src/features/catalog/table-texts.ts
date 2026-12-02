/**
 * The texts of the two tables of "Architektur" and their CSV files: what a cell of the
 * interface catalogue says (protocol, trigger, direction, owner, findings), and the rows of the
 * downloads, which hold exactly the shown rows and columns in the page's language. No React, so
 * the table and the file share one text and the rules are tested on their own.
 */
import type { CompanyModel, Severity } from "@c4visual/model";
import {
  type InterfaceCatalogRow,
  interfaceDepartment,
  type ProcessSystemMatrix,
  processSystemTotals,
} from "@c4visual/views";
import { dslPath, enumLabel, nameOf, qualifiedName, type Translate } from "../views/text";

const SEVERITIES = ["error", "warning", "info"] as const satisfies readonly Severity[];

/** "Art": the protocol in words; a manual interface reads "manuell" (the page draws a chip). */
export function protocolText(t: Translate, row: InterfaceCatalogRow): string {
  if (row.manual) return t("explore.interfaces.manual");
  return row.protocol === undefined ? "" : enumLabel(t, "protocol", row.protocol);
}

export function formatText(t: Translate, row: InterfaceCatalogRow): string {
  return row.format === undefined ? "" : enumLabel(t, "format", row.format);
}

/** "Auslöser": the trigger in words, a schedule with its text ("Zeitgesteuert: nächtlich"). */
export function triggerText(t: Translate, row: InterfaceCatalogRow): string {
  const trigger = row.trigger;
  if (trigger === undefined) return "";
  const label = enumLabel(t, "trigger", trigger.kind);
  return trigger.kind === "schedule"
    ? t("explore.interfaces.schedule", { trigger: label, schedule: trigger.schedule })
    : label;
}

export function directionText(t: Translate, row: InterfaceCatalogRow): string {
  return t(`explore.interfaces.direction.${row.bidirectional ? "both" : "oneWay"}`);
}

/**
 * "Eigentümer / Abteilung" without the local marker: the owner's name (for a local interface its
 * department), "Katalog" for a catalog interface without an owner.
 */
export function ownerText(t: Translate, model: CompanyModel, row: InterfaceCatalogRow): string {
  const department = interfaceDepartment(row);
  return department === undefined ? t("explore.interfaces.catalog") : nameOf(model, department);
}

/** The carried data by name, a group with its object ("Materialstamm · Vertrieb"). */
export function dataTexts(model: CompanyModel, row: InterfaceCatalogRow): string[] {
  return row.carries.map((key) => qualifiedName(model, key));
}

/**
 * The findings as the chips read, most severe first: "1 Warnung", "1 Hinweis". Also the KPI
 * catalogue's Befunde (`MeasureCatalogRow`).
 */
export function findingTexts(
  t: Translate,
  row: { readonly findings: Readonly<Record<Severity, number>> },
): { readonly severity: Severity; readonly text: string }[] {
  return SEVERITIES.filter((severity) => row.findings[severity] > 0).map((severity) => ({
    severity,
    text: t(`review.diagnostics.count.${severity}`, { count: row.findings[severity] }),
  }));
}

/** `file:line` (1-based) of the declaration, as the Expert source link shows it. */
export function sourceText(row: InterfaceCatalogRow): string {
  return `${row.declaredAt.file}:${row.declaredAt.range.start.line + 1}`;
}

/**
 * The interface catalogue as rows of text: the header, then one row per shown interface with the
 * table's columns, in Expert mode (`technical`) also the DSL path and the source.
 */
export function interfaceCsvRows(
  t: Translate,
  model: CompanyModel,
  rows: readonly InterfaceCatalogRow[],
  technical: boolean,
): string[][] {
  const column = (name: string) => t(`explore.interfaces.column.${name}`);
  const header = [
    column("name"),
    column("from"),
    column("to"),
    column("data"),
    column("kind"),
    column("format"),
    column("trigger"),
    column("direction"),
    column("owner"),
    column("findings"),
    ...(technical ? [column("path"), column("source")] : []),
  ];
  return [
    header,
    ...rows.map((row) => {
      const owner = ownerText(t, model, row);
      return [
        row.name,
        qualifiedName(model, row.from),
        qualifiedName(model, row.to),
        dataTexts(model, row).join(", "),
        protocolText(t, row),
        formatText(t, row),
        triggerText(t, row),
        directionText(t, row),
        row.local ? t("explore.interfaces.localOwner", { department: owner }) : owner,
        findingTexts(t, row)
          .map((finding) => finding.text)
          .join(", "),
        ...(technical ? [dslPath(row.interface), sourceText(row)] : []),
      ];
    }),
  ];
}

/**
 * The process × system matrix as rows of text: the header (department, process, its step count,
 * one column per shown system, "ohne IT" when a shown process has such steps, the number of
 * systems), one row per shown process with its step counts (empty for none), and the totals row
 * "In Prozessen" (the column headers' "in n Prozessen"). In Expert mode (`technical`) a process
 * and a system are named with their DSL path after the name.
 */
export function processMatrixCsvRows(
  t: Translate,
  model: CompanyModel,
  matrix: ProcessSystemMatrix,
  technical: boolean,
): string[][] {
  const named = (key: string) =>
    technical ? `${nameOf(model, key)} (${dslPath(key)})` : nameOf(model, key);
  const totals = processSystemTotals(matrix);
  const count = (value: number) => (value === 0 ? "" : String(value));
  const withoutIt = matrix.rows.filter((row) => row.withoutSystem.length > 0).length;
  const optional = (cell: string) => (withoutIt > 0 ? [cell] : []);
  return [
    [
      t("explore.processMatrix.column.department"),
      t("explore.processMatrix.column.process"),
      t("explore.element.fact.steps"),
      ...matrix.systems.map(named),
      ...optional(t("explore.processMatrix.column.withoutIt")),
      t("explore.processMatrix.column.systems"),
    ],
    ...matrix.rows.map((row) => {
      const cells = new Map(row.cells.map((cell) => [cell.system, cell.steps.length]));
      return [
        nameOf(model, row.department),
        named(row.process),
        String(row.steps),
        ...matrix.systems.map((system) => count(cells.get(system) ?? 0)),
        ...optional(count(row.withoutSystem.length)),
        String(row.cells.length),
      ];
    }),
    [
      t("explore.processMatrix.totals"),
      "",
      "",
      ...matrix.systems.map((system) => String(totals[system] ?? 0)),
      ...optional(String(withoutIt)),
      "",
    ],
  ];
}
