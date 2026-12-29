# Public API

Everything is exported from `src/index.ts`; `test/index.test.ts` pins the runtime exports, so a
change there is deliberate and updates this section.

- **Interview process descriptions** (`process-description.ts`,
  `validate-process-description.ts`): `ProcessDescription` and its readonly lane/node/flow/branch,
  task-link, open-point and issue types describe one process/pool. Node kinds are `noneStart`,
  `noneEnd`, `task`, `xorSplit`, `xorJoin`, `parallelSplit`, `parallelJoin`, `loopJoin`,
  `loopSplit`; one start, one or more ends. Every node names a lane;
  lanes name a `RoleKey` of any department (another department's existing role is referenced
  read-only, ADR-0017 update 2026-11-11) or exactly `department` as the unknown-role
  fallback (one lane per performer). Tasks keep optional `system`, `reads`, `writes`, explicit `manual`
  and `via` interface keys in `links` metadata for the DSL, never BPMN extensions/data objects.
  `manual` is never inferred from an absent system and follows existing `LinkStep` semantics
  without new combination constraints combines `AddProcess` with `LinkStep` as needed. This validator has no workspace context:
  role/catalog existence, supported system kinds and authorization are the responsibility.
  `validateProcessDescription` returns sorted `{ reason, path }` issues, never findings or prose;
  no new `C4V-*` code. Its typed input has already passed shape decoding (the strict
  `ProcessDescriptionSchema` in `api-contract`). `PROCESS_DESCRIPTION_ISSUE_REASONS` pins reasons.
  IDs are unique across process/pool/lanes/nodes/flows: `isProcessDescriptionId` uses the nonreserved ASCII DSL/XML subset, case-sensitive, at most 100 characters.
  `isProcessDescriptionText` checks nonblank XML 1.0 characters and rejects lone surrogates;
  names/branch labels are one line without Cc/Zl/Zp controls, matching existing operation names,
  and at most 200 UTF-16 units. Only open-point statements opt into multiline text (TAB/LF/CR).
  This check does not escape XML.
  XOR splits have 2–3 uniquely named flow branches; an actual join must refer back to its split,
  with matching `pairedJoin` and one incoming edge per branch. Only a terminal choice omits
  `pairedJoin`: its branches end separately. Mixed early-end/rejoin, implicit merges/forks,
  shared joins and cross-branch paths are refused, never flattened. Parallel splits have 2–3
  unlabelled branches and are always paired with their own `parallelJoin` (a XOR split never
  pairs with a parallel join, nor the reverse). A loop is a `loopJoin` (two incoming flows: from
  before the loop and the repeat flow) naming its `loopSplit`, which names the join back and has
  a labelled `repeat` flow to it and a labelled `exit` flow onwards; the repeat flow is the only
  cycle the validator accepts, the repeated part has at least one node and no end. Maximum nesting
  is two active blocks of any kind (outer plus one nested, `nestingDepth`); many sequential
  blocks remain valid. Bounds in
  `PROCESS_DESCRIPTION_LIMITS`: 1–100 tasks, 1–32 lanes, 256 nodes, 384 flows, 32 references per
  reads/writes/via list, 32 open points with 2,000-unit statements; reference keys at most 256 units.
  Existing reference keys use `parseElementKey` namespace/path syntax and that overall bound,
  independently of generated XML ids: a catalog/role key segment over 100 characters stays valid.
  Graph validation uses bounded graph traversals, not enumeration of execution paths.
  `ProcessOpenPoint` preserves an unsupported statement with a closed
  `PROCESS_OPEN_POINT_REASONS` reason for later clarification; it never substitutes invented
  nodes. There is no XML, process trigger, inclusive/event-based gateway, other event or
  multi-pool input. XML/DI
  generation and DSL-linked draft operations live elsewhere. ADR-0030's post-join writer
  approximation remains; this structural subset does not eliminate it.
- **Keys** (`keys.ts`): `ElementKey<N>` = `` `${N}:${string}` `` with aliases `OrgKey`,
  `LandscapeKey` (namespace `element`), `DataKey`, `InterfaceKey`, `CapabilityKey`, `ProcessKey`,
  `RoleKey`, `MeasureKey`, `ReportKey`, `FieldKey` (spec 1.1; a field's key is per object,
  `field:<object>.<field>`, ADR-0040), `SchemaKey` (spec 1.2, ADR-0042: id paths
  `schema:<schema>`, `schema:<schema>.<table>`, `schema:<schema>.<table>.<column>`),
  `ValueStreamKey` and `StageKey` (spec 1.3, ADR-0043: `valueStream:<id>`,
  `stage:<stream>.<stage>`), `DocumentKey` (spec 1.6, ADR-0049: `document:<department>.<id>`, in the
  catalog `document:<id>`). `elementKey(ns, ...path)` throws on invalid input;
  `parseElementKey(s)` returns `undefined` instead (safe for URLs); `isElementKey(v, ns?)`; `compareElementKeys` (code-unit
  order = namespace, then segment by segment, a parent directly before its parts); `compareStrings`
  (code-unit order of plain strings, the one comparator every package that depends on the model uses,
  never `localeCompare` and never a copy). Only the generic
  syntax is checked (DSL identifiers joined by `.`), not the depth per namespace.
