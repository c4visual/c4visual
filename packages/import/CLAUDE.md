# packages/import

The spreadsheet import ([ADR-0032](../../docs/adr/0032-spreadsheet-import.md)): reads `.xlsx`,
`.xls`, `.ods` and `.csv` files, turns their rows into edit operations on a model, plans them with a caller's
`applyOperations`, and writes the import template. `apps/server` (the import routes) and `apps/cli` (`c4visual import`) run the same code
(ADR-0032 update 2026-11-14). `src/word/` ([note](notes/word-files.md)), `src/html/` ([note](notes/html-pages.md)), `src/pdf/`
([note](notes/pdf-files.md)) and `src/document/` ([note](notes/documents.md)) read files into Markdown.

**Not isomorphic** and not one of the isomorphic packages of the root CLAUDE.md: it depends on
`fflate` and `saxen` and is type-checked with Node types. The web app never imports it; the
browser sends the file and shows the server's preview.

## Public API (`src/index.ts`)

- `readImportFile({ name, data }, limits) → ImportWorkbook`: by content to `.xlsx` (`readXlsx`), `.xls`
  (`readXls`), `.ods` (`readOds`) or CSV (`readCsv`, for `.csv`, `.tsv`, `.txt`); `limits` is `ImportReadLimits { maxBytes, maxFiles }`
  (the server's `UploadConfig`; `DEFAULT_IMPORT_READ_LIMITS` are the server's defaults, 20 MB and
  2000, which the CLI reads with). One `CellBudget` per call: every `SheetRows` of the
  file draws on it, and a file whose kept rows hold more than `IMPORT_LIMITS.maxCells` (5 million)
  cells is `unsupported_format`. A new reader passes the budget on to its `SheetRows`; the
  file's bytes never bound the cells (repeated `.ods` cells, an `.xlsx` cell in column XFD).
  The budget counts the kept cells' characters too ("Cell bounds" below).
  A damaged file is refused, never read in part: a zip entry's CRC-32, an `.xls` stream's size and
  its EOF records, a CSV that declares UTF-8 by its byte-order mark; a new reader checks as much.
  The server calls it in a worker thread, so what it answers stays plain data.
  A workbook row names its number cells in `ImportRow.numeric` (`.xlsx` type `n`, `.xls`
  NUMBER/RK/MULRK/formula numbers, `.ods` float/percentage/currency); a new reader passes them to
  `SheetRows.add`, a CSV never has any.
- `importRows({ model, workbook, content?, excluded, failed }) → ImportRows`: content sheets,
  matching (ID, then normalized catalog name), the additive semantics, issues and notes; with a
  `department` the local readers; pure.
