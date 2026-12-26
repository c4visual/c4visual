# Grammar conventions

- `name` is the identifier (Langium's name provider, rename and go-to-definition use it); the
  quoted display name is `displayName`.
- Element blocks are order-insensitive. Nested declarations go to typed arrays (`modules`,
  `containers`, `components`, `relationships`, `groups`, `children`, `legalEntities`, `sites`,
  `roles`, `locals`, `processes`, `lanes`, `steps`; `steps` keep the written order, which is the
  execution order without BPMN); every other line is a **statement node** in `statements`
  (`OwnerStatement`, `TagsStatement`, …). Exception: a lane has exactly one statement, so it is
  the single `performer` (`RoleStatement | ActorStatement | DepartmentStatement`).
  Statement nodes hold `value`/`values` (literals) or `target`/`targets` (references). Repeated
  statements are all kept (e.g. two `leading` lines reach C4V-MD-002), and each statement has its
  own CST range for diagnostics and targeted edits. No plain `=` assignments inside `( … )*`
  loops: Langium warns about them because repeated statements would overwrite each other.
- **Cross-references are typed by namespace** (spec §4), not by accepted kind: `OrgElement`
  (org, incl. departments), `ArchitectureElement` (element), `DataElement` (data), `Interface`,
  `Capability`. A `role` in a step or lane is `Performer` = `Role | ArchitectureElement |
  OrgElement` (namespaces role, element, org), because a step's `role` also accepts actors and
  departments. Scoping (#5) resolves within the namespace(s); the accepted-kinds table (spec §16)
  is a validation (C4V-REF-002), e.g. a lane's `role` accepts only roles. All references use
  `QualifiedName` (`id(.id)*`).
- **Value sets** (`category`, `protocol`, `format`, `trigger`, `kind`) use the `Value` datatype
  rule: `Value = Id | 'manual' | 'count' | 'site' | 'legalEntity'`, so the step keyword `manual`
  stays a value in `protocol manual` / `trigger manual`, and `count`, `site`, `legalEntity` are
  values of the spec 1.1 sets (`aggregation count`, `type site`). As identifiers they are still
  reserved. A closed set of a spec 1.1 statement is a `Value` with its `closedValueSet` entry
  (C4V-VAL-001), never keywords.
- **Soft keywords** (spec §2, ADR-0040; ADR-0042): the words the language adds after
  spec 1.0 (a version's at once, before their statements) are the alternatives of
  the datatype rule `Id returns string: ID | 'aggregation' | … | 'where'`, exactly
  `SOFT_KEYWORDS` of `@c4visual/model` (`test/dsl-keywords.test.ts`). Every id position is an
  `Id`, never a bare `ID`: `name=`, both `QualifiedName` segments, `BpmnId`, `PropertyEntry.key`,
  `PropertyScale.property` and `Value` (the test also checks that only `Id` calls `ID`). A new
  statement writes its keyword as `'field'` in its own rule; the word stays in `Id`, so it stays an
  identifier everywhere else. A further word goes into `SOFT_KEYWORDS_BY_VERSION` (its version's
  list, from which `SOFT_KEYWORDS` derives) and `Id` in the same change, never into the reserved
  words. `reservedWords()` is the grammar's identifier keywords
  minus `SOFT_KEYWORDS`. Since the ids are a rule, the parser's recovery at a keyword where an id
  goes no longer skips the keyword (single-token deletion): `system` above `masterData m "M"`
  leaves the system without id and parses the master data.
- **Departments:** `Declaration = CatalogDeclaration | Department`; which declarations a file may
  contain depends on its folder (C4V-FILE-002, validation). A department block without
  `displayName` is a contribution. `local system | interface | masterData | transactionData`
  reuses the catalog rules; the declarations land in `Department.locals`, so `local` = "contained
  in a department" (no flag; the `local` keyword sits right before the node's CST range).
  `UsesStatement` is shared by actors, departments and roles.
- **Measures** (spec 1.1): `Measure` sits only in `Department.measures` (no
  `Declaration`, no `local` alternative), so a measure at the top level, as `local measure` or in
  a process is C4V-SYN-001, as a process is. Its keys are global (`scopingDepartment` exempts it
  as it exempts processes). Its statements are generic so later declarations reuse them:
  `UnitStatement`, `DirectionStatement` (a `Value`, closed set `MEASURE_DIRECTIONS`),
  `TargetStatement`, `AliasesStatement`, `CaveatStatement`, `QuestionStatement`. Its data:
 `FromStatement` references `[MeasureSource:QualifiedName]` (`type MeasureSource =
  DataElement | DataField`: a field by `<object>.<field>` or an object; the position accepts
  field, masterData, transactionData, a group is C4V-REF-002), `AggregationStatement` and
  `OverTimeStatement` (`Value`s, closed sets `MEASURE_AGGREGATIONS`, `OVER_TIME_AGGREGATIONS`;
  `aggregation count` is the 1.0 keyword as a `Value`).
- **Field paths** (spec 1.1, ADR-0040 §4): `FieldPath` is
  `start=[PathStartTarget:QualifiedName] ('->' hops+=PathHop)*` with `PathHop:
  target=[DataField:Id]` and `type PathStartTarget = DataField | HeaderStatement`: the start is
  one reference (a field by `<object>.<field>`, or a line's header by `<line>.<header>`, which
  resolves to the line's `partOf` statement), each hop a reference node of its own, so linking,
  navigation, rename and C4V-REF-001/002 work per segment. The object and the start field cannot
  be two references: `QualifiedName`'s loop is greedy and would take the field (tried).
  `TimeStatement` and `ByStatement` hold a `path`, `WhereStatement` a `path`, `negated?='not'`,
  `'in'` and `values+=(STRING | Id)` (`true`, `false` bare), `UnitStatement` `value=STRING |
  path=FieldPath`. `by`, `where`, `in` and `not` were soft keywords already; `->` is the
  relationship's keyword. `referencePosition` gives a path's start and hops the statement's
  keyword and `field` (a header without a hop is C4V-REF-002 in the linking checks).
- **Formulas** (spec 1.1, ADR-0040 §5): `FormulaStatement` holds `expression=FormulaSum`;
  `FormulaSum` and `FormulaProduct` are lists (`operands+=`, `operators+=('+' | '-')`, `('*' |
  '/')`), not binary nodes, so a long chain is one node and the tree nests only with
  `FormulaGroup` (`'(' expression=FormulaSum ')'`); `FormulaFactor` is `FormulaNumber` (`value`
  the datatype rule `NumberText`: `DECIMAL | INT` as written) | `FormulaOperand`
  (`[Measure:QualifiedName]`) | `FormulaGroup`. The terminal `DECIMAL` (`[0-9]+\.[0-9]+`) precedes
  `INT`; the operators are keywords, outside a formula the lexer turns them into unknown
  characters (`lexer.ts`), and the Monarch grammar colours a decimal as a number
  (`scripts/soft-keyword-highlighting.mjs`).
- **Reports** (spec 1.1): `Report` sits only in `Department.reports`, as `Measure` does
  (C4V-SYN-001 elsewhere, global keys). It reuses `SystemStatement` (its reference position
  narrows to `system`: `REPORT_SYSTEM` in `reference-positions.ts`, a module is C4V-REF-002),
  `TriggerStatement` (the interface's closed set, `schedule "<text>"` included) and
  `AliasesStatement`; `MeasuresStatement` references `[Measure:QualifiedName]` (the reference
  type `Measure`, namespace `measure`) and `RecipientsStatement` `[Performer:QualifiedName]`
  (accepts department, role, actor, as a step's `role`).
- **Fields** (spec 1.1): `DataField` is its own type, never in `DataElement`, so the
  data positions (`carries`, `reads`, `writes`) keep their kinds and a field there is
  C4V-REF-002 (found in the global index under `<object>.<field>`, `declarationKeyword` =
  `field`). It sits in `AttributeGroup.fields`, `MasterData.fields` (object level) and
  `TransactionData.fields`; `partOwner` of a field is its object, also from inside a group, so
  `declarationPath` is `<object>.<field>` and the key does not change with the group. Its block
  reuses `AliasesStatement` and `CaveatStatement`, which masterData and transactionData accept
  too. Its attributes are statements of their own: `FieldKeyStatement` (`key`, a flag,
  unlike the object's `KeyStatement` `key "…"`), `TypeStatement` (`type Value`, the closed set
  `FIELD_TYPES`, C4V-VAL-001), `FieldUnitStatement` (`unit STRING | [DataField:Id]`: a literal or
  a field of the record, by its bare id; the measure's `UnitStatement` stays a literal),
  `ValueStatement` (`value code=STRING label=STRING?`) and `ReferencesStatement`
  (`[DataElement:QualifiedName]`, accepts masterData and transactionData, a group is
  C4V-REF-002).
- **Transaction structure** (spec 1.1): `GrainStatement` (`grain STRING`, the label),
  `HeaderStatement` (`partOf [DataElement:QualifiedName]`: its own type, not the department's
  `PartOfStatement`, so the department keeps `[OrgElement]` and this one accepts transactionData
  only, C4V-REF-002) and `SnapshotStatement` (`snapshot Value`, the closed set `SNAPSHOT_KINDS`,
  C4V-VAL-001; `periodic` is a plain identifier, no keyword). All three are single-valued.
- **Physical schemas** (spec 1.2, ADR-0042): `Schema` is a `CatalogDeclaration`, so it
  stands only at the top level (C4V-FILE-002 in a department file, C4V-SYN-001 in a department
  block or after `local`). It holds `tables+=Table` and statements: `SystemStatement` (reused; its
  reference position narrows to system and container, `SCHEMA_SYSTEM` in
  `reference-positions.ts`), `DatabaseStatement` (`database STRING`), `LandingStatement`
  (`landing database=STRING schema=STRING`), `DialectStatement` (`dialect Value`, the closed set
  `SQL_DIALECTS`, C4V-VAL-001) and `CommonStatement`; all four are single-valued. `Table` holds
  `columns+=Column` and `HoldsStatement`s (`'holds' (targets+=[DataElement:QualifiedName] |
  org+=('site' | 'legalEntity'))`, the org words a keyword alternative beside the cross-reference,
  never `Value`s, so `keywordsOf('Value')` is unchanged; a list, repeated statements add; its
  position `HoldsStatement` accepts DATA). `Column` holds `ColumnKeyStatement` (`{infer
  ColumnKeyStatement} 'key'`, a flag like `FieldKeyStatement`), `DatatypeStatement` (`datatype
  STRING`) and `MapsStatement` (`maps path=FieldPath`, the measures' path rule, so the path scope
  level, the header start, C4V-REF-002 at a header alone (keyword `maps` in `PATH_KEYWORDS`) and
  the rename per hop work unchanged); `datatype` and `maps` are single-valued. Then
  `ColumnReferencesStatement` (`'references' target=[PhysicalElement:QualifiedName]`, its own rule
  beside the field's `ReferencesStatement` with the same keyword; position accepts `column`),
  `SurrogateStatement` (`{infer SurrogateStatement} 'surrogate'`, a flag) and `HistoryStatement`
  (`history Value`, the closed set `HISTORY_ROLES`) on `Column`, and the existing `KindStatement`
  on `Table` (`closedValueSet` gives a table's `kind` the set `TABLE_KINDS` = {`date`}, an
  asset's keeps `ASSET_KINDS`); `references`, `history` and `kind` are single-valued. Then
  `LoadsFromStatement` (`'loadsFrom' targets+=[PhysicalElement:QualifiedName] (',' …)*`, position
  accepts `table`; repeated statements add) and `DbtStatement` (`dbt STRING`, single-valued) on
  `Table`, and spec 1.1's `CaveatStatement` on `Schema`, `Table` and `Column` (repeated ones add). `type
  PhysicalElement = Schema | Table | Column` is the reference type of the namespace `schema`
  (the edit API's `ReferenceType` `PhysicalElement`); `partOwner` of a table is its schema, of a
  column its table, so `declarationPath` is `<schema>.<table>.<column>`.
- **Value streams** (spec 1.3, ADR-0043): `ValueStream` is a `CatalogDeclaration` (catalog
  only: C4V-FILE-002 in a department file, C4V-SYN-001 in a department block or after `local`)
  holding `stages+=Stage` and `CommonStatement`s; `Stage` (`stage name=Id displayName=STRING`,
  an optional block of `CommonStatement`s) does not nest. `partOwner` of a stage is its value
  stream, so its key is `stage:<stream>.<stage>`, referenced only by that full path. A process
  holds three list statements: `StageStatement` (`'stage' target=[Stage:QualifiedName]`, one
  reference, repeated per stream; position accepts `stage`), `TriggersStatement` and
  `NotTriggersStatement` (`targets+=[Process:QualifiedName]` lists; positions accept `process`,
  any department, so the edit API's `ReferenceType` now has `Process` and `Stage`). The same
  keyword `stage` declares a stage in a value stream and places a process in a process block.
- **Value stream targets** (spec 1.4, ADR-0043 update 2026-12-12): `ValueStream` and `Stage`
  also hold `StreamTargetStatement`s: `ExpectsStatement` and `AvoidsStatement` (`'expects'` /
  `'avoids'` then `'category' values+=Value (',' …)*` or `'system' targets+=[ArchitectureElement:
  QualifiedName] (',' …)*`; positions accept `system` only) and `GuidelineStatement` (`'guideline'
  value=(STRING | TEXT_BLOCK)`), all list statements (repeated ones add). The categories get the
  system category's C4V-VAL-002 check (`targetCategoryFindings`) and its completion
  (`openValueSet`); the hover of a value stream or a stage lists its own `expects` and `avoids`.
  The builder keeps each entry once in written order (`expectsCategories`, `expectsSystems`,
  `avoidsCategories`, `avoidsSystems`, `guidelines`); the inheritance is the model's
  `stageTarget`.
- **Linked processes** (spec 1.5, ADR-0048): a `Step` may hold a `CallsStatement` (`'calls'
  target=[Process:QualifiedName]`), single-valued like `system`; the position accepts `process`,
  any department. The builder writes `ProcessStep.calls`, absent without the statement. A BPMN
  `callActivity` is never read as this link.
- **Documents** (spec 1.6, ADR-0049): `Document` stands in `Department.documents` and is a
  `CatalogDeclaration`; never `local`. In a department it is scoped as a role is (key
  `document:<department>.<id>`), but `isLocalDeclaration` is false for both. `KindStatement` is the
  asset's and the table's; its closed set depends on the enclosing department block
  (`closedValueSet`). `DescribesStatement` (`'describes' target=[DescribedElement:QualifiedName] ('step'
  step=STRING)?`) and `DescribesInterfaceStatement` (`'describes' 'interface'
  target=[Interface:QualifiedName]`) are list statements, one target per line. Both forms parse in both
  places; the one that does not belong there is C4V-REF-002 (`describesPosition`). `kind` is required,
  which an order-insensitive block cannot say: `kindlessDocuments` in `linking-checks.ts` reports
  C4V-SYN-001 at the document, unless a parser or lexer error in it is the finding already.
- **BPMN ids:** `step` and `lane` take `name=BpmnId` (`Id | STRING`), so `step "sid-4F2A-91C3"`
  parses; the value is the id without quotes.
- **Reserved words** (57, spec 1.0, unchanged by spec 1.1 to 1.6): `actor asset attributes bpmn capabilities capability carries category
  city company component consumers container count department description external format group
  interface key kind lane leading legalEntity level local maintainedBy manual masterData
  middleware module origin owner partOf process properties propertyScale protocol reads role schedule site sites
  step supports system tags technology transactionData trigger url uses vendor via writes zone`.
  Identifiers may start with a keyword (`systems`, `site_nord`, `manual_export`).
- **Lexical details beyond spec §2:** `"…"` strings cannot contain raw line breaks (use a text
  block); unknown escapes stay as written (`"C:\temp"`). Text blocks drop the line break after
  `"""` and the closing delimiter's line, strip the common indentation (the closing delimiter's
  indentation counts, as in Java) and trailing whitespace.
