import { isElementKey, type LandscapeKey } from "@c4visual/model";
import { z } from "zod";
import { EditParamsSchema } from "./edit-summaries";
import { EditPreview, PlanHash } from "./edits";
import { CommitId, ElementKeySchema, OrgKeySchema, WritableRef } from "./primitives";
import { CommitMessage, ProposalDescription, ProposalTitle } from "./proposals";

// Import from a spreadsheet (ADR-0032): the server reads an uploaded `.xlsx`, `.xls`, `.ods` or
// `.csv` file into plain sheets of cell texts, turns the rows into semantic edit operations,
// previews each row's effect and writes the result as one commit or one proposal. A file it cannot
// use is refused as a whole with 422 `invalid_import`; one that is too large with 413
// `payload_too_large` (`PayloadTooLargeDetails`, as for uploads); more than
// `IMPORT_LIMITS.maxOperations` operations at submit with 413 `payload_too_large`
// (`ImportOperationLimitDetails`).

/** The limits of one imported file besides its size (`C4V_UPLOAD_MAX_MB`). */
export const IMPORT_LIMITS = {
  /** Data rows per sheet: the non-blank rows after its first non-blank row (the header). */
  maxRows: 1000,
  /**
   * Cells the reader keeps of one file, over all its visible sheets: the kept rows' cells
   * from column A to each row's last filled one, empty cells between them included. A few hundred
   * bytes of a workbook can declare millions of cells (a repeated `.ods` cell in repeated rows, an
   * `.xlsx` row whose only cell is in column XFD), so the file's size bounds nothing here. Far
   * above three content sheets of 1001 rows with hundreds of columns; at most about 40 MB of rows.
   * A file over it is `unsupported_format`.
   */
  maxCells: 5_000_000,
  /**
   * Characters of the cells the reader keeps of one file, over all its visible sheets; a text
   * that many cells share (an `.xlsx` shared string, a repeated `.ods` cell) counts once per cell.
   * The longest texts an import carries are a description of 4,000 characters and names of 200
   * (`EDIT_LIMITS`): 7 content sheets × 1,000 rows × (4,000 + a dozen cells of 200) are about
   * 45 million, a file no catalog fills. A reader's budget is this or the upload limit in bytes,
   * whichever is larger, so a file whose text is in its own bytes is never refused for it. A file
   * over it is `unsupported_format`.
   */
  maxCharacters: 50_000_000,
  /**
   * Characters of one cell of a workbook (`.xlsx`, `.xls`, `.ods`): Excel's own limit. A workbook
   * with a longer cell is `unsupported_format`. Not for a `.csv`, whose cells the file's bytes
   * and `maxCharacters` bound.
   */
  cellCharacters: 32_767,
  /**
   * Characters of a sheet's name, which every row, issue and note of the sheet repeats (Excel
   * allows 31). A workbook with a longer one is `unsupported_format`; a CSV file's sheet is
   * named after the file, within `fileName`.
   */
  sheetName: 255,
  /**
   * Operations one import writes as one commit or one proposal (the ADR-0022 amendment of
   * 2026-11-12): the import routes only, never a client flag.
   */
  maxOperations: 500,
  /** Rows a request may untick (`excludedRows`): seven content sheets at `maxRows` each. */
  maxExcludedRows: 7000,
  /** Characters of the uploaded file's name. */
  fileName: 255,
} as const;

/**
 * Why an imported file is unusable: `details.reason` of `invalid_import`. Stable codes, rendered
 * by the client. Append only.
 *
 * - `unsupported_format`: not an `.xlsx` workbook or a CSV text the reader can read: `.xls`,
 *   `.ods`, `.xlsb`, any other file, or a damaged one (an unreadable zip or XML, a CSV quote that
 *   is never closed), or a file whose kept rows hold more than `IMPORT_LIMITS.maxCells` cells or
 *   `IMPORT_LIMITS.maxCharacters` characters, or a workbook with a cell over
 *   `IMPORT_LIMITS.cellCharacters` or a sheet name over `IMPORT_LIMITS.sheetName`.
 * - `encrypted`: a password-protected (encrypted) workbook.
 * - `empty`: no sheet has a non-blank cell.
 * - `too_many_rows`: a sheet the import reads as content (a CSV file's one sheet) has more than
 *   `IMPORT_LIMITS.maxRows` data rows (`sheet`, `maxRows`); another large sheet is ignored.
 * - `no_known_headers`: no sheet's first row names the columns of a content kind (systems,
 *   Stammdaten, interfaces, capabilities); for a CSV file with a chosen `content`, its header row
 *   names none of that kind's columns (`sheet`).
 */
