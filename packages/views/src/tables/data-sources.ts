import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type Diagnostic,
  type ElementKey,
  type LandscapeKey,
  type OrgDimension,
  type SchemaKey,
  type SemanticModel,
  type SourceLocation,
  semanticModel,
  type TableKind,
  type TableRole,
  tableColumns,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { compact } from "../graph-builder";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import { findingCountLabel, findingsByTarget, type TableFindings, tableFindings } from "./findings";
import {
  dslPath,
  key,
  nameOf,
  type TableLabelRows,
  TECHNICAL_COLUMNS,
  tablesText,
  technicalCells,
  text,
} from "./labels";
import { searchWords } from "./search";

/**
 * The Datenquellen table of Architektur (docs/product/views.md, „Datenquellen und DWH“): every
 * physical table as one row, „which tables are there: in which system, what they map, where they
 * load from“. It wraps the physical layer of the derived business model (`SemanticModel.physical`):
 * the tables, their systems, roles and loads are the physical model's; this table derives nothing of its own
 * (ADR-0015). The filter „Quellsysteme | DWH“ is `side`.
 */
export interface DataSources {
  /** By physical name, then key (`compareNames` of `deriveDataSources`). */
  readonly rows: readonly DataSourceRow[];
  /**
   * Every key the rows reference that resolves: the tables, their schemas, the systems and
   * containers the schemas name (with their systems), the data they hold.
   */
  readonly refs: ViewElementRefs;
}

/** The two lists of the filter „Quellsysteme | DWH“: source tables and DWH tables. */
export type DataSourceSide = "source" | "dwh";

/** The sides of the filter, in order; the page shows „Quellsysteme“ first. */
export const DATA_SOURCE_SIDES: readonly DataSourceSide[] = ["source", "dwh"];

export interface DataSourceRow extends TableFindings {
  readonly table: SchemaKey;
  /** The physical table name. */
  readonly name: string;
  readonly schema: SchemaKey;
  /** The schema's physical name. */
  readonly schemaName: string;
  /** The schema's database (`database`), as written. */
  readonly database?: string;
  /** The system or container the schema names (`system`), as declared, when it resolves. */
  readonly owner?: LandscapeKey;
  /** The table's system at system level (`TableLineage.system`); absent if none. */
  readonly system?: LandscapeKey;
  /** `source` for a source table (`role` `source`), else `dwh`. */
  readonly side: DataSourceSide;
  /** The derived role (`TableLineage.role`). */
  readonly role: TableRole;
  /** `kind date`: the date dimension (the role „Datum“). */
  readonly kind?: TableKind;
  /**
   * What the table `holds` (Bildet ab), the targets that resolve, in source order, each once
   * (list statements add up, duplicates included).
   */
  readonly holds: readonly DataKey[];
  /**
   * The org dimensions it holds (`holds site | legalEntity`), in source order, each once: a
   * repeated `holds site` stays „Werk“.
   */
  readonly holdsOrg: readonly OrgDimension[];
  /**
   * The master data and transaction data the table stores (`storage.objects`): what it
   * holds and the objects of the fields its non-`references` columns map, by key.
   */
  readonly stores: readonly DataKey[];
  /** Its number of columns. */
  readonly columns: number;
  /** The physical names of its columns, by key: what the search finds a column by. */
  readonly columnNames: readonly string[];
  /** The tables it loads from directly, without itself (`loadsFrom`), by key. */
  readonly loadsFrom: readonly SchemaKey[];
  /** The tables that load from it directly (Geladen in, `loadedBy`), by key. */
  readonly loadedInto: readonly SchemaKey[];
  /** Its dbt model (`dbt`). */
  readonly dbt?: string;
  /** Pitfalls of reading the table (`caveat`), in source order. */
  readonly caveats: readonly string[];
  /** The declaration block, for the Expert source link. */
  readonly declaredAt: SourceLocation;
}

/** What `filterDataSources` narrows by; every part is optional and they combine with "and". */
export interface DataSourcesFilter {
  /** „Quellsysteme“ (`source`) or „DWH“ (`dwh`). */
  readonly side?: DataSourceSide;
  /**
   * Free text: every word (case-insensitive) must occur in the table's physical name or DSL
   * path, a column's physical name, the schema's physical name or path, the database, or the
   * name or path of the system (or container) the schema names.
   */
  readonly text?: string;
  /** A system: the table's `system` (at system level). */
  readonly system?: LandscapeKey;
  /** Only tables with at least one finding. */
  readonly findings?: boolean;
}

