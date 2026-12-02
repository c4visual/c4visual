import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type DataPath,
  type DimensionRef,
  type ElementKey,
  type SemanticModel,
  type SnapshotKind,
  type SourceLocation,
  semanticModel,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { compact } from "../graph-builder";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import {
  key,
  nameOf,
  type TableLabelRows,
  TECHNICAL_COLUMNS,
  technicalCells,
  text,
} from "./labels";

/**
 * The bus matrix of the Datenmodell tab (docs/product/views.md, „Kennzahlen und Daten“, the
 * Datenhoheitsmatrix look): rows are the records (facts), columns the dimensions they reach
 * (Stammdaten, Werk, Gesellschaft, Zeit), each cell names the roles („Auftraggeber,
 * Warenempfänger“). A table wrapping the derived business model (`semanticModel`): it derives
 * nothing of its own (ADR-0015). No scenario overlay.
 */
export interface BusMatrixTable {
  /** Master data by name, then key; then Werk (`site`), Gesellschaft (`legalEntity`), Zeit. */
  readonly columns: readonly BusMatrixColumn[];
  /** One per fact, by name, then key. */
  readonly rows: readonly BusMatrixTableRow[];
  /** Every key the rows and columns reference that resolves: facts, master data, fields. */
  readonly refs: ViewElementRefs;
}

/** A column: a dimension of the derived model, or `time` (the records' date fields). */
export type BusMatrixColumn = DimensionRef | "time";

/** One role of a dimension in a fact: the field path (`Auftraggeber → Kundengruppe`). */
export interface BusMatrixRole {
  readonly path: DataPath;
  /**
   * The `partOf` header whose field the path starts at: a line reaches its header's dimensions
   * (ADR-0040 §4). Absent when the path starts at a field of the fact itself.
   */
  readonly viaHeader?: DataKey;
}

/** A cell: the roles of one column in one fact. Only cells with a role exist. */
export interface BusMatrixTableCell {
  readonly column: BusMatrixColumn;
  /** As the derived model orders them: by path. */
  readonly roles: readonly BusMatrixRole[];
}

export interface BusMatrixTableRow {
  readonly fact: DataKey;
  readonly name: string;
  /** The header (`partOf`), when it is transaction data. */
  readonly header?: DataKey;
  /** The grain's label (`grain "…"`). */
  readonly grain?: string;
  readonly snapshot?: SnapshotKind;
  /** In the order of `columns`, only the columns with a role. */
  readonly cells: readonly BusMatrixTableCell[];
  /** The declaration block, for the Expert source link. */
  readonly declaredAt: SourceLocation;
}

/** The org dimensions and time, after the master data, in this order. */
const TRAILING_COLUMNS: readonly BusMatrixColumn[] = ["site", "legalEntity", "time"];

/**
 * The bus matrix of `model`: the facts × dimensions of `semantic` (default: `semanticModel(model)`;
 * a caller that has it passes it) with the date fields of each record as the column Zeit. Rows
 * and master-data columns are sorted by name with `compareNames` (default: code units, the same
 * in every runtime; a page passes its locale's collator), then by key.
 */