export const INVALID_IMPORT_REASONS = [
  "unsupported_format",
  "encrypted",
  "empty",
  "too_many_rows",
  "no_known_headers",
] as const;

export const InvalidImportReason = z.enum(INVALID_IMPORT_REASONS);

export type InvalidImportReason = z.infer<typeof InvalidImportReason>;

/**
 * `details` of `invalid_import`: the reason and, for `too_many_rows`, the sheet and the limit; for
 * `no_known_headers` of a CSV file, its sheet.
 */
export const InvalidImportDetails = z.object({
  reason: InvalidImportReason,
  sheet: z.string().optional(),
  maxRows: z.number().int().positive().optional(),
});

export type InvalidImportDetails = z.infer<typeof InvalidImportDetails>;

/**
 * The content kinds of a sheet, in the order the import applies them (ADR-0032: systems, then
 * Stammdaten, then interfaces, so references to rows of the same file resolve; then the
 * capability map, whose "supported by" names systems; then the Kennzahlenhandbuch, whose
 * "Abteilung" may name a department an earlier systems row creates, ADR-0032 update 2026-11-28;
 * then the fields, whose "Datenobjekt" may name an object an earlier Stammdaten row declares,
 * then the physical tables and columns, whose "Bildet ab" names fields, ADR-0032 update
 * 2026-11-29). Append only.
 */
export const IMPORT_SHEET_KINDS = [
  "systems",
  "masterData",
  "interfaces",
  "capabilities",
  "measures",
  "fields",
  "tables",
] as const;

export const ImportSheetKind = z.enum(IMPORT_SHEET_KINDS);

export type ImportSheetKind = z.infer<typeof ImportSheetKind>;

/**
 * The business columns of the `measures` sheet, the Kennzahlenhandbuch (ADR-0032 update
 * 2026-11-28): they round-trip. `description` is the KPI's definition, `caveats` and
 * `questions` its `caveat` and `question` statements; `department` names the owning department,
 * by ID or display name. In the template's order. Append only.
 */
export const MEASURE_BUSINESS_COLUMNS = [
  "id",
  "name",
  "department",
  "description",
  "unit",
  "direction",
  "target",
  "aliases",
  "caveats",
  "questions",
] as const;

/**
 * The data-link columns of the `measures` sheet (ADR-0032 update 2026-11-28): display-only. The
 * template writes them from the model (`from`, `aggregation`, `time`, `overTime`, `by`, `where`,
 * `formula` as the language has them; `reports`, the reports whose `measures` name the KPI;
 * `data`, linked or not), so the handbook reads completely; the import reads none of their cells,
 * whatever they hold, and notes each such column once (`display_only_column`). Data links stay
 * with the editor and the forms. In the template's order, after the business columns. Append
 * only.
 */
export const MEASURE_DISPLAY_ONLY_COLUMNS = [
  "from",
  "aggregation",
  "time",
  "overTime",
  "by",
  "where",
  "formula",
  "reports",
  "data",
] as const;

/** Every column of the `measures` sheet: the business columns, then the display-only ones. */
export const MEASURE_SHEET_COLUMNS = [
  ...MEASURE_BUSINESS_COLUMNS,
  ...MEASURE_DISPLAY_ONLY_COLUMNS,
] as const;

export type MeasureSheetColumn = (typeof MEASURE_SHEET_COLUMNS)[number];