- **Elements** (`types/`): one type per DSL construct, discriminated by `kind`, grouped by
  namespace: `OrgElement` (`Company`, `LegalEntity`, `Site`, `Department`), `LandscapeElement`
  (`Actor`, `System`, `Module`, `Container`, `Component`, `Zone`, `Asset`), `DataElement`
  (`MasterData`, `AttributeGroup`, `TransactionData`), `Interface`, `Capability`, `Process` (with
  `ProcessLane`, `ProcessStep`), `Role`, `Measure` (a KPI of a department block, spec 1.1; its
  data links: `from?` (a field key or a transactionData/masterData key; a text naming
  nothing stays `data:<text>`), `aggregation?` (`MeasureAggregation`), `time?` (a `DataPath`)
  and `overTime?` (`OverTimeAggregation`); its field paths: `by` (`DataPath[]`), `where`
  (`MeasureFilter[]`: `path`, `operator` `in`/`notIn` (`FilterOperator`), `values` as written)
  and `unitPath?` (a `DataPath`, beside the literal `unit?`). A `DataPath` is the field keys of
  a field path from the start field to the end field, one per `->` hop, never empty; a line's
  header segment is left out, so `<line>.<header> -> <field>` and `<header>.<field>` are one
  path; a segment naming nothing stays `field:<text>`); its `formula?` (`MeasureFormula`:
  `{ number }` as written, `{ measure }` a measure key, or `{ operands, operators }`, one
  precedence level per operation, `FormulaOperator` `+ - * /`; an operand naming nothing stays
  `measure:<text>`; the diff follows renames through its operands, `formula` is in
  `REFERENCE_FIELD_NAMES`),
  `Report` (a report of a department block: `system`, `measures`, `recipients` as
  `PerformerKey`s, `trigger`, `aliases`; spec 1.1), `DataField` (kind `field`, namespace `field`,
  never a `DataElement`: a field of a masterData or transactionData with its object as `parent`,
  the explicit group that holds it as `group`, absent at object level and in transaction data,
  `aliases`, `caveats`; its attributes `type?` (`FieldType`), `keyField` (the `key`
  flag), `unit?` (a literal) or `unitField?` (a field of the same record or of its header),
  `values` (the code list, `FieldValue`: `code`, `label?`) and `references?` (a masterData or
  transactionData key); spec 1.1). `MasterData` and `TransactionData` carry `aliases` and
  `caveats` too. `TransactionData` carries its structure: `grain?` (the label),
  `partOf?` (the header, a transactionData key; C4V-MD-007 on a cycle) and `snapshot?`
  (`SnapshotKind`). `PhysicalElement` (namespace `schema`, spec 1.2): `PhysicalSchema`
  (kind `schema`: `system?` (a system or container key), `database?`, `landing?`
  (`SchemaLanding`: `database`, `schema`), `dialect?` (`SqlDialect`, the declared override),
  `caveats`),
  `PhysicalTable` (kind `table`, its schema as `parent`; `holds` (data keys) and `holdsOrg`
  (`OrgDimension`s)) and `PhysicalColumn` (kind `column`, its table as `parent`;
  `keyColumn`, `datatype?`, `maps?` (a `DataPath`, the header segment left out) and `mapsLine?`
  (the line a path is written from through its header); `references?` (a `schema` key),
  `surrogate` and `history?` (`HistoryRole`), and on the table `tableKind?` (`TableKind`);
  on the table `loadsFrom` (`schema` keys, in source order), `dbt?` and `caveats`, on the column
  `caveats`); `name` is the physical name. `OrgDimension` (`site` | `legalEntity`),
  `HISTORY_ROLES` (`from`, `to`, `current`), `TABLE_KINDS` (`date`) and `TABLE_ROLES` (`source`,
  `fact`, `dimension`, `dwh`; `TableRole`) live in `types/values.ts`.
  A `ProcessStep` names the process that describes it in full as `calls` (spec 1.5, ADR-0048;
  optional, any department's, may dangle after a C4V-REF finding).
  `ValueStream` (kind `valueStream`, catalog only) and `Stage` (kind `stage`, its stream as
  `parent`, `order` its position in the written order, 0 first: the stage order) live in
  `types/value-stream.ts` (spec 1.3, ADR-0043); a `Process` names its places as `stages`
  (stage keys) and its hand-offs as `triggers` and `notTriggers` (process keys), each in
  written order with duplicates kept; one stage per stream, predecessors and hints are derived
  (#229). `processHandOffs(model)` (`analysis/process-handoffs.ts`) derives them per process: its
  `places` (the first stage per stream), `followUps`, `predecessors` (by key), `declined` and the
  hand-off `hints` (spec §13, at most `MAX_HAND_OFF_HINTS` = 64 each, with the data behind each);
  `handOffHintsOnStream(handOffs, process, stream)` selects hints whose reader is at the same
  or a later stage on that stream. The hand-offs are derived once per model (a `WeakMap`; callers
  share the result and never change it).
  `processCallers(model)` (`analysis/process-calls.ts`, spec 1.5, ADR-0048) derives "used by" per
  process: its `ProcessCaller`s (`process`, `department`, `step`, `name`), by process key and step
  id; no self call and no archived process's own calls, while an archived target keeps its active
  callers. A direct call answers the hint between two processes in either direction and keeps
  C4V-VS-006 silent for a process that a placed one calls (`placedThroughCaller`, not exported,
  shared with the maturity score). Deleting a process breaks archived callers too, so a delete
  reads the raw `calls` of every process, not this list. `processesOnCallLoops(model, without?)`
  (`rules/pr/pr-010.ts`) is the set of processes C4V-PR-010 names, `without` the calls of some steps
  of one process (`StepsWithoutCalls`).
  `ModelDocument` (kind `document`, `types/document.ts`, spec 1.6, ADR-0049): `department?` (absent in the
  catalog), `documentKind?` (`DEPARTMENT_DOCUMENT_KINDS`, `CATALOG_DOCUMENT_KINDS`), `file?` (from the
  workspace root), `content?` (the text's content id, set by the compile with `withDocumentContents`) and
  `describes` (`DocumentTarget { target, step? }`, each once, as written). A target may name an element
  `describes` does not accept there: `describedTarget(model, document, line)` gives the element it relates
  or `undefined`, and `documentsByElement(model)` the documents of each process, system, module and
  interface (`analysis/documents.ts`). Never read `describes` without one of the two.
  Who is told about missing work instructions (`analysis/work-instructions.ts`, spec 1.7, ADR-0050):
  `CompanyModel.workInstructionWarnings?` holds the valid choices of `c4visual.json` (`INSTRUCTION_WARNINGS`:
  `automatic`, `always`, `never`; departments by `org:<id>`). `instructionWarningsOf(model, department?)` is what
  applies, `ownInstructionWarnings` a department's own choice or `undefined`.
  `processesWithoutInstruction(model)` lists the active processes on a stage without an instruction **whatever
  the setting says**, for a page that always says so; C4V-DOC-006 keeps those whose department is told.
  `documentFacts(model, sequences, document)` (`analysis/document-facts.ts`, ADR-0049 §7) lists what a text rests
  on: `DocumentTargetFacts { target, step?, parts }` per `describes` line, each `DocumentFactPart { step?, facts }`
  a step (all of them for a whole process) or the element, each `DocumentFact { fact, key?, name }` of
  `DOCUMENT_FACT_KINDS`. `sameFacts(before, after, renamed)` compares two parts by keys, not by display names,
  where a fact has a key. `documentChanges(model, sequences, document, basis, later)` tells what of a stored basis is
  different now, `DocumentTargetChange` per line with `changed`, `added` and `gone` parts (#571).
  `documentPerformers(model, sequences, document)` are the roles that perform what a document describes.
  `documentKindsAt(department)` are the `kind` values that fit a department's document, with `undefined` the catalog's.
  `affectedDocuments(before, after, { renamedKeys, base })` (`analysis/affected-documents.ts`, #574) lists the documents a
  change touches with their reasons (`added`, `removed`, `text`, `base-text`, `facts`, `element`) and the active processes
  whose facts changed with `instructionMissing` and their test cases; how far each document is, only the server knows.
  `documentsOfSystemSteps(model, key)` gives the documents of the steps that run in a system or a module.
  `testCaseCoverage(model, process, { sequence, branches })` (`analysis/test-case-coverage.ts`, #578) lists the steps no
  `test_case` describes in step order, each with the innermost branch it stands on, the test cases for the process as a whole
  (`wholeProcess`; they count for no step) and the branches without a step of their own (`uncheckedBranches`). `branches`
  (`ProcessBranches`) comes from `processBranches` in `bpmn`, since the compile keeps no labels of gateways and flows;
  `branchesKnown` is `false` when a drawn process comes without them. `processSteps(process, sequence)` lists its steps, declared or only drawn.
  `valueStreamsInOrder` gives the streams by file path and position with their stages by `order`,
  `isCoreProcess` the hints' notion of core (`category core` or none).
  `isArchivedProcess(model, process)` (`portfolio.ts`): its `lifecycle` is `end_of_life`
  (ADR-0009 update 2026-12-06); `activeProcesses(model)` the others. `processHandOffs`, the
  value-stream rules, C4V-PR-003 and the views' process list, map and matrix see only the active
  ones; an archived process's `processHandOffs` entry is empty.
  `valueStreamMaturity(model, key, context?)` and `valueStreamMaturities(model, context?, options?)`
  (`analysis/value-stream-maturity.ts`, #396) score a value stream from 1.0 to 10.0 with its
  `MATURITY_DIMENSIONS` (weights, criteria), `MATURITY_LOSS_REASONS` and at most
  `MAX_MATURITY_LOSSES` losses per dimension ([Value stream maturity](value-stream-maturity.md)).
  `maturityWeightPercent(dimensions, dimension)` is a dimension's share of the weights present.
  The value stream targets (spec 1.4, `analysis/value-stream-targets.ts`): `stageTarget(stream,
  stage)` (a stage's own `expects` or its stream's, the `avoids` and guidelines of both),
  `declaresTarget`, `valueStreamHasTarget` and `targetFit(model, target, system)` (`avoided`,
  `outside`, `local`, `expected`, `free`); `ValueStream` and `Stage` carry `expectsCategories`,
  `expectsSystems`, `avoidsCategories`, `avoidsSystems` and `guidelines` (`ValueStreamTarget`; the
  plural `guidelines` and the split lists are the exceptions to "field names follow the DSL
  keywords").
  `ModelElement` is the union; `ElementOfKind<K>`,
  `ElementOfNamespace<N>` and `KIND_NAMESPACE` (spec §4 as data) relate kinds and namespaces.
  - Every element has `kind`, `key`, `id` (last path segment), `name`, the common attributes
    (`description`, `tags`, `url`, `properties`) and `provenance`.
  - References are keys, never object links. Parts point up with `parent` (no child lists):
    module/container → system, component → container, attribute group → master data, field →
    its object (never its group), nested capability → capability, table → schema, column →
    table, stage → value stream. Unkeyed records are embedded in source order:
    `System.relationships`, `Process.lanes`, `Process.steps`.
  - Lists are always present (possibly empty); absent scalars are omitted, never `null`.
  - Field names follow the DSL keywords, except `leadingSystems` (`leading`; an array, so
    C4V-MD-001/002 can see zero or several), `businessKey` (`key`), `assetKind` (`kind`),
    `bpmnFile` (`bpmn`, resolved to a workspace path), `performer` (step/lane `role`, `actor`,
    `department`), the relationship `label` and a measure's `targetValue` (`target`, free text;
    `target` is an interface's endpoint reference in the diff), `caveats` (`caveat`),
    `questions` (`question`), a field's `keyField` (`key`, a flag: `key` is the element key),
    `unitField` (a field's `unit` that names a field of the record) and `values` (`value`).
  - A `MasterData` without groups is its own implicit group: its `GroupFields`.
  - The builder (`dsl`) applies defaults: `System.level` (`defaultSystemLevel`), `Asset.level`
    (`defaultAssetLevel`), the owner of `local` elements. The engine fills `ProcessStep.name` of
    BPMN processes from the flow-node names when the DSL gives none (the DSL name wins), and
    `Measure.time` with its fact's only date field (a path of one field) when the DSL gives
    none (`withMeasureTimes`, after the merge: the fact may be in another file).
- **Dialects** (`dialect.ts`, spec 1.2, ADR-0042 §9): `DIALECT_ALIASES` (the alias table,
  in the order tried), `dialectOfTechnology(technology)` (case-insensitive, at a word start, the
  first alias that matches), `schemaDialect(model, schema)` (the declared `dialect`, else the
  technology of the container `system` names; a system has none), `foldIdentifier(name,
  dialect)` (the comparison form: as written on PostgreSQL, else upper case) and
  `quoteIdentifier(name, dialect)` (as written when plain in the dialect's folded case and no
  common reserved word, else quoted per dialect; `undefined` without a dialect: no SQL text) and
  `trueLiteral(dialect)` (what `history current` is compared with: `1` on SQL Server, Oracle and
  DB2, `TRUE` elsewhere; `undefined` without a dialect).
- **Schema mappings** (`schema-mappings.ts`, spec 1.2, ADR-0042 §2, §5):
  `canonicalMapping(model, path)` (a mapping's identity and canonical form: a trailing hop to the
  single key field of the object the last hop reaches is dropped, repeatedly; the header segment
  is already out of a `DataPath`), `isCanonicalMapping(model, column)` (no `mapsLine`, nothing
  dropped), `tableColumns(model, table)`, `tableHeldObjects(model, table)` (the objects a `maps`
  path may start at: each `holds` target's object and the `partOf` ancestors of held transaction
  data; C4V-SRC-001 and C4V-SRC-002), `tableHeldGroups(model, table)` (an object's key group, a group itself, the
  group of each mapped field's canonical end) and `orgCodeColumn(model, table)` (the single column
  that is a key, not `surrogate` and maps nothing, of a table that `holds site | legalEntity`; a
  mapped key column does not compete; none for no or several such columns, ADR-0042 §5); `isDateDatatype(datatype)`
  (a type name, before `(` or a blank and ignoring case, `date`, `smalldatetime` or starting with
  `datetime` or `timestamp`) and `dateDimensionColumn(model, table)` (in a `kind date` table its
  dated key column, or beside a surrogate key the one dated column that maps and references
  nothing; ADR-0042 §6). An index per model in a `WeakMap` (models are never changed).
- **Table roles** (`table-roles.ts`, spec 1.2, ADR-0042 §2, §7):
  `tableDirectLoadSources(model, table)` (its `loadsFrom` tables without itself, each once, by
  key), `tableLoadSources(model, table)` (the same read transitively, a queue and no recursion),
  `tableSystem(model, table)` (its schema's system at system level, `undefined` when it does not
  resolve), `isDwhTable(model, table)` (it loads from a table; or it loads from none, no table
  loads from it, its schema has no `landing` and another table of its system loads) and
  `tableRole(model, table)` (`source` unless a DWH table; then `fact` with transaction data,
  `dimension` with master data, an org dimension or `kind date`, else `dwh`): the roles the physical model
  and the exports read; `dwhSystems(model)` (the systems that hold a DWH table, a container
  rolled up, by key: the dbt export's targets in the CLI's error and the web's picker).
  An index per model in a `WeakMap`.
- **Measure data** (`measure-data.ts`, spec 1.1): `measureField`, `measureObject` (the
  object of `from`: a field's parent or the object itself), `measureFact` (that object when it is
  transactionData), `withMeasureTimes(model)` (the default `time`, from the object's own
  `date`/`datetime` fields; a header's do not count for its lines; `model`
  itself when nothing changes), `DATE_FIELD_TYPES`, `NUMERIC_FIELD_TYPES` (what C4V-KPI-003
  accepts). The workspace's fiscal year: `CompanyModel.fiscalYearStart?` (month 1–12 from
  `c4visual.json`), `fiscalYearStartMonth(value)` (a whole JSON number 1–12, else `undefined`),
  `fiscalYearStartOf(model)` (else `DEFAULT_FISCAL_YEAR_START`, January).
- **Field paths** (`field-paths.ts`, spec 1.1, ADR-0040 §4): the reachability helper of
  C4V-KPI-004 and `semanticModel`. `fieldPathReach(model, path)` (`FieldPathReach`: the path's `fields`,
  `start` (the start field's object), `end` (the last field) and the `objects` it reaches, each
  field's object and its `references` target, each once; `undefined` when a segment names no
  field or the path is empty), `ancestorsOf(model, object, limit?)` (the object, then its
  `partOf` headers; a cycle ends the chain, `limit` caps its length), `pathStartsAt(model, path, object)` (starts at the object or
  an ancestor), `measurePaths(measure)` (`MeasurePath[]`: every path with its `keyword`, `time`,
  `by`, `where`, `unit`, in statement order), `fieldPathText(path)` and
  `measureFilterText(filter)` (a path and a filter as the DSL writes them, the header form as
  `<header>.<field>`).
- **Formulas** (`formula.ts`, spec 1.1): `formulaOperands(formula)` (the measure keys in
  source order, each once) and `formulaText(formula, operandText?)` (the DSL text with ids, or
  with a planner's text per operand; parentheses where needed:
  `(umsatz - nettoumsatz) / umsatz * 100`); both loop over an explicit stack.
  `isMeasureFormula(value, maxParts)` tells whether an unknown value is a formula that
  `formulaText` writes and the DSL reads back as the same data (numbers as written, `measure:<id>`
  operands, operations of one precedence level with two or more operands, at most
  `FORMULA_MAX_DEPTH` = 32 deep), the check of api-contract's schema and the planner.
- **`MEASURE_FIELDS`** (`edit.ts`) is `setMeasureField`'s closed list, append only: the business
  statements, then the data links `MEASURE_DATA_LINK_FIELDS` (`from`, `aggregation`,
  `time`, `overTime`, `by`, `where`, `formula`), which the interview never drafts.
- **`SCHEMA_FIELDS`, `TABLE_FIELDS`, `COLUMN_FIELDS`** (`edit.ts`, ADR-0022 update
  2026-11-29) are the closed lists of `setSchemaField` (`database`, `landing`, `dialect`,
  `caveats`), `setTableField` (`holds`, `loadsFrom`, `dbt`, `kind`, `caveats`) and
  `setColumnField` (`key`, `datatype`, `maps`, `references`, `surrogate`, `history`, `caveats`),
  append only. The six schema operations (`addSchema`, `addTable` carrying its `NewColumn`s,
  `addColumn` and the three field setters) are catalog operations (`CATALOG_OPERATION_KINDS`),
  so the interview never drafts them; `clearsCatalogValue` is `true` for a setter with `null`,
  an empty list or a flag set to `false`.
- **Value stream operations** (`edit.ts`, ADR-0043, ADR-0022 update 2026-12-05):
  `AddValueStream` (with `NewStage`s), `AddStage` are catalog operations
  (`CATALOG_OPERATION_KINDS`); `SetProcessStage`, `AddFollowUp`, `RemoveFollowUp`,
  `DeclineHandOff` are department operations, listed in `HAND_OFF_OPERATION_KINDS`,
  which the interview drafts for its own department's processes
  (ADR-0017 update 2026-12-06).
- **Value sets** (`types/values.ts`): open sets are `string` with `KNOWN_SYSTEM_CATEGORIES`,
  `KNOWN_INTERFACE_PROTOCOLS`, `KNOWN_DATA_FORMATS`; closed sets are unions (`AssetKind`,
  `ProcessCategory`, `Trigger`, `MeasureDirection`, `MeasureAggregation`, `OverTimeAggregation`,
  `FilterOperator`, `FieldType`, `SnapshotKind`, `SqlDialect`, `IsaLevel`) with `ASSET_KINDS`,
  `PROCESS_CATEGORIES`, `TRIGGER_KINDS`, `MEASURE_DIRECTIONS`, `MEASURE_AGGREGATIONS`,
  `OVER_TIME_AGGREGATIONS`, `FILTER_OPERATORS`,
  `FIELD_TYPES`, `SNAPSHOT_KINDS`, `SQL_DIALECTS`, `ISA_LEVELS`. These lists are the one
  source for the DSL's C4V-VAL-001 check, its builder and its completion.
- **Provenance** (`source.ts`): `file`, `range`, `selectionRange` (the identifier), `department`
  (absent = catalog) and `local`. Positions are LSP-style: zero-based line, UTF-16 character.
  `selectionOf(provenance)` is the `source` of a diagnostic about the element.
  `isProvenance(key, value)` tells a provenance (a `provenance` field holding `file` and `range`)
  from data named so, such as `properties { provenance "digital" }`: the semantic diff, MCP's
  `compact` and the comment fingerprint leave out only the former (#441).
  `compareSourceLocations(a, b)` orders two locations by file (code-unit order), then range: the
  declared order (packages/views' capability map).
- **Diagnostic** (`diagnostic.ts`): `{ code, severity, params, target?, source? }`, no message
  text. `source` is absent only for workspace-level findings (no `company` at all).
  `compareDiagnostics` is the one sort order for rule and engine output.
- **Diagnostics delta** (`diagnostics-delta.ts`): `diagnosticsDelta(before, after, { renamedKeys?,
  movedPaths? })` → `DiagnosticsDelta { introduced, resolved }`, the one answer to "what does this
  change do to the findings" (browser preview, server gate, review, form preview, push
  validation, `validate_dsl`). Findings are multisets compared by code, severity, target, params
  (in key order) and file, never by range or by a hint param. `HINT_PARAMS` (exported, sorted)
  lists them: `manualInterfaces` (C4V-PR-003: the manual interfaces documenting a Medienbruch, so
  documenting a handover neither resolves nor introduces the finding), `named` (C4V-REF-002: the
  key of the declaration a wrong-kind reference names; also C4V-REF-001 of a document that describes
  another department's process, spec 1.6), `prefix` (C4V-REF-001: the
  key the longest resolving prefix of an unknown dot path names, which an added or removed
  element shifts) and `suggestion` (which a rename or an added element shifts); messages never
  interpolate a hint param. The cycle findings (C4V-ORG-001, C4V-MD-007, C4V-KPI-005,
  C4V-PR-010, C4V-SRC-006: every finding with a param `cycle`) are compared without their `cycle`: the path shown
  changes with the rest of the component and with renames, the finding stays (ADR-0021 update
  2026-12-02). The `before`
  findings are first mapped through `RenamedKeys` (old → new key, every renamed key listed, parts
  included; one step, so swaps work) on the target and on every param value or list item that
  is a renamed key (a sorted list is sorted again; the hint param `named` too), on the
  `reference` text of a finding whose
  `prefix` a rename renames (`renamedReference`, `erp.fehlt` → `sap.fehlt`; only when old
  and new key have the same number of segments, so a promote or map, which leave unresolved
  references as written, maps nothing), and through `MovedPaths` (old → new path)
  on the source file and on param values naming the file. A finding that concerns a renamed
  key (its target, or a param value or list item, is a key the change renames to) is compared
  without its file on both sides, so a promote (spec §14 step 6), which moves the declaration to
  a catalog file, keeps the element's own findings inherited, errors too. A finding whose
  `named` is a key the change renames to (a C4V-REF-002 on a renamed, promoted or mapped
  declaration) is compared by that key instead of its `reference` text, on both sides
  (`identityOf`): the change rewrites the text (`erp.kopf` → `erp_stamm.kopf`;
  a promote's `einkauf.liste` → `liste`; a map's → `kunde`, the target), which the delta cannot
  derive from the keys, and the wrong-kind reference stays the same finding. `introduced` holds the objects of `after`, `resolved` the unmapped
  objects of `before`, both sorted with `compareDiagnostics`; among findings equal but for their
  range the earliest are matched first, so the result is independent of input order.
  `introducesErrors(delta)` is the "no new errors" gate (ADR-0021). `movedPathsOf(changes,
  before)` derives `MovedPaths` from a `FileChangeSet` (structurally ADR-0021's `FileChanges`
  `{ upsert: [{ path, content }], delete: [path] }`) and the base `FileSet`: a deleted path pairs
  with a new (not overwritten) path of identical content, equal contents in path order.
- **Genuine renames** (`renamed-keys.ts`): `renamedKeysProblem(before, after, renamedKeys)`
  → `RenamedKeyProblem { from, to, check } | undefined`, the check that a `RenamedKeys` map holds
  only real renames from model `before` to model `after` (ADR-0021: keys come from the planners
  and the rename refactoring), so a map nobody planned cannot make a new finding look inherited.
  A pair holds when `from` is declared before and not after, `to` after and not before, both of
  one namespace and element kind, no other pair renames to the same `to`, and a part (`ns:a.b`)
  follows its path owner (`ns:a`, when declared on that side): the owner renamed too means `to`
  lies under the owner's new key (the last segment may change: two F2 renames composed, `erp.x →
  sap.y`), otherwise `to` keeps `from`'s owner (none on
  both sides for top-level and department-scoped elements). `RENAMED_KEY_CHECKS`
  (`RenamedKeyCheck`, in check order): `from-not-declared`, `from-still-declared`,
  `to-not-declared`, `to-declared-before`, `kind-changed`, `not-injective`,
  `owner-not-followed`. The first failing pair by `from` (code-unit order) is returned. The F2
  rename (parts included) and `promoteLocal` pass; `mapLocal` (onto an existing key) and a swap
  do not, so callers run it on client-supplied maps (the server's editor saves and proposal
  writes, and the review/merge gate's `renamedKeysOf` on a client's composed trailer
  chain); a planner's pairs only as owner context there, never refused.
- **Renamed-key trailers** (`renamed-keys.ts`, here so the
  server and the CLI's `diff` read them alike): `RENAMED_KEY_TRAILER` (`C4visual-Renamed-Key`,
  one `<from> -> <to>` per renamed key on a commit the app writes, ADR-0021).
  `renamedKeysOf(commits: RenameCommit[], input, output) → RenamedKeys` composes the trailer
  values of a run of commits (`GitWorkspace.trailersBetween`, oldest first; `RenameCommit {
  values, planned }`) from the model `input` to the model `output`: `a -> b` then `b -> c` is
  `a -> c`, a key renamed back is left out, and a chain with a commit that was not `planned`
  (a client named its renamed keys) counts only when `renamedKeysProblem` accepts it; a planned
  chain maps when `from` is gone and `to` declared after. A map (a planned pair onto a key some
  element has at that commit: a `mapLocal`) renames nothing: its target keeps its own chain (a
  later rename of the target still counts), and the map is neither owner context nor a competitor
  in the injectivity check; the mapped chain then moves with its target and maps when only planned
  commits moved it or the target's own chain maps onto the same key.
  `composeRenames(backward, forward, before, after, mergeBase)`: the renames between two diverged
  sides of a merge base (each `before` key back to its merge-base key, then forward), only the
  pairs `diff` applies (old key in `before`, new key in `after`, as `diff` applies them below),
  sorted by the old key. A backward pair whose `before` key `mergeBase` declares is a map and is
  never undone, and of several backward pairs onto one `before` key (a local mapped onto `erp`,
  then `erp` renamed to `sap`) only the one whose merge-base element is as `local` as the `before`
  one is undone (none when that singles out none). Histories that converge on one key (one side `a → x`, the other `b → x`, or chains
  that meet) give `x → a` and `b → x` in both directions, so neither element reads as added.
- **Models** (`model.ts`): `CompanyModel { elements }` indexes elements by key, typed per
  namespace (`elements["data:x"]` is `DataElement | undefined`). Keys may dangle after REF
  errors, so handle `undefined`. Iterate with `allElements` or `elementsOfKind(model, ...kinds)`
  (both sorted by key); `Object.values(model.elements)` is typed `any[]`. `PartialModel { file,
  elements, contributions }` is one file before the merge: source order, duplicates allowed,
  nameless department blocks as `DepartmentContribution`. `FileSet = ReadonlyMap<string, string>`
  (POSIX path → content), structurally the same type as in `workspace`.
- **Texts of documents** (`document-files.ts`, `content-id.ts`, ADR-0049): `isDocumentPath(path)` (`.md`
  below `catalog/` or `departments/<id>/`), `DocumentFile { path, id, unreadable? }`,
  `storedText(text)` (no byte order mark, LF), `documentFileOf(path, storedText)`, `contentIdOf(storedText)` (git's blob id, SHA-1 written out),
  `MAX_DOCUMENT_BYTES` (1 MiB). `documentList(files)` is what a compile takes: sorted, each path once,
  names the server refuses marked `name` anew on every call (`DOCUMENT_PROBLEMS`: such a text is read all the same, `id` tells).
  `sameDocumentList(a, b)`: a compile sees no difference. `encodeUtf8(text)` are a text's UTF-8 bytes, `textBytes(text)` is its UTF-8 length,
  `caseSpellings(paths)` judges many paths for case twins in one pass.
- **A new document** (`new-document.ts`): `newDocumentPlace(document, taken, locale)` gives its id, key and file. The
  folder follows the workspace's `defaultLocale` (German without one), never the person's language; the writing page
  and the Word import both call it. `takenByDocuments(models, paths, proposed)` collects what is not free;
  `documentKey(department, id)` builds the key. It only decides where new documents go.
- **Paths** (`paths.ts`): `isSafeRelativePath(path)` = a normalized relative POSIX path that stays
  inside: at most `MAX_PATH_LENGTH` (512) characters, no leading `/`, no `\`, no `:` (drive
  letters), no control characters, no empty, `.` or `..` segment (also the zip-slip check).
  `isSafeWorkspacePath(path)` additionally rejects every segment git treats as `.git` (git's
  core.protectNTFS and core.protectHFS): `.git` in any letter case, with trailing spaces or
  dots (`.git `, `.git.`), the NTFS short name `git~1`, and `.git` with HFS+-ignorable code points
  (U+200C-U+200F, U+202A-U+202E, U+206A-U+206F, U+FEFF) anywhere in it; `.github`, `.gitkeep` and
  `git~2` stay allowed. It is the rule for a path written into the repository (upload workspace
  files, `checkFileChanges`, the `validate_dsl` overlay, the MCP `get_file` and `propose_change`
  paths, the server's `authorizeChange` after normalizing).
  `isSafeRelativePath` alone is for paths that are only listed (an upload's ignored `.git/HEAD`).
  **Write-side rules**, beside `isSafeWorkspacePath` and never part of it:
  `isPortableWorkspacePath(path)` = every segment a name Windows can check out
  (`isPortablePathSegment`): no device name (`con`, `prn`, `aux`, `nul`, `com1`-`com9`,
  `lpt1`-`lpt9`, `conin$`, `conout$` in any letter case, alone or before spaces and a `.`:
  `aux.c4v`, `COM1.bpmn`; `auxiliary`, `aux-2.bpmn` and `com10` are ordinary names), none of
  `< > " | ? *`, no dot or space at its end: what Git for Windows refuses at checkout
  (`error: invalid path`, which empties the working tree of every clone there); and at most
  `MAX_PATH_SEGMENT_BYTES` (255) UTF-8 bytes per name, the limit of ext4, XFS, APFS and (in UTF-16
  units) NTFS, past which no clone checks the file out.
  `findCaseTwin(written, tree)` = the first written path that equals another path of the
  resulting tree, or one of its folders, but for letter case (the NFC form with `ẞ` lowered to
  `ß`, upper-cased, then lower-cased: `ſ`/`s`, `ı`/`i`, `µ`/`μ`, `ς`/`σ` are one name on NTFS and
  APFS, and `Straße`, `STRAẞE`, `STRASSE` one name as APFS folds them),
  with that twin: `catalog/Actors.c4v` beside `catalog/actors.c4v`, `departments/Sales/…` beside
  `departments/sales/…`; Windows and macOS check out one of the two. `caseFoldedPath(path)` is that
  comparison, exported for callers that derive a new path (the web app's
  `newDiagramPath`, the engine's `draftDiagramPath`). Both judge only what a change
  **writes** (the upserts of `checkFileChanges`, an upload's workspace files, the added and
  modified paths of a push, the editor's new path, the server's commits): reads, deletes and the
  source of a move stay allowed, so a file that already has such a name can be read and moved
  away, and twins a repository already has are refused only once a change writes one of them. An
  id that becomes a folder or a file name is checked with `isPortablePathSegment`
  (`ensureDepartment`: `departments/<id>/`; a process's diagram file gets `<id>-2.bpmn`).
  `findMergeCaseTwin(merged, ours, theirs)` uses the same folded prefixes to refuse a spelling
  pair not already coexisting in either parent. Parent membership is tracked per prefix
  spelling, including folders: four classes bound the scan linearly. Legacy pairs pass; a third
  spelling or a later new pair cannot hide behind them. This is a pure merge check, no new
  compiler diagnostic and no change to the security/safety check.
  Don't re-implement these checks elsewhere; `packages/workspace` (no dependencies) keeps its own
  normalizing boundary check as a second line of defense.
- **DSL reserved words** (`dsl-keywords.ts`): `DSL_RESERVED_WORDS`, compiler-free data for
  structured operation validation. A `dsl` test compares it with the grammar keywords;
  the soft value `manual` remains valid as a value, never as a declaration id. The list stays at
  spec 1.0 (57 words). `SOFT_KEYWORDS_BY_VERSION` beside it (spec §2, ADR-0040) is the one record of
  the words each later spec version adds, `SOFT_KEYWORDS` all of them, sorted: keywords only at a statement start and valid ids everywhere
  else; the dsl grammar's `Id` rule lists exactly them. Words are only added, never moved to the
  reserved words. A released version's words never change (written out once more in the dsl's
  `test/dsl-keywords.test.ts`); `SOFT_KEYWORDS_1_1` is spec 1.1's list. The
  api-contract `Identifier`, the import's `isImportId` and `suggestId` accept them because they
  check `DSL_RESERVED_WORDS` only.
- **`suggestId(name, taken?, prefix = "id")`** (`suggest-id.ts`, ADR-0022), `SUGGESTED_ID_MAX_LENGTH`,
  `TakenIds`: the id a planner gives a new declaration without one (the rules: `packages/dsl`
  CLAUDE.md, which re-exports it for its planners). Here, on `DSL_RESERVED_WORDS`, so the
  server's spreadsheet import (ADR-0032) suggests the same ids without the compiler.
  `transliterate(text)` is its first step on its own (NFKC first, so decomposed umlauts, ligatures
  such as `ﬁ` and fullwidth letters read as their plain letters; umlauts → `ae`, `ß` → `ss`, other
  accents dropped, case and other characters kept): `dsl`'s C4V-SYN-003 suggestion.
  `suggestionCandidates(name, taken?, prefix?)` is the sequence `suggestId` tries, without the
  reserved words (the taken ids, then the free one it returns: `["key_2", "key_3"]` for `Key`
  with `key_2` taken), so an idempotent planner (`addField`, `addMeasure`) finds the id an
  earlier plan suggested.
- **Edit operations** (`edit.ts`, ADR-0022): `EditOperation`, a closed union of plain JSON objects
  discriminated by `op`, one interface per variant (`SetDescription`, `EnsureDepartment`,
  `AddRole`, `UpdateRole`, `AddUsage`, `RemoveUsage`, `AddLocalSystem`, `AddLocalInterface`,
  `AddProcess` with `NewProcessStep`, `RemoveDeclaration`, `LinkStep`, `SetLanePerformer`,
  `RemoveStep`, `SetProcessBpmn`, `MapLocal`, `PromoteLocal`, then
  [ADR-0026](../../../docs/adr/0026-keyuser-maintained-by.md)'s `SetMaintainedBy`
  `{ group, department, maintains }`); `EDIT_OPERATION_KINDS` lists the names
  (`EditOperationKind`) in ADR order, `EditOperationOf<K>` picks a variant. Field rules:
  existing elements by key; a present field is set, a list replaces, `null` removes, an absent
  field stays (`LinkStep.calls`, spec 1.5: the process that describes the step, any
  department's); new declarations take an optional `id` (else the planner suggests one); `bpmn` and
  `file` are workspace paths. `OperationSummary { op, params }` and `EditFailure { reason, params }`
  carry `EditParams` (keys and plain values, no prose; i18n renders them); `EDIT_FAILURE_REASONS`
  (`EditFailureReason`) is the planners' closed list of refusals. `invalid_id` distinguishes
  malformed/reserved new ids from `id_taken`; `name_required` asks for a new step's name.
  `NewProcessStep.id` is optional: explicit DSL identifiers are preserved and unique within the
  new process; omitted ids are suggested without colliding with any explicit id or earlier
  suggestion. A supplied BPMN draft must use those same final ids.
  **Additive:** append variants,
  optional fields and reasons; never rename, remove or change the meaning of one, since proposals
  store operations. A new variant also needs its schema and type test in `api-contract`, a planner
  in `dsl` and an `edit.summary.<op>` message in `i18n`. `WriteDepartmentText` is deliberately
  excluded from `EditOperation`; `InterviewOperation` and `INTERVIEW_OPERATION_KINDS` add only
  that fallback. Existing-field metadata operations append `SetDepartmentPartOf`,
  `SetDepartmentSites`, `SetProcessCategory` and `SetProcessCapabilities`: scalars accept null
  to remove, lists replace (empty clears). Descriptions continue to use `SetDescription`; no
  process trigger, capability creation or process ownership movement is added.
  [ADR-0032](../../../docs/adr/0032-spreadsheet-import.md)'s catalog operations append `AddSystem`
  (`name`, `id?`, `category?`, `vendor?`, `owner?`, `level?` an `IsaLevel`, `sites?`,
  `external?`, `description?`, `url?`, `tags?`) and `AddInterface` (`name`, `id?`, `source`,
  `target`, `bidirectional?`, `protocol?`, `format?`, `trigger?`, `carries?`, `middleware?`,
  `owner?`, `description?`), then `AddMasterData` (`name`, `id?`, `key?` the
  business key, `owner?`) and `AddMasterDataGroup` (`object` a `data:<id>`, `id?` and `name?` of
  a named group, none for the object's implicit group, `leading`, `maintainedBy?`,
  `consumers?`, `attributes?`), then `SetElementField` (`element`, exactly one
  field of `ELEMENT_FIELDS[elementFieldKind(element)]`, each typed as in the add operations) and
  `SetProperty` (`element`, `key`, `value`), then `AddTransactionData` (`name`,
  `id?`, `origin?`) and `SetOrigin` (`data`, `origin`), then `AddSite` (`name`, `id?`,
  `city?`: a site in the one company block), `AddCapability` (`name`, `id?`, `parent?`,
  `description?`) and `SupportCapability` (`element` a catalog system or module, `capability`:
  its `supports`, only adding) (an inventory from zero); `CATALOG_OPERATION_KINDS`
  (`CatalogOperationKind`, `isCatalogOperationKind`) names them, for the channels that must not
  offer them (the interview, ADR-0017). `ELEMENT_FIELDS` is the closed field list per
  `ElementFieldKind`, by key shape (`elementFieldKind`: `element:<id>` system, `interface:<id>`,
  `data:<id>` Stammdaten object, `data:<object>.<group>` attribute group
  `capability:<id>` capability; `ElementFieldTarget`):
  systems name, category, vendor, owner, level, sites, external, url, tags, description;
  interfaces name, protocol, format, trigger, middleware, carries, owner, description; objects
  name, key, owner, consumers, attributes (the object-level statements); groups name, consumers,
  attributes (`attributes` appended for the import's "Attribute" column); capabilities
  name only (the import's rename by ID). `leading`
  is no field (ADR-0005; the import's `leading_changed`), `maintainedBy` is `SetMaintainedBy`'s.
  `ELEMENT_FIELD_NAMES` lists every field once. Append only. Clearing (ADR-0022 Update
  2026-11-14): every scalar field of `SetElementField` except `name` and `external` takes `null`,
  and a list field the empty list; both remove every statement of the field. `SetProperty`'s
  `value` is `string | null` (`null` removes every entry with the key), and its `element` is a
  `PropertyTarget`: the `ElementFieldTarget` keys plus `capability:<id>`,
  `element:<system>.<module>`, `org:<id>` and `process:<id>` (`PROCESS_PROPERTIES` only), read with `propertyTargetKind`
  (`PropertyTargetKind`, extending `ElementFieldKind` by `capability`, `module`, `org`).
  `clearsCatalogValue(operation)` is true for `null` or an empty list on `setElementField` and for
  `null` on `setProperty`; the import refuses those operations (ADR-0032).
  The field and record structure operations (ADR-0022 update 2026-11-28) append
  `AddField` (`data` the holder: a group, an object without groups, transaction data; `name`,
  `id?`, `description?`, `type?` a `FieldType`, `keyField?` the `key` flag, `unit?` or
  `unitField?` a `FieldKey`, `values?` `FieldValue`s, `references?`, `aliases?`, `caveats?`; the
  present fields are the attributes it sets, which ADR-0041's key-user check reads),
  `AttributesToFields` (`data`), `SetGrain` (`data`, `grain`), `SetPartOf` (`data`, `partOf`)
  and `SetSnapshot` (`data`, `snapshot` a `SnapshotKind`), all `CATALOG_OPERATION_KINDS`; and
  the `ElementFieldKind` `field` (`field:<object>.<field>`, a local object's
  `field:<department>.<object>.<field>`) with the list name, description, type, keyField, unit,
  unitField, values, references, aliases, caveats (`keyField` takes no `null`, as `external`).
  `normalizeName` (the C4V-LOC-002 and C4V-MD-010 name comparison: case, umlauts, spaces and
  punctuation ignored) is exported for `attributesToFields`' planner.
  ADR-0041's key-user field exception on a compiled model (`key-user-fields.ts`,
  shared with the interview's tools): `KEYUSER_ADD_FIELD` and `KEYUSER_SET_FIELD`
  (the attributes a key user's `addField` and `setElementField` on a field may set),
  `keyUserFieldOperation(operation)` (the operation as a `KeyUserFieldOperation`, or `undefined`),
  `fieldHolderDepartments(model, holder)` (whose data a group, an object without groups or
  catalog transaction data is: `maintainedBy`, or the departments whose own steps write it or a
  header) and `fieldOperationDepartments(model, operation)` (the same for an operation's target),
  department ids sorted. The interview's not-yet list of the KPI operations is gone: they are
  interview operations.
  `INTERVIEW_TEXT_MAX_LENGTH` bounds one fallback at 20,000 UTF-16 code units.
  `OperationSummary.op` accepts interview kinds too; `writeDepartmentText` summaries contain
  path/mode/line count, never raw DSL. `invalid_text` and `file_exists` are appended refusals.
- **Merge** (`merge.ts`): `merge(partials) → MergeResult { model, diagnostics }`, independent of
  the order of partials and of their elements. Declarations are ordered by file, then position;
  the first of a key is kept, every further one is dropped and reported: C4V-FILE-003 when both
  are departments, else C4V-ID-001 (`file` = the kept one's). This covers duplicates within and
  across files. Contributions fold into the kept department: their `uses` are appended in file
  order; roles, local elements and processes are elements of their own. A contribution setting
  `partOf`, `sites`, `description`, `tags`, `url` or `properties` is C4V-FILE-004 (one per keyword;
  the declaration's values stay). Contributions without a declaration are C4V-FILE-003 each.
  `PartialModel.propertyScales` (optional) merge by property: the first by file, then position,
  is `CompanyModel.propertyScales[property]` (`PropertyScale { property, values, provenance }`,
  inserted in property order; the field is absent without scales), every further one is
  C4V-VAL-004 (warning, `{ property, file }`, at its key, no target). Read a scale with
  `propertyScaleOf(model, property)` (`Object.hasOwn`: keys are free text). A function that
  returns a changed model spreads the old one (`{ ...model, elements }`), so the scales stay.
- **Derived usage** (`usage.ts`, spec §14 step 8): `departmentUsage(model)` = per department and
  target the union of its own and its roles' `uses` (`by`, `purposes`, the target's `system`);
  `systemUsers(model)` = every system with its direct users (departments, roles, actors,
  processes via step `system`), parts counting for their system.
- **systemOf** (`analysis/system-of.ts`): `systemOf(model, key)` collapses modules, containers and
  components to their system; systems, assets, actors, zones and unresolved keys stay themselves.
  The one module → system helper for lineage and journey.
- **Master-data lineage** (`analysis/lineage.ts`): `masterDataLineage(model)` per object (by key)
  and attribute group (explicit, or one `implicit` group addressed by the object): `leading`
  (element, system, `local`), `maintainedBy`, declared `consumers` with a `ConsumerStatus`
  (`interface`, `manual`-only, `internal` = inside a leading system, `missing`), actual
  `receivers` (target, source of a bidirectional interface, middleware; with the matching `carries`
  and the manual flag) and `gaps` (C4V-MD-003). An interface carrying the object serves every
  group; one carrying any group serves object-level consumers; matching is at system level.
  `lineageMatrix(lineage)` projects it onto the Datenhoheitsmatrix: `rows` (each object, then its
  groups) × `systems`, sparse cells of `MatrixCellKind` `leading` · `consumer` ·
  `consumerManual` · `consumerMissing`.
- **Derived business model** (`analysis/semantic-model.ts`, spec §14 step 8, ADR-0040 §7): `semanticModel(model)` on a compiled model (`withMeasureTimes` applied) →
  `SemanticModel { facts, dimensions, busMatrix, measures, coverage }`, every list sorted, plain
  JSON, computed once per model (a `WeakMap`; callers share it and never change it, `joinPaths`
  reads its facts). `SemanticFact` (transaction data with fields of its own; its grain, roles,
  time roles and writing steps inherit along its whole `partOf` chain, `factChain`, resolved once
  per record from its header's; only a hostile chain is cut after `MAX_FACT_HEADERS` = 64 headers,
  and the fact then says `headersTruncated: true`; C4V-SRC-007 and -010 read the same chain):
  `grain?`, `keyFields` (own and the headers'), `degenerateDimensions` (key fields without `references` that are no date and no org dimension),
  `header?`, `lines`, `snapshot?`, `origin?` (own, else the nearest header's: `factOrigin`),
  `fields`, `roles` (`DimensionRole { dimension, path }`: breadth first through the fact's and its
  headers' fields and on through each referenced master data's fields; a path never enters an
  object twice, at most `MAX_ROLE_PATH` = 6 fields, at most `MAX_ROLES_PER_FACT` = 500 roles),
  `timeRoles`, `relatedFacts` (`RelatedFact`: references to transaction data, never dimensions),
  `writtenBy` (`WritingStep { process, step, system?, data }`: steps writing the fact or a header),
  `measures`. `DimensionRef` = a master-data key or an `OrgDimension` (`site`, `legalEntity`),
  master data first. `SemanticDimension`: `keyFields`, `keyGroups` (the groups holding the key
  fields, the object for an implicit group), `levels` (`DimensionLevel { field?, level,
  parentChild }`; `OrgLevel` above a site: `legalEntity`, `company`), `facts`, `availability`
  (`DimensionAvailability { fact, system?, available }`: the origin system leads, consumes or
  receives every key group; without key field any of the object's data; org dimensions always)
  and `conformed` (two facts or more, a header and its line count as two, all available). `BusMatrix { facts, dimensions, cells }`
  (`BusMatrixCell { fact, dimension, roles }`, sparse). `SemanticMeasure`: `additivity?`
  (`measureAdditivity(measure)`, `Additivity` `additive` · `semiAdditive` · `nonAdditive`,
  ADR-0040 §6; absent without data or without `aggregation`), `fact?`, `time?` (the time path's
  end field), `breakdowns` (`MeasureBreakdown { path, dimension? }`), `operands`, `facts`
  (own and, through formulas, the operands' facts; the derived model resolves every measure at once, each
  formula component once, a component that adds no fact sharing its operand's list), `origin`
  (`MeasureOrigin { field?, data?, group?, leading, origin?, writtenBy, reports }`: "Woher kommt
  die Zahl?"). `SemanticCoverage { measures, defined, linked, timed, facts: FactCoverage[] }`
  (`defined` and `FactCoverage.described`: a description that is not blank, as C4V-KPI-001
  reads it).
  `semanticIndex`, `factOrigin`, `keyGroupsOf` and `groupAvailableIn` (and `factAvailableIn`) are shared with C4V-KPI-011,
  C4V-KPI-012, C4V-SRC-001 and C4V-SRC-009 and not exported, nor are `factRoles` (C4V-SRC-010) and
  `physicalColumnLineage` (`semantic-physical.ts`, C4V-SRC-016). `test/fixtures/muster-kpis.ts`
  is the golden example's KPIs by hand, which the engine's golden test compares with the compiled
  ones.
- **MetricFlow projection** (`analysis/metricflow.ts`, ADR-0040 §8 and its update of 2026-11-29,
  ADR-0042 §12): `metricFlowShape(measure, placement?) → MetricFlowMetric |
  undefined` (`name`, `label`, `description?`, `type` `simple` · `derived`, `measure?:
  MetricFlowMeasure { name, agg: MetricFlowAgg, expr?, agg_time_dimension?,
  non_additive_dimension? }`, `type_params?: { expr, metrics }`, `filter?`, `meta`), in field
  paths and measure ids, never a physical name. A record count is `agg: sum, expr: "1"`;
  `overTime average`, no data, no aggregation and a window without time have no form. With a
  `MetricFlowPlacement { model, fact, role? }` (the fact table's data, a `distinct`'s role) the
  count of a `partOf` ancestor is `count_distinct` on its single key field and a `distinct` over
  master data on the role (`undefined` for a composite key, data that is no ancestor, no role).
  The dbt export (`packages/context-pack`) reads it and holds every metric to it (the parity
  test); `test/analysis/metricflow-shape.ts` re-exports it for the tests that import it there,
  with `expectAgreesWithAdditivity`.
- **Physical layer** (`analysis/semantic-physical.ts`, spec §14 step 8, ADR-0042 §2, §7; the rules in [semantic-physical.md](semantic-physical.md)): `SemanticModel.physical` →
  `SemanticPhysical { storage, tables, columns, measures, coverage }`, every list sorted, plain
  JSON. `SemanticStorage { objects, groups, fields }` (sparse: `DataStorage { data, tables:
  StoredTable[] }`, `FieldStorage { field, columns: StoredColumn[] }`; `StoredTable { table,
  system?, role, leading }`, `StoredColumn { column, table, system?, role, leading }`, leading
  first, then by key). `TableLineage { table, system?, role, loadsFrom, sources, loadedBy }`.
  `ColumnLineage { column, table, field, sources, ambiguous, origins }` for every mapped,
  non-`references` column of a DWH table (`ambiguous` is C4V-SRC-016's flag).
  `MeasurePhysicalOrigin { measure, field?, data?, sourceColumns, dwhColumns, sourceTables,
  dwhTables }`. `PhysicalCoverage { sourced, facts: FactTables[], dimensions: DimensionTables[] }`.
  `findSource(model, field)` → `FieldSource { field, sources, dwh, lineage }` (MCP's
  `find_source`; computed once per model, shared with `semanticModel`). The caps
  `MAX_TABLES_PER_SCHEMA`, `MAX_COLUMNS_PER_TABLE`, `MAX_LINEAGE_DEPTH`, `MAX_LINEAGE_TABLES`
  are exported from the module for tests, not from the index.
- **Table loads** (`analysis/table-loads.ts`, ADR-0042 §7, §8): `tableLoads(model)` →
  `TableLoad { table, from, system?, fromSystem?, data, interfaces, uncovered }[]`, one per direct
  load (`loadsFrom`, a self-load adds nothing) by loading table, then source table: the groups
  the load carries (`loadedGroups`), the interfaces that bring them from the source table's
  system to the loading table's (`interfaces`; their `trigger` is the load rhythm) and the groups
  none brings (`uncovered`: C4V-SRC-005's findings, which read it). Only a load between two
  resolving, different systems is checked. The interfaces are indexed once per call by pair of
  systems and carried data. The views' loads table reads it.
- **Join paths** (`analysis/semantic-joins.ts`, ADR-0042 §3–§6; the rules in
  [semantic-joins.md](semantic-joins.md)): `joinPaths(model, query?)` → `SemanticJoins { joins,
  headerJoins }`, computed once per model beside `semanticModel` (whose output it leaves as it
  is), narrowed by `JoinQuery { fact?, target?, role?, system? }` (a container counts as its
  system). `JoinPath { fact, target, role, factTable, system?, layer, table?, steps, derivable,
  blocked?, missing, dialect? }` per fact × role (`target`: master data, `site`, `legalEntity` or
  `date`) and table holding the fact; `JoinStep { kind, from, fromAlias, to, alias, pairs,
  history?, fragment? }` (`kind`: `references`, `businessKey`, `header`, `org`, `date`; `pairs`:
  `JoinPair { from, to, field? }`; `history`: `JoinHistory { kind, factDate?, factAlias?, from?,
  to?, current? }`; `fragment` the `ON …` text, only for a derivable path with one dialect).
  `JoinBlock` says why a path is not derivable (`noDimensionTable`, `missingPair`, `noKey`,
  `factDate`, `history`). `HeaderJoin { fact, header, factTable, headerTable, system?, layer, step,
  derivable, blocked?, missing, dialect? }`. The caps `MAX_JOIN_FACT_TABLES`,
  `MAX_JOIN_PATHS_PER_ROLE`, `MAX_JOIN_PATHS` are exported from the module for tests, not from the
  index.
- **What depends on a system** (`analysis/system-dependents.ts`, spec §14 step 8; the rules in [system-dependents.md](system-dependents.md)): `dependentsOf(model,
  system, { stepSequences?, semantic? })` → `SystemDependents { system, reports, measures,
  steps, roles, interfaces, tables, localReports }` (`ReportDependent { report, system,
  measures }`, `MeasureDependent { measure, data, tables }`, `StepDependent { process, step,
  name?, system }`, `RoleDependent { role, steps: StepRef[] }`, `InterfaceDependent { interface,
  source, target, end: InterfaceEnd }`, `TableDependent { table, system?, role, on, loadsFrom
  }`, `LocalReportDependent { report, system, via, measures, caveat: LocalReportCaveat }`).
  `compareDependents(main, scenario, system, { main?, scenario? })` → `DependentsComparison`:
  the same lists as `Compared<T>` (each with `scenario: ScenarioMove { mark: ScenarioMark, to,
  replacedBy }`) and `counts: Record<DependentKind, DependentCounts { total, moved, removed }>`.
  `contractEndReports(main, scenario?)` → `ContractEndReports { reports, onContractEnd, moved,
  removed, platforms: ContractEndPlatform[] }`. The caps `MAX_KPI_OPERANDS` and
  `MAX_REPLACEMENTS` are exported from the module for tests, not from the index.
- **Department findings** (`analysis/department-findings.ts`):
  `departmentFindingFilter(model, departments)` → a predicate on `Diagnostic`, true for the
  findings any of the departments should review: located in `departments/<id>/` (also for an
  undeclared department), about an element declared there (provenance `department`, the
  department itself included) or owned by it (`owner`), or about Stammdaten it maintains (an
  attribute group whose `maintainedBy` names it and the group's object; an object without groups
  whose `maintainedBy` names it; object-level `maintainedBy` next to groups does not count). The
  one rule of Mein Bereich's "Zu prüfen", the diagnostics API's and `list_diagnostics`'
  `department` filter.
- **Analyses** (`analysis/`), plain JSON results sorted by key:
  - `processJourney(model, process, sequence?)` → `ProcessJourney`: `steps` in step order, the drawn
    order (`JourneyStep`: collapsed `system`, `performer` = step role or BPMN lane, `calls` as
    written, which no handover follows), `handovers`
    (data read on one system, written on another by a step with a system whose write reaches the
    reader, one per such writer, carrying `interfaces`, `protocol manual` ones included, and
    `medienbruch` = none of them is automated), touched `elements`/`interfaces`, `unplacedSteps`.
    The carrying interfaces are the direct ones (source → target, with the system as middleware,
    both ways when bidirectional); only when none of them is automated, also the shortest chain of
    automated interfaces through intermediate systems that each carry the data (an integration hub
    modelled as two interfaces; breadth-first over the interfaces in key order), so the hub
    shows in `elements`. With `medienbruch` every interface listed is manual and direct.
    `StepSequence { order, lanes?, flow?, tasks? }` (`tasks`: the drawn tasks no `step` declares, id → name; for
    documents only, never sent to the AI provider) is the BPMN order plus the flow graph
    (`StepFlow { successors, pools, unreached }`, both computed by `bpmn`; a `successors` key that
    is no flow node, not in `pools`, is a connector standing for many edges, which every walk
    passes through and which never writes); without a sequence the
    written order is used, without a `flow` every earlier step reaches. `flowReaches(flow)` is the
    reachability check of spec §13 (ADR-0030): a path of `successors` (across pools along message
    flows), or the same node, an `unreached` or unknown reader. Memoized per reader; build it
    once per process. Its `lastWriters(to, isWriter)` walks back from a reader and stops on each
    path at the first node `isWriter` accepts (the reaching definitions; the reader itself
    counts over a loop), and `inFlow(to)` says whether a start event reaches the reader (both absent
    without a flow). `reachingWriters(steps, index, data, reaches?, related?)` (internal, journey
    and PR-005) gives every writer whose write reaches the reader, in step order: after a join one
    per branch with its own last writer, a writer after the reader over a loop flow, one of another
    pool along a message flow whatever the pool order (so `Handover.fromIndex` can be greater than
    `toIndex`). An unreached reader and the written order keep the closest earlier writer, then
    (unreached only) the writers along a real path. PR-005 has "may" semantics: reported only when
    no writer reaches the step. A writer is a step with a system: one without (by hand, or no
    `system` yet) is passed through, so the last system that wrote the data hands over and data
    written only by hand has no writer. With `related` (`relatedData(model)`, internal: a
    key plus its master-data object or its groups, never a sibling group) and no step writing
    exactly `data` that reaches the reader (one on another branch does not count), the same search
    runs again for a step writing the object of a read group or a group of a read object;
    `Handover.data` stays the key as read, and an interface then has to carry what was written or
    read. The interface routes and `relatedData` are built once per model object (a `WeakMap`), so
    a journey per process (C4V-PR-003, C4V-PR-005, the views) does not rescan the model. `sequenceOf(context, process)` looks a
    process's sequence up in a `ProcessRuleContext` (= views' `ViewContext`, which an engine
    `CompileResult` is): the one lookup for the process rules and the journey view.
  - `capabilityCoverage(model)` → `CapabilityCoverage[]`: direct `supportedBy`/`processes`, the
    subtree aggregates, distinct `systems`, `status` (`gap`/`single`/`overlap`) and leaf `gaps`.
  - `otBoundary(model)` → `LevelCrossing[]` (interfaces between ISA-95 levels, `bypass` = OT-001);
    `isaLevelOf(model, key)`.
- **Semantic diff** (`diff.ts`, overview §5): `diff(before, after, { renamedKeys? }) → ModelDiff {
  added, removed, changed }`, each sorted with `compareElementKeys`. `DiffEntry { key, kind,
  department? }` (the declaring folder's department, absent for the catalog; `after`, removed:
  `before`); `ChangedElement` adds `fields: FieldChange[]`, sorted by `FieldPath` (segments:
  field, record key or step/lane id, a repeated id as `id#2`), then type. `FieldChange` =
  `ValueChange { path, before?, after? }` (scalars, `properties` entry by entry, other objects
  such as `trigger` whole, added/removed steps and lanes whole, and a field path: a measure's
  `time` and `unitPath`, a column's `maps`, whose keys' order is its meaning, `ReferenceFields.paths`), `ItemsChange { path, added, removed }` (every other list, as multisets: a reorder is no
  change; items sorted by JSON text; `by` and `where` are lists of paths, an item one path) and `OrderChange { path, before, after }` (a written order that is a fact, when the items both
  sides have stand in another relative order: at `["steps"]` the steps of a process without BPMN,
  by step id; at `["stages"]` a process's stages, by stage key as written, beside the
  `ItemsChange` of the same path for the stages gained and lost. The first stage written per
  value stream is the process's place (C4V-VS-002, `placesOf`), so swapped `stage` lines move it
  on the process map. Any change of the common stages' relative order is reported, also one
  across streams or behind the first stage, which moves no place: the diff reports what was
  written, not what a view counts. The stages are paired as the items are, as written first, then
  following the renames, so a renamed stage or value stream alone is no order change). Values are
  `DiffValue`: plain JSON, keys sorted, provenance and `undefined` fields left out. Provenance is
  ignored at any depth, so moves are no change. Relations are keys in fields, so relation changes
  are field changes of the referencing element (`source`, `uses`, `carries`, step `system`).
  Without `renamedKeys` a rename is a removal plus an addition. `DiffOptions.renamedKeys`
  (`RenamedKeys`, old → new key as `diagnosticsDelta` takes them) turns each applying pair
  into one `ChangedElement` under the new key whose fields hold a `ValueChange` at `["key"]`
  (`before` the old key, `after` the new one) and its other field changes; the `id` (the key's last
  segment) is not reported again. A pair applies when its old key is in `before` and its new key
  only in `after`, or in `before` too when an applied pair renames that key away (its old element
  is consumed: converging histories, applied until none is added); of pairs with one new key (a
  map onto an element renamed too) the one whose old element is as `local` as the new one counts,
  else the first by old key. So a `mapLocal`
  onto an existing element and a swap stay removals and changes. The old element is consumed: an element
  `after` declares under the old key again is added. A reference that only follows an applied
  rename is no change: a typed reference field whose `before` value, each renamed old key
  replaced by its new key, equals its `after` value. The fields it covers (`ELEMENT_REFERENCES`,
  `STEP_REFERENCES`, `LANE_REFERENCES` in `diff.ts`): at element level `capabilities`, `carries`,
  `consumers`, `department`, `leadingSystems`, `legalEntity`, `maintainedBy`, `middleware`,
  `origin`, `owner`, `parent`, `partOf`, `site`, `sites`, `source`, `supports`, `target`, `zone`,
  plus the `target` of `uses` items and the `source` and `target` of `relationships` items; a
  step's `calls`, `performer`, `reads`, `system`, `via`, `writes`; a lane's `performer`. Not covered:
  free text (`description`, `name`, a `uses` `purpose`, a relationship's `label`), `properties` and
  the element's own `key` (its change is the rename). A reference that really changed keeps its
  original `before`; one that reads the same on both sides stays no change (a list matches its
  items as written first, then as they follow the renames), so a rename never adds
  a field change to a referencing element. The references of a `mapLocal` or a swap (no applied
  rename) stay field changes. `REFERENCE_FIELD_NAMES` exports the names of all of them,
  sorted: the key fields of the three sets and their record lists (`relationships`, `uses`).
  `elementReferences(element)` lists an element's typed references by the same tables (`{ path,
  key }`: a field, a record's key field such as a usage's `target`, a formula's measures, per step
  and lane), never free text; the web's review queue and mapping preview read references with it
  (#440). It is
  the one list of reference fields: the web's display set (`REFERENCE_FIELDS` in
  `apps/web/src/features/proposals/proposal-review.ts`, which shows a key in such a field as an
  element) is built from it, so a new reference field is added to its set in `diff.ts` only. The
  server passes the renamed keys it has: the edit previews (the plan's) and the proposal review
  (the composed trailers'); the upload preview has none. The web's save check passes the working
  copy's (`saveCheck`).
  **Value scales:** a `propertyScale` is no element (no key; `CompanyModel.propertyScales`),
  so the scales that differ are `ModelDiff.propertyScales`: `PropertyScaleChange { property,
  change: added | removed | changed, before?, after? }`, sorted by property (code-unit order),
  `before`/`after` the values lowest first of the sides that declare the scale. The values are
  ordered (the ranking), so a value added, removed or in another position is `changed`;
  provenance is ignored. The entry is absent when no scale differs, never empty (following `CompanyModel.propertyScales`, which is absent without a declaration: a diff
  without scale changes reads as). Whoever counts or lists a diff's changes includes
  them: `diffChangeCount` of `api-contract`, the web's `scaleChanges`, the CLI's `diff`,
  `summarizeDiff` (the change line of the proposal lists). The
  exception is the server's git push summary (`pushSummary`), whose line names elements
  ("Elemente neu, geändert, entfernt") and counts only them; a changed scale is in its file count.
  **Workspace settings** that differ are `ModelDiff.workspaceSettings` (`WorkspaceSettingChange`), absent when
  none does: `currency` and `fiscalYearStart` by their effective values, `workInstructionWarnings`
  (`InstructionWarningsChange`) once for the company by its effective choice and once per department of `after`,
  with `department` and `name`, by its own choice (`null` = as the company). A list of them needs the
  department in its key. They count as changes as the scales do.

- **Diff summary** (`diff-summary.ts`): `summarizeDiff(diff, before, after) →
  DiffSummary[]`, a model diff in lines without text, as `OperationSummary` is for an operation
  (the web renders `edit.diffSummary.<change>`). `DiffSummary` is a line of an element
  (`ElementDiffSummary { change, key, kind, name, step?, from? }`, `change` of
  `DIFF_SUMMARY_ELEMENT_CHANGES`: `added`, `removed`, `changed`, `stepAdded`, `stepRemoved`,
  `stepRenamed`) or of a value scale (`ScaleDiffSummary { change, property }`, `change` of
  `DIFF_SUMMARY_SCALE_CHANGES`: `scaleAdded`, `scaleRemoved`, `scaleChanged`);
  `DIFF_SUMMARY_CHANGES` is both lists (closed, append only: the server stores lines, and those
  of older heads stay valid). `name` is the element's display name on its side (`after`,
  removed: `before`), for a step change the process's. Order: added, removed, changed, each in
  the diff's key order; then the scales, in the diff's order (by property). A part added or
  removed with its parent (anything with a `parent`) has no line. A changed process: one line
  per added, removed and renamed step
  (`step` its name, its id without one; `from` the old name), by step id, then one `changed`
  line if anything else changed on it; every other changed element one `changed` line, a
  renamed key too. A value scale that differs (`ModelDiff.propertyScales`) is no
  element: one line with its property, no key, kind or name, after the elements as the review
  lists it (following the rule above that whoever lists a diff's
  changes includes the scales). The server stores the first lines for a proposal's list row.
- **Rules** (`rules/<area>/<area>-<nnn>.ts`): each module exports one `Rule`
  `{ code, severity, check(model, context?) }`; `RULES` holds them all in code order (CAP, DOC, IF,
  KPI, LOC, MD, ORG, OT, PR, SRC, SYS, VAL, VS) and `runRules(model, rules?, context?)` returns all findings, sorted.
  `RuleContext` is `ProcessRuleContext` plus `documentsWithLostStatements` (a syntax error may have eaten the document's
  `file`: C4V-DOC-001 and C4V-DOC-002 then say nothing of it) and `documents`, the workspace's Markdown files, which
  C4V-DOC-001, -002 and -005 read: absent means unknown, then none says that a text is missing or that
  nobody names it. C4V-DOC-006 needs no list; a document with a finding of its own still answers it
  (one mistake, one finding), and a work instruction with one still counts as the department's own, which
  turns `automatic` on (ADR-0050). `isDocumentFinding(diagnostic)` is the one test for "about documents":
  whatever builds a request to an AI provider or an interview's answer leaves these out (ADR-0049 §8).
  `stepSequences` (keyed by process) gives PR-003/PR-005 the
  BPMN order and flow graph (handovers follow reachability, ADR-0030); processes without a sequence
  use their written order. C4V-PR-009 (error, params `process`, `kind`: `step` or
  `lane`, `id`): a step id, or a lane id, that the process has already, at every copy after the
  first; steps and lanes are compared among themselves. The builder and the merge keep the
  copies (every consumer is deterministic with repeats), so the rule is what reports them and
  the "no new errors" gate what blocks such a save. Not C4V-ID-001: that one is about keyed
  declarations (`id`, `file`), and the draft, map, promote and rename paths read it as "the
  declaration is duplicated". Individual rules are not exported. C4V-PR-003 adds the hint param
  `manualInterfaces` (the handover's interfaces, all manual) only when a manual interface documents
  the Medienbruch.
