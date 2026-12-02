# The tables sheet (`tables`)

The template's sheet „Tabellen“ („Tables“) and its import (ADR-0032 update 2026-11-29):
IT or the BI partner imports a **filtered schema list** (the template, or a database's
`INFORMATION_SCHEMA` columns through one of the filter queries of `docs/model/import.md`) as
physical schemas, tables and columns. The schema operations (`addSchema`, `addTable` carrying
its columns, `addColumn`, `setSchemaField`, `setColumnField`) and `setDescription` do the
writing.

## Columns (`columns.ts`)

- The column ids come from `packages/api-contract`: `TABLE_SHEET_COLUMNS` (`id`: the schema's
  ID, `system`, `database`, `schema`, `table`, `tableId`, `column`, `columnId`, `datatype`,
  `key`, `maps`, `description`); every one round-trips.
- Headers: `import.column.tables.*` in de and en, the column id, `schemaId` / `Schema-ID`,
  `dataType`, and `INFORMATION_SCHEMA_ALIASES`: `TABLE_CATALOG`, `TABLE_SCHEMA`, `SCHEMA_NAME`
  (SAP HANA), `OWNER` (Oracle), `TABLE_NAME`, `COLUMN_NAME`, `DATA_TYPE`, `DATA_TYPE_NAME`,
  `IS_KEY` (the guide's queries), `COMMENTS`, `COLUMN_COMMENT`. Required: `table` and `column`
  (they also tell the sheet from every other). No property columns.

## Rows (`plan-rows.ts`, `TablesReader`)

- Applied last (`IMPORT_SHEET_KINDS`, `KIND_ORDER`), so „Bildet ab“ may name a field an earlier
  fields row adds. Not in `LOCAL_IMPORT_SHEET_KINDS`: a department's import ignores the sheet
  (`NOT_LOCAL`, `catalog_only`), a CSV of it is `no_known_headers`.
- **Unmapped rows** (`omitted`): a row without „Bildet ab“ whose key cell is empty or a „no“ word
  is neither read nor listed among the rows; the sheet's note `unmapped_rows` (`count`) counts
  them. They count towards the 1,000 rows, never towards the 500 operations.
- **The system:** the System cell (a system or container by ID or name, position
  `schemaSystem`), else `ImportRowsInput.system` (the request's `system`, an `element:` key; an
  unknown one is `unknown_reference`, another kind `wrong_kind`, on the System column).
- **Matching** (`#assign`, before any row is read, over every row that is not omitted): the
  schema by the ID cell, else by system, schema name and database (an empty database cell matches
  any; several matches are `ambiguous_name`), the catalog's first, then a new one of an ID cell;
  the table by „Tabellen-ID“, else by physical name in the schema; the column likewise in the
  table. Physical names compare in the schema's dialect (`schemaDialect`, `foldIdentifier`: case
  only counts on PostgreSQL). A row without a database joins the one new schema of its system and
  name that has one.
- **Ids:** a new schema's is `suggestId("<system's top-level id> <name>")` (prefix `schema`, as
  `addSchema` suggests it), a new table's and column's `suggestId(name)` (prefixes `table`,
  `column`) among the parent's; an ID cell's id is taken first, then the groups in the order of
  their folded physical names (`compareStrings`), so the same list gives the same ids in any row
  order. A group's name is the first of its spellings by `compareStrings`.
- **New elements:** `addSchema` (name, system, id, database) on the first planned row of a new
  schema (`#added`, set by the row's commit); `addColumn` per new column; `finish` merges the
  `addColumn`s of each new table (`#newTables`) into **one `addTable`** on the row and in the
  place of its first planned column (up to `EDIT_LIMITS.list` columns; more stay `addColumn`s);
  `importRows` then recounts each row's operations, so the other rows of the table plan 0.
- **Catalog elements:** a column gets `setColumnField` for a datatype that differs (compared with case and spacing ignored, as the database does: following ADR-0042 §1), `key: true`
  and a `maps` it does not have yet, and `setDescription` for another description; „no“ for a key
  column and a mapping of another identity (`canonicalMapping`) are `column_changed`. A schema
  without a database gets `setSchemaField` (`#databases`); a System or Datenbank cell that
  contradicts the schema is `schema_changed`. A row with an ID and another physical name of the
  schema, table or column keeps the name (`physical_name_kept`). Never deletes, never renames.
- **Maps** (`#path`): `<object>.<field>` (a field of the registry: the model's or an earlier
  row's), then `-> <field>` per hop through the previous field's `references` (a field of the
  referenced object or its `partOf` headers); `<line>.<header> -> <field>` starts at the header
  (the header hop is not part of a `DataPath`). Else `unknown_reference` on „Bildet ab“. The path
  is written as parsed (C4V-SRC-015 offers the canonical form).
- **Refusals:** a planner that refuses an `addSchema` or `addTable` fails the row it sits on
  (`planImport`); every other row of that schema or table is `planner_failed` with the same
  failure in the next pass (`#refused`), so one pass drops the whole table.
- The issue column of a row is „Spalten-ID“, else „Spalte“ (`RowReader.identity`); the preview's
  name is `<table>.<column>` (`RowReader.name`); an operation field's column for the safety net is
  `TABLE_FIELD_COLUMNS`.
- The sheet has no `holds`: a new table holds nothing until an Expert says so (C4V-SRC-002 is a
  warning, so the gate lets it through). No data values (ADR-0040 §9).

## Template (`template.ts`, `tableRows`)

- Every column of every catalog table in source order: the schema's ID, its system's ID path,
  database and physical name, the table's physical name and ID, the column's physical name and
  ID, the datatype, the locale's „yes“ for a key column, the mapping as `fieldPathText`, the
  description. A column with neither key nor mapping is written (the BI partner's handover) and
  counted on re-import; a table without columns has no row.
- The guide lists each column (`import.template.guide.tables.*`) and no property row.

## Tests

`test/tables.test.ts` (columns and aliases, the template's round trip in both locales, a filled
sheet planned and applied with the engine, ids in any row order and the dialect's names, a raw
export with the request's system, the issues, a 1,000-row list within 500 operations, a refused
`addTable`, the local import); `apps/server/test/import-template.test.ts` (the golden example's
physical columns re-import with zero operations), `import-routes.test.ts` (a raw export with the
request's system as a commit and a proposal), `import-local-routes.test.ts` (a KeyUser's request
with `content: "tables"` or a system is 400, a CSV of the sheet 422), `import-guide.test.ts`
(the guide's tables `columns tables` and `aliases tables`, the four filter queries);
`apps/cli/test/args.test.ts` (`--content tables`).
