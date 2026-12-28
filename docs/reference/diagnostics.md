---
outline: 2
---

# Diagnostics

<p class="lead">Every finding C4visual reports, by its code: what it means, how serious it is and how to fix it.</p>

C4visual checks the whole model every time it compiles a version. Each finding has a stable
code, such as `C4V-MD-001`, a severity and a message in German or English. The code never
changes and is never reused, so you can search for it, filter by it and name it in a ticket.

For each code this page says what it means, why it matters and how to fix it. In the messages, … stands for
the names in your model. The [language specification](language-specification.md#15-diagnostics) states each
rule exactly.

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

<!-- codes: SYN, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-SYN-001](#c4v-syn-001) | Error | Text incomplete or in the wrong place |
| [C4V-SYN-002](#c4v-syn-002) | Warning | undefined |
| [C4V-SYN-003](#c4v-syn-003) | Error | undefined |
| [C4V-SYN-004](#c4v-syn-004) | Error | undefined |
| [C4V-SYN-005](#c4v-syn-005) | Error | undefined |
| [C4V-SYN-006](#c4v-syn-006) | Error | undefined |
| [C4V-SYN-007](#c4v-syn-007) | Error | undefined |

<a id="c4v-syn-001"></a>

### C4V-SYN-001: Text incomplete or in the wrong place

**Error.** C4visual says: Syntax error at “…”: the statement is incomplete or not allowed here. Expected: ….

**What it means:** C4visual cannot read the file at this place. Either something is missing, such as a bracket or a quotation mark, or a statement stands where it does not belong.

**Why it matters:** What stands there may be missing from the views, and more errors often follow from it. A change with a new error is not saved.

**How to fix it:**

- Start with the first error of the file. The later ones often go with it.
- Read in the message what is expected here, and look at the line before as well.
- If the statement is spelled correctly, it belongs in another block.

<a id="c4v-syn-002"></a>

### C4V-SYN-002: undefined

**Warning.** C4visual says: “…” is written more than once in this block. Only the first one takes effect, so this one is ignored.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-syn-003"></a>

### C4V-SYN-003: undefined

**Error.** C4visual says: Unknown character “…”. Outside quoted text the language uses only the letters A–Z without umlauts or accents (write ä, ö, ü, ß as ae, oe, ue, ss), digits and underscores; text goes in straight quotes ("…"), and statements need no “;” at the end.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-syn-004"></a>

### C4V-SYN-004: undefined

**Error.** C4visual says: “…” is a keyword of the language and cannot be used as an ID here. Choose another ID, for example “…”; as a key in “properties”, write it in quotes ("…").

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-syn-005"></a>

### C4V-SYN-005: undefined

**Error.** C4visual says: Blocks are nested more than … levels deep here. The file is read up to this block and the rest is left out. Use fewer levels, for example in the capability tree.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-syn-006"></a>

### C4V-SYN-006: undefined

**Error.** C4visual says: This file cannot be read: one of its texts is too long (several million characters). The whole file is left out.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-syn-007"></a>

### C4V-SYN-007: undefined

**Error.** C4visual says: The parentheses of a formula are nested more than … levels deep here. The file is read up to this parenthesis and the rest is left out. Write the formula with fewer parentheses.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## REF: References

A name in a file points to nothing, or to the wrong kind of element. The message suggests the nearest name when there is one. The rules: [specification](language-specification.md#4-names-namespaces-and-references).

<!-- codes: REF, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-REF-001](#c4v-ref-001) | Error | Reference to something that does not exist |
| [C4V-REF-002](#c4v-ref-002) | Error | undefined |
| [C4V-REF-003](#c4v-ref-003) | Error | undefined |

<a id="c4v-ref-001"></a>

### C4V-REF-001: Reference to something that does not exist

**Error.** C4visual says: Unknown reference: “…” was not found.

**What it means:** An entry names something, such as a system, data or a department. There is nothing of that name here.

**Why it matters:** C4visual does not know what is meant. Other checks leave the reference out, so problems at this place stay hidden. A change with a new error is not saved.

**How to fix it:**

- Check the spelling. The message often suggests the right name.
- If it belongs to a system or to another department, write the whole path, for example `erp.pps`.
- If it is not recorded yet, add it first. IT adds shared systems and data to the catalog.
- If it was renamed or deleted, change or remove the reference.

<a id="c4v-ref-002"></a>

### C4V-REF-002: undefined

**Error.** C4visual says: “…” has the wrong kind here (…). Allowed for “…”: ….

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-ref-003"></a>

### C4V-REF-003: undefined

**Error.** C4visual says: A relationship in the system “…” refers to “…”, a part of another system. A relationship (-&gt;) relates only the parts of its own system; systems are connected by an interface.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## ID: Identifiers

An ID is taken twice or breaks the naming convention. IDs are stable keys: rename one with the editor's rename (F2), which rewrites every reference. The rules: [specification](language-specification.md#4-names-namespaces-and-references).

<!-- codes: ID, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-ID-001](#c4v-id-001) | Error | undefined |
| [C4V-ID-002](#c4v-id-002) | Info | undefined |
| [C4V-ID-003](#c4v-id-003) | Error | undefined |

<a id="c4v-id-001"></a>

### C4V-ID-001: undefined

**Error.** C4visual says: The ID “…” is used twice: it is already declared in “…”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-id-002"></a>

### C4V-ID-002: undefined

**Info.** C4visual says: The ID “…” does not follow the lower_snake_case convention (lowercase letters, digits and underscores).

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-id-003"></a>

### C4V-ID-003: undefined

**Error.** C4visual says: The department “…” has the same ID as the catalog element “…”, which makes dotted references ambiguous. Rename one of the two IDs.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## FILE: Files and layout

A file or a block sits in the wrong place of the workspace. The rules: [specification](language-specification.md#3-files-and-workspace-layout).

<!-- codes: FILE, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-FILE-001](#c4v-file-001) | Error | undefined |
| [C4V-FILE-002](#c4v-file-002) | Error | undefined |
| [C4V-FILE-003](#c4v-file-003) | Error | undefined |
| [C4V-FILE-004](#c4v-file-004) | Error | undefined |
| [C4V-FILE-005](#c4v-file-005) | Error | undefined |
| [C4V-FILE-006](#c4v-file-006) | Warning | undefined |

<a id="c4v-file-001"></a>

### C4V-FILE-001: undefined

**Error.** C4visual says: The department “…” is in the folder “departments/…/”. The block's ID must match the folder name.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-file-002"></a>

### C4V-FILE-002: undefined

**Error.** C4visual says: “… …” is not allowed here. Catalog elements belong in “catalog/” (in department files only with “local”), departments in their folder under “departments/”, and the documents of a department inside its “department” block.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-file-003"></a>

### C4V-FILE-003: undefined

**Error.** C4visual says: The department “…” must be declared exactly once with a display name. Further blocks without a name only add to that declaration.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-file-004"></a>

### C4V-FILE-004: undefined

**Error.** C4visual says: A contribution block of the department “…” sets “…”. Only the declaration with a display name may set it; its value stays in effect.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-file-005"></a>

### C4V-FILE-005: undefined

**Error.** C4visual says: “…” is missing or does not set a supported DSL version (“dslVersion”: “…”; supported: …). Nothing else is checked until it does.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-file-006"></a>

### C4V-FILE-006: undefined

**Warning.** C4visual says: The file “…” is outside the workspace folders and is ignored. .c4v files belong in “catalog/” or “departments/&lt;department&gt;/”, .bpmn files in “departments/&lt;department&gt;/”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## ORG: Organization

The company and its departments do not form one tree. The rules: [specification](language-specification.md#6-organization-and-actors).

<!-- codes: ORG, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-ORG-001](#c4v-org-001) | Error | undefined |
| [C4V-ORG-002](#c4v-org-002) | Error | undefined |

<a id="c4v-org-001"></a>

### C4V-ORG-001: undefined

**Error.** C4visual says: Cycle in the department hierarchy (partOf): ….

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-org-002"></a>

### C4V-ORG-002: undefined

**Error.** C4visual says: Exactly one company must be declared; found: ….

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## SYS: Systems

A system lacks what an architecture review asks for first. The rules: [specification](language-specification.md#7-systems).

<!-- codes: SYS, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-SYS-001](#c4v-sys-001) | Warning | undefined |
| [C4V-SYS-002](#c4v-sys-002) | Info | undefined |

<a id="c4v-sys-001"></a>

### C4V-SYS-001: undefined

**Warning.** C4visual says: The system “…” has no accountable department (owner).

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-sys-002"></a>

### C4V-SYS-002: undefined

**Info.** C4visual says: The system “…” is not used by any role, actor, department or process.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## VAL: Values and properties

A value is outside the values a statement or a property allows. VAL-008 and VAL-009 depend on a date: they appear on the Diagnostics page and with `c4visual validate` (`--today` sets the date), never in a compile of the files alone, so the VS Code extension does not show them. The rules: [specification](language-specification.md#5-common-attributes).

<!-- codes: VAL, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-VAL-001](#c4v-val-001) | Error | undefined |
| [C4V-VAL-002](#c4v-val-002) | Info | undefined |
| [C4V-VAL-003](#c4v-val-003) | Warning | undefined |
| [C4V-VAL-004](#c4v-val-004) | Warning | undefined |
| [C4V-VAL-005](#c4v-val-005) | Warning | undefined |
| [C4V-VAL-006](#c4v-val-006) | Warning | undefined |
| [C4V-VAL-007](#c4v-val-007) | Info | undefined |
| [C4V-VAL-008](#c4v-val-008) | Info | undefined |
| [C4V-VAL-009](#c4v-val-009) | Info | undefined |

<a id="c4v-val-001"></a>

### C4V-VAL-001: undefined

**Error.** C4visual says: “…” is not a valid value for “…”, so it is ignored. Allowed: ….

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-val-002"></a>

### C4V-VAL-002: undefined

**Info.** C4visual says: “…” is not a known system category, so it sets neither the icon nor the default ISA-95 level. Your own categories are allowed; check the spelling.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-val-003"></a>

### C4V-VAL-003: undefined

**Warning.** C4visual says: “…” is not on the value scale of the property “…”, so it is not ranked. Values from lowest to highest: ….

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-val-004"></a>

### C4V-VAL-004: undefined

**Warning.** C4visual says: The value scale of the property “…” is already declared in “…”; only the first declaration counts.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-val-005"></a>

### C4V-VAL-005: undefined

**Warning.** C4visual says: The property “…” expects …; “…” is not.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-val-006"></a>

### C4V-VAL-006: undefined

**Warning.** C4visual says: “…” is not a known value of the property “…”. Known values: …. A value scale (propertyScale) declares your own values.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-val-007"></a>

### C4V-VAL-007: undefined

**Info.** C4visual says: The system “…” is marked end of life (lifecycle end_of_life), but processes still use it.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-val-008"></a>

### C4V-VAL-008: undefined

**Info.** C4visual says: Vendor support for the system “…” ended on …, but processes still use it.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-val-009"></a>

### C4V-VAL-009: undefined

**Info.** C4visual says: The contract for “…” ends on …, which is within its notice period (months: …).

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## MD: Master data and transaction data

The Stammdaten rules: exactly one leading system per attribute group, and the data reaches the systems that use it. The rules: [specification](language-specification.md#8-stammdaten-and-transaction-data).

<!-- codes: MD, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-MD-001](#c4v-md-001) | Error | Master data without a leading system |
| [C4V-MD-002](#c4v-md-002) | Error | undefined |
| [C4V-MD-003](#c4v-md-003) | Warning | Master data without an interface |
| [C4V-MD-004](#c4v-md-004) | Warning | undefined |
| [C4V-MD-005](#c4v-md-005) | Error | undefined |
| [C4V-MD-006](#c4v-md-006) | Error | undefined |
| [C4V-MD-007](#c4v-md-007) | Error | undefined |
| [C4V-MD-008](#c4v-md-008) | Info | undefined |
| [C4V-MD-009](#c4v-md-009) | Info | undefined |
| [C4V-MD-010](#c4v-md-010) | Info | undefined |

<a id="c4v-md-001"></a>

### C4V-MD-001: Master data without a leading system

**Error.** C4visual says: The master data “…” has no leading system. Every attribute group needs exactly one.

**What it means:** For this master data, or one of its attribute groups, nobody has said in which system it is maintained as the authority. Every attribute group needs exactly one leading system.

**Why it matters:** When two systems say different things, nobody can tell which one is right. A change with a new error is not saved.

**How to fix it:**

- Enter the system in which the data is maintained and from which the others get it.
- If it is maintained in several systems, decide with the departments which one counts.
- If another system leads for some of the details, split the master data into attribute groups.
- If the data is created anew with every transaction, like an order, record it as transaction data.

<a id="c4v-md-002"></a>

### C4V-MD-002: undefined

**Error.** C4visual says: The master data “…” has more than one leading system (…). Every attribute group needs exactly one.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-md-003"></a>

### C4V-MD-003: Master data without an interface

**Warning.** C4visual says: “…” consumes the master data “…”, but no interface delivers it.

**What it means:** This master data names a system that uses it. But no interface brings it there.

**Why it matters:** Nobody can see how the data gets into that system. If somebody types it in by hand, it can be out of date or wrong without anyone noticing.

**How to fix it:**

- There is an interface, but it does not name this data: add the data there, and check its direction.
- The interface is missing from the model: record it.
- Somebody transfers the data by hand: record that as a manual interface. Another finding then points to the manual work instead of this one.
- The system does not use the data at all: remove it from the consumers of the master data.

<a id="c4v-md-004"></a>

### C4V-MD-004: undefined

**Warning.** C4visual says: The leading system “…” for the master data “…” is a local element that has not been reviewed yet (shadow IT).

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-md-005"></a>

### C4V-MD-005: undefined

**Error.** C4visual says: The master data “…” has attribute groups, so “leading” and “maintainedBy” belong in the groups, not on the object.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-md-006"></a>

### C4V-MD-006: undefined

**Error.** C4visual says: The field “…” is at object level of the master data “…”, which has attribute groups. Fields then belong in a group; otherwise the field has no leading system.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-md-007"></a>

### C4V-MD-007: undefined

**Error.** C4visual says: Cycle in the transaction data headers (partOf): …. A line cannot be its own header.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-md-008"></a>

### C4V-MD-008: undefined

**Info.** C4visual says: The transaction data “…” has fields but no key field of its own. Flag the fields that identify a record with “key”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-md-009"></a>

### C4V-MD-009: undefined

**Info.** C4visual says: The key “…” of the master data “…” names none of its key fields. Flag the field of that name with “key”, or declare it.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-md-010"></a>

### C4V-MD-010: undefined

**Info.** C4visual says: The entry “…” in the “attributes” of “…” has the name of the field “…”. The field already describes it: remove the entry.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## IF: Interfaces

An interface that carries nothing, connects a system to itself or is moved by hand. The rules: [specification](language-specification.md#9-interfaces).

<!-- codes: IF, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-IF-001](#c4v-if-001) | Warning | undefined |
| [C4V-IF-002](#c4v-if-002) | Info | undefined |
| [C4V-IF-003](#c4v-if-003) | Error | undefined |

<a id="c4v-if-001"></a>

### C4V-IF-001: undefined

**Warning.** C4visual says: The interface “…” carries no data: “carries” is missing.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-if-002"></a>

### C4V-IF-002: undefined

**Info.** C4visual says: “…” is a manual interface: a person moves the data. Consider automating it.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-if-003"></a>

### C4V-IF-003: undefined

**Error.** C4visual says: The interface “…” connects “…” to itself. Source and target must be different.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## LOC: Local elements (shadow IT)

A department's own tools wait for an Expert's review: promote them to the catalog or map them to an element it already has. The rules: [specification](language-specification.md#14-merge-semantics).

<!-- codes: LOC, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-LOC-001](#c4v-loc-001) | Warning | Local element, not reviewed yet |
| [C4V-LOC-002](#c4v-loc-002) | Warning | undefined |

<a id="c4v-loc-001"></a>

### C4V-LOC-001: Local element, not reviewed yet

**Warning.** C4visual says: “…” is a local element of the department “…” (shadow IT) awaiting review: promote it to the catalog or map it to a catalog element.

**What it means:** A department has recorded a tool, an interface or data that is not in IT's catalog. This is also called shadow IT. It is no reproach: IT has just not reviewed the entry yet.

**Why it matters:** What IT does not know, it cannot back up, protect or consider when systems change.

**How to fix it:**

- An Expert reviews the entry. If it is new and needed, they promote it to the catalog.
- If the same thing is in the catalog already, they map the entry to it.
- If the department no longer uses it, the entry is removed.
- The department can help with a short description of what it is used for.

<a id="c4v-loc-002"></a>

### C4V-LOC-002: undefined

**Warning.** C4visual says: The local element “…” looks like the catalog element “…”. If they are the same, map it.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## PR: Processes and BPMN

The process steps, their BPMN diagram and how data passes between the systems along the flow. PR-003, the manual handover (Medienbruch), is the finding departments look at first. PR-010 and PR-011 concern steps that name a linked process with `calls`. The rules: [specification](language-specification.md#13-processes-and-bpmn-linking).

<!-- codes: PR, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-PR-001](#c4v-pr-001) | Error | undefined |
| [C4V-PR-002](#c4v-pr-002) | Error | undefined |
| [C4V-PR-003](#c4v-pr-003) | Warning | Manual handover between two systems |
| [C4V-PR-004](#c4v-pr-004) | Info | Tasks in the diagram not linked yet |
| [C4V-PR-005](#c4v-pr-005) | Warning | undefined |
| [C4V-PR-006](#c4v-pr-006) | Error | undefined |
| [C4V-PR-007](#c4v-pr-007) | Error | undefined |
| [C4V-PR-008](#c4v-pr-008) | Info | undefined |
| [C4V-PR-009](#c4v-pr-009) | Error | undefined |
| [C4V-PR-010](#c4v-pr-010) | Warning | undefined |
| [C4V-PR-011](#c4v-pr-011) | Warning | undefined |

<a id="c4v-pr-001"></a>

### C4V-PR-001: undefined

**Error.** C4visual says: The BPMN file “…” of the process “…” was not found.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-pr-002"></a>

### C4V-PR-002: undefined

**Error.** C4visual says: In the process “…”, a step or lane refers to “…”, but “…” has no element with this ID.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-pr-003"></a>

### C4V-PR-003: Manual handover between two systems

**Warning.** C4visual says: Manual handover (Medienbruch) in the process “…”: “…” passes from “…” (step “…”) to “…” (step “…”), but no interface carries it. The data is handed over by hand.

**What it means:** In this process, data is created in one system, and another step needs it in another system. The model knows no automatic interface that brings it there. So somebody transfers it by hand.

**Why it matters:** Typing data again takes time and causes mistakes. Afterwards the two systems can say different things.

**How to fix it:**

- There is an automatic interface: record it, or add this data to it.
- The data really is transferred by hand: record that as a manual interface. The finding stays and names it until there is an automatic one.
- One of the steps names the wrong system or the wrong data: correct the step.
- The flow in the diagram is wrong: correct the diagram.

<a id="c4v-pr-004"></a>

### C4V-PR-004: Tasks in the diagram not linked yet

**Info.** C4visual says: Not all BPMN tasks of the process “…” are mapped to a step (unmapped: … of …).

**What it means:** The diagram of this process has tasks for which nobody has recorded yet in which system they are done and which data they need.

**Why it matters:** These tasks are missing from the analyses. C4visual cannot find a manual handover there.

**How to fix it:**

- Link the task, and enter its system and data.
- If it is done without a system, say that it is done by hand.
- If the task no longer exists, take it out of the diagram.

<a id="c4v-pr-005"></a>

### C4V-PR-005: undefined

**Warning.** C4visual says: In the process “…”, the step “…” reads “…” in “…”, which is neither the leading system nor a consumer of this data.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-pr-006"></a>

### C4V-PR-006: undefined

**Error.** C4visual says: The process “…” has no BPMN file, so the step “…” needs a name.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-pr-007"></a>

### C4V-PR-007: undefined

**Error.** C4visual says: The BPMN file “…” of the process “…” cannot be read: …. Until it is fixed, the steps run in the order they are written.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-pr-008"></a>

### C4V-PR-008: undefined

**Info.** C4visual says: No process names the BPMN file “…”, so it is not evaluated. Link it to a process (“bpmn”) or delete it.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-pr-009"></a>

### C4V-PR-009: undefined

**Error.** C4visual says: The process “…” has “… …” more than once. Every step and every lane needs its own ID within the process; remove this one or give it another ID.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-pr-010"></a>

### C4V-PR-010: undefined

**Warning.** C4visual says: The process “…” calls itself through its steps: …. A process cannot be part of its own step. Remove one of the calls; if the process starts again afterwards, use “triggers”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-pr-011"></a>

### C4V-PR-011: undefined

**Warning.** C4visual says: A step of the process “…” calls the archived process “…”. An archived process no longer runs, so nothing describes the step. Link the step to another process, remove the link, or restore “…”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## CAP: Capabilities

A capability that no system carries. The rules: [specification](language-specification.md#10-capabilities).

<!-- codes: CAP, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-CAP-001](#c4v-cap-001) | Info | undefined |

<a id="c4v-cap-001"></a>

### C4V-CAP-001: undefined

**Info.** C4visual says: No system or module supports the capability “…” (gap).

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## DOC: Documents

Work instructions, test cases and system guides, and the `.md` files that hold their texts. The rules:
[specification](language-specification.md#documents-spec-16). Only C4V-DOC-001 is an error.

C4V-DOC-006 shows which processes of the value streams have no work instruction. A department gets it once it
has a work instruction of its own, a text or a link. An admin can choose „Always“ („Immer“) or „Never“ („Nie“)
instead, for the whole company or for one department
([Warnings about missing work instructions](../operate/customization.md#warnings-about-missing-work-instructions)).
The page of a process says it in any case.

<!-- codes: DOC, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-DOC-001](#c4v-doc-001) | Error | Document without a valid text |
| [C4V-DOC-002](#c4v-doc-002) | Info | undefined |
| [C4V-DOC-003](#c4v-doc-003) | Warning | undefined |
| [C4V-DOC-004](#c4v-doc-004) | Warning | undefined |
| [C4V-DOC-005](#c4v-doc-005) | Warning | undefined |
| [C4V-DOC-006](#c4v-doc-006) | Warning | undefined |

<a id="c4v-doc-001"></a>

### C4V-DOC-001: Document without a valid text

**Error.** C4visual says: The document “…” has no valid text: ….

**What it means:** The document is recorded, but C4visual does not know where its text is. The message gives the reason.

**Why it matters:** Somebody who needs the instructions may not find them. A change with a new error is not saved.

**How to fix it:**

- The file does not exist: check the name, upper and lower case too, or add the file.
- The file is in the wrong place: it must end in `.md` and lie in the folder of its own department, for a document of the catalog in the folder `catalog`.
- Neither a file nor an address is named: add `file` for a text in C4visual, or `url` for a text in another system.
- Both are named: remove one of them.
- Nobody needs the document any more: delete the entry.

<a id="c4v-doc-002"></a>

### C4V-DOC-002: undefined

**Info.** C4visual says: No document names the file “…”, so nobody finds it in the app. Add a “document” that names it with “file”, or delete the file.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-doc-003"></a>

### C4V-DOC-003: undefined

**Warning.** C4visual says: The document “…” describes the archived process “…”. Assign it to the process that replaces it, or delete it if nobody needs it any more.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-doc-004"></a>

### C4V-DOC-004: undefined

**Warning.** C4visual says: The document “…” describes the step “…” of the process “…”, but the process has no such step. Assign it to the right step, or to the process as a whole.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-doc-005"></a>

### C4V-DOC-005: undefined

**Warning.** C4visual says: The text in “…” cannot be read: …. Everything else is read as usual.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-doc-006"></a>

### C4V-DOC-006: undefined

**Warning.** C4visual says: The process “…” on the stage “…” has no work instruction, neither for the whole process nor for one of its steps. Write one, or link it with “url” if it is kept in another system.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

The reason of C4V-DOC-001: the file does not exist; it is no `.md` file in the folder of the document's own
area; the document names neither `file` nor `url`; or it names both. The reason of C4V-DOC-005: the file is
not saved as UTF-8 or cannot be opened; it is larger than 1 MB; or its name is not allowed.

## OT: Shop floor (OT)

Shop-floor equipment that reaches the business systems without the operations level in between. The rules: [specification](language-specification.md#11-shop-floor-ot).

<!-- codes: OT, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-OT-001](#c4v-ot-001) | Warning | Shop floor bypasses the zone boundary |

<a id="c4v-ot-001"></a>

### C4V-OT-001: Shop floor bypasses the zone boundary

**Warning.** C4visual says: The interface “…” connects “…” (level …) directly to “…” (level 4), bypassing level 3 and the zone boundary.

**What it means:** An interface connects something on the shop floor, such as a machine, a controller or a terminal, directly to a business system such as the ERP. There is no level 3 system in between, for example an MES.

**Why it matters:** The shop floor network should be separate from the office network. Over a direct connection, a fault or an attack gets from one side to the other more easily.

**How to fix it:**

- Route the connection through a level 3 system.
- If there is such a system in between already, enter it on the interface and check its level. Without an entry, only MES and WMS count as level 3.
- If the asset or the system has the wrong level, correct it.
- If the direct connection is intended, the warning stays. It blocks nothing.

<!-- /codes -->

## KPI: KPIs and reports

KPIs (`measure`) and reports (`report`): their definitions, their link to the data and whether a report's tool gets the data it shows. The rules: [specification](language-specification.md#measures-spec-11).

<!-- codes: KPI, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-KPI-001](#c4v-kpi-001) | Warning | undefined |
| [C4V-KPI-002](#c4v-kpi-002) | Info | undefined |
| [C4V-KPI-003](#c4v-kpi-003) | Error | undefined |
| [C4V-KPI-004](#c4v-kpi-004) | Warning | undefined |
| [C4V-KPI-005](#c4v-kpi-005) | Error | undefined |
| [C4V-KPI-006](#c4v-kpi-006) | Warning | undefined |
| [C4V-KPI-007](#c4v-kpi-007) | Warning | undefined |
| [C4V-KPI-008](#c4v-kpi-008) | Warning | undefined |
| [C4V-KPI-009](#c4v-kpi-009) | Warning | undefined |
| [C4V-KPI-010](#c4v-kpi-010) | Info | undefined |
| [C4V-KPI-011](#c4v-kpi-011) | Warning | undefined |
| [C4V-KPI-012](#c4v-kpi-012) | Warning | undefined |
| [C4V-KPI-013](#c4v-kpi-013) | Warning | undefined |
| [C4V-KPI-014](#c4v-kpi-014) | Error | undefined |
| [C4V-KPI-015](#c4v-kpi-015) | Warning | undefined |

<a id="c4v-kpi-001"></a>

### C4V-KPI-001: undefined

**Warning.** C4visual says: The KPI “…” has no definition: “description” is missing. Without an agreed definition everyone reads it differently.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-002"></a>

### C4V-KPI-002: undefined

**Info.** C4visual says: The KPI “…” is linked to no data yet: no “from” names the field or the data it is computed from, and no “formula” the KPIs it is computed from.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-003"></a>

### C4V-KPI-003: undefined

**Error.** C4visual says: The KPI “…” computes “…” over “…”, which is no number, amount or quantity. Give the field a numeric “type”, aggregate a numeric field, or count with “count” or “distinct”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-004"></a>

### C4V-KPI-004: undefined

**Warning.** C4visual says: The “…” path of the KPI “…” to “…” starts at “…”, not at its data “…” or a header of it, so it names no field of the records the KPI aggregates. Start the path at a field of “…” and follow its references with “-&gt;”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-005"></a>

### C4V-KPI-005: undefined

**Error.** C4visual says: Cycle in the formulas of the KPIs: …. A KPI cannot be computed from itself.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-006"></a>

### C4V-KPI-006: undefined

**Warning.** C4visual says: The KPI “…” is computed from the periodic snapshot “…” but names no “overTime”. Snapshots are never summed over time: say with “overTime last” (or “first”, “average”) which value a quarter or a year shows.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-007"></a>

### C4V-KPI-007: undefined

**Warning.** C4visual says: The KPI “…” names no “time”, and its data “…” has … date fields instead of exactly one, so it is unclear by which date the KPI is reported per month or year. Name the date field with “time”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-008"></a>

### C4V-KPI-008: undefined

**Warning.** C4visual says: The KPIs “…” and “…” (department “…”) are both called “…”. Agree on one definition or tell the names apart.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-009"></a>

### C4V-KPI-009: undefined

**Warning.** C4visual says: The KPI “…” computes “…” over “…”, whose unit is held row by row in “…”, but no “by” breaks it down by that unit, so values in different units are added up. Add “by” with the path to “…”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-010"></a>

### C4V-KPI-010: undefined

**Info.** C4visual says: The report “…” runs on the local system “…”: reporting outside the IT catalog, such as in Excel. Promote the tool to the catalog or move the report to a catalog system.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-011"></a>

### C4V-KPI-011: undefined

**Warning.** C4visual says: The field “…” of “…” references master data whose key is kept in “…”. “…”, where the records of “…” are created, neither leads, consumes nor receives that group through an interface, so it cannot know the keys. Declare “…” as a consumer of the group and the interface that delivers it.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-012"></a>

### C4V-KPI-012: undefined

**Warning.** C4visual says: The report “…” shows KPIs computed from “…”, but “…” receives that data through no interface and does not create it either. Declare the interface that delivers “…” to “…”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-013"></a>

### C4V-KPI-013: undefined

**Warning.** C4visual says: The KPI “…” filters “…” with “where” on “…”, which is not one of the field’s values (…), so the filter does nothing for it. Correct the value or add it to the field’s code list.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-014"></a>

### C4V-KPI-014: undefined

**Error.** C4visual says: The KPI “…” has both a “formula” and “from” (“…”). A formula takes its data from the KPIs it names: remove “from”, or the formula.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-kpi-015"></a>

### C4V-KPI-015: undefined

**Warning.** C4visual says: The KPI “…” filters with “where” on “…”, a field of the type “…”. A filter keeps or drops records by a list of values and is meant for code and yes/no fields: on an amount, a date or a free text it keeps only the records that hit a value exactly. Filter on a code or yes/no field, or give the field the type “code”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## SRC: Physical sources and the DWH

Source tables, the data warehouse and their loads, checked against the leading systems, the origins and the interfaces (the Datenhoheit), compared at system level. The rules: [specification](language-specification.md#physical-schemas-spec-12).

<!-- codes: SRC, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-SRC-001](#c4v-src-001) | Warning | undefined |
| [C4V-SRC-002](#c4v-src-002) | Warning | undefined |
| [C4V-SRC-003](#c4v-src-003) | Warning | undefined |
| [C4V-SRC-004](#c4v-src-004) | Warning | undefined |
| [C4V-SRC-005](#c4v-src-005) | Warning | Table loads without an interface |
| [C4V-SRC-006](#c4v-src-006) | Error | undefined |
| [C4V-SRC-007](#c4v-src-007) | Info | undefined |
| [C4V-SRC-008](#c4v-src-008) | Error | undefined |
| [C4V-SRC-009](#c4v-src-009) | Info | undefined |
| [C4V-SRC-010](#c4v-src-010) | Info | undefined |
| [C4V-SRC-011](#c4v-src-011) | Warning | undefined |
| [C4V-SRC-012](#c4v-src-012) | Info | undefined |
| [C4V-SRC-013](#c4v-src-013) | Warning | undefined |
| [C4V-SRC-014](#c4v-src-014) | Error | undefined |
| [C4V-SRC-015](#c4v-src-015) | Info | undefined |
| [C4V-SRC-016](#c4v-src-016) | Warning | undefined |
| [C4V-SRC-017](#c4v-src-017) | Warning | undefined |
| [C4V-SRC-018](#c4v-src-018) | Warning | undefined |
| [C4V-SRC-019](#c4v-src-019) | Warning | undefined |
| [C4V-SRC-020](#c4v-src-020) | Info | undefined |

<a id="c4v-src-001"></a>

### C4V-SRC-001: undefined

**Warning.** C4visual says: The source table “…” stores “…”, but its system “…” neither leads that data, creates it, consumes it nor receives it through an interface. Nobody keeps such a copy in step with the leading system. Declare the system as a consumer and the interface that delivers the data, or remove the data from the table.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-002"></a>

### C4V-SRC-002: undefined

**Warning.** C4visual says: The column “…” maps a field whose path starts at “…”, but its table “…” holds neither that data nor a line it is the header of. Start the path at what the table holds, or name that data in the table’s “holds”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-003"></a>

### C4V-SRC-003: undefined

**Warning.** C4visual says: The DWH table “…” loads “…” from “…”, but its system “…” neither leads nor creates that data. Load it from the leading system; if “…” receives the data through an interface, it is a copy, not the leading system.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-004"></a>

### C4V-SRC-004: undefined

**Warning.** C4visual says: The dimension table “…” loads from several tables, but “…” has no column for the key of “…” (…). Its rows cannot be matched to the rows of the other tables: the same record would arrive twice or not at all. Add the key column with “maps”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-005"></a>

### C4V-SRC-005: Table loads without an interface

**Warning.** C4visual says: The table “…” loads “…” from “…” in another system, but no interface from “…” to “…” carries that data. The load then bypasses every agreed interface, and its rhythm is unknown. Declare the interface that carries the data.

**What it means:** A table, mostly in the data warehouse, takes data from the table of another system. The model knows no interface between the two systems that carries this data.

**Why it matters:** Whoever changes the system that delivers cannot see that somebody takes the data from it. How often it is loaded is not known either.

**How to fix it:**

- Record the interface from the system that delivers to the one that loads, with this data.
- If there is one already, add the data to it, and check its direction.
- If the table does not really load from there, correct where it loads from.
- If one of the two tables does not hold this data at all, correct what it holds.

<a id="c4v-src-006"></a>

### C4V-SRC-006: undefined

**Error.** C4visual says: Cycle in the loads of the tables (loadsFrom): …. A table cannot load from itself through other tables; only an incremental load from the table itself is allowed.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-007"></a>

### C4V-SRC-007: undefined

**Info.** C4visual says: The fact table “…” has no column for … (a key of “…”): it is aggregated above that data’s grain, one row stands for several records. KPIs from this table cannot be broken down finer than what it keeps.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-008"></a>

### C4V-SRC-008: undefined

**Error.** C4visual says: “…” has the same physical name as “…”, compared in the SQL dialect’s case rules. Two tables of a schema or two columns of a table need different names.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-009"></a>

### C4V-SRC-009: undefined

**Info.** C4visual says: The KPI “…” uses the field “…”, but no table of the system that leads or creates it has a column for it, although a table of that system already stores “…”. Add the column with “maps”, so the number can be traced to its source.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-010"></a>

### C4V-SRC-010: undefined

**Info.** C4visual says: The fact table “…” has no column for “…”, through which “…” reaches a dimension. That dimension cannot be joined to the table. Add the column with “maps” (for a surrogate key with “references”).

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-011"></a>

### C4V-SRC-011: undefined

**Warning.** C4visual says: The fact table “…” has no column for “…”, the time of the KPI “…”: no column without “references” maps it. Without the date the KPI cannot be reported over time from this table, and the date dimension cannot be joined. Add the date column beside the date key.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-012"></a>

### C4V-SRC-012: undefined

**Info.** C4visual says: The dimension table “…” has a surrogate key, but no column holds the business key: none maps a key field of what the table holds. Its rows cannot be matched to the records of the source systems, and no join by business key can be derived. Add a column that maps the key field.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-013"></a>

### C4V-SRC-013: undefined

**Warning.** C4visual says: The column “…” maps the same field “…” as “…” in the same table. The origin of a value would then be ambiguous: only one column of a table maps a field.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-014"></a>

### C4V-SRC-014: undefined

**Error.** C4visual says: The schema “…” describes the same physical schema as “…” (the same system, database and schema name). Every physical schema has exactly one block; its tables belong in “…”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-015"></a>

### C4V-SRC-015: undefined

**Info.** C4visual says: The “maps” path of the column “…” has a shorter form with the same meaning: “…”. A path through a line’s header starts at the header, and a last hop to the single key field of the referenced object is left out.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-016"></a>

### C4V-SRC-016: undefined

**Warning.** C4visual says: Where the column “…” loads its value “…” from is ambiguous: from …. Neither the leading system, the creating system nor what the tables hold decides between them. Load the column from one of these tables or from the leading system.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-017"></a>

### C4V-SRC-017: undefined

**Warning.** C4visual says: “…” has no meaning on “…” (the table’s role: …). “dbt” names the model of a data warehouse table, never of a source table; “landing” belongs to a source schema, whose tables load from no table; “history” and “kind date” belong to a dimension; a “surrogate” key is generated and maps nothing. Remove the statement, or change what the role is derived from (“holds”, “loadsFrom”).

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-018"></a>

### C4V-SRC-018: undefined

**Warning.** C4visual says: The dbt name “…” of the table “…” …. The dbt export names the table’s model by it, so it must be a name dbt accepts and unique in its system.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-019"></a>

### C4V-SRC-019: undefined

**Warning.** C4visual says: The column “…” references “…”, which is no key column of an allowed table. A physical foreign key points to a key column of another table of the same system or of a table that loads from the column’s table, or of its own table only for a parent-child hierarchy; a join through any other column would be wrong.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-src-020"></a>

### C4V-SRC-020: undefined

**Info.** C4visual says: No SQL dialect is known for the schema “…”: its system is no container with a known technology, and “dialect” is missing. MCP and the context pack then give the join pairs, but no SQL text.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->

## VS: Value streams and hand-offs

Value streams with their stages, where each process sits on them and which processes it hands over to (spec 1.3). VS-004, VS-005 and VS-006 appear only once the workspace declares a value stream; a workspace without one gets none of them. VS-010 compares the steps with the target of their stage (`expects`, `avoids`, spec 1.4) and appears only on a value stream that declares one. The rules: [specification](language-specification.md#value-streams-spec-13).

<!-- codes: VS, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-VS-001](#c4v-vs-001) | Warning | undefined |
| [C4V-VS-002](#c4v-vs-002) | Warning | undefined |
| [C4V-VS-003](#c4v-vs-003) | Warning | undefined |
| [C4V-VS-004](#c4v-vs-004) | Info | undefined |
| [C4V-VS-005](#c4v-vs-005) | Info | undefined |
| [C4V-VS-006](#c4v-vs-006) | Info | undefined |
| [C4V-VS-007](#c4v-vs-007) | Warning | undefined |
| [C4V-VS-008](#c4v-vs-008) | Warning | undefined |
| [C4V-VS-009](#c4v-vs-009) | Warning | undefined |
| [C4V-VS-010](#c4v-vs-010) | Info | undefined |

<a id="c4v-vs-001"></a>

### C4V-VS-001: undefined

**Warning.** C4visual says: The value stream “…” has two stages of the same name: “…” and “…”. Nobody can tell them apart on the process map. Give each stage a name of its own.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-002"></a>

### C4V-VS-002: undefined

**Warning.** C4visual says: The process “…” is placed on two stages of the value stream “…”: only “…”, the first written, counts, and “…” is ignored. A process sits on one stage per value stream: remove the other “stage” line.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-003"></a>

### C4V-VS-003: undefined

**Warning.** C4visual says: The process “…” names itself in “…”. A process cannot hand over to itself, so the entry is ignored. Remove it.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-004"></a>

### C4V-VS-004: undefined

**Info.** C4visual says: The process “…” reads …, which “…” writes, but “…” does not say whether it hands over to it. If “…” starts after “…”, add it to “triggers”; if one of the two runs inside a step of the other, name it at that step with “calls”; if neither, add “…” to “notTriggers”, which answers the hint for good.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-005"></a>

### C4V-VS-005: undefined

**Info.** C4visual says: No process is placed on the stage “…” of the value stream “…”, so the process map shows an empty column. Place a process on it with “stage”, or remove the stage.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-006"></a>

### C4V-VS-006: undefined

**Info.** C4visual says: The core process “…” sits on no value stream, so the process map shows it apart from the stages. Place it on a stage with “stage”, give it the category support or management or, if it runs inside a step of a process on a stage, name it at that step with “calls”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-007"></a>

### C4V-VS-007: undefined

**Warning.** C4visual says: The process “…” names “…” both in “triggers” and in “notTriggers”. “triggers” counts: remove one of the two.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-008"></a>

### C4V-VS-008: undefined

**Warning.** C4visual says: The value stream “…” has no stages, so no process can be placed on it. Add its stages with “stage”, in the order of the flow.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-009"></a>

### C4V-VS-009: undefined

**Warning.** C4visual says: The process “…” names the archived process “…” in “triggers”. An archived process is no follow-up, so the hand-off ends here. Remove the entry, name another follow-up, or restore “…”.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<a id="c4v-vs-010"></a>

### C4V-VS-010: undefined

**Info.** C4visual says: The step “…” of the process “…” on the stage “…” runs in “…”, against the target of its value stream (…: …). Link the step to an expected system, or adjust the target if it no longer holds.

**What it means:** 

**Why it matters:** 

**How to fix it:**


<!-- /codes -->