/**
 * The columns of the `fields` sheet (ADR-0032 update 2026-11-28): one row per field of
 * a Stammdaten object or of transaction data, every column round-trips. `object` names the
 * master-data object or transaction data (by ID or display name), `group` its attribute group
 * where the object has groups; `id` and `name` the field; `type` a value of `FIELD_TYPES` (or
 * its de or en word), `key` the key flag (yes/no), `references` a master-data object or
 * transaction data, `unit` a literal unit or the ID of a field of the record (or of its `partOf`
 * header) that holds it, `values` the code list (one `<code> = <label>` or `<code>` per item),
 * `description` the field's meaning, `aliases` and `caveats` its lists. In the template's order.
 * Append only.
 */
export const FIELD_SHEET_COLUMNS = [
  "object",
  "group",
  "id",
  "name",
  "type",
  "key",
  "references",
  "unit",
  "values",
  "description",
  "aliases",
  "caveats",
] as const;

export type FieldSheetColumn = (typeof FIELD_SHEET_COLUMNS)[number];

/**
 * The columns of the `tables` sheet (ADR-0032 update 2026-11-29): a filtered schema
 * list, one row per physical column. `id` is the schema's ID; `system` the system or container the
 * schema belongs to (by ID or display name; the request's `system` fills an empty cell),
 * `database` and `schema` the physical database and schema name, which with the system name the
 * schema block (ADR-0042 §1); `table` and `tableId`, `column` and `columnId` the physical names
 * and IDs of the table and the column; `datatype` the physical type as text; `key` the key flag
 * (yes/no); `maps` the field path the column stores (`rechnung.nummer`); `description` the
 * column's description. A row with neither `maps` nor a key is skipped and counted
 * (`unmapped_rows`). Every column round-trips. In the template's order. Append only.
 */
export const TABLE_SHEET_COLUMNS = [
  "id",
  "system",
  "database",
  "schema",
  "table",
  "tableId",
  "column",
  "columnId",
  "datatype",
  "key",
  "maps",
  "description",
] as const;

export type TableSheetColumn = (typeof TABLE_SHEET_COLUMNS)[number];