/**
 * The Datenquellen table of `model` from `semantic` (default: `semanticModel(model)`; a caller
 * that has it passes it), with the findings of `diagnostics` whose target is a table or one of its
 * columns (a column's finding counts for its table: the list's Befunde is the table page's
 * „Befunde“, rail). Rows are sorted by physical name with `compareNames` (default: code
 * units; a page passes its locale's collator), then by key.
 */
export function deriveDataSources(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[] = [],
  semantic: SemanticModel = semanticModel(model),
  compareNames: (a: string, b: string) => number = compareStrings,
): DataSources {
  const byTarget = findingsByTarget(diagnostics);
  const stores = new Map<SchemaKey, DataKey[]>();
  for (const { data, tables } of semantic.physical.storage.objects) {
    for (const { table } of tables) {
      const list = stores.get(table);
      if (list === undefined) stores.set(table, [data]);
      else list.push(data);
    }
  }
  const rows = semantic.physical.tables
    .flatMap((lineage): DataSourceRow[] => {
      const table = model.elements[lineage.table];
      const schema = table?.kind === "table" ? model.elements[table.parent] : undefined;
      if (table?.kind !== "table" || schema?.kind !== "schema") return [];
      const columns = tableColumns(model, table);
      const found = [table.key, ...columns.map((column) => column.key)].flatMap(
        (target) => byTarget.get(target) ?? [],
      );
      return [
        compact({
          table: table.key,
          name: table.name,
          schema: schema.key,
          schemaName: schema.name,
          database: schema.database,
          owner:
            schema.system !== undefined && model.elements[schema.system] !== undefined
              ? schema.system
              : undefined,
          system: lineage.system,
          side: lineage.role === "source" ? "source" : "dwh",
          role: lineage.role,
          kind: table.tableKind,
          holds: [...new Set(table.holds)].filter((data) => model.elements[data] !== undefined),
          holdsOrg: [...new Set(table.holdsOrg)],
          stores: [...(stores.get(table.key) ?? [])].sort(compareElementKeys),
          columns: columns.length,
          columnNames: columns.map((column) => column.name),
          loadsFrom: lineage.loadsFrom,
          loadedInto: lineage.loadedBy,
          dbt: table.dbt,
          caveats: table.caveats,
          ...tableFindings(found),
          declaredAt: { file: table.provenance.file, range: table.provenance.range },
        }),
      ];
    })
    .sort((a, b) => compareNames(a.name, b.name) || compareElementKeys(a.table, b.table));
  const referenced: ElementKey[] = rows.flatMap((row) => [
    row.table,
    row.schema,
    ...(row.owner === undefined ? [] : [row.owner]),
    ...(row.system === undefined ? [] : [row.system]),
    ...row.holds,
    ...row.stores,
    ...row.loadsFrom,
    ...row.loadedInto,
  ]);
  return { rows, refs: elementRefs(model, referenced) };
}

/**
 * The rows of `sources` that pass `filter`, in the table's order. An empty filter keeps every
 * row.
 */
export function filterDataSources(
  sources: DataSources,
  filter: DataSourcesFilter,
): DataSourceRow[] {
  const words = searchWords(filter.text);
  return sources.rows.filter((row) => {
    if (filter.side !== undefined && row.side !== filter.side) return false;
    if (filter.system !== undefined && row.system !== filter.system) return false;
    if (filter.findings === true && row.severity === undefined) return false;
    if (words.length === 0) return true;
    const searched = searchText(sources.refs, row);
    return words.every((word) => searched.includes(word));
  });
}

/** What the search reads of a row, lower-cased. */
function searchText(refs: ViewElementRefs, row: DataSourceRow): string {
  const named = (element: ElementKey | undefined): string[] =>
    element === undefined ? [] : [nameOf(refs, element), dslPath(element)];
  return [
    row.name,
    dslPath(row.table),
    ...row.columnNames,
    row.schemaName,
    dslPath(row.schema),
    row.database ?? "",
    ...named(row.owner),
    ...named(row.system),
  ]
    .join("\n")
    .toLowerCase();
}

/**
 * The count line of the shown rows, as groups of labels: the page joins the labels of a group
 * with a space and the groups with " · " („3 Tabellen in 2 Systemen · 9 Spalten“, on „DWH“ „3
 * Tabellen in 1 DWH · 14 Spalten“). Systems are counted at system level; a table without a
 * resolving system counts for none.
 */
