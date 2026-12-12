import {
  FIELD_SHEET_COLUMNS,
  IMPORT_SHEET_KINDS,
  type ImportSheetKind,
  MEASURE_DISPLAY_ONLY_COLUMNS,
  MEASURE_SHEET_COLUMNS,
  TABLE_SHEET_COLUMNS,
} from "@c4visual/api-contract";
import { getResources, locales } from "@c4visual/i18n";
import { WELL_KNOWN_PROPERTIES, type WellKnownPropertyKey } from "@c4visual/model";

// The columns of the content sheets (ADR-0032 "Formats", with the capabilities sheet and
// "Genutzt von"): which header names which field. A header matches a column by its de or en
// label (`import.column.<kind>.<column>` of
// `packages/i18n`, the labels the template writes) or its DSL keyword, case- and
// space-insensitive. A property column is `<label>: <key>` with the label `Eigenschaft`,
// `Property` or `properties` (`import.column.property`): `Eigenschaft: lifecycle`. On the systems
// sheet the well-known properties (spec §5) also have a column of their own, named by their
// de or en label (`enums:wellKnownProperty`: `Lebenszyklus`, `Contract end`) or their key.
// The Kennzahlenhandbuch (`measures`, ADR-0032 update 2026-11-28) has its column ids in
// `packages/api-contract` (`MEASURE_SHEET_COLUMNS`) and no property columns; so has the fields
// sheet (`fields`: `FIELD_SHEET_COLUMNS`): ADR-0032 lists its columns, none for properties;
// and the tables sheet (`tables`: `TABLE_SHEET_COLUMNS`), whose headers also read the
// column names of a database's `INFORMATION_SCHEMA.COLUMNS` export (`INFORMATION_SCHEMA_ALIASES`).

/** The columns of each content kind, in the template's order. */
export const SHEET_COLUMNS = {
  systems: [
    "id",
    "name",
    "category",
    "vendor",
    "owner",
    "usedBy",
    "level",
    "sites",
    "external",
    "url",
    "tags",
    "description",
  ],
  interfaces: [
    "id",
    "name",
    "source",
    "target",
    "bidirectional",
    "protocol",
    "format",
    "trigger",
    "middleware",
    "carries",
    "owner",
    "description",
  ],
  masterData: [
    "id",
    "name",
    "group",
    "groupId",
    "key",
    "owner",
    "maintainedBy",
    "type",
    "attributes",
  ],
  capabilities: ["id", "name", "parent", "supportedBy", "description"],
  measures: MEASURE_SHEET_COLUMNS,
  fields: FIELD_SHEET_COLUMNS,
  tables: TABLE_SHEET_COLUMNS,
} as const satisfies Readonly<Record<ImportSheetKind, readonly string[]>>;

/**
 * The columns the template writes and the import never reads (ADR-0032 update 2026-11-28): the
 * Kennzahlenhandbuch's data links and reports. Each one the sheet has is noted once
 * (`display_only_column`).
 */
export const DISPLAY_ONLY_COLUMNS: Readonly<Record<ImportSheetKind, readonly string[]>> = {
  systems: [],
  interfaces: [],
  masterData: [],
  capabilities: [],
  measures: MEASURE_DISPLAY_ONLY_COLUMNS,
  fields: [],
  tables: [],
};

/** The kinds whose sheets have property columns (`Eigenschaft: <key>`). */
const WITH_PROPERTIES: ReadonlySet<ImportSheetKind> = new Set([
  "systems",
  "interfaces",
  "masterData",
  "capabilities",
]);

export type SheetColumn<K extends ImportSheetKind = ImportSheetKind> =
  (typeof SHEET_COLUMNS)[K][number];

/**
 * Columns the import reads that the template does not write: the Stammdaten sheet in list form,
 * one row per object or group with "Führendes System" (`leading`) and "Konsumenten"
 * (`consumers`) naming systems, instead of one column per system with L / C. Both shapes plan the
 * same operations and may be mixed in one sheet.
 */
export const LIST_FORM_COLUMNS = {
  systems: [],
  interfaces: [],
  masterData: ["leading", "consumers"],
  capabilities: [],
  measures: [],
  fields: [],
  tables: [],
} as const satisfies Readonly<Record<ImportSheetKind, readonly string[]>>;

/** Every column the import reads in a sheet of `kind`: the template's, then the list form's. */
export function readColumns(kind: ImportSheetKind): readonly string[] {
  return [...SHEET_COLUMNS[kind], ...LIST_FORM_COLUMNS[kind]];
}

