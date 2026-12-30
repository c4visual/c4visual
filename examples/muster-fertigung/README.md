# Example workspace: Muster Fertigung GmbH

A fictional series manufacturer of components with about 300 employees and two plants (Werk A:
assembly, Werk B: machining). It is C4visual's reference workspace and the **golden test fixture** for
the engine. All companies, vendors and URLs are fictional.

## Layout

| Path | Owner | Content |
|---|---|---|
| `c4visual.json` | IT | DSL version, default locale, warnings about missing work instructions for every department (`workInstructionWarnings`, spec 1.7) |
| `catalog/organization.c4v` | IT | Company, legal entities, sites (text block, nested declarations); each site's plant code as the well-known property `code` |
| `catalog/actors.c4v` | IT | Kunde, Lieferant, Spediteur |
| `catalog/systems.c4v` | IT | ERP (modules, containers, component, tags/url/properties), CRM, PLM, CAD, MES, WMS, DMS, EDI, webshop, external carrier portal; every system carries the well-known properties (lifecycle, criticality, hosting, owners, vendor support, contract, yearly cost, users, disposition; spec §5) |
| `catalog/masterdata.c4v` | IT | Materialstamm (PLM/ERP split), Stückliste, Arbeitsplan (implicit group), Kundenstamm (CRM/ERP split, with `aliases` and two typed fields in its CRM group: the key field `field:kunde.nummer` with a meaning and an alias, the one its `key "Kundennummer"` names, and `field:kunde.branche` with a code list), Lieferantenstamm; transaction data, the Ausgangsrechnung with an alias, a `grain` label and typed fields: a key field, a date with a `caveat`, `references` to the Kundenstamm (a dimension) and the Kundenauftrag (a related fact), the org dimension `type site`, an amount whose unit is the record's currency field and a quantity in `"kg"`; its lines, the Rechnungsposition (`partOf rechnung`, a key field of its own, an amount in the header's currency field), and a periodic snapshot, the Lagerbestand (`snapshot periodic`, a compound key of date and material); the fields raise no finding (no C4V-MD-007 to C4V-MD-010) |
| `catalog/interfaces.c4v` | IT | REST, file, DB, EDI (two hops vs. middleware), bidirectional CAD↔PLM, one manual Excel export |
| `catalog/capabilities.c4v` | IT | Five L1 capabilities with L2 children, one gap, `criticality` on six with its declared order (`propertyScale`: niedrig → mittel → hoch, every value on it, so no C4V-VAL-003) |
| `catalog/value-streams.c4v` | IT | The value stream **Auftragsabwicklung** (spec 1.3) with its four stages in the order an order passes them, Auftrag → Beschaffung → Fertigung → Versand; three core processes sit on the first three and name their follow-ups (`triggers`): Order-to-Cash starts Procure-to-Pay and Plan-to-Produce, Procure-to-Pay starts Plan-to-Produce. No active process on the stream reads transaction data another one on it writes, so there is no hand-off hint (C4V-VS-004); Logistik's Ware annehmen und einlagern exchanges Bestellung and Wareneingang with Procure-to-Pay, but it stands on no stage, and Procure-to-Pay calls it (spec 1.5), which alone would answer the hint; Versand has no process of its own yet (C4V-VS-005): the archived Auftragsannahme per Fax placed there does not count, and its reading the order Order-to-Cash writes gives no hint either. Its target (spec 1.4): the steps run in the ERP, MES, WMS and EDI, never in a spreadsheet, and with two guidelines; the Auftrag stage expects only the ERP and the warehouse system, so Order-to-Cash's quote in the CRM is C4V-VS-010 |
| `catalog/ot.c4v` | IT | Two OT zones, machines, gateway, BDE terminals, PLC, shop-floor interfaces |
| `catalog/documents.c4v` | IT | A `document` (spec 1.6): the system guide **Bekannte Störungen im EDI** about the EDI converter and the interface that hands it the orders; its text is `catalog/anleitungen/edi-stoerungen.md` |
| `catalog/schemas/erp.c4v` | IT | The ERP's physical schema `dbo` (spec 1.2): on the container `erp.db`, whose technology "Microsoft SQL Server" gives the dialect `tsql`, in the database `ERPDB`, its loads landing in the schema `raw_erp` of `BIDW`; the invoice header and line tables with their columns under their physical names (`RECHNUNG_NR` in both tables, so no C4V-SRC-008), what each table `holds` (the invoice, its lines) and which field each column `maps`, with its `key` columns and `datatype`s: the line table's header key from the header (`maps rechnung.nummer`, a held line's header, so no C4V-SRC-002), every path in its canonical form (no C4V-SRC-015) and each field once per table (no C4V-SRC-013); an org dimension table `WERK` (`holds site`) whose single key column is the plant code (the storage check against the Datenhoheit, C4V-SRC-001, passes: the database container rolls up to the ERP, which creates the invoices); the ERP's copy of the customer `KUNDE` (it consumes the CRM's contact data and receives it through `crm_erp_kunde`, so no C4V-SRC-001); and the ERP's reporting schema `report` in the same database, keyed as a data warehouse keys it and with a `caveat` on the schema, the fact table and its net value column: the fact table `UMSATZ` of the invoice lines, which loads from the invoice header and line tables (`loadsFrom`, so it is a DWH table, a fact, and the `dbo` tables it loads from stay source tables; the dimensions beside it are DWH tables too) and names its dbt model (`dbt "fct_umsatz"`, the customer dimension `dim_kunde`), with physical foreign keys (`references`) to the surrogate keys of a historized customer dimension `DIM_KUNDE` (`surrogate`, the business key `KUNDEN_NR`, the validity columns `history from`, `to`, `current`) and of the date dimension `DIM_DATUM` (`kind date`), its `DATUM_KEY` beside `RECHNUNGSDATUM` (a `references` column maps a role, so no C4V-SRC-013, and `RECHNUNGSDATUM` is the date column Nettoumsatz's `time` needs, so no C4V-SRC-011); a fact table `BESTAND` of the month-end stock with a date key only (`STICHTAG_KEY`, a `references` column, maps the Stichtag's role, never its value), so the KPI Lagerbestand finds no date column there (C4V-SRC-011); the invoice tables have no column for two fields Nettoumsatz uses (the article, the currency: C4V-SRC-009); `UMSATZ` has no column for the Lieferwerk and the article, two roles of the invoice line (C4V-SRC-010); the customer dimension loads (`loadsFrom`) from the ERP's copy of the customer (a copy, not the leading system: C4V-SRC-003, an info) and from the warehouse system's table (C4V-SRC-003, -004, -005, below), so the lineage of its Branche cannot be decided (C4V-SRC-016); a daily revenue table `UMSATZ_TAG` per customer and plant without the invoice number (C4V-SRC-007; it holds the invoice, so `joinPaths` lists `UMSATZ` to it as a header join without a pair and without SQL text, on purpose: the golden example shows a join that is not derivable); no other finding (no C4V-SRC-002, -006, -008, -012, -013, -014, -015, -017, -018, -019 or -020) |
| `catalog/schemas/wms.c4v` | IT | The warehouse system's own schema `dbo` (no database container, so `dialect tsql`, no C4V-SRC-020) with a customer table `KUNDE` typed in by hand, keyed by a number of its own (`EMPFAENGER_ID`, no column for the customer's number): the warehouse neither leads the customer's contact data (the CRM does), consumes it nor receives it through an interface, so the copy is C4V-SRC-001; the ERP's customer dimension loads from it anyway, from a system without a say in the data (C4V-SRC-003), outside every interface (C4V-SRC-005) and without the key to match its rows (C4V-SRC-004) |
| `departments/geschaeftsfuehrung/` | Geschäftsführung | Top of the department hierarchy; the KPI (`measure`) **Nettoumsatz** with every statement (definition, aliases, unit, direction, target, caveat, question) and its data: `from` the invoice lines' net value, `aggregation sum`, `time` the header's date (the lines have none), its breakdowns and filter as field paths (`by` the customer's industry two hops through the line's header, the article and the currency, the net value's row-level unit; `where` the industry `not in "SO"`); the KPI **Gutschriftenquote**, a `formula` over Nettoumsatz and Vertrieb's Umsatz (`(umsatz - nettoumsatz) / umsatz * 100`, linked to data through its operands, so no C4V-KPI-002); the report (`report`) **Monatsbericht Geschäftsführung** with its tool, KPIs, recipients and rhythm |
| `departments/it/` | IT | IT department |
| `departments/vertrieb/` | Vertrieb | Roles, department-level `uses`, process **Order-to-Cash with BPMN** (`review_status "approved"`, Abgestimmt; spec 1.3), the archived process **Auftragsannahme per Fax** (`lifecycle "end_of_life"`, spec 1.3), the KPI **Umsatz** without a definition and data yet |
| `departments/einkauf/` | Einkauf | Local system + local manual interface (shadow IT), process **Procure-to-Pay without BPMN** (`review_status "in_review"`, In Abstimmung), a `manual` step; its step „Wareneingang buchen“ `calls` Logistik's process (spec 1.5) |
| `departments/konstruktion/` | Konstruktion | CAD/PLM users |
| `departments/produktion/` | Produktion | Local system, process **Plan-to-Produce** (`review_status "draft"`, Entwurf) using OT interfaces, the **Schichtbericht** built in that Excel file |
| `departments/logistik/` | Logistik | Warehouse and shipping roles (perform steps in other departments' processes); the KPI **Lagerbestand** over the periodic snapshot (`from lagerbestand.menge`, `overTime last`), its `time` the snapshot's only date field; the process **Ware annehmen und einlagern**, which describes the goods receipt step of Procure-to-Pay in full (used by that step, spec 1.5) and names no stage; two documents (spec 1.6), a work instruction for its step „Lieferung annehmen“ and a test case for the whole process, their texts in `anleitungen/` and `testfaelle/` |

## Expected diagnostics

The engine's golden test asserts **exactly** this list: 0 errors, 17 warnings, 13 infos. Each
finding is intentional and demonstrates an analysis. Every `.c4v` and `.bpmn` file sits in the
layout and the one BPMN file is named by `o2c`, so neither C4V-FILE-006 nor C4V-PR-008 appears
(this README is ignored without a finding). The systems' well-known properties are well-formed
and no end-of-life system is in use, so none of C4V-VAL-005 to C4V-VAL-007 appears. The archived
process Auftragsannahme per Fax leaves the value-stream findings, and no active process
`triggers` it, so neither C4V-VS-004 nor C4V-VS-009 appears. Logistik's process Ware annehmen und
einlagern is a core process on no value stream, but Procure-to-Pay, which has a stage, calls it:
no C4V-VS-006. That one call leads back to no process and names no archived one, so neither
C4V-PR-010 nor C4V-PR-011 appears, and since that process has a work instruction, Procure-to-Pay
gets no C4V-DOC-006. Vertrieb and Produktion have no work instruction of their own and would get no
C4V-DOC-006 by default; `c4visual.json` says `"always"` (spec 1.7), so that the example shows the finding and
the setting. Each of the three documents has its text, no `.md` file below `departments/` or
`catalog/` is left without a document, and each described step exists, so none of C4V-DOC-001 to
C4V-DOC-005 appears. The two
date-relative findings (C4V-VAL-008, C4V-VAL-009) are not part of a compile; `validate` adds them
for its reference date, and the example's dates trigger none before 2028-12-31 (the EDI
converter's notice period).

| Severity | Code | Target | Why it is there |
|---|---|---|---|
| warning | C4V-PR-003 | `process:o2c`, `Task_Angebot` (crm) → `Task_Auftrag` (erp), data `angebot` | Medienbruch: quotes are re-typed from the CRM into the ERP |
| warning | C4V-MD-003 | `data:kunde` → consumer `webshop` | Webshop customer data is maintained by hand; no interface carries it |
| warning | C4V-OT-001 | `interface:sps_erp_direkt` (`sps_montage`, level 1 → `erp`, level 4) | Legacy PLC writes straight into the ERP database, bypassing the MES |
| warning | C4V-LOC-001 | `element:einkauf.lieferantenbewertung` | Shadow IT: supplier rating in Excel |
| warning | C4V-LOC-001 | `interface:einkauf.erp_bewertung` | Undocumented export into that Excel file |
| warning | C4V-LOC-001 | `element:produktion.schichtplan` | Shadow IT: shift planning in Excel |
| warning | C4V-DOC-006 | `process:o2c` | Order-to-Cash is on a stage of the value stream and has no work instruction (spec 1.6) |
| warning | C4V-DOC-006 | `process:plan_to_produce` | Nor has Plan-to-Produce |
| warning | C4V-KPI-001 | `measure:umsatz` | Vertrieb's KPI "Umsatz" has no definition (`description`) yet |
| warning | C4V-KPI-008 | `measure:nettoumsatz` | Two KPIs called "Umsatz": Geschäftsführung's Nettoumsatz (its alias) beside Vertrieb's Umsatz |
| warning | C4V-KPI-008 | `measure:umsatz` | The same pair, reported at Vertrieb's measure |
| warning | C4V-SRC-001 | `schema:wms_dbo.kunde` | The warehouse system stores the customer's contact data (`kunde.kontakt`, the key group) that it neither leads (the CRM does), consumes nor receives through an interface: a copy against the Datenhoheit |
| warning | C4V-SRC-003 | `schema:erp_report.dim_kunde` | The ERP's customer dimension loads the customer's contact data from the warehouse system's own table: the warehouse neither leads it (the CRM does) nor receives it through an interface |
| warning | C4V-SRC-004 | `schema:erp_report.dim_kunde` | The customer dimension loads from two tables, and the warehouse system's has no column for the customer's number (`kunde.nummer`): its rows cannot be matched to the ERP's |
| warning | C4V-SRC-005 | `schema:erp_report.dim_kunde` | The load from the warehouse system's table into the ERP runs outside every interface: none from the warehouse to the ERP carries the customer's data |
| warning | C4V-SRC-011 | `schema:erp_report.bestand` | The fact table `BESTAND` has no column for the Stichtag, the `time` of Logistik's Lagerbestand (only the date key `STICHTAG_KEY`, which maps a role) |
| warning | C4V-SRC-016 | `schema:erp_report.dim_kunde.branche` | The dimension's Branche can come from the ERP's copy or from the warehouse system's table: neither is the CRM's, both hold the customer, so its lineage cannot be decided |
| info | C4V-IF-002 | `interface:erp_webshop_preise` | Monthly manual Excel export of prices to the webshop |
| info | C4V-IF-002 | `interface:einkauf.erp_bewertung` | Manual export (same interface as above) |
| info | C4V-CAP-001 | `capability:qualitaetspruefung` | No system supports quality inspection (paper-based) |
| info | C4V-KPI-002 | `measure:umsatz` | Vertrieb's KPI "Umsatz" is linked to no data (no `from`, no `formula`) yet |
| info | C4V-KPI-010 | `report:schichtbericht` | Produktion's shift report runs on the local `schichtplan` (reporting in Excel) |
| info | C4V-SRC-009 | `data:rechnung` | Nettoumsatz breaks down by the invoice's currency, but the ERP's invoice header table has no column for it |
| info | C4V-SRC-009 | `data:rechnungsposition` | Nettoumsatz breaks down by the article, but the ERP's invoice line table has no column for it |
| info | C4V-SRC-003 | `schema:erp_report.dim_kunde` | The customer dimension also loads from the ERP's copy of the customer (`erp_dbo.kunde`): the ERP consumes and receives the contact data, so it is a copy, not the leading system |
| info | C4V-SRC-007 | `schema:erp_report.umsatz_tag` | The daily revenue table `UMSATZ_TAG` keeps no invoice number: aggregated above the invoice's grain |
| info | C4V-SRC-010 | `schema:erp_report.umsatz` | The fact table `UMSATZ` has no column for the invoice's Lieferwerk (`rechnung.werk`), so the plant cannot be joined |
| info | C4V-SRC-010 | `schema:erp_report.umsatz` | Nor for the line's article (`rechnungsposition.material`), so the material cannot be joined |
| info | C4V-VS-005 | `stage:auftragsabwicklung.versand` | The value stream's Versand stage has no process yet: the process map shows an empty column there |
| info | C4V-VS-010 | `process:o2c`, `Task_Angebot` (crm) on `stage:auftragsabwicklung.auftrag` | The value stream's target (spec 1.4) expects the ERP and the warehouse system on the Auftrag stage, but the quote is written in the CRM |

What the analyses should show:

- **Order-to-Cash journey:** CRM → ERP (Medienbruch) → ERP → WMS (via `erp_wms`) → carrier portal
  (`wms_spedition`) → ERP FiBu (`wms_erp`) → DMS (`erp_dms_belege`). Recording the CRM → ERP
  handover as a manual interface (`protocol manual`) documents it but keeps the Medienbruch.
- **Stammdaten map, Materialstamm:** PLM leads Konstruktionsdaten; the ERP leads Dispo, Einkauf and
  Vertrieb; MES, WMS and the webshop consume (the webshop only manually).
- **Betrieb und Portfolio:** ten cataloged systems, eight active, the webshop planned, the
  warehouse system (LVS) phasing out until 2029-12-31 (disposition `migrate`); nine state a
  yearly cost, 292,300 EUR in total. With a reference date of 2030-01-15 the date-relative
  findings are C4V-VAL-008 for the LVS (vendor support ended on 2029-12-31, Order-to-Cash still
  uses it) and C4V-VAL-009 for the ERP and the DMS (the last day to give notice has passed or is near).
- **Capability heatmap:** a gap at Qualitätsprüfung; Bestandsführung supported twice (ERP Einkauf
  and WMS). Coloured by the property `criticality`, graded by its declared order from niedrig
  (lightest) to hoch (strongest): niedrig (Dokumentenarchivierung), mittel (Ersatzteilverkauf,
  Bestandsführung), hoch (Auftragsabwicklung, Fertigungssteuerung and the gap Qualitätsprüfung),
  the other fourteen not set.

## Try it

Build the CLI once (a single file, `apps/cli/dist/c4visual.mjs`, Node 24+), then validate the
workspace from the repository root:

```sh
pnpm install
pnpm --filter @c4visual/cli build
node apps/cli/dist/c4visual.mjs validate examples/muster-fertigung --lang en
```

It prints exactly the thirty findings of the table above, one line each, and exits with code 0
(no errors). From 2028-12-31 on, the current date adds date-relative infos about the systems'
contracts and vendor support; `--today 2026-11-14` keeps the output as it is here:

```text
examples/muster-fertigung/catalog/capabilities.c4v:26:14  Info  C4V-CAP-001  No system or module supports the capability “qualitaetspruefung” (gap).
examples/muster-fertigung/catalog/interfaces.c4v:111:11  Info  C4V-IF-002  “erp_webshop_preise” is a manual interface: a person moves the data. Consider automating it.
examples/muster-fertigung/catalog/masterdata.c4v:58:12  Warning  C4V-MD-003  “webshop” consumes the master data “kunde”, but no interface delivers it.
…
examples/muster-fertigung/departments/vertrieb/vertrieb.c4v:41:10  Warning  C4V-PR-003  Manual handover (Medienbruch) in the process “o2c”: “angebot” passes from “crm” (step “Task_Angebot”) to “erp” (step “Task_Auftrag”), but no interface carries it. The data is handed over by hand.
examples/muster-fertigung/departments/vertrieb/vertrieb.c4v:71:11  Warning  C4V-KPI-001  The KPI “umsatz” has no definition: “description” is missing. Without an agreed definition everyone reads it differently.
examples/muster-fertigung/departments/vertrieb/vertrieb.c4v:71:11  Info  C4V-KPI-002  The KPI “umsatz” is linked to no data yet: no “from” names the field or the data it is computed from, and no “formula” the KPIs it is computed from.
examples/muster-fertigung/departments/vertrieb/vertrieb.c4v:71:11  Warning  C4V-KPI-008  The KPIs “umsatz” and “nettoumsatz” (department “geschaeftsfuehrung”) are both called “Umsatz”. Agree on one definition or tell the names apart.

0 errors, 17 warnings, 13 infos
```

Without `--lang` the output is German, the workspace's `defaultLocale`. More to try:

- `… validate examples/muster-fertigung --json`: the same findings as one JSON document.
- `… validate examples/muster-fertigung --max-warnings 0`: exit code 1 (CI gate).
- `… validate examples/muster-fertigung --today 2030-01-15`: three more infos, the
  date-relative findings named above.
- `… build examples/muster-fertigung --out model.json`: the compiled model as JSON.
- `… mcp examples/muster-fertigung`: the MCP tools over stdio, e.g. for Claude Desktop (no
  sign-in; the tools read this folder).
- `… init my-workspace`: a new, empty workspace that validates without findings.