/**
 * Why a row is skipped (`übersprungen`): `import.issue.<code>` of `packages/i18n`. Each issue
 * names the sheet, the row and the column. Append only.
 *
 * - `missing_required`: a required cell is empty (the name; an interface's source and target), or
 *   the sheet has no such column.
 * - `invalid_id`: the ID cell is no DSL identifier or a reserved word (`value`).
 * - `invalid_value`: a cell's value is not one of the field's (`value`): a level outside 0–4, a
 *   yes/no cell with another text, a matrix cell other than L or C, a value that is no DSL value,
 *   or a Stammdaten object's field that an earlier row of the same object fills differently
 *   (`other`: that row).
 * - `too_long`: a cell is longer than the field's `EDIT_LIMITS` (`max`).
 * - `unknown_reference`: a reference names nothing in the model or in the file's rows that are
 *   planned (`value`).
 * - `ambiguous_name`: a name (of the row, or of a reference) matches more than one catalog
 *   element (`value`, `elements`).
 * - `wrong_kind`: the row's ID or name, or a reference, names an element of another kind
 *   (`value`, `element`).
 * - `duplicate_row`: an earlier row of the file describes the same element (`other`: that row,
 *   `element`).
 * - `mixed_groups`: a Stammdaten object would have its implicit group and named groups
 *   (C4V-MD-005; `element`).
 * - `leading_count`: a matrix row has not exactly one L (`count`); a transaction data row has
 *   more than one.
 * - `leading_changed`: an L on another system than the existing group's leading one (`element`:
 *   the group, `current`: its leading system, `value`: the file's); the import never changes a
 *   leader (ADR-0005).
 * - `planner_failed`: a planner refused the row's operation (`reason`: an `EDIT_FAILURE_REASONS`
 *   reason, `op`, and the refusal's params).
 * - `endpoint_changed`: an existing interface's source, target or direction differs from the
 *   file's (`element`, `current`, `value`); the import never moves an interface.
 * - `origin_changed`: an L on another system than existing transaction data's origin (`element`,
 *   `current`: its origin, `value`: the file's); the import never changes an origin (ADR-0032
 *   update 2026-11-14).
 * - `local_changed`: in a department's import of local tools, the row matches an existing
 *   `local` element of the department and a filled cell differs from it (`element`, `value`); the
 *   import only adds local tools, the forms and the editor change them.
 * - `parent_changed`: an existing capability's parent differs from the file's (`element`,
 *   `current`: its parent's key, empty at the top level, `value`); the import never moves a
 *   capability.
 *
 * - `department_changed`: a Kennzahlenhandbuch row whose ID names a KPI of another department than
 *   its "Abteilung" (`element`, `current`: the KPI's department, `value`: the file's); the import
 *   never moves a KPI (ADR-0032 update 2026-11-28).
 * - `field_changed`: a fields row whose filled group, type, key or references cell differs from
 *   what an existing field already says (`element`: the field, `current`: its group's key, type,
 *   `key` or referenced key, `—` for a field outside any group, `value`: the file's); the import
 *   never changes what IT decided about a field's structure, it only fills what is not set
 *   (ADR-0032 update 2026-11-28).
 * - `schema_changed`: a tables row whose ID names an existing schema while its filled System or
 *   Datenbank cell (or the request's system) names another one (`element`: the schema, `current`:
 *   its system's key or database, `value`: the file's); the import never moves a schema to
 *   another system or database (ADR-0032 update 2026-11-29).
 * - `column_changed`: a tables row whose filled key or maps cell contradicts what an existing
 *   column already says (`element`: the column, `current`: `key` or its mapping's path text,
 *   `value`: the file's); the import fills a key flag or a mapping a column does not have yet and
 *   never takes a column out of the key or re-points a mapping.
 *
 * `unknown_reference` of a department or site column carries `kind` (`department`, `site`), so
 * the text can say how the element comes to be.
 */
export const IMPORT_ISSUE_CODES = [
  "missing_required",
  "invalid_id",
  "invalid_value",
  "too_long",
  "unknown_reference",
  "ambiguous_name",
  "wrong_kind",
  "duplicate_row",
  "mixed_groups",
  "leading_count",
  "leading_changed",
  "planner_failed",
  "endpoint_changed",
  "origin_changed",
  "local_changed",
  "parent_changed",
  "department_changed",
  "field_changed",
  "schema_changed",
  "column_changed",
] as const;

export const ImportIssueCode = z.enum(IMPORT_ISSUE_CODES);

export type ImportIssueCode = z.infer<typeof ImportIssueCode>;

/**
 * Notes that skip nothing: `import.info.<code>` of `packages/i18n`. Append only.
 *
 * - `unknown_column`: a header names no column of the sheet's kind; its cells are not read.
 * - `ignored_sheet`: a sheet that is not read as content (`reason`, one of
 *   `IGNORED_SHEET_REASONS`; `kind` for `duplicate_kind`).
 * - `local_name`: the row's name equals a department's `local` element (`element`); the import
 *   creates the catalog element and does not map the local one (ADR-0003).
 * - `same_name`: a new element (from its ID) has the name of another catalog element
 *   (`element`); in a department's import of local tools, a new local tool has the name of a
 *   catalog element (`element`), which an Expert may map it to later.
 * - `catalog_column`: in a department's import of local tools, a column only catalog
 *   elements have (Hersteller, Verantwortlich, Ebene, Werke, Genutzt von, URL, Tags, Middleware,
 *   properties); its cells are not read.
 * - `new_department`: the systems sheet names a department the workspace does not have yet
 *   ("Verantwortlich", "Genutzt von"); the row creates it (`value`: its name, `element`: its key;
 *   ADR-0032 update 2026-11-14).
 * - `new_site`: likewise a site ("Werke"), declared in the company block.
 * - `new_workspace`: the ref has no commit yet; the import is its first commit and starts the
 *   workspace with `c4visual.json` and the company (`company`: its name, `file`).
 * - `display_only_column`: a data-link column of the Kennzahlenhandbuch
 *   (`MEASURE_DISPLAY_ONLY_COLUMNS`); its cells are not read, whatever they hold (ADR-0032 update
 *   2026-11-28).
 * - `name_kept`: a Kennzahlenhandbuch row with an existing KPI's ID and another name; the import
 *   has no operation that renames a KPI, so the name stays (`current`: the KPI's name) and the row
 *   plans its other cells. The editor renames it.
 * - `unmapped_rows`: the tables sheet's rows with neither "Bildet ab" nor a key (`count`), on the
 *   sheet: a filtered schema list names what KPIs, reports and the DWH need, so such a row is
 *   skipped and counted, never planned, never an issue and not listed among the rows (ADR-0032
 *   update 2026-11-29).
 * - `physical_name_kept`: a tables row whose ID cell names an existing schema, table or column
 *   (`element`) with another physical name (`current`); the import renames no physical name, so
 *   the name stays and the row plans its other cells. The editor renames it.
 */
