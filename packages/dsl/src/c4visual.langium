// The .c4v language (spec: docs/reference/language-specification.md). This grammar is the normative syntax; the spec
// describes the semantics. Regenerate after every change: `pnpm --filter @c4visual/dsl generate`.
//
// Conventions
// - `name` is always the identifier (Langium's name provider, rename and go-to-definition rely on
//   it); the quoted display name is `displayName`.
// - Element blocks are order-insensitive lists. Nested declarations go to typed arrays
//   (`modules`, `groups`, ...); everything else is a statement node in `statements`, one node per
//   written statement. Nothing is lost when a statement is repeated (the builder decides), and
//   every statement has its own CST range for diagnostics and targeted text edits (ADR-0007).
// - Statement nodes hold `value`/`values` (literals) or `target`/`targets` (references).
// - Cross-references are typed by namespace (spec §4), not by accepted kind: scoping resolves a
//   reference within its namespace, and validation checks the accepted kinds per position
//   (spec §16, C4V-REF-002).
// - Value sets (category, protocol, format, trigger, kind) are `Value`s, not keywords. A keyword
//   that is also a value (the step keyword `manual`) is a soft keyword in `Value`.
grammar C4visual

entry SourceFile:
    declarations+=Declaration*;

// Top-level declarations. Which ones a file may contain depends on its folder (spec §3); the
// grammar accepts all of them everywhere and validation reports misplaced ones (C4V-FILE-002).
Declaration:
    CatalogDeclaration | Department | PropertyScale;

// Declarations allowed in catalog files (spec §3).
CatalogDeclaration:
    Company | Actor | System | MasterData | TransactionData | Interface | Capability | Zone | Asset
    | Document | Schema | ValueStream;

// ── Reference targets per namespace (spec §4) ───────────────────────────────────────────────

// `org`: the company, its legal entities, sites and departments.
type OrgElement = Company | LegalEntity | Site | Department;

// `element`: systems, their parts, actors and shop-floor elements.
type ArchitectureElement = System | Module | Container | Component | Actor | Zone | Asset;

// `data`: Stammdaten objects, their attribute groups and transaction data.
type DataElement = MasterData | AttributeGroup | TransactionData;

// `role` of a step or lane: the namespaces `role`, `element` (actors) and `org` (departments).
// Validation narrows the kinds: a step's `role` accepts roles, actors and departments, a lane's
// `role` only roles (spec §16).
type Performer = Role | ArchitectureElement | OrgElement;

// What a measure is computed `from` (spec 1.1): a field (`rechnung.nettowert`, by its object's path)
// or a whole object, a transactionData or a masterData. Validation narrows the kinds: a group is
// C4V-REF-002 (spec §16).
type MeasureSource = DataElement | DataField;

// What a document `describes` (spec 1.6, ADR-0049): in a department a process of that department, in
// the catalog a system or a module. The place decides which of the two a name is looked up in
// (`placeReferenceType`, scope-levels.ts); validation narrows the kinds (spec §16).
type DescribedElement = Process | ArchitectureElement;

// The start of a field path (spec 1.1, ADR-0040 §4): a field by its object's path
// (`rechnung.datum`), or a line's `partOf` header (`rechnungsposition.rechnung`, the line's
// `partOf` statement, followed by a hop) when the line has no field of that id. Validation narrows
// the kinds: a header without a `->` hop is C4V-REF-002 (spec §16).
type PathStartTarget = DataField | HeaderStatement;

// `schema`: physical schemas, their tables and columns (spec 1.2, ADR-0042), keyed by id path
// (`schema:erp_dbo`, `schema:erp_dbo.rechnungskopf`, `schema:erp_dbo.rechnungskopf.nummer`).
// The reference target of the statements later stories add (`loadsFrom`, `references`).
type PhysicalElement = Schema | Table | Column;

// ── Organization and actors (spec §6) ───────────────────────────────────────────────────────

Company:
    'company' name=Id displayName=STRING '{'
        (legalEntities+=LegalEntity | sites+=Site | statements+=CommonStatement)*
    '}';

LegalEntity:
    'legalEntity' name=Id displayName=STRING ('{' statements+=CommonStatement* '}')?;

Site:
    'site' name=Id displayName=STRING ('{'
        statements+=(CityStatement | LegalEntityStatement | CommonStatement)*
    '}')?;

