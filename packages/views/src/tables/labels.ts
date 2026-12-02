import {
  type ElementKey,
  type LandscapeKey,
  parseElementKey,
  type SchemaKey,
  type SourceLocation,
  type Trigger,
} from "@c4visual/model";
import type { ViewElementRefs, ViewLabel } from "../types";

/**
 * The cells of a table download as labels (the KPI catalogue, the report inventory): a cell is a
 * text from the model (`{ text }`: names, units, targets) or an i18n key with params for what the
 * table generates (headers, „verknüpft“, „lokal“). The page translates every label in its language
 * (`tableTexts`) and hands the text rows to `tableCsv` or the web's `.xlsx` writer, so the shown
 * table, the CSV and the workbook say the same.
 */
export type TableLabelRows = readonly (readonly ViewLabel[])[];

/** The header labels of the Expert columns (DSL paths only in Expert mode). */
export const TECHNICAL_COLUMNS = ["path", "source"] as const;

export function text(value: string): ViewLabel {
  return { text: value };
}

/** An i18n key of the ui namespace. */
export function key(name: string, params?: Readonly<Record<string, string | number>>): ViewLabel {
  return params === undefined ? { key: name } : { key: name, params };
}

/** The DSL path of a key (`measure:umsatz` → `umsatz`): the id an Expert reads. */
export function dslPath(element: ElementKey): string {
  return parseElementKey(element)?.path ?? element;
}

/** The name of a referenced element; its DSL path when the reference does not resolve. */
export function nameOf(refs: ViewElementRefs, element: ElementKey): string {
  const ref = refs[element];
  if (ref === undefined) return dslPath(element);
  const system = ref.system === undefined ? undefined : refs[ref.system];
  return system === undefined ? ref.name : `${system.name} · ${ref.name}`;
}

/** Names of several references in one cell, in the given order. */
export function namesOf(refs: ViewElementRefs, elements: readonly ElementKey[]): ViewLabel {
  return text(elements.map((element) => nameOf(refs, element)).join(", "));
}

/** `file:line` (1-based) of a declaration, as the Expert source link shows it. */
export function sourceText(location: SourceLocation): string {
  return `${location.file}:${location.range.start.line + 1}`;
}

/** The Expert cells of a row: the DSL path and the source. */
export function technicalCells(element: ElementKey, location: SourceLocation): ViewLabel[] {
  return [text(dslPath(element)), text(sourceText(location))];
}

/**
 * The text rows of a table download: every label translated by `translate` (the page's `t` for a
 * key, the text itself for `{ text }`). What `tableCsv` and the web's `.xlsx` writer take.
 */
export function tableTexts(
  rows: TableLabelRows,
  translate: (label: ViewLabel) => string,
): string[][] {
  return rows.map((cells) => cells.map(translate));
}

/** Rhythmus: a schedule's own text („monatlich, 3. Werktag“), else the trigger in words. */
export function rhythmLabel(trigger: Trigger | undefined): ViewLabel {
  if (trigger === undefined) return text("");
  if (trigger.kind === "schedule") return text(trigger.schedule);
  return key(`trigger.${trigger.kind}`, { ns: "enums" });
}

/** The table of a column key (`schema:a.b.c` → `schema:a.b`): keys are id paths (ADR-0042 §1). */
export function tableOfColumn(column: SchemaKey): SchemaKey {
  return column.slice(0, column.lastIndexOf(".")) as SchemaKey;
}

/**
 * A column by its physical names, „TABELLE.SPALTE“ (`refs` holds the column and its table); the
 * DSL path of what does not resolve.
 */
export function columnText(refs: ViewElementRefs, column: SchemaKey): string {
  const own = refs[column];
  const table = refs[tableOfColumn(column)];
  if (own === undefined || table === undefined) return dslPath(column);
  return `${table.name}.${own.name}`;
}

/**
 * Tables by their physical name and system, „RECHNUNGSPOS (ERP), RECHNUNGSKOPF (ERP)“, in the given
 * order; `systems` maps a table to its system (none: the name alone).
 */
export function tablesText(
  refs: ViewElementRefs,
  tables: readonly SchemaKey[],
  systems: ReadonlyMap<SchemaKey, LandscapeKey | undefined>,
): string {
  return tables
    .map((table) => {
      const name = refs[table]?.name ?? dslPath(table);
      const system = systems.get(table);
      return system === undefined ? name : `${name} (${nameOf(refs, system)})`;
    })
    .join(", ");
}
