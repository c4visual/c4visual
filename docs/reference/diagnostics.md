---
outline: 2
---

# Diagnostics

<p class="lead">Every finding C4visual reports, by its code: what it means, how serious it is and how to fix it.</p>

C4visual checks the whole model every time it compiles a version. Each finding has a stable
code, such as `C4V-MD-001`, a severity and a message in German or English. The code never
changes and is never reused, so you can search for it, filter by it and name it in a ticket.

For each code this page says what it means, why it matters and how to fix it. The app shows the same text: click
the name of a finding, or search for the code with Ctrl+K. In the messages, … stands for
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
  severity, department or code. **Key user** mode opens with your own department; choose **All departments** to see the rest.
  **Expert** mode also shows the code and the place in the file. **Management** mode shows the messages without the names that open the
  explanation. On a writable version, **Record data flow** opens the responsible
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
| [C4V-SYN-002](#c4v-syn-002) | Warning | Statement twice in the same block |
| [C4V-SYN-003](#c4v-syn-003) | Error | Character not allowed |
| [C4V-SYN-004](#c4v-syn-004) | Error | Reserved word used as an ID |
| [C4V-SYN-005](#c4v-syn-005) | Error | Too many levels nested |
| [C4V-SYN-006](#c4v-syn-006) | Error | File cannot be read |
| [C4V-SYN-007](#c4v-syn-007) | Error | Too many brackets in a formula |

<a id="c4v-syn-001"></a>

### C4V-SYN-001: Text incomplete or in the wrong place

**Error.** C4visual says: Syntax error at “…”: the statement is incomplete or not allowed here. Expected: …

**What it means:** C4visual cannot read the file at this place. Either something is missing, such as a bracket or a quotation mark, or a statement stands where it does not belong.

**Why it matters:** What stands there may be missing from the views, and more errors often follow from it.

**How to fix it:**

- Start with the first error of the file. The later ones often go with it.
- Read in the message what is expected here, and look at the line before as well.
- If the statement is spelled correctly, it belongs in another block.

<a id="c4v-syn-002"></a>

### C4V-SYN-002: Statement twice in the same block

**Warning.** C4visual says: “…” is written more than once in this block. Only the first one takes effect, so this one is ignored.

**What it means:** This statement may be in a block only once, for example `owner` or `description`. Here it is again. The first one counts, this one does not.

**Why it matters:** Whoever reads or changes the second statement believes that it counts. But the views show the first one.

**How to fix it:**

- Decide which of the two is right, and delete the other.
- If you need both descriptions, combine them into one.
- If a process step really uses two systems, split it into two steps, also in the diagram if there is one.
- If the statement belongs to another element, move it to the block of that element.

<a id="c4v-syn-003"></a>

### C4V-SYN-003: Character not allowed

**Error.** C4visual says: Unknown character “…”. Outside quoted text the language uses only the letters A–Z without umlauts or accents (write ä, ö, ü, ß as ae, oe, ue, ss), digits and underscores; text goes in straight quotes ("…"), and statements need no “;” at the end.

**What it means:** Outside quotation marks there is a character that the language does not know there, such as an umlaut, a hyphen in an ID or a semicolon. In texts in quotation marks, all these characters are allowed.

**Why it matters:** The entry at this place can be missing from the views, and references to it then lead nowhere.

**How to fix it:**

- Umlauts in an ID: write `ae`, `oe`, `ue` and `ss`. The message usually suggests the ID.
- A hyphen in an ID: use an underscore, for example `it_operations`.
- It is a text, such as a name: put it in straight quotation marks.
- Copied from a word processor: replace typographic quotation marks with straight ones (`"`).
- A semicolon at the end of a line, or a character that nobody needs: delete it.

<a id="c4v-syn-004"></a>

### C4V-SYN-004: Reserved word used as an ID

**Error.** C4visual says: “…” is a keyword of the language and cannot be used as an ID here. Choose another ID, for example “…”; as a key in “properties”, write it in quotes ("…").

**What it means:** There must be an ID here. But the word at this place has a fixed meaning in the language, like `system` or `owner`, so it cannot be an ID.

**Why it matters:** C4visual cannot read the entry. It can be missing from the views, and more errors often follow from it.

**How to fix it:**

- You are adding something: choose another ID. The message suggests one. The display name in quotation marks may stay.
- It is a reference: write the ID of the element you mean.
- It is the name of a property in `properties`: put it in quotation marks, for example `"owner"`.
- Something is missing before the word: add the ID, and start a new line with the word.

<a id="c4v-syn-005"></a>

### C4V-SYN-005: Too many levels nested

**Error.** C4visual says: Blocks are nested more than … levels deep here. The file is read up to this block and the rest is left out. Use fewer levels, for example in the capability tree.

**What it means:** In this file, more than 32 blocks in curly brackets are nested in each other. C4visual reads the file only up to this place.

**Why it matters:** Everything after it in the file is missing from the views, even if it is written correctly.

**How to fix it:**

- The capability tree is too deep: use fewer levels. Three to five are usually enough.
- Closing brackets are missing further up, so that every new block is inside the one before: add them.
- A program created the file: check whether so many levels are intended.

<a id="c4v-syn-006"></a>

### C4V-SYN-006: File cannot be read

**Error.** C4visual says: This file cannot be read: C4visual reached a technical limit while reading it. The whole file is left out.

**What it means:** While reading this file, C4visual reached a technical limit. This does not happen with ordinary files. The whole file counts as empty.

**Why it matters:** Everything in this file is missing from the views, and references to it from other files lead nowhere.

**How to fix it:**

- Look at what was changed last, and undo it, for example a very long text that was pasted in.
- Split the file into several smaller ones. This also helps you find the place that causes it.
- If a program created the file or the file is damaged, create it again, or bring back an earlier version.
- Nobody needs the file: delete it.

<a id="c4v-syn-007"></a>

### C4V-SYN-007: Too many brackets in a formula

**Error.** C4visual says: The parentheses of a formula are nested more than … levels deep here. The file is read up to this parenthesis and the rest is left out. Write the formula with fewer parentheses.

**What it means:** In the formula of a KPI, more than 32 round brackets are nested in each other. C4visual reads the file only up to this bracket.

**Why it matters:** The formula is incomplete, and everything after it in the file is missing from the views.

**How to fix it:**

- Remove brackets that change nothing. Multiplication and division come before addition and subtraction without them too.
- If closing brackets are missing, add them.
- If the calculation really is nested like this, record parts of it as KPIs of their own, and use them in the formula.

<!-- /codes -->

## REF: References

A name in a file points to nothing, or to the wrong kind of element. The message suggests the nearest name when there is one. The rules: [specification](language-specification.md#4-names-namespaces-and-references).

<!-- codes: REF, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-REF-001](#c4v-ref-001) | Error | Reference to something that does not exist |
| [C4V-REF-002](#c4v-ref-002) | Error | Reference to the wrong kind |
| [C4V-REF-003](#c4v-ref-003) | Error | Arrow leads into another system |

<a id="c4v-ref-001"></a>

### C4V-REF-001: Reference to something that does not exist

**Error.** C4visual says: Unknown reference: “…” was not found.

**What it means:** An entry names something, such as a system, data or a department. There is nothing of that name here.

**Why it matters:** C4visual does not know what is meant. Other checks leave the reference out, so problems at this place stay hidden.

**How to fix it:**

- Check the spelling. The message often suggests the right name.
- If it belongs to a system or to another department, write the whole path, for example `erp.pps`.
- If it is not recorded yet, add it first. IT adds shared systems and data to the catalog.
- If it was renamed or deleted, change or remove the reference.

<a id="c4v-ref-002"></a>

### C4V-REF-002: Reference to the wrong kind

**Error.** C4visual says: “…” has the wrong kind here (…). Allowed for “…”: …

**What it means:** An entry names something that exists but does not fit at this place, for example a role where a system must be. The message says what is allowed here.

**Why it matters:** C4visual cannot use the reference. Other checks leave it out, so problems at this place stay hidden.

**How to fix it:**

- You mean something else with a similar name: enter that. The message often suggests it.
- The name is right, but the statement is the wrong one: put it where this kind is allowed.
- It is too detailed or too broad: for example, name the data that a field belongs to instead of the field.
- What you mean is not recorded yet: add it, and refer to it.
- A document in the catalog names something local to a department: promote that to the catalog first.
- The reference is not needed: remove it.

<a id="c4v-ref-003"></a>

### C4V-REF-003: Arrow leads into another system

**Error.** C4visual says: A relationship in the system “…” refers to “…”, a part of another system. A relationship (-&gt;) relates only the parts of its own system; systems are connected by an interface.

**What it means:** In the block of a system, arrows (`->`) show how its own parts are connected. This arrow starts or ends at a part of another system.

**Why it matters:** Two systems are connected by an interface. Only there is it recorded which data is transferred, and only then can C4visual find missing connections and manual handovers.

**How to fix it:**

- You mean a part of the system itself: name that one. If it has the same ID as the other system's part, the message suggests it.
- The system's own part is not recorded yet: add it in the block of this system.
- The two systems really exchange data: delete the arrow, and record an interface with this data.
- The connection does not exist: delete the arrow.

<!-- /codes -->

## ID: Identifiers

An ID is taken twice or breaks the naming convention. IDs are stable keys: rename one with the editor's rename (F2), which rewrites every reference. The rules: [specification](language-specification.md#4-names-namespaces-and-references).

<!-- codes: ID, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-ID-001](#c4v-id-001) | Error | ID used twice |
| [C4V-ID-002](#c4v-id-002) | Info | ID in a different style |
| [C4V-ID-003](#c4v-id-003) | Error | Department has the ID of another entry |

<a id="c4v-id-001"></a>

### C4V-ID-001: ID used twice

**Error.** C4visual says: The ID “…” is used twice: it is already declared in “…”.

**What it means:** Two entries have the same ID, that is the same short name in the files. C4visual takes only the first. The message says which file holds it.

**Why it matters:** The second entry is missing from the views. References that mean it point to the first one, and nobody notices.

**How to fix it:**

- It is the same thing twice: move missing details to one of the two entries, and delete the other.
- They are different things: give one of them another ID, and change the references that mean it. Change the ID directly in the text, because renaming in the editor changes both.
- A file was copied: delete the copy, or change the IDs in it.

<a id="c4v-id-002"></a>

### C4V-ID-002: ID in a different style

**Info.** C4visual says: The ID “…” does not follow the lower_snake_case convention (lowercase letters, digits and underscores).

**What it means:** An ID should have only lowercase letters, digits and single underscores between them, and start with a letter, for example `customer_order`. This one is written differently. It works all the same.

**Why it matters:** When IDs are written in different ways, people mistype references more easily, because upper and lower case count.

**How to fix it:**

- Rename the ID in the editor. All references change with it. The message often suggests a suitable form.
- For a department, the ID is also the name of its folder. Change both by hand, and all references too. An admin must then assign the department's rights again.
- Change the ID of a process step directly in the text, also where a document names the step.
- If the ID should stay as it is, the finding stays too.

<a id="c4v-id-003"></a>

### C4V-ID-003: Department has the ID of another entry

**Error.** C4visual says: The department “…” has the same ID as the catalog element “…”, which makes dotted references ambiguous. Rename one of the two IDs.

**What it means:** The ID of this department is also the ID of a system, an actor, a zone, an asset, or of master data or transaction data in the catalog. This is about the ID, not the display name.

**Why it matters:** A reference with a dot can then mean two things: a part of the system or something of the department. C4visual could take the wrong one.

**How to fix it:**

- Give the entry in the catalog another ID. This is usually easier: when you rename it in the editor, the references change with it.
- If the department should be the one to change, change its ID, the name of its folder and all references by hand. An admin must then assign the department's rights again.
- If the department was recorded as a system or an actor too by mistake, delete that entry.

<!-- /codes -->

## FILE: Files and layout

A file or a block sits in the wrong place of the workspace. The rules: [specification](language-specification.md#3-files-and-workspace-layout).

<!-- codes: FILE, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-FILE-001](#c4v-file-001) | Error | Department in the wrong folder |
| [C4V-FILE-002](#c4v-file-002) | Error | Entry in the wrong place |
| [C4V-FILE-003](#c4v-file-003) | Error | Department named more than once or never |
| [C4V-FILE-004](#c4v-file-004) | Error | Statement outside the main block |
| [C4V-FILE-005](#c4v-file-005) | Error | Language version missing or unknown |
| [C4V-FILE-006](#c4v-file-006) | Warning | File outside the folders |

<a id="c4v-file-001"></a>

### C4V-FILE-001: Department in the wrong folder

**Error.** C4visual says: The department “…” is in the folder “departments/…/”. The block's ID must match the folder name.

**What it means:** Every department has a folder of its own, named exactly like its ID. In this file there is a department with another ID than the folder.

**Why it matters:** C4visual decides by the folder which department maintains something and may change it. Here the content belongs to one department but lies with another.

**How to fix it:**

- The ID in the block is misspelled: change it so that it matches the folder name exactly.
- The file is in the wrong folder: move it to the folder of its department.
- The folder has the wrong name: move all files of the department to a folder with its ID. An admin then checks that the department's rights belong to this ID.
- The block was left over when a file was copied: delete it.

<a id="c4v-file-002"></a>

### C4V-FILE-002: Entry in the wrong place

**Error.** C4visual says: “… …” is not allowed here. Catalog elements belong in “catalog/” (in department files only with “local”), departments in their folder under “departments/”, and the documents of a department inside its “department” block.

**What it means:** The entry is not allowed in this file. Shared entries such as systems and master data are in the catalog. What belongs to a department is in its folder, and there in its `department` block.

**Why it matters:** The place says who is responsible for an entry. In the wrong place, a department maintains something that holds for everybody, or IT maintains something that belongs to a department.

**How to fix it:**

- The entry holds for the whole company: move it to a file in the folder `catalog`. This is also the place for a value scale.
- Only this department uses the system, the interface or the data: put the entry into the block of the department, and write `local` before it. A warning appears for it until IT has reviewed it.
- It is a document of the department: put it into the block of the department.
- A department is in the catalog: move it to its own folder under `departments`.
- The same thing is recorded in the right place already: delete the entry here.

<a id="c4v-file-003"></a>

### C4V-FILE-003: Department named more than once or never

**Error.** C4visual says: The department “…” must be declared exactly once with a display name. Further blocks without a name only add to that declaration.

**What it means:** A department may be split across several files. But exactly one of its blocks must carry the display name. Here several blocks carry it, or none does.

**Why it matters:** It is not clear which block describes the department. What a reported block says about the department itself does not count, for example which systems it uses.

**How to fix it:**

- Several blocks have a name: keep it in the main block only. Also move the description, sites, parent department, tags, link and properties there.
- No block has a name: write it in quotation marks after the ID, in the block that describes the department.
- The file with the main block was deleted or moved: bring it back, or add the block again.
- The block is a copy that nobody needs: delete it.

<a id="c4v-file-004"></a>

### C4V-FILE-004: Statement outside the main block

**Error.** C4visual says: A contribution block of the department “…” sets “…”. Only the declaration with a display name may set it; its value stays in effect.

**What it means:** This department is split into several blocks. A block without a display name holds a statement that may only be in the main block with the name: parent department, sites, description, tags, link or properties. Roles, processes, used systems and local elements are allowed there.

**Why it matters:** C4visual does not use the statement at this place. Whoever changes it there sees no effect in any view.

**How to fix it:**

- Move the statement to the block that carries the display name.
- If it is there already, check which one is right, and delete it here.
- If it is out of date, delete it.

<a id="c4v-file-005"></a>

### C4V-FILE-005: Language version missing or unknown

**Error.** C4visual says: “…” is missing or does not set a supported DSL version (“dslVersion”: “…”; supported: …). Nothing else is checked until it does.

**What it means:** The file `c4visual.json` says in which version of the language the files are written. It is missing, cannot be read, names no version, or names one that this C4visual does not know.

**Why it matters:** C4visual then reads not a single file. All views stay empty, and other errors are not reported.

**How to fix it:**

- The file is missing: add it at the top level, beside the folders `catalog` and `departments`, with the content `{ "dslVersion": "0" }`.
- The setting is missing or wrong: write `"dslVersion": "0"`.
- The file is damaged: look for a missing or extra comma, quotation mark or bracket.
- The files come from a newer C4visual: have the installation updated instead of changing the version.

<a id="c4v-file-006"></a>

### C4V-FILE-006: File outside the folders

**Warning.** C4visual says: The file “…” is outside the workspace folders and is ignored. .c4v files belong in “catalog/” or “departments/&lt;department&gt;/”, .bpmn files in “departments/&lt;department&gt;/”.

**What it means:** This file is in a place where C4visual reads no files of this kind. It is passed over.

**Why it matters:** Everything in the file is missing from the views. References to it lead nowhere.

**How to fix it:**

- A `.c4v` file for everybody belongs in the folder `catalog`, one of a department in its folder under `departments`, not directly in `departments`.
- A `.bpmn` file always belongs in the folder of a department, never in the catalog. Then check that its process still names it with the right path.
- The folder is misspelled: rename it. Upper and lower case count.
- Nobody needs the file: delete it.

<!-- /codes -->

## ORG: Organization

The company and its departments do not form one tree. The rules: [specification](language-specification.md#6-organization-and-actors).

<!-- codes: ORG, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-ORG-001](#c4v-org-001) | Error | Departments assigned in a circle |
| [C4V-ORG-002](#c4v-org-002) | Error | Not exactly one company |

<a id="c4v-org-001"></a>

### C4V-ORG-001: Departments assigned in a circle

**Error.** C4visual says: Cycle in the department hierarchy (partOf): …

**What it means:** A department belongs to another one, and that one belongs to the first again, over one or more steps. Or a department is placed under itself. The message shows the circle.

**Why it matters:** Nobody can tell which department is at the top. The organization cannot be shown correctly like this.

**How to fix it:**

- Find the highest department in the circle, and remove its parent department or enter the right one.
- If two departments were entered the wrong way round, correct both.
- If a department is placed under itself, remove that statement.
- One change in the right place is enough: the error then goes away for all departments of the circle.

<a id="c4v-org-002"></a>

### C4V-ORG-002: Not exactly one company

**Error.** C4visual says: Exactly one company must be declared; found: …

**What it means:** C4visual describes exactly one company. None is entered, or more than one.

**Why it matters:** Legal entities and sites are part of the company's entry. Without it they are missing too, and with several it is not clear whose architecture this is.

**How to fix it:**

- It is missing: enter it in the catalog with `company`, an ID and a name.
- It should be there already: check whether its file was deleted or moved, or has an error.
- They are several legal entities of one group: keep one company, enter the others in it as `legalEntity`, and move their sites there too.
- One entry comes from an example or a copy: delete it.

<!-- /codes -->

## SYS: Systems

A system lacks what an architecture review asks for first. The rules: [specification](language-specification.md#7-systems).

<!-- codes: SYS, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-SYS-001](#c4v-sys-001) | Warning | System without a responsible department |
| [C4V-SYS-002](#c4v-sys-002) | Info | System without recorded use |

<a id="c4v-sys-001"></a>

### C4V-SYS-001: System without a responsible department

**Warning.** C4visual says: The system “…” has no accountable department (owner).

**What it means:** No department is entered as responsible for this system. Details such as “Business owner” or “IT owner” in the properties do not replace it.

**Why it matters:** When there is a fault, a change or a question about the contract, it is not clear who decides.

**How to fix it:**

- Enter the department that is responsible for the system. Often this is IT or the department that uses it most.
- If the department is not recorded yet, add it first.
- If the system belongs to another company, such as the portal of a customer or carrier, mark it as external. Then no department is needed. A cloud system that you rent is not external: it needs a department.
- If the system no longer exists, remove the entry and everything that still names it, such as interfaces.

<a id="c4v-sys-002"></a>

### C4V-SYS-002: System without recorded use

**Info.** C4visual says: The system “…” is not used by any role, actor, department or active process.

**What it means:** No department, no role, no external actor and no step of a process in use names this system or one of its parts. Archived processes do not count, even if they still name it. Interfaces, reports, and data for which it is the leading system do not count as use here.

**Why it matters:** The company may be paying for a system that nobody needs. Or it is needed, and nobody asks the people affected when it is replaced.

**How to fix it:**

- A department or role uses it: enter the system there.
- It is needed in a process: enter it on the steps.
- It only works in the background, for example between two other systems: the finding stays, and the entry is right.
- Nobody uses it any more: ask IT whether it can be switched off, and then remove the entry and everything that still names it, such as interfaces.

<!-- /codes -->

## VAL: Values and properties

A value is outside the values a statement or a property allows. VAL-008 and VAL-009 depend on a date: the app shows them under **Architecture** › **Overview**, as **Date hints**, and in the details of the system or asset, not on the page **Diagnostics**. `c4visual validate` prints them too (`--today` sets the date). A compile of the files alone never has them, so the VS Code extension does not show them. The rules: [specification](language-specification.md#5-common-attributes).

<!-- codes: VAL, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-VAL-001](#c4v-val-001) | Error | Value not allowed |
| [C4V-VAL-002](#c4v-val-002) | Info | System category may be misspelled |
| [C4V-VAL-003](#c4v-val-003) | Warning | Value not on the value scale |
| [C4V-VAL-004](#c4v-val-004) | Warning | Value scale declared twice |
| [C4V-VAL-005](#c4v-val-005) | Warning | Date or number in the wrong form |
| [C4V-VAL-006](#c4v-val-006) | Warning | Unknown value of a property |
| [C4V-VAL-007](#c4v-val-007) | Info | System at end of life still in processes |
| [C4V-VAL-008](#c4v-val-008) | Info | Vendor support has ended |
| [C4V-VAL-009](#c4v-val-009) | Info | Contract: mind the notice period |

<a id="c4v-val-001"></a>

### C4V-VAL-001: Value not allowed

**Error.** C4visual says: “…” is not a valid value for “…”, so it is ignored. Allowed: …

**What it means:** This statement has a fixed list of values, and this one is not on it. The message names the allowed ones. C4visual leaves the statement out.

**Why it matters:** C4visual then works without the statement or with a default value. With a wrong level, for example, a risky connection to the shop floor can stay hidden.

**How to fix it:**

- The value is misspelled: take one from the message, written exactly like that.
- It is a document in the wrong place: a system guide belongs in the catalog, a work instruction or a test case in the block of the department. Move the document.
- It is about a level: only the numbers from 0 to 4 are allowed.
- Something runs at fixed times: write `schedule` and after it the time in quotation marks, for example `schedule "daily at 6 am"`.
- No value fits: leave the statement out, and write it in the description. Only the kind of a document is required.

<a id="c4v-val-002"></a>

### C4V-VAL-002: System category may be misspelled

**Info.** C4visual says: “…” is not a known system category, so it sets neither the icon nor the default ISA-95 level. Your own categories are allowed; check the spelling.

**What it means:** C4visual does not know this system category, but it is very similar to a known one. It is probably a typing mistake. Categories of your own are allowed.

**Why it matters:** With a typing mistake, a system gets the wrong icon and perhaps the wrong level. A shop floor system then stands among the office systems, for example. If the mistake is in the target of a value stream, no system matches it.

**How to fix it:**

- It is a typing mistake: take the category that the message suggests.
- It is a category of your own: leave it as it is. The finding stays as long as the name is so similar to a known category.
- The category says nothing useful: remove it.

<a id="c4v-val-003"></a>

### C4V-VAL-003: Value not on the value scale

**Warning.** C4visual says: “…” is not on the value scale of the property “…”, so it is not ranked. Values from lowest to highest: …

**What it means:** Your company has declared a value scale for this property in the catalog, from the lowest to the highest value. The value here is not on it. It is kept but has no place in the order.

**Why it matters:** Views that are coloured by this property cannot rank the value. Something important does not stand out there.

**How to fix it:**

- The value is spelled differently from the scale: take the spelling from the message. Upper and lower case and spaces count.
- Another value of the scale says it as well: use that one.
- The value should be on the scale: IT adds it there in the right position.
- The property does not fit here: remove it.

<a id="c4v-val-004"></a>

### C4V-VAL-004: Value scale declared twice

**Warning.** C4visual says: The value scale of the property “…” is already declared in “…”; only the first declaration counts.

**What it means:** There is more than one value scale for the same property in the catalog. Only the first one counts. The message says which file holds it.

**Why it matters:** Whoever changes this second scale changes nothing. Values that are only here count as unknown.

**How to fix it:**

- Add to the first scale what it lacks, and then delete the second one, the one reported here.
- If this one should count, delete the other.
- If this scale is meant for another property, correct the name of the property.

<a id="c4v-val-005"></a>

### C4V-VAL-005: Date or number in the wrong form

**Warning.** C4visual says: The property “…” expects …; “…” is not.

**What it means:** This property expects a date or a number in a fixed form, for example the contract end or the cost per year. The value here has another form.

**Why it matters:** C4visual only shows the value as text and cannot calculate with it. A finding about a contract that ends soon or support that has ended is then missing.

**How to fix it:**

- Date: write year, month and day, for example `2027-12-31`. The day must exist in the calendar.
- Whole number, such as months or users: write digits only, without a unit.
- Amount: write it without a currency and without a thousands separator, with decimals after a point, for example `1250.50`.
- The value is not known: remove the property instead of entering “unknown”.

<a id="c4v-val-006"></a>

### C4V-VAL-006: Unknown value of a property

**Warning.** C4visual says: “…” is not a known value of the property “…”. Known values: … A value scale (propertyScale) declares your own values.

**What it means:** For this property, such as lifecycle or criticality, C4visual knows certain values. This is not one of them. It is kept as text.

**Why it matters:** C4visual does not understand the value. For example, it then does not recognize that a system has reached its end of life.

**How to fix it:**

- Take a value from the message, written exactly like that. The views show it in the language of the reader.
- Your company wants to use values of its own: IT declares a value scale for them in the catalog. After that, only the values of the scale count. But C4visual does not know what they mean: for the lifecycle, only `end_of_life` counts as end of life.
- The detail is not known or does not fit here: remove the property.

<a id="c4v-val-007"></a>

### C4V-VAL-007: System at end of life still in processes

**Info.** C4visual says: The system “…” is marked end of life (lifecycle end_of_life), but processes still use it.

**What it means:** This system is entered as end of life. All the same, it or one of its parts is still named on at least one step of a process that is not archived.

**Why it matters:** When the system is switched off, these steps can no longer be done the way they are now.

**How to fix it:**

- Another system has replaced it already: enter the new one on the steps.
- There is no replacement yet: plan one with the departments affected. The finding stays until the steps have been changed.
- The system is only phasing out or is still in operation: correct the lifecycle.
- The process no longer exists: archive it or delete it. Archived processes do not count here.

<a id="c4v-val-008"></a>

### C4V-VAL-008: Vendor support has ended

**Info.** C4visual says: Vendor support for the system “…” ended on …, but processes still use it.

**What it means:** The date until which the vendor supports this system has passed. At least one step of a process that is not archived still uses the system or one of its parts.

**Why it matters:** Without support there are usually no more corrections or security updates. If the system fails, the vendor may not help.

**How to fix it:**

- The support was extended, or the system was brought to a new version: enter the new date.
- The support really has ended: plan an update, an extension or a replacement with IT. Until then, the finding stays.
- The steps use another system by now: correct them. Archived processes do not count.
- The date is wrong: correct it or remove it.

<a id="c4v-val-009"></a>

### C4V-VAL-009: Contract: mind the notice period

**Info.** C4visual says: The contract for “…” ends on … You can give notice until …

**What it means:** The contract for this system or asset has an end date and a notice period. Together they give the last day on which you can give notice in time. The finding appears 90 days before that day and stays until the contract ends. C4visual only calculates with these two entries: what the contract says decides.

**Why it matters:** If the last day to give notice is missed, the contract may be extended although nobody wants that. And whoever gives notice needs time before that to find a replacement.

**How to fix it:**

- Find out with purchasing and the responsible department whether the contract should continue. If it should end, give notice by the day the finding names.
- That day has already passed: ask purchasing at once whether the contract ends all the same or is extended.
- It was extended: enter the new contract end.
- It continues without a fixed end: remove the contract end.
- Notice has been given: nothing needs to change here. The finding goes away by itself after the contract end.
- The contract end or the notice period is wrong: correct it.

<!-- /codes -->

## MD: Master data and transaction data

The Stammdaten rules: exactly one leading system per attribute group, and the data reaches the systems that use it. The rules: [specification](language-specification.md#8-stammdaten-and-transaction-data).

<!-- codes: MD, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-MD-001](#c4v-md-001) | Error | Master data without a leading system |
| [C4V-MD-002](#c4v-md-002) | Error | More than one leading system |
| [C4V-MD-003](#c4v-md-003) | Warning | Master data without an interface |
| [C4V-MD-004](#c4v-md-004) | Warning | Leading system not reviewed yet |
| [C4V-MD-005](#c4v-md-005) | Error | Responsibility outside the attribute groups |
| [C4V-MD-006](#c4v-md-006) | Error | Field outside the attribute groups |
| [C4V-MD-007](#c4v-md-007) | Error | Loop between header and line |
| [C4V-MD-008](#c4v-md-008) | Info | Transaction data without a key field |
| [C4V-MD-009](#c4v-md-009) | Info | Key without a matching key field |
| [C4V-MD-010](#c4v-md-010) | Info | Attribute also recorded as a field |

<a id="c4v-md-001"></a>

### C4V-MD-001: Master data without a leading system

**Error.** C4visual says: The master data “…” has no leading system. Every attribute group needs exactly one.

**What it means:** For this master data, or one of its attribute groups, nobody has said in which system it is maintained as the authority. Every attribute group needs exactly one leading system.

**Why it matters:** When two systems say different things, nobody can tell which one is right.

**How to fix it:**

- Enter the system in which the data is maintained and from which the others get it.
- If it is maintained in several systems, decide with the departments which one counts.
- If another system leads for some of the details, split the master data into attribute groups.
- If the data is created anew with every transaction, like an order, record it as transaction data.

<a id="c4v-md-002"></a>

### C4V-MD-002: More than one leading system

**Error.** C4visual says: The master data “…” has more than one leading system (…). Every attribute group needs exactly one.

**What it means:** This master data, or one of its attribute groups, has more than one leading system. There may be only one. A system and one of its modules count as two as well.

**Why it matters:** When the systems say different things, the model does not tell which one is right.

**How to fix it:**

- Decide with the departments which system counts, and remove the others as leading systems.
- One of the systems only receives the data: enter it as a consumer instead.
- Each system leads for a different part of the details: split the master data into attribute groups, each with its leading system. The leading system and the fields are then only in the attribute groups.
- A system and its module are entered: keep only one of the two.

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

### C4V-MD-004: Leading system not reviewed yet

**Warning.** C4visual says: The leading system “…” for the master data “…” is a local element that has not been reviewed yet (shadow IT).

**What it means:** The leading system of this master data, or of one of its attribute groups, is a tool that a department recorded itself. IT has not reviewed it yet.

**Why it matters:** Others rely on this data. Perhaps nobody backs it up, and perhaps only one person knows the tool.

**How to fix it:**

- The tool really leads the data: an Expert reviews it and promotes it to the catalog.
- It is in the catalog already under another name: an Expert maps it to that entry.
- The data is really maintained in another system: enter that one as the leading system.
- The data would be better kept in a system run by IT: plan the move, and change the leading system afterwards.

<a id="c4v-md-005"></a>

### C4V-MD-005: Responsibility outside the attribute groups

**Error.** C4visual says: The master data “…” has attribute groups, so “leading” and “maintainedBy” belong in the groups, not on the object.

**What it means:** This master data is split into attribute groups. Even so, a leading system (`leading`) or a maintaining department (`maintainedBy`) is also stated for the master data as a whole. Both then belong in the attribute groups.

**Why it matters:** It is unclear which attribute group the statement is meant for. The overview of the master data counts only what the attribute groups say.

**How to fix it:**

- Write the statement into each attribute group it applies to, and remove it from the master data as a whole. Consumers may stay there.
- The attribute groups already say everything: remove only the statement outside them.
- The same system leads for all details and the split is not needed: move everything from the attribute groups to the master data as a whole, then remove the groups. Steps and interfaces that name a group must then name the master data.

<a id="c4v-md-006"></a>

### C4V-MD-006: Field outside the attribute groups

**Error.** C4visual says: The field “…” is at object level of the master data “…”, which has attribute groups. Fields then belong in a group; otherwise the field has no leading system.

**What it means:** This master data is split into attribute groups, but one field is in none of them.

**Why it matters:** The leading system is stated at the attribute group. So for this field nobody knows which system holds the valid value.

**How to fix it:**

- Move the field into the attribute group it belongs to.
- It fits into none: add another attribute group with its leading system.
- The same system leads for all fields and the split is not needed: move everything from the attribute groups to the master data as a whole, then remove the groups. Steps and interfaces that name a group must then name the master data.
- The field is not needed: remove it.

<a id="c4v-md-007"></a>

### C4V-MD-007: Loop between header and line

**Error.** C4visual says: Cycle in the transaction data headers (partOf): … A line cannot be its own header.

**What it means:** Transaction data can belong to a header, as an invoice line belongs to its invoice. Here this goes round in a loop: the data belongs to itself, directly or through other data.

**Why it matters:** A line takes over the key of its header. In a loop it stays open what a single record is, and KPIs build on that.

**How to fix it:**

- Header and line name each other: remove `partOf` at the header. Only the line names its header.
- The data names itself as its header: name the right header, or remove the `partOf` statement.
- Several kinds of data form the loop: the message shows it. Find the link that is wrong and correct it.

<a id="c4v-md-008"></a>

### C4V-MD-008: Transaction data without a key field

**Info.** C4visual says: The transaction data “…” has fields but no key field of its own. Flag the fields that identify a record with “key”.

**What it means:** Fields are recorded for this transaction data, but none is marked as a key field. A key field identifies a record, as the invoice number identifies an invoice.

**Why it matters:** It stays open what exactly one record is. Whoever builds reports on it easily counts things twice.

**How to fix it:**

- The right field is there already: mark it as a key field. It can also be several that identify a record together.
- It is still missing: add it and mark it.
- The data is the lines of a header: it needs a key field of its own, for example the line number. The key of the header is not enough.
- The fields are not needed here: remove them. Without fields there is no such finding.

<a id="c4v-md-009"></a>

### C4V-MD-009: Key without a matching key field

**Info.** C4visual says: The key “…” of the master data “…” names none of its key fields. Flag the field of that name with “key”, or declare it.

**What it means:** This master data says what its key is called, for example “customer number”. But none of the recorded fields is a key field of that name.

**Why it matters:** Whoever brings data from two systems together must know which field identifies a record. Here the model says two different things, or only half of it.

**How to fix it:**

- The field is recorded but not marked: mark it as a key field.
- The key field has a different name: make the names the same, or enter the name of the key as another name of the field.
- The field is missing: add it as a key field.
- The stated key is wrong: correct or remove it.

<a id="c4v-md-010"></a>

### C4V-MD-010: Attribute also recorded as a field

**Info.** C4visual says: The entry “…” in the “attributes” of “…” has the name of the field “…”. The field already describes it: remove the entry.

**What it means:** An entry in the simple list of attributes has the same name as a field of the same master data. The field already describes it. Upper and lower case, spaces and punctuation do not count.

**Why it matters:** The same thing is in two places. If only one of them is changed later, nobody knows which one is right.

**How to fix it:**

- Both mean the same: remove the entry from the list of attributes. The field stays.
- They mean different things: give one of the two a more exact name.
- The field was added by mistake: remove the field and keep the entry.

<!-- /codes -->

## IF: Interfaces

An interface that carries nothing, connects a system to itself or is moved by hand. The rules: [specification](language-specification.md#9-interfaces).

<!-- codes: IF, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-IF-001](#c4v-if-001) | Warning | Interface without data |
| [C4V-IF-002](#c4v-if-002) | Info | Transfer by hand |
| [C4V-IF-003](#c4v-if-003) | Error | Interface to itself |

<a id="c4v-if-001"></a>

### C4V-IF-001: Interface without data

**Warning.** C4visual says: The interface “…” carries no data: “carries” is missing.

**What it means:** The interface connects two sides, but nobody has entered which data it transfers.

**Why it matters:** Nobody can see what is affected when the interface fails. C4visual can also report a manual handover although the connection exists.

**How to fix it:**

- Enter the master data or transaction data that is transferred.
- If the data is not recorded yet, add it first.
- If you do not know, ask the department that owns the interface, or IT.
- If the interface no longer exists, delete the entry.

<a id="c4v-if-002"></a>

### C4V-IF-002: Transfer by hand

**Info.** C4visual says: “…” is a manual interface: a person moves the data. Consider automating it.

**What it means:** This interface is recorded as manual: somebody exports and imports the data, or types it in again.

**Why it matters:** This takes time on every occasion and causes mistakes. When the person is away, the data is not transferred.

**How to fix it:**

- Check with IT whether the transfer can be automated. Then enter the new protocol.
- If it has long been automatic, correct the protocol. If somebody only starts it by hand, that belongs to the trigger.
- If automating it is not worth it, the finding stays. The entry is right all the same.
- If nobody transfers this data any more, delete the entry.

<a id="c4v-if-003"></a>

### C4V-IF-003: Interface to itself

**Error.** C4visual says: The interface “…” connects “…” to itself. Source and target must be different.

**What it means:** The source and the target of this interface are the same element. But an interface connects two different ones.

**Why it matters:** The real other side is missing. Whoever changes it or switches it off cannot see that this transfer depends on it.

**How to fix it:**

- One of the two sides is entered wrongly: correct it.
- The data goes from one module of the system to another: enter the two modules.
- Two separate installations of the same system exchange data: record them as two systems.
- No data is transferred: delete the interface.

<!-- /codes -->

## LOC: Local elements (shadow IT)

A department's own tools wait for an Expert's review: promote them to the catalog or map them to an element it already has. The rules: [specification](language-specification.md#14-merge-semantics).

<!-- codes: LOC, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-LOC-001](#c4v-loc-001) | Warning | Local element, not reviewed yet |
| [C4V-LOC-002](#c4v-loc-002) | Warning | Local element similar to the catalog |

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

### C4V-LOC-002: Local element similar to the catalog

**Warning.** C4visual says: The local element “…” looks like the catalog element “…”. If they are the same, map it.

**What it means:** A department has recorded something that has the same or almost the same name as an entry in IT's catalog, or a similar ID. The two may be the same thing. C4visual compares only names and IDs.

**Why it matters:** If the same thing is in the model twice, neither entry shows who really uses it.

**How to fix it:**

- Both are the same: an Expert maps the department's entry to the entry in the catalog.
- They are two different things: give the department's entry a clearly different name. Adding a word is often not enough. If the finding stays, the ID is still too similar. An Expert can change it.
- It is something of its own and is needed: an Expert promotes it to the catalog. That ends this finding too.
- The department no longer uses it: remove its entry, also from the steps that still name it.

<!-- /codes -->

## PR: Processes and BPMN

The process steps, their BPMN diagram and how data passes between the systems along the flow. PR-003, the manual handover (Medienbruch), is the finding departments look at first. PR-010 and PR-011 concern steps that name a linked process with `calls`. The rules: [specification](language-specification.md#13-processes-and-bpmn-linking).

<!-- codes: PR, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-PR-001](#c4v-pr-001) | Error | Process diagram not found |
| [C4V-PR-002](#c4v-pr-002) | Error | Step or lane not in the diagram |
| [C4V-PR-003](#c4v-pr-003) | Warning | Manual handover between two systems |
| [C4V-PR-004](#c4v-pr-004) | Info | Tasks in the diagram not linked yet |
| [C4V-PR-005](#c4v-pr-005) | Warning | Data not expected in this system |
| [C4V-PR-006](#c4v-pr-006) | Error | Process step without a name |
| [C4V-PR-007](#c4v-pr-007) | Error | Process diagram not readable |
| [C4V-PR-008](#c4v-pr-008) | Info | Diagram without a process |
| [C4V-PR-009](#c4v-pr-009) | Error | ID used more than once in a process |
| [C4V-PR-010](#c4v-pr-010) | Warning | Process inside itself |
| [C4V-PR-011](#c4v-pr-011) | Warning | Step with an archived process |

<a id="c4v-pr-001"></a>

### C4V-PR-001: Process diagram not found

**Error.** C4visual says: The BPMN file “…” of the process “…” was not found.

**What it means:** The process names a file with its diagram, but C4visual does not find it.

**Why it matters:** The diagram is missing. C4visual assumes that the steps run in the order in which they are entered, and can miss manual handovers or report wrong ones.

**How to fix it:**

- Check the name, upper and lower case too, and the path. It starts at the folder of the file that holds the process.
- The file is in the wrong place: it must end in `.bpmn` and lie in the folder of a department.
- The file was not delivered or was deleted: add it, or draw the diagram again.
- The process needs no diagram: remove the line with `bpmn`. Every step then needs a name.

<a id="c4v-pr-002"></a>

### C4V-PR-002: Step or lane not in the diagram

**Error.** C4visual says: In the process “…”, a step or lane refers to “…”, but “…” has no element with this ID.

**What it means:** Details are recorded for a step or a lane of this process, but the diagram has no matching element with this ID. A lane is the band in the diagram that shows who does something.

**Why it matters:** The details, such as system and data, belong to nothing that is drawn. Whoever reads the diagram does not find them there.

**How to fix it:**

- The element was drawn again or the diagram was replaced: link the details to the new element.
- The process has the wrong diagram: assign the right one.
- The element is no longer part of the flow: remove its details.
- It is missing from the diagram: draw it, and link the details to it.
- The ID belongs to something else, such as an arrow: a step needs a task, an event, a gateway or a sub-process. A lane needs a lane or a pool.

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

### C4V-PR-005: Data not expected in this system

**Warning.** C4visual says: In the process “…”, the step “…” reads “…” in “…”, which is neither the leading system nor a consumer of this data.

**What it means:** A step reads data in a system. But the model does not say how the data gets there: the system does not lead it, is not known to receive it, and no step before has created it in a system.

**Why it matters:** Somebody may be working with a copy that IT does not know about and that can be out of date.

**How to fix it:**

- The system really uses this master data: have it entered there as a consumer. An interface alone is not enough. If it is missing, C4visual reports that next.
- It is transaction data: if it is created in this system, enter the system as its origin. If it comes from another one, record the interface that brings it here.
- A step before creates the data: add that there, with its system, and check the flow. A step without a system does not count.
- The step names the wrong system or the wrong data: correct the step.

<a id="c4v-pr-006"></a>

### C4V-PR-006: Process step without a name

**Error.** C4visual says: The process “…” has no BPMN file, so the step “…” needs a name.

**What it means:** This process has no diagram, and one of its steps has no name. Only with a diagram can the names come from there.

**Why it matters:** Whoever reads the process does not learn what happens in this step.

**How to fix it:**

- Give the step a short name that says what is done, for example “Create the purchase order”.
- There is a diagram of this process: assign it to the process, and link every step to its element in the diagram. Then the names come from there.
- The step is not needed: remove it.

<a id="c4v-pr-007"></a>

### C4V-PR-007: Process diagram not readable

**Error.** C4visual says: The BPMN file “…” of the process “…” cannot be read: … Until it is fixed, the steps run in the order they are written.

**What it means:** The file with the diagram of this process is there, but C4visual cannot read it. The message gives the reason.

**Why it matters:** The diagram is missing. C4visual assumes that the steps run in the order in which they are entered, and can miss manual handovers or report wrong ones.

**How to fix it:**

- The file is empty, cut off or damaged: save it again in the drawing program, or take an earlier version.
- It is not BPMN 2.0: choose this format for the export in the drawing program.
- It has something that C4visual cannot read, for example an element ID with umlauts: change this place in the drawing program. If a step names the changed ID, adjust the step.
- None of this helps: draw the diagram again in C4visual.
- The process needs no diagram: remove it from the process, and delete the file. Every step then needs a name.

<a id="c4v-pr-008"></a>

### C4V-PR-008: Diagram without a process

**Info.** C4visual says: No process names the BPMN file “…”, so it is not evaluated. Link it to a process (“bpmn”) or delete it.

**What it means:** The folder of a department has a file with a process diagram, but no process names it. So C4visual does not read it.

**Why it matters:** Nobody sees the flow that was drawn, and its gaps go unnoticed.

**How to fix it:**

- It is the diagram of a recorded process: assign it to that process. If the process names another file, check which one is right.
- The process is not recorded yet: add it with this diagram.
- The diagram was replaced or is no longer needed: delete the file.

<a id="c4v-pr-009"></a>

### C4V-PR-009: ID used more than once in a process

**Error.** C4visual says: The process “…” has “… …” more than once. Every step and every lane needs its own ID within the process; remove this one or give it another ID.

**What it means:** Two steps or two lanes of this process have the same ID. Every step and every lane needs its own within the process.

**Why it matters:** Comments, links and findings use the ID to find a step. If it is there twice, they may end up at the wrong one.

**How to fix it:**

- The entry is there twice by mistake: move what only the second one says into the first, and remove the second.
- They are two different steps or lanes: give one of them an ID of its own. If the process has a diagram, take the ID from there.

<a id="c4v-pr-010"></a>

### C4V-PR-010: Process inside itself

**Warning.** C4visual says: The process “…” calls itself through its steps: … A process cannot be part of its own step. Remove one of the calls; if the process starts again afterwards, use “triggers”.

**What it means:** A step can point to another process that describes it in detail. Here these links lead back round in a loop: the process describes a step of itself, directly or through other processes.

**Why it matters:** Whoever wants to read how the step works is sent round in circles and finds the answer nowhere.

**How to fix it:**

- A step names the wrong process: link it to the right one, or remove the link.
- The other process does not run inside the step but starts afterwards: remove the link, and enter it as a follow-up process.
- Several departments are involved: the message shows the loop. Settle together which process really describes the step. Removing one link is usually enough. If the finding stays, there is another loop or a second step with the same link.

<a id="c4v-pr-011"></a>

### C4V-PR-011: Step with an archived process

**Warning.** C4visual says: A step of the process “…” calls the archived process “…”. An archived process no longer runs, so nothing describes the step. Link the step to another process, remove the link, or restore “…”.

**What it means:** A step points to another process that describes it in detail. That other process is archived, so it is no longer run. If several steps point to it, the finding is only at the first one.

**Why it matters:** The step no longer has a valid description. Whoever works by it follows an old procedure.

**How to fix it:**

- Another process has replaced it: link the step to that one.
- The step is now done differently: remove the link, and describe the step itself with its system and data.
- The step no longer exists: remove it.
- The other process does still run: restore it.

<!-- /codes -->

## CAP: Capabilities

A capability that no system carries. The rules: [specification](language-specification.md#10-capabilities).

<!-- codes: CAP, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-CAP-001](#c4v-cap-001) | Info | Capability without a supporting system |

<a id="c4v-cap-001"></a>

### C4V-CAP-001: Capability without a supporting system

**Info.** C4visual says: No system or module supports the capability “…” (gap).

**What it means:** No system and no module is entered as supporting this capability. Only capabilities with no others below them are checked.

**Why it matters:** Either this work is done without a system, or an entry is missing. In both cases the capability map shows a gap here, and decisions are based on it.

**How to fix it:**

- There is a system or module for it: enter the capability there. It is not enough that a process names it.
- The system is entered for the parent capability only: enter this one in the system as well.
- The department uses a tool of its own for it: record it as a local system, and enter the capability there. A warning appears for it until IT has reviewed it.
- There really is no system: the finding stays and shows the gap.
- The company does not need the capability, or it is there already under another name: remove the entry, also from the processes that name it.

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
| [C4V-DOC-002](#c4v-doc-002) | Info | Text file without a document |
| [C4V-DOC-003](#c4v-doc-003) | Warning | Document for an archived process |
| [C4V-DOC-004](#c4v-doc-004) | Warning | Document for an unknown step |
| [C4V-DOC-005](#c4v-doc-005) | Warning | Text file not readable |
| [C4V-DOC-006](#c4v-doc-006) | Warning | Process without a work instruction |

<a id="c4v-doc-001"></a>

### C4V-DOC-001: Document without a valid text

**Error.** C4visual says: The document “…” has no valid text: …

**What it means:** The document is recorded, but C4visual does not know where its text is. The message gives the reason.

**Why it matters:** Somebody who needs the instructions may not find them.

**How to fix it:**

- The file does not exist: check the name, upper and lower case too, or add the file.
- The file is in the wrong place: it must end in `.md` and lie in the folder of its own department, for a document of the catalog in the folder `catalog`.
- Neither a file nor an address is named: add `file` for a text in C4visual, or `url` for a text in another system.
- Both are named: remove one of them.
- Nobody needs the document any more: delete the entry.

<a id="c4v-doc-002"></a>

### C4V-DOC-002: Text file without a document

**Info.** C4visual says: No document names the file “…”, so nobody finds it in the app. Add a “document” that names it with “file”, or delete the file.

**What it means:** A folder of a department or of the catalog has a text file that ends in `.md`. No document names it.

**Why it matters:** Nobody finds this text in the app, even if it holds important instructions.

**How to fix it:**

- The text is needed: add a document in the same department that names the file with `file`. If the file is in the catalog, the document belongs there too.
- A document still names another, older file: change the file name there.
- The text is out of date or a duplicate: delete the file.
- The text is not meant to appear in C4visual at all: keep the file outside the folders `departments` and `catalog`.

<a id="c4v-doc-003"></a>

### C4V-DOC-003: Document for an archived process

**Warning.** C4visual says: The document “…” describes the archived process “…”. Assign it to the process that replaces it, or delete it if nobody needs it any more.

**What it means:** The document describes a process, or a step of a process, that is archived. So the department no longer runs it.

**Why it matters:** Somebody could work by instructions that no longer apply. And the new process may lack them.

**How to fix it:**

- Another process has replaced it: assign the document to that one instead of the archived one, and check whether the text is still right.
- The document also belongs to processes that still run: remove only its link to the archived one.
- Nobody needs the document any more: delete it.
- The process does still run: restore it.

<a id="c4v-doc-004"></a>

### C4V-DOC-004: Document for an unknown step

**Warning.** C4visual says: The document “…” describes the step “…” of the process “…”, but the process has no such step. Assign it to the right step, or to the process as a whole.

**What it means:** The document describes a step that the process does not have. It is neither among the recorded steps nor a task in the diagram.

**Why it matters:** Whoever reads the process does not find the instructions at the step they are meant for.

**How to fix it:**

- The step was deleted or drawn again: assign the document to the step that replaces it.
- The text is about the whole process: assign it to the process.
- The document still applies to other steps: remove only its link to this one.
- An event, a gateway or an expanded sub-process in the diagram is meant: record it as a step first, because only tasks count by themselves.
- The step no longer exists and nobody needs the text: delete the document.

<a id="c4v-doc-005"></a>

### C4V-DOC-005: Text file not readable

**Warning.** C4visual says: The text in “…” cannot be read: … Everything else is read as usual.

**What it means:** C4visual cannot read a text file that ends in `.md`, or its name is not allowed. The message gives the reason. All other files are read as usual.

**Why it matters:** If the file of a document cannot be read, its text is missing for the people who work by it. A name that is not allowed can cause problems on other computers.

**How to fix it:**

- The file is not saved as UTF-8: open it in a text editor and save it with the encoding UTF-8. A renamed Word document is no text file.
- The file is too large: split the text into several documents.
- The name is not allowed: rename the file, and change the name at the document as well. Two names must not differ in upper and lower case only.
- Nobody needs the text: delete the file, and also the document that names it.

<a id="c4v-doc-006"></a>

### C4V-DOC-006: Process without a work instruction

**Warning.** C4visual says: The process “…” on the stage “…” has no work instruction, neither for the whole process nor for one of its steps. Write one, or link it with “url” if it is kept in another system.

**What it means:** This process is on a value stream, but there is no work instruction for it or for any of its steps. Normally C4visual warns only once the department has a work instruction of its own. An admin can change that.

**Why it matters:** Whoever fills in for somebody or is new does not find in C4visual how the work is done.

**How to fix it:**

- There is none yet: write one for the whole process or for one of its steps.
- It is kept in another system: add a document with a link to it.
- It is in C4visual already: assign it to this process, and check its kind. A test case does not count.
- Another process describes a step and has an instruction: link the step to that process.
- The department needs no work instructions: an admin can turn the warning off for it.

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
- If the direct connection is intended, the warning stays.

<!-- /codes -->

## KPI: KPIs and reports

KPIs (`measure`) and reports (`report`): their definitions, their link to the data and whether a report's tool gets the data it shows. The rules: [specification](language-specification.md#measures-spec-11).

<!-- codes: KPI, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-KPI-001](#c4v-kpi-001) | Warning | KPI without a definition |
| [C4V-KPI-002](#c4v-kpi-002) | Info | KPI not linked to data yet |
| [C4V-KPI-003](#c4v-kpi-003) | Error | Calculation without a numeric field |
| [C4V-KPI-004](#c4v-kpi-004) | Warning | Field outside the KPI's data |
| [C4V-KPI-005](#c4v-kpi-005) | Error | Circular reference in formulas |
| [C4V-KPI-006](#c4v-kpi-006) | Warning | Snapshot values without a rule over time |
| [C4V-KPI-007](#c4v-kpi-007) | Warning | Unclear which date counts |
| [C4V-KPI-008](#c4v-kpi-008) | Warning | Same KPI name in two departments |
| [C4V-KPI-009](#c4v-kpi-009) | Warning | Different units added up |
| [C4V-KPI-010](#c4v-kpi-010) | Info | Report outside the IT catalog |
| [C4V-KPI-011](#c4v-kpi-011) | Warning | Creating system lacks the master data |
| [C4V-KPI-012](#c4v-kpi-012) | Warning | Data path to the report not recorded |
| [C4V-KPI-013](#c4v-kpi-013) | Warning | Filter value that does not exist |
| [C4V-KPI-014](#c4v-kpi-014) | Error | KPI with both a formula and its own data |
| [C4V-KPI-015](#c4v-kpi-015) | Warning | Filter on an unsuitable field |

<a id="c4v-kpi-001"></a>

### C4V-KPI-001: KPI without a definition

**Warning.** C4visual says: The KPI “…” has no definition: “description” is missing. Without an agreed definition everyone reads it differently.

**What it means:** Nobody has described what this KPI measures.

**Why it matters:** Everyone then understands something different by it, for example revenue with or without credit notes. In meetings there are two numbers, and both are “right”.

**How to fix it:**

- Describe in one or two sentences what is counted and what is not.
- If the definition is not agreed yet, settle it with the departments that work with the number. Until then the warning rightly stays.
- If nobody uses the KPI any more, remove it.

<a id="c4v-kpi-002"></a>

### C4V-KPI-002: KPI not linked to data yet

**Info.** C4visual says: The KPI “…” is linked to no data yet: no “from” names the field or the data it is computed from, and no “formula” the KPIs it is computed from.

**What it means:** This KPI does not say from which data, or from which other KPIs, it is computed. That is allowed: you may record a KPI before its data is described.

**Why it matters:** C4visual has no answer to the question where the number comes from. When a system changes, nobody sees that the KPI may be affected.

**How to fix it:**

- Name with `from` the field or the data it is computed from.
- If it is computed from other KPIs, enter the formula with `formula`.
- If the data is not described yet, record that first. Until then the finding can stay.

<a id="c4v-kpi-003"></a>

### C4V-KPI-003: Calculation without a numeric field

**Error.** C4visual says: The KPI “…” computes “…” over “…”, which is no number, amount or quantity. Give the field a numeric “type”, aggregate a numeric field, or count with “count” or “distinct”.

**What it means:** The KPI takes a sum, an average, a smallest or a largest value. But what it names for this is no number, amount or quantity, or it is whole records instead of a field.

**Why it matters:** This number cannot be computed. Whoever builds the report has to guess what is meant.

**How to fix it:**

- Name the field with the value in `from`, for example the net amount instead of the whole invoice.
- If you want to count, use `count` for the number of records or `distinct` for the number of different values.
- If the field does hold numbers, correct its type: `number`, `amount` or `quantity`.

<a id="c4v-kpi-004"></a>

### C4V-KPI-004: Field outside the KPI's data

**Warning.** C4visual says: The “…” path of the KPI “…” to “…” starts at “…”, not at its data “…” or a header of it, so it names no field of the records the KPI aggregates. Start the path at a field of “…” and follow its references with “-&gt;”.

**What it means:** The KPI names a field for its time, breakdown, filter or unit. But the path to it does not start at the data the KPI is computed from, nor at the header of that data, such as the invoice of an invoice line.

**Why it matters:** Nobody can tell which record of the KPI belongs to which value. An analysis by it would be a guess.

**How to fix it:**

- Start the path at the data of the KPI, and follow the references from there with `->`, for example from the invoice to the customer and to its customer group.
- If `from` names the wrong data, correct it there.
- If the data are lines of a header and that is not recorded, add `partOf` to them.
- If the statement is not needed, remove it.

<a id="c4v-kpi-005"></a>

### C4V-KPI-005: Circular reference in formulas

**Error.** C4visual says: Cycle in the formulas of the KPIs: … A KPI cannot be computed from itself.

**What it means:** The formula of this KPI leads back to the KPI itself, directly or through the formulas of other KPIs. The message shows the circle.

**Why it matters:** No KPI in this circle can be computed, because each one waits for another.

**How to fix it:**

- Go through the circle in the message, and correct the formula that names the wrong KPI. The error then goes away for the others in this circle too, unless they are also in another one.
- If one of the KPIs is really computed directly from data, remove its formula and name the data with `from`.
- If the same name stands for something else, such as last year's value, record a KPI of its own for it.

<a id="c4v-kpi-006"></a>

### C4V-KPI-006: Snapshot values without a rule over time

**Warning.** C4visual says: The KPI “…” is computed from the periodic snapshot “…” but names no “overTime”. Snapshots are never summed over time: say with “overTime last” (or “first”, “average”) which value a quarter or a year shows.

**What it means:** The KPI is based on periodic snapshots, that is on a state such as the stock at the end of the month. It does not say which value counts for a quarter or a year.

**Why it matters:** If a report adds up three month-end stocks, it shows about three times the real stock for the quarter.

**How to fix it:**

- If the last state should count, as it usually does for stocks, add `overTime last`.
- If the first state or the average should count, use `overTime first` or `overTime average`.
- If the data is no snapshot at all but single transactions such as invoices, remove `snapshot periodic` from the data.

<a id="c4v-kpi-007"></a>

### C4V-KPI-007: Unclear which date counts

**Warning.** C4visual says: The KPI “…” names no “time”, and its data “…” has … date fields instead of exactly one, so it is unclear by which date the KPI is reported per month or year. Name the date field with “time”.

**What it means:** The KPI names no date by which it is reported. Otherwise C4visual takes the only date field of its data, but here there is none or more than one.

**Why it matters:** Revenue by invoice date and revenue by delivery date give different numbers for the same month.

**How to fix it:**

- Name the date with `time`.
- If the date stands at the header, for example on the invoice and not on the line, name the field of the header. C4visual does not take it by itself.
- If the date field exists but does not have the right type, give it the type `date` or `datetime`.
- If the data has no such date at all, record it there as a field of the type `date`, and name it at the KPI with `time`.

<a id="c4v-kpi-008"></a>

### C4V-KPI-008: Same KPI name in two departments

**Warning.** C4visual says: The KPIs “…” and “…” (department “…”) are both called “…”. Agree on one definition or tell the names apart.

**What it means:** Two departments each have a KPI of the same name. The aliases of a KPI count too, and capitals, spaces and punctuation make no difference.

**Why it matters:** Two reports show “Revenue” and give different numbers. Nobody can see from the name that different things are meant.

**How to fix it:**

- If both mean the same, agree on one definition. Keep one KPI, change the reports and formulas to it, and then remove the other. Reports can show the KPI of any department.
- If they mean different things, give them names that show the difference, such as “Service revenue”.
- If only one of the aliases is in the way, remove it from one of the two.

<a id="c4v-kpi-009"></a>

### C4V-KPI-009: Different units added up

**Warning.** C4visual says: The KPI “…” computes “…” over “…”, whose unit is held row by row in “…”, but no “by” breaks it down by that unit, so values in different units are added up. Add “by” with the path to “…”.

**What it means:** The KPI takes a sum or an average over values whose unit can differ from record to record, such as the currency of an invoice. But it is not broken down by that unit.

**Why it matters:** Euros and dollars, or pieces and metres, end up in one sum. That number means nothing, but it looks right.

**How to fix it:**

- Break the KPI down by the unit: add `by` with the path to the field of the unit.
- If there is a field with the converted value, for example in the company's own currency, compute the KPI from it.
- If all records have the same unit, replace what `unit` names at the field with the value by the fixed unit, for example `unit "EUR"`.
- If a filter leaves only one unit, the finding stays all the same. Add `by` then too.

<a id="c4v-kpi-010"></a>

### C4V-KPI-010: Report outside the IT catalog

**Info.** C4visual says: The report “…” runs on the local system “…”: reporting outside the IT catalog, such as in Excel. Promote the tool to the catalog or move the report to a catalog system.

**What it means:** This report is built in a tool of the department's own, often an Excel file. The tool is not in IT's catalog.

**Why it matters:** Such reports often depend on a single person. If that person is away or the file is lost, the numbers are missing.

**How to fix it:**

- If the tool is needed, an Expert promotes it to the catalog. If it is there already, they map it.
- If the report should move, build it in a system of the catalog, and then change the system here.
- If the report names the wrong system, correct it.
- If the report no longer exists, remove it.

<a id="c4v-kpi-011"></a>

### C4V-KPI-011: Creating system lacks the master data

**Warning.** C4visual says: The field “…” of “…” references master data whose key is kept in “…”. “…”, where the records of “…” are created, neither leads, consumes nor receives that group through an interface, so it cannot know the keys. Declare “…” as a consumer of the group and the interface that delivers it.

**What it means:** A system creates transaction data, such as invoices, and they hold the number of a master data record, such as the customer. According to the model, this system neither leads these numbers nor uses them nor gets them through an interface.

**Why it matters:** Either a data flow is missing from the model, or somebody types the numbers in. Then invoices and customers do not reliably match, and analyses by customer go wrong.

**How to fix it:**

- If the system gets the master data through an interface, record it, or add this data to it.
- If the system uses it, enter the system as a consumer, at the attribute group the message names. An entry only at the master data as a whole is not enough when it has attribute groups. Then also record the interface through which it gets the data.
- If the transaction data is created in another system, correct its origin.
- If the field references the wrong master data, correct the reference.

<a id="c4v-kpi-012"></a>

### C4V-KPI-012: Data path to the report not recorded

**Warning.** C4visual says: The report “…” shows KPIs computed from “…”, but “…” receives that data through no interface and does not create it either. Declare the interface that delivers “…” to “…”.

**What it means:** The report shows KPIs, but the model does not say how their data gets into the tool of the report. The tool does not create the data itself, no interface brings it there, and no data warehouse table in that system holds it.

**Why it matters:** Nobody knows how old the numbers in the report are. If IT changes the system that delivers, the report can fail without warning.

**How to fix it:**

- Record the interface that delivers the data to the tool. If there is one already, add the data to it.
- If somebody downloads the data by hand, for example to Excel, record that as a manual interface.
- If the data is in a data warehouse in that system, record the table with `loadsFrom`, and name exactly the data from the message in `holds`.
- If the report names the wrong tool or the wrong KPI, correct the report.
- If the KPI names the wrong data, correct the KPI.

<a id="c4v-kpi-013"></a>

### C4V-KPI-013: Filter value that does not exist

**Warning.** C4visual says: The KPI “…” filters “…” with “where” on “…”, which is not one of the field’s values (…), so the filter does nothing for it. Correct the value or add it to the field’s code list.

**What it means:** The KPI filters its data by a value the field does not have. It is not in the code list of the field. For a yes/no field without a code list, only `true` and `false` count.

**Why it matters:** The filter has no effect for this value. What should be left out is counted, or what should count is missing.

**How to fix it:**

- Check the spelling, upper and lower case too. The message names the values there are.
- Name the code from the code list, not its label.
- If the value really exists in the system, add it to the code list of the field.
- If it no longer exists, remove it from the filter. If it is the only one, remove the whole filter.

<a id="c4v-kpi-014"></a>

### C4V-KPI-014: KPI with both a formula and its own data

**Error.** C4visual says: The KPI “…” has both a “formula” and “from” (“…”). A formula takes its data from the KPIs it names: remove “from”, or the formula.

**What it means:** This KPI has two ways of being computed: a formula over other KPIs, and data of its own with `from`. Only one of them can apply.

**Why it matters:** The two ways can give different numbers. Nobody can say which one is the KPI.

**How to fix it:**

- If the KPI is computed from other KPIs, remove `from`. Its data then comes from those KPIs.
- If it is computed directly from data, remove the formula.
- If you need both numbers, record two KPIs with different names.

<a id="c4v-kpi-015"></a>

### C4V-KPI-015: Filter on an unsuitable field

**Warning.** C4visual says: The KPI “…” filters with “where” on “…”, a field of the type “…”. A filter keeps or drops records by a list of values and is meant for code and yes/no fields: on an amount, a date or a free text it keeps only the records that hit a value exactly. Filter on a code or yes/no field, or give the field the type “code”.

**What it means:** The KPI filters by a field that holds neither codes nor yes/no values but, for example, an amount, a date or free text. A filter only compares with single values that must be exactly the same.

**Why it matters:** On an amount or a date such a filter hardly ever matches, on free text only with exactly the same spelling. The KPI can then easily show a wrong number.

**How to fix it:**

- Filter by a field with codes or yes/no values, for example by the document type.
- If the field does hold fixed codes, give it the type `code`, and ideally a code list.
- If it is about a period, you need no filter: `time` names the date the KPI is reported by.
- If it is about sites or legal entities, break the KPI down by them with `by` instead of filtering.

<!-- /codes -->

## SRC: Physical sources and the DWH

Source tables, the data warehouse and their loads, checked against the leading systems, the origins and the interfaces (the Datenhoheit), compared at system level. The rules: [specification](language-specification.md#physical-schemas-spec-12).

<!-- codes: SRC, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-SRC-001](#c4v-src-001) | Warning | Stored data of unclear origin |
| [C4V-SRC-002](#c4v-src-002) | Warning | Column does not fit the table's content |
| [C4V-SRC-003](#c4v-src-003) | Warning | Not loaded from the leading system |
| [C4V-SRC-004](#c4v-src-004) | Warning | Load source without the shared key |
| [C4V-SRC-005](#c4v-src-005) | Warning | Table loads without an interface |
| [C4V-SRC-006](#c4v-src-006) | Error | Tables load in a circle |
| [C4V-SRC-007](#c4v-src-007) | Info | Fact table coarser than its data |
| [C4V-SRC-008](#c4v-src-008) | Error | Duplicate table or column name |
| [C4V-SRC-009](#c4v-src-009) | Info | KPI field without a source column |
| [C4V-SRC-010](#c4v-src-010) | Info | Dimension cannot be joined |
| [C4V-SRC-011](#c4v-src-011) | Warning | Fact table without the KPI's date |
| [C4V-SRC-012](#c4v-src-012) | Info | Dimension without a business key |
| [C4V-SRC-013](#c4v-src-013) | Warning | Two columns for the same field |
| [C4V-SRC-014](#c4v-src-014) | Error | Schema described twice |
| [C4V-SRC-015](#c4v-src-015) | Info | Field path not in its short form |
| [C4V-SRC-016](#c4v-src-016) | Warning | Origin of a column is ambiguous |
| [C4V-SRC-017](#c4v-src-017) | Warning | Statement without a meaning here |
| [C4V-SRC-018](#c4v-src-018) | Warning | Invalid or duplicate dbt name |
| [C4V-SRC-019](#c4v-src-019) | Warning | Foreign key with a wrong target |
| [C4V-SRC-020](#c4v-src-020) | Info | Schema without an SQL dialect |

<a id="c4v-src-001"></a>

### C4V-SRC-001: Stored data of unclear origin

**Warning.** C4visual says: The source table “…” stores “…”, but its system “…” neither leads that data, creates it, consumes it nor receives it through an interface. Nobody keeps such a copy in step with the leading system. Declare the system as a consumer and the interface that delivers the data, or remove the data from the table.

**What it means:** A table stores data its system has nothing to do with according to the model. The system neither leads nor creates the data, is not entered as a consumer and gets it through no interface.

**Why it matters:** It may be a copy that nobody keeps in step with the leading system. Whoever works with it may use an old address or an old price.

**How to fix it:**

- If the system gets the data through an interface, record it, or add this data to it.
- If the system uses master data, enter it as a consumer of the attribute group the message names, and record the interface through which it gets the data. For transaction data such as orders, only the interface or the right origin helps.
- If the system really leads this master data itself, correct the leading system.
- If the table stores something else, correct `holds` or the `maps` of its columns.
- If the table belongs to a data warehouse, add with `loadsFrom` which tables it loads from.

<a id="c4v-src-002"></a>

### C4V-SRC-002: Column does not fit the table's content

**Warning.** C4visual says: The column “…” maps a field whose path starts at “…”, but its table “…” holds neither that data nor a line it is the header of. Start the path at what the table holds, or name that data in the table’s “holds”.

**What it means:** The column is said to store a field that belongs to other data than what its table holds according to the model. Allowed are the data of the table itself and, for lines, that of their header.

**Why it matters:** Nobody can tell which row of the table the value belongs to. That makes the way of a number back to its source uncertain.

**How to fix it:**

- If the table holds this data too, add it to `holds`. If there is no `holds` at all, enter it.
- If the data of the table are lines of a header and that is not recorded, add `partOf` to the data.
- If the value comes through a reference, write the whole way from the content of the table, for example `rechnung.kunde -> branche` instead of `kunde.branche` in an invoice table.
- If the column stores another field, correct `maps`.
- If the table holds only sites, legal entities or calendar days, remove `maps`. No column maps a field there.

<a id="c4v-src-003"></a>

### C4V-SRC-003: Not loaded from the leading system

**Warning.** C4visual says: The DWH table “…” loads “…” from “…”, but its system “…” neither leads nor creates that data. Load it from the leading system; if “…” receives the data through an interface, it is a copy, not the leading system.

**What it means:** A table in the data warehouse loads data from a system that neither leads nor creates it. If that system gets the data through an interface, it is a copy, and the finding is only an info.

**Why it matters:** The reports may then show a different state from the leading system. What is missing from the copy is missing from the numbers too.

**How to fix it:**

- Load the data from the table of the system that leads or creates it, and change `loadsFrom`.
- If the model names the wrong leading system or the wrong origin, correct it at the data.
- If the table it loads from is itself a staging table of the data warehouse, add `loadsFrom` to that table.
- If you load from a copy on purpose, record the interface that fills it. Then only the info stays.
- If one of the two tables does not hold this data at all, correct what it holds.

<a id="c4v-src-004"></a>

### C4V-SRC-004: Load source without the shared key

**Warning.** C4visual says: The dimension table “…” loads from several tables, but “…” has no column for the key of “…” (…). Its rows cannot be matched to the rows of the other tables: the same record would arrive twice or not at all. Add the key column with “maps”.

**What it means:** A dimension table, that is a table with master data in the data warehouse, is filled from several tables. For one of them no column with the key of this master data is recorded, such as the customer number.

**Why it matters:** Without the key the rows cannot be brought together. The same customer can arrive twice or be missing.

**How to fix it:**

- If the table has a column with the key, record it and assign it to the key field with `maps`. If the key consists of several fields, each one needs its column.
- If the column is recorded already but has `references`, it does not count here. If it holds the number itself, remove `references`.
- If the dimension table does not load from this table, remove it from `loadsFrom`.
- If the wrong field is marked as the key of the master data, correct it there.
- If the table only delivers labels, such as the names of the customer groups, the warning stays although everything is right.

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

### C4V-SRC-006: Tables load in a circle

**Error.** C4visual says: Cycle in the loads of the tables (loadsFrom): … A table cannot load from itself through other tables; only an incremental load from the table itself is allowed.

**What it means:** One table loads from another, and that one loads from the first again, directly or through more tables. The message shows the circle. It is allowed that a table builds on its own previous state, that is, loads from itself.

**Why it matters:** No table in this circle can be filled first. Where their numbers come from cannot be traced to a source.

**How to fix it:**

- Look in the circle for the load that does not exist or is entered the wrong way round, and correct `loadsFrom` there. A table names what it loads from, not where it loads to.
- If the tables really load from each other, only a change in the data warehouse helps: put the shared data in a table of its own that both load from and that itself loads from neither.

<a id="c4v-src-007"></a>

### C4V-SRC-007: Fact table coarser than its data

**Info.** C4visual says: The fact table “…” has no column for … (a key of “…”): it is aggregated above that data’s grain, one row stands for several records. KPIs from this table cannot be broken down finer than what it keeps.

**What it means:** A fact table, that is a table with transaction data in the data warehouse, does not have a column for every key field of this data. So according to the model one row stands for several records, for example for all lines of an invoice.

**Why it matters:** What has been summed up cannot be taken apart again. You cannot break KPIs from this table down to the single record.

**How to fix it:**

- If the table has the column, record it and assign it to the key field with `maps`. For lines, the key of the header is needed too.
- If the table is summed up on purpose, the finding can stay.
- If the table holds other data than stated, correct `holds`.
- If a field of the data is wrongly marked as a key, correct it there.

<a id="c4v-src-008"></a>

### C4V-SRC-008: Duplicate table or column name

**Error.** C4visual says: “…” has the same physical name as “…”, compared in the SQL dialect’s case rules. Two tables of a schema or two columns of a table need different names.

**What it means:** In one schema, that is a named area of the database, two tables have the same name, or two columns of one table have the same name. Upper and lower case make no difference, except on PostgreSQL.

**Why it matters:** A database does not normally allow this, so one entry is wrong. Whoever looks for the table or the column does not know which entry is right.

**How to fix it:**

- If the same table or column is recorded twice, bring the details together and remove one entry. Adjust references to it.
- If a name was copied wrongly, take it over exactly as the database shows it.
- If the table is in another schema, move it there.
- If a PostgreSQL database really tells the names apart only by upper and lower case, add `dialect postgres` to the schema.

<a id="c4v-src-009"></a>

### C4V-SRC-009: KPI field without a source column

**Info.** C4visual says: The KPI “…” uses the field “…”, but no table of the system that leads or creates it has a column for it, although a table of that system already stores “…”. Add the column with “maps”, so the number can be traced to its source.

**What it means:** A KPI uses a field, for example for its value, its date or a filter. The system that leads or creates this data already has a table for it in the model, but no column for this field.

**Why it matters:** The number cannot be traced all the way to its source. Whoever changes the table does not see that a KPI depends on it.

**How to fix it:**

- Record the column and assign it to the field with `maps`.
- If the model has the column already, its `maps` is missing or names another field. A column with `references` does not count: C4visual reads it as a key, not as a value. If it holds the value itself, such as the customer number, remove `references`.
- If the field is in another system, correct the leading system or the origin of the data.
- If the KPI uses the wrong field, correct the KPI.

<a id="c4v-src-010"></a>

### C4V-SRC-010: Dimension cannot be joined

**Info.** C4visual says: The fact table “…” has no column for “…”, through which “…” reaches a dimension. That dimension cannot be joined to the table. Add the column with “maps” (for a surrogate key with “references”).

**What it means:** Transaction data references something you can analyse it by, such as the customer, the material or the site. This is called a dimension. But its fact table in the data warehouse has no column for it.

**Why it matters:** You cannot break the KPIs from this table down by it, for example not the revenue by customer.

**How to fix it:**

- If the table has the column, record it, and name with `maps` the reference it stands for.
- If the column holds a key the data warehouse assigns itself, also add `references` to the key column of the other table.
- If nobody needs this analysis, the finding can stay.
- If the reference in the transaction data is wrong, correct it there.

<a id="c4v-src-011"></a>

### C4V-SRC-011: Fact table without the KPI's date

**Warning.** C4visual says: The fact table “…” has no column for “…”, the time of the KPI “…”: no column without “references” maps it. Without the date the KPI cannot be reported over time from this table, and the date dimension cannot be joined. Add the date column beside the date key.

**What it means:** A KPI is reported by a certain date, such as the invoice date. The fact table, that is the table with its transaction data in the data warehouse, has no column with the date itself.

**Why it matters:** Without a date, the KPI cannot be shown per month or year from this table. If the table only has a key to the calendar table, it works only through that table, and the KPI is missing from the dbt export.

**How to fix it:**

- If the table has the column, record it and assign it to the date field with `maps`.
- If the table only has a key to the calendar table, that is a column with `references`, this is not enough. Add a column with the date beside it.
- If another date counts for the KPI and the table holds it already, name that one at the KPI with `time`.
- If the table holds other data than stated, correct `holds`.

<a id="c4v-src-012"></a>

### C4V-SRC-012: Dimension without a business key

**Info.** C4visual says: The dimension table “…” has a surrogate key, but no column holds the business key. Its rows cannot be matched to the records of the source systems, and no join by business key can be derived. Add a column that maps the key field with “maps”, for sites or legal entities one with their code (“key”, without “maps”).

**What it means:** A dimension table, that is a table with master data, sites or legal entities in the data warehouse, has a surrogate key: a number the data warehouse assigns itself. A column with the key from the business is missing, such as the customer number.

**Why it matters:** The rows cannot be matched to any record in the source system. Nobody can check whether a customer is missing or there twice.

**How to fix it:**

- Record the column with the business key, and assign it to the key field of the master data with `maps`.
- If no field of the master data is marked as the key, add `key` there. Without it the finding stays.
- If the table holds sites or legal entities, it needs exactly one column with their code: with `key`, but without `maps` and without `surrogate`.
- If the data warehouse does not assign the number itself, remove `surrogate`.

<a id="c4v-src-013"></a>

### C4V-SRC-013: Two columns for the same field

**Warning.** C4visual says: The column “…” maps the same field “…” as “…” in the same table. The origin of a value would then be ambiguous: only one column of a table maps a field.

**What it means:** Two columns of a table are assigned to the same field. C4visual reports the later one.

**Why it matters:** Nobody can tell which column holds the valid value. Two reports can take different columns and show different numbers.

**How to fix it:**

- If one of the columns stores something else, correct its `maps`.
- If the field is in the table in two roles, such as the industry of the customer and that of the supplier, write the whole way through the reference for both.
- If one column is a key to another table, add `references` to it. It may then stand beside the column with the value.
- If both really hold the same, keep `maps` only on the valid column.

<a id="c4v-src-014"></a>

### C4V-SRC-014: Schema described twice

**Error.** C4visual says: The schema “…” describes the same physical schema as “…” (the same system, database and schema name). Every physical schema has exactly one block; its tables belong in “…”.

**What it means:** Two entries describe the same schema, that is the same area of a database: system, database and name are the same. If neither names a database, that counts as the same too.

**Why it matters:** The tables are spread over two places. Whoever looks in one takes a table for missing that stands in the other.

**How to fix it:**

- Move all tables to the first entry, and remove the second one. Adjust references to the tables you moved.
- If they are two different databases, name them with `database`.
- If one of the entries belongs to another system, or the schema has another name there, correct it.

<a id="c4v-src-015"></a>

### C4V-SRC-015: Field path not in its short form

**Info.** C4visual says: The “maps” path of the column “…” has a shorter form with the same meaning: “…”. A path through a line’s header starts at the header, and a last hop to the single key field of the referenced object is left out.

**What it means:** A column names the right field with `maps`, but written in a roundabout way. The message gives the short form with the same meaning.

**Why it matters:** The result does not change, because C4visual reads both the same. But whoever reads or searches the files easily takes two spellings for two different fields.

**How to fix it:**

- Replace the path in `maps` with the one from the message.
- If the short form does not mean the field the column stores, the old path was wrong already. Name the right field then.

<a id="c4v-src-016"></a>

### C4V-SRC-016: Origin of a column is ambiguous

**Warning.** C4visual says: Where the column “…” loads its value “…” from is ambiguous: from … Neither the leading system, the creating system nor what the tables hold decides between them. Load the column from one of these tables or from the leading system.

**What it means:** The value of a column in the data warehouse can come from several columns, which the message names. C4visual prefers the leading or the creating system, and then the table that holds this data according to `holds`. That does not decide it here.

**Why it matters:** There is no single answer to the question where the number comes from. If the sources differ, nobody knows which one is in the report.

**How to fix it:**

- If one of the named columns stores something else, correct its `maps`.
- If only one of the source tables is the actual table for this data, name the data with `holds` only there.
- If the table does not load from one of the sources at all, remove that source from `loadsFrom`.
- If the data names the wrong leading system or the wrong origin, correct it. If the table of that system is missing from `loadsFrom` although data is loaded from it, add it.
- If the data warehouse really brings the values together from several sources, the warning stays.

<a id="c4v-src-017"></a>

### C4V-SRC-017: Statement without a meaning here

**Warning.** C4visual says: “…” has no meaning on “…” (the table’s role: …). “dbt” names the model of a data warehouse table, never of a source table; “landing” belongs to a source schema, whose tables load from no table; “history” and “kind date” belong to a dimension; a “surrogate” key is generated and maps nothing. Remove the statement, or change what the role is derived from (“holds”, “loadsFrom”).

**What it means:** A table, a column or a schema has a statement that has no effect there. C4visual derives the role of a table from what it holds and what it loads from. The message names the statement and the role.

**Why it matters:** Whoever reads the statement relies on something that is not true. Often it shows that another statement is missing.

**How to fix it:**

- `dbt`, `kind date` or `history`: often the table lacks `loadsFrom` or `holds`, so C4visual does not know it as a table of the data warehouse or as a dimension table. Add it. For a calendar table that loads nothing itself, `loadsFrom` is usually missing on the other tables of the data warehouse.
- `surrogate` together with `maps`: if the data warehouse assigns the key itself, remove `maps`. If it comes from the source system, remove `surrogate`.
- `landing`: the statement belongs to the schema of the source system. Remove it from a schema whose tables load from others.
- If the statement is not needed, remove it.

<a id="c4v-src-018"></a>

### C4V-SRC-018: Invalid or duplicate dbt name

**Warning.** C4visual says: The dbt name “…” of the table “…” … The dbt export names the table’s model by it, so it must be a name dbt accepts and unique in its system.

**What it means:** dbt is a tool that builds the tables of a data warehouse. The name this table has there is not allowed like this, or another table of the same system has it already.

**Why it matters:** The file C4visual writes for dbt assigns the details by this name. If it is wrong, they are missing there or end up at the wrong table.

**How to fix it:**

- Take the name over exactly as it is in the dbt project. It starts with a letter or an underscore and contains only letters without accents, digits and underscores.
- If two tables have it, correct it on the wrong one.
- If the table is not built with dbt at all, remove the statement.

<a id="c4v-src-019"></a>

### C4V-SRC-019: Foreign key with a wrong target

**Warning.** C4visual says: The column “…” references “…”, which is no key column of an allowed table. A physical foreign key points to a key column of another table of the same system or of a table that loads from the column’s table, or of its own table only for a parent-child hierarchy; a join through any other column would be wrong.

**What it means:** A foreign key is a column that points to a row of another table. This one points to a column that is not marked as a key, or to a table that cannot be its target.

**Why it matters:** Whoever joins the tables through it may get wrong or duplicate rows. Totals in the report can then be wrong.

**How to fix it:**

- Name the key column of the target table in `references`, not another column.
- If the column is the key there but not marked as one, add `key`.
- If the target table is in another system, `references` is allowed only if that table loads from this one, directly or through others. If it does, add `loadsFrom` there. Otherwise remove `references`.
- If the column points to its own table, its `maps` must name a field that references the same master data, such as the parent customer.

<a id="c4v-src-020"></a>

### C4V-SRC-020: Schema without an SQL dialect

**Info.** C4visual says: No SQL dialect is known for the schema “…”: its system is no container with a known technology, and “dialect” is missing. MCP and the context pack then give the join pairs, but no SQL text.

**What it means:** Databases speak SQL, the query language for tables, in different dialects. C4visual does not know which one applies to this schema.

**Why it matters:** AI assistants and the AI context pack then only get from C4visual which columns belong together, but no ready SQL. Whoever needs a query has to write it themselves.

**How to fix it:**

- Add `dialect` to the schema, for example `dialect tsql` for Microsoft SQL Server or `dialect postgres` for PostgreSQL.
- Or record the database as a container of the system with its technology, for example “Microsoft SQL Server”, and name this container instead of the system at the schema.
- If C4visual does not know the dialect of your database, or nobody needs SQL, the finding can stay.

<!-- /codes -->

## VS: Value streams and hand-offs

Value streams with their stages, where each process sits on them and which processes it hands over to (spec 1.3). VS-004, VS-005 and VS-006 appear only once the workspace declares a value stream; a workspace without one gets none of them. VS-010 compares the steps with the target of their stage (`expects`, `avoids`, spec 1.4) and appears only on a value stream that declares one. The rules: [specification](language-specification.md#value-streams-spec-13).

<!-- codes: VS, written by scripts/diagnostics-page.mjs -->

| Code | Severity | What is wrong |
|---|---|---|
| [C4V-VS-001](#c4v-vs-001) | Warning | Stages of the same name |
| [C4V-VS-002](#c4v-vs-002) | Warning | Process on two stages |
| [C4V-VS-003](#c4v-vs-003) | Warning | Process as its own follow-up |
| [C4V-VS-004](#c4v-vs-004) | Info | Possible hand-off still open |
| [C4V-VS-005](#c4v-vs-005) | Info | Stage without a process |
| [C4V-VS-006](#c4v-vs-006) | Info | Core process on no value stream |
| [C4V-VS-007](#c4v-vs-007) | Warning | Follow-up both named and declined |
| [C4V-VS-008](#c4v-vs-008) | Warning | Value stream without stages |
| [C4V-VS-009](#c4v-vs-009) | Warning | Archived process as follow-up |
| [C4V-VS-010](#c4v-vs-010) | Info | Step outside the target |

<a id="c4v-vs-001"></a>

### C4V-VS-001: Stages of the same name

**Warning.** C4visual says: The value stream “…” has two stages of the same name: “…” and “…”. Nobody can tell them apart on the process map. Give each stage a name of its own.

**What it means:** Two stages of this value stream have the same name. Upper and lower case, spaces and punctuation make no difference to C4visual.

**Why it matters:** Nobody can tell the two apart on the process map. Processes easily end up on the wrong stage.

**How to fix it:**

- They are two different stages: give each a name of its own that says what happens there.
- The stage is there twice by mistake: assign its processes to the other one, and remove it.

<a id="c4v-vs-002"></a>

### C4V-VS-002: Process on two stages

**Warning.** C4visual says: The process “…” is placed on two stages of the value stream “…”: only “…”, the first written, counts, and “…” is ignored. A process sits on one stage per value stream: remove the other “stage” line.

**What it means:** This process is assigned to two stages of the same value stream. C4visual counts only the one that is entered first. A process may be on several different value streams, though.

**Why it matters:** The process map shows the process in one place only, and that may be the wrong one.

**How to fix it:**

- Decide where the process belongs, and remove the other stage.
- It spans both stages: leave it where it begins, and remove the other stage from the process.
- It is really two procedures: split it into two processes, and enter the second as a follow-up of the first.

<a id="c4v-vs-003"></a>

### C4V-VS-003: Process as its own follow-up

**Warning.** C4visual says: The process “…” names itself in “…”. A process cannot hand over to itself, so the entry is ignored. Remove it.

**What it means:** The process names itself, either as a follow-up or among the processes that are not a follow-up. A process cannot hand over to itself, so C4visual ignores the entry.

**Why it matters:** Perhaps another process was meant. Then the statement about that one is missing, and the process map is not right at this point.

**How to fix it:**

- Another process was meant: name that one.
- The process starts over or repeats steps: draw that as a loop in its diagram, and remove the entry.
- The entry is a mistake: remove it.

<a id="c4v-vs-004"></a>

### C4V-VS-004: Possible hand-off still open

**Info.** C4visual says: The process “…” reads …, which “…” writes, but “…” does not say whether it hands over to it. If “…” starts after “…”, add it to “triggers”; if one of the two runs inside a step of the other, name it at that step with “calls”; if neither, add “…” to “notTriggers”, which answers the hint for good.

**What it means:** This process writes transaction data that another process reads, on the same or a later stage of the value stream. It is not recorded yet whether it hands over to that process.

**Why it matters:** As long as this is open, the process map shows the hand-off as a guess at most. Whoever changes the process does not know for sure who is affected.

**How to fix it:**

- The other process starts afterwards: enter it as a follow-up.
- The other process runs before this one: enter this one as a follow-up there.
- Another process runs in between: enter the follow-ups one after the other.
- One of the two runs inside a step of the other: link that step to it.
- There is no hand-off: say that the other one is not a follow-up. Then the finding does not come back.
- A step names the wrong data: correct the step.

<a id="c4v-vs-005"></a>

### C4V-VS-005: Stage without a process

**Info.** C4visual says: No process is placed on the stage “…” of the value stream “…”, so the process map shows an empty column. Place a process on it with “stage”, or remove the stage.

**What it means:** No process is on this stage of the value stream. Archived processes do not count.

**Why it matters:** The process map has an empty column there. Either a process is still missing there, or the stage does not exist at all.

**How to fix it:**

- The right process is recorded already: assign it to this stage. If it is on another stage of this value stream already, only the one entered first counts.
- The process is still missing: find out which department works here, and record it.
- Your company does not have this stage: remove it from the value stream, and also from processes that still name it, such as archived ones.

<a id="c4v-vs-006"></a>

### C4V-VS-006: Core process on no value stream

**Info.** C4visual says: The core process “…” sits on no value stream, so the process map shows it apart from the stages. Place it on a stage with “stage”, give it the category support or management or, if it runs inside a step of a process on a stage, name it at that step with “calls”.

**What it means:** This process counts as a core process, but it is on no stage of a value stream. A process without a category counts as a core process too.

**Why it matters:** The process map shows it apart from the rest. Nobody sees where it contributes to what the customer gets.

**How to fix it:**

- It belongs to a value stream: assign it to the right stage.
- It only supports or steers: give it the category support process or management process.
- It runs inside a step of another process that is on a stage: link that step to it.
- It is no longer run: archive it.

<a id="c4v-vs-007"></a>

### C4V-VS-007: Follow-up both named and declined

**Warning.** C4visual says: The process “…” names “…” both in “triggers” and in “notTriggers”. “triggers” counts: remove one of the two.

**What it means:** The same process is entered here as a follow-up and also as “not a follow-up”. C4visual treats it as a follow-up.

**Why it matters:** The two entries contradict each other. The process map may show a hand-off that does not exist.

**How to fix it:**

- The other process starts after this one: remove the entry that it is not a follow-up.
- It does not start afterwards: remove it from the follow-ups.

<a id="c4v-vs-008"></a>

### C4V-VS-008: Value stream without stages

**Warning.** C4visual says: The value stream “…” has no stages, so no process can be placed on it. Add its stages with “stage”, in the order of the flow.

**What it means:** No stages are recorded for this value stream. But processes are always assigned to a stage.

**Why it matters:** No process can be on this value stream, and the process map stays empty for it.

**How to fix it:**

- Add the stages in the order of the flow, for example quotation, order, shipping.
- The value stream is a duplicate or is not needed: remove it.

<a id="c4v-vs-009"></a>

### C4V-VS-009: Archived process as follow-up

**Warning.** C4visual says: The process “…” names the archived process “…” in “triggers”. An archived process is no follow-up, so the hand-off ends here. Remove the entry, name another follow-up, or restore “…”.

**What it means:** This process names a follow-up that is archived, so it is no longer run. C4visual does not count it as a follow-up.

**Why it matters:** The hand-off ends here. Nobody sees who carries on with the work now.

**How to fix it:**

- Another process has replaced it: enter that one as a follow-up, and remove the archived one.
- Nothing comes afterwards any more: remove the entry.
- The archived process does still run: restore it.

<a id="c4v-vs-010"></a>

### C4V-VS-010: Step outside the target

**Info.** C4visual says: The step “…” of the process “…” on the stage “…” runs in “…”, against the target of its value stream (…: …). Link the step to an expected system, or adjust the target if it no longer holds.

**What it means:** For this value stream or this stage it is laid down in which systems people should work, or in which they should not. That is the target. This step runs in a system that does not fit it.

**Why it matters:** Here the daily work differs from what the company wants to achieve. It can be a spreadsheet, for example, that is kept beside the systems.

**How to fix it:**

- The step really runs there: plan the move to a system of the target. The finding stays until the step runs there.
- The step names the wrong system: correct it.
- The process is on the wrong stage: assign it to the right one.
- The category of the system is missing or wrong: correct it at the system. The target can also name whole categories.
- The target no longer holds: have it adjusted, for the value stream or only for this stage.

<!-- /codes -->