- `planImport({ model, workbook, content?, excluded?, apply }) → { rows, applied }`: the one loop of
  the server and the CLI. `apply(operations)` plans a batch all or nothing (the engine's
  `applyOperations`: the server's compile pool, the CLI in process); a refused operation's row
  becomes `planner_failed` and the rows are read and planned again without it. `applied` is
  `undefined` for 0 operations and above `IMPORT_LIMITS.maxOperations` (500). Generic in the
  applied result, so the package needs no engine at runtime (a dev dependency for its tests).
- `importTemplate(model, ref, query) → TemplateFile`: the `.xlsx` or one `.csv` of the catalog,
  re-importing with zero operations; with `starter: "capabilities"` the starter capability map
  alone (`starterCapabilities(locale)` of `starter.ts`: the example's five areas and fifteen
  capabilities, names from `import.template.starter.capability.*`, ids from `suggestId`).
- **The Kennzahlenhandbuch** (`measures`): `MeasuresReader` in `plan-rows.ts`,
  `measureRows` in `template.ts`, the column ids from `packages/api-contract`; see
  [notes/measures.md](notes/measures.md).
- **The fields sheet** (`fields`): `FieldsReader` in `plan-rows.ts`, `fieldRows` in
  `template.ts`, the cell helpers `fieldTypeValue`, `fieldValueItem`, `fieldValueText` in
  `values.ts`; see [notes/fields.md](notes/fields.md).
- **The tables sheet** (`tables`): `TablesReader` in `plan-rows.ts` (a reader may
  omit rows, `omitted`, and merge its operations, `finish`), `tableRows` in `template.ts`,
  `INFORMATION_SCHEMA_ALIASES` in `columns.ts`, the request's system as `ImportRowsInput.system`
  and `PlanImportInput.system`; see [notes/tables.md](notes/tables.md).
- `workbookLocale(workbook, content?) → Locale`: the language of the first content sheet's
  headers, which the first import of an empty `main` takes as the workspace language.
- **An inventory from zero** (ADR-0032 update 2026-11-14), all in `plan-rows.ts`: the
  systems sheet creates the departments and sites it names by display name (`ensureDepartment`,
  `addSite`, the notes `new_department` and `new_site`; a text in ID form or a dotted path only
  references, `ID_FORM`; the suggested id skips the id of the new system of the same row,
  `RowOrgs.system`, as it skips an earlier row's) and reads "Genutzt von" (`addUsage` for a department or role that does
  not use the system yet, `Registry.uses`); the `capabilities` sheet (`CapabilitiesReader`)
  declares the capability map (`addCapability`, `supportCapability`, `setDescription`,
  `parent_changed`; a row with an existing capability's ID and another name renames it,
  `setElementField` `name`). The other sheets create nothing; an unknown department or site
  there carries `kind` on its `unknown_reference`.
- Refusals throw `ImportError { code, statusCode, details }`: `invalid_import`
  (`InvalidImportDetails`, 422) or `payload_too_large` (`PayloadTooLargeDetails`, 413), the API's
  codes and statuses (`invalidImport`, `tooLarge`). The server answers one as the `ApiProblem` of
  the same code and details (`asProblem` in `apps/server/src/write/imports.ts`); the CLI prints
  the web app's text for it (`import.errors.*`).
- `readZipDirectory(data, limit?) → ZipEntry[]` and `inflateZipEntry(data, entry)` (`zip.ts`, on
  `node:zlib`): the zip reader of `ZipPackage` and of the server's uploads
  (`apps/server/src/upload/extract.ts`). The directory's records must not share or overlap their
  data, and an entry is decoded no further than its declared size (one larger or smaller is
  refused), so reading a zip costs its bytes plus the declared sizes a caller counts; both throw
  `ZipFormatError`, which each caller answers with its own refusal. With `limit`
  (`ZipFileLimit`: `maxFiles`, `tooMany`) the directory is read no further than the first file
  past `maxFiles` (folders not counted), as uploads use it.
- The building blocks the tests use: `columns` (`SHEET_COLUMNS`, `columnOf`, `detectKind`),
  `values` (`cellValue`, the formula guard, `directionValue`, `listItems` and its inverse `listCell`: a list item
  that holds `,` or `;` in double quotes), `csv` (`decodeCsv`, `detectDelimiter`, `parseCsv`),
  the writers (`writeXlsx`, `writeCsv`, `columnName`), `sheets` (`requireRowLimit`).
- **The formula guard** (`guardFormula`, `unguardFormula` in `values.ts`; ADR-0032 updates
  2026-11-13 and 2026-12-08): one apostrophe before `=`, `+`, `-` or `@` (after any apostrophes)
  at the start of a cell and after every `,`, tab and line break inside it, past whitespace and
  double quotes, since an Excel whose list separator is `,` splits the `;` file there; the
  `.xlsx` only where an apostrophe already stands. `cellValue` drops it again for every format,
  the exact inverse (trim first, then drop, then split a list cell). `writeCsv` quotes a field
  that holds `;`, `,`, a tab, a quote or a line break. `packages/views`' `tableCsv` repeats both
  rules: change them together (`apps/cli/test/csv-formula-guard.test.ts` compares the two).

## Layout

```
src/
  read.ts         readImportFile: by content, the size limit
  zip.ts          readZipDirectory (no shared or overlapping records), inflateZipEntry (stops at the declared size)
  ooxml.ts        relationships of .xlsx and .docx packages
  link-target.ts  links of foreign files, no passwords
  word/, html/, pdf/, slides/, zip-pages/, document/   the readers of files
  zip-xml.ts      the zip package within the limit (zip bomb bound by declared sizes, no name twice), saxen parsing
  xlsx.ts         the .xlsx reader
  ods.ts          the .ods reader (content.xml)
  xls.ts          the .xls reader (BIFF8)
  csv.ts          RFC 4180, delimiter and encoding detection
  cfb.ts          OLE2 directory and streams: .xls or an encrypted workbook
  sheets.ts       ImportSheet, SheetRows (the row limit), CellBudget (the file's cells and characters), requireCellLength, requireSheetName, requireRowLimit, requireContent
  errors.ts       ImportError, invalidImport, tooLarge, ImportReadLimits, DEFAULT_IMPORT_READ_LIMITS
  columns.ts      header aliases (de, en, DSL keywords), detectKind
  values.ts       cell values, the formula guard, list cells (listItems, listCell: quoted items)
  plan-rows.ts    importRows: content sheets, matching, issues, the matrix
  plan.ts         planImport: the planning loop
  template.ts     importTemplate; xlsx-writer.ts (inline strings, bold frozen header), csv-writer.ts
  starter.ts      the starter capability map (STARTER_CAPABILITY_MAP, starterCapabilities)
  saxen.d.ts      saxen ships no types (referenced from zip-xml.ts, so every program that compiles it sees them)
```

## Tests

`test/from-zero.test.ts` covers the departments and sites a systems sheet creates,
"Genutzt von", the capabilities sheet, the template's round trip with both and the starter
capability map.
`test/measures.test.ts` covers the Kennzahlenhandbuch (columns, rows, the round trip),
`test/demo-handbook.test.ts` the demo company's round trip;
`test/fields.test.ts` the fields sheet; `test/tables.test.ts` the tables sheet.
`test/plan.test.ts` covers `planImport` (the batch `apply` gets, a refused row as
`planner_failed` and the re-plan, no plan for 0 operations, unticked rows) and `ImportError`;
`test/list-cells.test.ts` covers `listItems`, `listCell` and the template round trip of tags and
attributes that hold `,` or `;`, and the `invalid_value` row of an item with a line break;
`test/formula-guard.test.ts` the formula guard inside a cell (every text of up to four characters
round-trips and starts no formula, the writer's quotes, the reader, the template's round trip);
`test/cell-budget.test.ts` covers the cell budget (the 16-sheet `.ods` of repeated cells
and the `.xlsx` of cells in column XFD, each refused without being expanded) and the rows past
the row limit, which are skipped unread; `test/zip.test.ts` the zip reader and `ZipPackage`
(shared and overlapping records, sizes other than declared, zip64, a name twice). `test/{csv,xlsx,xls,ods,read}.test.ts` cover the readers, on the files Excel and LibreOffice
saved ([test/fixtures/](test/fixtures/README.md)) and on `test/import-*fixtures.ts`, which server
tests import too; `test/rows.test.ts` and `test/local-rows.test.ts` the rows,
`test/import-ids.test.ts` every sheet's ID columns, `test/guide.test.ts` the tables of
`docs/model/import.md` (an input in `turbo.json`). `apps/server/test/import-*.test.ts` keeps what
needs the server: the routes, the reader's worker, the template with its route, the demo
company's samples; `apps/cli/test/import.test.ts` runs those through `c4visual import`.
`test/system-level.test.ts` covers a systems row that changes the category and fills the level
(`planLevel`: the model has no declared flag, so a level equal to the old category's default is
always written when the default moves, and one import is final); `test/line-breaks.test.ts` a multi-line cell with `\r\n` or `\r` (`RowReader.text` with
`lines` reads them as `\n`, as the CSV and `.xls` readers hand them over);
`test/group-rows.test.ts` a group row matched by "Gruppen-ID" that renames the group (a planned
rename reaches the later rows' name lookups, `Registry.rename`: two groups that swap names; the
old name finds the element while no other has it, `Registry.named` and `withName`),
the group ID's length and `validateOperations`' `too_long` (the schema's limit as `max`, the column per
operation kind: `operationColumn`); `test/date-system.test.ts` the 1904 date system;
`test/header-bounds.test.ts` the header row's bounds, `test/cell-bounds.test.ts` the cells'.

## Cell bounds

The row readers pass over a cell's whole text before any length check (`cellValue`, the name
lookups, the list split), once per column and again after each refused row, so the readers of
the file bound the text before a row is read (`sheets.ts`, the numbers in `IMPORT_LIMITS`):

