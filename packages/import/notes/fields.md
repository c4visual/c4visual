# The fields sheet (`fields`)

The template's sheet „Felder“ („Fields“) and its import (ADR-0032 update 2026-11-28): IT
or the BI partner describes the fields of the Stammdaten groups and of the transaction data in
Excel, an Expert imports them. The catalog's field operations (`addField`, `setElementField` kind
`field`) do the writing.

## Columns (`columns.ts`)

- The column ids come from `packages/api-contract`: `FIELD_SHEET_COLUMNS` (`object`, `group`,
  `id`, `name`, `type`, `key`, `references`, `unit`, `values`, `description`, `aliases`,
  `caveats`); every one round-trips, none is display-only.
- Headers: `import.column.fields.*` in de and en, the column id, and the DSL keywords `field`,
  `value`, `caveat` and the operation field `keyField`. Required: `object` and `name`; the bare
  „Name“ does not count for detection (`NAMED_BY_LABEL`, as for the handbook), so a sheet needs
  „Feld“ or „Field“. No property columns (`WITH_PROPERTIES`).

## Rows (`plan-rows.ts`, `FieldsReader`)

- Applied last (`IMPORT_SHEET_KINDS`, `KIND_ORDER`). The `Registry` holds the catalog's fields
  with their object and group (`Entry.parent`, `Entry.group`, `fieldsOf`); a planned row adds its
  field there.
- Object: `resolve("record", …)`, a master-data object or transaction data by ID or name, also
  one an earlier Stammdaten row of the file declares; never created here.
- Group: by ID, then by normalized name among the object's groups (`groupsOf`); required for a
  new field of an object with named groups (C4V-MD-006 otherwise); never created here.
- Matching: by object and ID (`field:<object>.<id>`), else by normalized name among the object's
  fields; none is new with `suggestId(name, …, "field")` over the object's field ids.
- New: one `addField` into the group (else the object) with the filled cells; `keyField` only
  when true, empty lists left out.
- Existing: `setElementField` per differing `name` (only with an ID cell: the rename),
  `description` and unit; `type`, `keyField` (true only) and `references` only where the field
  has none; the union of `values` (by code), `aliases` and `caveats`. A contradicting group, type,
  key „no“ or reference is the issue `field_changed` (`#structure`).
- Values (`values.ts`): `fieldTypeValue` reads a type id or its de/en word (`enums:fieldType`);
  `fieldValueItem` one code list item `<code> = <label>` or `<code>`; `fieldValueText` writes it.
- Unit: an ID-form cell naming a field of the record or its `partOf` headers (innermost first) is
  `unitField`; else, or in straight double quotes, a literal `unit`.
- A department's import of local tools ignores the sheet (`NOT_LOCAL`, reason `catalog_only`).

## Template (`template.ts`, `fieldRows`)

- Every field of every catalog object in source order: the object's ID, the group's ID within
  it, the type's word in the locale (`fieldTypeTemplateCell`), the locale's „yes“ for a key
  field, the referenced object's ID, the unit (a unit field's ID; a literal in double quotes when
  it would read as a field's ID or is itself quoted), the code list as `listCell` of
  `fieldValueText`, the meaning, aliases and caveats as list cells.
- The guide lists each column (`import.template.guide.fields.*`, `{{types}}`, `{{yes}}`) and no
  property row (`WITHOUT_PROPERTIES`).

## Tests

`test/fields.test.ts` (columns, cells, rows, the round trip on a small workspace, the local
import); `apps/server/test/import-template.test.ts` (the golden example's fields re-import with
zero operations), `import-routes.test.ts` (commit and proposal over REST, an empty cell leaves),
`import-guide.test.ts` (the guide's table `columns fields` in `docs/model/import.md`);
`apps/cli/test/import.test.ts` (`c4visual import --content fields`).
