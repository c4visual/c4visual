// The rows of a table: which value stands in which column (figures.ts, #1021).
import { isSign, markCases, unitNamed } from "./units";

/** One for all tables with the same head. */
export interface Table {
  readonly id: number;
  readonly heads: readonly string[];
  /** Where its columns stand in another table, as far as it was asked for. */
  readonly known: Map<Table, readonly (number | undefined)[]>;
}

export interface Cell {
  readonly column: number;
  readonly text: string;
  /** What it says, whatever the way it is written. */
  readonly key: string;
}

export interface Row {
  readonly table: Table;
  readonly cells: readonly Cell[];
  readonly keys: ReadonlySet<string>;
  readonly byColumn: ReadonlyMap<number, string>;
  /** The same for rows that have the same in the same columns. */
  readonly name: string;
}

export interface HeadUnit {
  readonly column: number;
  readonly unit: string;
}

/** The table with this head among those that were met. */
export function tableOf(heads: readonly string[], met: Map<string, Table>): Table {
  const name = heads.join("\n");
  const table = met.get(name) ?? { id: met.size, heads, known: new Map() };
  met.set(name, table);
  return table;
}

export const rowOf = (table: Table, cells: readonly Cell[]): Row => ({
  ...{ table, cells },
  keys: new Set(cells.map(({ key }) => key)),
  byColumn: new Map(cells.map(({ column, key }) => [column, key])),
  name: [table.id, ...cells.map(({ column, key }) => `${column} ${key}`)].join("\n"),
});

/** The columns by their heads; `undefined` for a head that is empty or stands there more than once. */
function byName(table: Table): Map<string, number | undefined> {
  const all = new Map<string, number | undefined>();
  for (const [column, head] of table.heads.entries()) {
    const name = head
      .toLowerCase()
      .replace(/[^\p{L}\p{N}%‰°]+/gu, " ")
      .trim();
    all.set(name, all.has(name) || name === "" ? undefined : column);
  }
  return all;
}

/**
 * Where each column of a table stands in another one: under the same head, wherever that was moved. Those whose head is not there are taken in their order when there are as many of
 * them in both; else nobody knows, and `undefined` says so.
 */
function columnsIn(one: Table, other: Table): readonly (number | undefined)[] {
  const known = one.known.get(other);
  if (known !== undefined) return known;
  const there = byName(other);
  const places = one.heads.map((): number | undefined => undefined);
  const taken = new Set<number>();
  for (const [name, column] of byName(one)) {
    const place = there.get(name);
    if (column === undefined || place === undefined) continue;
    places[column] = place;
    taken.add(place);
  }
  const free = [...other.heads.keys()].filter((column) => !taken.has(column));
  const open = [...places.keys()].filter((column) => places[column] === undefined);
  if (free.length === open.length)
    for (const [at, column] of open.entries()) places[column] = free[at];
  one.known.set(other, places);
  return places;
}

/** Whether a cell of a row stands in another column now: minimum and maximum were swapped, or a value went beside an empty cell. */
export function isMoved(one: Row | undefined, other: Row | undefined): boolean {
  if (one === undefined || other === undefined) return false;
  const columns = columnsIn(one.table, other.table);
  return one.cells.some(({ column, key }) => {
    const place = columns[column];
    return place !== undefined && other.byColumn.get(place) !== key && other.keys.has(key);
  });
}

/** „Pumpe: P1 – Druck max.: 2 bar“ */
export const shownRow = ({ table, cells }: Row) =>
  cells
    .map(({ column, text }) => `${table.heads[column] || `(${column + 1})`}: ${text}`)
    .join(" – ");

/** The unit that the head of a column names at its end: „Druck in bar“, „Druck (bar)“, „Druck [bar]“, „Gewicht kg“. */
export function headUnitOf(head: string): string | undefined {
  const marked = markCases(head).toLowerCase().trim();
  const words = marked.split(/[\s()[\]]+/).filter((word) => word !== "");
  const word = words.at(-1) ?? "";
  return /[)\]]$/.test(marked) || words.at(-2) === "in" || isSign(word)
    ? unitNamed(word)
    : undefined;
}

/** Whether each unit of the head of a table still stands at its column. */
export function hasSameUnits(
  one: { readonly row: Row; readonly units: readonly HeadUnit[] },
  other: { readonly row: Row; readonly units: readonly HeadUnit[] },
): boolean {
  const columns = columnsIn(one.row.table, other.row.table);
  return one.units.every(({ column, unit }) =>
    other.units.some(
      (there) => there.unit === unit && there.column === (columns[column] ?? there.column),
    ),
  );
}
