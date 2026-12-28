# ADR-0032: Spreadsheet import as a write channel of edit operations

- **Status:** Accepted
- **Date:** 2026-11-12
- **Updated:** 2026-11-28: the `measures` sheet (the Kennzahlenhandbuch) and the `fields` sheet
  ([update](#update-2026-11-28-the-kennzahlenhandbuch-and-the-fields-sheet)).
- **Updated:** 2026-11-29: the `tables` sheet (the schema import)
  ([update](#update-2026-11-29-the-tables-sheet)).
- **Updated:** 2026-12-08: the formula guard also inside a cell, and quotes around a cell that
  holds a comma or a tab ([update](#update-2026-12-08-the-formula-guard-inside-a-cell)).
- **Updated:** 2026-12-24: a damaged file is refused, never read in part, a byte-order mark is
  the file's encoding, and the server reads a file in a worker ([update](#update-2026-12-24-damaged-files-and-a-declared-encoding)).
- **Updated:** 2026-11-13 and 2026-11-14, the updates listed below; 2026-12-24: the section
  [Current decision](#current-decision).
- **Updated:** 2026-12-28: the data dictionary reads the form of the `tables` sheet and is no import
  ([update](#update-2026-12-28-the-data-dictionary-is-no-import)).
- **Extends:** [ADR-0021](0021-one-write-path.md) (a new write channel; see its
  [Update 2026-11-12 (import channel)](0021-one-write-path.md#update-2026-11-12-import-channel))
  and [ADR-0022](0022-semantic-edit-operations.md) (the import's rows become operations; the
  limit is its
  [Update 2026-11-12 (import routes)](0022-semantic-edit-operations.md#update-2026-11-12-import-routes)).
  Builds on [ADR-0003](0003-catalog-departments-local-elements.md) (the catalog is IT's; `local`
  elements stay review items), [ADR-0005](0005-master-data-attribute-groups.md) (one leading
  system per attribute group), [ADR-0007](0007-editing-dsl-and-guided-forms.md) (targeted text
  edits), [ADR-0008](0008-roles-department-scope-oidc.md) (roles),
  [ADR-0014](0014-mit-license-dependency-policy.md) (dependencies),
  [ADR-0023](0023-change-proposal-workflow.md) (proposals) and
  [ADR-0024](0024-api-tokens-and-git-access.md) (token scopes).

## Current decision

What holds after the update of 2026-12-28, in short; the sections named are the detail and the record.
Rewrite it with every update ([the ADR rule](README.md)).

- **Rows become edit operations** ([ADR-0022](0022-semantic-edit-operations.md)) on the one write path, as
  one commit or one proposal with the server-set origin `import`: previewed, all or nothing, at most
  500 operations and 1,000 data rows per sheet. The server reads the file again at submit.
- **Who:** Experts and admins over REST. A KeyUser imports the own department's **local tools** (systems
  and interfaces sheets) as `local` elements, always as a proposal and never changing an existing one
  ([update](#update-2026-11-14-keyusers-import-their-departments-local-tools)). `c4visual import` runs the
  same code on a local folder.
- **Additive:** it never deletes, clears or renames an ID; an empty cell leaves the value, a list cell only
  adds. What would replace a decision is a row issue (`leading_changed`, `origin_changed`,
  `endpoint_changed`, `parent_changed`, `department_changed`, `field_changed`, `column_changed`,
  `schema_changed`, `local_changed`).
- **Matching:** by ID, then by normalized name. The catalog's import matches catalog elements, never a `local`
  one; a department's import matches only that department's own `local` tools, never a catalog element.
- **Formats:** `.xlsx`, `.xls`, `.ods` and CSV with our own readers in `packages/import` (Node only). A
  damaged file is refused, never read in part; a UTF-8 byte-order mark is binding; the server reads each
  file in a worker thread of its own.

| Sheet | Writes |
|---|---|
| Systems | systems and their well-known properties; creates the departments and sites it names by display name; "Genutzt von" adds usage |
| Stammdaten | objects and groups as a matrix (L, C) or a list; transaction data with its `origin`; attributes |
| Interfaces | interfaces between existing or new systems |
| Capabilities | capabilities with their supporters; a starter map is a second template |
| `measures` (Kennzahlenhandbuch) | KPIs in the department each row names, never creating one; the data-link columns are display-only |
| `fields` | fields of master-data groups and transaction data |
| `tables` | schemas, tables and columns from a filtered list (`INFORMATION_SCHEMA` aliases, the request's system parameter); a row without mapping and key is skipped and counted; never in a department's import |

- **The template round-trips** with zero operations, from one read-scoped route. Its `.csv` guards every
  place a formula could start with an apostrophe the import drops again; a list item with `,` or `;` stands
  in double quotes. The table downloads follow the same rule: change both writers together.
- **An empty `main`:** the import is the first commit, with `c4visual.json` and the company
  ([update](#update-2026-11-14-an-inventory-from-zero-organization-used-by-capabilities-an-empty-main)).

- **No import:** the data dictionary („Datenlexikon“) reads a list in the form of the `tables` sheet, but writes
  no operation and nothing into the model ([update](#update-2026-12-28-the-data-dictionary-is-no-import)).

## Context

Companies that start with C4visual already keep their system inventory, their interface list and
often a Stammdaten matrix ("who leads, who consumes") in Excel. Typing 150 systems into forms or
the editor is the reason a first model never gets finished. The import brings these files in:
an Expert picks an `.xlsx` or `.csv` file,
sees each row's effect, and commits it or saves it as a proposal.

An import is a bulk write into `catalog/`, the files IT owns, and its input is a file nobody
reviewed. Before it lands we need one answer to:

- how rows become file content without regenerating or pretty-printing `.c4v` files
  (invariant 4) and without a second write path next to ADR-0021's;
- who may import, onto which refs, and how the import is named in commits, the audit and
  proposals;
- what a row means for an element that already exists: what is matched, what is changed, what is
  never touched (invariant 3: IDs are stable keys);
- which files are read, how, and within which limits;
- how many operations one import may write, when every channel but the interview is capped at 50
  per save (ADR-0022).

The maintainer decided: up to 500 operations as one change, on the import routes only.

## Decision

### The channel: rows become edit operations

- **Rows become semantic edit operations** ([ADR-0022](0022-semantic-edit-operations.md)),
  planned into minimal `TextEdit`s by `applyOperations` (`packages/engine`) and the `dsl`
  planners, previewed, then written as **one commit or one proposal**. The import never generates
  or regenerates a `.c4v` file and never writes DSL text of its own: a second `system erp` would be
  a duplicate anyway, and a regenerated file would lose the authors' formatting and comments.
- **The vocabulary** grows additively (ADR-0022's rule) by the catalog operations `addSystem`,
  `addInterface`, `addMasterData`, `addMasterDataGroup`, `setElementField` with a
  closed field list per kind and `setProperty`. New declarations go into the catalog file
  the promote planner chooses (`packages/dsl/src/edit/ops/promote-local.ts`). Forms may use the
  same operations later; nothing in them is import-specific.
- **The write path is ADR-0021's**, with nothing left out: the plan's result is a `FileChanges`
  on the head; `authorizeChange` runs on the planned paths, the target ref and the transport; the
  "no new errors" gate compares the result with the head (an introduced error refuses the import
  with 422 `compile_errors`; **no override**, for any role); one commit with compare-and-swap;
  `recordAudit` with origin `import`.
- **Preview, then submit** (ADR-0022's routes, for a file): `previewImport` reads the file, plans
  on the ref's head and answers per row its action and issues, the base commit, the `planHash`,
  the changed files and elements, the introduced and resolved findings and the summaries.
  `commitImport` and `proposeImport` send **the same file again**, with the CSV content choice and
  the rows the Expert unticked, never operations or text edits: the server is stateless between
  preview and submit (ADR-0021) and re-plans from the file on the current head.
  - `commitImport` lands only if the re-plan's `planHash` equals the previewed one, else 409
    `ref_changed` with a new preview ("commit what you previewed").
  - `proposeImport` creates a new `proposal/<n>` from the re-plan on the target head through
    `ProposalService` ([ADR-0023](0023-change-proposal-workflow.md)), without the hash check, as
    every operation proposal (ADR-0022): an Expert reviews its result. It stores the operations
    and their summaries like an operation-sourced proposal.
- **Deterministic** (invariant 2): the same file on the same head gives the same rows, operations
  and `planHash`. Operations follow a fixed order: the systems sheet, then Stammdaten, then
  interfaces (so references to rows of the same file resolve), rows in file order.

### Who imports, onto which refs

| Action | Who | Token scope | Transport |
|---|---|---|---|
| `previewImport` | Experts and admins | `read` | `rest` |
| `commitImport` onto `main` or `scenario/*` | Experts and admins | `commit` | `rest` |
| `proposeImport` to `main` or `scenario/*` | Experts and admins | `propose` | `rest` |

- **Experts and admins only.** The import writes `catalog/`, which IT owns (ADR-0003), and
  KeyUsers are limited to their departments' paths (ADR-0008); a KeyUser import of a department's
  local tools has its own routes since the
  [update of 2026-11-14](#update-2026-11-14-keyusers-import-their-departments-local-tools). The route descriptors require the role `expert` (admins pass as
  everywhere), and the handler calls `authorizeChange` with `commit` or `propose` on the planned
  paths, so a `[read, propose]` token can only propose ([ADR-0024](0024-api-tokens-and-git-access.md)).
- **REST only.** The routes are not `grantAware`, so interview grants get 403; no MCP tool, no git
  hook and no interview tool imports (invariant 10, ADR-0013). Viewers and KeyUsers get 403 on these
  routes (a KeyUser imports a department's local tools since the
  [update of 2026-11-14](#update-2026-11-14-keyusers-import-their-departments-local-tools)).
- **Targets:** `main` and `scenario/*`. A proposal ref is no import target: a change of that size
  is its own proposal, and an Expert who wants to stage an import imports it into a scenario.
- **Origin `import`:** a new server-set origin in `ORIGINS` (`packages/api-contract`), **not** in
  `CLIENT_ORIGINS`, so no client can name a change an import or an import something else. It is
  written to the `C4visual-Origin` trailer, the audit event and the proposal. The import renames
  nothing, so its commits carry no `C4visual-Renamed-Key` trailer.

### Additive semantics

- **Never deletes.** No row removes an element, a group, a usage or a file; a row missing from the
  file leaves its element as it is. Retiring or removing elements by import needs a decision of
  its own.
- **An empty cell leaves the value.** A filled cell sets its field to the cell's value; an empty
  cell is not "clear this field".
- **A filled list cell only adds.** A list field (`tags`, `sites`, `carries`) is one cell. The
  import takes the union: the element's list keeps every item it has, in its order, and gains
  the cell's items it lacks, in cell order; an item the cell leaves out is never removed. Because
  ADR-0022's `setElementField` replaces a list, the import plans the field with that union as its
  value, and only when the union differs from the list (shown as old → new). The same holds for
  the matrix's "Pflege" column: each listed department the group lacks is added with
  `setMaintainedBy` `maintains: true` ([ADR-0026](0026-keyuser-maintained-by.md)); the import
  never plans `maintains: false`. A list unioned with itself is unchanged, so the template (
  filled with the current catalog) round-trips with zero changes. Removing list items stays
  with the editor, the forms and a later decision. In the Stammdaten matrix each system
  has its own cell, so an empty system cell never removes a consumer.
- **IDs are never renamed** (invariant 3). A row matched to an element with a different name
  changes its display name (`setElementField name`); the key stays.
- **A row equal to the model is "unverändert"** and plans no operation, so re-importing the same
  file, or the template, changes nothing.
- **Row actions:** `neu` (an `add*` operation, with its properties), `ändern` (the set operations
  of the changed cells, each shown as old → new), `unverändert`, `übersprungen` (with its
  issues).

### Matching

- **By ID first.** A row with a filled ID cell matches the catalog element with that ID and kind;
  an element of another kind with that ID is the row issue `wrong_kind`; an unknown ID makes a new
  element with that ID. The name is then not used for matching.
- **Then by normalized name** for a row without an ID, among **catalog elements only**: Unicode
  NFC, trimmed, inner whitespace collapsed to one space, compared case-insensitively. One element
  of the row's kind matches; one of another kind is `wrong_kind`; more than one is
  `ambiguous_name`; none makes a new element with an ID from `suggestId` (ADR-0022).
- **`local` elements are never matched.** A name equal to a department's `local` element
  (ADR-0003) gives an info on the row naming that element; the import creates the
  catalog element and does **not** map the local one (`mapLocal` stays the review queue's action,
  so a department's shadow IT is mapped by an Expert who looked at it). A new element whose name
  equals another catalog element's (an ID row) gets the same kind of info.
- **References** (an interface's source and target, the matrix's system columns, `owner`,
  "Pflege") resolve by ID, then normalized name, against the model plus the rows of the same file
  that are not skipped; an unresolved one is `unknown_reference`.

### Row issues and the all-or-nothing rest

- **Rows with issues are skipped and listed**, the rest is planned. Issues are closed codes
  rendered from `packages/i18n` (`import.issue.<code>`, invariant 9), each naming sheet, row (as
  the spreadsheet numbers it, header = row 1) and column: `missing_required`, `invalid_id`,
  `invalid_value`, `too_long`, `unknown_reference`, `ambiguous_name`, `wrong_kind`,
  `duplicate_row`, `mixed_groups`, `leading_count`, `leading_changed`, `planner_failed` (the list
  is appended like ADR-0022's failure reasons).
- A row whose operation a planner refuses (`EditFailure`) becomes `planner_failed` in the preview
  and the preview re-plans without it; so does a row the Expert unticks, and rows that reference a
  skipped row are then `unknown_reference`.
- **The rest is all or nothing:** the commit or proposal holds every planned row or none. An
  introduced error refuses the whole import; the server never drops rows to pass the gate, the
  Expert unticks them and sees the new preview.

### Formats

- **`.xlsx`** with up to three content sheets: systems, Stammdaten, interfaces. A sheet's kind
  comes from its header row (header aliases from the de and en labels in `packages/i18n` and the
  DSL keywords, case- and space-insensitive), not from the sheet name; the first sheet of each kind
  in workbook order is read, any other sheet (the template's "Anleitung", a second sheet of a kind)
  is listed as ignored. Cell values are shared strings, inline strings, numbers, booleans and
  cached formula values; formulas are never evaluated, styles are ignored.
- **`.csv`** with one content kind per file, preselected from the headers and chosen by the Expert
  ("Inhalt: Systeme / Schnittstellen / Stammdaten"). Delimiter `;`, `,` or tab, detected from the
  header row; UTF-8 (a BOM is dropped) or Windows-1252 when the bytes are not valid UTF-8 (German
  Excel's "CSV (Trennzeichen-getrennt)").
- **The Stammdaten matrix:** one row per Stammdaten object or attribute group; one column per
  system, holding **L** (leading; also accepted: "führend") or **C** (consumer; also accepted: "K",
  "Konsument"), case-insensitive; a "Pflege" column naming the departments that maintain the data
  (`maintainedBy`). **Exactly one L per row** (`leading_count`, ADR-0005, invariant 6). A row
  without a group describes the object's implicit group; mixing the implicit group and named
  groups for one object is `mixed_groups` (C4V-MD-005).
- **A row for an existing attribute group** (matched as above) is additive too:
  - a **C** on a system that is not yet a consumer adds it: the import plans `setElementField`
    `consumers` on the group with the union (the existing consumers plus the new ones), a field
    added to the closed Stammdaten list; an empty cell or a missing system column removes no
    consumer;
  - an **L** on the group's leading system plans nothing; an **L** on another system is the row
    issue `leading_changed` (naming the current and the file's leading system), because changing
    the leader replaces a decision rather than adding one (ADR-0005). The Expert changes it in
    the editor or a form; the import does not;
  - "Pflege" adds the departments the group lacks (union, above).
  - "Attribute" adds the attributes the group lacks (union, `setElementField` `attributes`;
    update 2026-11-14).
- **`.xls` and `.ods`** are read as workbooks like an `.xlsx` (see
  [Update 2026-11-14 (`.xls` and `.ods`)](#update-2026-11-14-xls-and-ods)).
- **Not read:** encrypted files and every other format, each refused as `invalid_import` with a
  closed reason (`unsupported_format`, `encrypted`, `empty`, `too_many_rows`,
  `no_known_headers`).

### The own reader

- **On the server only** (`apps/server/src/import/`): an `.xlsx` reader on `fflate`
  (already a server dependency) and `saxen` (MIT, already in the lockfile through `bpmn-moddle`,
  added as a direct server dependency), and an RFC 4180 CSV parser. The template writer is
  the same small code on `fflate`. No runtime dependency in an isomorphic package; the browser
  sends the file and shows the server's preview.
- **Not SheetJS** from npm (frozen at 0.18.5 with open advisories; newer builds only from its own
  CDN) and **not `exceljs`** (heavy, and its `jszip` is dual-licensed MIT/GPL-3.0).

### Limits

- The file is at most `C4V_UPLOAD_MAX_MB` (413 `payload_too_large` `limit: maxBytes`, as for
  uploads).
- **Zip bomb:** an `.xlsx` is read as uploads read a zip (`apps/server/src/upload/extract.ts`).
  First the central directory only; the declared uncompressed sizes of the needed entries
  (workbook, shared strings, the content sheets) together stay within `C4V_UPLOAD_MAX_MB`, else
  413 `payload_too_large` `limit: maxBytes` before anything is inflated. Then only those entries
  are inflated, and inflation stops at an entry's declared size, so a zip that lies about its
  sizes cannot exceed the bound in memory or in time; an entry that does not inflate to exactly
  its declared size, a name listed twice and central directory records that share or overlap
  their data are `invalid_import` `unsupported_format`.
- At most 1000 data rows per sheet (`too_many_rows`); every cell within `EDIT_LIMITS`
  (`too_long`).
- **Cell budget**: at most 5 million kept cells per file, over all its visible
  sheets (`IMPORT_LIMITS.maxCells`; a kept row counts from column A to its last filled cell), else
  `invalid_import` `unsupported_format`. The declared bytes do not bound the cells a workbook
  expands to: a repeated `.ods` cell in repeated rows, or an `.xlsx` row whose only cell is in
  column XFD, is 16384 cells per row from a few bytes.
- **Character budget** (2026-12-08): the kept cells of a file hold at most 50 million characters
  (`IMPORT_LIMITS.maxCharacters`, or the upload limit in bytes when that is more), a text that
  cells share counted once per cell; a workbook cell holds at most 32,767 characters (Excel's
  limit; not a `.csv` cell) and a workbook's sheet name at most 255; else `invalid_import`
  `unsupported_format`. The cells do not bound the characters: an `.xlsx` cell names a shared
  string by reference. The preview repeats a row's name clipped to 80 characters and a row's
  first 20 issues.
- **At most 500 operations per import**, as one commit or one proposal, chosen by the import
  routes and never by a client flag (the
  [ADR-0022 amendment](0022-semantic-edit-operations.md#update-2026-11-12-import-routes)).
  `previewImport` plans any number of operations, 0 included, and reports the count. `commitImport`
  and `proposeImport` take 1–500: more than 500 is refused with 413 `payload_too_large`, its
  details naming the 500-operation limit (typed in `packages/api-contract`), as the interview refuses more than
  200, and the Expert unticks rows or splits the file; 0 (every row `unverändert` or
  `übersprungen`) is refused with 422 `invalid_changes` `no-changes`, as an empty proposal or
  interview submission is. Splitting automatically would break "all or nothing". A server test
  measures 500 operations on the CI runners.

## Consequences

- A spreadsheet is one reviewable change: one commit with origin `import` and one audit event, or
  one proposal whose review shows the summaries of every row.
- The import adds no permission model, gate or commit code of its own; reviews check it against
  ADR-0021 like every channel. ADR-0021's channel list and `ORIGINS` gain `import`.
- The vocabulary gains six catalog operations with planners, schemas, `edit.summary.*` messages
  and round-trip tests (ADR-0022's consequences); forms can reuse them.
- An import cannot clear a value, remove a list item, a consumer or a maintaining department,
  change a group's leading system or retire an element; the editor, the forms and a later
  decision do that. An Expert who renames an element in Excel without its ID
  gets a new element, which the preview shows as `neu`; the template carries the IDs so this
  stays the exception.
- Matching by name stays predictable (no fuzzy matching, no transliteration): "Mueller" and
  "Müller" are two names, and the preview shows the row as `neu`.
- 500 operations make the server's compile workers busy for one request; a timing test keeps
  it inside the CI timeout, and the route limit keeps other channels at 50.
- The import's codes (`invalid_import` reasons, `import.issue.*`) are closed lists in de and en.

## Alternatives considered

- **Generate `.c4v` files from the spreadsheet:** loses formatting and comments, duplicates
  existing declarations, and bypasses the planners' checks (invariant 4, ADR-0007).
- **Import as an upload of generated files:** the upload channel takes files, not rows; it could
  not show a row's effect, match existing elements or stay additive.
- **Sync semantics (the spreadsheet is the truth, missing rows are deleted, empty cells clear):**
  one forgotten row or column would delete parts of the catalog; deleting is a decision of its own.

- **A filled list cell replaces the list:** a cell that lists fewer items would remove tags,
  sites or carried data (which the Medienbruch and data-flow analyses read) against "never
  deletes".
- **A changed L sets the new leading system:** it replaces a leading-system decision (ADR-0005)
  from a cell nobody reviewed as such; the row issue makes the Expert decide it on purpose.
- **Fuzzy or transliterating name matching:** surprising matches change the wrong element;
  ambiguity is better shown than guessed.
- **Map a same-named `local` element automatically:** a department's shadow IT would disappear
  into the catalog without an Expert looking at it (ADR-0003).
- **KeyUsers import too:** they would write the catalog, which they may not; their department's
  local tools have their own routes since the
  [update of 2026-11-14](#update-2026-11-14-keyusers-import-their-departments-local-tools).
- **MCP or AI imports:** AI never commits (invariant 10); an MCP client can already propose
  changes (`propose_change`).
- **SheetJS or `exceljs`:** advisories and a CDN-only distribution, or weight and a dual licence
  (ADR-0014); reading the few parts of an `.xlsx` we need is small code.
- **Parsing in the browser:** a parser in the SPA, and the server must parse again anyway to
  re-plan at submit.
- **Keep 50 operations:** a 150-system inventory takes three imports. **Split into commits
  of 50:** breaks "all or nothing" and leaves a half import when the head moves.
- **A client-sent limit or flag for the 500:** a client could lift the limit of every channel.

## Update 2026-11-13 (preview above the limit, `endpoint_changed`)

Update 2026-11-13. It amends two details of the decision above; every other rule stays.

- **The preview does not plan above 500 operations.** `previewImport` reads, matches and
  classifies every row of any file within the limits and reports the operation count, 0 included,
  as before. It runs the planners only for **1–500 operations**. For 0 operations and above 500 it
  returns `plan: null` and `canSubmit: false`: every row still shows its action (`neu`,
  `geändert`, `unverändert`, `übersprungen`) and its issues, but there is no `planHash`, no
  findings delta and no `planner_failed` for those rows until the Expert unticks rows (or splits
  the file) down to 500. `commitImport` and `proposeImport` refuse more than 500 with 413
  `payload_too_large` and `ImportOperationLimitDetails` as decided above.
- **New issue code `endpoint_changed`.** The closed list of row issues (§Row issues) gains
  `endpoint_changed`: a row that matches an existing interface but names another source, target or
  direction is skipped, because no vocabulary field changes an interface's endpoints and the import
  never rewrites them silently. It is rendered from `import.issue.endpoint_changed` in de and en
  like the others.
- Why: planning thousands of operations would hold a compile worker for minutes in one request,
  for a plan that no route can submit anyway; the count and the row classes are what the Expert
  needs to untick rows. An interface endpoint is the interface's identity in the views and
  analyses; changing it is an edit in the editor, not a cell.
- Alternatives: planning any number in the preview (minutes of worker time per preview, and the
  CI timing test would no longer bound the import); planning only the first 500 (a plan of rows
  the Expert did not choose); ignoring a changed endpoint (the row would look `unverändert` while
  the file says otherwise).

## Update 2026-11-13 (the template and its formula guard)

Update 2026-11-13 (on the question raised). It adds two details; every other rule
stays.

- **The template round-trips.** `importTemplate` writes the open ref's catalog so that every
  cell is what the import reads as the model's value: IDs, references by ID path, lists joined
  with `, `, a yes/no field only when yes, a system's level only when it differs from its
  category's default, the matrix as one row per group (an object without groups: one row; an
  object with groups: one row per group, then an object row for its own consumers and
  properties) and one column per system headed by its ID. Importing the unchanged template plans
  zero operations (`unverändert` rows only). The "Anleitung" sheet's header names no content
  column, so it is ignored as before.
- **CSV formula guard.** Excel runs a CSV cell that starts with `=`, `+`, `-` or `@` as a formula.
  The template's `.csv` puts an apostrophe in front of every such cell (after any apostrophes it
  already has, so `'=x` becomes `''=x`), and the import's cell mapping (`cellValue`) drops
  one apostrophe before such a start again, for every format: Excel keeps the apostrophe visible
  when it opens the CSV, so a workbook saved from it carries it too. The `.xlsx` writes inline
  strings, which never run, and adds the apostrophe only before an apostrophe-led start (`'=x` →
  `''=x`), so the drop leaves the value as it was.
- Why: the template must not plan changes nobody made, and a prefilled description or vendor
  must never run as a formula. The mapping, not the CSV reader, drops the guard, because the
  apostrophe survives Excel's "save as workbook".
- Alternatives: a leading tab (the import would trim it, but it is invisible in Excel, so an
  Expert cannot tell a guarded cell from one that starts with spaces); quoting alone (Excel still runs a
  quoted `"=1+1"`); dropping the guard in the CSV reader only (the workbook-from-CSV path would
  plan the apostrophe as a change); no guard (a catalog value becomes a formula on a double click).

## Update 2026-11-14 (transaction data origin in the Stammdaten sheet)

Update 2026-11-14 (following ADR-0022's additive vocabulary rule and the matrix convention above). The import read master
data only (`leading`, `consumers`, `maintainedBy`); the Stammdaten sheet now also sets which
system creates transaction data (`origin`, spec §8). Every other rule stays.

- **The column shape follows the matrix.** Transaction data has one row each in the Stammdaten
  sheet, and its **L in a system column is its `origin`**: the system or module where the records
  are created. A new column **"Art" / "Type"** (field `type`) says `Bewegungsdaten` /
  `transaction data` (or `transactionData`) for a new row; empty, `Stammdaten` / `master data` or
  `masterData` is master data, the default, so files without an "Art" / "Type" column read as
  before (a sheet that already had a column with that header, which was unknown and not read, now
  has it read as the data kind: rename or empty it). A row matched to an
  element (by ID, then normalized name, now among master and transaction data) takes that
  element's kind; an "Art" naming the other kind is `wrong_kind`, another word `invalid_value`.
- **Additive, as for a leading system.** A new transaction data row plans `addTransactionData`
  (with its origin when it has an L); an existing one without an origin plans `setOrigin`; an L on
  its origin plans nothing; an L on another system is the new row issue **`origin_changed`**
  (`element`, `current`, `value`), because changing the origin replaces a decision rather than
  adding one. More than one L is `leading_count`; a C, or a filled "Gruppe", "Gruppen-ID",
  "Schlüssel", "Verantwortlich" or "Pflege" cell (fields transaction data does not have), is
  `invalid_value`; an L on a container or asset is `wrong_kind`. An ID row with another name
  renames it (`setElementField name`, which the planner now accepts on a `data:<id>` of
  transaction data, the only field it takes there); properties are `setProperty` as before.
- **The vocabulary grows additively** (ADR-0022) by two catalog operations:
  `addTransactionData` (`name`, `id?`, `origin?`) and `setOrigin` (`data` a `data:<id>`,
  `origin`), with planners (`packages/dsl/src/edit/ops/add-transaction-data.ts`), schemas,
  `edit.summary.*` in de and en and round-trip tests; both are in `CATALOG_OPERATION_KINDS`, so
  the interview never offers them.
- **The template** writes the catalog's transaction data after the master data rows, "Art"
  `Bewegungsdaten` and its origin as L (an origin that is a module gets its own column), and the
  "Art" of master data empty; it still re-imports with zero operations.
- Why: the import's goal is a usable first model, and "which system creates the orders" is the
  transaction data counterpart of the leading system the matrix already holds; one sheet keeps the
  Excel matrix companies already have. An L keeps one marker vocabulary; the "Art" column is
  needed only to create new transaction data, which no cell could otherwise tell from master data.
- Alternatives: a separate transaction data sheet (a fourth content kind, a second matrix of the
  same systems); an "origin" column naming the system (unlike the matrix, and a second way to
  name the same system columns); replacing an existing origin (the import would silently overwrite
  a decision, unlike the leading system).

## Update 2026-11-14 (KeyUsers import their department's local tools)

Update 2026-11-14 (following ADR-0003 (departments declare
`local` elements, which stay review items), ADR-0008 (KeyUsers write their departments' paths
only), ADR-0022 (proposal-only and path-limited like every KeyUser channel) and the approved import
screens the import reused). It adds a second pair of import routes; every rule above stays for the catalog
import, and "Who imports" no longer says KeyUsers never import.

- **What it imports.** A KeyUser brings the department's list of local tools (Excel lists, Access
  databases, small apps) and the flows between them into the department as `local` elements
  (spec §12): the rows of a **systems sheet** become `addLocalSystem` (name, ID, category,
  description, external; used by the department, as the local tool form's "Wer nutzt es?" with
  the department), the rows of an **interfaces sheet** `addLocalInterface` (name, ID, source,
  target, direction, protocol, format, trigger, carried data, description). The headers and cell
  values are the catalog import's (§Formats). Columns only catalog elements have (vendor, owner,
  level, sites, URL, tags, middleware, properties) are listed with the new note
  **`catalog_column`** and not read; a Stammdaten sheet is ignored with the new reason
  **`catalog_only`** (a CSV file of Stammdaten is `no_known_headers`): Stammdaten are the
  catalog's.
- **Matching.** A row matches the department's own `local` element: by ID (`<id>` under the
  department, key `element:<department>.<id>`), then by normalized name among the department's
  local tools; never a catalog element and never another department's local element. A new local
  tool named like a catalog element gets the `same_name` note (an Expert may map it in the review);
  it is still created, as `mapLocal` stays the review queue's action. References (an interface's
  source and target) resolve a bare ID to the department's local system first, as the DSL does
  inside the department (spec §4), then as above among the catalog and the file's rows.
- **Only adds.** A row equal to an existing local tool is `unverändert`; a filled cell that
  differs from it is the new row issue **`local_changed`** (`element`, `value`), and another
  endpoint is `endpoint_changed` as before: the vocabulary has no operation that sets a field of a
  local element (`setElementField` is the catalog's), and changing a local tool is the forms' and
  the editor's.
- **Who, how, where.** `previewLocalImport` (`POST /api/v1/refs/:ref/import/local/preview`,
  role `keyuser`, scope `read`) and `proposeLocalImport` (`…/import/local/proposals`, role
  `keyuser`, scope `propose`), the body naming the `department` (`org:<id>`). REST only, not
  grantAware, no MCP tool, no commit route: a department's import is **always a proposal** an
  Expert reviews, origin `import`, onto `main` or `scenario/*`, up to 500 operations like every
  import route. A KeyUser imports only into one of their own departments (403 `forbidden`
  `department` before the file is read); for every role, Experts included, every planned path
  must lie in `departments/<id>/` (403 `forbidden` `department` with the paths) and
  `authorizeChange` runs on the planned paths with `propose`; the planners themselves refuse a
  department declared outside its folder (`not_department_owned`, so the rows are
  `planner_failed`). A ref without the department is 404 `element_not_found`.
- **The screens.** The import dialog unchanged in its parts: for a KeyUser "Aus Tabelle
  übernehmen" opens "Lokale Werkzeuge aus Tabelle übernehmen" in every mode that shows edit
  entries, with a select "Abteilung" when the KeyUser has several departments, the content
  Systeme or Schnittstellen for a CSV file, one line naming the columns read instead of the
  catalog's template links, and only "Als Vorschlag speichern" (as the primary button).
- Why: a department's shadow IT is the one part of the model a KeyUser knows best and the catalog
  import cannot take from them; the path limit, the review and "only adds" keep it a department
  channel like the forms and the upload.
- Alternatives: KeyUsers on the catalog routes (they would write `catalog/`); a template of local
  tools (the catalog template is IT's catalog; the KeyUser's own list is the input, and the
  columns line names what is read); changing existing local tools by import (needs a vocabulary
  of local field operations, a decision of its own); a commit route for Experts (an Expert's
  department change goes through the editor or the catalog import).

## Update 2026-11-14 (the Stammdaten list form)

Update 2026-11-14 (detected from the
headers, with the same operations as the matrix). The import read the Stammdaten sheet as the matrix only;
it now also reads the list many companies keep instead. Every other rule stays.

- **Two more Stammdaten columns**, matched like every other header (the de and en labels of
  `import.column.masterData` in `packages/i18n` and the field name, case- and space-insensitive):
  **"Führendes System"** / "Leading system" (`leading`) and **"Konsumenten"** / "Consumers"
  (`consumers`). Both are list cells of references (`,`, `;` or a line break; by ID path or
  normalized name, among the kinds a system column names). No new content kind: the sheet is a
  Stammdaten sheet by its required "Stammdaten" column, as before.
- **The same operations as the matrix.** Each item of "Führendes System" counts as an L, each of
  "Konsumenten" as a C, in the system's column; the row then follows every matrix rule unchanged:
  exactly one L per group row (`leading_count`), an existing group's leader is never replaced
  (`leading_changed`), Cs add by union, a transaction data row's L is its origin and a C there is
  `invalid_value`. Issues name the list's column and the item as typed. The shapes may be mixed
  in one sheet; an item a matrix column of the row already marks the same way counts once. A
  system cannot be both the leading system and a consumer of a row (one matrix cell holds either
  L or C): the later mark, in the order matrix, "Führendes System", "Konsumenten", is
  `invalid_value` and the row is skipped, as for a matrix cell that is neither.
- **The template keeps writing the matrix** (it still re-imports with zero operations); its guide
  sheet names the list form in one row. A system whose ID or name reads as one of the new headers
  gets the other one as its matrix header, as for the other field columns.
- Why: a list imports to the same operations as the equivalent
  matrix, so the list is read into the matrix's markers rather than given its own semantics; the
  header aliases already decide every other column.
- Alternatives: a fourth content kind (a second set of rules for the same facts, and a sheet with
  both shapes could not be read); a list only for one system per cell (a "Konsumenten" cell names
  several systems in practice); the template in list form (it would no longer show the matrix the
  Datenhoheitsmatrix mirrors).

## Update 2026-11-14 (`.xls` and `.ods`)

Update 2026-11-14 (following §The own reader and §Limits above). The import refused both formats ("save them as `.xlsx`");
an Expert now imports an old Excel `.xls` or a LibreOffice `.ods` as it is. Every other rule
stays.

- **Read like an `.xlsx`.** Both are workbooks: the visible sheets in tab order, hidden ones
  listed as ignored, the sheet's kind from its header row, cell texts as an `.xlsx` gives them
  (strings, numbers in their shortest form, `TRUE`/`FALSE`, errors as shown, a formula's cached
  value, never evaluated; formats not read). The same file saved as `.xlsx`, `.xls` and `.ods`
  reads into the same sheets and cell texts (`packages/import/test/read.test.ts` on the fixtures Excel and
  LibreOffice saved), except date and time cells and error cells: an `.ods` stores a date or time
  as its ISO value (`2026-11-12`, `PT08H30M00S`), which it gives, where `.xlsx` and `.xls` give
  the serial number, and an error as the text LibreOffice shows (`#WERT!`). `ImportPreview.format` names the format: `xlsx`, `xls`, `ods` or `csv`.
- **By content, as before:** a zip whose `mimetype` entry is
  `application/vnd.oasis.opendocument.spreadsheet` is an `.ods` (any other zip an `.xlsx`); an OLE2
  compound file with an `EncryptedPackage` stream is an encrypted `.xlsx`, one with a
  `Workbook` stream an `.xls`.
- **Own readers, no new dependency** (§The own reader): the `.ods` reader is the `.xlsx` one's
  zip package and `saxen` parsing, on `content.xml` only (ODF 1.2/1.3: repeated rows and cells
  counted, an empty repeat only skipped, annotations and drawings not read; a hidden sheet is a
  table style with `table:display="false"`; LibreOffice stores a boolean formula as a number shown
  as `TRUE`/`WAHR`, which reads as `TRUE`). The `.xls` reader reads the compound file's
  `Workbook` stream (regular sectors or the mini stream) and its BIFF8 records: BoundSheet8,
  the SST with its Continue records, and the cell records LabelSst, Label, RString, Number, RK,
  MulRk, BoolErr, Formula with its String. The server only, as before.
- **The same limits** (§Limits): the file within `C4V_UPLOAD_MAX_MB`; an `.ods` inflates only
  `mimetype`, the manifest and `content.xml`, by their declared sizes first (zip bombs, as an
  `.xlsx`); an `.xls` stream is read along its sector chains, each sector once, so it is never
  larger than the file. At most 1000 data rows per content sheet (`too_many_rows`); Excel's sheet
  bounds (rows 1–1048576, columns A–XFD; for an `.xls` BIFF8's columns A–IV) hold, a cell beyond
  them is `unsupported_format`, as is an `.ods` cell longer than Excel's 32,767 characters (its
  `text:s` spaces otherwise build texts far larger than the file).
- **Refused:** a password-protected `.ods` (the manifest lists `content.xml` with encryption data)
  and `.xls` (a FilePass record) are `encrypted`; Excel 5.0/95 and older workbooks (BIFF5, the
  stream `Book`), another OpenDocument file (a text document) and damaged files are
  `unsupported_format`.
- Why: the import's goal is a first model from the files companies have, and old inventories are
  often `.xls`, public-sector and LibreOffice users keep `.ods`. Reading the parts we need is small
  code on what the server already ships, as for the `.xlsx`.
- Alternatives: SheetJS or `exceljs` (rejected above: advisories, CDN-only builds, a dual
  licence); another npm reader for each format (a new runtime dependency for a few hundred lines,
  each needing a licence and advisory check); converting with LibreOffice on the server (a large
  binary in the image, a process per import); keeping the refusal (the Expert converts by hand,
  which is the friction the import removes).

## Update 2026-11-14 (`c4visual import` on a local folder)

Update 2026-11-14 (following the architecture map's rule that an app never depends on another app and the
"own reader" section above, whose point is that no isomorphic package and no browser carries the
reader). An Expert also applies a spreadsheet to a local checkout from the command line or CI;
every rule of the server's import stays.

- **The reader moves into `packages/import`** (`@c4visual/import`): the reader, the rows
  (`importRows`), the template and the one planning loop (`planImport`: a refused row becomes
  `planner_failed` and the rest are planned again), shared by `apps/server` and `apps/cli`. It is
  not isomorphic and not one of the isomorphic packages (it uses `fflate` and `saxen`, and Node
  types); the web app never imports it. It refuses a file with an `ImportError` of the API's
  code and details (`invalid_import`, `payload_too_large`), which the server answers as the
  `ApiProblem` of the same code, so the API is unchanged.
- **`c4visual import <file> [folder]`** reads the file with the server's default limits
  (`C4V_UPLOAD_MAX_MB` 20), compiles the folder, plans the rows with the engine's
  `applyOperations` in process and applies the submit's checks in the server's order: more than
  500 operations refused, nothing to change, the "no new errors" gate (ADR-0021). It prints each
  row's action, changes, issues and notes, the planned files and the new findings; `--apply`
  writes the files (with the line endings and byte order mark each had on disk). `--content`
  chooses a CSV file's content kind as the dialog's select does. The CLI has no row exclusion:
  the Expert edits the file instead.
- **No role check and no origin trailer on the command line.** The CLI writes a folder as the
  local user, like `c4visual init` (ADR-0008: roles are the server's); nothing is committed. The
  change reaches the server by `git push` through the pre-receive validation (ADR-0024), or as an
  upload, under that channel's rules; the server's origin `import` stays the import routes'.
- Alternatives: the CLI calling the server's REST import (needs a server and a token, and a
  local checkout would not see the result); a copy of the reader in the CLI (two readers that
  drift apart); the reader in an isomorphic package (ADR-0032's reason against stays).

## Update 2026-11-14 (attribute lists of Stammdaten groups)

Update 2026-11-14 (following "list cells only add" above and the `consumers` precedent, ADR-0022's additive
vocabulary rule). The import left a group's informal attribute list (`attributes`,
spec §8) out of the Stammdaten sheet; a catalog prepared in Excel now brings it along. Every
other rule stays.

- **One more Stammdaten column, "Attribute" / "Attributes"** (field `attributes`, also the DSL
  keyword), matched like every other header. It is a list cell of free texts (`,`, `;` or a line
  break, one line and `EDIT_LIMITS.text` each), not references.
- **A new group** (`addMasterDataGroup`, which already takes `attributes`) gets the cell's list.
- **An existing group gains the attributes it lacks:** the import plans `setElementField`
  `attributes` with the union (the existing attributes in their order, then the new ones), a field
  appended to the closed Stammdaten lists of `ELEMENT_FIELDS` (objects and groups) as `consumers`
  was; the planner replaces the group's first `attributes` statement and merges repeated ones
  into it, as for `tags`. An empty cell or a missing column removes no attribute; an attribute
  the group has plans nothing (case-sensitive, as the DSL compares strings). Like the other list
  fields, `attributes: []` removes every `attributes` statement (ADR-0022 update 2026-11-14), and
  the import never plans it (`clearsCatalogValue`).
- **The object row after named groups** (spec §8) may hold the object's own list next to its
  consumers; in an object without groups the row's list is the implicit group's (the object-level
  statement either way). As for consumers, an attributes cell is group content: a groupless row of
  a new object with only attributes still needs its one L (`leading_count`). A transaction data row
  with an attributes cell is `invalid_value`, as for the other Stammdaten fields.
- **The template** writes the column after "Art" ("Type"): each group's list joined with `, `, and
  the object row after the groups also when the object has its own attributes, so the unchanged
  template still re-imports with zero operations. An attribute that itself holds `,` or `;` cannot
  round-trip, as for a tag (the list cell has no quoting). Closed by the update "quoted list
  items" below.
- Why: a catalog prepared in Excel needs no second pass in the editor;
  for an existing group, "only adds" needs a union like the consumers', and attributes are an
  informal list, so adding one replaces no decision.
- Alternatives: the column for new groups only (option a: a re-import of a filled-in template
  could not add an attribute to an existing group, and the template could not write the column
  without the round trip planning refusals); replacing the list (an import would remove
  attributes, against "never deletes"); one column per attribute (the matrix's columns are
  systems).

## Update 2026-11-14 (quoted list items)

Update 2026-11-14 (following "The template round-trips" of the update 2026-11-13 and the quoting of RFC 4180
that the import's `.csv` reader already follows). A list cell had no quoting, so a tag or an
attribute whose text holds `,` or `;` (`tags "Länge, Breite"`) was written as one cell and read
back as two items: the unchanged template planned a `setElementField` with the parts. Every other
rule stays.

- **An item in double quotes is one item, as written.** In a list cell (`tags`, `sites`,
  `carries`, "Pflege", `attributes`, the list form's "Führendes System" and "Konsumenten"), an
  item that starts with `"` and ends with `"` before the next separator or the cell's end is taken
  as it stands between the quotes: it may hold `,`, `;` and outer spaces, and `""` inside is one
  quote. `"Länge, Breite", Gewicht` is two items. The limits and the control character check
  apply to the item as read, so a line break inside quotes is still `invalid_value`.
- **Every other quote is plain text,** as before: a quote inside an item (`19" Rack`), an opening
  quote that is never closed, or a closing quote with text after it. Such an item ends at the next
  separator. Only an item that is fully enclosed in quotes reads differently than before
  (`"A", "B"` is now A and B, not the two texts with their quotes).
- **The template writes what the reader reads** (`listCell`, the inverse of `listItems`): an item
  that holds `,`, `;` or a line break, starts with `"` or has outer spaces goes in double quotes
  with its quotes doubled; every other item is written as it is, so the cells of a catalog without
  such items are the same as before. The unchanged template re-imports with zero operations for
  an item that holds `,` or `;`, starts with `"` or has outer spaces, and an Expert types a new
  one the same way. An item with a line break (DSL `\n`) is quoted so that it is not split into
  two wrong items, but its row is still `invalid_value` (the control character check above): the
  row shows as skipped, and emptying the list cell imports its other cells.
- The "Anleitung" sheet's list rule and the import guide name the quotes.
- Why: the round trip is the template's contract, and tags and attributes are free text.
  Quoting is the convention spreadsheet users know from CSV, it is additive (an unquoted cell
  reads as before) and it also lets a new item hold a separator.
- Alternatives: the reader treating a cell equal to the joined existing list as unchanged (the
  other fix the issue names: the round trip would hold only until an Expert adds an item to that
  cell, which then splits the old ones again); a backslash escape (unknown to spreadsheet users,
  and a backslash is common in paths); another separator for the template (it would still collide
  with free text).

## Update 2026-11-14 (an inventory from zero: organization, used by, capabilities, an empty main)

Update 2026-11-14 (the release review, following this ADR's additive semantics and ADR-0022's additive
vocabulary). An empty install had no way to start in the app: "Aus Tabelle übernehmen" was
offered and dead-ended (`ref_not_found`, the template links 404). A normal application inventory
(owner, site, "used by") skipped every row whose department or site did not exist yet, and the
capability map could only be written in the DSL. Every other rule stays.

- **The systems sheet creates the departments and sites it names.** A department that
  "Verantwortlich" or "Genutzt von" names and a site that "Werke" names, which neither the model
  nor an earlier planned row has, are created by the row: `ensureDepartment` (the file
  `departments/<id>/<id>.c4v`) and the new `addSite` (into the workspace's one `company` block),
  planned before the system that references them, the id suggested from the name. The catalog
  import therefore also writes under `departments/<id>/`; it stays an Expert's or admin's import,
  and planned-path authorization decides as before.
- **Only a display name creates; an ID only references.** A text in ID form (spec §2: ASCII
  `lower_snake_case`, such as `versand`) or a dotted ID path is a reference by ID and stays
  `unknown_reference` when it resolves to nothing. So a mistyped ID never becomes a second
  department ("ambiguity is shown, not guessed"), and each creation is a note on its row
  (`new_department`, `new_site`), which the Expert reads in the preview and may untick. An
  `unknown_reference` of a department or site column carries `kind` (`department`, `site`, or
  `noCompany` for a site in a workspace without exactly one company), and its text says how the
  element comes to be. The other sheets only reference: they create nothing.
- **"Genutzt von" / "Used by"** on the systems sheet: a list of departments (ID or name) or
  roles (`<department>.<role>`, or a role's name). Each one that does not use the system yet
  gets `addUsage` (a department counts as using it when one of its roles does). It only adds;
  the template writes the departments and roles whose `uses` name the system, so the round trip
  stays at zero operations. A department's import of local tools notes the column as
  `catalog_column` and does not read it: the local tool is used by the department itself.
- **A capabilities sheet** ("Fähigkeiten"): columns ID, "Fähigkeit", "Übergeordnet" (the parent:
  a capability of the model or of a row further up), "Unterstützt durch" (systems or modules),
  "Beschreibung" and properties. A new row is the new `addCapability`, nested in its parent, with
  one new `supportCapability` per supporter (the `supports` of the system or module, spec §7);
  an existing capability gains the supporters it lacks, its description (`setDescription`) and
  its properties. The import never moves a capability (issue `parent_changed`). A row with an
  existing capability's ID and another name renames it, as the systems sheet renames a system
  (`setElementField` addresses `capability:<id>` with `name` only, an
  additive field per ADR-0022; until then the note `name_kept` left the name to the editor, and
  the note is gone). A name-matched row keeps the name, as on the other sheets. The
  sheet is the fourth content kind, applied last; a department's import of local tools ignores
  it (`catalog_only`). The template writes the map with its supporters and round-trips.
- **A starter capability map** as a second template download (`importTemplate` with
  `starter=capabilities`): one sheet "Fähigkeiten" with the example's five areas and fifteen
  capabilities, names from `packages/i18n` and ids suggested from them, no supporting systems, so
  every tile starts as a gap (C4V-CAP-001) to fill. The same file for every ref.
- **An empty `main`:** `importTemplate` answers the template of an empty catalog (headers and
  the guide) for a `main` without a commit, and `previewImport` and `commitImport` plan the file
  as the first commit. The rows are planned on a starter workspace (`starterWorkspace` of
  `packages/engine`: `c4visual.json` with the language of the file's headers as `defaultLocale`,
  and the one `company`, named `C4V_BRAND_NAME`, else "Unser Unternehmen" / "Our company"), which
  the commit writes with them (`expectedParent: null`); the findings and the gate compare with
  the empty tree. The preview's `baseCommit` is `null` and its first note is `new_workspace`.
  Its `planHash` covers the complete change set, including both starter files, so the row edits
  cannot confirm a different company or workspace language (following "commit what you
  previewed" above).
  There is nothing to propose onto (`proposeImport` stays `ref_not_found`), a scenario or a
  department's import still needs a commit, and a commit that lands first wins: the re-plan
  answers `ref_changed` with the new preview.
- **The vocabulary** gains `addSite`, `addCapability` and `supportCapability` (ADR-0022: additive
  variants, each with its planner, schema tests, `edit.summary.<op>` in de and en and round-trip
  tests); they are catalog operations, so the interview never offers them.
- Why: Excel is the fastest road from zero to a first picture, and every inventory names owner,
  site and "used by". The first import should not fail on rows for a reason only DSL files fix,
  and the capability map (the Management view) should not start empty and read like a clean bill
  of health.
- Alternatives: an "Organisation" sheet for departments (one more sheet to fill before the first
  system imports, and sites would still need the DSL); creating from any unknown text (a mistyped
  ID `vertreib` would silently become a department); a "Start your own workspace" dialog (a new
  look that needs the maintainer's approval; the import covers the case with approved parts); offering no
  import on an empty `main` (removes the dead end, not the gap).

## Update 2026-11-14 (well-known property columns)

Update 2026-11-14 ([ADR-0009 update](0009-first-class-domain-concepts.md#update-2026-11-14-well-known-property-keys)).

The systems sheet has one column per well-known property of systems (spec §5), after the field
columns and before the free `Eigenschaft: <key>` columns:

- **Headers.** A column is named by the property's de or en label (`enums:wellKnownProperty`:
  „Lebenszyklus“, "Contract end") or by its key; `Eigenschaft: lifecycle` still names the same
  property. The other sheets have no such columns.
- **Cells.** A value key takes a built-in value or alias as written, or the value's de or en word
  (case and spaces do not count) as that value: „Aktiv“ and "Active" are `active`. A date takes
  `YYYY-MM-DD`, `DD.MM.YYYY`, or a workbook's date cell, which arrives as its serial number
  (the readers ignore styles; five to seven digits, 1900 date system, or 1904 when the workbook
  declares it in `workbookPr` (`.xlsx`) or the Date1904 record (`.xls`). A whole number takes a
  spreadsheet's `12.0` as `12`, a number takes a decimal comma. No thousands separators: a
  text of one to three digits and then groups of three digits after points (`184.000`,
  `1.250.000`) in a whole-number or number column fits neither, because a German reader means
  thousands where the DSL reads decimals. A workbook's number cell is not
  ambiguous: the readers name a row's number cells beside its texts (`ImportRow.numeric`), and
  such a cell is read as its value, so `0.125` fits. A cell that does not fit is
  `invalid_value` and skips its row, as for the field columns. When the catalog declares its own
  `propertyScale` of a key, that column's cells are written as they are.
- **Additive, as before.** A filled cell sets the property (`setProperty`), an empty one leaves
  it. A cell that means what the element already says (`high` for `hoch`) plans nothing, and a
  text the element already holds is never `invalid_value`: the template writes it as it is.
- **Template.** It always writes the columns, a value key's cell as the value's word in the
  template's language, and the "Anleitung" sheet lists each column's values. Importing it again
  still plans zero operations.

Following "a date cell stays a number" above: reading the serial number for
the well-known date columns only, where no other number can be meant, removes the case this ADR
had to warn about ("enter dates as text") for exactly the columns a date belongs in.

## Update 2026-11-28 (the Kennzahlenhandbuch and the fields sheet)

Update 2026-11-28 ("Kennzahlenhandbuch", "Import" and "No business data", KPIs only in
department folders); the details
below follow this ADR and [ADR-0040](0040-business-data-model.md): the
`measures` sheet and the `fields` sheet. Every other rule of this ADR stays.

- **Two new sheet kinds,** appended to `IMPORT_SHEET_KINDS` (`packages/api-contract`) in that
  order and applied after the existing ones, rows in file order (invariant 2):
  - **`measures`, the Kennzahlenhandbuch:** one row per KPI. Each row goes into the department
    its "Abteilung" column names, matched by ID, then by normalized display name, against the
    model's departments; an unknown department is `unknown_reference` with `kind: department`,
    and the sheet never creates one (a KPI's owner is a decision, not a side effect of a row). Its
    operations are the department operations (`addMeasure`, `setMeasureField`,
    [ADR-0022](0022-semantic-edit-operations.md)) in that department's files.
  - **`fields`:** one row per field of a Stammdaten group or of transaction data (the object,
    the group where the object has groups, the field). Its operations are the catalog
    operations (`addField`, `setElementField` kind `field`). A field's object may be a row of the
    same file's Stammdaten sheet, which is applied earlier.
- **Matching.** A KPI row matches by ID among all measures (their keys are global,
  `measure:<id>`), then by normalized name among the measures of the row's department only: a
  KPI of the same name in another department is the C4V-KPI-008 case, not a match. A field row
  matches by its object and field ID (fields are keyed per object, ADR-0040), then by normalized
  name among that object's fields.
- **Additive, as every sheet.** Never deletes; an empty cell leaves the value; a filled list cell
  only adds (aliases, example questions, a field's code list: missing codes are added, none is
  removed). The import never moves what IT or the owner decided, the precedent of
  `leading_changed`, `origin_changed` and `endpoint_changed`: a KPI row whose ID names a KPI of
  another department is the new issue `department_changed`, and a field row that differs from an
  existing field's group, `type`, `key` or `references` is the new issue `field_changed`
  (appended to `IMPORT_ISSUE_CODES`).
- **At most 500 operations per import,** counted over all sheets of the file, as before.
- **Who imports stays as this ADR has it:** Experts and admins, as one commit or one proposal,
  over `rest`, with the origin `import`. `authorizeChange` runs on the planned paths, now also
  department files; the "no new errors" gate is unchanged. A KeyUser's department import
  (`previewLocalImport`, `proposeLocalImport`) keeps its two sheets (`LOCAL_IMPORT_SHEET_KINDS`):
  a KeyUser who filled the Kennzahlenhandbuch hands it to an Expert, or proposes KPIs with the
  forms, and the ADR-0041 field exception is no import route.
- **The template, one writer, not two.** The Kennzahlenhandbuch is the template's `measures`
  sheet, filled from the open ref like every sheet, and served by the existing read-scoped
  template route (`importTemplate`, `GET /api/v1/refs/:ref/import/template`, every reading role,
  token scope `read`): the KPI catalogue's „Kennzahlenhandbuch herunterladen (.xlsx)“
  is that route. No second writer of the handbook exists; the KPI catalogue's table
  export stays a table, not an importable handbook. The template's `fields` sheet is
  written the same way.
- **Column ids in `packages/api-contract`,** beside the existing ones, with de and en headers from
  `packages/i18n` (invariant 9); the "Anleitung" sheet lists each column and its values.
- **Which columns round-trip.**
  - `measures`: the **business columns** round-trip: ID, name, department, definition
    (`description`), unit, direction (`up`, `down`, or the value's de or en word, as the
    well-known property columns read values), target, aliases, caveat and example questions
    (`question`). The **data-link columns** (`from`, `aggregation`, `time`, `overTime`, `by`,
    `where`, `formula`) and the reports that show the KPI are **display-only**: the template
    writes them from the model so the handbook reads completely, and the import reads no cell of
    them, whatever it holds (never an operation, never an issue). Data links stay with the editor
    and the forms.
  - `fields`: every column round-trips (the object, the group, ID, name, `type`, `key`,
    `references`, `unit`, code list, meaning, aliases, caveat); the sheet has no data-link column.
  - Importing the unchanged template plans zero operations (the update of 2026-11-13); an edited
    display-only cell plans nothing either.
- **No business data** (ADR-0040 §9): a sheet carries names, meanings, code lists and free-text
  targets, never records, samples or counts; a code list's values are codes as declared.

- **Details of the `measures` sheet:**
  - The department a row names may also be one an earlier systems row of the same file creates
    (the systems sheet is applied first), as every other sheet references the organization
    (update 2026-11-14); the `measures` sheet itself still creates none, and an unknown
    department is `unknown_reference` with `kind: department`.
  - A row with an existing KPI's ID and another name keeps the name: the vocabulary has no
    operation that renames a KPI (`MEASURE_FIELDS`), so the new note `name_kept` (`current`: the
    name) says so and the row's other cells are planned, the precedent of the capability sheet.
   The editor renames it.
  - "Listed as display-only": each data-link column a sheet with data rows has is noted once
    (the new note `display_only_column`); no cell of it is read, also an empty one.
  - A department's import of local tools ignores a handbook with the new ignored-sheet reason
    `experts_only`, its own text (not `catalog_only`'s).
  - The KPI sheet has no property columns: `Eigenschaft: <key>` is an unknown column there (no
    `setProperty` addresses a measure).
  - The column ids are `MEASURE_BUSINESS_COLUMNS` and `MEASURE_DISPLAY_ONLY_COLUMNS` of
    `packages/api-contract`; the data link "fact" is the column `from`, "breakdowns" `by`,
    "filter" `where`, the data status `data`, as the language and the KPI catalogue name them.

Following this ADR's additive semantics and its "never moves" issues for the
two new issue codes; following ADR-0040 (a KPI's owner is its department) for never creating a
department from a `measures` row; following the rule "Kennzahlenhandbuch"
(one writer, the read-scoped template route) for the handbook download.

- **Details of the `fields` sheet:**
  - The column ids are `FIELD_SHEET_COLUMNS` of `packages/api-contract` (`object`, `group`,
    `id`, `name`, `type`, `key`, `references`, `unit`, `values`, `description`, `aliases`,
    `caveats`); required are the data object and the field's name ("Datenobjekt" and "Feld"),
    and the bare "Name" does not make a sheet the fields sheet (as for the handbook). The sheet
    has no property columns. The template writes it after the Kennzahlenhandbuch and the import
    applies it last (both lists append only); the web dialog's content choice and `c4visual
    import --content fields` take it for a CSV file.
  - "Additive" for a field's structure: a group, type, key flag or reference cell **fills** what
    an existing field does not say yet and is `field_changed` (`element`, `current`, `value`;
    `current` `—` for a field outside any group, `key` for a key field) when it contradicts
    what it says, so the import never takes a field out of the key or moves it to another group.
    The name (an ID-matched row with another name renames, the capability sheet's precedent,
    since `ELEMENT_FIELDS.field` has `name`), the meaning and the unit are set where they
    differ, as the systems sheet's scalars.
  - A code list cell holds one `<code> = <label>` (split at the first `=`) or `<code>` per list
    item (quoted as above); the union is by code, so a code already declared keeps its label, and
    an item without a code or a code twice in a cell is `invalid_value`. A code that itself holds
    `=` cannot be written in the sheet.
  - A unit cell that is the ID of a field of the record or of its `partOf` headers (innermost
    first, as `unit <field>` resolves; in the catalog or an earlier row) is that field
    (`unitField`); any other text is a literal unit, and a text in straight double quotes is
    always a literal, which is how the template writes a literal unit that would otherwise read
    as a field's ID.
  - A new field of a master-data object with named groups needs its group (`missing_required`):
    an object-level field beside groups is C4V-MD-006. The group cell names one of the object's
    groups by ID or name (also one an earlier Stammdaten row creates); the sheet creates no
    object and no group (`unknown_reference`). A department's import of local tools ignores the
    sheet (`catalog_only`).

Following this ADR's additive semantics ("an empty cell leaves", "a list only
adds") and its "never moves" issues for `field_changed`, ADR-0040 for matching fields per object,
and ADR-0022's `addField` and `setElementField` kind `field` for the operations.

## Update 2026-11-29 (the `tables` sheet)

Update 2026-11-29 ("The schema import", "IT only" and "No target DWH, import size"); the
details below
follow this ADR and [ADR-0042](0042-physical-sources-and-dwh.md): the
sheet and the dialog's system choice. Every other rule of this ADR stays.

- **A new sheet kind `tables`,** appended to `IMPORT_SHEET_KINDS` (`packages/api-contract`) and
  applied after the existing ones, rows in file order (invariant 2). It turns a **filtered schema
  list** into schemas, tables and columns: one row per column, the columns ID · System ·
  Datenbank · Schema · Tabelle · Tabellen-ID · Spalte · Spalten-ID · Datentyp · Schlüssel ·
  Bildet ab · Beschreibung (de and en headers from `packages/i18n`, column ids in
  `packages/api-contract`, the "Anleitung" sheet lists them). Its operations are the schema catalog
  operations (`addSchema`, `addTable` carrying its columns, `addColumn`, `setColumnField`,
  [ADR-0022, Update 2026-11-29](0022-semantic-edit-operations.md#update-2026-11-29-schema-operations)).
- **`INFORMATION_SCHEMA` aliases:** the headers of a database's `INFORMATION_SCHEMA.COLUMNS`
  export are aliases of the sheet's columns (`TABLE_CATALOG` → Datenbank, `TABLE_SCHEMA` →
  Schema, `TABLE_NAME` → Tabelle, `COLUMN_NAME` → Spalte, `DATA_TYPE` → Datentyp; `INFORMATION_SCHEMA_ALIASES` lists
  the full set), so a raw export reads without renaming a column. The import guide ships one
  filter query per database (SQL Server, PostgreSQL, Oracle, SAP HANA) that joins the key usage
  (→ Schlüssel) and composes the datatype with its length and precision.
- **The request's system parameter:** the import request can name the system (an api-contract
  parameter of the import routes, the server's import route, the import dialog), so a raw export
  needs no System column; the parameter fills an empty System cell. It is a parameter of the
  `tables` sheet only and changes no other sheet.
- **A curated list, not a scan:** a row without "Bildet ab" (no field it maps) and without
  "Schlüssel" (no key column) is **skipped and counted**, never planned and never an issue; the
  preview shows the count. So the 1,000 rows of this ADR's limits stay enough: the import takes
  the filtered list of what KPIs, reports, interfaces and the DWH need, not a whole database.
- **Ids and matching:** a new schema, table or column gets its id from `suggestId`, with a taken
  set per schema and per table and the rows sorted by physical name (ADR-0042 §1), so the same
  list gives the same ids whatever its row order. A row's System, Datenbank and Schema name its
  schema block (ADR-0042 §1: one block per system, database and schema); a missing block is
  created by `addSchema` in `catalog/schemas/<system>.c4v`. Re-imports match by ID, then by
  the system and the physical names, compared in the schema's dialect (ADR-0042 §1's folding).
- **Additive, as every sheet:** never deletes and never renames an id; an empty cell leaves the
  value; one `addTable` carries the new table's columns. What a filled cell does to an existing
  column (fills what it does not say yet, or is a row issue where it contradicts it, the
  precedent of the `fields` sheet's `field_changed`), written down below.
- **Limits unchanged:** at most 1,000 data rows per sheet (`too_many_rows`) and **500
  operations** per import, counted over all sheets; a skipped row counts towards the 1,000,
  never towards the 500.
- **Who imports stays as this ADR has it:** Experts and admins, as one commit or one proposal,
  over `rest`, with the origin `import`. The sheet is **not in `LOCAL_IMPORT_SHEET_KINDS`**: a
  KeyUser's department import (`previewLocalImport`, `proposeLocalImport`) never reads it (an
  `.xlsx` sheet is ignored with `catalog_only`, a `.csv` file with the content `tables` is
  refused), since schemas are catalog only (ADR-0042 §1, ADR-0003's amendment of 2026-11-29).
- **The template, one writer:** the template's `tables` sheet is filled from the open ref like
  every sheet and served by the existing read-scoped template route (`importTemplate`, every
  reading role, token scope `read`); importing it unchanged plans zero operations (the update of
  2026-11-13). The Datenquellen tab offers it as the BI partner's handover.
- **No business data** (ADR-0040 §9): the sheet carries physical names, datatypes, keys and
  mappings, never data values, samples, row counts or profiling.

Following "The schema import" (the columns, the aliases, the
system parameter, the skipped rows, the limits), the rule "IT only" (not in
`LOCAL_IMPORT_SHEET_KINDS`), ADR-0042 §1 (ids by `suggestId`, the default file, one block per
schema, the dialect's name comparison) and this ADR's additive semantics.

What the sheet does, following this update and the precedent of the
`fields` sheet:

- **The aliases:** `TABLE_CATALOG` → Datenbank; `TABLE_SCHEMA`, `SCHEMA_NAME` (SAP HANA) and
  `OWNER` (Oracle) → Schema; `TABLE_NAME` → Tabelle; `COLUMN_NAME` → Spalte; `DATA_TYPE` and
  `DATA_TYPE_NAME` (SAP HANA) → Datentyp; `IS_KEY` (the guide's queries) → Schlüssel; `COMMENTS`
  (Oracle, SAP HANA) and `COLUMN_COMMENT` (MySQL) → Beschreibung. The column ID is the schema's
  ID; the request's `system` is an `element:` key.
- **An existing column:** a filled Datentyp or Beschreibung that differs is set (the database's
  fact, as a system's vendor); a key flag and a mapping the column does not have yet are filled;
  „nein“ for a key column and a mapping of another identity (`canonicalMapping`) are the new
  issue `column_changed`. A System or Datenbank cell that contradicts the schema is the new issue
  `schema_changed`; a database the schema does not name yet is filled. A row with an ID and
  another physical name keeps the name (the new note `physical_name_kept`): no operation renames a
  physical name.
- **Datatypes compare as the database does:** letter case and spacing are ignored (`nvarchar(10)` is
  `NVARCHAR(10)`), so a re-import of SQL Server's lower-case type names plans 0 operations; following ADR-0042 §1.
- **The skipped rows** are not listed among the preview's rows; the sheet's note `unmapped_rows`
  counts them.
- **No `holds`:** the sheet does not say what a table stores; a new table holds nothing until an
  Expert says so (C4V-SRC-002, a warning). The import derives no `holds`: ambiguity is shown, not
  guessed.

## Update 2026-12-08 (the formula guard inside a cell)

Update 2026-12-08 (following "CSV formula guard" of the update 2026-11-13). The guard looked only
at the start of a field, and a field was quoted only for `;`, a quote or a line break. The files
use `;` and carry no `sep=` line; an Excel whose list separator is `,` (an English Windows)
splits a double-clicked `.csv` at commas instead, and it takes a double quote in the middle of
such a piece as plain text. A name such as `x,=cmd|'/c calc'!A1,y` then put a formula at the
start of a cell although the field started harmlessly. Every other rule stays.

- **A cell can start inside a field.** The guard's place is the start of the field and the place
  after every `,`, tab, CR and LF inside it; from there past whitespace and double quotes, then
  any apostrophes, then `=`, `+`, `-` or `@`. The `.csv` puts one apostrophe at every such place
  (`a, -b` → `a, '-b`, ` =x` → ` '=x`, `a,'=b` → `a,''=b`): one rule for the start and for the
  inside. `;` is no such place: it is the file's own delimiter, and a field that holds one is
  quoted in a file every reader splits at `;`.
- **The import drops one apostrophe at every such place again,** for every format (`cellValue`,
  on the trimmed cell and before a list cell is split), so the template still plans zero
  operations; the `.xlsx` adds an apostrophe only where one already stands before the formula
  character, as before. The drop is the exact inverse of the guard: the tests enumerate every
  text of up to four characters over the separators, quotes, apostrophes, formula characters and
  whitespace. A cell somebody typed as `a, '-b` is therefore read as `a, -b`, as a cell typed as
  `'-b` has been read as `-b` since 2026-11-13.
- **A field that holds `,` or a tab is quoted** (RFC 4180), beside `;`, a quote and a line break.
  A reader that splits at `;` reads the same cells; one that honours quotes after splitting at
  commas or tabs keeps the field whole.
- **Both writers.** The table downloads (`tableCsv` of `packages/views`) and the template
  (`writeCsv` of `packages/import`) repeat the rule, since neither package may depend on the
  other; a test in `apps/cli`, which depends on both, holds them to the same output.
- Consequences: a downloaded CSV shows the apostrophe inside a cell in every locale (a tag list
  `kern, -kritisch` reads `kern, '-kritisch`, a text ` =x` reads ` '=x`); cells that hold a
  comma are now quoted, which a reader that splits at `;` does not show. Excel's splitting was
  reasoned from its documented behaviour, not run against Excel.
- Alternatives: quoting alone (Excel in a comma locale ignores a quote in the middle of a
  `;`-delimited line, so the cell after the comma still starts with the formula character); a
  `sep=;` first line (an Excel convention only: every other reader, the import's own included,
  sees it as a row, and the guard would then rest on one program's handling of that line);
  writing `,` as the delimiter (German Excel then opens the file as one column); guarding only
  where no whitespace or quote stands in between (it depends on how a spreadsheet trims a cell,
  which was not tested).

## Update 2026-12-24 (damaged files and a declared encoding)

"Damaged files are `unsupported_format`" (update 2026-11-14) held for a file the reader stumbles
over, not for one whose damage reads as a shorter or a changed sheet. The import only adds, so rows
that are missing without a word leave a catalog that looks complete.

- **`.xls`:** a stream shorter than its directory entry says, and workbook globals or a worksheet
  that end without their EOF record, are `unsupported_format`.
- **`.xlsx`, `.ods` and zip uploads:** every entry that is read is compared with the CRC-32 of the
  central directory; another checksum is `unsupported_format` (an upload's archive is refused as an
  unreadable one).
- **CSV:** a file that starts with the UTF-8 byte-order mark has declared its encoding. When its
  bytes are not valid UTF-8, it is `unsupported_format`, as a UTF-16 file already was;
  Windows-1252 is the guess for a file without a mark only.
- **A cell with half of a surrogate pair** (an `.xlsx` can write one as `_xD800_`) is the row's
  `invalid_value`, beside control characters; the forms' texts follow the same rule. Before, the
  preview offered the row and the submit refused the whole change.
- **The server reads a file in a worker thread of its own**, one file at a time, with a time and a
  memory limit that grow with `C4V_UPLOAD_MAX_MB` (30 seconds and 512 MB at the default); past
  either the file is `unsupported_format`. A large file takes a while to read, and other requests
  go on meanwhile. Not the compile pool: its queue serves saves and views.
  `c4visual import` reads in its own process as before.
- Alternatives: a note in the preview for a CSV without a mark whose text looks decoded twice (the
  preview already names the encoding); reading what is left of a damaged workbook with a warning (a
  partial inventory is easily taken for the whole).

## Update 2026-12-28 (the data dictionary is no import)

[ADR-0053](0053-knowledge-base-about-the-systems.md) §9, #657; #664 builds it. IT will upload a broad list of a system's tables and columns, so that any of these fields can be looked up. It is the same file as for the `tables` sheet, without its narrow filter, so this update says where the two part.

- **What they share:** the readers of `packages/import`, the columns of the `tables` sheet and the
  `INFORMATION_SCHEMA` aliases.
- **What the dictionary does otherwise:** it writes no edit operation, commit or proposal. It stores rows as app data,
  replaces the last list as a whole instead of only adding, and keeps a row without a key or a mapping, which the import
  skips and counts. It has limits of its own; the 1,000 rows and 500 operations stay the import's.
- **Where it is read:** in the optional knowledge container, not in the server's worker. The import into the model stays in
  the server and needs no container.
- **Nothing changes for the import.** A curated list goes into the model, a broad one into the dictionary; neither turns
  into the other by itself.