/** The columns a sheet of the kind cannot do without (`missing_required` when absent). */
export const REQUIRED_COLUMNS: Readonly<Record<ImportSheetKind, readonly string[]>> = {
  systems: ["name"],
  interfaces: ["name", "source", "target"],
  masterData: ["name"],
  capabilities: ["name"],
  // A KPI belongs to a department: the column also tells the handbook from a systems sheet.
  measures: ["name", "department"],
  // A field belongs to a Stammdaten object or transaction data (ADR-0040): "Datenobjekt" with
  // "Feld" tells the sheet from every other.
  fields: ["object", "name"],
  // A physical column belongs to a table (ADR-0042): "Tabelle" with "Spalte" (`TABLE_NAME`,
  // `COLUMN_NAME`) tells the sheet from every other.
  tables: ["table", "column"],
};

/** DSL keywords (and field names) that also name a column, besides the labels. */
const KEYWORDS: Readonly<Record<ImportSheetKind, Readonly<Record<string, readonly string[]>>>> = {
  systems: {},
  interfaces: {},
  masterData: { name: ["masterData"], groupId: ["groupId"] },
  capabilities: { name: ["capability"] },
  measures: { name: ["measure"], caveats: ["caveat"], questions: ["question"] },
  fields: { name: ["field"], values: ["value"], caveats: ["caveat"], key: ["keyField"] },
  tables: { id: ["schemaId", "Schema-ID"], datatype: ["dataType"] },
};

/**
 * The column names of a database's catalog export that name a column of the tables sheet (ADR-0032
 * update 2026-11-29): `INFORMATION_SCHEMA.COLUMNS` (SQL Server, PostgreSQL, MySQL and the
 * standard), Oracle's `ALL_TAB_COLUMNS` and `ALL_COL_COMMENTS` (`OWNER`, `COMMENTS`) and SAP
 * HANA's `SYS.TABLE_COLUMNS` (`SCHEMA_NAME`, `DATA_TYPE_NAME`), so a raw export reads without
 * renaming a column; `IS_KEY` is the key flag the guide's filter queries compose. Compared as
 * every header (case and spaces do not matter).
 */
export const INFORMATION_SCHEMA_ALIASES = {
  database: ["TABLE_CATALOG"],
  schema: ["TABLE_SCHEMA", "SCHEMA_NAME", "OWNER"],
  table: ["TABLE_NAME"],
  column: ["COLUMN_NAME"],
  datatype: ["DATA_TYPE", "DATA_TYPE_NAME"],
  key: ["IS_KEY"],
  description: ["COMMENTS", "COLUMN_COMMENT"],
} as const satisfies Readonly<
  Partial<Record<(typeof TABLE_SHEET_COLUMNS)[number], readonly string[]>>
>;

/** The header aliases of property columns, before `:`. */
const PROPERTY_PREFIXES = ["properties", "property"];

/** A header compared to an alias: lowercased (Unicode), without any whitespace. */
export function headerKey(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/\s+/gu, "");
}

/** The header keys of every column of every kind, from both locales' labels and the keywords. */
function columnAliases(): Readonly<Record<ImportSheetKind, ReadonlyMap<string, string>>> {
  const aliases = {} as Record<ImportSheetKind, Map<string, string>>;
  for (const kind of Object.keys(SHEET_COLUMNS) as ImportSheetKind[]) {
    const byAlias = new Map<string, string>();
    for (const column of readColumns(kind)) {
      const names = [
        column,
        ...(KEYWORDS[kind][column] ?? []),
        ...(kind === "tables"
          ? ((INFORMATION_SCHEMA_ALIASES as Readonly<Record<string, readonly string[]>>)[column] ??
            [])
          : []),
        ...locales.map(
          (locale) =>
            (getResources(locale, "ui").import.column[kind] as Record<string, string>)[column] ??
            "",
        ),
      ];
      for (const name of names) if (name !== "") byAlias.set(headerKey(name), column);
    }
    aliases[kind] = byAlias;
  }
  return aliases;
}

const ALIASES = columnAliases();

const PROPERTY_ALIASES = new Set([
  ...PROPERTY_PREFIXES,
  ...locales.map((locale) => headerKey(getResources(locale, "ui").import.column.property)),
]);

/**
 * The header keys of the systems' well-known properties' own columns: both locales' labels and the
 * key. Only those well-known on a system (as the template writes them): another kind's key, such
 * as a process's `review_status` („Status“), stays an unknown column there (#424).
 */
const WELL_KNOWN_ALIASES: ReadonlyMap<string, WellKnownPropertyKey> = new Map(
  WELL_KNOWN_PROPERTIES.filter((property) =>
    (property.kinds as readonly string[]).includes("system"),
  ).flatMap(({ key }) => [
    [headerKey(key), key] as const,
    ...locales.map(
      (locale) => [headerKey(getResources(locale, "enums").wellKnownProperty[key]), key] as const,
    ),
  ]),
);