Actor:
    'actor' name=Id displayName=STRING ('{'
        statements+=(UsesStatement | CommonStatement)*
    '}')?;

CityStatement:
    'city' value=STRING;

LegalEntityStatement:
    'legalEntity' target=[OrgElement:QualifiedName];

// `uses <refs> ["purpose"]`, shared by actors, departments and roles.
UsesStatement:
    'uses' targets+=[ArchitectureElement:QualifiedName]
        (',' targets+=[ArchitectureElement:QualifiedName])*
        purpose=STRING?;

// ── Systems (spec §7) ───────────────────────────────────────────────────────────────────────

System:
    'system' name=Id displayName=STRING '{'
        ( modules+=Module
        | containers+=Container
        | relationships+=Relationship
        | statements+=( CategoryStatement | VendorStatement | OwnerStatement | LevelStatement
                      | SitesStatement | SupportsStatement | ExternalStatement | CommonStatement )
        )*
    '}';

Module:
    'module' name=Id displayName=STRING ('{'
        statements+=(SupportsStatement | CommonStatement)*
    '}')?;

Container:
    'container' name=Id displayName=STRING ('{'
        (components+=Component | statements+=(TechnologyStatement | CommonStatement))*
    '}')?;

Component:
    'component' name=Id displayName=STRING ('{'
        statements+=(TechnologyStatement | CommonStatement)*
    '}')?;

// `app -> db "label"`: relates parts of the enclosing system (technical internals).
Relationship:
    source=[ArchitectureElement:QualifiedName] '->' target=[ArchitectureElement:QualifiedName]
        label=STRING?
        ('{' statements+=(TechnologyStatement | CommonStatement)* '}')?;

CategoryStatement:
    'category' value=Value;

VendorStatement:
    'vendor' value=STRING;

OwnerStatement:
    'owner' target=[OrgElement:QualifiedName];

LevelStatement:
    'level' value=INT;

SitesStatement:
    'sites' targets+=[OrgElement:QualifiedName] (',' targets+=[OrgElement:QualifiedName])*;

SupportsStatement:
    'supports' targets+=[Capability:QualifiedName] (',' targets+=[Capability:QualifiedName])*;

ExternalStatement:
    {infer ExternalStatement} 'external';

TechnologyStatement:
    'technology' value=STRING;

// ── Stammdaten and transaction data (spec §8) ───────────────────────────────────────────────

MasterData:
    'masterData' name=Id displayName=STRING '{'
        ( groups+=AttributeGroup
        | fields+=DataField
        | statements+=( KeyStatement | OwnerStatement | GroupStatement | AliasesStatement
                      | CaveatStatement | CommonStatement )
        )*
    '}';

// `group` = attribute group (Sicht). Without groups, the object-level group statements and fields
// describe one implicit group.
AttributeGroup:
    'group' name=Id displayName=STRING ('{'
        (fields+=DataField | statements+=(GroupStatement | CommonStatement))*
    '}')?;

TransactionData:
    'transactionData' name=Id displayName=STRING ('{'
        ( fields+=DataField
        | statements+=( OriginStatement | GrainStatement | HeaderStatement | SnapshotStatement
                      | AliasesStatement | CaveatStatement | CommonStatement )
        )*
    '}')?;

// The grain's label (spec §8, spec 1.1): `grain "Eine Zeile je Rechnungsposition"`. The grain
// itself is the record's key fields plus its header's (through `partOf`).
GrainStatement:
    'grain' value=STRING;

// The header of transaction data (spec 1.1): `partOf rechnung`. A line inherits the header's key
// and dimensions and reaches the header's fields, never the other way. Its own statement type,
// not the department's `PartOfStatement`: it accepts transactionData only (C4V-REF-002), and a
// cycle is C4V-MD-007.
HeaderStatement:
    'partOf' target=[DataElement:QualifiedName];

// `snapshot periodic`: the records are periodic snapshots (Bestand, offene Posten), never summed
// over time. A closed value set (C4V-VAL-001) with one value in spec 1.1.
SnapshotStatement:
    'snapshot' value=Value;

