/**
 * The Datenhoheitsmatrix by object: one row per master-data object, its groups folded
 * in unless the object is expanded. Pure and deterministic; the web never recomputes a cell.
 *
 * - **Collapsed:** the object's row and its group rows become one row (`fold: "collapsed"`). Its
 *   cell per system is the strongest of their cells in legend order (`MATRIX_CELL_KINDS`: F if the
 *   system leads any group, else K, else K~, else K!), with the leading elements, consumers and
 *   interfaces of all of them; the maintaining departments, the severity and the codes are those
 *   of all of them too.
 * - **Expanded:** the object's row (`fold: "expanded"`, its object-level consumers) and its group
 *   rows, as in the derived matrix. When a text filter kept only groups of the object, the row is
 *   the object's heading without cells.
 * - An object without groups keeps its one row, without `fold`.
 *
 * It takes the matrix as `filterMasterDataMatrix` left it: the columns stay, only the rows fold.
 */
import { compareElementKeys, type DataKey } from "@c4visual/model";
import { sortedUnique } from "../compare";
import { maxSeverity } from "../graph-builder";
import {
  MATRIX_CELL_KINDS,
  type ViewMatrix,
  type ViewMatrixCell,
  type ViewMatrixRow,
} from "../types";

export function foldMasterDataMatrix(
  matrix: ViewMatrix,
  expanded: ReadonlySet<DataKey>,
): ViewMatrix {
  const rows: ViewMatrixRow[] = [];
  for (const block of objectBlocks(matrix.rows)) {
    if (block.groups.length === 0) {
      if (block.row !== undefined) rows.push(block.row);
      continue;
    }
    if (expanded.has(block.object)) {
      rows.push({ ...(block.row ?? heading(block.object)), fold: "expanded" });
      rows.push(...block.groups);
    } else {
      rows.push(
        collapse(block.object, [...(block.row === undefined ? [] : [block.row]), ...block.groups]),
      );
    }
  }
  return { ...matrix, rows };
}

/**
 * The objects that a text filter expands: those whose groups `filtered` shows without the
 * object's own row, which `filterMasterDataMatrix` keeps only when the object itself matches.
 */
export function searchExpandedObjects(filtered: ViewMatrix): readonly DataKey[] {
  return objectBlocks(filtered.rows)
    .filter((block) => block.row === undefined && block.groups.length > 0)
    .map((block) => block.object);
}

/** The objects of `matrix` that have groups: those a chevron folds. */
export function foldableObjects(matrix: ViewMatrix): readonly DataKey[] {
  return objectBlocks(matrix.rows)
    .filter((block) => block.groups.length > 0)
    .map((block) => block.object);
}

interface ObjectBlock {
  readonly object: DataKey;
  /** The object's own row, absent when a filter dropped it. */
  readonly row: ViewMatrixRow | undefined;
  readonly groups: ViewMatrixRow[];
}

/** The rows per object, in their order (each object's rows are consecutive in the matrix). */
function objectBlocks(rows: readonly ViewMatrixRow[]): ObjectBlock[] {
  const blocks: { object: DataKey; row: ViewMatrixRow | undefined; groups: ViewMatrixRow[] }[] = [];
  for (const row of rows) {
    let block = blocks.at(-1);
    if (block?.object !== row.object) {
      block = { object: row.object, row: undefined, groups: [] };
      blocks.push(block);
    }
    if (row.level === "object") block.row = row;
    else block.groups.push(row);
  }
  return blocks;
}

/** The object's heading when a filter kept only its groups: no cells, no departments. */
function heading(object: DataKey): ViewMatrixRow {
  return { data: object, object, level: "object", maintainedBy: [], cells: [] };
}

function collapse(object: DataKey, rows: readonly ViewMatrixRow[]): ViewMatrixRow {
  const severity = maxSeverity(rows.flatMap((row) => row.severity ?? []));
  const codes = sortedUnique(rows.flatMap((row) => row.codes ?? []));
  return {
    data: object,
    object,
    level: "object",
    maintainedBy: sortedUnique(rows.flatMap((row) => row.maintainedBy)),
    cells: foldCells(rows.flatMap((row) => row.cells)),
    ...(severity === undefined ? {} : { severity }),
    ...(codes.length === 0 ? {} : { codes }),
    fold: "collapsed",
  };
}

/** One cell per system, by system key (the derived rows' order), the strongest kind of them. */
function foldCells(cells: readonly ViewMatrixCell[]): ViewMatrixCell[] {
  const bySystem = new Map<string, ViewMatrixCell[]>();
  for (const cell of cells) {
    const same = bySystem.get(cell.system);
    if (same === undefined) bySystem.set(cell.system, [cell]);
    else same.push(cell);
  }
  return [...bySystem.values()]
    .map((same): ViewMatrixCell => {
      const first = same[0] as ViewMatrixCell;
      return {
        system: first.system,
        kind: strongestKind(same.map((cell) => cell.kind)),
        leading: sortedUnique(same.flatMap((cell) => cell.leading)),
        consumers: sortedUnique(same.flatMap((cell) => cell.consumers)),
        interfaces: sortedUnique(same.flatMap((cell) => cell.interfaces)),
      };
    })
    .sort((a, b) => compareElementKeys(a.system, b.system));
}

function strongestKind(kinds: readonly ViewMatrixCell["kind"][]): ViewMatrixCell["kind"] {
  return MATRIX_CELL_KINDS.find((kind) => kinds.includes(kind)) ?? "consumerMissing";
}