export const IMPORT_INFO_CODES = [
  "unknown_column",
  "ignored_sheet",
  "local_name",
  "same_name",
  "catalog_column",
  "new_department",
  "new_site",
  "new_workspace",
  "display_only_column",
  "name_kept",
  "unmapped_rows",
  "physical_name_kept",
] as const;

export const ImportInfoCode = z.enum(IMPORT_INFO_CODES);

export type ImportInfoCode = z.infer<typeof ImportInfoCode>;

/**
 * Why a sheet is not read (`params.reason` of `ignored_sheet`): hidden (not read at all), no known
 * headers (the template's "Anleitung"), a second sheet of a kind, (`catalog_only`) a Stammdaten
 * or capabilities sheet in a department's import of local tools, or (`experts_only`) a
 * Kennzahlenhandbuch there: an Expert imports it (ADR-0032 update 2026-11-28). A sheet over the row limit that is not
 * read as content is ignored for one of these; a content sheet over it is refused
 * (`too_many_rows`).
 */
export const IGNORED_SHEET_REASONS = [
  "hidden",
  "no_known_headers",
  "duplicate_kind",
  "catalog_only",
  "experts_only",
] as const;

/** A row issue: the row is skipped. Rendered from `import.issue.<code>` with `params`. */
export const ImportIssue = z.object({
  code: ImportIssueCode,
  /** The sheet's name. */
  sheet: z.string(),
  /** The row as the spreadsheet numbers it (header = row 1; a CSV counts records). */
  row: z.number().int().positive(),
  /** The column's header text as the file has it (trimmed). */
  column: z.string(),
  params: EditParamsSchema,
});

export type ImportIssue = z.infer<typeof ImportIssue>;

/** A note on a sheet, a column or a row. Rendered from `import.info.<code>`. */
export const ImportInfo = z.object({
  code: ImportInfoCode,
  sheet: z.string(),
  row: z.number().int().positive().optional(),
  column: z.string().optional(),
  params: EditParamsSchema,
});

export type ImportInfo = z.infer<typeof ImportInfo>;

/**
 * What a row does (ADR-0032): `new` (Neu: an `add*` operation, with its properties), `changed`
 * (Ändern: the set operations of the changed cells), `unchanged` (Unverändert: equal to the model,
 * no operation), `skipped` (Übersprungen: with its issues, or unticked by the Expert).
 */
export const IMPORT_ROW_ACTIONS = ["new", "changed", "unchanged", "skipped"] as const;

export const ImportRowAction = z.enum(IMPORT_ROW_ACTIONS);

export type ImportRowAction = z.infer<typeof ImportRowAction>;

/** A cell's value in a row change: a text or a list (old → new). */
const ChangeValue = z.union([z.string(), z.array(z.string()).readonly()]);

/**
 * One field a row sets (Ändern: "Hersteller: alt → neu"; Neu: each filled field). `field` is the
 * column's field (`vendor`, `consumers`, `property:<key>`, …), `column` the header text. `old` is
 * absent for a value the element did not have. References are element keys.
 */