// A field of the object's record (spec §8, spec 1.1), in a group, in an implicit group (at object
// level of a masterData without groups) or in transaction data. Keyed per object
// (`field:kunde.nummer`), not by group, so a field keeps its key when it moves group (ADR-0040).
// Its own type, not a `DataElement`: `carries`, `reads` and `writes` do not accept it
// (C4V-REF-002); an object-level field beside groups is C4V-MD-006.
DataField:
    'field' name=Id displayName=STRING ('{'
        statements+=( FieldKeyStatement | TypeStatement | FieldUnitStatement | ValueStatement
                    | ReferencesStatement | AliasesStatement | CaveatStatement | CommonStatement )*
    '}')?;

// `key`: the field is a key field of its object's record (several make a compound key). A flag,
// unlike the object's `key "Kundennummer"`, which stays the object's label.
FieldKeyStatement:
    {infer FieldKeyStatement} 'key';

// `type text | number | amount | quantity | date | datetime | boolean | code | site | legalEntity`:
// a closed value set (C4V-VAL-001). `site` and `legalEntity` are org dimensions.
TypeStatement:
    'type' value=Value;

// The field's unit: a literal (`unit "EUR"`) or a field of the same record (`unit waehrung`),
// resolved among the fields of the enclosing object (the `record` scope level, spec §4).
FieldUnitStatement:
    'unit' (value=STRING | target=[DataField:Id]);

// One code of the field's code list: `value "MB" "Maschinenbau"`, or the code alone
// (`value "MB"`). Repeated statements add codes.
ValueStatement:
    'value' code=STRING label=STRING?;

// What the field references: a masterData (a dimension, a code table; its own object: a
// parent-child hierarchy) or a transactionData (a related fact). A group is C4V-REF-002.
ReferencesStatement:
    'references' target=[DataElement:QualifiedName];

// Statements of an attribute group, also allowed on the object for the implicit group.
GroupStatement:
    LeadingStatement | MaintainedByStatement | ConsumersStatement | AttributesStatement;

// One reference per statement; a repeated `leading` reaches the model rule C4V-MD-002.
LeadingStatement:
    'leading' target=[ArchitectureElement:QualifiedName];

MaintainedByStatement:
    'maintainedBy' targets+=[OrgElement:QualifiedName] (',' targets+=[OrgElement:QualifiedName])*;

ConsumersStatement:
    'consumers' targets+=[ArchitectureElement:QualifiedName]
        (',' targets+=[ArchitectureElement:QualifiedName])*;

AttributesStatement:
    'attributes' values+=STRING (',' values+=STRING)*;

KeyStatement:
    'key' value=STRING;

OriginStatement:
    'origin' target=[ArchitectureElement:QualifiedName];

// ── Interfaces (spec §9) ────────────────────────────────────────────────────────────────────

Interface:
    'interface' name=Id
        source=[ArchitectureElement:QualifiedName]
        ('->' | bidirectional?='<->')
        target=[ArchitectureElement:QualifiedName]
        displayName=STRING
    ('{'
        statements+=( ProtocolStatement | FormatStatement | TriggerStatement | MiddlewareStatement
                    | CarriesStatement | OwnerStatement | CommonStatement )*
    '}')?;

ProtocolStatement:
    'protocol' value=Value;

FormatStatement:
    'format' value=Value;

// `trigger event` or `trigger schedule "alle 15 Minuten"`.
TriggerStatement:
    'trigger' (value='schedule' schedule=STRING | value=Value);

MiddlewareStatement:
    'middleware' target=[ArchitectureElement:QualifiedName];

CarriesStatement:
    'carries' targets+=[DataElement:QualifiedName] (',' targets+=[DataElement:QualifiedName])*;

// ── Capabilities (spec §10) ─────────────────────────────────────────────────────────────────

Capability:
    'capability' name=Id displayName=STRING ('{'
        (children+=Capability | statements+=CommonStatement)*
    '}')?;

// ── Value streams (spec §13, spec 1.3 and 1.4, ADR-0043) ────────────────────────────────────────────

// An end-to-end flow of the company (Order-to-Cash) cut into ordered stages; the written order is
// the stage order. Only in catalog files (C4V-FILE-002 elsewhere); never `local`, never in a
// department block (C4V-SYN-001). Key `valueStream:<id>`.
ValueStream:
    'valueStream' name=Id displayName=STRING '{'
        (stages+=Stage | statements+=(StreamTargetStatement | CommonStatement))*
    '}';