- **The character budget**: `SheetRows.add` counts the characters of the cells it keeps on the
  file's `CellBudget`, a shared `.xlsx` or `.xls` string and a repeated `.ods` cell once per
  cell; past `IMPORT_LIMITS.maxCharacters` (50 million: 7 sheets × 1,000 rows × a 4,000-character
  description and a dozen names of 200 are about 45 million) the file is `unsupported_format`.
  `readImportFile` takes the upload limit in bytes when that is more, so a text that is in the
  file's own bytes (a CSV, an inline string) never passes it.
- **A workbook cell** holds at most `IMPORT_LIMITS.cellCharacters` (32,767, Excel's limit):
  `requireCellLength` where a kept cell takes its text (`.xlsx`, `.xls`, `.ods`), a longer one
  `unsupported_format` as the `.ods` reader always answered it. Never a `.csv` cell (a list cell
  may be longer; the bytes and the budget bound it).
- **A sheet's name** is at most `IMPORT_LIMITS.sheetName` (255, `ImportRowRef`'s): a workbook
  with a longer one is `unsupported_format` (`requireSheetName`; never cut, a `rowId` names its
  sheet by it), a CSV's is the start of its file name.
- **The preview** repeats a row's name clipped as a cell value (`clip`, 80 characters; a skipped
  row's and the tables sheet's `table.column` too) and a row's first `MAX_ROW_ISSUES` (20)
  issues: `RowReader.issueAt` adds none after them and the loops over property and system
  columns stop (`RowReader.full`). A new loop over a row's columns checks `full` as well.

