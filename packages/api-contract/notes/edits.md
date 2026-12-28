# Edits (`src/edits.ts`, ADR-0022)

Declaration ids reject reserved DSL words using the compiler-free `DSL_RESERVED_WORDS` of
`model`; `ensureDepartment` checks its new id too. Open category/protocol/format values keep
the soft keyword `manual`. `SYSTEM_CATEGORY_DESCRIPTION` is the `.describe()` of
`addLocalSystem.category`: it lists `model`'s `KNOWN_SYSTEM_CATEGORIES` (spec §7) and says
to map the participant's word to a known value (Tabellenkalkulation → spreadsheet), another
identifier only when none fits; the set stays open. The interview agent's tool schemas carry it
(`apps/server/test/interview-category-schema.test.ts` pins it against the spec's list).
Structured schema refusals carry the field path and expected syntax or enum values for retries;
they are not DSL-text `C4V-VAL-001` diagnostics. Planner refusals append `invalid_id` (with `id`,
optional `suggestion`) and `name_required` (with `process`, `step`).
`EDIT_LIMITS` (1-50 operations, steps, reads and the other per-operation bounds) do not imply
`parseRequest`'s value cap (`REQUEST_VALUES_MAX`, 500 000, [helpers](helpers.md)): a batch within
every one of them can still count more values and is then `bad_request` by that cap alone.
`addProcess.steps[].id` is optional and uses the same strict DSL `Identifier` (ASCII identifier,
up to `EDIT_LIMITS.identifier`, no reserved words), preserving supplied case. This additive field
does not open other nested fields or change `linkStep`'s broader BPMN XML-id contract; duplicate
step ids are checked by the planner.

`WriteDepartmentTextSchema` is the public, strict fallback variant reused by internal interview
tools, not a second shape. `InterfaceTriggerSchema` publicly exposes the same strict
structured trigger variants used by `addLocalInterface`, including the allowed discriminator kinds
for actionable tool corrections. Exporting either schema registers no tool or route.

`InterviewOperationSchema` is the strict `EditOperationSchema` union with `writeDepartmentText`
(`path`, `mode: create | append`, `text`), bounded by the model's `INTERVIEW_TEXT_MAX_LENGTH`.
Its path has the safe department `.c4v` shape; only the planner's trusted context can check which
department owns the interview. `EditOperationSchema` and every existing ordinary route body
continue to reject this fallback and reject client-supplied `interview`/`options` flags.
The trusted server draft/worker integration lives in the server; this schema adds no HTTP route or grant.

Guided forms, review-queue actions and the interview's draft tools send semantic edit
operations, never text edits; the server plans them on the ref's head.

- **`EditOperationSchema`**: the model's `EditOperation` (`@c4visual/model`, `edit.ts`) as a zod
  discriminated union of strict, frozen (`.readonly()`) objects, one per variant in
  `EDIT_OPERATION_KINDS` order. `test/edits.test.ts` proves with `expectTypeOf` that its output
  equals `EditOperation` (likewise `OperationSummarySchema` and `EditFailureSchema`), and has one
  accepted and one refused operation per variant. A new model variant fails that test until its
  schema is added here.
- **Key checks** per position: departments `org:<id>`, roles `role:<department>.<id>`, processes
  `process:<id>`, the namespaces a position accepts (`uses` targets `element:`, `reads`/`writes`/
  `carries` `data:`, `via` `interface:`, performers `role:`/`element:`/`org:`), local elements
  (`removeDeclaration`, `mapLocal`, `promoteLocal`) at least `<namespace>:<department>.<id>`;
  `addLocalSystem.usedBy` only the department and its roles (its `external` a plain optional
  boolean); `setMaintainedBy` (ADR-0026) a `data:` key of any depth (an attribute group,
  or an object for its implicit group), a department and a boolean `maintains`; `mapLocal.target`
  in the local's namespace and not the local itself; `updateRole` needs `name` or `count`. List
  items are unique. ADR-0032's catalog operations: `addSystem` (`owner` a
  department, `sites` `org:<id>` keys, `level` one of `ISA_LEVELS`, `vendor` and each tag a
  one-line `EDIT_LIMITS.text`, `url` a one-line `EDIT_LIMITS.url` of 2000, `category` an open
  `DslValue` without `SYSTEM_CATEGORY_DESCRIPTION`, which stays the interview's and appears once
  per union) and `addInterface` (`addLocalInterface`'s fields without `department`, plus
  `middleware` an `element:` key and `owner` a department); both take an optional `file`, a
  catalog path as on `promoteLocal` (Following ADR-0022's additive
  vocabulary). The import's: `addMasterData`
  (`key` a one-line `EDIT_LIMITS.text`, `owner` a department) and `addMasterDataGroup`
  (`object` a `data:<id>` of depth one, `leading` one `element:` key, `maintainedBy`
  departments, `consumers` `element:` keys, `attributes` one-line texts; an `id` needs a `name`,
  without both it is the object's implicit group). Also `setElementField` (`element`
  an `element:<id>`, `interface:<id>`, `data:<id>`, `data:<object>.<group>` or,
  `capability:<id>` (name only); exactly one field,
  refused outside `ELEMENT_FIELDS` of the key's kind with an issue on the field naming the kind's
  list; values as in `addSystem`, `addInterface` and `addMasterData(Group)`, `attributes`
  one-line texts as on `addMasterDataGroup`) and `setProperty`
  (`key` and `value` one-line `EDIT_LIMITS.text`). (ADR-0022 update 2026-11-14)
  every scalar field of `setElementField` but `name` and `external` is nullable and a list
  field may be empty (both clear it), `setProperty.value` is nullable (removes the entry) and
  its `element` is a `PropertyTarget`: the keys of `setElementField` (fields
  `field:<object>.<field>` and `field:<department>.<object>.<field>` included) plus
  `element:<a>.<b>` (modules), `capability:<id>`, `org:<id>` and, with the key `business_owner` only, `process:<id>`. Both target schemas call the
  model's `elementFieldKind` and `propertyTargetKind` themselves, so the contract takes exactly
  the keys the model and the planner do (`test/edits.test.ts` compares them key by key). Transaction data (ADR-0032 update 2026-11-14):
  `addTransactionData` (`name`, `id?`, `origin?` an `element:` key) and `setOrigin` (`data` a
  `data:<id>` of depth one, `origin` an `element:` key). An inventory from zero (ADR-0032 update 2026-11-14):
  `addSite` (`name`, `id?`, `city?`), `addCapability` (`name`, `id?`, `parent?` a
  `capability:<id>`, `description?`) and `supportCapability` (`element` an `element:` key of
  depth one or two, `capability`). The import contract: `IMPORT_SHEET_KINDS` ends with
  `capabilities`, the issue `parent_changed`, the notes `new_department`, `new_site`
  and `new_workspace` (no `name_kept`: a capability row with its ID renames it), `ImportPreview.baseCommit` (and its plan's), `CommitImportRequest.
  expectedHead` and `CommitImportResponse.parent` are `null` on a `main` without a commit, and
  `ImportTemplateQuery`'s `.xlsx` takes `starter: "capabilities"` (`IMPORT_TEMPLATE_STARTERS`). The interview's `draft_operation`
  offers the vocabulary without them (`CATALOG_OPERATION_KINDS` of `model`, `packages/mcp`).
  Existence, kinds and ownership need the model: the planner refuses those (`invalid_edit`).
- **Metadata operations**: `setDepartmentPartOf` takes a department parent or null;
  `setDepartmentSites` replaces a unique list of site keys (empty clears). Process metadata
  uses `setProcessCategory` (existing `PROCESS_CATEGORIES` or null) and
  `setProcessCapabilities` (unique existing catalog capability keys, empty clears). Schemas check
  namespace/depth, strict fields and limits; planners check declaration kind/location/existence.
  No process ownership field or process trigger is accepted. Process descriptions reuse
  `setDescription`; interface triggers keep their existing structured object. `renameProcess`
  takes a process key and a `Name`.
- **KPI and report operations** (ADR-0022 update 2026-11-28): `addMeasure`
  (`department`, `name`, `id?`, `description?`, `unit?` and `target?` one-line texts,
  `direction?` of `MEASURE_DIRECTIONS`, `aliases?`, `caveats?`, `questions?` unique text lists)
  and `addReport` (`department`, `name`, `id?`, `system?` an `element:` key, `measures?`
  `measure:<id>` keys, `recipients?` role, element or department keys, `schedule?`,
  `description?`, `aliases?`); `setMeasureField` (`measure` a `measure:<id>`) and
  `setReportField` (`report` a `report:<id>`) take exactly one field of `MEASURE_FIELDS` /
  `REPORT_FIELDS` of `model` (scalars nullable, an empty list clears). They are department
  operations, not `CATALOG_OPERATION_KINDS`; they are interview operations,
  in every interview (the KPI focus steers only the questions). The interview's field operations
  are the key-user schemas in the bullet below.
- **A measure's data links**: `setMeasureField` also takes `from` (a `field:` key
  of 2 or 3 segments, or a `data:` key of 1 or 2, nullable), `aggregation` (of
  `MEASURE_AGGREGATIONS`) and `overTime` (of `OVER_TIME_AGGREGATIONS`), both nullable, `time`
  (a path: 1 to `EDIT_LIMITS.list` `field:` keys, nullable), `by` (unique paths), `where`
  (unique `{ path, operator, values }` filters, `operator` of `FILTER_OPERATORS`, 1 or more
  unique one-line values) and `formula` (`z.custom` over `isMeasureFormula` of `model`: numbers
  as the DSL writes them, `measure:<id>` operands, operations of one precedence level with two or
  more operands, at most `FORMULA_MAX_DEPTH` deep and `EDIT_LIMITS.list` parts, checked with a
  loop; nullable). `InterviewSetMeasureFieldSchema` is the interview's form (ADR-0017 update
  2026-11-28): the business statements only, exactly one of them, every value it accepts a
  `setMeasureField` of `EditOperationSchema`; `packages/mcp` puts it in place of the shared one, and
  the server's `scopedOperation` refuses the data links on the manual correction route too (403).
- **A step's called process** (ADR-0022 update 2026-12-23): `linkStep` takes `calls?`, a process key
  or `null` (spec 1.5). `InterviewLinkStepSchema` is the interview's form: the other fields in the
  same order, so the tool schema the provider reads is unchanged (both from `LINK_STEP_SHAPE`: a new
  field goes there only when an AI draft may write it). A `linkStep` with `calls` in a report's draft
  is `operation_not_allowed`.
- **Field and record structure operations** (ADR-0022 update 2026-11-28): `addField`
  (`data` any `data:` key, `name`, `id?`, `description?`, `type?` of `FIELD_TYPES`, `keyField?`
  the `key` flag, `unit?` a one-line text or `unitField?` a `field:` key (2 or 3 segments), not
  both, `values?` the code list `{ code, label? }` with each code once, `references?` a `data:`
  key, `aliases?`, `caveats?`); `attributesToFields` (`data`); `setGrain` (`data`, `grain` a
  one-line text or `null`), `setPartOf` (`data`, `partOf` a `data:` key or `null`) and
  `setSnapshot` (`data`, `snapshot` of `SNAPSHOT_KINDS` or `null`). `setElementField` addresses a
  field (`field:<object>.<field>`, a local object's `field:<department>.<object>.<field>`) with
  the closed list `ELEMENT_FIELDS.field` (`name`, `description`, `type`, `keyField`, `unit`,
  `unitField`, `values`, `references`, `aliases`, `caveats`; `keyField` takes no `null`). All are
  `CATALOG_OPERATION_KINDS`, so the interview's `draft_operation` leaves them out; a schema never
  decides the key-user exception, the server's plan check does.
- **Schema operations** (ADR-0022 update 2026-11-29, ADR-0042): keys of namespace
  `schema` by depth (a schema `schema:<schema>`, a table `schema:<schema>.<table>`, a column
  `schema:<schema>.<table>.<column>`). `addSchema` (`name` the physical name, `system` an
  `element:` key, `id?`, `file?` a `catalog/**/*.c4v` path, `description?`, `database?`,
  `landing?` `{ database, schema }`, `dialect?` of `SQL_DIALECTS`, `caveats?`); `addTable`
  (`schema`, `name`, `id?`, `description?`, `holds?` unique `data:` keys or `site`/`legalEntity`,
  `kind?` of `TABLE_KINDS`, `loadsFrom?` unique table keys, `dbt?`, `caveats?`, `columns?`, each
  a new column, unique by id, else by physical name); `addColumn` (`table` and a new column's
  fields: `name`, `id?`, `description?`, `key?`, `datatype?`, `maps?` a path of `field:` keys,
  `references?` a column key, `surrogate?`, `history?` of `HISTORY_ROLES`, `caveats?`). The setters
  take exactly one field of their closed list: `setSchemaField` (`schema`; `SCHEMA_FIELDS`),
  `setTableField` (`table`; `TABLE_FIELDS`), `setColumnField` (`column`; `COLUMN_FIELDS`); `null`
  clears a scalar, the empty list a list, `false` a flag. All six are `CATALOG_OPERATION_KINDS`
  ("IT only"): the interview's `draft_operation` leaves them out, and no key-user exception
  covers them (proves the 403s).
- **Value stream schemas** (ADR-0043, ADR-0022 update 2026-12-05): `ValueStreamKeySchema`
  (`valueStream:<id>`), `StageKeySchema` (`stage:<stream>.<stage>`); `addValueStream` (`name`,
  `id?`, `description?`, `stages?` of `NewStageSchema` `{ name, id? }`, at most
  `EDIT_LIMITS.list`), `addStage` (`valueStream`, `name`, `id?`, `before?` a stage key),
  `setProcessStage` (`process`, `valueStream`, `stage` a stage key or `null`), and `addFollowUp`,
  `removeFollowUp`, `declineHandOff` (`process`, `followUp`, both process keys). The first two are
  `CATALOG_OPERATION_KINDS`, the other four `HAND_OFF_OPERATION_KINDS`, which the interview
  drafts for its own department's processes (ADR-0017 update 2026-12-06).
- **`removeProcess`** (ADR-0022 update 2026-12-06): `process` (a process key) and
  `removeReferences?` (a boolean: the own department's `triggers`, `notTriggers` and steps'
  `calls` go along). A department operation, not in the interview's vocabulary.
- **Documents** (ADR-0022 update 2026-12-27, #562): `addDocument`, `renameDocument`, `setDocumentField`, `removeDocument`.
  Exactly one of `file` (a `.md` workspace path) and `url`; `describes` holds `{ target, step? }`, each once. `removeStep`
  and `removeProcess` take `keepDocuments?` and `removeDocuments?`; `InterviewRemoveStepSchema` is `removeStep` without them.
- **`archiveProcess`** and **`restoreProcess`** (ADR-0022 update 2026-12-06, #272): `process` (a
  process key) only. Department operations, not in the interview's vocabulary.
- **Key-user field schemas** (ADR-0041): `KeyUserAddFieldSchema` (`addField` with
  only `data`, `name`, `id?`, `description?`, `values?`, `aliases?`, `caveats?`) and
  `KeyUserSetFieldSchema` (`setElementField` on a `field:` key with exactly one of
  `description`, `values`, `aliases`, `caveats`). Every value they accept is a valid operation
  of `EditOperationSchema`; the interview's draft tools offer them in place of the full forms, so
  the model never sees an attribute that stays with IT. Which data they may target the server and
  the tools decide (`keyUserFieldOperation`, `fieldHolderDepartments` of `model`).
- **Text limits** (`EDIT_LIMITS`): names 1-200, one-line texts (purpose, schedule) 1-200,
  descriptions 1-4000, never blank, no control characters (descriptions may contain `\n` and `\t`,
  not `\r`); `id`, `category`, `protocol`, `format` are DSL identifiers (≤ 100); step and lane ids
  BPMN NCNames (≤ 200); lists ≤ 200 items, new processes ≤ 100 steps; `bpmn` a `.bpmn` workspace
  path, `promoteLocal.file` a `catalog/**/*.c4v` path; a batch 1-50 operations.
- **Routes:** `:ref` is an `EditableRef` (`main`, `scenario/*`, `proposal/*`; not tags or commit
  ids). `previewEdits` (keyuser) is stateless and writes nothing; `EditPreview { baseCommit,
  planHash, files: [{ path, change: added|modified|deleted }], changes (ModelDiff), renamedKeys,
  introduced, resolved, names, parents, steps, summaries (one per operation), canSubmit }`.
  `commitEdits` (expert) takes `{ operations, extraChanges?, expectedHead, planHash, message? }`,
  re-plans on the current head and commits only if the re-plan's `planHash` (opaque, `PlanHash`)
  equals the previewed one, else `ref_changed` with `EditsChangedDetails { preview }`; it answers
  `CommitEditsResponse { ref, commit, parent }`. `PreviewEditsRequest` and `CommitEditsRequest`
  take `extraChanges` (a `FileChangesShape` of generated files, the template `.bpmn` of "Neuer
  Prozess"): planned with the operations, so the `planHash` covers them, and every path
  they name authorized as a planned one (ADR-0022); on a proposal ref stored as `extraPaths`. The origin (`form`, or `review` for `mapLocal` and
  `promoteLocal`) is set by the server, never sent. KeyUsers' "Vorschlag senden" is `createProposal`
  with `CreateOperationsProposalRequest` (`source: "operations"`, see Proposals).
- A malformed operation is `bad_request` like every schema failure; `invalid_edit` (422,
  `InvalidEditDetails { index, reason, params }`) is a planner's `EditFailure`.

A new proposal, from operations or from a change set, accepts an optional UUID `requestId`. For one author, resending the same body
returns the existing proposal. Concurrent requests with the same ID wait for the first request
to finish. Reusing the ID with a different body returns `409 conflict`. An interrupted write
whose reservation still needs recovery can also return `409 conflict`.
