# Edit API

`src/edit/`, exported from the main entry. Isomorphic and pure: no IO, no services; it works on
the linked ASTs of `linkWorkspace` or a workspace session. **Never formats** (ADR-0007, root
invariant 4): every edit replaces as little text as it can, and text outside the edit ranges stays
byte-identical.

## Shapes and applying edits

- **Shapes** (`text-edit.ts`): `TextEdit { range, newText }` is LSP-shaped (zero-based lines,
  UTF-16 characters, end exclusive). `FileEdits { file, edits }`, `FileCreate { file, text }` and
  `WorkspaceEdit { files, creates, deletes, renamedKeys }` (ADR-0022) are what a planner returns.
  `createWorkspaceEdit(parts)` normalizes (joins a file's edits, drops empty ones, sorts by path
  and `renamedKeys` by old key, throws on a path named twice).
- **`applyTextEdits(text, edits)`** sorts the edits (stable: inserts at one position keep their
  order and come before a replacement that starts there), throws an `Error` on overlapping edits
  and a `RangeError` on a position outside the text or a reversed range (no clamping: a planner
  bug must not land silently). Line breaks count as in LSP (`\r\n`, `\n`, `\r`).
  `applyWorkspaceEdit(files, edit)` applies a whole plan to path → text pairs, sorted by path.

## Declarations and source text

