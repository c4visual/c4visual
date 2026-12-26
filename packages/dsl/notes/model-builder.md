# Model builder

`src/model-builder.ts`, spec §14 step 3. The engine runs `linkWorkspace` → `buildPartialModels` →
`merge` (`@c4visual/model`) → rules. Pure and isomorphic: no IO, no diagnostics of its own.

- **API:** `buildPartialModels(linked: Pick<LinkedWorkspace, "files">): readonly PartialModel[]`,
  one per file, sorted by path; `buildPartialModel(file: Pick<ParsedFile, "file" | "ast">):
  PartialModel` for one file. Input must be linked (from `linkWorkspace`; a single file via
  `linkWorkspace([[path, text]])`); `parseSource` output has no resolved references.
- **Output:** `PartialModel { file, elements, contributions }` as `@c4visual/model` defines it.
  `elements` are in source order (by position), so every declaration comes before its parts and
  nested declarations (system → modules, containers, components; masterData → groups; capability
  → nested capabilities; department → roles, `local` declarations, processes, measures,
  reports, documents; a group → its fields; transaction data → its fields; schema → each table, then its
  columns, spec 1.2). A department block without display name is a `DepartmentContribution` (spec §3); its
  roles, locals, processes, measures, reports and documents are still elements. Plain JSON: absent scalars are omitted,
  lists and `properties` always present.
- **Provenance:** `file`; `range` = the declaration's CST range (a `local` declaration's starts at
  the `local` keyword); `selectionRange` = the identifier (step/lane: the BPMN id as written,
  quotes included; relationship: `source -> target`); `department` = the folder's department
  (`departments/<id>/`), else the enclosing department block, else absent (catalog); `local` =
  a `local` declaration or one of its parts (roles, processes, measures, reports and documents are not
  local). Steps,
  lanes and relationships copy their element's provenance with their own ranges.
- **References:** a resolved reference is its target's key (also a wrong-kind target). An
  **unresolved** reference (REF-001/002) becomes a dangling key: its text in the position's
  namespace (`owner itt` → `org:itt`, `uses einkaeufer` → `element:einkaeufer`; a step or lane
  `role` → `role:<text>`). The statement survives, rules skip keys they cannot look up, and the
  typo is not reported again (no MD-001 for `leading plmm`, no SYS-001 for `owner itt`).
- **Syntax errors:** a declaration without a valid identifier is dropped with everything inside
  it; an interface without both endpoints, a relationship without both ends and a lane without a
  performer are dropped; a missing display name falls back to the id.
- **Ids made up by error recovery** (`src/recovered-names.ts`): `recoveredNames(root)`
  returns a predicate `(node, property = "name")`, true when the node's identifier is not what the
  author wrote: it **touches a lexer error** that cuts a word (unknown characters directly before
  it, or directly after it when they start with a letter or digit or a letter, digit or `_`
  follows them: `st` of `stück`, `men` of `menü`, `a` of `a-b`, `mes` of `§mes`; not `crm;` or
  `mes“`, whose unknown characters are no letter or digit and end the word, so `crm` stays
  declared and its references resolve), or the parser **skipped a token** to reach it
  (single-token deletion: `fast` of `system 2fast`, the next line's id after a lone `system`; the
  skipped token is no CST leaf, so its parser error starts between the identifier and the node
  before it, the declaration's keyword). The errors are indexed once per file (span ends and
  cutting span starts as sets, the skipped offsets sorted for a binary search), so a call never
  scans every error. Such a declaration, step, lane, department block
  (declaration or contribution) or `propertyScale` counts as one without an identifier: the
  builder leaves it out with everything inside it, and the linking checks of a declared id
  (C4V-ID-002, C4V-ID-003, C4V-FILE-001, C4V-FILE-002) skip it. A finding inside such a
  declaration (C4V-SYN-002, C4V-REF-001/002/003, C4V-VAL-001/002/003, the C4V-ID-002 of a part)
  stays, but carries no `target`: `findingTarget(node, recovered)` (same file) is the key of the
  nearest enclosing declaration, `undefined` when that declaration or one around it has a
  made-up id, since the key names no element; `linking-checks.ts` and `property-values.ts` take
  the enclosing declaration's key from it. The predicate reads the lexer and parser errors from
  `root.$document.parseResult`, so it needs a tree from a Langium document (`linkWorkspace`, the
  workspace session, the language server); for a `parseSource` tree it is always false. Not
  covered (the id is the author's): an error elsewhere in the declaration
  (`system mes “MES” {`, `system erp {`), and `system erp.fi "FI"`, which still declares `erp`.
  Scoping is unchanged: the index still exports the made-up name, a reference to it resolves to
  a key no element has (rules skip it). `test/model-builder.test.ts` ("syntax errors and order").
- **Repeated statements** (spec §5, C4V-SYN-002 at each ignored one): scalars (`category`,
  `vendor`, `owner`, `level`, `description`, `url`, `key`, `origin`, `protocol`, `format`,
  `trigger`, `middleware`, `site`, `zone`, `kind`, `city`, `legalEntity`, `partOf`, `count`,
  `bpmn`, step `system`/`role`/`calls`, `technology`, measure `unit`/`direction`/`target`/`from`/
  `aggregation`/`time`/`overTime`, field
  `type`/`unit`/`references`, transaction data `grain`/`partOf`/`snapshot`, report
  `system`/`trigger`, schema `system`/`database`/`landing`/`dialect`, column `datatype`/`maps`)
  take the first statement; a column's `key` is the flag `keyColumn`; a table's `holds` is two lists
  in source order, `holds` (data keys, dangling after a REF error) and `holdsOrg` (`site`,
  `legalEntity`); a column's `maps` is a `DataPath` as a measure's (the header segment left out),
  and `mapsLine` keeps the line a path is written from through its header; a column's
  `references` (the first, a `schema` key, dangling after a REF error), `surrogate` (a flag) and
  `history` (a `HistoryRole`, dropped outside its set), a table's `kind` as `tableKind` (a
  `TableKind`, dropped outside its set); a table's `loadsFrom` (`schema` keys of every
  statement in source order, dangling after a REF error) and `dbt` (the first), and the `caveats`
  of a schema, a table and a column (every `caveat`, in source order, always present); lists (`tags`, `sites`,
  `supports`, `uses`, `maintainedBy`, `consumers`, `attributes`, `carries`, `capabilities`,
  `reads`, `writes`, `via`, measure `aliases`/`caveat`/`question`, report
  `measures`/`recipients`/`aliases`) concatenate all statements in
  source order, duplicates kept; every
  `leading` is kept (C4V-MD-002); a repeated `properties` key keeps its first value. No SYN-002
  at a statement whose keyword token carries a parser error (C4V-SYN-001/004: the `owner` of
  `properties { owner "Max" }` read as a second owner statement; `linking-checks.ts`).
