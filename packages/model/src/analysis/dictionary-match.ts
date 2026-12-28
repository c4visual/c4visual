/**
 * Which tables and columns of the model stand in an uploaded list of a system's tables (its data dictionary, ADR-0053 §9), and where the two say
 * something different. Nothing here is a finding: the list need not be complete, so a table it does not have is "not in the list" and no more. A name
 * that fits several is shown with all of them, never decided.
 */
import { foldIdentifier, schemaDialect } from "../dialect";
import type { LandscapeKey, SchemaKey } from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import type { PhysicalColumn, PhysicalSchema, PhysicalTable } from "../types/schema";
import type { SqlDialect } from "../types/values";
import { systemOf } from "./system-of";

/** A table as the list has it. `null`: the list does not say. */
export interface ListedTable {
  /** What the list knows it by. */
  readonly key: string;
  readonly database: string | null;
  readonly schema: string | null;
  readonly name: string;
  readonly columns: readonly ListedColumn[];
}

export interface ListedColumn {
  readonly name: string;
  readonly type: string | null;
  readonly key: boolean | null;
}

/** What the two sides say, when they say something different. */
export interface Difference<Value> {
  readonly model: Value;
  readonly list: Value;
}

export interface ColumnMatch {
  readonly column: SchemaKey;
  /** The columns of the listed table it can be, by their names as written: none, one or several. */
  readonly found: readonly string[];
  /** Only of a column that is found once, and only where both sides say something. */
  readonly type?: Difference<string>;
  readonly key?: Difference<boolean>;
}

export interface TableMatch {
  readonly table: SchemaKey;
  /** The keys of the listed tables it can be: none, one or several. */
  readonly found: readonly string[];
  /** Of a table that is found once, all its columns by their key; else empty. */
  readonly columns: readonly ColumnMatch[];
}

/** The tables the model describes for a system, those of its modules and containers included, by their key. */
export function describedTables(model: CompanyModel, system: LandscapeKey): PhysicalTable[] {
  return elementsOfKind(model, "table").filter(({ parent }) => {
    const of = schemaOf(model, parent)?.system;
    return of !== undefined && systemOf(model, of) === system;
  });
}

/**
 * Looks each table the model describes for `system` up in `listed`, which has to hold every table of the list with one of their names, in whatever
 * case. A database and a schema count where both sides name one.
 */
export function matchDictionary(
  model: CompanyModel,
  system: LandscapeKey,
  listed: readonly ListedTable[],
): TableMatch[] {
  // The coarsest way two names can be the same; the dialect decides among these.
  const byName = Map.groupBy(listed, ({ name }) => name.toUpperCase());
  const columnsOf = Map.groupBy(elementsOfKind(model, "column"), ({ parent }) => parent);
  return describedTables(model, system).map((table) => {
    const schema = schemaOf(model, table.parent) as PhysicalSchema;
    const dialect = schemaDialect(model, schema);
    const isSame = (ours: string | undefined, theirs: string | null) =>
      ours === undefined || theirs === null || sameName(ours, theirs, dialect);
    const found = (byName.get(table.name.toUpperCase()) ?? []).filter(
      (one) =>
        sameName(table.name, one.name, dialect) &&
        isSame(schema.name, one.schema) &&
        isSame(schema.database, one.database),
    );
    const [only] = found;
    return {
      table: table.key,
      found: found.map(({ key }) => key),
      columns:
        found.length === 1 && only !== undefined
          ? matchColumns(columnsOf.get(table.key) ?? [], only.columns, dialect)
          : [],
    };
  });
}

function matchColumns(
  columns: readonly PhysicalColumn[],
  listed: readonly ListedColumn[],
  dialect: SqlDialect | undefined,
): ColumnMatch[] {
  const byName = Map.groupBy(listed, ({ name }) => foldIdentifier(name, dialect));
  return columns.map((column) => {
    const found = byName.get(foldIdentifier(column.name, dialect)) ?? [];
    const [only] = found;
    const match = { column: column.key, found: found.map(({ name }) => name) };
    if (found.length !== 1 || only === undefined) return match;
    const { datatype, keyColumn } = column;
    const { type, key } = only;
    return {
      ...match,
      ...(datatype !== undefined && type !== null && !isSameType(datatype, type)
        ? { type: { model: datatype, list: type } }
        : {}),
      ...(key !== null && key !== keyColumn ? { key: { model: keyColumn, list: key } } : {}),
    };
  });
}

const sameName = (one: string, other: string, dialect: SqlDialect | undefined) =>
  foldIdentifier(one, dialect) === foldIdentifier(other, dialect);

/**
 * Whether two types are written alike, upper and lower case and spaces aside. Many lists give a type without its length, and that says nothing against one
 * that has it. Two names for one type (`int`, `integer`) are different here: which are the same depends on the database, and nobody guesses.
 */
export function isSameType(one: string, other: string): boolean {
  const [a, b] = [typeParts(one), typeParts(other)];
  return a.name === b.name && (a.length === "" || b.length === "" || a.length === b.length);
}

function typeParts(type: string): { readonly name: string; readonly length: string } {
  const text = type.toUpperCase().replace(/\s+/g, "");
  const open = text.indexOf("(");
  const close = text.indexOf(")", open);
  if (open < 0 || close < 0) return { name: text, length: "" };
  // `timestamp(6) with time zone`: the length stands inside the name.
  return { name: text.slice(0, open) + text.slice(close + 1), length: text.slice(open + 1, close) };
}

function schemaOf(model: CompanyModel, key: SchemaKey): PhysicalSchema | undefined {
  const element = model.elements[key];
  return element?.kind === "schema" ? element : undefined;
}