/** The header the template writes for a well-known property's column in `locale`. */
export function wellKnownHeader(key: WellKnownPropertyKey, locale: (typeof locales)[number]) {
  return getResources(locale, "enums").wellKnownProperty[key];
}

/** What one header names in a sheet of a kind. */
export type HeaderColumn =
  | { readonly type: "field"; readonly column: string }
  | { readonly type: "property"; readonly key: string }
  | { readonly type: "unknown" };

/**
 * The longest header cell (untrimmed, in characters) that can name a column. A longer one names
 * none and is never trimmed, normalised or looked up: a cell's text has no length limit of its own
 * (one shared string of megabytes can sit in every cell of a header row), and a header's key takes
 * several passes over its text. Twice the longest display name (`EDIT_LIMITS.name`, a Stammdaten
 * matrix column headed by a system's name); the template's own headers stay far below it.
 */
export const MAX_HEADER_LENGTH = 400;

/** The column a trimmed, non-empty header with its `headerKey` names in a sheet of `kind`. */
function columnOfKeyed(kind: ImportSheetKind, trimmed: string, key: string): HeaderColumn {
  const field = ALIASES[kind].get(key);
  if (field !== undefined) return { type: "field", column: field };
  if (kind === "systems") {
    const wellKnown = WELL_KNOWN_ALIASES.get(key);
    if (wellKnown !== undefined) return { type: "property", key: wellKnown };
  }
  const colon = trimmed.indexOf(":");
  if (colon > 0 && WITH_PROPERTIES.has(kind)) {
    const property = trimmed.slice(colon + 1).trim();
    if (property !== "" && PROPERTY_ALIASES.has(headerKey(trimmed.slice(0, colon)))) {
      return { type: "property", key: property };
    }
  }
  return { type: "unknown" };
}

/**
 * The column a header names in a sheet of `kind`: none (`unknown`) for a header longer than
 * `MAX_HEADER_LENGTH`, which is not read.
 */
export function columnOf(kind: ImportSheetKind, header: string): HeaderColumn {
  if (header.length > MAX_HEADER_LENGTH) return { type: "unknown" };
  const trimmed = header.trim();
  if (trimmed === "") return { type: "unknown" };
  return columnOfKeyed(kind, trimmed, headerKey(trimmed));
}

/** The kinds whose name column the bare "Name" does not name when the sheet's kind is detected. */
const NAMED_BY_LABEL: ReadonlySet<ImportSheetKind> = new Set(["measures", "fields"]);

const NAME_KEY = headerKey("name");

/**
 * The content kind a header row describes: the kind whose columns it names most (each column
 * once), among the kinds whose required columns it all names; ties go to the earlier kind of
 * `IMPORT_SHEET_KINDS`' applied order (systems, Stammdaten, interfaces, capabilities, measures: a
 * sheet of ID, name and description alone is a systems sheet; "Übergeordnet" or "Unterstützt
 * durch" make it the capability map; "Abteilung" with the name the Kennzahlenhandbuch;
 * "Datenobjekt" with "Feld" the fields sheet; "Tabelle" with "Spalte" the tables sheet). `undefined`
 * when no kind has its required columns.
 *
 * The work is bound by the row's distinct header texts of at most `MAX_HEADER_LENGTH` characters,
 * each keyed once for all kinds: a file repeats a text at no cost (a shared string, a repeated
 * `.ods` cell), and a column counts once however often it is named.
 */
export function detectKind(headers: readonly string[]): ImportSheetKind | undefined {
  const distinct = new Set<string>();
  for (const header of headers) if (header.length <= MAX_HEADER_LENGTH) distinct.add(header);
  const keyed: { trimmed: string; key: string }[] = [];
  for (const header of distinct) {
    const trimmed = header.trim();
    if (trimmed !== "") keyed.push({ trimmed, key: headerKey(trimmed) });
  }
  let best: { kind: ImportSheetKind; count: number } | undefined;
  for (const kind of IMPORT_SHEET_KINDS) {
    const named = new Set<string>();
    for (const { trimmed, key } of keyed) {
      // The bare "Name" does not make a sheet the handbook or the fields sheet: it needs "KPI"
      // ("Kennzahl") or "Field" ("Feld").
      if (NAMED_BY_LABEL.has(kind) && key === NAME_KEY) continue;
      const column = columnOfKeyed(kind, trimmed, key);
      if (column.type === "field") named.add(column.column);
    }
    if (!REQUIRED_COLUMNS[kind].every((column) => named.has(column))) continue;
    if (best === undefined || named.size > best.count) best = { kind, count: named.size };
  }
  return best?.kind;
}

/** `true` when a header row names at least one column of `kind`. */
export function namesAnyColumn(kind: ImportSheetKind, headers: readonly string[]): boolean {
  return headers.some((header) => columnOf(kind, header).type !== "unknown");
}