## Header bounds

A header's text goes into the notes, issues and changes of every row, so every
pass over a header row is bound in `columns.ts` and `plan-rows.ts`: a header cell longer than
`MAX_HEADER_LENGTH` (400, untrimmed) names no column and is checked by length before any `trim`,
`headerKey` or lookup (`columnOf`, `detectKind`, `ParsedSheet`, `headerLocale`); `detectKind` keys
each distinct text once for all kinds; `ParsedSheet` keeps such a header clipped (`clipHeader`,
`overlong`), so no header text over the limit reaches a note, an issue or a change; a sheet
notes its first `MAX_COLUMN_NOTES` (200) `unknown_column` and `catalog_column` headers. New code
that reads `rows[0].cells` checks the length first.

## Well-known property columns (ADR-0032 update 2026-11-14)

- `columns.ts`: on the systems sheet a header that is the de or en label
  (`enums:wellKnownProperty`) or the key of a property well-known on systems is that property's
  column (another kind's, such as a process's `review_status` „Status“, stays unknown, #424) (`columnOf` answers
  `{ type: "property", key }`, as for `Eigenschaft: <key>`); `wellKnownHeader` is the label the
  template writes.
- `values.ts`: `wellKnownCell(property, text, ownScale, numberCell?, date1904?)` reads a cell as
  the value to write (a value's de or en word or another case as the value, `DD.MM.YYYY` and a workbook's
  date serial as the ISO date, `12.0` as `12`, a decimal comma as a point; `184.000` and
  `1.250.000` in a number column are refused as ambiguous thousands separators, unless the cell
  is a workbook's number cell (`numberCell`, from `ImportRow.numeric`: its value, so `0.125`
  is taken); `undefined` is `invalid_value`); a date serial of a workbook in the 1904 date
  system (`WorkbookSheets.date1904`: the `.xlsx` reader reads `workbookPr date1904`, the `.xls`
  reader its Date1904 record) counts from 1904-01-01;
  `sameWellKnownValue` compares by meaning (`hoch` equals `high`); `wellKnownTemplateCell` is the
  word the template writes. With a declared `propertyScale` of the key the text is taken as it is.
- `plan-rows.ts`: `BaseReader.properties(read, existing)` applies them to the systems sheet's
  property columns (`wellKnown`); a cell equal to what the element already holds is never
  `invalid_value`, so the template round-trips for any model. `template.ts` writes the twelve
  columns after the field columns (`SYSTEM_PROPERTIES`) and a guide row for each.
- `test/well-known-properties.test.ts` covers the columns, the cells, the rows and the round trip.
