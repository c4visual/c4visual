# Concepts

<p class="lead">The ideas behind the model: the catalog and the departments, local elements, master data and its leading systems, processes and BPMN, scenarios and snapshots, KPIs and the data layer.</p>

A **workspace** is the set of files that describes your company architecture: plain text `.c4v`
files and BPMN 2.0 diagrams. In an install it is the company's git repository, which C4visual
manages; on your machine it is a folder or a clone of that repository. C4visual compiles all
files of a version into one company model, so how you split the files never changes the result;
the folder a file sits in decides who owns it.

This page explains the concepts; [The .c4v language](language.md) shows how to write them, the
[tutorial](tutorial.md) builds a workspace step by step, and the [language
specification](../reference/language-specification.md) states every rule.

## The layout

```
c4visual.json                    workspace settings
catalog/**/*.c4v                 shared elements, kept by IT and the Experts
departments/<id>/**/*.c4v        one department each, kept by that department
departments/<id>/**/*.bpmn       the BPMN diagrams of that department's processes
**/*.md below these folders      the texts of documents (spec 1.6)
```

- **`c4visual.json`** holds `{ "dslVersion": "0", "defaultLocale": "de" }`. Without it, or
  without a supported `dslVersion`, nothing else is compiled (C4V-FILE-005). `defaultLocale` is the
  workspace's language, for example of the command line's messages. `workInstructionWarnings` says which
  departments get a warning about a missing work instruction (spec 1.7); admins set it in the app
  ([the choices](../operate/customization.md#warnings-about-missing-work-instructions)).
- **Catalog files** declare what the company shares: `company` (exactly one), `actor`, `system`,
  `masterData`, `transactionData`, `interface`, `capability`, `zone`, `asset`, `schema` (a
  system's physical schema with its tables and columns, spec 1.2, in `catalog/schemas/<system>.c4v`
  by convention: see [physical sources and the data
  warehouse](#physical-sources-and-the-data-warehouse)), `valueStream` (an end-to-end flow in
  ordered stages, spec 1.3: see [value streams and hand-offs](value-streams.md)), `document` (a guide
  to a system or an interface, spec 1.6: see [documents](language.md#documents))
  and `propertyScale`. Split them as you like; the reference workspace uses one file per kind
  (`systems.c4v`, `masterdata.c4v`, `interfaces.c4v` …). A `propertyScale` orders a property's
  values from lowest to highest, `propertyScale criticality "niedrig", "mittel", "hoch"`, and the
  capability heatmap grades its tiles by it
  ([spec §5](../reference/language-specification.md#5-common-attributes)). A value outside the scale is C4V-VAL-003; in
  a department file the scale is C4V-FILE-002.
- **Well-known properties.** `properties { … }` takes any key, but a set of keys is typed by
  convention ([spec §5](../reference/language-specification.md#5-common-attributes)): `lifecycle`, `lifecycle_until`,
  `criticality`, `hosting`, `business_owner`, `it_owner`, `vendor_support_until`,
  `contract_end`, `notice_period_months`, `cost_per_year`, `users` and `disposition` on a
  system (some also on modules, interfaces, capabilities and assets), `lifecycle`,
  `business_owner` and `review_status` on a process (see [processes and BPMN](#processes-and-bpmn)), and `code` on a site or a
  legal entity: the code the source systems store it under (a plant number, a company code; the
  key column of a table that `holds site`, spec 1.2). The editor's completion
  offers them and their values inside `properties`; the views show them as labelled fields; a
  malformed date or number is C4V-VAL-005 and an unknown value C4V-VAL-006, both warnings. Dates
  are `YYYY-MM-DD`, `cost_per_year` is a plain number in the workspace's currency: add
  `"currency": "CHF"` to `c4visual.json` when it is not EUR. `"fiscalYearStart": 4` (a month from 1 to
  12, January by default) sets the month your fiscal year starts. To keep your own words for a key,
  declare them as its `propertyScale`.
- **Department files** hold only `department <id> { … }` blocks, and `<id>` is the folder name
  (C4V-FILE-001). Exactly one block carries the display name, `department einkauf "Einkauf"`: the
  declaration. A large department can add blocks without a name in more files of its folder; these
  contributions add roles, processes and the like, but not the attributes of the declaration
  (C4V-FILE-004).
- **BPMN files** sit below their department's folder, usually in `processes/`. A process names its
  file relative to its `.c4v` file: `bpmn "processes/order-to-cash.bpmn"`.
- **Anything else** (a README at the top, images) is ignored. A `.c4v` or `.bpmn` file outside these folders,
  such as a `systems.c4v` at the top, is ignored too, and reported (C4V-FILE-006) so it does not go
  missing unnoticed. A BPMN file that no process names is reported as well (C4V-PR-008), and
  so is a `.md` file in these folders that no document names (C4V-DOC-002).

Spec: [§3 Files and workspace layout](../reference/language-specification.md#3-files-and-workspace-layout).

## Catalog and departments

The catalog and the departments describe different things, and departments never change the
catalog. A department refers to catalog elements by their identifier.

| Lives in the catalog | Lives in a department |
|---|---|
| The company, its legal entities and sites | The department, its parent (`partOf`) and its sites |
| Systems with their modules, containers and components | Roles (jobs, never persons) with `count` and the systems they `use` |
| Stammdaten with a leading system per attribute group; transaction data | Processes with their steps, lanes and BPMN diagram |
| The fields of Stammdaten and transaction data, and the transaction data's structure | KPIs (`measure`) and reports (`report`): every KPI and report belongs to one department |
| Interfaces between systems | `local` elements: tools, interfaces and data the catalog does not know yet |
| Capabilities, OT zones and assets, external actors | |
| Physical schemas of systems with their tables and columns (spec 1.2) | |
| System guides (`document`, spec 1.6): setup and known errors of a system or an interface | Work instructions and test cases (`document`, spec 1.6) for the department's processes and their steps |
| Value streams with their stages (spec 1.3) | The stage each process stands on (`stage`) and its follow-ups (`triggers`, `notTriggers`); the process that describes a step (`calls`, spec 1.5) |

Declaring a catalog kind in a department without `local` is an error (C4V-FILE-002), and so is a
`department` in the catalog. A `document` stands in both, in a department inside its block, and is never
`local`.

**Identifiers.** Every declaration has an identifier, its stable key across versions, comments and
permissions. Write it in ASCII `lower_snake_case` and transliterate umlauts (`Stückliste` →
`stueckliste`); the display name in quotes is free text. An umlaut in an identifier is reported
as an unknown character (C4V-SYN-003) with the transliterated identifier as *did you mean*. A
word of the language (`vendor`, `asset`, `site`, `role`, `process`, `owner`, …) cannot be an
identifier: C4V-SYN-004 says so, and another word (`vendor_master`) does it. Identifiers are unique per namespace
([spec §4](../reference/language-specification.md#4-names-namespaces-and-references)). Systems, actors, zones and assets
share one namespace; Stammdaten and transaction data share another; the company, its legal
entities and sites and the departments share a third. So a department `produktion` and a
capability `produktion` can both exist, but a system and an actor `erp` cannot. Parts are
addressed by dot paths (`erp.pps`, the module `pps` of the system `erp`), and so are a
department's roles and local elements from outside it (`logistik.versand`); inside their own
department they are named bare. Renaming an identifier is a refactoring that rewrites every
reference (F2 in the app's editor), never a find-and-replace.

## Who may change what

Ownership follows the folder: the files of `departments/<id>/` belong to that department, the
catalog to IT and the Experts. The server enforces it for every way a change comes in: the app,
the MCP tools and git.

| Who | May change | How |
|---|---|---|
| KeyUser of a department | The files of their own department's folder, its KPIs and reports included; in the catalog only two things: adding or removing their own department in a Stammdaten group's `maintainedBy`, and adding and describing the fields of their department's data (the groups it maintains, the transaction data its process steps write: name, meaning, code list, other names, caveats; never type, key, references or the leading system, [ADR-0041](../adr/0041-keyuser-fields-of-department-data.md)) | Guided forms, the process editor, uploads and MCP `propose_change`, within their department's folder; the two catalog changes are made only through the guided forms (and the interview). Every change becomes a change proposal that an Expert reviews, except a process's review status, which they save directly ([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)); a proposal that changes nothing but their department's documents they may approve themselves ([ADR-0051](../adr/0051-departments-approve-their-own-documents.md)) |
| Expert, admin | Every file | The DSL editor, uploads and git push commit directly; they also review and merge proposals, and promote or map local elements |
| Viewer | Nothing | Reads the whole model, like everyone, and comments on proposals and processes |

Everyone reads the whole company model: department scope limits what a user changes, never what
they see. A KeyUser who needs something new in the catalog declares it `local` in their department;
an Expert then decides what becomes of it.

Two attributes in the files say who is responsible in the company. They are part of the model,
not permissions:

- **`owner <department>`** on a system, Stammdaten object or interface: the accountable department
  (Datenverantwortung). Every internal system should have one (C4V-SYS-001). An element has one
  owner: a second `owner` in the same block is ignored and reported (C4V-SYN-002).
- **`maintainedBy <departments>`** on Stammdaten: the departments that enter and maintain the data
  (Pflegeverantwortung).

## Local elements: promote or map

A department declares a system, interface, Stammdaten object or transaction data `local` when the
catalog does not have it: an Excel list, an Access database, an export someone runs every month.

```c4v
department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses erp.einkauf, lieferantenbewertung
  }

  local system lieferantenbewertung "Lieferantenbewertung.xlsx" {
    category spreadsheet
  }
}
```

A local element is shadow IT made visible: it belongs to its department, its key carries the
department (`element:einkauf.lieferantenbewertung`), it appears dashed on the landscape, and it
raises C4V-LOC-001 until an Expert reviews it. If its name resembles a catalog element, C4V-LOC-002
says so. The review ends in one of two ways:

- **Promote**: the element is real and shared, so it moves to the catalog. The declaration moves
  with its parts and comments into a catalog file, without `local`: after the declaration of its
  kind with the next smaller identifier, before the first one by identifier when none is smaller,
  and at the end of a file that has none of the kind. It keeps its identifier unless the Expert
  picks another one; references in other departments are rewritten, and a system, interface or
  Stammdaten object without `owner` gets the department as its owner. Its key becomes
  `element:lieferantenbewertung` and C4V-LOC-001 goes. A promote is refused while the element
  refers to another local element (promote that one first), or while its identifier is taken in
  the catalog.
- **Map**: the catalog already has it under another name. Every reference to the local element is
  rewritten to the catalog element of the same kind, and the local declaration goes. A map is
  refused while something outside the local element refers to one of its parts.

In the app, Experts find the local elements under „Review“ → „Local elements“ (German „Prüfung“ →
„Lokale Elemente“) in Expert mode, by department, with who uses them and their findings. „Promote
to catalog“ („In den Katalog übernehmen“) promotes, „Map to existing element“ („Vorhandenem
Element zuordnen“) maps; each is one commit, and disabled while it would add an error. An
Expert who edits the files by hand does the same: move the declaration and fix the references, and
`c4visual validate` shows what is left. Spec:
[§14, steps 6 and 7](../reference/language-specification.md#14-merge-semantics).

## Master data and leading systems

Master data (Stammdaten) is the data many processes share: customers, materials, suppliers, bills
of material. C4visual describes it as **objects with attribute groups**, the views a company
already speaks of (Konstruktionsdaten, Dispositionsdaten), and asks one question per group: which
system is it created and kept in?

```c4v
masterData material "Materialstamm" {
  key "Materialnummer"
  owner produktion

  group konstruktion "Konstruktionsdaten" {
    leading plm
    maintainedBy konstruktion
    consumers erp
  }
  group dispo "Dispositionsdaten" {
    leading erp
    maintainedBy produktion
    consumers mes, wms
  }
}
```

| Term | Means |
|---|---|
| **Leading system** (`leading`) | Where the group's data is created and authoritative. **Exactly one per group**: none (C4V-MD-001) or two (C4V-MD-002) is an error. |
| **Consumer** (`consumers`) | A system that uses the data. It should receive it through an interface that `carries` it; otherwise C4V-MD-003. |
| **Data owner** (`owner`) | The department accountable for the data (Datenverantwortung). |
| **Maintained by** (`maintainedBy`) | The departments that enter and keep the data (Pflegeverantwortung). |

An object without groups writes `leading`, `maintainedBy` and `consumers` directly; it then has
one group, the object itself. **Transaction data** (Bewegungsdaten: quotes, orders, invoices) has
no leading system but an `origin`, the system where its records are created.

In the app, **Master data** shows these as the data ownership matrix: one row per system, one
column per object, with L for leading and C for consumer. A reference names an object
(`material`), one group (`material.dispo`) or transaction data (`fertigungsauftrag`). Spec:
[§8 Stammdaten and transaction data](../reference/language-specification.md#8-stammdaten-and-transaction-data).

## Processes and BPMN

A department describes its processes in its own folder. A process lists its **steps**; each step
names the **system** it runs in, the **data** it reads and writes, and the **role** that does it.
The drawing is a plain BPMN 2.0 file beside it:

```c4v
process o2c "Order-to-Cash" {
  category core
  bpmn "processes/order-to-cash.bpmn"

  lane Lane_Innendienst { role innendienst }

  step Task_Auftrag {
    system erp.vertrieb
    reads angebot, kunde
    writes kundenauftrag
  }
}
```

- **The BPMN stays pure.** With a diagram, `step` and `lane` name its tasks and lanes by their
  BPMN ids. The diagram needs no extension of its own; the links to systems and data live in the
  `.c4v` file, so any BPMN modeler can open it. In the app, the process editor draws the diagram
  and sets the links in one place.
- **Without a diagram**, the steps have names and run in their written order.
- **Handovers follow the flow.** Along the sequence flow (and message flows between pools),
  C4visual follows each piece of data from the step that writes it to the steps that read it. When
  it passes from one system to another and no interface carries it, that is a **manual handover**
  (Medienbruch, C4V-PR-003): the data is typed or copied by hand.
- **A step reads where the data is.** A step that reads data in a system that neither leads nor
  consumes it is C4V-PR-005.
- **`category`** is `core`, `support` or `management`, for the process map; **`capabilities`**
  names what the process serves.
- **Value streams.** A process names the `stage` of a value stream it stands on and its
  follow-up processes (`triggers`); `notTriggers` declines a hand-off hint from the data flows.
  The process map and the maturity score derive from them: see [value streams and
  hand-offs](value-streams.md).
- **Linked processes.** A step that a process of its own describes, in any department, names it
  with `calls`: that process runs inside the step. Data is not followed into it: see [linked
  processes](linked-processes.md).
- **Who answers for it.** The well-known property `business_owner` names a role or function, such as *Head of Purchasing*, never a
  person. C4visual does not check it. Key users propose it on the process page; Experts and admins may save it at once.
- **Review status.** The well-known property `review_status` (`draft`, `in_review`, `approved`,
  `rework`) says how far the process's modelling has got; a process without it has none. Experts
  and the department's key users set it on the process page without a proposal.
- **Archived.** A process the department no longer runs keeps its files with
  `properties { lifecycle "end_of_life" }`: it leaves the process list, the process map and the
  hand-offs, and restoring it removes the value.

Spec: [§13 Processes and BPMN linking](../reference/language-specification.md#13-processes-and-bpmn-linking).

## Scenarios and snapshots

The repository keeps every version, and the app shows each one with every view and finding:

| Version | Ref | What it is |
|---|---|---|
| **Ist** (as-is) | `main` | The architecture as it stands today |
| **Scenario** | `scenario/<name>` | A planned Soll state, such as `scenario/soll-2027`, that Experts change apart from `main` and propose for it once it is decided |
| **Proposal** | `proposal/<n>` | One change waiting for review, shown as the model would look once merged |
| **Snapshot** | `snapshot/<name>` | A recorded state, such as the end of a quarter. It never changes. |

Each is a complete workspace with the same layout. **Show changes** in the app draws what a
scenario adds, changes and removes; **Compare** sets two versions against each other. On the
command line, `c4visual validate --ref <ref>` checks one in a local clone without checking it out,
and `c4visual diff` compares two ([Command line](../reference/cli.md)). How Experts work with
them: [Scenarios: Ist and Soll](../use/scenarios.md) and [Review and
decide](../use/review-and-decide.md).

## KPIs, reports and fields

Reporting, and an AI that writes reports, needs to know what the company's figures mean: which
KPIs exist and who owns their definition, which reports show them, which fields a record has and
how a number is computed. The workspace says it in three parts, each of them optional and each
useful on its own:

| Part | Where | Statements |
|---|---|---|
| KPIs and reports | The owning department's block, beside its processes | `measure`, `report` |
| Fields | The catalog: in a Stammdaten group, in a Stammdaten object without groups, in transaction data | `field` |
| Record structure | The catalog: in transaction data | `grain`, `partOf`, `snapshot` |

A complete example that uses every statement and compiles without a finding is
[spec §17](../reference/language-specification.md#17-example-kpis-reports-and-fields-spec-11). The words of
these statements (`field`, `measure`, `time`, `value`, …) are **soft keywords**: they stay valid
identifiers everywhere else, so an id such as `value` keeps working
([spec §2](../reference/language-specification.md#2-lexical-structure)).

### Start with the KPIs

Write down the 10 to 20 KPIs Management reads, with their owner and definition, before any data
is modelled. Every KPI and every report belongs to one department and lives in its folder,
company KPIs with Controlling or the Geschäftsführung; a second file of the department, such as
`departments/controlling/kennzahlen.c4v`, holds them in a contribution block:

```c4v
department controlling {
  measure nettoumsatz "Nettoumsatz" {
    description "Fakturierter Nettowert nach Gutschriften, ohne Intercompany."
    aliases "Umsatz", "Net sales"
    unit "EUR"
    direction up
    target "+5 % gegenüber dem Vorjahr"
    caveat "Gutschriften sind negative Positionen mit Rechnungsart GU."
    question "Wie hoch war der Nettoumsatz je Kundengruppe im letzten Quartal?"
  }
  measure liefertreue "Liefertreue"   // valid: a KPI before its definition and its data

  report monatsbericht "Monatsbericht Geschäftsführung" {
    system bi
    measures nettoumsatz, liefertreue
    recipients geschaeftsfuehrung, controller, hausbank
    trigger schedule "monatlich, 3. Werktag"
  }
}
```

- **Only the name is required.** `description` is the KPI's agreed definition: without one it is
  C4V-KPI-001 (warning). `unit` is the unit of the result, `direction up | down` says which way it
  gets better, `target` is free text that is never checked against data, `aliases` are the other
  names the business uses, `caveat` a pitfall of reading it and `question` an example question it
  answers (both may repeat).
- **The key is global:** `measure:nettoumsatz`, `report:monatsbericht`, unique across all
  departments, so a report or a formula names another department's KPI by its bare id. There is
  no `owner`: the block's department owns it. A measure or report in the catalog, outside a
  department block or `local` is a syntax error.
- **Duplicates show up:** two KPIs of two departments with the same name or alias (Vertrieb's
  `Umsatz` beside Controlling's `Nettoumsatz` with the alias `Umsatz`) are C4V-KPI-008 at each.
  Agree on one definition, or tell the names apart.
- **A report** names the tool it runs on (`system`, a catalog system; a `local` one is Excel
  reporting, C4V-KPI-010, info), the KPIs it shows (`measures`), who receives it (`recipients`:
  departments, roles, actors) and its rhythm (`trigger`, as on an interface).

KeyUsers maintain their department's KPIs and reports themselves, with „Propose a KPI“ and
„Propose a report“ in „My area“ (German „Kennzahl vorschlagen“, „Bericht vorschlagen“, „Mein
Bereich“), as proposals; Controlling may also hand an Expert the filled Kennzahlenhandbuch to
import ([import guide](import.md#kpis-the-kennzahlenhandbuch)).
Spec: [§12 Measures and Reports](../reference/language-specification.md#measures-spec-11).

### Add fields where a KPI needs them

Fields come where a KPI, a report or an interface needs them, not for every column of the ERP. A
field gets a key of its own, `field:<object>.<field>`, so KPIs, reports and the AI can name it:

```c4v
masterData kunde "Kundenstamm" {
  key "Kundennummer"
  aliases "Debitor"
  group allgemein "Allgemeine Daten" {
    leading crm
    maintainedBy vertrieb
    field nummer "Kundennummer" { key  type text }
    field branche "Branche" { type code  value "MB" "Maschinenbau"  value "AU" "Automotive" }
    field kundengruppe "Kundengruppe" { references kundengruppe }
    field zentrale "Konzernzentrale" { references kunde }   // a hierarchy of customers
  }
}
```

- **Where:** inside the group whose leading system holds the field (the key field sits in the
  group of the system that assigns the number), at object level of a Stammdaten object without
  groups, or inside transaction data. An object-level field beside groups is C4V-MD-006 (error).
- **The key is per object,** not per group: moving a field to another group, or giving an object
  its first groups, keeps `field:kunde.nummer`. Two objects may each have a field `nummer`.
- **`type`** is one of `text`, `number`, `amount`, `quantity`, `date`, `datetime`, `boolean`,
  `code`, `site` and `legalEntity`. `site` and `legalEntity` are the org dimensions (Werk,
  Gesellschaft): write `type site`, never a reference to one site.
- **`key`** flags the fields that identify a record; the object's `key "…"` stays the business
  name of its key, and when it names no key field the object gets C4V-MD-009 (info).
- **`value "MB" "Maschinenbau"`** declares one code of a code list (`value "SO"` a code without a
  label); a code field may instead `references` a Stammdaten code table. Only declared codes are
  part of the model, never records, samples or counts.
- **`references`** names the Stammdaten object (a dimension) or transaction data (a related fact)
  the field points to; a reference to its own object makes a parent-child hierarchy.
- **`unit "EUR"`** is a literal; `unit waehrung` names a field of the same record (or of its
  header) that holds the unit row by row.
- **`description`, `aliases` and `caveat`** say what the field means, on fields and on the objects.
- **Fields replace the `attributes` list** step by step: an `attributes` entry that equals a field's
  name is C4V-MD-010 (info), and „Turn attributes into fields“ („Attribute in Felder
  umwandeln“) on the object's page turns the list into fields in one change (Expert mode).

Spec: [§8 Fields](../reference/language-specification.md#fields-spec-11).

### Give the records their structure

Transaction data states what one record is, its header and whether it is a stock:

```c4v
transactionData rechnungsposition "Rechnungsposition" {
  origin erp
  partOf rechnung                      // the header: a line reaches its dimensions
  grain "Eine Zeile je Rechnungsposition"
  field position "Position" { key }
  field material "Material" { references material }
  field nettowert "Nettowert" { type amount  unit "EUR" }
}

transactionData lagerbestand "Lagerbestand" {
  origin wms
  snapshot periodic                    // the state at each month's end, never summed over time
  grain "Bestand je Material und Monatsende"
  field stichtag "Stichtag" { key  type date }
  field material "Material" { key  references material }
  field wert "Bestandswert" { type amount  unit "EUR" }
}
```

- **`grain "…"`** is the business label; the grain itself is the key fields, plus the header's
  through `partOf`. Transaction data with fields but no key field of its own is C4V-MD-008 (info).
- **`partOf <transactionData>`** makes a line of a header (Kopf, Position): the line reaches the
  header's fields and dimensions, never the other way. A cycle is C4V-MD-007 (error).
- **`snapshot periodic`** marks periodic snapshots (Bestand, offene Posten). Without it the records
  are events (an invoice, a delivery).
- **The key must reach the origin:** a field that references master data, in transaction data
  whose `origin` neither leads, consumes nor receives the group of that master data's key field,
  is C4V-KPI-011 (warning): add the interface that brings the customer number to the ERP.

Spec: [§8 Transaction structure](../reference/language-specification.md#transaction-structure-spec-11).

### Link the KPIs to their data

A KPI on data names the field it aggregates and how. From then on C4visual knows where its
number comes from: the field, the leading system or the system that creates the records, the
process steps that write them and the reports that show it.

```c4v
measure nettoumsatz "Nettoumsatz" {
  description "Fakturierter Nettowert nach Gutschriften, ohne Intercompany."
  from rechnungsposition.nettowert
  aggregation sum
  time rechnungsposition.rechnung -> datum
  by rechnungsposition.rechnung -> auftraggeber -> kundengruppe
  by rechnungsposition.material
  where rechnungsposition.rechnung -> art not in "IC"
}
measure bestandswert "Bestandswert" {
  description "Bewerteter Bestand aller Lager am Monatsende."
  from lagerbestand.wert
  aggregation sum
  overTime last
}
measure dso "Forderungslaufzeit (DSO)" {
  description "Tage, bis eine Forderung im Mittel bezahlt ist."
  formula offene_posten / nettoumsatz * 90
}
```

- **`from`** names a numeric field (`rechnungsposition.nettowert`) or, to count, a whole
  transaction data or Stammdaten object (`from lieferposition`). A KPI with neither `from` nor
  `formula` is not linked to data yet: C4V-KPI-002 (info), the coverage finding, never an error.
- **`aggregation`** is `sum`, `count`, `distinct`, `average`, `min` or `max`. `sum`, `average`,
  `min` and `max` need a field of type `number`, `amount` or `quantity` (C4V-KPI-003, error).
- **`time`** is the date the KPI is reported by. Without it the KPI takes the only date field of
  its records; with none or several it is C4V-KPI-007 (warning).
- **`overTime`** (`sum`, `last`, `first`, `average`) says how a longer period shows a stock: a
  KPI over a periodic snapshot without it is C4V-KPI-006 (warning).
- **Paths.** `time`, `by`, `where` and `unit` take a **field path**: a field of the KPI's
  records or of their header (`rechnung.datum`, or `rechnungsposition.rechnung -> datum` through
  the line's header), then one `->` hop per reference, each to a field of the object the field
  before references. The written chain is the role: `-> auftraggeber -> kundengruppe` is the
  customer's group of the invoice's Auftraggeber. A path that starts elsewhere is C4V-KPI-004
  (warning). Every segment is a reference, so the rename (F2) of a field rewrites it in every
  path.
- **`by`** adds a breakdown, as often as needed. A `sum` or `average` over a field with a row-level unit
  (`unit mengeneinheit`) adds pieces and metres unless a `by` path ends at that unit field
  (C4V-KPI-009, warning).
- **`where <path> in "…"`** (or `not in`) keeps or drops records by a `code` or `boolean` field;
  repeated `where` lines all apply. A code outside the field's code list is C4V-KPI-013
  (warning); a `where` over a field of another type, an amount, a date or a text, is C4V-KPI-015
  (warning).
- **`formula`** computes a KPI from other KPIs with numbers and `+ - * / ( )`, nothing else: no
  functions, no SQL, no time windows (write such a window, the last 90 days, as a `caveat`). `formula` and
  `from` exclude each other (C4V-KPI-014, error); a formula that reaches its own KPI is
  C4V-KPI-005 (error).
- **The report's tool must get the data:** a report whose `system` neither creates nor receives
  through an interface the records of its KPIs is C4V-KPI-012 (warning).

From these statements C4visual derives the business model: the facts (transaction data with
fields), the dimensions they reach and in which role (the bus matrix), each KPI's additivity
(additive, semi-additive over time for stocks, non-additive for averages, distincts and formulas)
and the coverage (how many KPIs have a definition, are linked to data and have a time field).
Nothing of it is declared: it follows from the files. Spec:
[§12 Measures](../reference/language-specification.md#measures-spec-11).

### The fiscal year

`"fiscalYearStart": 4` in `c4visual.json` says the fiscal year starts in April (a month from 1 to
12, January by default). The KPIs are reported in it; the MCP tools and the AI context pack name
it. A compile never reads the date.

### Where it shows

In the app the KPIs and reports appear under „KPIs“ („Kennzahlen“: the catalogue, a page per KPI
and per report, the tab „Reports“, „Berichte“), the fields on each Stammdaten object's page and
the transaction data on the Stammdaten page's tab „Transaction data“ („Bewegungsdaten“).
Experts read the model over MCP (`explain_measure` for a KPI with its additivity and origin,
`get_data_object`, `get_fact`) and hand an AI the whole business data model as the AI context pack (`c4visual export context`, MCP `get_context_pack`):
see [Expert tools](expert-tools.md#export-the-ai-context-pack). The Kennzahlenhandbuch
and the fields round-trip through Excel: see the
[import guide](import.md#kpis-the-kennzahlenhandbuch) and its
[fields sheet](import.md#fields).

## Physical sources and the data warehouse

The KPIs, reports and fields say what the company's data means. The physical layer says where it
lives and how it reaches the reports: the tables and columns of the source systems that store a
field, the data warehouse (DWH) tables that load them, and how a fact table joins its dimensions.
With it, `explain_measure` and `find_source` follow a KPI's number down to a column, an AI writes
SQL against the real tables, and the dbt project of the DWH gets its sources, tests and metrics
from the files ([Expert tools](expert-tools.md#export-the-dbt-file)). IT or the BI
partner keeps it; it is optional.

A complete example that uses every statement and compiles without a finding is
[spec §18](../reference/language-specification.md#18-example-physical-sources-and-the-dwh-spec-12). The words of
these statements (`schema`, `table`, `column`, `holds`, `maps`, `loadsFrom`, …) are **soft
keywords** too ([spec §2](../reference/language-specification.md#2-lexical-structure)).

Keep it **curated**: describe the tables and columns the KPIs, reports, interfaces and the DWH
need, not the whole database. A database's own column list comes in through the import's tables
sheet with the shipped filter queries
([import guide](import.md#tables-physical-columns)); what a table holds, its loads and
its keys are then added in the editor.

### Schemas, tables and columns

One `schema` block is one physical schema of one system or container, in a catalog file: by
convention `catalog/schemas/<system>.c4v`, a choice, not a rule. Never in a department and never
`local`.

```c4v
schema erp_dbo "dbo" {
  system erp.db                     // the container: its technology gives the SQL dialect
  database "ERPDB"
  landing "BIDW" "raw_erp"          // where its loads arrive in the DWH
  table rechnungskopf "RECHNUNGSKOPF" {
    holds rechnung
    column nummer "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }
    column datum "RECHNUNGSDATUM" { datatype "DATE"  maps rechnung.rechnungsdatum }
  }
  table rechnungsposition "RECHNUNGSPOS" {
    holds rechnungsposition
    column rechnung "RECHNUNG_NR" { key  maps rechnung.nummer }   // the header's key
    column position "POS_NR" { key  maps rechnungsposition.position }
    column nettowert "NETTO" { datatype "DECIMAL(15,2)"  maps rechnungsposition.nettowert }
  }
}
```

- **The quoted names are the physical names:** of the schema (`dbo`), the table and the column,
  exactly as the database writes them. The ids are C4visual's own, and the keys are id paths:
  `schema:erp_dbo`, `schema:erp_dbo.rechnungskopf`, `schema:erp_dbo.rechnungskopf.nummer`. A
  **physical rename** in the database edits the quoted name and keeps the key, so comments,
  diffs and the dbt file's `c4v_key` stay attached. An **id rename** is F2 in the editor, which
  rewrites every `loadsFrom` and `references` that names it (renaming a field rewrites every
  `maps` path through it).
- **`system`** is the system or the container the schema belongs to, **`database`** the
  database it is in (optional). Two blocks for the same system, database and schema are
  C4V-SRC-014 (error): one block per physical schema. Two tables of a schema or two columns of a
  table with the same physical name are C4V-SRC-008 (error).
- **`holds`** names what a table stores: a Stammdaten object, one of its groups, transaction data,
  or the keyword `site` or `legalEntity` for an org dimension table (its single `key` column is the
  plant or company code, the org element's well-known property `code`). Repeated `holds` add.
- **`key`** marks the key columns (several make a compound key), **`datatype`** the physical type
  as written, never checked.
- **`maps`** names the field a column stores, as a field path like a KPI's: a field of what the
  table holds or of a held line's header, then one `->` hop per reference (`maps rechnung.kunde
  -> branche` stores the customer's industry in an invoice table). Write the short, **canonical
  form**: `rechnung.nummer` for the line's header key, not `rechnungsposition.rechnung ->
  nummer`; another form is C4V-SRC-015 (info) with the canonical one. A path that starts
  elsewhere is C4V-SRC-002 (warning), two columns of a table that store the same field
  C4V-SRC-013 (warning).
- **`description`, `tags`, `url`, `properties` and `caveat`** go on schemas, tables and columns;
  a `caveat` (`"In Belegwährung."`) becomes an *always* line of the AI context pack.

Spec: [§8 Physical schemas](../reference/language-specification.md#physical-schemas-spec-12).

### Dialects

The SQL dialect decides how names compare and how SQL text quotes them. It comes from the
`technology` of the container the schema names: `Microsoft SQL Server`, `Azure SQL`, `Fabric` or
`Synapse` give `tsql`, `PostgreSQL 16` gives `postgres`, and Oracle, HANA, DB2, Snowflake,
Databricks, BigQuery and DuckDB their own. A schema on a system without a container (a SaaS
CRM) names it with **`dialect`**: `tsql`, `postgres`, `oracle`, `hana`, `db2`, `snowflake`,
`databricks`, `bigquery` or `duckdb`. A schema with neither has no dialect, C4V-SRC-020 (info): the
MCP tools and the context pack then give the column pairs of a join and no SQL text.

Names compare without regard to capitals, except on PostgreSQL, where `orders` and `ORDERS` are
two tables; Oracle, DB2, HANA and Snowflake fold to upper case. SQL text quotes a name only when
the dialect needs it (`[Rechnung Nr]` on SQL Server).

### The data warehouse

A table becomes a **DWH table** by loading from others. Whether it is a fact or a dimension
follows from what it holds, never from a declaration: transaction data makes a **fact**, master
data, an org dimension or `kind date` a **dimension**. Every other table is a **source**.

```c4v
schema bi_mart "mart" {
  system bi.dwh
  database "BIDW"
  table fakt_umsatz "FACT_SALES" {
    dbt "fct_sales"
    holds rechnungsposition
    loadsFrom erp_dbo.rechnungsposition, erp_dbo.rechnungskopf
    column rechnung "INVOICE_NO" { key  maps rechnung.nummer }
    column position "LINE_NO" { key  maps rechnungsposition.position }
    column kunde_key "CUSTOMER_KEY" { references dim_kunde.kunde_key  maps rechnung.rechnungsempfaenger }
    column datum_key "DATE_KEY" { references dim_datum.datum_key  maps rechnung.rechnungsdatum }
    column datum "INVOICE_DATE" { datatype "DATE"  maps rechnung.rechnungsdatum }
    column nettowert "NET_AMOUNT" { maps rechnungsposition.nettowert }
  }
  table dim_kunde "DIM_CUSTOMER" {
    dbt "dim_customer"
    holds kunde
    loadsFrom crm_public.kunde
    column kunde_key "CUSTOMER_KEY" { key  surrogate }
    column nummer "CUSTOMER_NO" { maps kunde.nummer }            // the business key
    column gueltig_ab "VALID_FROM" { history from }
    column gueltig_bis "VALID_TO" { history to }
  }
  table dim_datum "DIM_DATE" {
    kind date
    dbt "dim_date"
    column datum_key "DATE_KEY" { key  surrogate }
    column datum "CALENDAR_DATE" { datatype "DATE" }
  }
}
```

- **`loadsFrom`** names the tables a table is loaded from, read transitively; a self-load (an
  incremental load) is allowed, a cycle of two or more tables is C4V-SRC-006 (error). Loads are
  table-level: which column comes from which follows from the columns that map the same field,
  preferring the table of the leading system, then the origin, then a table that holds the
  field's object. When that still leaves two candidates, the column's lineage is ambiguous:
  C4V-SRC-016 (warning). The load's rhythm comes from the interface that carries it.
- **`landing "<database>" "<schema>"`** on a source schema says where its loads arrive in the DWH,
  under the source's own table names: the dbt sources read them there. On a schema whose tables
  load it means nothing (C4V-SRC-017).
- **`surrogate`** marks a key the DWH generates: a `key` column that maps nothing. A dimension
  with a surrogate key needs a **business-key column** beside it (a column that maps the key
  field), or its rows cannot be matched to the source records: C4V-SRC-012 (info).
- **`references <schema>.<table>.<column>`** is a physical foreign key, to a surrogate key: a
  `key` column of another table of the same system, of a table the column's table loads into, or
  of its own table for a parent-child hierarchy; any other target is C4V-SRC-019 (warning). On
  such a column **`maps` names the role** the key stands for (`CUSTOMER_KEY` is the invoice's
  recipient), not its value: it joins, but it is never where a value comes from. So a fact keeps
  the date's value in a column of its own (`INVOICE_DATE` beside `DATE_KEY`).
- **`history from | to | current`** marks a dimension's validity columns: a half-open interval
  [from, to) and the current-version flag. A join by the business key adds the validity
  condition at the fact's date (the date column of the KPI's `time`), NULL-safe at the open end;
  a join through a `references` to a surrogate never does, since the surrogate already names one
  version.
- **`kind date`** marks the date dimension. Its date column is its `key` with a date type or,
  with a surrogate key, the one dated column that maps nothing. A fact's date column joins it by
  value, a `DATE_KEY` only through `references`.
- **`dbt "<model>"`** names a DWH table's dbt model, a valid dbt node name, unique per system
  (C4V-SRC-018 otherwise). `dbt` on a source table, `history` or `kind date` on a table that is no
  dimension and `surrogate` together with `maps` mean nothing: C4V-SRC-017 (warning).

**Joins are derived, never guessed.** A `references` wins; otherwise a fact column and a
dimension column that map the same key field pair up, for every key field of the dimension's
object, so compound keys work. A line's table joins its header's table on the header's key. A
join without a pair for every key field is *not derivable* and says why: the MCP tools and the
context pack never invent one.

### The checks against the Datenhoheit

The physical checks compare what the tables store and load with the leading systems, origins,
consumers and interfaces of the data, at system level (a container counts as its system):

| Code | Severity | Finding |
|---|---|---|
| C4V-SRC-001 | warning | A source table stores a group its system neither leads, creates, consumes nor receives: a copy nobody keeps in step |
| C4V-SRC-003 | warning | A DWH table loads a group from a system that neither leads nor creates it (an info when that system receives it: a copy, not the leading system) |
| C4V-SRC-004 | warning | A dimension loads from several tables and one has no column for the object's key: its rows cannot be matched |
| C4V-SRC-005 | warning | A load from another system that no interface carries: it bypasses every agreed interface, and its rhythm is unknown |
| C4V-SRC-007 | info | A fact table keeps fewer key fields than its transaction data: aggregated above the grain |
| C4V-SRC-009 | info | A field a KPI uses has no column in its leading or origin system, though a table there already stores its object |
| C4V-SRC-010 | info | A fact table has no column for a role its fact reaches: that dimension cannot be joined |
| C4V-SRC-011 | warning | A DWH fact table has no date column for a KPI's `time` (a `references` column maps the role, not the value) |

C4V-KPI-012 (a report's tool does not get the data of its KPIs) stays silent for a fact that a DWH
fact table on the report's tool holds.

### Where the physical layer shows

Experts read the physical layer over MCP: `find_source` names the columns that store a field and
their lineage, `get_join_path` the `ON …` text of a fact's joins, and `explain_measure`,
`get_fact`, `get_data_object`, `get_element` and `search_elements` include the tables and
columns ([Expert tools](expert-tools.md#kpis-and-the-data-model)). The AI context pack
adds one physical chunk per fact and system with the SQL to read it, and `c4visual export dbt`
writes the dbt file of a DWH system
([Expert tools](expert-tools.md#export-the-dbt-file)). The editor completes the
statements and their references (the tables at `loadsFrom`, the fields of a `maps` path), and
hover shows a table's qualified physical name, what it holds, its loads and dbt model, and the
field a column maps.

## Start a workspace

| Start from | How | Good for |
|---|---|---|
| Nothing | `c4visual init <dir> --name "<company>"`, or in the app on an empty install: „Set up your own company“ („Eigenes Unternehmen anlegen“) in the empty landscape (Experts and admins), which commits the same files as the first state of `main`, by default with the value stream Order-to-Cash as a template | Your own company: a workspace without findings, with the company, a commented system and the IT department (with Order-to-Cash: one info per stage until processes stand on it) |
| The reference workspace | `c4visual init --example <dir>` | Learning the language: Muster Fertigung GmbH, a fictional series manufacturer of components with nearly every construct of the DSL and intentional findings, each explained in its [README](../../examples/muster-fertigung/README.md) |
| The demo company | In the app, on an empty install: „Load the demo company“ („Beispielunternehmen laden“) in the empty landscape (admins) | Trying the app: Muster Antriebstechnik as a larger company (20 departments, 79 processes, [its README](../../examples/demo-company/README.md)) with a snapshot of an earlier state and a Soll scenario ([the demo layer](../../examples/demo-company-layer/README.md)) |
| The demo company beside your data | In the app, on an install in use: „Load the demo company alongside“ („Beispielunternehmen daneben laden“) in the ref switcher (admins) | Showing the app without touching your own refs: the same demo as the read-only refs `demo/main`, `demo/ist-2026-q3` and `demo/soll-2027` ([ADR-0035](../adr/0035-read-only-demo-refs.md)) |
| The tutorial's result | [examples/tutorial](../../examples/tutorial/README.md) in a C4visual checkout | A small workspace in English: one department, one process with BPMN, two findings |

`c4visual` is the command line of the [tutorial](tutorial.md#1-get-the-command-line). `init` never
overwrites a file: if one of its files exists, it writes nothing.

Load the demo onto `main` only into a test install. Its commits stay in the repository's history
for good, like every commit, so a production install that loaded it starts over with new volumes.
An install in use loads it beside its own data instead: the demo refs are read-only, never cloned,
pushed or mirrored, and stay in the repository for good as well.

A workspace written on your machine comes into the app through an Expert: uploaded in the app, or
pushed with git ([Git: clone and push](expert-tools.md#2-git-clone-and-push)). Every
change, whichever way it comes, is checked the same way: it must not add an error.