export function dataSourcesLine(
  rows: readonly DataSourceRow[],
  side: DataSourceSide,
): readonly (readonly ViewLabel[])[] {
  const systems = new Set(rows.flatMap((row) => (row.system === undefined ? [] : [row.system])));
  const columns = rows.reduce((sum, row) => sum + row.columns, 0);
  return [
    [
      key("views.table.sources.line.tables", { count: rows.length }),
      key(`views.table.sources.line.${side === "source" ? "systems" : "dwh"}`, {
        count: systems.size,
      }),
    ],
    [key("views.table.sources.line.columns", { count: columns })],
  ];
}

/** The columns of each list, in order (the download splits System and Schema). */
export const DATA_SOURCE_COLUMNS = {
  source: ["table", "system", "schema", "holds", "columns", "loadedInto", "findings"],
  dwh: ["table", "system", "schema", "role", "holds", "loadsFrom", "dbt", "findings"],
} as const satisfies Record<DataSourceSide, readonly string[]>;

/** Rolle: „Fakt“, „Dimension“, „Datum“ (the date dimension), „Sonstige“, „Quelle“. */
export function dataSourceRoleLabel(row: DataSourceRow): ViewLabel {
  return key(`views.table.sources.role.${row.kind === "date" ? "date" : row.role}`);
}

/**
 * Bildet ab: the names of the data the table holds; without, its org dimension („Werk“,
 * „Gesellschaft“) or, for the date dimension, „Kalender“. A table holding data and an org
 * dimension names the data (the page shows the org dimension from `holdsOrg`).
 */
export function dataSourceHoldsLabel(refs: ViewElementRefs, row: DataSourceRow): ViewLabel {
  if (row.holds.length > 0) return text(row.holds.map((data) => nameOf(refs, data)).join(", "));
  const [org, other] = row.holdsOrg;
  if (org !== undefined) {
    return key(`views.table.sources.holds.${other === undefined ? org : "siteAndLegalEntity"}`);
  }
  return row.kind === "date" ? key("views.table.sources.holds.date") : text("");
}

/** System: the system or container the schema names („ERP · ERP-Datenbank“). */
function systemLabel(refs: ViewElementRefs, row: DataSourceRow): ViewLabel {
  const owner = row.owner ?? row.system;
  return text(owner === undefined ? "" : nameOf(refs, owner));
}

/** Schema: the database and the physical schema name („ERPDB · dbo“). */
function schemaLabel(row: DataSourceRow): ViewLabel {
  return text(row.database === undefined ? row.schemaName : `${row.database} · ${row.schemaName}`);
}

/**
 * One list's download as label rows (`tableTexts` → `tableCsv`, the web's `.xlsx`): the header,
 * then one row per table of `rows` (the shown ones, in their order) with the list's columns
 * (`DATA_SOURCE_COLUMNS[side]`); in Expert mode (`technical`) also the DSL path and the source.
 * Tables are named by their physical name and system („RECHNUNGSPOS (ERP)“).
 */
export function dataSourcesLabels(
  sources: DataSources,
  side: DataSourceSide,
  rows: readonly DataSourceRow[] = filterDataSources(sources, { side }),
  technical = false,
): TableLabelRows {
  const { refs } = sources;
  const systems = new Map(sources.rows.map((row) => [row.table, row.system]));
  const cells: Record<string, (row: DataSourceRow) => ViewLabel> = {
    table: (row) => text(row.name),
    system: (row) => systemLabel(refs, row),
    schema: schemaLabel,
    role: dataSourceRoleLabel,
    holds: (row) => dataSourceHoldsLabel(refs, row),
    columns: (row) => text(String(row.columns)),
    loadedInto: (row) => text(tablesText(refs, row.loadedInto, systems)),
    loadsFrom: (row) => text(tablesText(refs, row.loadsFrom, systems)),
    dbt: (row) => text(row.dbt ?? ""),
    findings: findingCountLabel,
  };
  const columns = DATA_SOURCE_COLUMNS[side];
  return [
    [
      ...columns.map((column) => key(`views.table.sources.column.${column}`)),
      ...(technical ? TECHNICAL_COLUMNS.map((column) => key(`views.table.column.${column}`)) : []),
    ],
    ...rows.map((row) => [
      ...columns.map((column) => (cells[column] as (row: DataSourceRow) => ViewLabel)(row)),
      ...(technical ? technicalCells(row.table, row.declaredAt) : []),
    ]),
  ];
}