export const ImportFieldChange = z.object({
  field: z.string(),
  column: z.string(),
  old: ChangeValue.optional(),
  new: ChangeValue,
});

export type ImportFieldChange = z.infer<typeof ImportFieldChange>;

/** One data row of a content sheet in the preview, in the order the import applies them. */
export const ImportRowPreview = z.object({
  sheet: z.string(),
  kind: ImportSheetKind,
  row: z.number().int().positive(),
  /**
   * The element the row describes: the matched one, or the key a new one gets; absent when the
   * row is skipped before it names one.
   */
  element: ElementKeySchema.optional(),
  /**
   * The row's name cell for the table's Name column, as an issue echoes a cell: one line, at most
   * 80 characters (a longer one ends in `…`).
   */
  name: z.string().optional(),
  action: ImportRowAction,
  /** Unticked by the Expert (`excludedRows`): skipped without an issue. */
  excluded: z.boolean(),
  changes: z.array(ImportFieldChange),
  issues: z.array(ImportIssue),
  infos: z.array(ImportInfo),
  /** The operations the row plans (0 for `unchanged` and `skipped`). */
  operations: z.number().int().min(0),
});

export type ImportRowPreview = z.infer<typeof ImportRowPreview>;

/** A sheet the import reads as content, with its data row count. */
export const ImportSheetSummary = z.object({
  name: z.string(),
  kind: ImportSheetKind,
  rows: z.number().int().min(0),
});

export type ImportSheetSummary = z.infer<typeof ImportSheetSummary>;

/** How a CSV file was read: its delimiter and encoding. */
export const ImportCsvDetection = z.object({
  delimiter: z.enum([";", ",", "\t"]),
  encoding: z.enum(["utf-8", "windows-1252", "utf-16le", "utf-16be"]),
});

export type ImportCsvDetection = z.infer<typeof ImportCsvDetection>;

/**
 * Answer of `previewImport`: every row's action, changes and issues, and the plan of the rows
 * that are planned (`plan`: the `EditPreview` of their operations, with its `planHash`; its
 * `baseCommit` is `null` as the preview's on an empty `main`). `plan` is
 * `null` when nothing is to be planned (0 operations) and when more than
 * `IMPORT_LIMITS.maxOperations` are (the Expert unticks rows or splits the file first).
 */
export const ImportPreview = z.object({
  /** The file's format, read by content. */
  format: z.enum(["xlsx", "xls", "ods", "csv"]),
  /** Only for a CSV file. */
  csv: ImportCsvDetection.optional(),
  /**
   * The head the rows were matched and planned on: `expectedHead` / `base` of the submit. `null`
   * for a `main` without a commit (an empty install): the import is its first commit, with
   * `c4visual.json` and the company (`new_workspace`); there is nothing to propose onto.
   */
  baseCommit: CommitId.nullable(),
  /** The content sheets in the order they are applied. */
  sheets: z.array(ImportSheetSummary),
  rows: z.array(ImportRowPreview),
  /** Notes on the file's sheets and columns (row notes are on their rows). */
  infos: z.array(ImportInfo),
  /** The operations of the planned rows. */
  operations: z.number().int().min(0),
  maxOperations: z.literal(IMPORT_LIMITS.maxOperations),
  plan: EditPreview.extend({ baseCommit: CommitId.nullable() }).nullable(),
  /** 1 to `maxOperations` operations, and the plan introduces no error and changes a file. */
  canSubmit: z.boolean(),
});

export type ImportPreview = z.infer<typeof ImportPreview>;

/** Refs an import plans on and writes to: `main` and `scenario/<slug>` (not a proposal ref). */
export const ImportTargetParams = z.strictObject({
  ref: WritableRef,
});

export type ImportTargetParams = z.infer<typeof ImportTargetParams>;