// A stage of a value stream; key `stage:<stream>.<stage>`, referenced only by that full path
// (a process's `stage o2c.auftrag`). Stages do not nest.
Stage:
    'stage' name=Id displayName=STRING ('{'
        statements+=(StreamTargetStatement | CommonStatement)*
    '}')?;

// The target of a value stream or a stage (spec 1.4): the systems or system categories its steps
// should run in (`expects`), those they should not (`avoids`), and free-text guidelines for
// readers and the AI (`guideline`, never measured). Repeated lines add up.
StreamTargetStatement:
    ExpectsStatement | AvoidsStatement | GuidelineStatement;

ExpectsStatement:
    'expects' ( 'category' values+=Value (',' values+=Value)*
              | 'system' targets+=[ArchitectureElement:QualifiedName]
                    (',' targets+=[ArchitectureElement:QualifiedName])* );

AvoidsStatement:
    'avoids' ( 'category' values+=Value (',' values+=Value)*
             | 'system' targets+=[ArchitectureElement:QualifiedName]
                   (',' targets+=[ArchitectureElement:QualifiedName])* );

GuidelineStatement:
    'guideline' value=(STRING | TEXT_BLOCK);

// ── Shop floor (spec §11) ───────────────────────────────────────────────────────────────────

Zone:
    'zone' name=Id displayName=STRING ('{'
        statements+=(SiteStatement | LevelStatement | CommonStatement)*
    '}')?;

Asset:
    'asset' name=Id displayName=STRING ('{'
        statements+=(KindStatement | ZoneStatement | LevelStatement | VendorStatement | CommonStatement)*
    '}')?;

SiteStatement:
    'site' target=[OrgElement:QualifiedName];

KindStatement:
    'kind' value=Value;

ZoneStatement:
    'zone' target=[ArchitectureElement:QualifiedName];

// ── Physical schemas (spec §8, spec 1.2) ────────────────────────────────────────────────────

// One physical schema of one system or container (ADR-0042 §1): the display name is the physical
// schema name. Only in catalog files (C4V-FILE-002 elsewhere); never `local`, never in a
// department block (C4V-SYN-001). Its `system` accepts a system or a container (C4V-REF-002).
Schema:
    'schema' name=Id displayName=STRING '{'
        ( tables+=Table
        | statements+=( SystemStatement | DatabaseStatement | LandingStatement | DialectStatement
                      | CaveatStatement | CommonStatement )
        )*
    '}';

// A table of the schema; the display name is its physical name. Key `schema:<schema>.<table>`.
// Its `kind` has the closed set {`date`} (the date dimension, spec 1.2, ADR-0042 §6).
Table:
    'table' name=Id displayName=STRING ('{'
        ( columns+=Column
        | statements+=( HoldsStatement | KindStatement | LoadsFromStatement | DbtStatement
                      | CaveatStatement | CommonStatement )
        )*
    '}')?;

// A column of the table; the display name is its physical name. Key
// `schema:<schema>.<table>.<column>`.
Column:
    'column' name=Id displayName=STRING ('{'
        statements+=( ColumnKeyStatement | DatatypeStatement | MapsStatement
                    | ColumnReferencesStatement | SurrogateStatement | HistoryStatement
                    | CaveatStatement | CommonStatement )*
    '}')?;

// What the table stores (spec 1.2, ADR-0042 §2): a masterData, a group or a transactionData
// (`holds rechnung`), or an org dimension, the keyword `site` or `legalEntity` (`holds site`). The
// keywords are an alternative beside the cross-reference, never values of `Value`, so
// `keywordsOf('Value')` stays as spec 1.1 left it. Repeated statements add.
HoldsStatement:
    'holds' (targets+=[DataElement:QualifiedName] | org+=('site' | 'legalEntity'));

// `key`: the column is part of the table's key (several make a compound key). A flag.
ColumnKeyStatement:
    {infer ColumnKeyStatement} 'key';

// The column's physical type as text (`datatype "NVARCHAR(10)"`), never checked.
DatatypeStatement:
    'datatype' value=STRING;

// The field the column stores, a field path (`maps rechnung.nummer`, `maps rechnung.kunde ->
// branche`; ADR-0040 §4): the start field by its object's path or a line's header, then one `->`
// hop per reference. Its canonical form drops a header hop and a trailing hop to the single key
// field of the referenced object (C4V-SRC-015).
MapsStatement:
    'maps' path=FieldPath;

