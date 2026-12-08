# Import (`src/import.ts`)

- `IMPORT_LIMITS.maxRows` (1000): data rows per sheet, the non-blank rows after its first
  non-blank row (the header). The file itself is within `C4V_UPLOAD_MAX_MB` (413
  `payload_too_large`, `PayloadTooLargeDetails`).
- `IMPORT_LIMITS.maxCells` (5 million): cells the reader keeps of one file over all its
  visible sheets, a kept row counted from column A to its last filled cell. A file over it is
  `unsupported_format`: its bytes do not bound the cells it declares (repeated `.ods` cells, an
  `.xlsx` cell in column XFD).
- `IMPORT_LIMITS.maxCharacters` (50 million): characters of the kept cells of one file, a text
  many cells share counted per cell (the reader's budget is this or the upload limit in bytes,
  whichever is larger); `IMPORT_LIMITS.cellCharacters` (32,767, Excel's limit): one cell of a
  workbook, not of a `.csv`; `IMPORT_LIMITS.sheetName` (255): a workbook sheet's name, the
  maximum of `ImportRowRef.sheet`. A file over one of them is `unsupported_format`.
  `ImportRowPreview.name` is clipped to 80 characters, and a row lists at most 20 issues.
- `INVALID_IMPORT_REASONS` / `InvalidImportReason`: `unsupported_format` (`.xlsb`, BIFF5
  `.xls`, other OpenDocument files, other files, a damaged zip or XML, a CSV quote never closed), `encrypted`, `empty` (no
  filled cell), `too_many_rows` (a content sheet only: a CSV file, or a workbook sheet the import
  reads as content), `no_known_headers` (no sheet's header row names a content kind's
  required columns; a CSV whose header names none of the chosen `content` kind's columns, with
  `sheet`). Append only.
- `InvalidImportDetails { reason, sheet?, maxRows? }`: `details` of `invalid_import` (422);
  `sheet` and `maxRows` for `too_many_rows`, `sheet` for a CSV's `no_known_headers`.
- **The routes** (ADR-0032): `previewImport`, `commitImport`, `proposeImport` on
  `ImportTargetParams { ref: WritableRef }` (`main`, `scenario/*`; a proposal ref is
  `bad_request`), role `expert`, not `grantAware`, token scopes `read` / `commit` / `propose`
  (a `[read, propose]` token only proposes). Every body sends the file again (the server is
  stateless between preview and submit): `file { name (1-255), data (base64) }`, `content?`
  (`ImportSheetKind`, a CSV's chosen kind; default: from its headers), `excludedRows?`
  (`ImportRowRef { sheet, row }[]`, at most `IMPORT_LIMITS.maxExcludedRows`). No origin, no
  operations, no limit: the server sets the origin `import` and the 500.
  - `PreviewImportRequest` is those fields; `CommitImportRequest` adds `expectedHead` (the
    preview's `baseCommit`), `planHash` (the preview plan's) and `message?`;
    `ProposeImportRequest` adds `base` (the preview's `baseCommit`), `title` and `note?`.
  - `ImportPreview { format, csv?: ImportCsvDetection { delimiter, encoding }, baseCommit,
    sheets: ImportSheetSummary { name, kind, rows }[] (applied order), rows: ImportRowPreview[],
    infos: ImportInfo[], operations, maxOperations: 500, plan: EditPreview | null, canSubmit }`:
    `plan` is `null` for 0 operations and above the limit; `canSubmit` = 1–500 operations and the
    plan's `canSubmit`.
  - `ImportRowPreview { sheet, kind, row, element?, name?, action, excluded, changes:
    ImportFieldChange { field, column, old?, new }[], issues: ImportIssue[], infos, operations }`;
    `action` in `IMPORT_ROW_ACTIONS` (`new`, `changed`, `unchanged`, `skipped`: Neu, Ändern,
    Unverändert, Übersprungen); `field` is the column's field or `property:<key>`, list values
    are arrays, references element keys.
  - `ImportIssue { code, sheet, row, column, params }` (the row is skipped): `code` in
    `IMPORT_ISSUE_CODES` (ADR-0032's list `missing_required` … `planner_failed`, then
    `endpoint_changed`; append only), rendered from `import.issue.<code>` with `column` and
    `params`. `ImportInfo { code, sheet, row?, column?, params }`: `code` in `IMPORT_INFO_CODES`
    (`unknown_column`, `ignored_sheet` with `params.reason` in `IGNORED_SHEET_REASONS`,
    `local_name`, `same_name`), rendered from `import.info.<code>` (`ignored_sheet_<reason>`).
- **The Kennzahlenhandbuch** (ADR-0032 update 2026-11-28): the sheet kind
  `measures`, appended to `IMPORT_SHEET_KINDS` (applied last). Its column ids:
  `MEASURE_BUSINESS_COLUMNS` (`id`, `name`, `department`, `description`, `unit`, `direction`,
  `target`, `aliases`, `caveats`, `questions`: they round-trip) and `MEASURE_DISPLAY_ONLY_COLUMNS`
  (`from`, `aggregation`, `time`, `overTime`, `by`, `where`, `formula`, `reports`, `data`: the
  template writes them, the import never reads them), together `MEASURE_SHEET_COLUMNS` in the
  template's order; de/en headers in `import.column.measures.*`. Appended codes: the issue
  `department_changed` (`element`, `current`, `value`: the import never moves a KPI), the infos
  `display_only_column` (once per data-link column of a sheet with data rows) and `name_kept`
  (`element`, `current`: a row with a KPI's ID and another name keeps the name), the ignored-sheet
  reason `experts_only` (a department's import of local tools reads no handbook).
- **The fields sheet** (same update): the sheet kind `fields`, appended after
  `measures` (applied last). Its column ids `FIELD_SHEET_COLUMNS` (`object`, `group`, `id`,
  `name`, `type`, `key`, `references`, `unit`, `values`, `description`, `aliases`,
  `caveats`: all round-trip), de/en headers in `import.column.fields.*`. Appended issue
  `field_changed` (`element`, `current`, `value`): a group, type, key flag or reference cell
  that contradicts an existing field.
- **The tables sheet** (ADR-0032 update 2026-11-29): the sheet kind `tables`,
  appended after `fields` (applied last), not in `LOCAL_IMPORT_SHEET_KINDS`. Its column ids
  `TABLE_SHEET_COLUMNS` (`id`: the schema's ID, `system`, `database`, `schema`, `table`,
  `tableId`, `column`, `columnId`, `datatype`, `key`, `maps`, `description`: all round-trip),
  de/en headers in `import.column.tables.*`. Appended issues `schema_changed` (`element`,
  `current`, `value`: a System or Datenbank cell, or the request's system, that contradicts a
  schema) and `column_changed` (a key or maps cell that contradicts a column), infos
  `unmapped_rows` (`count`, on the sheet: rows with neither maps nor key, skipped and not listed)
  and `physical_name_kept` (`element`, `current`). The catalog import's bodies
  (`PreviewImportRequest`, `CommitImportRequest`, `ProposeImportRequest`) take `system` (an
  `element:` key, `CatalogImportFields`), which fills the sheet's empty System cells; a
  department's bodies do not (400). `IMPORT_LIMITS.maxExcludedRows` is 7000, one `maxRows` per
  content kind.
  - `CommitImportResponse { ref, commit, parent, operations }`; `ImportChangedDetails { preview }`
    (409 `ref_changed`); `ImportOperationLimitDetails { limit: "maxOperations", maxOperations:
    500, operations }` (413 `payload_too_large` from a submit).
- `IMPORT_LIMITS.maxOperations` (500): operations one import writes, the import routes' own
  limit (ADR-0022 amendment of 2026-11-12); every other channel keeps `EDIT_LIMITS.operations`.
- **The template**: `importTemplate` (`GET /api/v1/refs/:ref/import/template`,
  `RefParams`: any ref or commit) answers the ref's catalog as a file, not JSON
  (`ImportTemplateFile`, a `Uint8Array` on the server; the web app only links to it).
  `ImportTemplateQuery` is a union on `format` (`IMPORT_TEMPLATE_FORMATS` /
  `ImportTemplateFormat`): `{ format: "xlsx", locale }` or `{ format: "csv", content:
  ImportSheetKind, locale }` (a CSV holds one sheet, also `measures`, the Kennzahlenhandbuch, `fields` and `tables`;
  without `content` it is `bad_request`),
  `locale` `de` or `en` naming the sheets and headers. `IMPORT_TEMPLATE_CONTENT_TYPES` gives
  each format's `Content-Type`; the answer is an attachment. Role `viewer` and up, scope `read`, not
  `grantAware`: catalog export is a read, not an import. Write/import routes retain their roles.