/** A row of a content sheet, as the preview names it. */
export const ImportRowRef = z.strictObject({
  sheet: z.string().max(IMPORT_LIMITS.sheetName),
  row: z.number().int().positive(),
});

export type ImportRowRef = z.infer<typeof ImportRowRef>;

/**
 * What every import request sends (ADR-0032: the server is stateless between preview and submit,
 * so the submit sends the file again): the file (its name, for a CSV's extension and sheet name,
 * and its bytes in base64), for a CSV the chosen content kind (default: from its headers), and the
 * rows the Expert unticked.
 */
const ImportFileFields = {
  file: z.strictObject({
    name: z.string().min(1).max(IMPORT_LIMITS.fileName),
    data: z.base64().min(1),
  }),
  content: ImportSheetKind.optional(),
  excludedRows: z.array(ImportRowRef).max(IMPORT_LIMITS.maxExcludedRows).optional(),
};

/**
 * The system of a tables sheet's rows (ADR-0032 update 2026-11-29): an `element:` key of a
 * system or container, which fills each empty System cell, so a raw schema export needs no System
 * column. The catalog import's only; it changes no other sheet.
 */
const ImportSystemKey = z.custom<LandscapeKey>(
  (value) => isElementKey(value, "element"),
  "Expected an element key such as element:erp.db",
);

/** What the catalog import's requests send: the file and choices, and the tables sheet's system. */
const CatalogImportFields = { ...ImportFileFields, system: ImportSystemKey.optional() };

/** Body of `previewImport`. */
export const PreviewImportRequest = z.strictObject(CatalogImportFields);

export type PreviewImportRequest = z.infer<typeof PreviewImportRequest>;

/**
 * Body of `commitImport`: the previewed file and choices, the preview's `baseCommit` (`null`: the
 * first commit of an empty `main`) and its plan's `planHash`. Without a message, the server
 * writes one from the summaries.
 */
export const CommitImportRequest = z.strictObject({
  ...CatalogImportFields,
  expectedHead: CommitId.nullable(),
  planHash: PlanHash,
  message: CommitMessage.optional(),
});

export type CommitImportRequest = z.infer<typeof CommitImportRequest>;

/**
 * Answer of `commitImport`: the new commit on the ref and the head it was planned on (`null` for
 * the first commit of an empty `main`).
 */
export const CommitImportResponse = z.object({
  ref: WritableRef,
  commit: CommitId,
  parent: CommitId.nullable(),
  /** The operations the commit wrote. */
  operations: z.number().int().positive(),
});

export type CommitImportResponse = z.infer<typeof CommitImportResponse>;

/**
 * Body of `proposeImport`: the previewed file and choices, the preview's `baseCommit` (a commit on
 * the target's history; the server re-plans on the target's current head, without a `planHash`
 * check, as every operation proposal: an Expert reviews the result), the title and the note.
 */
export const ProposeImportRequest = z.strictObject({
  ...CatalogImportFields,
  base: CommitId,
  title: ProposalTitle,
  note: ProposalDescription.optional(),
});

export type ProposeImportRequest = z.infer<typeof ProposeImportRequest>;

/**
 * `details` of `ref_changed` (409) from `commitImport`: the ref moved and the re-plan differs from
 * the previewed one, so this is the new preview to confirm.
 */
export const ImportChangedDetails = z.object({
  preview: ImportPreview,
});

export type ImportChangedDetails = z.infer<typeof ImportChangedDetails>;

/**
 * `details` of `payload_too_large` (413) from `commitImport` and `proposeImport`: the planned rows
 * hold more than `IMPORT_LIMITS.maxOperations` operations (`operations`).
 */
export const ImportOperationLimitDetails = z.object({
  limit: z.literal("maxOperations"),
  maxOperations: z.literal(IMPORT_LIMITS.maxOperations),
  operations: z.number().int().positive(),
});

export type ImportOperationLimitDetails = z.infer<typeof ImportOperationLimitDetails>;

/**
 * The content kinds of a department's import of local tools (ADR-0032 update 2026-11-14):
 * a systems sheet (its rows become `local system`s) and an interfaces sheet (`local interface`s).
 * Stammdaten are the catalog's: a Stammdaten sheet is ignored (`catalog_only`).
 */
