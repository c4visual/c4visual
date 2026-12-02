import type { DataKey, LandscapeKey, SchemaKey } from "../keys";
import type { ElementBase } from "./common";
import type { DataPath } from "./measure";
import type { HistoryRole, OrgDimension, SqlDialect, TableKind } from "./values";

/**
 * `schema` (spec §8, spec 1.2, ADR-0042 §1): exactly one physical schema of one system or
 * container. Key `schema:<id>`; its display name (`name`) is the physical schema name. Declared
 * only in catalog files (C4V-FILE-002 elsewhere), never `local`, one block per schema (two blocks
 * for the same system, database and schema are C4V-SRC-014). Its tables and columns are elements
 * of their own with a `parent`.
 */
export interface PhysicalSchema extends ElementBase<"schema", "schema"> {
  /** The system or container the schema belongs to (`system`). */
  readonly system?: LandscapeKey;
  /** The database the schema is in (`database "ERPDB"`). */
  readonly database?: string;
  /** Where the schema's loads land (`landing "BIDW" "raw_erp"`). */
  readonly landing?: SchemaLanding;
  /**
   * The declared dialect (`dialect`), overriding the container's `technology`; absent when not
   * written or outside `SQL_DIALECTS`. The dialect in effect is `schemaDialect`.
   */
  readonly dialect?: SqlDialect;
  /** Pitfalls of reading the schema's data (`caveat`, spec 1.2), in source order. */
  readonly caveats: readonly string[];
}

/**
 * `landing "<database>" "<schema>"` (ADR-0042 §9): where a source schema's loads land; dbt sources
 * read it. Landed tables keep the source's physical names.
 */
export interface SchemaLanding {
  readonly database: string;
  readonly schema: string;
}

/**
 * `table` (spec 1.2): a table of a physical schema. Key `schema:<schema>.<table>`; its display
 * name (`name`) is the physical table name. A physical rename edits the name and keeps the key.
 */
export interface PhysicalTable extends ElementBase<"table", "schema"> {
  /** The schema. */
  readonly parent: SchemaKey;
  /**
   * What the table stores (`holds`, ADR-0042 §2): masterData, groups and transaction data, in
   * source order. An object holds its key group, a group that group (`tableHeldGroups`, which
   * adds the groups of the fields the columns map). May dangle after a REF error.
   */
  readonly holds: readonly DataKey[];
  /**
   * The org dimensions the table stores (`holds site`, `holds legalEntity`, ADR-0042 §5), in
   * source order: an org dimension table, whose single `key` column is the org code
   * (`orgCodeColumn`).
   */
  readonly holdsOrg: readonly OrgDimension[];
  /**
   * The table's kind (`kind date`, ADR-0042 §6): `date` for the date dimension, whose date column
   * is `dateDimensionColumn`'s. Absent when not written or outside `TABLE_KINDS`.
   */
  readonly tableKind?: TableKind;
  /**
   * The tables the table loads from (`loadsFrom`, ADR-0042 §7), in source order: read
   * transitively (`tableLoadSources`); itself for an incremental load. A table that loads from
   * one is a DWH table (`tableRole`). May dangle after a REF error, or name a schema or column
   * after C4V-REF-002.
   */
  readonly loadsFrom: readonly SchemaKey[];
  /**
   * The table's dbt model (`dbt "fct_sales"`, ADR-0042 §9): a dbt node name, unique per system
   * (C4V-SRC-018), on a DWH table (C4V-SRC-017 on a source table).
   */
  readonly dbt?: string;
  /** Pitfalls of reading the table (`caveat`, spec 1.2), in source order. */
  readonly caveats: readonly string[];
}

/**
 * `column` (spec 1.2): a column of a table. Key `schema:<schema>.<table>.<column>`; its display
 * name (`name`) is the physical column name.
 */
export interface PhysicalColumn extends ElementBase<"column", "schema"> {
  /** The table. */
  readonly parent: SchemaKey;
  /** `true` for a key column (`key`): part of the table's key (several make a compound key). */
  readonly keyColumn: boolean;
  /** The physical type as written (`datatype "NVARCHAR(10)"`), never checked. */
  readonly datatype?: string;
  /**
   * The field the column stores (`maps`), a field path (ADR-0040 §4) as written, the header
   * segment of `<line>.<header> -> <field>` left out as in a measure's paths (`DataPath`). Its
   * identity and canonical form are `canonicalMapping`'s.
   */
  readonly maps?: DataPath;
  /**
   * The line a `maps` path is written from through its header (`maps rechnungsposition.rechnung
   * -> datum` → `data:rechnungsposition`): the header segment names no field, so `maps` leaves it
   * out and this keeps that the path was written so (C4V-SRC-015). Absent for a path from a field.
   */
  readonly mapsLine?: DataKey;
  /**
   * The column a physical foreign key points to (`references bi_mart.dim_kunde.kunde_key`,
   * ADR-0042 §2): a `key` column of another table (C4V-SRC-019). On such a column `maps` names
   * the role the key stands for, not the column's value, so it is outside value lineage and
   * C4V-SRC-013. May dangle after a REF error, or name a table or schema after C4V-REF-002.
   */
  readonly references?: SchemaKey;
  /**
   * `true` for a surrogate key (`surrogate`): a DWH-generated key column that maps nothing
   * (ADR-0042 §2).
   */
  readonly surrogate: boolean;
  /**
   * The validity role of a dimension's column (`history from | to | current`, ADR-0042 §4).
   * Absent when not written or outside `HISTORY_ROLES`.
   */
  readonly history?: HistoryRole;
  /** Pitfalls of reading the column (`caveat`, spec 1.2), in source order. */
  readonly caveats: readonly string[];
}

/** Elements of namespace `schema`. */
export type PhysicalElement = PhysicalSchema | PhysicalTable | PhysicalColumn;