- **Value sets:** closed sets keep only known values (asset `kind` → `assetKind`, process
  `category`, `trigger`, measure `direction`/`aggregation`/`overTime`, field `type`,
  transaction data `snapshot`, schema `dialect`, `level`
  0–4); an unknown value is
  dropped (and the
  linking checks report C4V-VAL-001 at it). Open sets (system `category`, `protocol`, `format`) keep any value (a
  system `category` close to a known one is C4V-VAL-002, the value still kept).
- **Defaults:** system `level` = declared, else `defaultSystemLevel(category)`; asset `level` =
  declared, else `defaultAssetLevel(assetKind)` (none for `other` or no kind); the `owner` of a
  `local` system, interface or masterData = the declaring department unless written. Without
  `group` blocks, a masterData's object-level `leading`/`maintainedBy`/`consumers`/`attributes`
  are its implicit group (its `GroupFields`); next to groups they stay on the object (C4V-MD-005).
  A `field` (spec 1.1) is a `DataField` with its object as `parent` and, inside a group, that
  group as `group`; an object-level field has no `group` (beside groups: C4V-MD-006). Objects and
  fields get `aliases` and `caveats` (lists, in source order). A field's attributes:
  `type` (first, closed set `FIELD_TYPES`, an unknown value dropped), `keyField` (`true` when
  `key` is written, else `false`), `unit` (a literal) or `unitField` (the key of the record's
  field; unresolved: `field:<object>.<text>`, the key it would have), `values` (the code list,
  `{ code, label? }` in source order) and `references` (the key, also of a wrong-kind target).
  Transaction data's structure: `grain` (the label), `partOf` (the header's key, also of
  a wrong-kind target, C4V-REF-002) and `snapshot` (closed set `SNAPSHOT_KINDS`); a line's
  `unitField` may be a field of its header (`field:rechnung.waehrung`). A measure's data:
 `from` (a field or data key, a wrong-kind target's key too; unresolved:
  `data:<text>`, since the text may name either), `aggregation` and `overTime` (closed sets). Its
  field paths (`pathKeys`): `time`, each `by`, each `where` (`{ path, operator, values }`,
  `not in` as `notIn`, values as written) and `unitPath` (a `unit` written as a path) are the
  field keys of the start field and of each hop; a line's header start names no field and is
  left out (`rechnungsposition.rechnung -> datum` builds `["field:rechnung.datum"]`), an
  unresolved segment stays `field:<text>`, and a path that names no field (a header without a
  hop, C4V-REF-002) builds nothing. Its `formula` (`formulaOf`): a `MeasureFormula`, each
  `+`/`-` and `*`/`/` level an operation of its operands (a level with one operand is that
  operand, so parentheses leave no node of their own), numbers as written, an unresolved operand
  `measure:<text>`; a formula whose parts the parser did not read whole (an operator without its
  operand) builds nothing. The recursion follows the parentheses only (32 levels, C4V-SYN-007).
  The default `time` is not the
  builder's: the fact may be in another file, so the engine applies `withMeasureTimes` of
  `@c4visual/model` after the merge.
- **Other mappings:** `bpmn` → `bpmnFile`, resolved against the declaring file's folder
  (`resolveRelativePath`: `.`/`..` normalized, a path above the root keeps its `..`); `Role`,
  `Process`, `Measure` and `Report` carry the enclosing department block's key; a report's
  `recipients` are performer keys as a step's `role` (unresolved: namespace `role`); `external`/`manual` are
  `true` when written; `<->` sets `bidirectional`.
