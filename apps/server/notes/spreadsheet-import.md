# Spreadsheet import ([ADR-0032](../../../docs/adr/0032-spreadsheet-import.md))

An Expert's `.xlsx`, `.xls`, `.ods` or `.csv` becomes edit operations (`importRows` of `@c4visual/import`),
planned like a form's (`write/imports.ts`, `routes/imports.ts`). The planning loop (`planImport`
of `@c4visual/import`, a refused row skipped as `planner_failed` and the rest planned again) is the
one `c4visual import` runs on a local folder too; `write/imports.ts` passes the compile
pool's `applyOperations` and answers the package's `ImportError` as the `ApiProblem` of the same
code and details. Every request sends the file again; the server keeps nothing between preview and
submit.

- **Reading the file** (`ImportReader`, `write/import-reader.ts`): `readImportFile` runs in a worker
  thread of its own per file (`write/import-worker.ts`, bundled as `import-worker.mjs`; from the
  sources through `import-worker-source.ts`), never on the request thread and not in the compile
  pool, whose queue serves saves and views. One file at a time, `MAX_WAITING_IMPORTS` (4) wait, a
  further one is a retryable 503 `{ dependency: "import_reader", reason: "overloaded" }`. A read has
  30 s and a 512 MB heap, both more with a larger `C4V_UPLOAD_MAX_MB` (`importTimeLimitMs`,
  `importMemoryLimitMb`); past either the file is `invalid_import` `unsupported_format`. The worker
  ends with the file. Word files ([word-imports.md](word-imports.md)) take the same worker and queue. An `ImportError` crosses as code, message and details. `useTestServer` reads
  in its own thread; `test/import-reader.test.ts` runs the worker from the sources and a stand-in,
  `test/bundle.test.ts` the bundled one. The rows are matched and planned on the server's thread and
  in the compile pool as before.

- **An empty install** (ADR-0032 update 2026-11-14): on a `main` without a commit
  `previewImport` and `commitImport` plan the file as the first commit (`headOrStart`,
  `planFirstImport` in `write/imports.ts`). The rows are matched against and planned on the
  engine's `starterWorkspace` (`c4visual.json` with the language of the file's headers,
  `workbookLocale`; the company named `config.branding.name`, the `companyName` dependency, else
  `import.template.starter.company`), the plan's changes hold the starter files with the rows'
  files over them. Its `planHash` is recomputed with the engine's canonical `planHashOf` over
  that complete change set: both the company and manifest are part of what the user confirms,
  even when the rows change neither. A locale-changed file cannot reuse the earlier hash
  (`test/import-empty-main.test.ts`; confirmed red before the fix). The findings
  and the gate compare with the empty tree (`compileFiles` of no files: C4V-FILE-005 alone). The preview's `baseCommit` (and its plan's) is `null`, its
  first note `new_workspace`; the commit writes with `expectedParent: null`. `proposeImport`,
  a scenario and a department's import still need a commit (`ref_not_found`).
  `importTemplateOf` answers the template of an empty catalog for a missing `main`.
  `test/import-empty-main.test.ts` runs the template, the preview, the first commit and the
  re-import on a repository without a commit.

- **Who** (`requireImporter`): role `expert` (admins too) over REST; any other role, a grant-only
  principal and the `mcp`, `git` and `interview` transports are 403 `forbidden` (`role`,
  `transport`) in the service as well as at the route (not `grantAware`). Targets `main` and
  `scenario/*` (`ImportTargetParams`); token scopes `read` (preview), `commit`, `propose`.