// A physical foreign key (spec 1.2, ADR-0042 §2): the `key` column of another table the column
// points to (`references bi_mart.dim_kunde.kunde_key`, inside its own schema block also
// `dim_kunde.kunde_key`). The position accepts a column; a table or a schema is C4V-REF-002. On
// such a column `maps` names the role the key stands for, not its value. The field's
// `references` (`ReferencesStatement`) is another statement with the same keyword.
ColumnReferencesStatement:
    'references' target=[PhysicalElement:QualifiedName];

// `surrogate`: the key column is a DWH-generated key that maps nothing. A flag.
SurrogateStatement:
    {infer SurrogateStatement} 'surrogate';

// `history from | to | current`: a validity column of a dimension (ADR-0042 §4); a closed value
// set (C4V-VAL-001).
HistoryStatement:
    'history' value=Value;

// The tables the table loads from (spec 1.2, ADR-0042 §7): `loadsFrom erp_dbo.rechnungsposition,
// erp_dbo.rechnungskopf`, inside its own schema block also `rechnungskopf`. Read transitively; a
// self-load is allowed (incremental), a cycle of two or more tables is C4V-SRC-006. The position
// accepts a table (C4V-REF-002 for a schema or a column). Repeated statements add.
LoadsFromStatement:
    'loadsFrom' targets+=[PhysicalElement:QualifiedName] (',' targets+=[PhysicalElement:QualifiedName])*;

// The dbt model of a DWH table (`dbt "fct_sales"`, ADR-0042 §9): a dbt node name, unique per
// system (C4V-SRC-018); on a source table it has no meaning (C4V-SRC-017).
DbtStatement:
    'dbt' value=STRING;

// The database the schema is in (`database "ERPDB"`); optional.
DatabaseStatement:
    'database' value=STRING;

// Where the schema's loads land (`landing "BIDW" "raw_erp"`): the database, then the schema.
LandingStatement:
    'landing' database=STRING schema=STRING;

// `dialect tsql | postgres | oracle | hana | db2 | snowflake | databricks | bigquery | duckdb`:
// overrides the dialect the container's `technology` gives; a closed value set (C4V-VAL-001).
DialectStatement:
    'dialect' value=Value;

// ── Departments (spec §12) ──────────────────────────────────────────────────────────────────

// The block with the display name is the department's declaration; blocks without one are
// contributions from further files of the same folder (spec §3). `local` declarations reuse the
// catalog rules; being in `locals` is what makes them department-scoped.
Department:
    'department' name=Id displayName=STRING? '{'
        ( roles+=Role
        | 'local' locals+=(System | Interface | MasterData | TransactionData)
        | processes+=Process
        | measures+=Measure
        | reports+=Report
        | documents+=Document
        | statements+=(PartOfStatement | SitesStatement | UsesStatement | CommonStatement)
        )*
    '}';

Role:
    'role' name=Id displayName=STRING ('{'
        statements+=(CountStatement | UsesStatement | CommonStatement)*
    '}')?;

PartOfStatement:
    'partOf' target=[OrgElement:QualifiedName];

CountStatement:
    'count' value=INT;

// ── Measures (spec §12.1, spec 1.1) ─────────────────────────────────────────────────────────

// A KPI (Kennzahl) of the department: only the display name is required, so a measure is valid
// before any data is modelled (C4V-KPI-001 asks for its definition). Ids are global, as process
// ids; never `local`, never in the catalog (ADR-0040).
Measure:
    'measure' name=Id displayName=STRING ('{'
        statements+=( UnitStatement | DirectionStatement | TargetStatement | AliasesStatement
                    | CaveatStatement | QuestionStatement | FromStatement | AggregationStatement
                    | TimeStatement | OverTimeStatement | ByStatement | WhereStatement
                    | FormulaStatement | CommonStatement )*
    '}')?;

// The data the measure is computed from: a numeric field (`from rechnungsposition.nettowert`), or
// a transactionData or masterData to count (`from kundenauftrag` with `aggregation count`).
FromStatement:
    'from' target=[MeasureSource:QualifiedName];

// `aggregation sum | count | distinct | average | min | max`: how the records are aggregated; a
// closed value set (C4V-VAL-001).
AggregationStatement:
    'aggregation' value=Value;

