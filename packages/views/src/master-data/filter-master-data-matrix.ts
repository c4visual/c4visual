/**
 * The Datenhoheitsmatrix at company size: the rows narrowed by a text, only the systems
 * that lead, and the columns ordered by how many rows a system leads. Pure and deterministic: the
 * order is the leading count (most first), then the key, so the ERP with most "L" cells comes
 * first and equal counts keep the key order of `deriveMasterDataMatrix`.
 */
import {
  compareElementKeys,
  type ElementKey,
  type LandscapeKey,
  parseElementKey,
} from "@c4visual/model";
import type { ViewMatrix, ViewMatrixRow } from "../types";

/** Column orders: by leading count (the default), or by key (the derived matrix's own order). */
export const MATRIX_COLUMN_ORDERS = ["leading", "key"] as const;

export type MatrixColumnOrder = (typeof MATRIX_COLUMN_ORDERS)[number];

export interface MasterDataMatrixFilter {
  /**
   * Free text: every word (case-insensitive) must occur in the row's object or data group, by
   * display name or DSL path. A group row also matches by its object.
   */
  readonly text?: string;
  /** Only the systems that lead at least one row of the whole matrix. */
  readonly leadingOnly?: boolean;
  /** The column order; `leading` when absent. */
  readonly order?: MatrixColumnOrder;
}

/** How many rows each column leads (an `L` cell), for every column of `matrix`. */
export function leadingCounts(matrix: ViewMatrix): ReadonlyMap<LandscapeKey, number> {
  const counts = new Map<LandscapeKey, number>(matrix.systems.map((system) => [system, 0]));
  for (const row of matrix.rows) {
    for (const cell of row.cells) {
      if (cell.kind !== "leading") continue;
      counts.set(cell.system, (counts.get(cell.system) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * The matrix narrowed by `filter`: the matching rows in their order, the shown columns in the
 * chosen order, each row's cells limited to the shown columns, the same refs. The counts behind
 * `leadingOnly` and the order are the whole matrix's, so typing a text does not move columns.
 */
export function filterMasterDataMatrix(
  matrix: ViewMatrix,
  filter: MasterDataMatrixFilter,
): ViewMatrix {
  const counts = leadingCounts(matrix);
  const count = (system: LandscapeKey) => counts.get(system) ?? 0;
  let systems =
    filter.leadingOnly === true
      ? matrix.systems.filter((system) => count(system) > 0)
      : [...matrix.systems];
  if ((filter.order ?? "leading") === "leading") {
    systems = systems.sort((a, b) => count(b) - count(a) || compareElementKeys(a, b));
  }
  const words = searchWords(filter.text);
  const shown = new Set(systems);
  const rows = matrix.rows
    .filter((row) => words.length === 0 || matches(matrix, row, words))
    .map(
      (row): ViewMatrixRow =>
        shown.size === matrix.systems.length
          ? row
          : { ...row, cells: row.cells.filter((cell) => shown.has(cell.system)) },
    );
  return { systems, rows, refs: matrix.refs };
}

function searchWords(text: string | undefined): string[] {
  return (text ?? "")
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word !== "");
}

/** Whether every word occurs in the row's object or group: display name or DSL path. */
function matches(matrix: ViewMatrix, row: ViewMatrixRow, words: readonly string[]): boolean {
  const named = (key: ElementKey): string[] => [
    matrix.refs[key]?.name ?? "",
    parseElementKey(key)?.path ?? key,
  ];
  const text = [...named(row.object), ...(row.data === row.object ? [] : named(row.data))]
    .join("\n")
    .toLowerCase();
  return words.every((word) => text.includes(word));
}