- **Content sheets** (`contentSheets`): a workbook's visible sheets in tab order; a sheet's kind
  is the one whose columns its header row names most among the kinds whose required columns it
  names (`detectKind`: systems `name`; interfaces `name`, `source`, `target`; Stammdaten its
  "Stammdaten" column); the first sheet per kind is read, a second one (`duplicate_kind`), one
  without known headers (the template's "Anleitung", `no_known_headers`) and `hiddenSheets`
  (`hidden`) are `ignored_sheet` infos; a content sheet over the row limit is `too_many_rows`
  (`requireRowLimit`), another one only ignored. No content sheet: `invalid_import`
  `no_known_headers`. A CSV's one sheet is of the chosen `content` kind (refused when its header
  names none of that kind's columns) or of its headers' kind. Applied order: systems, Stammdaten,
  interfaces, rows in file order.
- **Headers** (`columns.ts`): `import.column.<kind>.<column>` in de and en (the labels the
  template writes) and the field name or DSL keyword (`masterData`, `maintainedBy`, …), compared
  lowercased without whitespace; the first header of a column counts, a repeated one is
  `unknown_column`. A property column is `<Eigenschaft|Property|properties>: <key>` and plans
  `setProperty`. A missing required column is `missing_required` on every row, named by its
  label in the language most headers use. A header cell longer than `MAX_HEADER_LENGTH` (400
  characters, untrimmed) names no column and is never normalised: an `unknown_column` whose text
  is clipped as a cell value is (never a Stammdaten system column); `detectKind` keys each
  distinct header text once for all kinds. A sheet notes its first 200 unknown columns
  (`unknown_column`, and likewise `catalog_column`), the others without a note.
- **Cells** (`values.ts`): texts trimmed; an empty cell leaves the value. Lists (`sites`, `tags`,
  `carries`, "Pflege") split at `,`, `;` and line breaks; an item in double quotes is one item as
  written, `""` inside is one quote (`listItems`, ADR-0032 update 2026-11-14). Yes/no:
  `ja`/`nein`, `yes`/`no`,
  `true`/`false` (Excel's `TRUE`/`FALSE`), `x`, `1`/`0`, `wahr`/`falsch`, `-`. `category`,
  `protocol`, `format`: a known value by id or by its de/en label from `enums`
  (case-insensitive), else any DSL value. `trigger`: a kind by id or label, a schedule as
  `schedule: <text>` (or `Zeitgesteuert: <text>`). Matrix cells: L, `führend`, `leading`; C, K,
  `Konsument`, `consumer`. **Formula guard** (`guardFormula` / `unguardFormula`): `cellValue`
  drops one apostrophe before a `=`, `+`, `-` or `@` (after any apostrophes) at the cell's start
  and after every `,`, tab and line break inside it (past whitespace and double quotes; ADR-0032
  update 2026-12-08), for every format, so the template's guarded `.csv` cells, and a workbook Excel saved from that CSV (it
  keeps the apostrophe visible), read as the model's value. **Dates:** the reader ignores styles (ADR-0032), so a cell Excel
  formats as a date arrives as its serial number (`46338`) and a property column stores that
  text; no vocabulary field is a date. Acceptable: the import guide
  tells users to enter dates as text (`2026-11-12`), and the template writes
  property values as strings, so they round-trip. No `numFmt` lookup: it would read `styles.xml`,
  against ADR-0032's "styles are ignored".
- **Cell bounds** (`packages/import/CLAUDE.md`, "Cell bounds"; the numbers in `IMPORT_LIMITS`):
  the import runs in the server process and `planImport` reads the rows again after each refused
  row, and a row reader passes over a cell's whole text before any length check, so the file's
  readers bound the text first. The kept cells of a file hold at most 50 million characters
  (`maxCharacters`; a shared string or a repeated `.ods` cell counted once per cell; 7 sheets ×
  1,000 rows × a 4,000-character description and a dozen names of 200 are about 45 million), or
  `C4V_UPLOAD_MAX_MB` in bytes when that is more, so only shared or repeated texts are refused
  that were read before; a workbook cell at most 32,767 (`cellCharacters`, Excel's limit; not a
  `.csv` cell); a workbook's sheet name at most 255 (`sheetName`, `ImportRowRef`'s maximum; a
  longer one is refused, not cut, since `rowId` and `excludedRows` name a sheet by it). Each is
  422 `invalid_import` `unsupported_format` before a row is read. In the preview a row's `name`
  is clipped as an echoed cell value (80 characters, also for a skipped row and the tables
  sheet's `table.column`), and a row lists its first 20 issues (`MAX_ROW_ISSUES`; its property
  and system columns are not read after them). Not bounded per response: the row notes
  (`new_department`, one per list item) and the header text an issue repeats (400 characters).
- **Matching** (`BaseReader.match`): an ID cell (a DSL identifier, else `invalid_id`) matches the
  key of its namespace (another kind there: `wrong_kind`; unknown: a new element with that ID,
  with the `same_name` info when another catalog element has its name); else the normalized name
  (NFC, trimmed, inner whitespace one space, lowercased) among the namespace's top-level catalog
  elements and the planned rows' new ones (one of the kind matches, one of another kind is
  `wrong_kind`, several are `ambiguous_name`, none: new, its ID from `suggestId` of
  `@c4visual/model` (compiler-free: the server bundle carries no grammar) with the planner's
  taken ids, so later rows can reference it). `local` elements and what departments declare are
  never matched; a name equal to a `local` element is
  the `local_name` info. A second row of an element is `duplicate_row` (per group in the matrix).
  References (`owner`, `sites`, "Pflege", source, target, middleware, `carries`, the matrix's
  system columns) resolve by ID path, then normalized name, among the position's kinds (spec §16)
  in the model and the planned rows (`unknown_reference`, `ambiguous_name`, `wrong_kind`). A
  Stammdaten header that names no system is a system column only when its cells are all L or C
  (then each marked row is `unknown_reference`), else `unknown_column`.