- **Finding** (`declarations.ts`): `findDeclarations(linked, key)` returns every declaration with
  an element key by path, then position (all blocks of a department; every copy of a duplicate,
  the first is the one the merge keeps); `findDeclaration` the first. `statementsOf(node, guard)`
  are the statements of one kind in source order (repeats included), `childrenOf(node)` the
  direct children (statements, nested declarations, locals, steps, a lane's performer).
  The lookups that read every file (`findDeclarations`, `referenceText`'s index,
  `takenTopLevelIds`, `takenIds` of `ops/kpi.ts`: the global measure, report and process ids)
  are cached per syntax tree: a linked tree never changes (a session replaces
  a changed file's tree), so a batch of operations reads each file once per version (the
  import's 500 operations).
- **`SourceText`** (`sourceTextOf(node)`, cached per tree): line offsets, the file's line break
  (the first one written, else `\n`), its indentation unit (a tab if most indented lines start
  with one, else the most frequent indentation step, ties the smaller, else two spaces) and its
  comments (hidden CST leaves); `offsetAt(position)` inverts `positionAt`. `spanOf(node)` is the
  node's offsets; a `local` declaration's span starts at the `local` keyword (as its provenance
  range).

## Snippets and primitives

- **Snippets** (`snippet.ts`): inserted text is a `Snippet`, a one-line string or lines
  `{ depth, text }` relative to the place they go to. Primitives render them with the place's
  indentation plus `depth` units and the file's line break; empty lines stay empty. Helpers:
  `prefixed("description ", literal)`, `blockSnippet(open, body, close)`.
- **Primitives** (`primitives.ts`), each returning `TextEdit[]`:
  - `insertStatement(block, snippet, anchor?, options?)`. **Anchoring rule** (`statementAnchor(block,
    sameKind?)`, the default): after the last statement of the same kind, else after the last
    statement, else as the first child, so statements come before nested declarations. Explicit
    anchors: `{ after }`, `{ before }` (a child of the block; `before` goes above the child's
    own-line comments), `"start"`, `"end"`. After a child, the new line goes below the child's
    line, so a trailing comment stays where it is. **Indentation:** the anchor's (or another
    child's) when it starts its line, else the block's line plus the file's unit. **One-line
    blocks:** a one-line snippet stays on the line (`{ owner it tags "x" }`, `{}` → `{ x }`);
    a multi-line snippet breaks the block before the inserted text and puts `}` on its own line.
    A brace-less declaration is expanded. `addRole`, `addLocalSystem` and `addLocalInterface`
    opt into `multilineBlock`: a one-line department opens with its children and closing brace
    on separate lines. Only the gaps between existing child spans change (comment text stays),
    with the file's indentation/line break and unchanged anchors. Existing multi-line blocks and
    ordinary statement insertion keep their layout; insertion ordering stays separate.
    `separator` (default one space) is the text between a one-line snippet and its neighbour on
    a shared line: a one-line column's two spaces (`setColumnField`).
    For `addLocalSystem.usedBy`, opening a compact block without department statements combines
    a new department usage with the local declaration insertion. New usage lines in a bare role
    move one indentation unit with that role; existing child text remains untouched.
  - `appendDeclaration(node, snippet)`: a top-level declaration at the end of `node`'s file, one
    blank line before it, no indentation, the file's line break; an empty file gets it at the
    start; a file without a final line break keeps none (`ensureDepartment`; the catalog
    planners for a file without a declaration of the keyword).
  - `insertDeclaration(anchor, snippet)`: a top-level declaration `{ after }` or
    `{ before }` another one of the file, rendered as `appendDeclaration` renders it, as one
    insertion: after the anchor's last line (below its trailing comment), or above the anchor
    and the own-line comments directly above it. One blank line to each side: an existing blank
    line stays the separator, a missing one is written with the declaration. After the file's
    last line the file keeps whether it ends with a line break; a neighbour on the anchor's own
    line gets a line of its own.
  - `expandDeclaration(declaration, snippet)`: ` {` after a brace-less declaration, the snippet
    one unit deeper than its line, `}` at its indentation; a trailing comment ends up after `}`.
    Throws if it has a block.
  - `replaceValue(node, property, snippet, index?)`: the CST node of a property (`value`,
    `target`, `displayName`, a list item by index); further lines of a multi-line snippet are
    indented from the value's line. No edit for the same text; throws if the property is not in
    the text (then insert a statement).
  - `removeNode(node, { leadingComments? })`: whole lines when the node has them to itself, with
    a trailing comment on its last line; own-line comments above stay unless `leadingComments`
    (contiguous comment lines directly above, no blank line between). Inside a shared line only
    the node and its separating spaces go. At the end of a file without a final line break, the
    line break before the node goes instead. Blank lines around are left alone, unless
    `blankLines: "collapse"` (removeDeclaration, mapLocal, promoteLocal): then one adjacent
    blank line goes too, so no two blank lines stay in a row and none is left right after a `{`
    line or before a `}` line. The blank line above goes if the line below is blank, a `}` line
    or the end; else the blank line below goes if the line above is a `{` line or the start. Not
    in the no-final-line-break case.
  - `removeNodes(nodes, options?)`: `removeNode` for several nodes of one file, and the one way
    to remove more than one node: the removed ranges are merged before they become edits,
    so the edits never overlap. Nodes separated only by spaces and tabs go as one run (`manual
    reads a` on one line), so a line they fill goes whole; runs whose removed text overlaps or
    touches (neighbouring lines, a blank line two `collapse` removals both take, the line break
    before the last line of a file without one) go as one run from the first to the last, with
    the rules of `removeNode` applied to the whole run. Planners that remove more than one node
    (repeated `description`s and `count`s, `linkStep`'s cleared statements, every step or lane
    with an id, every copy of a duplicated declaration in `removeDeclaration`) use it; never
    `flatMap` `removeNode` over several nodes. `oneLineBlock: "compact"` (a one-line column's
    statements): the separators between the children that stay stay as written (a removed child
    takes the spaces after it, a run up to `}` the spaces before it), and a block left without
    children loses its braces with the spaces before `{` (`column a "A" { key }` → `column a
    "A"`), unless a comment stays in it.
  - `replaceNodes(nodes, lines, at?)`: several statements of one block become new lines, in
    place of `at` (default the first): in a one-line block several lines open it
    (`openOneLineBlock`), else `at` and the nodes only spaces separate from it are replaced as
    `replaceNode` replaces a node (on its line with its indentation, a trailing comment and the
    rest of the line stay) and the others go as `removeNodes` removes them, so no insertion lands
    inside a removal. `attributesToFields`, `lineEdits` (`by`, `where`, `holds`), `linkStep`
    (no statement stays) and the hand-offs (`{ triggers q }`) use it. `openOneLineBlock(block, replacements)` rewrites a one-line
    block as a multi-line one in one edit (every child on its own line, replaced children by
    their lines); the block comments between its braces stay, one before the first child in
    front of the first line, any other at the end of the line before it.
  - `addListItem(statement, property, itemText)`: after the last item, with the author's
    separator between the last two items (a comma with spaces on one line), else `, `; a
    `uses` purpose stays after the list. `removeListItems(statement, property, indices)`: the
    items with their separators, one edit per run of neighbouring items (after a staying item: from its
    end; at the start: up to the next staying item); every item removes the statement. Comments
    in the removed text stay: `uses a, // note` then `b` loses `b` as `uses a // note`;
    a run between staying items whose text from the item before holds a comment takes the
    commas behind its items instead (`a, // note` keeps its place); code after a kept line
    comment moves to the next line with the comment's indentation.
  - `replaceListItems(statement, property, items)`: the list becomes `items` (texts); only the
    part between the unchanged leading and trailing items is edited (a pure append inserts, a
    pure removal is `removeListItems`), new items get the author's separator; no edit for the
    same texts; throws for an empty `items` (remove the statement). Where comments lie in the
    differing part, items are replaced one by one (separators and comments stay), surplus old
    ones go as `removeListItems` removes them, surplus new ones follow the last replaced one.
  - `insertAfterValue(node, property, text)`: ` text` right after a property's value, after the
    last item of a list (a display name after a step or department id, a `uses` purpose after its
    targets); the caller checks that the optional value is missing. `removeValue(node, property)`: an optional value with the spaces in
    front of it. `valueTexts(node, property)`: the values as written (list items in order).

## Literals, ids and reference text

- **Literals** (`literals.ts`): `stringLiteral(value)` inverts `convertString` (it doubles a
  backslash only where it would start an escape or break the literal, so `C:\temp` stays;
  `\r\n` and `\r` become `\n`). `textLiteral(value)` writes a `"""` text block for a value
  with line breaks, its lines and closing delimiter one level deeper than the statement (as in
  the example), and falls back to a string where a text block cannot hold the value exactly (it
  contains `"""`, or a line ends with whitespace).
- **`suggestId(name, taken?, prefix = "id")`** (`suggest-id.ts`, ADR-0022; it lives in
  `@c4visual/model`, compiler-free, and is re-exported here): the id of a new
  declaration that came without one. Transliterates umlauts and `ß` (`Einkäufer/in` →
  `einkaeufer_in`) and a few letters Unicode does not decompose, drops other accents, turns every
  run of other characters into one `_`, lowercases; camel case is not split (`SharePoint` →
  `sharepoint`: display names are words). A leading digit gets `prefix` in front (`3D-Druck` →
  `role_3d_druck`), a name without letters or digits is `prefix`; at most 64 characters, cut at a
  `_` in the second half. Taken ids (`TakenIds`: a set or a test) and the 57 reserved words get
  `_2`, `_3`, … Planners pass the ids of the namespace and scope the new id lands in.
  `suggestionCandidates(name, taken, prefix)` is the sequence it tries without the reserved
  words (`Key` with `key_2` taken: `key_2`, `key_3`): an idempotent planner (`addField`,
  `addMeasure`, `addReport`) looks for its earlier result among them.
- **Reference text** (`reference-text.ts`): `referenceText(linked, site, key)` is what a planner
  writes for a reference to `key` at `site` (`ReferenceSite { node, type?, accepts? }`: the statement, or
  the block a new statement goes into, the grammar's cross-reference type, by default the one
  of the key's namespace, `Performer` for a role, and the kinds the position accepts, by default
  those of `node`'s reference position, which pick the namespace when a level has the text in
  several, `preferredDeclaration`; `checkedReference` passes its position's): the shortest dot-path suffix of the key's path
  that resolves to the key there (`pps` inside `erp`, `einkaeufer` inside einkauf, else
  `einkauf.einkaeufer`). Each candidate is checked with `resolveReferenceText(linked, site,
  text)`: the scope provider's lookup (spec §4: system parts, the department's scoped elements,
  the full path; first by file, then position), with the levels and rules of `scope-levels.ts`,
  computed synchronously from the linked trees. A field path: at its start a field is
  written `<object>.<field>`, a hop (site a `PathHop`, type `DataField`) by the field's id among
  the fields of the object the segment before references (the `path` level). The `header`
  level's `<line>.<header>` form resolves to the header in `resolveReferenceText` (the linker
  links the line's `partOf` statement; `namedDeclaration` and `referenceKey` name the header),
  but `referenceText` never writes it: `<header>.<field>` is the same path.
  `test/reference-text.test.ts` proves it equals the linker on every reference of the example
  and relinks written texts. Failures: `not_found`, `wrong_kind` (another type, or a process),
  `shadowed_reference` (a department-local id hides the key: a local `dms` inside einkauf hides
  the catalog's). Planners never write a reference text by hand. `ResolveOptions { without }`
  (both functions): declarations the plan deletes resolve no text, as if they were gone (the
  `mapLocal` of that local `dms` writes `dms`). `ResolveOptions { promoted }` (`Promotion {
  declaration, id, place? }`): resolution as after `promoteLocal` moved that local to the catalog
  as `id`: it and its parts are no longer department-scoped, they resolve under their new full
  paths at their `place` in the global level's order (`PromotionPlace { file, offset }`: the
  catalog file and the offset `catalogDeclarationEdits` inserts at, so a namesake of another
  namespace in a later file or further down resolves after them, as in the linker; without
  a place after every other declaration), a site inside them is in no department (a promoted
  system's parts stay its parts), and `referenceText` accepts their new keys and refuses the old
  ones (`not_found`). `promotedKeys(promotion)`: each of them with its new key.
  `namedDeclaration(linked, reference, container)` is the declaration a reference names: its
  target, or, when it does not resolve at its position, the declaration its text names in any
  namespace (`resolveReferenceText` with type `undefined`: the C4V-REF-002 lookup and that
  finding's hint param `named`), or nothing. `namingReferenceText(linked, site, key, options)`
  is the text that names `key` at a site of any type: `referenceText` when the site's
  type takes the key's namespace, else the shortest suffix that resolves to nothing with the
  site's type and to the key in any namespace, so the reference stays the C4V-REF-002 it was
  (`uses liste`, a masterData); `shadowed_reference` when no suffix does (a declaration the
  position accepts has that path, or the text names another declaration).

## Planning an operation

- **`planOperation(linked, operation, hints?)`** (`plan-operation.ts`, ADR-0022) → `PlanResult` =
  `WorkspaceEdit | EditFailure` (`isEditFailure`, `editFailure(reason, params)`). Pure and
  synchronous. It dispatches through `PLANNERS` in `src/edit/ops/index.ts` (one module per
  variant, `OperationPlanner<K>`); a variant without a planner is `unsupported_operation`
  (`{ op }`), and a plan that would edit or delete a file with a syntax error (`isSyntaxError`:
  C4V-SYN-001, -003, -004, -005, -006 or -007) is `file_has_errors` (`{ file }`), checked once in
  the dispatcher for every planner. A planner that throws while a file has a syntax error (it met a
  statement the parser recovered without its value, a lone `unit`, which `replaceValue` refuses) is
  `file_has_errors` too, naming the first such file in path order; without one the error is a
  planner bug and propagates. `PlanHints` carries what `dsl` cannot read itself (`stepOrder`: BPMN
  flow-node ids per process, passed by `engine`). A planner reads the hints only during its call;
  `engine` computes `stepOrder` on first read and a later read may throw. Failure params
  are keys, paths and plain values (`element`, `op`, `file`).

## Existing department and process fields

- **Existing-field metadata** (`ops/metadata.ts`): `setDepartmentPartOf` and
  `setDepartmentSites` edit the department declaration in its own folder, never contributions.
  `setProcessCategory` and `setProcessCapabilities` edit an existing process in its declaring
  department folder without changing ownership. Null removes every scalar statement; an empty
  list removes every matching list statement. Lists replace in input order, preserve surviving
  spellings/comments and collapse repeats into the first statement. Parent/site references use
  the existing accepted-kind table; capabilities must already exist in catalog files. Missing
  refs are `not_found`, bad kinds/closed categories `wrong_kind`; broken syntax refuses before
  CST edits. Cycles remain the existing domain gate's responsibility (C4V-ORG-001).
  Process descriptions continue to use `setDescription`; no grammar or trigger concept changes.
  `renameProcess` (the interview's `rename_process`) replaces only the process's
  display name in its declaring department file; the key stays, so steps, lanes and links follow,
  and the same name is no edit.

## KPIs and reports

- **KPI and report operations** (ADR-0022 update 2026-11-28, "Only in department
  folders"): `addMeasure` and `addReport` (`ops/add-measure.ts`) declare `measure`/`report <id>
  "<name>"` in the department (`departmentBlocks`: never a catalog file, `not_department_owned`
  for a department block outside its folder), brace-less without statements, else in the
  example's order (measure: `description`, `aliases`, `unit`, `direction`, `target`, one `caveat`
  and one `question` per item; report: `description`, `aliases`, `system`, `measures`,
  `recipients`, `trigger schedule "…"`). The file and place follow `declaration-place.ts`
  (`separatedDeclarationPlace`, the blank lines of `addProcess`): beside the id neighbour among
  the department's measures (reports) in its declaration block (never a contribution, as the
  issue's scope says), else after the nearest earlier kind in that block. Ids are
  global per namespace (`suggestId(name, taken, "measure"|"report")`). Idempotent unlike
  `addProcess`: a measure (report) of the department with the given id, or one of the suggestions
  up to the first free one, with the same display name that already holds every given field is
  no edit; otherwise a given taken id is `id_taken`. Report references go through
  `checkedReference` from the block (`REPORT_SYSTEM`: a system only, a `local` one of the
  department too; `measures` measures; `recipients` departments, roles, actors).
  `setMeasureField` and `setReportField` (`ops/set-measure-field.ts`) take exactly one field of
  `MEASURE_FIELDS` / `REPORT_FIELDS` (else `wrong_kind` `{ element, fields }`) on a measure
  (report) in its department's folder (`ops/kpi.ts` `departmentDeclaration`: `not_found`,
  `not_department_owned`); scalars replace the first statement or insert one after the last
  statement of an earlier rank (`MEASURE_ORDER`, `REPORT_ORDER`), `aliases` and the reference
  lists replace the list in the first statement (kept items keep their spelling), `caveats` and
  `questions` map onto one statement per item in order; `null` and the empty list remove every
  statement of the field; `schedule` rewrites the first `trigger` (`triggerEdits`), `null` removes
  every `trigger`. Tests: `test/edit-add-measure.test.ts`, `edit-add-report.test.ts`,
  `edit-set-measure-field.test.ts`, `edit-set-report-field.test.ts` (shared
  `test/kpi-edit-helpers.ts`, the example linked once per file).
- **A measure's data links** (ADR-0040 §4–5): `MEASURE_FIELDS` appends `from`,
  `aggregation`, `time`, `overTime`, `by`, `where`, `formula` (`MEASURE_DATA_LINK_FIELDS`), ranked
  after `question` in `MEASURE_ORDER` as the example writes them. `from` goes through
  `checkedReference` (`FromStatement`: a field, a masterData or a transactionData);
  `aggregation` and `overTime` are bare values of their closed sets (else `wrong_kind`
  `{ aggregation }` / `{ overTime }`). A path (`time`, `by`, `where`) is written by
  `pathReferenceText` (`ops/field-path.ts`): the start field with `referenceText` (type
  `PathStartTarget`, so `rechnung.datum`, never the `<line>.<header>` form, which is the same
  path), each hop by its field id, checked with `scope-levels.ts`' own `referencedObject` and
  `recordFields` (the linker's hop level): an undeclared segment is `not_found`, one that is no
  field or no field of the object the field before references `wrong_kind`, a hop whose id
  resolves to another field there (a line's own field hiding its header's) `shadowed_reference`.
  A `formula` is checked with `isMeasureFormula` (`wrong_kind` `{ element, fields: ["formula"] }`),
  each operand written with `checkedReference` (`FormulaOperand`) and the text with `formulaText`
  and those operand texts. The same keys, however written (`writtenPath` reads a statement's
  keys, `formulaOf` of the model builder its formula), are no edit. `by` and `where` are one line
  per item (`lineEdits`): lines whose path (operator and values) the list holds stay as written,
  the others go, missing ones follow the last kept line, else the field's rank; where that place
  is a line that goes (nothing kept, or the line after the last kept one), the new lines take
  its place (`replaceNodes`: `{ by a }` → `{ by b }`, never an insertion inside a removal). A formula beside
  `from` is C4V-KPI-014: the server's gate refuses it, the planner does not.

## Fields and record structure

- **Field and record structure operations** (ADR-0022 update 2026-11-28, ADR-0040):
  `addField` and `attributesToFields` (`ops/field.ts`) write a record's fields in its holder
  (`fieldHolder`: an attribute group, a master-data object without groups, transaction data; in
  the catalog or a department's `local` data; an object with groups is `wrong_kind` `{ element,
  groups: "named" }`, as an object-level field beside groups is C4V-MD-006). A new field goes
  after the holder's last field, else after the holder's statements (`holderOrder`:
  `GROUP_ORDER`, `IMPLICIT_GROUP_ORDER`, `TRANSACTION_ORDER`; `anchorUpTo` takes the last child
  of the same or an earlier rank); brace-less without statements, one single-line statement on
  the field's line (`{ key }`, as the example writes it), more in a block in `FIELD_ORDER`
  (`key`, `type`, `unit`, `references`, `value` lines, `description`, `aliases`, `caveat`). Ids
  are unique per object across its groups (`ownFields`, `suggestId(name, taken, "field")`), the
  key `field:<object path>.<id>`; idempotent like `addMeasure` (the same field in the same holder
  with every given attribute is no edit). `references` goes through `checkedReference` and, in
  the catalog, refuses a department-scoped target (`recordReference`: `depends_on_local`);
  `unitField` is written as the field's id when `recordFields` of the record (its own fields,
  then its `partOf` headers') resolves that id to it (`unitFieldText`: `wrong_kind` outside the
  record and its headers, `shadowed_reference` for a header's field the record hides).
  `attributesToFields` writes `field <id> "<entry>"` per `attributes` entry that names no field
  yet (`normalizeName` of `@c4visual/model`, the comparison of C4V-MD-010), each entry once, in
  place of the first `attributes` statement (the primitive `replaceNode`, which keeps a trailing
  comment on the last line), and removes the others; without `attributes` it is no edit.
  `setGrain`, `setPartOf` and `setSnapshot` (`ops/record-structure.ts`) replace, insert (in
  `TRANSACTION_ORDER`) or remove (`null`) one statement of transaction data (`wrong_kind` for
  another declaration); `partOf` is written with `recordReference` (`HeaderStatement`), the data
  as its own header is `wrong_kind`, a longer cycle C4V-MD-007 is the gate's. `setElementField`
  kind `field` (`ELEMENT_FIELDS.field`) edits a field's own statements in `FIELD_ORDER`: `type`
  (`FIELD_TYPES`), `keyField` (the `key` flag, `false` removes every one), `unit` and
  `unitField` (both the one `unit` statement, whichever form; `null` on either removes it),
  `values` (`valueListEdits`: codes and labels in order, the surplus removed, new ones after the
  last; several new lines open a one-line block), `references`, `aliases` and `caveats`
  (`aliasesEdits`, `repeatedEdits` in `ops/metadata.ts`, shared with the KPI planners), and a
  field's `description` goes after the code list (not first, as `setDescription` writes it).
  Each operation carries the attributes it sets as its present fields, one to one, which is what
  ADR-0041's key-user check reads. Tests: `test/edit-add-field.test.ts`,
  `edit-attributes-to-fields.test.ts`, `edit-record-structure.test.ts`,
  `edit-field-statements.test.ts`, `edit-local-fields.test.ts` (shared
  `test/field-edit-helpers.ts`, each fixture linked once per file).

## Schemas, tables and columns

- **Schema operations** (ADR-0022 update 2026-11-29, ADR-0042; `ops/schema.ts`):
  physical schemas, tables and columns, catalog operations for Experts and admins. Every target
  (a schema, table or column key) must be declared in a `catalog/**/*.c4v` file (else
  `not_found`, ADR-0042 §1), so every plan stays in the catalog. `addSchema` writes `schema <id>
  "<name>" { … }` (`description`, `system`, `database`, `landing`, `dialect`, one `caveat` per
  item) into `file`, else `catalog/schemas/<system>.c4v` (the system's top-level id), in id order
  among the file's schemas (`catalogDeclarationEdits`, `CatalogDeclaration` includes `Schema`),
  or a new file; the id defaults to `suggestId("<system> <name>")` (`erp_dbo`) among the schema
  ids. `addTable` writes the table **with its columns** into the schema beside its id neighbour
  among the tables (the rule), else after the schema's last child (`multilineBlock`):
  brace-less without statements, else `description`, one `holds` per item, `kind`, `loadsFrom`,
  `dbt`, one `caveat` per item, then the columns; table ids are unique per schema, column ids per
  table (`suggestId`, prefixes `table`, `column`). `addColumn` goes after the table's last column.
  A column is one line as the example writes it (`column nummer "RECHNUNG_NR" { key  datatype
  "NVARCHAR(10)"  maps rechnung.nummer }`, two spaces between statements, order `key`,
  `surrogate`, `references`, `datatype`, `maps`, `history`), a block with a `description` or a
  `caveat`. References go through `checkedReference` (`SCHEMA_SYSTEM`, `HoldsStatement`,
  `LoadsFromStatement`, `ColumnReferencesStatement`) from the schema or table; `maps` through
  `pathReferenceText`; a department-scoped target (a `local` system, data or field) is
  `depends_on_local`. Closed values (`dialect`, `kind`, `history`) outside their set are
  `wrong_kind` `{ <field> }`. `setSchemaField`, `setTableField` and `setColumnField` take exactly
  one field of `SCHEMA_FIELDS`, `TABLE_FIELDS`, `COLUMN_FIELDS` (else `wrong_kind` `{ element,
  fields }`) with `setMeasureField`'s rules (`scalar`, `listEdits` for `loadsFrom`,
  `repeatedEdits` for `caveats`, `lineEdits` of `set-measure-field.ts` for `holds`, one line per
  item) in the orders `SCHEMA_ORDER`, `TABLE_ORDER`, `COLUMN_ORDER`, before the nested tables or
  columns; the flags `key` and `surrogate` add their statement or (`false`) remove every one, and
  a `maps` path with the same keys is no edit. In a one-line column a new statement goes in with
  two spaces (`insertStatement`'s `separator`) and removed ones leave neither a double space nor
  an empty `{ }` (`removeNodes`' `oneLineBlock: "compact"`). The adds are not idempotent (a second plan finds
  the id taken, or suggests the next one), the setters are. What a schema's rules check
  (C4V-SRC-002, -008, -013, -014, -017, -019, -020) is the gate's. Tests:
  `test/edit-schema.test.ts` (a small catalog, then each operation on the golden example with no
  new finding).

## Value streams and hand-offs

- **Value streams** (`ops/value-stream.ts`, ADR-0043, ADR-0022 update 2026-12-05):
  `addValueStream` writes `valueStream <id> "<name>" { description … stage … }` (`{}` when empty)
  through `catalogPlace(…, "valueStream")` (the catalog file with the most value streams, else
  `catalog/value-streams.c4v`) beside its id neighbour; stage ids are unique in the stream
  (`suggestId`, prefix `stage`; `id_taken`, `invalid_id`). `addStage` goes before `before` (a
  stage of that stream, else `not_found`/`wrong_kind`), else after the last stage, else at the
  block's end. The process variants need a department-owned process (`processTarget`):
  `setProcessStage` keeps one `stage` line per stream (matched by resolved key, else by the
  `<stream>.` prefix of an unresolved one), replaced in place, inserted after
  `description`/`category`/`bpmn`/`capabilities`/other `stage` lines, or removed with `null`;
  `addFollowUp` and `declineHandOff` add to the first `triggers`/`notTriggers` (`addListItem`) or
  a new statement after the process's metadata and hand-offs, and take the follow-up out of the
  other list (`removeListItems`; a statement left empty goes, and the new statement is never
  anchored on it: with no statement left to go after it goes first in the block, and when the
  first child there is an emptied statement inside a line, `{ triggers q }`, it takes that
  statement's place with `replaceNodes`, `{ notTriggers q }`); `removeFollowUp` takes it out of every `triggers`. References through
  `checkedReference` (`StageStatement`, `TriggersStatement`, `NotTriggersStatement`). The adds
  are not idempotent, the process variants are. Tests: `test/edit-value-stream.test.ts`.

## The interview's free text

- **Interview fallback** (`ops/write-department-text.ts`): `planOperation` accepts
  `InterviewOperation`; `writeDepartmentText` alone requires trusted `PlanHints.interview`
  (`department`, original `basePaths`, actual earlier `createdPaths`). Missing context, unsafe
  paths and foreign/catalog/non-`.c4v` paths refuse `not_department_owned`. An original-base
  file may only be appended (`file_exists` for create), even if an earlier operation deleted it.
  Create replaces only files actually created by the same replay. Append uses one EOF insertion,
  retaining all previous bytes and adding the source's newline only if needed. Broken input
  syntax is `file_has_errors`; empty/oversized/unparsable text is `invalid_text` (syntax refusals
  include the expected tokens (C4V-SYN-001; `ID` for C4V-SYN-004; `DSL` plus the transliterated
  `suggestion` for C4V-SYN-003) and 1-based line/character). Linking/domain errors remain findings for the existing
  no-new-errors gate. No formatter or grammar change.

## Where a declaration goes

- **Declaration placement** (`ops/declaration-place.ts`): new roles, local systems,
  local interfaces, processes, measures and reports use code-unit ID order (no locale): after the greatest smaller
  same-kind ID, else before the smallest. Existing-kind neighbours may be in contributions;
  ties use file/position order. When the kind is absent, start it in the named declaration:
  nearest preceding kind in roles → department uses → local systems → local interfaces →
  processes → measures → reports, else the first following kind, else after metadata or in the empty block.
  Only direct department children are landmarks; a role's own uses is not one. Existing author
  text/order is never sorted, including unsorted IDs, so this does not promise globally sorted
  old files. Ordinary usage grouping is unchanged. The existing primitives preserve comments,
  newlines and outside bytes; the compact-block/usedBy handling still applies.
  This chooses insertion gaps, not a union merge: adjacent additions, missing kinds sharing a
  gap and independently expanded empty/one-line blocks can still conflict, and stay
  so: moving an insertion inside its gap leaves the side's text byte-identical, and
  the one measured gap change that helps breaks the kind order; Experts resolve visible
  conflicts with the existing refresh workflow.
  `test/edit-declaration-order.test.ts` pins the policy and `apps/server/test/proposal-refresh.test.ts`
  measures actual common-base proposal merges/refreshes in both orders; fixture-specific clean
  outcomes must not be generalized to every file. The placement rules and why they are as they are
  are in [declaration insertion](declaration-insertion.md).

## The planners

- **Planners** (`src/edit/ops/`) build on these primitives only, succeed completely or fail, and
  return a `WorkspaceEdit`. `declarationToEdit` (`ops/target.ts`) picks the declaration a key's
  statements go to: the first one (the one the merge keeps); for a department its declaration
  block, never a contribution (C4V-FILE-004). Each planner gets a `test/edit-<op>.test.ts` through
  the round-trip harness, also on the example, and its variant goes into `PLANNED` in
  `test/plan-operation.test.ts`.
- `setDescription` (`ops/set-description.ts`): replaces the value of the first `description`
  (the one the builder reads; repeats stay; no edit for the same value, however it is written),
  else inserts `description …` as the block's first statement, as the example writes it
  (brace-less declarations are expanded); `null` removes every `description` statement, so no
  repeat takes over. Works on every keyed declaration.

## Mapping and promoting local elements

- `mapLocal` (`ops/map-local.ts`, spec §14 step 7): the local (one of a department's `locals`,
  else `not_department_owned`) maps onto a top-level catalog declaration of the same AST type
  (else `wrong_kind`: an actor, a module, another department's local, masterData for
  transactionData). `rewriteReferences` (`ops/rewrite-references.ts`, for `promoteLocal` too)
  rewrites every reference to a declaration of `targets` (declaration → new key; outside `skip`)
  to `textAt(site, key)`, here `namingReferenceText` of the target with the local and its
  parts in `without`; with `onceInLists` (the map) per list property the target stays once (an
  item that names it already wins, else the first rewritten one; the others go with their
  separators), with the primitives `replaceValue` and `removeListItems`. A field path's start
  in the header form (`zeile.liste -> datum`, the line's `partOf`, which names the header) keeps
  its line and gets the header's new id (`zeile.bestellung`; `shadowed_reference` when the line
  has a field of that id), as the line's `partOf` names the new key afterwards; the same id is
  no edit (`promoteLocal`). One whose line is the rewritten declaration (`zeile.besuch -> datum`
  for a map of `zeile`; its reference resolves to the line's `partOf` and `namedDeclaration`
  names the header, so it matches no target) gets `textAt` of the new key as its line and
  `lineHeaderAt`'s header id (`position.besuch`): the map's `targetHeaderId` asks that the
  target's `partOf` names the same header (else `part_references`, `part` = the header's key)
  and that the target has no field of its id (else `shadowed_reference`, `element` = the
  header's key); without `lineHeaderAt` (`promoteLocal`) the header keeps its written id
  (`vertrieb.zeile.besuch` → `zeile.besuch`). Before, such a start kept the deleted line's text
  and turned into C4V-REF-001, which the gate refused. A reference is one to
  the declaration it names (`namedDeclaration`), so a reference of another namespace than its
  position accepts (C4V-REF-002, `uses liste` or another department's `uses einkauf.liste`, a
  local masterData) is rewritten too and stays C4V-REF-002 (`uses kunde`); it used to
  keep its text and turn into C4V-REF-001, which the gate refused. The local goes with
  `removeNode(…, { leadingComments: true, blankLines: "collapse" })` (one adjacent blank line
  too); `renamedKeys` = `{ local → target }`. Refusals: `not_found` (`element`),
  `duplicate_declaration` (below), `part_references` (`element`, `part`, `file`: a part
  referenced from outside, also by a wrong-kind reference that names it), `shadowed_reference`
  (`element`; also when no text names the target where a wrong-kind reference stands). Kind mismatches at a position (C4V-REF-002) and an
  interface between the target and itself (C4V-IF-003) are the gate's. Not idempotent: once
  mapped, the local is `not_found`. **Fields** (the map's rule for fields that ADR-0022's
  update 2026-11-28 leaves to the planner): a local master-data object's or transaction data's field
  goes to the target's field of the same id; a field the target lacks moves into the target
  (`movedDeclaration`, comments and all) when it has a place there: the target's group of the
  field's group id, else a target without groups (its implicit group, or transaction data),
  after the holder's last field. A field without a place goes with the local like its other
  parts (`part_references` when referenced from outside). A reference to a carried field
  (`carriedFieldText`) keeps the field's id where a field is named within its record (a line's
  `unit einheit`, a `->` hop: site type `DataField`), which reaches the target's field once the
  `partOf` names the target; where a field is written with its object's path (a measure's
  `from`, a path's start, a column's `maps`) it gets the reference text of the target's field
  (`from liste.lieferant` → `from bestellung.lieferant`, never the bare id, which would name a
  namesake object or nothing); a field that only moves into the target is not declared there
  yet, so such a reference to it is `part_references`. An id looked up through a record's
  headers (a hop, a `unit`; `recordFields`) must reach the same field after the map, where the
  target takes the local's place in every header chain with its own headers behind it and gets
  the moving fields (`switchedField`): one that would reach another field (the target's header's
  namesake: an order date turning into the archive date, with no finding) refuses the map with
  `shadowed_reference` (`element` = the field it names now, by its key after the map). Inside a moved field `references` to the
  local becomes the target, other references are written from the target holder, one to
  another department-scoped element is `depends_on_local`. `renamedKeys` holds every carried
  field (`field:<department>.<local>.<id>` → `field:<target>.<id>`). `promoteLocal` moves the
  fields with the object; `promotedKeys` renames their keys like every part's.
- `promoteLocal` (`ops/promote-local.ts`, spec §14 step 6): the local (else
  `not_department_owned`) moves into a catalog file, in id order among the file's declarations
  of its keyword (`catalogDeclarationEdits`, the catalog placement below; or a new file
  in `creates`): `file`, else the catalog file with the most top-level declarations of the kind
  (systems; interfaces; masterData and transactionData; ties by path), else
  `DEFAULT_CATALOG_FILES` (`catalog/systems.c4v`, `interfaces.c4v`, `masterdata.c4v`). The text
  is `movedDeclaration` (`src/edit/move.ts`): the span `removeNode(…, { leadingComments: true })`
  removes (doc comment, trailing comment), after the edits inside it and without `local`; every
  line loses the declaration's indentation, whole units of the department file become units of
  the catalog file (its own if it has indented lines, else the department file's); continuation
  lines of a text block or block comment move with the token's first line when they all start
  with its indentation (a text block keeps its value), else they stay as written. The department
  file loses it with `removeNode(…, { leadingComments: true, blankLines: "collapse" })`. A system,
  interface or masterData without `owner` gets `owner <department>` (`insertStatement` at the
  per-kind `ownerAnchor`, following the example catalog's statement order: after the last
  of a system's `description`, `category`, `vendor`; an interface's `description`, `protocol`,
  `format`, `trigger`, `middleware`, `carries`; a masterData's `description`, `key`; else as the
  first child), so the model's owner stays. `id` (default the local's id) replaces the
  declared id. `rewriteReferences` with every promoted declaration (`promotedKeys`) and
  `namingReferenceText(…, { promoted })` rewrites all references, inside the declaration too
  (those edits go into the moved text): the department's own bare references keep their text,
  `einkauf.tabelle` becomes `tabelle`, list items stay as they are; a wrong-kind reference of
  another namespace that names the local or a part (another department's `uses
  einkauf.liste`, a local masterData) follows too (`uses liste`) and stays
  C4V-REF-002. `renamedKeys` = every key,
  parts included (`element:einkauf.tabelle.blatt` → `element:tabelle.blatt`). Refusals:
  `not_found` (`element`; `file` for no `catalog/**/*.c4v` path), `id_taken` (`id`, `suggestion`,
  `element` = the key that has it: a top-level declaration of the namespace, or for `element`
  and `data` a department, C4V-ID-003), `invalid_id` (`id`, `suggestion`: reserved word or no identifier),
  `depends_on_local` (`element`, `local`: a reference inside it names a role or another local or its part,
  `namedDeclaration`: resolved, or of the wrong kind by its text),
  `shadowed_reference` (`element` = the new key: a department-local id of the same path hides
  it at a reference, or no text names it where a wrong-kind reference stands: a declaration
  the position accepts has the path, or one of a third namespace comes first in file and source
  order; the promotion's `place` is the target file and insertion offset). Not idempotent:
  once promoted, the local is `not_found`.
- `test/edit-local-wrong-kind-references.test.ts` runs both review actions on locals
  that a wrong-kind reference names (the bare id, another department's full path, a part, a
  resolved wrong kind in a relationship, a list) and checks the gate's delta (linking, merge,
  rules) introduces nothing, plus the three refusals above; a third namespace's namesake of the
  new path holds in a later file or after the insertion and refuses before it.
- **A duplicated local** (C4V-ID-001): `mapLocal` and `promoteLocal` refuse a local whose
  key is declared more than once (`duplicateLocal` in `ops/local-declarations.ts`:
  `duplicate_declaration`, `element` and `file` = the second copy's file, checked right after
  `not_department_owned`). They do not delete or move every copy: the copies may differ (name,
  parts, statements), and deleting only the first (the one the merge keeps) would hand its key
  to the next copy, which re-planning then finds. The department removes the other copies first
  (Following the cheap safe default: no silent loss of a differing copy).

## Catalog planners

- **Catalog elements** (`ops/add-catalog.ts`, ADR-0032;
  `test/edit-catalog-elements.test.ts`): the import's systems and interfaces sheets (later
  forms) declare catalog elements. The file is the operation's optional `file` (a
  `catalog/**/*.c4v` path, new or existing, else `not_found` `{ file }`, as for `promoteLocal`),
  else the one `promoteLocal` picks for the kind (`catalogFileFor` in `ops/catalog-file.ts`: the
  catalog file with the most top-level declarations of it, ties by path, else
  `DEFAULT_CATALOG_FILES`; `catalogPlace(linked, kind, file?)`); the declaration is inserted
  in id order (`catalogInsertion` → `catalogDeclarationEdits`, the catalog placement below: one
  insertion; the file's line break, indentation unit and missing final line break stay), or a
  missing file is created with two-space indentation and `\n` line breaks. Ids:
  `operation.id`, else `suggestId(name)` (prefix `system` / `interface`); taken
  (`takenTopLevelIds`, shared with promote) are the namespace's top-level ids and, for
  `element` and `data` (`addMasterData`, `addTransactionData`), department ids (C4V-ID-003); a department's local id is free. A taken id is
  `id_taken` (`{ id, element, suggestion }`), a reserved or malformed one `invalid_id`.
  References are written from the top level (`checkedReference` on a file root: global scope,
  full paths such as `erp.pps`) against the accepted kinds (spec §16). Not idempotent.
  - **Catalog placement** (`catalogDeclarationAnchor` and `catalogDeclarationEdits` in
    `ops/catalog-file.ts`; shared by `addSystem`, `addInterface`, `addMasterData`,
    `addTransactionData` and `promoteLocal`): the department rule at the top level of the
    chosen file. Among the file's top-level declarations of the same keyword (`System`,
    `Interface`, `MasterData`, `TransactionData`, each on its own: the example keeps master
    data above transaction data), the new one goes after the one with the greatest smaller id,
    else before the one with the smallest id (`insertDeclaration`; ids by code units,
    `compareStrings`, ties by source position); a file without one gets it at its end
    (`appendDeclaration`). Only the chosen file is read, no other catalog file. Author order is
    never sorted and not assumed sorted (the example's `systems.c4v` is in the authors' order:
    a new `qms` follows `plm`), and the declaration's text is the same as when it was
    appended. Why: measured with real Git. Appended, two imports that both add a
    kind conflicted on refresh 40 of 40 times; in id order 0 and 3 of 40 with 1 and 3 new
    systems each on a 120-system catalog, and no clean merge broke
    ([declaration insertion](declaration-insertion.md)). Two additions
    that share a gap between two existing declarations still conflict, visibly, as in
    departments. Tests: the "placement in id order" block of
    `test/edit-catalog-elements.test.ts`, and per planner in `test/edit-master-data.test.ts`,
    `test/edit-transaction-data.test.ts` and `test/edit-promote-local.test.ts`.
  - `addSystem`: `system <id> "<name>" { … }` with `description`, `external` (only `true`),
    `category`, `vendor`, `owner` (a department), `level` (0–4, else `wrong_kind` `{ level }`),
    `sites` (sites; each key once), `tags` (each once), `url`, in the example's order; `{}`
    without them.
  - `addInterface`: `interface <id> <source> -> <target> "<name>"` (`<->` when
    `bidirectional`) with `description`, `middleware`, `protocol`, `format`, `trigger`,
    `carries`, `owner`, brace-less without them. An endpoint, `middleware` or `carries` key
    that is department-scoped (a `local` element or its part) is `depends_on_local`
    (`{ element: <new key>, local }`): the catalog must not point at a department, as for
    `promoteLocal`. C4V-IF-003 is the gate's.
  - A `category`, `protocol` or `format` that is no grammar `Value` is `wrong_kind` with the
    field as param, as for the local planners (`valueText`, shared from `ops/add-local.ts`).
- **Stammdaten** (`ops/add-master-data.ts`, ADR-0032;
  `test/edit-master-data.test.ts`): the import's Stammdaten matrix, with the helpers of
  `ops/add-catalog.ts` (`catalogPlace`, `newId`, `catalogReference(s)` from a site node,
  `catalogInsertion`). Not idempotent.
  - `addMasterData`: `masterData <id> "<name>" { key "…" owner <department> }` (`{}` without
    them) in the catalog file with the most master and transaction data
    (`catalogFileFor(…, "data")`, else `catalog/masterdata.c4v`, created when missing), in id
    order among its `masterData` declarations (the catalog placement above). Ids as
    for `addSystem` in the `data` namespace (prefix `data`). Until a group lands, the object has
    no leading system (C4V-MD-001, the gate's).
  - `addMasterDataGroup`: one insertion into the object (`insertStatement`, `multilineBlock`).
    With `name`, `group <id> "<name>" { leading … maintainedBy … consumers … attributes … }`
    after the object's last group, else before its first object-level `consumers` or
    `attributes`, else after its last statement; ids from the object's group ids (prefix
    `group`; `id_taken` with `element` the group key). Without `name`, the implicit group: the
    same statements at object level after the last statement; `id_taken` (`{ id, element }`)
    when the object has a `leading` already. C4V-MD-005 is refused, not left to the gate: a
    named group beside object-level `leading`/`maintainedBy` is `wrong_kind` (`{ element:
    object, groups: "implicit" }`), the implicit group beside groups `wrong_kind` (`{ element,
    groups: "named" }`). An `id` without `name` is `name_required`. `object` must be a
    `masterData` (`not_found`, `wrong_kind`); `leading` and `consumers` that are
    department-scoped are `depends_on_local` (`{ element: <group key>, local }`);
    `maintainedBy` takes departments (`MaintainedByStatement`).
- **Transaction data** (`ops/add-transaction-data.ts`, ADR-0032 update 2026-11-14;
  `test/edit-transaction-data.test.ts`): the Stammdaten sheet's transaction data rows.
  - `addTransactionData`: `transactionData <id> "<name>" { origin <system> }` (`{}` without
    one) in the file `addMasterData` chooses, in id order among its `transactionData`
    declarations (the catalog placement above); ids as there. `origin` is an `OriginStatement`
    position (system or module); a department-scoped one is `depends_on_local` (`{ element,
    local }`). Not idempotent.
  - `setOrigin`: the first `origin` (the builder's) is replaced (`scalar`), else one is
    inserted after the last `description`, else first (a brace-less declaration is expanded, a
    one-line block stays one line). `not_found`, `wrong_kind` for master data. Idempotent.
  - `setElementField` takes `name` on a `data:<id>` of transaction data (`renameTarget`) and no
    other field there (`wrong_kind`); likewise `name` only on a `capability:<id>` (the
    import's rename; `ELEMENT_FIELDS.capability`), nested capabilities too.
- **Sites and capabilities** (`ops/add-capability.ts`, ADR-0032 update 2026-11-14;
  `test/edit-capability.test.ts`): what an inventory from zero needs besides systems.
  - `addSite`: `site <id> "<name>"` (`city` in a block) into the workspace's one `company`
    block, after its last site, else its last legal entity, else as its last child; the id from
    `newId` in the `org` namespace (company, legal entities, sites, departments). `not_found`
    (`{ element: "company" }`) without a company, `duplicate_declaration` with several
    (C4V-ORG-002). Not idempotent.
  - `addCapability`: `capability <id> "<name>"` (a `description` in a block): with `parent`
    inside the parent's block after its last child capability (a brace-less parent is
    expanded), else at the top level of the catalog file with the most top-level capabilities
    (`catalogFileFor` kind `capability`, default `catalog/capabilities.c4v`), beside its id
    neighbour. Capability ids are global, so `newId` counts nested ones as taken. Not
    idempotent.
  - `supportCapability`: the capability appended to the first `supports` of a catalog system
    or module (`addListItem`), else a new `supports` after the last of `description`,
    `external`, `category`, `vendor`, `owner`, `level` and `sites`, else first; no edit when it
    supports it already. `wrong_kind` for another kind and for a department's local system.
    Idempotent.
- **Catalog fields** (`ops/set-element-field.ts`, ADR-0032;
  `test/edit-element-field.test.ts`): a re-import's changed cells. Both idempotent, one file.
  - `setElementField`: the key's kind (`elementFieldKind`) must match the declaration
    (`declarationToEdit`; `not_found`, `wrong_kind` `{ element }` for an actor, transaction
    data or a local object), the one field must be in the kind's `ELEMENT_FIELDS` (`wrong_kind`
    `{ element, field }`, `{ element, fields }` for none or several). The field's first
    statement (the builder's) is replaced (`scalar`, `listEdits` of `ops/metadata.ts`, now
    shared with an anchor), else a statement is inserted after the last child of an earlier
    rank in the example's order (`ORDER`; an object's groups rank before its object-level
    `consumers`), else first; a brace-less interface or group is expanded. `name` replaces the
    display name only (invariant 3); lists replace and merge their statements into the first
    (`tags` and, `attributes` too: `stringListEdits`); `external: false` removes
    every flag; `description` is `descriptionEdits` of
    `ops/set-description.ts`; a trigger switches between `schedule "…"` and the other kinds in
    its statement. References as for the add planners (`catalogReference(s)` from the element):
    `middleware`, `carries` and `consumers` that are department-scoped are `depends_on_local`
    (`{ element, local }`); values are `valueText`'s. On an object `consumers` is the
    object-level statement (the implicit group's, or beside groups "uses some group"), and
    `attributes` the object-level list.
    Clearing (ADR-0022 update 2026-11-14): `null` on a scalar field and the empty list
    on a list field remove every statement of the field (`removeNodes`; in a one-line block
    only the statement's part of the line), no edit when there is none.
  - `setProperty`: the value of the first entry with the key across the element's `properties`
    blocks (the builder's), else a new entry after the first block's last entry, else a new
    block after the last statement (one-line in a one-line block, else multi-line; a
    brace-less declaration is expanded). A key that is an identifier and no keyword is bare,
    any other quoted. `value: null` removes every entry with the key and each block it leaves
    empty. Keys by `propertyTargetKind`: any declaration under the key shapes of
    `setElementField` (an actor, an asset, transaction data too), and
    `capability:<id>`, `element:<system>.<module>` (must be a module: a local system is
    `wrong_kind`), `org:<id>` (company, legal entity, site, department: its declaration
    block) and `process:<id>`, which takes `PROCESS_PROPERTIES` only (`wrong_kind`); `data:<a>.<b>` must be an attribute group (`wrong_kind`).

## Reference checks

- **Reference checks** (`ops/reference.ts`): `checkedReference(linked, site, key, position)` is
  `referenceText` plus the kinds the position accepts (spec §16, `statementPosition(type,
  "lane" | "step")` of `reference-positions.ts`, `INTERFACE_ENDPOINTS` for an interface header):
  `not_found`, then `wrong_kind` (a container as a step's `system`, a system as a performer),
  then `referenceText`'s failures.

## Process planners

- **Process planners** (spec §13, `ops/process.ts`: `processToEdit` = the first declaration,
  `bpmnIdText` = the id, or a string for a non-identifier or a keyword: `step "sid-4F2A"`,
  `step "manual"`). With BPMN means the process has a `bpmn` statement. Failure params:
  `{ element }` for the process and references, `{ process, step }` for a step.
  - `linkStep` (`ops/link-step.ts`): the first step with the id gets the present fields:
    `name` (replaced, inserted after the id, `null` or blank removes it), `system` and
    `performer` (the step's `role`) and `calls` (spec 1.5, a process of any department; a loop
    or an archived target is a finding, no refusal; the first statement's target is replaced
    unless it names the key already, else a statement is inserted; `null` removes every one),
    `reads`,
    `writes`, `via` (the list replaces the old: items that stay keep their text,
    `replaceListItems` on the first statement, repeats go, `[]` removes them), `manual`
    (inserted or removed). New statements go in the order system, manual, reads, writes, via,
    role, calls among the statements that stay (after the last one ranked before, else before the
    first one ranked after, else in the removed one's place); a brace-less step is expanded
    once with all of them. A missing step is created with its fields: with BPMN after the
    closest preceding declared step of `hints.stepOrder[process]`, else before the closest
    following one, else after the last step (or lane, or child); without BPMN after the last
    step and only with a non-blank `name` (else `name_required` `{ process, step }`).
  - `setLanePerformer` (`ops/set-lane-performer.ts`): the lane's statement becomes `role`,
    `actor` or `department` by the performer's kind (replaced target, or the statement swapped
    for the other keyword); a missing lane goes after the last lane, else before the first
    step; `null` removes every lane with the id, with its comment lines.
  - `removeStep` (`ops/remove-step.ts`): every step with the id, with its comment lines (the
    fix of C4V-PR-002); nothing to do without one.
  - `setProcessBpmn` (`ops/set-process-bpmn.ts`): the workspace path is written relative to the
    `.c4v` file (`relativePath`, the inverse of `resolveRelativePath`); the first `bpmn` keeps
    a value that already resolves to the path, else gets the new one; a new one goes after
    `description`/`category`, else before the first statement, lane or step; `null` removes
    every `bpmn` statement. A path that is not `isSafeWorkspacePath` is `not_found` `{ file }`.
  - `test/edit-step-links.test.ts`: o2c and p2p of the example (relinking every step to its
    own values is an empty plan; removing an o2c step and linking it again by the BPMN order
    restores the file), a `sid-` fixture and an odd-format fixture (tabs, CRLF, one-line and
    brace-less blocks, tight lists).
  - `addProcess` (`ops/add-process.ts`; KeyUser "Neuer Prozess", the interview's "set process steps"
    draft tool): `process <id> "<name>" { … }` at its shared same-kind ID neighbour or named
    declaration kind fallback (`not_found` without a declaration block), with blank lines
    separating neighbours on their own lines. Body: `bpmn "…"` (relative to the `.c4v` file as `setProcessBpmn`; not a safe
    workspace path is `not_found` `{ file }`), a blank line, then one `step <id> "<name>"`
    per entry in written order, brace-less without fields, else `system`, `reads`, `writes`
    (`checkedReference` from the department block; a key once per list); no body is `{}`. The
    process id: `operation.id`, else `suggestId(name, taken, "process")` with every process id
    of the workspace taken (global, spec §4); a taken `id` is `id_taken`, a reserved or
    non-identifier `id` is `invalid_id` (`{ id, suggestion }`). Explicit `steps[].id` values
    are preserved, unique within this new process; omitted ids use `suggestId` avoiding all
    explicit ids (including later entries) and earlier suggestions. Malformed/reserved explicit
    step ids are `invalid_id`, duplicate explicit ids `id_taken`, both with
    `{ process, step: index, id, suggestion }`. A BPMN draft must use the same final ids, else
    C4V-PR-002; a blank step name is `name_required` (`{ process, step: index }`, C4V-PR-006).
    Not idempotent;
    `test/edit-add-process.test.ts` (the example: no PR-006, no new errors; tabs, CRLF,
    one-line blocks).

## Department planners

- **Department planners** (KeyUser forms, "Wer nutzt was"; `test/edit-department.test.ts`). They
  edit department files only, never the catalog: a department's blocks are those in its folder
  (`departmentBlocks` in `ops/department.ts`; others are C4V-FILE-001/002), and a holder outside
  one is `not_department_owned`. An org key that is no department is `wrong_kind`.
  - `ensureDepartment` (`ops/ensure-department.ts`): nothing if a block with a display name
    exists (its name stays). Else creates `departments/<id>/<id>.c4v` with
    `department <id> "<name>" {}`; a department that is only contributed (C4V-FILE-003) gets the
    name on its first block (`insertAfterValue`); an existing `<id>.c4v` without a block of it
    gets the declaration appended. A department declared outside its folder (also beside
    contributions in it) is `not_department_owned`: a second declaration would only add
    C4V-FILE-003. `invalid_id` for a malformed/reserved id (`{ id }`); `id_taken` for a
    top-level element id or a master data or transaction data id (`{ id, element }`,
    C4V-ID-003). A new department whose id is a
    Windows device name (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`, any letter
    case) is `invalid_id` too (`isPortablePathSegment` of `@c4visual/model`): Windows
    cannot check out `departments/<id>/`, and the save would refuse the path. A department
    that is declared with such an id already stays a no-op.
  - `addRole` (`ops/role.ts`): the shared same-kind ID neighbour, else named-declaration
    kind fallback, preserving existing role order.
    Brace-less without `count`, `description` and `uses`; else a block with `description`,
    `count`, one `uses` per purpose (first appearance first). The id: `operation.id`, else
    `suggestId(name, taken, "role")`; taken (`takenRoleIds`) are the department's role and
    `local` ids and the bare names its steps' and lanes' `role` resolve today (an actor, a
    department), which a role of that id would capture. A taken `id` is `id_taken`; a malformed
    or reserved one is `invalid_id` (`{ id, suggestion }`).
  - `updateRole`: replaces the display name and the first `count`, inserts a missing `count`
    (a brace-less role is expanded); `count: null` removes every `count`.
  - `addUsage` (`ops/usage.ts`): idempotent. No edit if a statement with the same purpose has
    the target (without `purpose`: any statement). With a purpose, a statement without one that
    has only the target gets it (`insertAfterValue`); with more targets the target moves out of it.
    Else the target joins the first statement with the same purpose (`addListItem`), or a new
    `uses` goes after the holder's last `uses` (any of the department's files), else after the
    last statement of the role or the department's declaration. A department's `uses` are its
    own (declaration first, then contributions, as the merge folds them), never its roles'.
    Targets: system, module, container or asset (`wrong_kind`, spec §16), via `referenceText`.
  - `removeUsage`: removes the target from every `uses` of the holder (`removeListItems`; an
    unresolved target matches by its dangling key `element:<text>`); `not_found`
    (`{ element, target }`) if none has it.
  - `removeDeclaration` (`ops/remove-declaration.ts`): a role or a top-level `local`
    declaration, with its parts, its doc comment and one adjacent blank line (`blankLines`);
    every copy of a duplicate (the copies of one file together, `removeNodes`). References stay
    and break (C4V-REF-001), so the gate refuses a removal that is still referenced.
    `not_department_owned` for catalog elements, `wrong_kind` for parts, processes and
    departments.
  - Not idempotent by nature: `addRole` (a second role), `removeUsage` and `removeDeclaration`
    (`not_found` the second time); their round trips pass `idempotent: false`.
  - `removeProcess` (`ops/remove-process.ts`, ADR-0022 update 2026-12-06): every copy of the
    process (`processTarget` for the first: `not_found`, `not_department_owned`, then each copy
    in a department folder, else `not_department_owned`) with `removeNodes(…, {
    leadingComments: true, blankLines: "collapse" })`. Its `.bpmn` file (the first `bpmn`
    statement, `resolveRelativePath`) goes into `deletes` when `PlanHints.workspacePaths` holds
    it, it is a safe workspace path ending in `.bpmn`, and no other process's first `bpmn`
    resolves to it; without the hint nothing is deleted. `removeReferences: true`: in every
    file of the department's folder, each other process's `triggers` and `notTriggers` lose the
    items whose `referenceKey` is the process (`removeListItems`; a statement left empty goes
    with `removeNodes`), and its steps lose every `calls` that names it (the step stays). References elsewhere stay and break (C4V-REF-001, the gate's). Not
    idempotent. `test/edit-remove-process.test.ts` (a fixture across two departments and two
    files of one, CRLF and tabs, the example).
  - `removeStep` and `removeProcess` and the documents (`ops/document-lines.ts`, ADR-0049 §3, #562): `lostLines` finds the
    `describes` lines of the department's documents that name the process or the step, the documents that lose their last
    one and the answer for them (`documents_unanswered` without one). `removeStep` asks only when the step is gone:
    `isDrawn` (`ops/process.ts`) reads `PlanHints.drawnTasks`; `undefined`, since the drawing cannot be read, keeps the
    lines. Whole declarations go through `wholeRemovals`, all of one file together. `unusedTexts` gives the Markdown
    files nobody names afterwards. `planKeepingDocuments` (`edit/keep-documents.ts`) answers "it stays" for the callers that
    have nobody to ask.
  - `addDocument`, `renameDocument`, `setDocumentField`, `removeDocument` (`ops/document.ts`, ADR-0022 update 2026-12-27):
    where a new one goes is in [declaration insertion](declaration-insertion.md); `describes` lines are kept and replaced as a
    measure's `by` lines (`lineEdits`). `test/edit-documents.test.ts`.
  - `archiveProcess` and `restoreProcess` (`ops/archive-process.ts`, ADR-0022 update
    2026-12-06, #272): the process (`processTarget`) gets `lifecycle "end_of_life"` through
    `propertyEdits` (`set-element-field.ts`, `planSetProperty`'s body: the first entry's value
    replaced, else an entry in the first block, else a block at `statementAnchor`, one line in
    a one-line block); restore removes every `lifecycle` entry (and a block left empty) only
    when the first says `end_of_life`. Both idempotent. `test/edit-archive-process.test.ts`.
- `setMaintainedBy` (`ops/set-maintained-by.ts`, ADR-0026; `test/edit-maintained-by.test.ts`):
  one department in a Stammdaten group's `maintainedBy` (spec §8), the one planner that edits
  the catalog for a KeyUser (authorization is the server's, ADR-0026). The group is an attribute
  group or a masterData without `group` blocks (its implicit group), catalog or `local`; the
  first declaration of a duplicate. Idempotent both ways. Add: no edit if any `maintainedBy` of
  the group names the department; else it joins the first one (`addListItem`), or a new
  `maintainedBy <department>` (`referenceText`) goes after the last `leading`, else before
  the first `consumers`/`attributes`, else after the last statement (brace-less groups are
  expanded). Remove: the department leaves every `maintainedBy` of the group
  (`removeListItems`, the statement when it empties); no edit if none names it. `not_found`
  (`{ element }`) for an undeclared group or department; `wrong_kind` for transaction data, an
  object with groups, and org keys that are no department (or dotted). Round trips on the
  example's `catalog/masterdata.c4v` (every group gets one more department and loses it again;
  every single maintainer is removed and added back) restore the file byte for byte.

## Adding local elements

- **Local elements** (`ops/add-local.ts`, spec §12, ADR-0003; `test/edit-local-elements.test.ts`):
  shadow IT and data flows as `local` declarations in the department's files. `owner` is not
  written (it defaults to the department, spec §5). Not idempotent (a second element, or
  `id_taken`).
  - **Anchoring rule** (`localPlace`): the shared ID neighbour within the same local kind
    (systems/interfaces separately), else the named-declaration kind fallback. A blank
    line separates the new local from its neighbour before or after. `not_found` without a declaration
    (only contributions), `not_department_owned` outside the department folder.
  - **Ids:** `operation.id`, else `suggestId(name)` (prefix `system` / `interface`). Taken
    (`localIdTaken`) is every id that a bare reference of the new declaration's type resolves
    to in the department today (`resolveReferenceText`): for a system the type `Performer` (a
    step's `role`), so the department's roles and local systems, the catalog's top-level
    elements (a local id would hide them there, spec §4), departments and sites; for an
    interface the type `Interface` (the department's local interfaces and the catalog's). A
    dangling name is free (the new declaration resolves it). A taken `id` is `id_taken`; a reserved
    or invalid one is `invalid_id` (`{ id, suggestion }`).
  - `addLocalSystem`: `local system <id> "<name>" { … }` with `description`, `external` (only
    for `external: true`, spec §7), `category` in the example's order (`{}` without
    them). `usedBy` (the department or its roles; another department's is `wrong_kind`) get
    `uses <id>` in the same edit through `usageAddition` (`ops/usage.ts`, shared with
    `addUsage`: appended to a `uses` without purpose, else a new statement). In a declaration
    without children the department's own `uses` goes into the same insertion, above the
    system (two edits would replace the same `{}`).
  - `addLocalInterface`: `local interface <id> <source> -> <target> "<name>"` (`<->` when
    `bidirectional`) with `description`, `protocol`, `format`, `trigger` (`trigger schedule
    "…"`), `carries` (each key once), brace-less without them. Endpoints and data through
    `checkedReference` from the department (`not_found`, `wrong_kind`, `shadowed_reference`).
    C4V-IF-003 (an element to itself) is the gate's.
  - A `category`, `protocol` or `format` that is no grammar `Value` (a reserved word other than
    `manual`, or no identifier) is `wrong_kind` with the field as param (`{ category: "system" }`).

## Rename

- **Rename** (`rename.ts`, spec §4, root invariant 3), the editor's F2; not an `EditOperation`:
  - `renameTargetAt(linked, file, position)` → `RenameTarget { key, range, id }`: on a declared
    id its declaration, on a reference segment the declaration that segment names (`erp` or
    `pps` in `erp.pps`, via `segmentDeclaration`; of a field path's `<line>.<header>` start the
    last segment names the header, the one before the line).
  - `renameDeclaration(linked, key, newId)` (async, pure) → `WorkspaceEdit`: one edit per
    identifier, each replacing exactly the old id (the declaration, every copy of a duplicated
    id, the naming segment of every reference in every file, relative paths inside a system or
    department, the resolving prefix of an unresolved reference and a reference of another
    namespace than its position accepts included); `renamedKeys` = every renamed key, parts included (`element:erp`,
    `element:erp.pps`, `element:erp.app.api` → `element:sap…`). The same id is an empty plan.
  - **Refusals** `RenameFailure { reason, params }`, closed list `RENAME_FAILURE_REASONS` (append
    only; the editor renders them through i18n): `not_found` (`key`, or `file`/`id` at a
    position), `bpmn_id` (steps and lanes, `id`), `department_id` (`key`; department renames
    are backlog), `invalid_id` (no identifier or one of the 56 `reservedWords()` from the
    grammar; `suggestion` = the lower_snake_case form if valid; a valid non-snake id is allowed
    and gets C4V-ID-002), `id_taken` (`id`, `key`: a new key declared elsewhere, or for a
    top-level element or data object the department `org:<newId>`, C4V-ID-003), `reference_conflict` (`file`,
    `reference`), `file_has_errors` (`file`), `file_unreadable` (`file`; only the language server's
    provider gives it, notes/language-server.md).
  - **Verified by relinking:** the renamed texts are linked again (`linkWorkspace`), and every
    reference must name its old target mapped through `renamedKeys`, pairwise per file in stream
    order; otherwise `reference_conflict`. What a reference names is `namedKey`, the key of
    `namedDeclaration` (the planners' lookup): its target, or for one that does not
    resolve at its position the declaration its text names in any namespace
    (`resolveReferenceText` with type `undefined`, the C4V-REF-002 lookup), or nothing.
    That catches shadowing both ways: a catalog id that a department-local id hides, a local or
    part that captures another reference (`app -> crm` after renaming part `db` to `crm`), a
    typo that the new id would resolve or turn into a wrong kind (`uses stamm` after renaming
    masterData `erp` to `stamm`), a wrong-kind text that would name a namesake of another
    namespace.
  - **Unresolved dot paths**: a reference that does not resolve keeps its last segment, but
    a prefix that resolves is renamed too (`erp.foo` without `foo` → `sap.foo`):
    `segmentDeclarations` takes the longest prefix that resolves at the reference with its type
    (`resolveReferenceText`), as the hint param `prefix` of its C4V-REF-001 does, and the path
    owners of that declaration for the segments before it. A field path's start (`time`, `by`,
    `where`, a column's `maps`) looks its prefixes up as `from` does (`prefixReferenceType`:
    `MeasureSource`), so `time rechnung.fehlt` follows the rename of `rechnung` like
    `from rechnung.fehlt`. The reference stays unresolved, and
    `diagnosticsDelta` with `renamedKeys` maps the finding's `reference` through `prefix`, so the
    gate sees nothing new.
  - **Wrong-kind references** (C4V-REF-002): one that resolves (`app -> crm`, a system)
    is renamed like any reference. One declared in another namespace only (`uses
    material.dispo`) does not resolve for Langium: `segmentDeclarations` takes the declaration
    the whole text names in any namespace, as the C4V-REF-002 check looks it up, and its path
    owners for the segments before (`nameSegments`), so `material` and `dispo` are renamed there
    too and it stays C4V-REF-002 (it used to keep its text and turn into C4V-REF-001). A namesake
    in the position's own namespace does not touch it (`uses erp.kopf` names the masterData, not
    the system `erp`). `diagnosticsDelta` compares the finding by its hint param `named`, the
    renamed key, instead of its text. `renameTargetAt` still answers `not_found` on such a
    reference's segments.
  - `test/rename.test.ts` round-trips each kind on the example through `roundTrip` (async
    plans, on the example linked once per file, once per kind in `beforeAll`) and checks
    `diagnosticsDelta` with `renamedKeys` (linking, merge, rules) is empty.
