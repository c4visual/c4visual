import {
  type CompanyModel,
  canonicalMapping,
  compareElementKeys,
  type DataKey,
  type DataPath,
  type Diagnostic,
  type ElementKey,
  type FieldKey,
  type HistoryRole,
  type LandscapeKey,
  type PhysicalColumn,
  type SchemaKey,
  type SemanticModel,
  type SourceLocation,
  semanticModel,
  type TableRole,
  tableColumns,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { compact } from "../graph-builder";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import { findingsByTarget, type TableFindings, tableFindings } from "./findings";
import {
  columnText,
  key,
  nameOf,
  type TableLabelRows,
  TECHNICAL_COLUMNS,
  tableOfColumn,
  technicalCells,
  text,
} from "./labels";

/**
 * The columns of one physical table (docs/product/views.md, „Datenquellen und DWH“),
 * the „Spalten“ table of a table page: Spalte · Datentyp · Schlüssel · Verweis auf · Bildet ab ·
 * Lädt aus · Hinweise. Read from the columns as declared; „Bildet ab“ is the canonical end of
 * `maps` (`canonicalMapping`) and „Lädt aus“ the column lineage of the derived business model
 * (`ColumnLineage`): this table derives nothing of its own.
 */
export interface ColumnList {
  readonly table: SchemaKey;
  /** The table's derived role (`TableLineage.role`). */
  readonly role: TableRole;
  /** The table's system at system level (`TableLineage.system`); absent if none. */
  readonly system?: LandscapeKey;
  /**
   * The systems of the tables the rows load from or reference (table → system), in key
   * order: „Lädt aus“ names a column of another system with its system.
   */
  readonly systems: Readonly<Record<string, LandscapeKey>>;
  /** In source order (file, position), then by key. */
  readonly rows: readonly ColumnListRow[];
  /**
   * Every key the list references that resolves: the table, its columns, the columns they
   * reference or load from and their tables, the fields they map and the fields' objects.
   */
  readonly refs: ViewElementRefs;
}

export interface ColumnListRow extends TableFindings {
  readonly column: SchemaKey;
  /** The physical column name. */
  readonly name: string;
  /** The physical type as written (`datatype`). */
  readonly datatype?: string;
  /** A key column (`key`): the Schlüssel column. */
  readonly key: boolean;
  /** A surrogate key (`surrogate`): a DWH-generated key that maps nothing. */
  readonly surrogate: boolean;
  /** The column a physical foreign key points to (`references`, Verweis auf), when it resolves. */
  readonly references?: SchemaKey;
  /** `maps` as written (a field path). */
  readonly maps?: DataPath;
  /** The field the column maps: its `maps` path's canonical end, when it resolves. */
  readonly field?: FieldKey;
  /** The master data or transaction data `field` belongs to. */
  readonly object?: DataKey;
  /**
   * `maps` names the role the key stands for, not the column's value: a column with `references`
   * (ADR-0042 §2), outside value lineage.
   */
  readonly role: boolean;
  /** Its validity role (`history from | to | current`). */
  readonly history?: HistoryRole;
  /**
   * The columns it is loaded from (`ColumnLineage.sources`, by key): only for a mapped,
   * non-`references` column of a DWH table; two or more when ambiguous.
   */
  readonly loadsFrom: readonly SchemaKey[];
  /** The lineage cannot be decided (C4V-SRC-016). */
  readonly ambiguous: boolean;
  /** Pitfalls of reading the column (`caveat`), in source order. */
  readonly caveats: readonly string[];
  /** The declaration block, for the Expert source link. */
  readonly declaredAt: SourceLocation;
}

/** The columns of the „Spalten“ table, in order. */
export const COLUMN_LIST_COLUMNS = [
  "column",
  "datatype",
  "key",
  "references",
  "maps",
  "loadsFrom",
  "caveats",
] as const;

/**
 * The columns of `table` (a table key), with the findings of `diagnostics` whose target is a
 * column; `undefined` for any other key. `semantic` defaults to `semanticModel(model)` (a caller
 * that has it passes it).
 */
export function deriveColumnList(
  model: CompanyModel,
  table: SchemaKey,
  diagnostics: readonly Diagnostic[] = [],
  semantic: SemanticModel = semanticModel(model),
): ColumnList | undefined {
  const element = model.elements[table];
  if (element?.kind !== "table") return undefined;
  const byTarget = findingsByTarget(diagnostics);
  const lineage = new Map(
    semantic.physical.columns
      .filter((entry) => entry.table === table)
      .map((entry) => [entry.column, entry]),
  );
  const tableSystems = new Map(
    semantic.physical.tables.map((entry) => [entry.table, entry] as const),
  );
  const own = tableSystems.get(table);
  const rows = [...tableColumns(model, element)].sort(sourceOrder).map((column) => {
    const loaded = lineage.get(column.key);
    const end = column.maps === undefined ? undefined : canonicalMapping(model, column.maps).at(-1);
    const field = end === undefined ? undefined : model.elements[end];
    return compact({
      column: column.key,
      name: column.name,
      datatype: column.datatype,
      key: column.keyColumn,
      surrogate: column.surrogate,
      references:
        column.references !== undefined && model.elements[column.references]?.kind === "column"
          ? column.references
          : undefined,
      maps: column.maps,
      field: field?.kind === "field" ? field.key : undefined,
      object: field?.kind === "field" ? field.parent : undefined,
      role: column.references !== undefined && column.maps !== undefined,
      history: column.history,
      loadsFrom: loaded?.sources ?? [],
      ambiguous: loaded?.ambiguous ?? false,
      caveats: column.caveats,
      ...tableFindings(byTarget.get(column.key) ?? []),
      declaredAt: { file: column.provenance.file, range: column.provenance.range },
    });
  });
  const systems: Record<string, LandscapeKey> = {};
  const others = rows.flatMap((row) => [
    ...(row.references === undefined ? [] : [tableOfColumn(row.references)]),
    ...row.loadsFrom.map(tableOfColumn),
  ]);
  for (const other of [...new Set(others)].sort(compareElementKeys)) {
    const system = tableSystems.get(other)?.system;
    if (system !== undefined) systems[other] = system;
  }
  const referenced: ElementKey[] = [
    table,
    ...(own?.system === undefined ? [] : [own.system]),
    ...Object.values(systems),
    ...rows.flatMap((row) => [
      row.column,
      ...(row.references === undefined ? [] : [row.references, tableOfColumn(row.references)]),
      ...row.loadsFrom.flatMap((source) => [source, tableOfColumn(source)]),
      ...(row.field === undefined ? [] : [row.field]),
      ...(row.object === undefined ? [] : [row.object]),
    ]),
  ];
  return compact({
    table,
    role: own?.role ?? "source",
    system: own?.system,
    systems,
    rows,
    refs: elementRefs(model, referenced),
  });
}

/** By file, then position in it, then key: the order the author wrote the columns in. */
function sourceOrder(a: PhysicalColumn, b: PhysicalColumn): number {
  const at = a.provenance.range.start;
  const bt = b.provenance.range.start;
  return (
    compareStrings(a.provenance.file, b.provenance.file) ||
    at.line - bt.line ||
    at.character - bt.character ||
    compareElementKeys(a.key, b.key)
  );
}

/**
 * Bildet ab: the field and its object („Rechnungsnummer · Ausgangsrechnung“); for a `references`
 * column the role („Rechnungsempfänger (Rolle)“); empty for a column that maps nothing.
 */
export function columnMapsLabel(list: ColumnList, row: ColumnListRow): ViewLabel {
  if (row.field === undefined) return text("");
  const { refs } = list;
  const field = refs[row.field]?.name ?? row.field;
  if (row.role) return key("views.table.columns.role", { field });
  const object = row.object === undefined ? undefined : refs[row.object];
  return text(object === undefined ? field : `${field} · ${object.name}`);
}

/**
 * Lädt aus: the columns it is loaded from („RECHNUNGSKOPF.RECHNUNG_NR“, a column of another
 * system with its system: „KUNDE.BRANCHE (Lagerverwaltung)“); for a surrogate key or a
 * `references` column of a DWH table „Schlüssel des DWH“; empty otherwise.
 */
export function columnLoadsFromLabel(list: ColumnList, row: ColumnListRow): ViewLabel {
  if (row.loadsFrom.length > 0) {
    return text(
      row.loadsFrom
        .map((source) => {
          const system = list.systems[tableOfColumn(source)];
          const name = columnText(list.refs, source);
          return system === undefined || system === list.system
            ? name
            : `${name} (${nameOf(list.refs, system)})`;
        })
        .join(", "),
    );
  }
  if (list.role !== "source" && (row.surrogate || row.references !== undefined)) {
    return key("views.table.columns.dwhKey");
  }
  return text("");
}

/**
 * The „Spalten“ table's download as label rows (`tableTexts` → `tableCsv`, the web's `.xlsx`):
 * the header, then one row per column in the list's order; in Expert mode (`technical`) also the
 * DSL path and the source.
 */
export function columnListLabels(list: ColumnList, technical = false): TableLabelRows {
  const { refs } = list;
  return [
    [
      ...COLUMN_LIST_COLUMNS.map((column) => key(`views.table.columns.column.${column}`)),
      ...(technical ? TECHNICAL_COLUMNS.map((column) => key(`views.table.column.${column}`)) : []),
    ],
    ...list.rows.map((row) => [
      text(row.name),
      text(row.datatype ?? ""),
      row.key ? key("views.table.fields.keyField") : text(""),
      text(row.references === undefined ? "" : columnText(refs, row.references)),
      columnMapsLabel(list, row),
      columnLoadsFromLabel(list, row),
      text(row.caveats.join(" ")),
      ...(technical ? technicalCells(row.column, row.declaredAt) : []),
    ]),
  ];
}