// The time field the measure is reported over, a field path (`time rechnung.datum`,
// `time rechnungsposition.rechnung -> datum`). Without it, the measure's fact's only date field
// (spec 1.1).
TimeStatement:
    'time' path=FieldPath;

// A breakdown of the measure, a field path (`by rechnung.kunde -> branche`); repeated statements
// add breakdowns.
ByStatement:
    'by' path=FieldPath;

// A filter of the measure: a field path over a `code` or `boolean` field, `in` or `not in` a list
// of values (`where rechnung.art not in "IC"`); repeated statements are ANDed. A value is a
// string, or an identifier for its text (`true`, `false` of a boolean field).
WhereStatement:
    'where' path=FieldPath (negated?='not')? 'in' values+=(STRING | Id) (',' values+=(STRING | Id))*;

// A field path (spec 1.1, ADR-0040 §4): the start, a field by its object's path or a line's
// header (`rechnungsposition.rechnung`), then one `->` hop per reference, each resolved among the
// fields of the object the segment before references (the `path` scope level, spec §4), so every
// hop is many-to-one.
FieldPath:
    start=[PathStartTarget:QualifiedName] ('->' hops+=PathHop)*;

// One `->` hop of a field path: a field of the object the segment before references.
PathHop:
    target=[DataField:Id];

// A measure computed from other measures (spec 1.1, ADR-0040 §5): an arithmetic expression over
// measure references and numbers (`formula offene_posten / nettoumsatz * 90`). `*` and `/` bind
// before `+` and `-`, both left to right, and parentheses group. The two precedence levels are
// lists, not binary nodes, so a long chain (`a + b + c + …`) is one node and the syntax tree
// nests only with the parentheses, which the lexer limits to `MAX_PARENTHESIS_DEPTH`.
FormulaStatement:
    'formula' expression=FormulaSum;

// Operands joined by `+` and `-`: `operators[i]` stands between `operands[i]` and
// `operands[i + 1]`.
FormulaSum:
    operands+=FormulaProduct (operators+=('+' | '-') operands+=FormulaProduct)*;

// Operands joined by `*` and `/`.
FormulaProduct:
    operands+=FormulaFactor (operators+=('*' | '/') operands+=FormulaFactor)*;

FormulaFactor:
    FormulaNumber | FormulaOperand | FormulaGroup;

// A number: an integer or a decimal with a point (`90`, `0.5`), kept as written.
FormulaNumber:
    value=NumberText;

// A measure the formula computes with (namespace `measure`): rename and diff follow it.
FormulaOperand:
    target=[Measure:QualifiedName];

// `( … )`: a part of the formula computed first.
FormulaGroup:
    '(' expression=FormulaSum ')';

// `overTime sum | last | first | average`: how the measure is aggregated over time (`last` for a
// stock, never summed over months); a closed value set (C4V-VAL-001).
OverTimeStatement:
    'overTime' value=Value;

// The unit of the result: a literal (`unit "EUR"`) or a field path to the field that holds it
// row by row (`unit rechnung.waehrung`, spec 1.1).
UnitStatement:
    'unit' (value=STRING | path=FieldPath);

// `direction up | down`: which way is better; a closed value set (C4V-VAL-001).
DirectionStatement:
    'direction' value=Value;

// The target as free text (`target "≥ 95 %"`), never checked against data.
TargetStatement:
    'target' value=STRING;

// Other names the business uses (`aliases "Umsatz", "Net sales"`).
AliasesStatement:
    'aliases' values+=STRING (',' values+=STRING)*;

// A pitfall of reading the number; repeated statements add caveats.
CaveatStatement:
    'caveat' value=STRING;

// An example question the measure answers; repeated statements add questions.
QuestionStatement:
    'question' value=STRING;

// ── Reports (spec §12.2, spec 1.1) ──────────────────────────────────────────────────────────

// A report (Bericht) of the department: the tool it runs on, the KPIs it shows, who receives it
// and its rhythm. Only the display name is required. Ids are global, as measure ids; never
// `local`, never in the catalog (ADR-0040). Its `system` accepts only systems (C4V-REF-002), a
// `local` one too (C4V-KPI-010); `trigger` is the interface's statement (spec §9).
Report:
    'report' name=Id displayName=STRING ('{'
        statements+=( SystemStatement | MeasuresStatement | RecipientsStatement | TriggerStatement
                    | AliasesStatement | CommonStatement )*
    '}')?;