export const LOCAL_IMPORT_SHEET_KINDS = ["systems", "interfaces"] as const;

export const LocalImportSheetKind = z.enum(LOCAL_IMPORT_SHEET_KINDS);

export type LocalImportSheetKind = z.infer<typeof LocalImportSheetKind>;

/**
 * What every request of a department's import of local tools sends: the file and choices of the
 * catalog import (a CSV file's content limited to `LOCAL_IMPORT_SHEET_KINDS`) and the department
 * (`org:<id>`) whose `departments/<id>/` files the rows are declared in.
 */
const LocalImportFields = {
  ...ImportFileFields,
  content: LocalImportSheetKind.optional(),
  department: OrgKeySchema,
};

/** Body of `previewLocalImport`. */
export const PreviewLocalImportRequest = z.strictObject(LocalImportFields);

export type PreviewLocalImportRequest = z.infer<typeof PreviewLocalImportRequest>;

/**
 * Body of `proposeLocalImport`: as `proposeImport`'s, with the department. A department's import
 * is always a proposal (scope `propose`): there is no commit route.
 */
export const ProposeLocalImportRequest = z.strictObject({
  ...LocalImportFields,
  base: CommitId,
  title: ProposalTitle,
  note: ProposalDescription.optional(),
});

export type ProposeLocalImportRequest = z.infer<typeof ProposeLocalImportRequest>;

/**
 * The formats of the import template: `xlsx`, one workbook with the sheets
 * "Systeme", "Schnittstellen", "Stammdaten", "Fähigkeiten" and "Anleitung"; `csv`, the sheet of
 * one content kind (`;`, UTF-8 with a BOM).
 */
export const IMPORT_TEMPLATE_FORMATS = ["xlsx", "csv"] as const;

export const ImportTemplateFormat = z.enum(IMPORT_TEMPLATE_FORMATS);

export type ImportTemplateFormat = z.infer<typeof ImportTemplateFormat>;

/** The media type of each template format, as `importTemplate` answers it. */
export const IMPORT_TEMPLATE_CONTENT_TYPES = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
} as const satisfies Readonly<Record<ImportTemplateFormat, string>>;

/** The languages of the template's sheet names, headers and guide: the UI's (ADR-0011). */
const TemplateLocale = z.enum(["de", "en"]);

/**
 * The starter contents a template may hold instead of the ref's catalog: `capabilities`,
 * a capability map for a machine builder (five areas, fifteen capabilities, no supporting
 * systems, so every tile starts as a gap to fill).
 */
export const IMPORT_TEMPLATE_STARTERS = ["capabilities"] as const;

/**
 * Query of `importTemplate`: the format, for `csv` the content kind, and the UI locale that names
 * the sheets and headers (`import.column.*` of `packages/i18n`, the labels the import reads).
 * With `starter` the `.xlsx` holds that starter content alone (one sheet), whatever the ref has.
 */
export const ImportTemplateQuery = z.discriminatedUnion("format", [
  z.strictObject({
    format: z.literal("xlsx"),
    locale: TemplateLocale,
    starter: z.enum(IMPORT_TEMPLATE_STARTERS).optional(),
  }),
  z.strictObject({ format: z.literal("csv"), content: ImportSheetKind, locale: TemplateLocale }),
]);

export type ImportTemplateQuery = z.infer<typeof ImportTemplateQuery>;

/**
 * The answer of `importTemplate`: the file's bytes, not JSON. Its `Content-Type` is the format's
 * entry of `IMPORT_TEMPLATE_CONTENT_TYPES` and its `Content-Disposition` an attachment with the
 * file name, so a plain link downloads it.
 */
export const ImportTemplateFile = z.custom<Uint8Array>(
  (value) => value instanceof Uint8Array,
  "Expected the template file's bytes",
);

export type ImportTemplateFile = z.infer<typeof ImportTemplateFile>;
