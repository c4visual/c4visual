# Diagnostics

<p class="lead">Every finding C4visual reports, by its code: what it means and how serious it is.</p>

C4visual checks the whole model every time it compiles a version. Each finding has a stable
code, such as `C4V-MD-001`, a severity and a message in German or English. The code never
changes and is never reused, so you can search for it, filter by it and name it in a ticket.

The messages below are the English ones the app shows; *words in italics* stand for the names
in your model. The [language specification](language-specification.md#15-diagnostics) states
each rule exactly.

## Severity

| Severity | Means | What happens |
|---|---|---|
| **Error** | The model is wrong or incomplete here | A change that adds an error is refused, whichever way it comes in: the editor, a form, an upload, an import, MCP or git push. Errors that are already there do not block other changes. |
| **Warning** | Something is probably wrong or missing | Shown everywhere; never blocks a change. `c4visual validate --max-warnings <n>` fails a CI run above a count. |
| **Info** | Worth knowing, often a gap to fill later | Never blocks a change. |

## Where findings show

- **Diagnostics** in the app lists every finding of the version you look at, filtered by
  severity or department. Management sees the counts, KeyUsers their own department's findings,
  Experts every finding. On a writable version, **Record data flow** opens the responsible
  department's form with both systems and the data filled in. Recording a manual transfer keeps
  its warning visible. **Review successor** opens the suggested hand-off on its process for
  confirmation or dismissal. Experts in Expert mode can also use **Review local element** to
  promote or map the tool behind a finding. Each action follows the access rules of its form.
- **The editor** and the **VS Code extension** underline the finding in the file, as you type.
- **`c4visual validate`** prints them on the command line and in CI
  ([CLI reference](cli.md#c4visual-validate)).
- **MCP** clients read them with `list_diagnostics`, and check a change before it is saved with `validate_dsl`.

## Find a code

| Prefix | Area |
|---|---|
| `C4V-SYN` | [Syntax](#syn-syntax) |
| `C4V-REF` | [References](#ref-references) |
| `C4V-ID` | [Identifiers](#id-identifiers) |
| `C4V-FILE` | [Files and layout](#file-files-and-layout) |
| `C4V-ORG` | [Organization](#org-organization) |
| `C4V-SYS` | [Systems](#sys-systems) |
| `C4V-VAL` | [Values and properties](#val-values-and-properties) |
| `C4V-MD` | [Master data and transaction data](#md-master-data-and-transaction-data) |
| `C4V-IF` | [Interfaces](#if-interfaces) |
| `C4V-LOC` | [Local elements (shadow IT)](#loc-local-elements-shadow-it) |
| `C4V-PR` | [Processes and BPMN](#pr-processes-and-bpmn) |
| `C4V-CAP` | [Capabilities](#cap-capabilities) |
| `C4V-DOC` | [Documents](#doc-documents) |
| `C4V-OT` | [Shop floor (OT)](#ot-shop-floor-ot) |
| `C4V-KPI` | [KPIs and reports](#kpi-kpis-and-reports) |
| `C4V-SRC` | [Physical sources and the DWH](#src-physical-sources-and-the-dwh) |
| `C4V-VS` | [Value streams and hand-offs](#vs-value-streams-and-hand-offs) |

## SYN: Syntax

The text of a file cannot be read as the language. C4visual reads the rest of the file where it can, so fix the first syntax error first: later ones often follow from it. The rules: [specification](language-specification.md#2-lexical-structure).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-SYN-001 | error | Syntax error at “*found*”: the statement is incomplete or not allowed here. Expected: *expected*. |
| C4V-SYN-002 | warning | “*keyword*” is written more than once in this block. Only the first one takes effect, so this one is ignored. |
| C4V-SYN-003 | error | Unknown character “*found*”. Outside quoted text the language uses only the letters A–Z without umlauts or accents (write ä, ö, ü, ß as ae, oe, ue, ss), digits and underscores; text goes in straight quotes ("…"), and statements need no “;” at the end. |
| C4V-SYN-004 | error | “*found*” is a keyword of the language and cannot be used as an ID here. Choose another ID, for example “*example*”; as a key in “properties”, write it in quotes ("*found*"). |
| C4V-SYN-005 | error | Blocks are nested more than *max* levels deep here. The file is read up to this block and the rest is left out. Use fewer levels, for example in the capability tree. |
| C4V-SYN-006 | error | This file cannot be read: one of its texts is too long (several million characters). The whole file is left out. |
| C4V-SYN-007 | error | The parentheses of a formula are nested more than *max* levels deep here. The file is read up to this parenthesis and the rest is left out. Write the formula with fewer parentheses. |

## REF: References

A name in a file points to nothing, or to the wrong kind of element. The message suggests the nearest name when there is one. The rules: [specification](language-specification.md#4-names-namespaces-and-references).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-REF-001 | error | Unknown reference: “*reference*” was not found. |
| C4V-REF-002 | error | “*reference*” has the wrong kind here (*kind*). Allowed for “*keyword*”: *expected*. |
| C4V-REF-003 | error | A relationship in the system “*system*” refers to “*element*”, a part of another system. A relationship (->) relates only the parts of its own system; systems are connected by an interface. |

## ID: Identifiers

An ID is taken twice or breaks the naming convention. IDs are stable keys: rename one with the editor's rename (F2), which rewrites every reference. The rules: [specification](language-specification.md#4-names-namespaces-and-references).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-ID-001 | error | The ID “*id*” is used twice: it is already declared in “*file*”. |
| C4V-ID-002 | info | The ID “*id*” does not follow the lower_snake_case convention (lowercase letters, digits and underscores). |
| C4V-ID-003 | error | The department “*department*” has the same ID as the catalog element “*element*”, which makes dotted references ambiguous. Rename one of the two IDs. |

## FILE: Files and layout

A file or a block sits in the wrong place of the workspace. The rules: [specification](language-specification.md#3-files-and-workspace-layout).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-FILE-001 | error | The department “*department*” is in the folder “departments/*folder*/”. The block's ID must match the folder name. |
| C4V-FILE-002 | error | “*kind* *id*” is not allowed here. Catalog elements belong in “catalog/” (in department files only with “local”), departments in their folder under “departments/”, and the documents of a department inside its “department” block. |
| C4V-FILE-003 | error | The department “*department*” must be declared exactly once with a display name. Further blocks without a name only add to that declaration. |
| C4V-FILE-004 | error | A contribution block of the department “*department*” sets “*keyword*”. Only the declaration with a display name may set it; its value stays in effect. |
| C4V-FILE-005 | error | “*file*” is missing or does not set a supported DSL version (“dslVersion”: “*dsl version*”; supported: *supported*). Nothing else is checked until it does. |
| C4V-FILE-006 | warning | The file “*file*” is outside the workspace folders and is ignored. .c4v files belong in “catalog/” or “departments/&lt;department&gt;/”, .bpmn files in “departments/&lt;department&gt;/”. |

## ORG: Organization

The company and its departments do not form one tree. The rules: [specification](language-specification.md#6-organization-and-actors).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-ORG-001 | error | Cycle in the department hierarchy (partOf): *cycle*. |
| C4V-ORG-002 | error | Exactly one company must be declared; found: *companies*. |

## SYS: Systems

A system lacks what an architecture review asks for first. The rules: [specification](language-specification.md#7-systems).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-SYS-001 | warning | The system “*system*” has no accountable department (owner). |
| C4V-SYS-002 | info | The system “*system*” is not used by any role, actor, department or process. |

## VAL: Values and properties

A value is outside the values a statement or a property allows. VAL-008 and VAL-009 depend on a date: they appear on the Diagnostics page and with `c4visual validate` (`--today` sets the date), never in a compile of the files alone, so the VS Code extension does not show them. The rules: [specification](language-specification.md#5-common-attributes).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-VAL-001 | error | “*value*” is not a valid value for “*keyword*”, so it is ignored. Allowed: *expected*. |
| C4V-VAL-002 | info | “*value*” is not a known system category, so it sets neither the icon nor the default ISA-95 level. Your own categories are allowed; check the spelling. |
| C4V-VAL-003 | warning | “*value*” is not on the value scale of the property “*property*”, so it is not ranked. Values from lowest to highest: *expected*. |
| C4V-VAL-004 | warning | The value scale of the property “*property*” is already declared in “*file*”; only the first declaration counts. |
| C4V-VAL-005 | warning | The property “*property*” expects *value format*; “*value*” is not. |
| C4V-VAL-006 | warning | “*value*” is not a known value of the property “*property*”. Known values: *expected*. A value scale (propertyScale) declares your own values. |
| C4V-VAL-007 | info | The system “*system*” is marked end of life (lifecycle end_of_life), but processes still use it. |
| C4V-VAL-008 | info | Vendor support for the system “*system*” ended on *date*, but processes still use it. |
| C4V-VAL-009 | info | The contract for “*element*” ends on *date*, which is within its notice period (months: *months*). |

## MD: Master data and transaction data

The Stammdaten rules: exactly one leading system per attribute group, and the data reaches the systems that use it. The rules: [specification](language-specification.md#8-stammdaten-and-transaction-data).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-MD-001 | error | The master data “*data*” has no leading system. Every attribute group needs exactly one. |
| C4V-MD-002 | error | The master data “*data*” has more than one leading system (*systems*). Every attribute group needs exactly one. |
| C4V-MD-003 | warning | “*consumer*” consumes the master data “*data*”, but no interface delivers it. |
| C4V-MD-004 | warning | The leading system “*system*” for the master data “*data*” is a local element that has not been reviewed yet (shadow IT). |
| C4V-MD-005 | error | The master data “*data*” has attribute groups, so “leading” and “maintainedBy” belong in the groups, not on the object. |
| C4V-MD-006 | error | The field “*field*” is at object level of the master data “*data*”, which has attribute groups. Fields then belong in a group; otherwise the field has no leading system. |
| C4V-MD-007 | error | Cycle in the transaction data headers (partOf): *cycle*. A line cannot be its own header. |
| C4V-MD-008 | info | The transaction data “*data*” has fields but no key field of its own. Flag the fields that identify a record with “key”. |
| C4V-MD-009 | info | The key “*label*” of the master data “*data*” names none of its key fields. Flag the field of that name with “key”, or declare it. |
| C4V-MD-010 | info | The entry “*attribute*” in the “attributes” of “*data*” has the name of the field “*field*”. The field already describes it: remove the entry. |

## IF: Interfaces

An interface that carries nothing, connects a system to itself or is moved by hand. The rules: [specification](language-specification.md#9-interfaces).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-IF-001 | warning | The interface “*interface*” carries no data: “carries” is missing. |
| C4V-IF-002 | info | “*interface*” is a manual interface: a person moves the data. Consider automating it. |
| C4V-IF-003 | error | The interface “*interface*” connects “*element*” to itself. Source and target must be different. |

## LOC: Local elements (shadow IT)

A department's own tools wait for an Expert's review: promote them to the catalog or map them to an element it already has. The rules: [specification](language-specification.md#14-merge-semantics).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-LOC-001 | warning | “*element*” is a local element of the department “*department*” (shadow IT) awaiting review: promote it to the catalog or map it to a catalog element. |
| C4V-LOC-002 | warning | The local element “*element*” looks like the catalog element “*catalog element*”. If they are the same, map it. |

## PR: Processes and BPMN

The process steps, their BPMN diagram and how data passes between the systems along the flow. PR-003, the manual handover (Medienbruch), is the finding departments look at first. PR-010 and PR-011 concern steps that name a linked process with `calls`. The rules: [specification](language-specification.md#13-processes-and-bpmn-linking).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-PR-001 | error | The BPMN file “*file*” of the process “*process*” was not found. |
| C4V-PR-002 | error | In the process “*process*”, a step or lane refers to “*bpmn id*”, but “*file*” has no element with this ID. |
| C4V-PR-003 | warning | Manual handover (Medienbruch) in the process “*process*”: “*data*” passes from “*from system*” (step “*from step*”) to “*to system*” (step “*to step*”), but no interface carries it. The data is handed over by hand. |
| C4V-PR-004 | info | Not all BPMN tasks of the process “*process*” are mapped to a step (unmapped: *unmapped* of *total*). |
| C4V-PR-005 | warning | In the process “*process*”, the step “*step*” reads “*data*” in “*system*”, which is neither the leading system nor a consumer of this data. |
| C4V-PR-006 | error | The process “*process*” has no BPMN file, so the step “*step*” needs a name. |
| C4V-PR-007 | error | The BPMN file “*file*” of the process “*process*” cannot be read: *reason*. Until it is fixed, the steps run in the order they are written. |
| C4V-PR-008 | info | No process names the BPMN file “*file*”, so it is not evaluated. Link it to a process (“bpmn”) or delete it. |
| C4V-PR-009 | error | The process “*process*” has “*kind* *id*” more than once. Every step and every lane needs its own ID within the process; remove this one or give it another ID. |
| C4V-PR-010 | warning | The process “*process*” calls itself through its steps: *cycle*. A process cannot be part of its own step. Remove one of the calls; if the process starts again afterwards, use “triggers”. |
| C4V-PR-011 | warning | A step of the process “*process*” calls the archived process “*called process*”. An archived process no longer runs, so nothing describes the step. Link the step to another process, remove the link, or restore “*called process*”. |

## CAP: Capabilities

A capability that no system carries. The rules: [specification](language-specification.md#10-capabilities).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-CAP-001 | info | No system or module supports the capability “*capability*” (gap). |

## DOC: Documents

Work instructions, test cases and system guides, and the `.md` files that hold their texts. The rules:
[specification](language-specification.md#documents-spec-16). Only C4V-DOC-001 is an error.

C4V-DOC-006 shows which processes of the value streams have no work instruction. A department gets it once it
has a work instruction of its own, a text or a link. An admin can choose „Always“ („Immer“) or „Never“ („Nie“)
instead, for the whole company or for one department
([Warnings about missing work instructions](../operate/customization.md#warnings-about-missing-work-instructions)).
The page of a process says it in any case.

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-DOC-001 | error | The document “*document*” has no valid text: *reason*. |
| C4V-DOC-002 | info | No document names the file “*file*”, so nobody finds it in the app. Add a “document” that names it with “file”, or delete the file. |
| C4V-DOC-003 | warning | The document “*document*” describes the archived process “*process*”. Assign it to the process that replaces it, or delete it if nobody needs it any more. |
| C4V-DOC-004 | warning | The document “*document*” describes the step “*step*” of the process “*process*”, but the process has no such step. Assign it to the right step, or to the process as a whole. |
| C4V-DOC-005 | warning | The text in “*file*” cannot be read: *reason*. Everything else is read as usual. |
| C4V-DOC-006 | warning | The process “*process*” on the stage “*stage*” has no work instruction, neither for the whole process nor for one of its steps. Write one, or link it with “url” if it is kept in another system. |

The reason of C4V-DOC-001: the file does not exist; it is no `.md` file in the folder of the document's own
area; the document names neither `file` nor `url`; or it names both. The reason of C4V-DOC-005: the file is
not saved as UTF-8 or cannot be opened; it is larger than 1 MB; or its name is not allowed.

## OT: Shop floor (OT)

Shop-floor equipment that reaches the business systems without the operations level in between. The rules: [specification](language-specification.md#11-shop-floor-ot).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-OT-001 | warning | The interface “*interface*” connects “*element*” (level *level*) directly to “*system*” (level 4), bypassing level 3 and the zone boundary. |

## KPI: KPIs and reports

KPIs (`measure`) and reports (`report`): their definitions, their link to the data and whether a report's tool gets the data it shows. The rules: [specification](language-specification.md#measures-spec-11).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-KPI-001 | warning | The KPI “*measure*” has no definition: “description” is missing. Without an agreed definition everyone reads it differently. |
| C4V-KPI-002 | info | The KPI “*measure*” is linked to no data yet: no “from” names the field or the data it is computed from, and no “formula” the KPIs it is computed from. |
| C4V-KPI-003 | error | The KPI “*measure*” computes “*aggregation*” over “*from*”, which is no number, amount or quantity. Give the field a numeric “type”, aggregate a numeric field, or count with “count” or “distinct”. |
| C4V-KPI-004 | warning | The “*keyword*” path of the KPI “*measure*” to “*field*” starts at “*start*”, not at its data “*data*” or a header of it, so it names no field of the records the KPI aggregates. Start the path at a field of “*data*” and follow its references with “->”. |
| C4V-KPI-005 | error | Cycle in the formulas of the KPIs: *cycle*. A KPI cannot be computed from itself. |
| C4V-KPI-006 | warning | The KPI “*measure*” is computed from the periodic snapshot “*data*” but names no “overTime”. Snapshots are never summed over time: say with “overTime last” (or “first”, “average”) which value a quarter or a year shows. |
| C4V-KPI-007 | warning | The KPI “*measure*” names no “time”, and its data “*data*” has *date field count* date fields instead of exactly one, so it is unclear by which date the KPI is reported per month or year. Name the date field with “time”. |
| C4V-KPI-008 | warning | The KPIs “*measure*” and “*other measure*” (department “*other department*”) are both called “*name*”. Agree on one definition or tell the names apart. |
| C4V-KPI-009 | warning | The KPI “*measure*” computes “*aggregation*” over “*field*”, whose unit is held row by row in “*unit field*”, but no “by” breaks it down by that unit, so values in different units are added up. Add “by” with the path to “*unit field*”. |
| C4V-KPI-010 | info | The report “*report*” runs on the local system “*system*”: reporting outside the IT catalog, such as in Excel. Promote the tool to the catalog or move the report to a catalog system. |
| C4V-KPI-011 | warning | The field “*field*” of “*data*” references master data whose key is kept in “*group*”. “*system*”, where the records of “*data*” are created, neither leads, consumes nor receives that group through an interface, so it cannot know the keys. Declare “*system*” as a consumer of the group and the interface that delivers it. |
| C4V-KPI-012 | warning | The report “*report*” shows KPIs computed from “*data*”, but “*system*” receives that data through no interface and does not create it either. Declare the interface that delivers “*data*” to “*system*”. |
| C4V-KPI-013 | warning | The KPI “*measure*” filters “*field*” with “where” on “*value*”, which is not one of the field’s values (*codes*), so the filter does nothing for it. Correct the value or add it to the field’s code list. |
| C4V-KPI-014 | error | The KPI “*measure*” has both a “formula” and “from” (“*from*”). A formula takes its data from the KPIs it names: remove “from”, or the formula. |
| C4V-KPI-015 | warning | The KPI “*measure*” filters with “where” on “*field*”, a field of the type “*field type*”. A filter keeps or drops records by a list of values and is meant for code and yes/no fields: on an amount, a date or a free text it keeps only the records that hit a value exactly. Filter on a code or yes/no field, or give the field the type “code”. |

## SRC: Physical sources and the DWH

Source tables, the data warehouse and their loads, checked against the leading systems, the origins and the interfaces (the Datenhoheit), compared at system level. The rules: [specification](language-specification.md#physical-schemas-spec-12).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-SRC-001 | warning | The source table “*table*” stores “*data*”, but its system “*system*” neither leads that data, creates it, consumes it nor receives it through an interface. Nobody keeps such a copy in step with the leading system. Declare the system as a consumer and the interface that delivers the data, or remove the data from the table. |
| C4V-SRC-002 | warning | The column “*column*” maps a field whose path starts at “*start*”, but its table “*table*” holds neither that data nor a line it is the header of. Start the path at what the table holds, or name that data in the table’s “holds”. |
| C4V-SRC-003 | warning | The DWH table “*table*” loads “*data*” from “*from*”, but its system “*system*” neither leads nor creates that data. Load it from the leading system; if “*system*” receives the data through an interface, it is a copy, not the leading system. |
| C4V-SRC-004 | warning | The dimension table “*table*” loads from several tables, but “*from*” has no column for the key of “*data*” (*fields*). Its rows cannot be matched to the rows of the other tables: the same record would arrive twice or not at all. Add the key column with “maps”. |
| C4V-SRC-005 | warning | The table “*table*” loads “*data*” from “*from*” in another system, but no interface from “*from system*” to “*to system*” carries that data. The load then bypasses every agreed interface, and its rhythm is unknown. Declare the interface that carries the data. |
| C4V-SRC-006 | error | Cycle in the loads of the tables (loadsFrom): *cycle*. A table cannot load from itself through other tables; only an incremental load from the table itself is allowed. |
| C4V-SRC-007 | info | The fact table “*table*” has no column for *fields* (a key of “*data*”): it is aggregated above that data’s grain, one row stands for several records. KPIs from this table cannot be broken down finer than what it keeps. |
| C4V-SRC-008 | error | “*element*” has the same physical name as “*first*”, compared in the SQL dialect’s case rules. Two tables of a schema or two columns of a table need different names. |
| C4V-SRC-009 | info | The KPI “*measure*” uses the field “*field*”, but no table of the system that leads or creates it has a column for it, although a table of that system already stores “*data*”. Add the column with “maps”, so the number can be traced to its source. |
| C4V-SRC-010 | info | The fact table “*table*” has no column for “*role*”, through which “*data*” reaches a dimension. That dimension cannot be joined to the table. Add the column with “maps” (for a surrogate key with “references”). |
| C4V-SRC-011 | warning | The fact table “*table*” has no column for “*field*”, the time of the KPI “*measure*”: no column without “references” maps it. Without the date the KPI cannot be reported over time from this table, and the date dimension cannot be joined. Add the date column beside the date key. |
| C4V-SRC-012 | info | The dimension table “*table*” has a surrogate key, but no column holds the business key: none maps a key field of what the table holds. Its rows cannot be matched to the records of the source systems, and no join by business key can be derived. Add a column that maps the key field. |
| C4V-SRC-013 | warning | The column “*column*” maps the same field “*field*” as “*first*” in the same table. The origin of a value would then be ambiguous: only one column of a table maps a field. |
| C4V-SRC-014 | error | The schema “*schema*” describes the same physical schema as “*first*” (the same system, database and schema name). Every physical schema has exactly one block; its tables belong in “*first*”. |
| C4V-SRC-015 | info | The “maps” path of the column “*column*” has a shorter form with the same meaning: “*canonical*”. A path through a line’s header starts at the header, and a last hop to the single key field of the referenced object is left out. |
| C4V-SRC-016 | warning | Where the column “*column*” loads its value “*field*” from is ambiguous: from *columns*. Neither the leading system, the creating system nor what the tables hold decides between them. Load the column from one of these tables or from the leading system. |
| C4V-SRC-017 | warning | “*keyword*” has no meaning on “*element*” (the table’s role: *table role*). “dbt” names the model of a data warehouse table, never of a source table; “landing” belongs to a source schema, whose tables load from no table; “history” and “kind date” belong to a dimension; a “surrogate” key is generated and maps nothing. Remove the statement, or change what the role is derived from (“holds”, “loadsFrom”). |
| C4V-SRC-018 | warning | The dbt name “*dbt*” of the table “*table*” *dbt problem*. The dbt export names the table’s model by it, so it must be a name dbt accepts and unique in its system. |
| C4V-SRC-019 | warning | The column “*column*” references “*referenced*”, which is no key column of an allowed table. A physical foreign key points to a key column of another table of the same system or of a table that loads from the column’s table, or of its own table only for a parent-child hierarchy; a join through any other column would be wrong. |
| C4V-SRC-020 | info | No SQL dialect is known for the schema “*schema*”: its system is no container with a known technology, and “dialect” is missing. MCP and the context pack then give the join pairs, but no SQL text. |

## VS: Value streams and hand-offs

Value streams with their stages, where each process sits on them and which processes it hands over to (spec 1.3). VS-004, VS-005 and VS-006 appear only once the workspace declares a value stream; a workspace without one gets none of them. VS-010 compares the steps with the target of their stage (`expects`, `avoids`, spec 1.4) and appears only on a value stream that declares one. The rules: [specification](language-specification.md#value-streams-spec-13).

| Code | Severity | What C4visual says |
|---|---|---|
| C4V-VS-001 | warning | The value stream “*value stream*” has two stages of the same name: “*stage*” and “*other stage*”. Nobody can tell them apart on the process map. Give each stage a name of its own. |
| C4V-VS-002 | warning | The process “*process*” is placed on two stages of the value stream “*value stream*”: only “*first stage*”, the first written, counts, and “*stage*” is ignored. A process sits on one stage per value stream: remove the other “stage” line. |
| C4V-VS-003 | warning | The process “*process*” names itself in “*keyword*”. A process cannot hand over to itself, so the entry is ignored. Remove it. |
| C4V-VS-004 | info | The process “*follow-up*” reads *data*, which “*process*” writes, but “*process*” does not say whether it hands over to it. If “*follow-up*” starts after “*process*”, add it to “triggers”; if one of the two runs inside a step of the other, name it at that step with “calls”; if neither, add “*follow-up*” to “notTriggers”, which answers the hint for good. |
| C4V-VS-005 | info | No process is placed on the stage “*stage*” of the value stream “*value stream*”, so the process map shows an empty column. Place a process on it with “stage”, or remove the stage. |
| C4V-VS-006 | info | The core process “*process*” sits on no value stream, so the process map shows it apart from the stages. Place it on a stage with “stage”, give it the category support or management or, if it runs inside a step of a process on a stage, name it at that step with “calls”. |
| C4V-VS-007 | warning | The process “*process*” names “*follow-up*” both in “triggers” and in “notTriggers”. “triggers” counts: remove one of the two. |
| C4V-VS-008 | warning | The value stream “*value stream*” has no stages, so no process can be placed on it. Add its stages with “stage”, in the order of the flow. |
| C4V-VS-009 | warning | The process “*process*” names the archived process “*follow-up*” in “triggers”. An archived process is no follow-up, so the hand-off ends here. Remove the entry, name another follow-up, or restore “*follow-up*”. |
| C4V-VS-010 | info | The step “*step*” of the process “*process*” on the stage “*stage*” runs in “*system*”, against the target of its value stream (*expected or avoided*: *targets*). Link the step to an expected system, or adjust the target if it no longer holds. |