export function deriveBusMatrix(
  model: CompanyModel,
  semantic: SemanticModel = semanticModel(model),
  compareNames: (a: string, b: string) => number = compareStrings,
): BusMatrixTable {
  const nameOfKey = (element: ElementKey) => model.elements[element]?.name ?? element;
  const byName = (a: ElementKey, b: ElementKey) =>
    compareNames(nameOfKey(a), nameOfKey(b)) || compareElementKeys(a, b);
  const cellsOf = new Map<DataKey, Map<BusMatrixColumn, DataPath[]>>();
  for (const cell of semantic.busMatrix.cells) {
    const columns = cellsOf.get(cell.fact) ?? new Map<BusMatrixColumn, DataPath[]>();
    columns.set(cell.dimension, [...cell.roles]);
    cellsOf.set(cell.fact, columns);
  }
  const hasTime = semantic.facts.some((fact) => fact.timeRoles.length > 0);
  for (const fact of semantic.facts) {
    if (fact.timeRoles.length === 0) continue;
    const columns = cellsOf.get(fact.fact) ?? new Map<BusMatrixColumn, DataPath[]>();
    columns.set("time", [...fact.timeRoles]);
    cellsOf.set(fact.fact, columns);
  }
  const masterData = semantic.busMatrix.dimensions.filter(isMasterData).sort(byName);
  const columns: BusMatrixColumn[] = [
    ...masterData,
    ...TRAILING_COLUMNS.filter((column) =>
      column === "time" ? hasTime : semantic.busMatrix.dimensions.includes(column),
    ),
  ];
  const rows = semantic.facts
    .map((fact) => fact.fact)
    .sort(byName)
    .flatMap((factKey): BusMatrixTableRow[] => {
      const element = model.elements[factKey];
      if (element?.kind !== "transactionData") return [];
      const fact = semantic.facts.find((candidate) => candidate.fact === factKey);
      const byColumn = cellsOf.get(factKey);
      const cells = columns.flatMap((column): BusMatrixTableCell[] => {
        const paths = byColumn?.get(column);
        if (paths === undefined || paths.length === 0) return [];
        return [{ column, roles: paths.map((path) => role(model, factKey, path)) }];
      });
      return [
        compact({
          fact: factKey,
          name: element.name,
          header: fact?.header,
          grain: fact?.grain,
          snapshot: fact?.snapshot,
          cells,
          declaredAt: { file: element.provenance.file, range: element.provenance.range },
        }),
      ];
    });
  const referenced: ElementKey[] = [
    ...masterData,
    ...rows.flatMap((row) => [
      row.fact,
      ...(row.header === undefined ? [] : [row.header]),
      ...row.cells.flatMap((cell) =>
        cell.roles.flatMap((r) => [...r.path, ...(r.viaHeader === undefined ? [] : [r.viaHeader])]),
      ),
    ]),
  ];
  return { columns, rows, refs: elementRefs(model, referenced) };
}

function role(model: CompanyModel, fact: DataKey, path: DataPath): BusMatrixRole {
  const first = path[0] === undefined ? undefined : model.elements[path[0]];
  const parent = first?.kind === "field" ? first.parent : undefined;
  return parent === undefined || parent === fact ? { path } : { path, viaHeader: parent };
}

/** A role as the cell reads it: the names of the path's fields, `Auftraggeber → Kundengruppe`. */
export function busMatrixRoleText(refs: ViewElementRefs, path: DataPath): string {
  return path.map((field) => nameOf(refs, field)).join(" → ");
}

/** A column's header: the master data's name, else the generated label. */
function columnLabel(refs: ViewElementRefs, column: BusMatrixColumn): ViewLabel {
  return isMasterData(column)
    ? text(nameOf(refs, column))
    : key(`views.table.busMatrix.column.${column}`);
}

/** A master-data column (not Werk, Gesellschaft or Zeit). */
function isMasterData(column: BusMatrixColumn): column is DataKey {
  return !TRAILING_COLUMNS.includes(column);
}

/**
 * The bus matrix's download as label rows (`tableTexts` → `tableCsv`, the web's `.xlsx`): the
 * header (Bewegungsdaten, then the columns), then one row per fact of `rows` (the shown ones, in
 * their order), each cell its roles joined with ", " (empty without one), in Expert mode
 * (`technical`) also the DSL path and the source.
 */
export function busMatrixLabels(
  table: BusMatrixTable,
  rows: readonly BusMatrixTableRow[] = table.rows,
  technical = false,
): TableLabelRows {
  const { refs } = table;
  const header = [
    key("views.table.busMatrix.column.fact"),
    ...table.columns.map((column) => columnLabel(refs, column)),
    ...(technical ? TECHNICAL_COLUMNS.map((column) => key(`views.table.column.${column}`)) : []),
  ];
  return [
    header,
    ...rows.map((row) => [
      text(row.name),
      ...table.columns.map((column) => {
        const cell = row.cells.find((candidate) => candidate.column === column);
        return text((cell?.roles ?? []).map((r) => busMatrixRoleText(refs, r.path)).join(", "));
      }),
      ...(technical ? technicalCells(row.fact, row.declaredAt) : []),
    ]),
  ];
}
