# Glossary (DE ↔ EN ↔ DSL)

<p class="lead">The German terms of the app, their English equivalents and the DSL keywords they map to.</p>

The app speaks German and English; the DSL's keywords are English. Established German terms such
as Stammdaten or Medienbruch also appear in the English pages.

## Model concepts

| Deutsch | English | DSL | Meaning |
|---|---|---|---|
| Unternehmen | company | `company` | The one company of a workspace |
| Gesellschaft, Mandant | legal entity | `legalEntity` | Legal company; often a client (Mandant) in the ERP |
| Werk, Standort | site, plant | `site` | Physical location |
| Abteilung, Fachbereich | department | `department` | Organizational unit owning a `departments/<id>/` folder |
| Rolle | role | `role` | Internal job role (no personal names) |
| Externer Akteur | actor | `actor` | Customer, supplier, carrier, … |
| IT-System, Anwendung | system | `system` | Application or platform |
| Modul | module | `module` | Functional part of a system (FiBu, PPS) |
| Container, Komponente | container, component | `container`, `component` | Technical parts (C4 levels 2/3) |
| Schnittstelle | interface | `interface` | Data exchange between two elements |
| Manuelle Schnittstelle | manual interface | `protocol manual` | A person moves the data (export/import, re-typing) |
| Medienbruch | media discontinuity, manual handover | C4V-PR-003 | Data crosses systems in a process without an interface |
| Schatten-IT | shadow IT | `local` | Tools/data known to a department but not in the catalog |
| Stammdaten | master data | `masterData` | Long-lived reference data (material, customer, supplier) |
| Sicht, Datengruppe | attribute group | `group` | Part of a master-data object with one leading system |
| Führendes System | leading system | `leading` | System of record for an attribute group |
| Datenverantwortung | data ownership | `owner` | Department accountable for the data |
| Pflegeverantwortung | data maintenance | `maintainedBy` | Departments that enter and maintain the data |
| Datenhoheitsmatrix | data ownership matrix | matrix view | Objects × systems with leading/consumer cells |
| Bewegungsdaten | transaction data | `transactionData` | Business records (orders, deliveries, invoices) |
| Geschäftsprozess | business process | `process` | Process with optional BPMN diagram |
| Prozessschritt | process step | `step` | Activity linked to system and data |
| Kernprozess, Unterstützungsprozess, Managementprozess | core / support / management process | `category core\|support\|management` | Process map classification |
| Prozesslandkarte | process map | derived view | Stages of a value stream × departments with their processes; management and support processes in bands |
| Wertstrom | value stream | `valueStream` | End-to-end flow of the company in ordered stages, such as Order-to-Cash (catalog only) |
| Abschnitt | stage | `stage` | Part of a value stream; a process names the stage it sits on (`stage o2c.auftrag`) |
| Nachfolger | follow-up process | `triggers` | A process that starts when this one hands over |
| Kein Nachfolger | not a follow-up | `notTriggers` | Declines one hand-off hint for good: the named process is no follow-up, and C4V-VS-004 no longer suggests it |
| Vorgänger | predecessor | derived from `triggers` | A process whose `triggers` names this one |
| Übergabehinweis | hand-off hint | C4V-VS-004 | A process that reads transaction data this one writes but is not declared as its follow-up |
| Verknüpfter Prozess | linked process | `calls` | A process that describes a step of another process in full; it runs inside that step ([spec §13](language-specification.md#linked-processes-spec-15)) |
| Genutzt von | used by | derived from `calls` | The steps that call a process, with their process and department. On a system, „Genutzt von“ lists the departments, roles and actors that use it |
| Dokument | document | `document` | A text that belongs to a process, a step, a department or a system: a Markdown file in the workspace or a link to another system ([spec §13](language-specification.md#documents-spec-16)) |
| Anleitung | instruction | derived | The word of the app for the texts that say how something is done: work instructions, test cases and system guides together, for example on the page „Anleitungen“ and beside a diagram |
| Arbeitsanweisung | work instruction | `kind work_instruction` | A document that says how a step or a process is done: which screen, which field, which button |
| Testfall | test case | `kind test_case` | A document that says how a step or a process is tested: starting state, test data and steps with their expected results |
| Systemanleitung | system guide | `kind system_guide` | A document of the catalog about a system, a module or an interface: how something is set up, known errors and what helps |
| Freigegeben | approved | app data | A document's text that a KeyUser of the owning department merged or confirmed; for a document about a system, an Expert did ([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)). Not the review status „Abgestimmt“ of a process, which is about its modelling |
| Gilt weiterhin | still valid | app data | Somebody's word that a document's text still holds although its step or system changed since the approval, or that a text taken over is right ([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)) |
| Übernommen (Dokument) | taken over | app data | A department's text that an Expert merged or committed: it is in, but the department has not approved it yet. Also a text without a recorded approval, for example after a restore. For a change proposal, „Übernommen“ means merged |
| Hinweis (eines Lesers) | report (of a reader) | app data | What a reader says with „Stimmt nicht oder fehlt?“ about a document, a step or a system: without a name, with the day only ([ADR-0052](../adr/0052-readers-report-mistakes-without-a-name.md)). „Hinweis“ also names the severity `info` of a finding and a kind of comment on a process; the three have nothing to do with each other |
| Schritt seit der Freigabe geändert | step changed since the approval | derived | The step a document describes rests on another system, role, data, interface or name than when its text was approved or last confirmed. A mark for the readers, no finding; it blocks nothing |
| Betroffene Dokumente | affected documents | derived | The documents a scenario, a proposal or the difference between two versions touches, with the reason and how far each is |
| Wartet auf Freigabe | waiting for approval | derived | In „Betroffene Dokumente“: an open proposal changes the document |
| Zu erledigen | to do | derived | What waits for a department's KeyUsers, or for the Experts: documents to approve, open Rückfragen, reports of readers and texts whose step changed |
| Zielbild | target | `expects`, `avoids` | Systems or system categories a value stream's or a stage's steps should run in, and those they should avoid; measured as the maturity score's „Zielbild“ dimension (C4V-VS-010) |
| Leitlinie | guideline | `guideline` | A value stream's or a stage's rule in plain words, for readers and the AI; never measured |
| Reifegrad | maturity score | derived | A value stream's score from 1.0 to 10.0, computed by fixed rules from the model (placement, links, hand-offs, findings and, with a target, „Zielbild“); never set by the AI |
| Was hilft als Nächstes? | What helps next? | derived | At most three real problems of a value stream, chosen by fixed rules, with what would help and who can solve them; not part of the maturity score |
| KI-Bewertung | AI review | app data | Strengths, weaknesses and ideas on a value stream's process design, written by the AI on demand or weekly; stored in the database, never in git ([ADR-0045](../adr/0045-value-stream-ai-review-report.md)) |
| Status | review status | `review_status` | How far a process's modelling has got: `draft` (Entwurf), `in_review` (In Abstimmung), `approved` (Abgestimmt) or `rework` (Überarbeitung nötig); a process without it has no status („ohne Status“) and never counts as approved ([spec §13](language-specification.md#review-status-spec-13)) |
| Statusverlauf | status history | derived | The changes of a process's review status, from the audit log or else the git history |
| Archivierter Prozess | archived process | `lifecycle "end_of_life"` on a process | A process the department no longer runs: out of the process list, the map and the hand-offs until restored ([spec §13](language-specification.md#archived-processes-spec-13)) |
| Kommentar | process comment | app data | A remark on a process or a step (Änderungswunsch, Frage, Hinweis, Problem), offen, erledigt or verworfen; stored in the database, never in git ([ADR-0044](../adr/0044-comments-on-processes-are-app-data.md)) |
| Fähigkeit | business capability | `capability` | What the company must be able to do |
| Fähigkeitenlandkarte | capability map | derived view (`capabilityHeatmap` in the CLI) | Capabilities × supporting systems |
| Werteskala | value scale | `propertyScale` | Declared order of a property's values, lowest first; the capability map grades by it |
| Fertigungsnetz, Zone | OT zone | `zone` | Network/security zone on the shop floor |
| Anlage, Maschine | asset, machine | `asset` | Shop-floor equipment (`kind machine`, `plc`, …) |
| SPS | PLC | `kind plc` | Programmable logic controller |
| BDE | shop-floor data collection | `kind terminal` | Betriebsdatenerfassung: order/time bookings |
| MDE | machine data collection | — | Maschinendatenerfassung: status, counts, faults |
| Ebene (ISA-95) | level | `level 0–4` | 4 ERP · 3 MES · 2 SCADA/HMI · 1 PLC · 0 process |

## KPIs and the business data model

Terms of the business data model ([ADR-0040](../adr/0040-business-data-model.md)): KPIs and
reports in the department folders, fields and the record structure of Stammdaten and Bewegungsdaten,
and the model derived from them.

| Deutsch | English | DSL | Meaning |
|---|---|---|---|
| Additivität | additivity | derived | Whether a KPI may be summed: additive, semi-additive (never over time), non-additive (averages, distinct counts, formulas) |
| Datenmodell | data model | derived | Facts × dimensions with their roles (the bus matrix), derived from the fields and references |
| Dimension | dimension | derived | Master data, site, legal entity or date by which a KPI is broken down or filtered |
| Rolle (Dimension) | role (dimension) | `by` path | The path by which a fact reaches a dimension („Auftraggeber“, „Warenempfänger“); not the job role `role` |
| Feld | field | `field` | One field of a master-data group or of transaction data, keyed per object |
| Andere Namen | aliases | `aliases` | Other names the business uses for a field, an object, a KPI or a report |
| Vorsicht | caveat | `caveat` | A pitfall of reading a field, an object, a KPI or a data source; repeated statements add |
| Werteliste | code list | `value "<code>" "<label>"` | The declared codes of a `code` field, never records |
| Formel | formula | `formula` | A KPI computed from other KPIs with `+ - * / ( )` |
| Körnung | grain | `grain` | What one record of transaction data is („Eine Zeile je Rechnungsposition“); its key fields define it |
| Kopf | header | `partOf` | The record a line belongs to (the invoice of an invoice line); a line reaches its header's dimensions |
| Kennzahlenhandbuch | KPI handbook | `measures` sheet | Every KPI with owner and definition as a spreadsheet; downloads and imports back |
| Kennzahl | KPI, measure | `measure` | A figure the company steers by, owned by one department, with a definition and optionally its data link |
| Stichtag | periodic snapshot | `snapshot periodic` | Transaction data recorded per date (Bestand, offene Posten); its KPIs are never summed over time |
| Bericht | report | `report` | A report with the tool it runs on, its KPIs, recipients and rhythm |
| Herkunft der Zahlen | lineage | derived | Where a KPI's or a report's numbers come from: fact, fields, tables, loads and source systems |
| KI-Kontextpaket | AI context pack | derived | The business data model as Markdown or JSON for an AI assistant (one chunk per object, fact and KPI), no records |

## Data sources and the DWH

Terms of the physical layer ([ADR-0042](../adr/0042-physical-sources-and-dwh.md)): the
source tables and columns of a system, the declared data warehouse that loads from them, and how
their data reaches the KPIs and reports.

| Deutsch | English | DSL | Meaning |
|---|---|---|---|
| Datenquelle | data source | `schema` | One physical schema of a system or container with the tables IT describes; the Architektur tab „Datenquellen“ lists them |
| Quelltabelle | source table | `table` (derived) | A table without `loadsFrom` in a system without loads, such as the ERP's invoice table |
| Spalte | column | `column` | A column of a table with its physical name and type, mapped to a field (`maps`) |
| DWH | data warehouse (DWH) | `loadsFrom` (derived) | The tables of a system that load from source tables for reporting (the facts and dimensions) |
| Faktentabelle | fact table | derived | A DWH table that holds transaction data (Bewegungsdaten) |
| Dimensionstabelle | dimension table | derived | A DWH table that holds master data, a site or a legal entity, or the dates (`kind date`) |
| Surrogatschlüssel | surrogate key | `surrogate` | A key the DWH generates; a fact refers to it with `references` |
| Historisierung | history (slowly changing dimension) | `history` | Validity columns of a dimension (`history from`, `to`, `current`): each version of a record has its own row |
| Ladestrecke | load path | `loadsFrom` | Which tables a table loads from; the interface that covers it gives the rhythm |
| Landezone | landing zone | `landing` | The database and schema where a source schema's loads land, with the source's table names |
| Dialekt | SQL dialect | `dialect` | The database's SQL flavour (`tsql`, `postgres`, …): how names are compared and quoted |
| dbt, MetricFlow | dbt, MetricFlow | `dbt "<model>"` on a DWH table | The dbt model a DWH table is; `c4visual export dbt` writes a DWH system's `models/_c4visual.yml` with its sources and tests, the reports as exposures and the KPIs as MetricFlow semantic models and metrics |

## Knowledge about the systems

Terms of the knowledge base ([ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)): what C4visual keeps about a
system beside the model, so that people who are stuck find an answer. Dictionaries and sources are app data and never part of the model; the documents stay in git ([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)).

| Deutsch | English | DSL | Meaning |
|---|---|---|---|
| Wissen | knowledge | — | Everything there is to read about a system: the company's documents, the data dictionary and the documentation from outside, in this order of trust |
| Wissensquelle | knowledge source | app data | Documentation from outside about one system or module that was brought in: files, or a wiki read from its address. Never called approved. Not a „Datenquelle“, which is a schema of the model, so never just „Quelle“ |
| Datenlexikon | data dictionary | app data | An uploaded list of the tables and columns of one system, as many as IT chooses, never records. The model describes only the few that matter and says what they mean |
| Wissens-Container | knowledge container | — | The optional second container that reads files and web pages and, with enough memory, lets the search go by meaning; without it, knowledge that is there stays readable and is searched by words |

## Operations and portfolio

Terms of the well-known system properties ([spec §5](language-specification.md#5-common-attributes),
[ADR-0009](../adr/0009-first-class-domain-concepts.md)). They stay `properties`; the DSL
column names the property key. The views show them as labelled fields in the section „Betrieb und
Portfolio“.

| Deutsch | English | DSL | Meaning |
|---|---|---|---|
| Betrieb und Portfolio | operations and portfolio | well-known `properties` | Section of the element panel, the element page and the Architektur overview with a system's well-known properties |
| Lebenszyklus | lifecycle | `lifecycle` | Phase of a system: `planned` (Geplant), `active` (Aktiv), `phase_out` (Auslaufend), `end_of_life` (Abgekündigt); `lifecycle_until` is the planned end of the phase. Also on processes, where `end_of_life` archives the process |
| Fachlich verantwortlich | business owner | `business_owner` | The role or function that answers for a system or a process, never a person. On a process the English app says „Responsible“ |
| Kritikalität | criticality | `criticality` | How much an outage hurts: `low`, `medium`, `high`, `critical`, or the words of the catalog's own `propertyScale` |
| Herstellersupport | vendor support | `vendor_support_until` | The date until which the vendor supports the system („Herstellersupport bis“) |
| Kündigungsfrist | notice period | `notice_period_months` | Months before the contract end (`contract_end`, Vertragsende) by which notice must be given |
| Strategie | strategy | `disposition` | What is planned for the system: `keep` (Beibehalten), `invest` (Ausbauen), `migrate` (Ablösen), `retire` (Stilllegen) |

## Typical master and transaction data

| Deutsch | English |
|---|---|
| Materialstamm, Artikelstamm | material master, item master |
| Stückliste (Konstruktions-/Fertigungsstückliste) | bill of materials (engineering / manufacturing BOM) |
| Arbeitsplan | routing |
| Arbeitsplatz | work center |
| Kundenstamm | customer master |
| Lieferantenstamm | supplier master |
| Kostenstelle | cost center |
| Angebot | quotation |
| Kundenauftrag | sales order |
| Auftragsbestätigung | order confirmation |
| Bestellung | purchase order |
| Fertigungsauftrag | production order |
| Rückmeldung | production confirmation |
| Wareneingang | goods receipt |
| Lieferschein | delivery note |
| Ausgangsrechnung / Eingangsrechnung | customer invoice / supplier invoice |

## Product and process terms

| Deutsch | English | Notes |
|---|---|---|
| Ist-Stand | as-is | `main` branch |
| Soll-Konzept, Szenario | to-be, scenario | `scenario/*` branches |
| Snapshot | snapshot | `snapshot/*` tags; the UI says „Snapshot“. „Stand“ only means "as of" (Ist-Stand, „Stand 9b31e07“) |
| Änderungsvorschlag | change proposal | `proposal/*` branches |
| Katalog | catalog | `catalog/` folder, owned by IT |
| Key-User | key user | Department process owner; role `keyuser` |
| Geschäftsführung | management | Audience mode "Management" |
| Prüfung, Review | review | Review queue for local elements and proposals |
| Lokales Konto | local account | A sign-in of C4visual itself for installs without a company login (`C4V_LOCAL_ACCOUNTS`), managed by admins |

## Change proposals

States and review terms of [ADR-0023](../adr/0023-change-proposal-workflow.md).

| Deutsch | English | Notes |
|---|---|---|
| In Prüfung | open | Status `open`: the proposal waits for review |
| Übernommen | merged | Status `merged`: merged into its target (`main` or a scenario) |
| Abgelehnt | declined | Status `declined`: an Expert, or a KeyUser who may approve the proposal, declined it, with a reason |
| Zurückgezogen | withdrawn | Status `withdrawn`: the author withdrew it |
| Rückfrage | changes requested | Review state `changes_requested`: an Expert, or a KeyUser who may approve the proposal, asks the author to answer or change something |
| Gegenänderung | counter-change | A new proposal that takes back a merged proposal's merge on the target's current head; the original stays merged ([ADR-0023](../adr/0023-change-proposal-workflow.md) update 2026-11-15) |

## BPMN diagrams

Terms of the process diagrams (`.bpmn`, [ADR-0006](../adr/0006-bpmn-files-and-bpmn-js.md)) and the
BPMN modeler.

| Deutsch | English | Notes |
|---|---|---|
| Pool | pool | BPMN participant: the process, or an external party it exchanges messages with |
| Lane | lane | Part of a pool: who performs its tasks, usually a role; German texts say "Lane" everywhere (app, diagnostics, modeler, designs), not "Bahn" |