// The KPIs a report shows (`measures nettoumsatz, dso`).
MeasuresStatement:
    'measures' targets+=[Measure:QualifiedName] (',' targets+=[Measure:QualifiedName])*;

// Who receives a report: departments, roles and actors (`recipients geschaeftsfuehrung, gf`).
RecipientsStatement:
    'recipients' targets+=[Performer:QualifiedName] (',' targets+=[Performer:QualifiedName])*;

// ── Processes (spec §13) ────────────────────────────────────────────────────────────────────

// Steps keep their written order: without BPMN it is the execution order.
Process:
    'process' name=Id displayName=STRING '{'
        ( lanes+=Lane
        | steps+=Step
        | statements+=( CategoryStatement | BpmnStatement | CapabilitiesStatement
                      | StageStatement | TriggersStatement | NotTriggersStatement | CommonStatement )
        )*
    '}';

// A BPMN lane or participant and the one role, actor or department that works in it.
Lane:
    'lane' name=BpmnId '{' performer=(RoleStatement | ActorStatement | DepartmentStatement) '}';

// With BPMN, `name` is the id of a BPMN flow node and the BPMN file supplies the display name;
// without BPMN, `name` is a plain id and the display name is required (C4V-PR-006).
Step:
    'step' name=BpmnId displayName=STRING? ('{'
        statements+=( SystemStatement | ReadsStatement | WritesStatement | ViaStatement
                    | RoleStatement | ManualStatement | CallsStatement | CommonStatement )*
    '}')?;

BpmnStatement:
    'bpmn' value=STRING;

CapabilitiesStatement:
    'capabilities' targets+=[Capability:QualifiedName] (',' targets+=[Capability:QualifiedName])*;

// The process's place on a value stream (spec 1.3): one stage by its full path `<stream>.<stage>`;
// repeated for other value streams (one per stream counts, C4V-VS-002).
StageStatement:
    'stage' target=[Stage:QualifiedName];

// The follow-up processes (spec 1.3): any department's, by their global id; predecessors are
// derived. Repeated statements add up.
TriggersStatement:
    'triggers' targets+=[Process:QualifiedName] (',' targets+=[Process:QualifiedName])*;

// The hand-off hints the process declines for good (spec 1.3, ADR-0043 §5).
NotTriggersStatement:
    'notTriggers' targets+=[Process:QualifiedName] (',' targets+=[Process:QualifiedName])*;

SystemStatement:
    'system' target=[ArchitectureElement:QualifiedName];

ReadsStatement:
    'reads' targets+=[DataElement:QualifiedName] (',' targets+=[DataElement:QualifiedName])*;

WritesStatement:
    'writes' targets+=[DataElement:QualifiedName] (',' targets+=[DataElement:QualifiedName])*;

ViaStatement:
    'via' targets+=[Interface:QualifiedName] (',' targets+=[Interface:QualifiedName])*;

RoleStatement:
    'role' target=[Performer:QualifiedName];

// The process that describes the step in full (spec 1.5, ADR-0048), of any department. A BPMN call
// activity is never read as this link.
CallsStatement:
    'calls' target=[Process:QualifiedName];

ActorStatement:
    'actor' target=[ArchitectureElement:QualifiedName];

DepartmentStatement:
    'department' target=[OrgElement:QualifiedName];

// Performed without IT (paper, phone).
ManualStatement:
    {infer ManualStatement} 'manual';

// ── Documents (spec §13, spec 1.6, ADR-0049) ────────────────────────────────────────────────────────

// A work instruction, a test case or a guide to a system: in a department block (key
// `document:<department>.<id>`) or at the top level of a catalog file (key `document:<id>`); never
// `local`. Its text is the Markdown `file`, or stays in another system (`url`, a common statement).
// `kind` is required (C4V-SYN-001 at the document without one, linking-checks.ts); its closed set
// depends on the place (C4V-VAL-001).
Document:
    'document' name=Id displayName=STRING '{'
        statements+=( KindStatement | FileStatement | DescribesStatement | DescribesInterfaceStatement
                    | CommonStatement )*
    '}';

