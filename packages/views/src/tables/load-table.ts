import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type ElementKey,
  type InterfaceKey,
  type LandscapeKey,
  type SchemaKey,
  type SemanticModel,
  semanticModel,
  type Trigger,
  tableLoads,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { compact } from "../graph-builder";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import { key, nameOf, namesOf, rhythmLabel, type TableLabelRows, tablesText, text } from "./labels";

/**
 * The loads of the physical tables (docs/product/views.md, „Datenquellen und DWH“: „Lädt aus“,
 * „Geladen in“, „Geladen über“): one row per direct load, from →
 * into, with the data it carries, the interfaces that cover it and their rhythm (the load rhythm
 * comes from the interface, ADR-0042 §7). The loads are the physical model's (`TableLineage.loadsFrom`); the
 * data and the covering interfaces `tableLoads`' of `packages/model`, the reading of C4V-SRC-005:
 * this table derives nothing of its own.
 */
export interface LoadTable {
  /** By the loading table's name, then key, then the source table's name, then key. */
  readonly rows: readonly LoadTableRow[];
  /**
   * Every key the rows reference that resolves: both tables, their systems, the carried data and
   * the covering interfaces.
   */
  readonly refs: ViewElementRefs;
  /**
   * The master-data object of every carried attribute group (group → object), in key order: the
   * Daten column shows a group with its object („Kundenstamm · Kontaktdaten“).
   */
  readonly objects: Readonly<Record<string, DataKey>>;
}

export interface LoadTableRow {
  /** The table loaded from. */
  readonly from: SchemaKey;
  /** The loading table. */
  readonly into: SchemaKey;
  /** The systems of both tables at system level (`tableSystem`); absent if none resolves. */
  readonly fromSystem?: LandscapeKey;
  readonly intoSystem?: LandscapeKey;
  /** The attribute groups the load carries (both tables hold them), by key. */
  readonly data: readonly DataKey[];
  /** The interfaces that bring the data from `fromSystem` to `intoSystem`, by key, with rhythm. */
  readonly interfaces: readonly LoadInterface[];
  /** The groups no interface brings (C4V-SRC-005), by key; empty for a load within one system. */
  readonly uncovered: readonly DataKey[];
}

/** An interface that covers a load, with its rhythm. */
export interface LoadInterface {
  readonly interface: InterfaceKey;
  /** Its `trigger`: the load's rhythm. */
  readonly trigger?: Trigger;
}

/** What `filterLoadTable` narrows by; the parts combine with "and". */
export interface LoadTableFilter {
  /** A table: the loads into it or from it (a table page's „Lädt aus“ and „Geladen in“). */
  readonly table?: SchemaKey;
  /** A system: the loads from it or into it, at system level. */
  readonly system?: LandscapeKey;
}

/**
 * The loads of `model` from `semantic` (default: `semanticModel(model)`; a caller that has it
 * passes it). Tables are ordered by physical name with `compareNames` (default: code units; a page
 * passes its locale's collator), then by key.
 */
export function deriveLoadTable(
  model: CompanyModel,
  semantic: SemanticModel = semanticModel(model),
  compareNames: (a: string, b: string) => number = compareStrings,
): LoadTable {
  const covered = new Map(tableLoads(model).map((load) => [`${load.table} ${load.from}`, load]));
  const name = (table: SchemaKey): string => model.elements[table]?.name ?? table;
  const rows = semantic.physical.tables
    .flatMap((lineage) =>
      lineage.loadsFrom.map((from): LoadTableRow => {
        const load = covered.get(`${lineage.table} ${from}`);
        return compact({
          from,
          into: lineage.table,
          fromSystem: load?.fromSystem,
          intoSystem: lineage.system,
          data: load?.data ?? [],
          interfaces: (load?.interfaces ?? []).map((iface) => {
            const element = model.elements[iface];
            return compact({
              interface: iface,
              trigger: element?.kind === "interface" ? element.trigger : undefined,
            });
          }),
          uncovered: load?.uncovered ?? [],
        });
      }),
    )
    .sort(
      (a, b) =>
        compareNames(name(a.into), name(b.into)) ||
        compareElementKeys(a.into, b.into) ||
        compareNames(name(a.from), name(b.from)) ||
        compareElementKeys(a.from, b.from),
    );
  const objects: Record<string, DataKey> = {};
  for (const data of [...new Set(rows.flatMap((row) => row.data))].sort(compareElementKeys)) {
    const element = model.elements[data];
    if (element?.kind === "attributeGroup") objects[data] = element.parent;
  }
  const referenced: ElementKey[] = [
    ...rows.flatMap((row) => [
      row.from,
      row.into,
      ...(row.fromSystem === undefined ? [] : [row.fromSystem]),
      ...(row.intoSystem === undefined ? [] : [row.intoSystem]),
      ...row.data,
      ...row.interfaces.map((entry) => entry.interface),
    ]),
    ...Object.values(objects),
  ];
  return { rows, refs: elementRefs(model, referenced), objects };
}

/** The rows of `loads` that pass `filter`, in the table's order. */
export function filterLoadTable(loads: LoadTable, filter: LoadTableFilter): LoadTableRow[] {
  return loads.rows.filter(
    (row) =>
      (filter.table === undefined || row.from === filter.table || row.into === filter.table) &&
      (filter.system === undefined ||
        row.fromSystem === filter.system ||
        row.intoSystem === filter.system),
  );
}

/** A carried group by name, with its object („Kundenstamm · Kontaktdaten“). */
export function loadDataText(loads: LoadTable, data: DataKey): string {
  const object = loads.objects[data];
  const name = nameOf(loads.refs, data);
  return object === undefined ? name : `${nameOf(loads.refs, object)} · ${name}`;
}

/** The columns of the loads table, in order. */
export const LOAD_TABLE_COLUMNS = ["from", "into", "data", "interface", "rhythm"] as const;

/**
 * The loads table's download as label rows (`tableTexts` → `tableCsv`, the web's `.xlsx`): the
 * header, then for each load of `rows` (the shown ones, in their order) one row per covering
 * interface with its rhythm (a cell holds one rhythm), or one row with both empty. Tables are
 * named by their physical name and system („RECHNUNGSPOS (ERP)“).
 */
export function loadTableLabels(
  loads: LoadTable,
  rows: readonly LoadTableRow[] = loads.rows,
): TableLabelRows {
  const { refs } = loads;
  const systems = new Map<SchemaKey, LandscapeKey | undefined>();
  for (const row of loads.rows) {
    systems.set(row.from, row.fromSystem);
    systems.set(row.into, row.intoSystem);
  }
  return [
    LOAD_TABLE_COLUMNS.map((column) => key(`views.table.loads.column.${column}`)),
    ...rows.flatMap((row) => {
      const load: ViewLabel[] = [
        text(tablesText(refs, [row.from], systems)),
        text(tablesText(refs, [row.into], systems)),
        text(row.data.map((data) => loadDataText(loads, data)).join(", ")),
      ];
      if (row.interfaces.length === 0) return [[...load, text(""), text("")]];
      return row.interfaces.map((entry) => [
        ...load,
        namesOf(refs, [entry.interface]),
        rhythmLabel(entry.trigger),
      ]);
    }),
  ];
}