- **Rows → operations:** a new system `addSystem`, interface `addInterface`, object
  `addMasterData` (once, on its first planned row), group `addMasterDataGroup` (the row's one L,
  its Cs, "Pflege", "Attribute"), then `setProperty` per property; an existing element `setElementField` per
  changed scalar (the name only with an ID: a name-matched row keeps the name), the union for a
  list (only when it gains an item, shown old → new), `setProperty` per changed property. An
  existing group gains its new Cs (`setElementField consumers` with the union) and its new
  "Pflege" departments (`setMaintainedBy` `maintains: true`) and its new attributes
  (`setElementField attributes` with the union, ADR-0032 update 2026-11-14; also on the
  object row after named groups, beside its consumers); an L on its leader plans nothing,
  on another system is `leading_changed`. A row with markers, and every new group, has exactly
  one L (`leading_count`); an object's implicit group next to named groups is `mixed_groups`; a
  later row of an object that fills an object field differently is `invalid_value` (`other`). An
  existing interface's source, target and direction never change (`endpoint_changed`). A
  Stammdaten row of transaction data (ADR-0032 update 2026-11-14: "Art" `Bewegungsdaten`,
  or matched to existing transaction data; the kind follows the matched element, another "Art" is
  `wrong_kind`) has its origin as L: new `addTransactionData`, an existing one without an origin
  `setOrigin`, another origin `origin_changed`, two Ls `leading_count`, a C or a Stammdaten field
  cell `invalid_value`, an L on a container or asset `wrong_kind`. The template writes the
  catalog's transaction data after the master data rows. **The list form** (ADR-0032
  update 2026-11-14): the Stammdaten columns `leading` ("Führendes System" / "Leading system")
  and `consumers` ("Konsumenten" / "Consumers") of `LIST_FORM_COLUMNS` (columns.ts: read, not
  written by the template; `readColumns` is both) are list cells of references (position
  `consumer`) that `#markers` adds to the row's matrix Ls and Cs, each item as one marked system
  column headed by the list's header (an item a matrix column already marks the same way counts
  once), so a list row plans the matrix row's operations and issues (the column named is the
  list's; a marker's `label` is the header or the item as typed, the value of an origin's
  `wrong_kind`); the shapes mix in one sheet. A system marked both L and C in a row (only the
  list can) is `invalid_value` at the later mark, skipping the row. Nothing
  is ever deleted, cleared or renamed. Every operation also passes `EditOperationSchema` (else
  `invalid_value` or `too_long` on its field's column) and clears no value
  (`clearsCatalogValue`, `null` or an empty list, else `invalid_value` on the identity
  column).
- **`planImport`:** the rows on the head's cached compile, then `ModelService.applyOperations`
  (the compile pool). A refused operation (`RefusedOperation`) makes its row `planner_failed`
  (`op`, `reason`, the failure's params) and the rows are read and planned again without it
  (rows that referenced it become `unknown_reference`), until a plan succeeds; unticked rows
  (`excludedRows`) are skipped the same way. No plan for 0 operations or more than
  `IMPORT_LIMITS.maxOperations` (500): the preview then only counts them (planning thousands
  of operations would hold a compile worker for minutes).
- **`previewImport`:** the rows and the plan's `EditPreview` (`editPreviewOf`), authorized as a
  `propose` onto the ref (ADR-0026 exception included), without the token scope (the route's is
  `read`). **`commitImport`:** per attempt the re-plan on the current head, the limit (413
  `payload_too_large`, `ImportOperationLimitDetails`), something to change (`invalid_changes`
  `no-changes`, also for a re-import of the same file), the change-set limits, the `planHash`
  (409 `ref_changed` with `ImportChangedDetails { preview }`), `authorizeChange` `commit`, the
  gate (no override), one commit with `C4visual-Origin: import` (message `Import to <ref>: <file>
  (<n> operations)` and a line per summary) through `ModelService.commitFiles` (audit origin
  `import`); a lost compare-and-swap re-plans, `EDIT_COMMIT_ATTEMPTS` times.
  **`proposeImport`:** `targetHeadFor(ref, base)`, the re-plan there (no `planHash`), the same
  checks with `propose`, `ProposalService.create` with the origin `import`, the plan's compile as
  `staged` and the operations and summaries stored (`proposal_operations`). Migration
  `0026_import_origin` adds `import` to the origin checks of `audit_events` and `proposals`.
- **A lost answer** (#939): `commitImport`, `proposeImport` and `proposeLocalImport` are `once` routes. A proxy may cut the
  answer off while the save goes on, and Chromium sends a POST a second time by itself when the connection had been used
  before and breaks before any answer. `RequestMemory` (`routes/request-memory.ts`, in front of every `once` handler, in
  `addContractRoute`) runs the id in the `Idempotency-Key` header once: the same id gets the answer of the first run, with
  another content or after the person's rights changed 409 `conflict`. `GET /api/v1/requests/:id` (`requestOutcome`,
  session only, the person's own) waits 5 seconds for a running save and then says `running`, or how it ended.
  Memory only, `REPEAT_LIMITS`: 10 minutes, 20 per person, 500 in all, an answer up to 32 KB; of the request a hash. A
  restart forgets it, and the page then says that it does not know. A server that stops waits for these saves
  (`preClose`), also when their connection is gone; without the header it does not. Tests with a proxy:
  `test/request-memory.test.ts`.
- **Body limit:** the base64 of a file at `C4V_UPLOAD_MAX_MB` plus 1 MiB; the reader refuses a
  larger file with 413 `payload_too_large` (`PayloadTooLargeDetails`).
- **Speed:** the time grows with the number of operations and with the size of the files they change, since a changed file is parsed
  again after each operation; the size of the whole workspace counts less. The preview plans once, the commit once more. Measured on 2026-12-30 on a fast desktop computer with other
  work beside it, half new systems and half new interfaces. "Before" is 0.6.3 and earlier, when every file that refers to anything in the
  changed one was linked again after each operation (#870):

  | Demo company (51 `.c4v` files) | Before | Now |
  |---|---|---|
  | Preview of 500 operations, through the server | 18.6 s | 6.1 s |
  | Commit of them, through the server | 23.3 s | 5.6 s |
  | Planning alone (`applyOperations`), 50 operations | 1.5 s | 0.5 s |
  | Planning alone, 250 operations | 7.6 s | 2.0 s |
  | Planning alone, 500 operations | 16.0 s | 4.8 s |

  "Through the server" is a test server in one process with a real git repository, without a network or a proxy. Before and now ran one after the
  other. The same planning took up to 23.7 s before while more ran on that computer, so compare the columns, not single numbers. The `dsl` planners' declaration
  lookups are cached per syntax tree. `test/import-limit.test.ts` says nothing about the speed: its 500 operations mostly change small files.
- **Template** (`importTemplate` of `@c4visual/import`, route `importTemplate` in `routes/imports.ts`,
  `importTemplateOf` in `write/imports.ts`: every viewer-up reading role over REST,
  token scope `read`, no grant-only access; `authorizeChange(read)`, then `ModelService.getCompiled` of
  any ref or commit, 404 `ref_not_found`): the catalog (no department's declarations) in source
  order, headers `import.column.*` and sheet names `import.sheet.*` in the query's `locale`. An
  `.xlsx` (`writeXlsx`: inline strings, header row bold and frozen, no other styles, fixed zip
  times, so the same model gives the same bytes) with "Systeme", "Schnittstellen", "Stammdaten",
  "Fähigkeiten" (`starter=capabilities` answers the starter capability map alone) and
  "Anleitung" (`import.template.guide`: per column its content and allowed values, the model's
  departments and sites, the known categories, protocols, formats and triggers; its header names
  no content column, so the import ignores it), or the `.csv` of one kind (`writeCsv`). Every
  cell is what `importRows` reads as the model's value, so a re-import plans 0 operations:
  references by ID path (`erp.pps`), lists joined with `, ` by `listCell` (an item that holds
  `,`, `;` or a line break, starts with `"` or has outer spaces in double quotes; a row
  whose list holds a line-break item still reads as `invalid_value`), yes/no as the locale's
  "ja"/"yes"
  only when true, a system's level only when it differs from `defaultSystemLevel` of its
  category, a trigger as `triggerText` (`schedule: <text>`), `Eigenschaft: <key>` columns for
  every property key of the sheet (sorted). The matrix: one row per object without groups (its
  implicit group), else one row per group plus, after them, an object row holding only the
  object's own consumers, attributes and properties when it has any; the "Attribute" column holds
  each row's list joined with `, ` by `listCell`; one column per catalog system, then per
  other element a group leads or consumes (modules, assets), headed by its ID path, or by its name
  when the ID would read as a field column (a system `pflege`) and the name names it alone; the
  markers `L` and `C`. The `.csv` guards with an apostrophe every place where a cell could start like a
  formula (its start, and after a `,`, tab or line break inside it) and quotes a cell that holds
  `,` or a tab;
  the `.xlsx` writes inline strings (never formulas) and adds one only before an apostrophe-led
  formula start, so `cellValue`'s drop leaves it. Excel turns a date-like text (`2028-12-31`) of
  an opened `.csv` into a date (a workbook saved from it holds the serial number); the `.xlsx`
  keeps it text. Answered with the format's `Content-Type`, `Content-Disposition: attachment`
  (`c4visual-vorlage-<ref>.xlsx`, `c4visual-vorlage-<kind>-<ref>.csv`, the ref's `/` as `-`)
  and `Cache-Control: private, no-store`.
- Tests: the readers', the rows' and the import guide's are in `packages/import/test/` with the
  spreadsheet fixtures the tests here import from there; here `test/import-routes.test.ts` (real git: commit with origin and audit, re-import, the gate, 409,
  the limit, a proposal, access), `test/import-limit.test.ts` (500 operations),
  `test/import-template.test.ts` (the golden example's and `import-template-model.ts`'s template
  re-import with 0 operations in de and en, the formula guard, the Excel and LibreOffice
  fixtures, the writers, the route), `test/import-sample.test.ts` (the demo company's samples in
  `examples/demo-company-layer/import/` on the demo's `main` and `scenario/soll-2027`: each
  row's action as their README lists it, the skipped rows' issues, the plan's findings, a re-import
  of the `.xlsx` and the `.csv` with 0 operations, the CSV's `;` and Windows-1252; no git).

## The spreadsheet reader

**Spreadsheet reader** (`packages/import`; its files are listed in
[its CLAUDE.md](../../../packages/import/CLAUDE.md)): `readImportFile({ name, data }, config.upload)`
→ `ImportWorkbook` (`format` `xlsx`, `xls` or `ods` with its `sheets` and `hiddenSheets`, or `csv` with one
sheet, its `delimiter` and `encoding`); an `ImportSheet` is `{ name, rows, overLimit }`, a row
`{ number, cells }`
(only non-blank rows, numbered as the spreadsheet numbers them; cells from column A, `""` for an
empty one, trailing empties dropped, texts not trimmed). The route stories build on it.
- By content first: a zip is `.ods` when its `mimetype` entry says
  `application/vnd.oasis.opendocument.spreadsheet`, else `.xlsx`; an OLE2 compound file is
  `encrypted` when its directory has `EncryptedPackage`, else `.xls`; other bytes are CSV only
  under `.csv`, `.tsv` or `.txt`. `.xlsb`, other OpenDocument files and damaged files are
  `unsupported_format`. The same workbook as `.xlsx`, `.xls` and `.ods` reads into the same
  sheets and cell texts (`packages/import/test/read.test.ts`, ADR-0032 update of 2026-11-14).
- `.xlsx`: `_rels/.rels` → the workbook → its relationships → the visible worksheets in tab order
  and the shared strings; hidden and very hidden worksheets are not read, only named in
  `hiddenSheets` (so the import lists them as ignored, ADR-0032); chart sheets are left out; transitional
  and strict namespaces. Cell text by type: `s`, `inlineStr` (rich text joined, `rPh` dropped,
  `_xHHHH_` undone), `str`, `e`, `d` as written, `b` → `TRUE`/`FALSE`, `n` in its shortest
  form (`String(Number(v))`); a formula gives its cached value; no styles (a date stays its
  serial number). Literal CRLF in XML text reads as LF (Excel writes CRLF).
- `.ods`: `content.xml` only (with `mimetype` and the manifest: encryption data for
  `content.xml` → `encrypted`). Top-level `table:table`s in order; a table style with
  `table:display="false"` is a hidden sheet. `table:number-rows-repeated` and
  `table:number-columns-repeated` count; an empty repeat only moves on (LibreOffice's trailing
  million rows), a filled one is expanded until the row limit; a filled cell beyond XFD or row
  1048576 is `unsupported_format`. Cell text: `float`/`percentage`/`currency` the
  `office:value` in its shortest form (a 1/0 shown as `TRUE`/`WAHR`/`FALSE`/`FALSCH` is a
  LibreOffice boolean formula → `TRUE`/`FALSE`), `boolean` → `TRUE`/`FALSE`, `date`/`time`
  their ISO value, `string` its `office:string-value` or the paragraphs, `calcext:value-type`
  `error` the shown text; paragraphs joined by LF, white space collapsed (ODF §6.1.2), `text:s`,
  `text:tab`, `text:line-break` kept; annotations, `draw:*` and nested tables not read.
- `.xls`: the compound file's `Workbook` stream (regular sectors, or the mini stream
  under 4096 bytes; `Book`, BIFF5 and older → `unsupported_format`), BIFF8 records: the globals'
  BoundSheet8 (hsState 1/2 → `hiddenSheets`, chart and macro sheets left out), FilePass →
  `encrypted`, the SST with its Continue records (a string running on starts the next segment
  with a flags byte; rich runs and phonetic data skipped); per worksheet LabelSst, Label, RString,
  Number, RK, MulRk, BoolErr (`TRUE`/`FALSE`, errors as `#DIV/0!`), Formula (cached number,
  boolean, error, or the String record after it); embedded BOF…EOF substreams skipped; rows
  sorted by number. Every sector chain is walked once and bounded by the sector count; a stream
  shorter than its directory entry says, and globals or a worksheet without EOF, are
  `unsupported_format`. A sheet's cells are collected without padding; only the rows `SheetRows`
  keeps are filled up to their last cell.
- CSV: UTF-16 with a BOM, else UTF-8 (BOM dropped), else Windows-1252 (German Excel, only
  without a BOM: a declared UTF-8 file that is not valid is `unsupported_format`); a NUL byte
  outside UTF-16 is `unsupported_format`. The delimiter is the one of `;`, tab and `,` the
  first non-blank record holds most often outside quotes (tie or none: `;`). RFC 4180 with
  Excel's leniency (text after a closing quote joins the field); a quote never closed is
  `unsupported_format`; CRLF inside quotes becomes LF.
- Limits: the file within `C4V_UPLOAD_MAX_MB`, and the declared uncompressed sizes of the zip
  entries it inflates (only the parts above) within it before anything is inflated (zip bombs;
  `inflateZipEntry` of `packages/import/src/zip.ts` decodes an entry no further than its
  declared size, and one larger or smaller than declared, one whose CRC-32 is not the declared
  one, a name listed twice and records that
  share or overlap their data are `unsupported_format`) → 413
  `payload_too_large` (`PayloadTooLargeDetails`, `tooLarge` of `upload/extract.ts`); more than
  `IMPORT_LIMITS.maxRows` (1000) non-blank rows after a sheet's first one: `SheetRows` keeps no
  further row and marks the sheet `overLimit`; a CSV file is then `too_many_rows` (`sheet`,
  `maxRows`), a workbook sheet only when the import reads it as content (`requireRowLimit`;
  ADR-0032 lists other sheets as ignored); no filled cell in any visible sheet → `empty` (all 422
  `invalid_import`, `InvalidImportDetails`). One `CellBudget` per file: every kept
  row's cells (column A to its last filled one) count, and past `IMPORT_LIMITS.maxCells`
  (5 million) the file is `unsupported_format`. The bytes do not bound the cells: a repeated
  `.ods` cell in repeated rows, or an `.xlsx` row with one cell in column XFD, is 16384 cells
  per row, which read as gigabytes of rows on the server's own thread before. The budget
  counts the kept cells' characters as well (`IMPORT_LIMITS.maxCharacters`, a shared string
  once per cell), and a workbook cell over `IMPORT_LIMITS.cellCharacters` or a sheet name over
  `IMPORT_LIMITS.sheetName` is `unsupported_format` (spreadsheet-import.md, "Cell bounds"). Past the row
  limit a sheet's later rows are skipped, their cells neither read nor padded nor filled in.
  Each part or substream is read once: an `.xlsx` sheet list naming one part twice, two `.xls`
  BoundSheet8 records of one offset and `.xls` substreams that overlap (a worksheet's records
  lie after the globals and end before the next sheet's substream starts, hidden and chart
  sheets included) are `unsupported_format`.
- saxen reads no DTD, so entities never expand; character references and the five predefined
  entities are decoded by the reader (saxen's own decoder truncates code points above U+FFFF).