// The document's text, a path relative to the declaring file as `bpmn`'s.
FileStatement:
    'file' value=STRING;

// What the document belongs to, one target per line: a process of the department, one step of it by
// its id in quotes, or in the catalog a system or a module.
DescribesStatement:
    'describes' target=[DescribedElement:QualifiedName] ('step' step=STRING)?;

// An interface of the catalog: it may share its id with a system (spec §4), so the word says it.
DescribesInterfaceStatement:
    'describes' 'interface' target=[Interface:QualifiedName];

// ── Common attributes (spec §5) ─────────────────────────────────────────────────────────────

CommonStatement:
    DescriptionStatement | TagsStatement | UrlStatement | PropertiesStatement;

DescriptionStatement:
    'description' value=(STRING | TEXT_BLOCK);

TagsStatement:
    'tags' values+=STRING (',' values+=STRING)*;

UrlStatement:
    'url' value=STRING;

PropertiesStatement:
    'properties' '{' entries+=PropertyEntry* '}';

PropertyEntry:
    key=(Id | STRING) value=STRING;

// `propertyScale criticality "niedrig", "mittel", "hoch"`: the values of a property, from lowest
// to highest (spec §5). A catalog declaration without a key: no element, no reference target.
PropertyScale:
    'propertyScale' property=(Id | STRING) values+=STRING (',' values+=STRING)*;

// ── Names and values ────────────────────────────────────────────────────────────────────────

// An identifier (spec §2): `ID` or a soft keyword. Soft keywords are the words the language adds after
// spec 1.0 (`SOFT_KEYWORDS` of `@c4visual/model`, exactly this list: test/dsl-keywords.test.ts); they
// are keywords only where their statement starts, so every id position still accepts them and a
// workspace of an earlier version keeps compiling. Not reserved words (`reservedWords()`). Every `name=`,
// path segment, BPMN id, `properties` key and `propertyScale` property is an `Id`, never a bare
// `ID`.
Id returns string:
    ID | 'aggregation' | 'aliases' | 'avoids' | 'by' | 'calls' | 'caveat' | 'column' | 'database'
    | 'datatype' | 'dbt' | 'describes' | 'dialect' | 'direction' | 'document' | 'expects' | 'field'
    | 'file' | 'formula' | 'from' | 'grain' | 'guideline' | 'history' | 'holds' | 'in' | 'landing'
    | 'loadsFrom' | 'maps' | 'measure' | 'measures' | 'not' | 'notTriggers' | 'overTime' | 'question'
    | 'recipients' | 'references' | 'report' | 'schema' | 'snapshot' | 'stage' | 'surrogate' | 'table'
    | 'target' | 'time' | 'triggers' | 'type' | 'unit' | 'value' | 'valueStream' | 'where';

// `id` or `id.id(.id)*`: parts (`erp.pps`) and department-scoped elements (`vertrieb.innendienst`).
QualifiedName returns string:
    Id ('.' Id)*;

// A member of a value set, checked by validation. Keywords that are also values are soft here:
// the step keyword `manual` stays a value in `protocol manual` / `trigger manual`, and `count`,
// `site` and `legalEntity` are values of the closed sets spec 1.1 adds (`aggregation count`,
// `type site`, `type legalEntity`). They stay reserved words as ids.
Value returns string:
    Id | 'manual' | 'count' | 'site' | 'legalEntity';

// A number as written (`90`, `0.5`): its text, so no runtime's number formatting enters the
// model (invariant 2).
NumberText returns string:
    DECIMAL | INT;

// A BPMN element id: an identifier, or a string for ids outside the identifier syntax
// (`step "sid-4F2A-91C3"`). The value is the id without the quotes.
BpmnId returns string:
    Id | STRING;

// ── Terminals (spec §2) ─────────────────────────────────────────────────────────────────────

hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;

terminal ID: /[A-Za-z_][A-Za-z0-9_]*/;
// Must precede INT: the lexer takes the first matching terminal, and `0.5` starts with `0`.
terminal DECIMAL: /[0-9]+\.[0-9]+/;
terminal INT returns number: /[0-9]+/;
// Must precede STRING: the lexer takes the first matching terminal, and `"""` starts with `""`.
terminal TEXT_BLOCK: /"""[\s\S]*?"""/;
terminal STRING: /"(\\.|[^"\\\r\n])*"/;
