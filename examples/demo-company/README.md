# Demo company: Muster Antriebstechnik GmbH

A fictional manufacturer of gearboxes, geared motors and servo drives in variant series, with
about 600 employees: configured to order from a modular system, made in series lots, Kanban for
standard parts and a spare-parts business. Two sites: the main plant „Stammwerk“ (sales,
engineering, gear cutting and parts manufacturing, central warehouse, shipping) and the assembly
plant „Montagewerk“ abroad, a second legal entity (final assembly, test bench, regional
shipping). It is what people see when they try C4visual: „Beispielunternehmen laden“,
`pnpm demo`, the quick start, the public demo and the screenshots of the guides and the README
load it, together with the demo layer [`../demo-company-layer`](../demo-company-layer/README.md)
(a snapshot and a Soll scenario). All companies, places, vendors, products, people and URLs are
fictional.

The small [`../muster-fertigung`](../muster-fertigung/README.md) stays the golden test
fixture of the engine; this workspace is the larger company of the demo: the whole lead-to-cash
chain from the first lead to the dunning letter, with the departments, systems and Medienbrüche a
company of this size has.

## At a glance

| What | Count |
|---|---|
| Departments | 20, along lead-to-cash (Marketing → Vertrieb → Angebotswesen → Auftragszentrum → Entwicklung und Konstruktion → Arbeitsvorbereitung → Einkauf → Verzahnung und Teilefertigung and Montage und Endprüfung → Qualität → Lager → Versand → Finanzen) plus Geschäftsführung, Produktion, Service, Controlling, Personal and IT |
| Roles | 55, about 510 people |
| Processes | 79: 22 with a BPMN file (the lead-to-cash core), 57 as DSL steps; their review status (`review_status`, spec 1.3): 41 approved, 14 in review, 14 drafts, 3 to rework, 7 without a status (Personal's and three more) |
| Systems | 39 catalog systems (the central ERP with five modules and the assembly plant's own small ERP, CRM, CPQ, PLM, CAD, E-CAD, MES, assembly control station, DNC, CAM, LVS, QM, test bench, DMS, EDI, webshop, service management, BI, HR, payroll, time recording, …) and 9 local tools (shadow IT) |
| Shop floor | 3 OT zones, 15 assets (gear cutting and grinding machines, hardening furnace, PLCs, press-fit robot, AGV, terminals, gateway, test bench SCADA) |
| Interfaces | 95 (5 of them local), 6 manual |
| Stammdaten | 15 master data objects (one local), 40 transaction data; fields on Kunde, Material and Lieferant and on 12 Order-to-Cash and Procure-to-Pay records (4 headers with their lines, 2 periodic snapshots) |
| Kennzahlen | 19 KPIs (14 of Controlling, Vertrieb's „Umsatz“, 3 of Einkauf, 1 of Service), 18 of them linked to data, 15 traced to a source column; 3 reports, the „Monatsbericht Geschäftsführung“ with 12 KPIs |
| Value streams | 2 (spec 1.3): the Maschinenauftrag (8 stages from Anfrage to Faktura, the new business) and the Aftermarket-Auftrag (6 stages from Meldung to Faktura: spare parts, exchange drives, service); all 29 core processes on a stage, shipping and invoicing on both, follow-ups along both chains across departments and sub-departments, the end-to-end overviews `o2c` and `p2p` distinguish their component processes from follow-ups, two deliberate hand-off hints |
| Linked processes | 4 steps that call the process describing them in full (`calls`, spec 1.5): three across departments, one inside Arbeitsvorbereitung; `wareneingang` has two callers |
| Capabilities | 37 leaf capabilities under 7 areas, two gaps |
| Datenquellen | 3 physical schemas (spec 1.2): the ERP's document and master data tables (14), the CRM's accounts and the DWH of the hosted BI service (7 fact tables, 6 dimensions), 28 tables in all |

## Layout

| Path | Owner | Content |
|---|---|---|
| `c4visual.json` | IT | DSL version, default locale |
| `catalog/organization.c4v` | IT | Company, the two legal entities (GmbH and s.r.o.) and the two sites, each with its `code` (company code, plant code) |
| `catalog/actors.c4v` | IT | Interessent, Kunde, Lieferant, Lohnfertiger, Spediteur, Zollbehörde, Hausbank, Bewerber/in |
| `catalog/systems.c4v` | IT | The catalog systems with the well-known properties (spec §5); the ERP with modules, containers and a component; the assembly plant's own ERP |
| `catalog/interfaces.c4v` | IT | Interfaces by area: REST, file, DB, EDI (two hops and a middleware), bidirectional CAD↔PLM and E-CAD↔PLM, one manual Excel export |
| `catalog/masterdata.c4v` | IT | Stammdaten with attribute groups (Material, Stückliste, Kunde, Mitarbeiter) and implicit groups, transaction data along lead-to-cash; fields (spec 1.1) with types, keys, code lists, references and units, headers and lines, periodic snapshots |
| `catalog/value-streams.c4v` | IT | The two value streams (spec 1.3), the Maschinenauftrag and the Aftermarket-Auftrag, with their stages in order; the departments place their core processes on them (`stage`) and name their follow-ups (`triggers`) |
| `catalog/capabilities.c4v` | IT | Seven L1 capabilities with L2 children, two gaps, `criticality` with its declared order |
| `catalog/ot.c4v` | IT | OT zones of the Stammwerk, the Montagewerk and its test benches, assets and shop-floor interfaces |
| `catalog/schemas/*.c4v` | IT | The physical schemas (spec 1.2): `erp.c4v` (`erp_dbo` on `erp.db`, the ERP's tables), `crm.c4v` (`crm_dbo` on the CRM, no dialect), `bi.c4v` (`bi_mart` on `bi.dwh`, the hosted service's DWH with its facts and dimensions) |
| `departments/<id>/<id>.c4v` | the department | Roles with head counts, `uses`, local elements, processes |
| `departments/<id>/kennzahlen.c4v` | the department | KPIs and reports (spec 1.1) of Controlling, Vertrieb, Einkauf and Service, in a contribution block |
| `departments/<id>/processes/*.bpmn` | the department | The BPMN 2.0 files of the department's processes (lanes per role, gateways, message and timer starts) |

Processes span departments and sites: a lane or step names another department's role
(`artikel_anlegen` has eight roles from seven departments, `o2c` six lanes from Vertrieb in the
Stammwerk to the Montagewerk and Versand).

Order-to-Cash covers order entry through invoicing. Procure-to-Pay covers requisition through
supplier invoice posting. The exchange-drive order hands off to spare-parts fulfilment, which
includes shipping and invoicing. After either customer invoice, dunning follows if payment is overdue.

Four steps are described in full by a process of their own, which they name with `calls` (spec 1.5,
[ADR-0048](../../docs/adr/0048-a-step-calls-a-process.md)):

| Step | Calls | Why |
|---|---|---|
| `wareneingang` (Lager), `pruefung` „Ware prüfen lassen“ | `wareneingangspruefung` (Qualität) | Another department inspects the goods; the warehouse only needs the result (`pruefbefund`) back |
| `p2p` (Einkauf), `wareneingang` „Wareneingang buchen“ | `wareneingang` (Lager) | The end-to-end overview names the goods receipt in one step |
| `lohnarbeit` (Arbeitsvorbereitung), `ruecklieferung` „Rücklieferung vereinnahmen“ | `wareneingang` (Lager) | The second caller: parts back from the subcontractor go through the same goods receipt |
| `artikel_anlegen` (Arbeitsvorbereitung), `Task_Arbeitsplan` „Arbeitsplan zuordnen“ | `arbeitsplan_anlegen` (the same department) | One task hides the longer procedure; its BPMN file draws it as a call activity |

The calling steps keep their own links, and the called processes stay as their departments wrote them.

## Expected diagnostics

`packages/engine/test/demo-layer.test.ts` asserts **exactly** this list on the demo's `main`:
0 errors, 60 warnings, 25 infos. Each finding is intentional. No finding blocks: the demo loads
through the write path's "no new errors" gate. No department has written work instructions yet, so each
of the twenty-nine processes on a stage of a value stream gets C4V-DOC-006 (spec 1.6). One date-relative finding is intentional too: the
hosted BI service's contract ends on 2027-09-30 with twelve months' notice, so from 2026-09-30
until it ends `c4visual validate` and Architektur › Überblick show its contract-end hint
(C4V-VAL-009), computed for the day, never in a compile (ADR-0009). The other systems' dates
trigger no date-relative finding (C4V-VAL-008, C4V-VAL-009) before 2029-12-30 (the marketing
automation's notice period).

| Severity | Code | Target | Why it is there |
|---|---|---|---|
| warning | C4V-PR-003 | `process:o2c`, `Task_Auftrag` (erp) → `Task_Fertigung` (erp_montage), data `kundenauftrag` | Medienbruch: the assembly order is typed again into the assembly plant's own ERP |
| warning | C4V-PR-003 | `process:lead_gewinnen`, `Task_Messe` (Messekontakte.xlsx) → `Task_Bewerten` (marketing automation), data `lead` | Trade-fair contacts reach the marketing automation through a manual CSV import |
| warning | C4V-PR-003 | `process:auftragsklaerung`, `Task_Liste` (Auftragsübergabe.xlsx) → `Task_Termine` (erp), data `kundenauftrag` | The Excel hand-over list between Vertrieb and Arbeitsvorbereitung is typed into the ERP |
| warning | C4V-PR-003 | `process:fertigung_planen`, `Task_Dispolauf` (erp) → `Task_Kapazitaet` (Kapazitätsplanung.xlsx), data `fertigungsauftrag` | Capacity is planned in Excel on a manual export |
| warning | C4V-PR-003 | `process:auftragsversand`, `Task_Packliste` (wms) → `Task_Ausfuhr` (zollsoftware), data `lieferschein` | Export documents are made in a separate tool; the packing list is typed again |
| warning | C4V-PR-003 | `process:ersatzteilauftrag`, `Task_Webshop` (webshop) → `Task_Erfassen` (erp), data `kundenauftrag` | Webshop orders are printed and typed into the ERP |
| warning | C4V-PR-003 | `process:preisliste_pflegen`, `pflegen` (erp) → `webshop` (webshop), data `preis` | The webshop's prices come from a monthly manual Excel export |
| warning | C4V-PR-005 | `process:montage`, `Task_Fehlteile` reads `fertigungsauftrag` in `erp_montage` | The assembly plant's ERP reads the assembly order, but no interface brings it from the central ERP |
| warning | C4V-MD-003 | `data:kunde` → consumer `webshop` | Webshop customers are keyed in a second time; no interface carries customer data |
| warning | C4V-MD-004 | `data:service.antriebsliste`, leading `service.ersatzteilanfragen` | Stammdaten kept in two places: the installed base again in an Access database |
| warning | C4V-LOC-002 | `data:service.antriebsliste` (looks like `antrieb`) | The same list under another name |
| warning | C4V-OT-001 | `interface:kmg_qms_direkt` (`kmg_01`, level 1 → `qms`, level 4) | The gear measuring machine writes into the QM system on the office network |
| warning | C4V-OT-001 | `interface:pruefstand_erp_direkt` (`sps_pruefstand`, level 1 → `erp_montage`, level 4) | The test bench's PLC writes its results straight into the assembly plant's ERP database |
| warning | C4V-DOC-006 | `process:aenderungswesen` | Konstruktionsänderung durchführen (Entwicklung und Konstruktion, stage Konstruktion) has no work instruction yet |
| warning | C4V-DOC-006 | `process:anfrage_klaeren` | Kundenanfrage erfassen und klären (Vertrieb, stage Anfrage) has no work instruction yet |
| warning | C4V-DOC-006 | `process:angebot_freigeben` | Angebot freigeben und versenden (Angebotswesen und Kalkulation, stage Angebot) has no work instruction yet |
| warning | C4V-DOC-006 | `process:angebot_kalkulieren` | Angebot konfigurieren und kalkulieren (Angebotswesen und Kalkulation, stage Angebot) has no work instruction yet |
| warning | C4V-DOC-006 | `process:auftrag_anlegen` | Kundenauftrag anlegen und bestätigen (Auftragszentrum, stage Auftrag) has no work instruction yet |
| warning | C4V-DOC-006 | `process:auftragsklaerung` | Auftragsklärung und Terminierung (Auftragszentrum, stage Auftrag) has no work instruction yet |
| warning | C4V-DOC-006 | `process:auftragsversand` | Getriebemotoren verpacken, verzollen und versenden (Versand und Export, stage Versand) has no work instruction yet |
| warning | C4V-DOC-006 | `process:austauschauftrag` | Austauschantriebe für die installierte Basis anbieten (Auftragszentrum, stage Angebot) has no work instruction yet |
| warning | C4V-DOC-006 | `process:beschaffung_komponenten` | Zukaufkomponenten beschaffen (Lager, Elektronik, Guss) (Einkauf, stage Beschaffung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:bestellvorschlaege` | Bestellvorschläge der Disposition bearbeiten (Einkauf, stage Beschaffung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:endpruefung` | Endprüfung am Prüfstand (Qualitätsmanagement, stage Fertigung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:ersatzteilauftrag` | Ersatzteilauftrag abwickeln (Service und Ersatzteile, stage Auftrag) has no work instruction yet |
| warning | C4V-DOC-006 | `process:faktura` | Ausgangsrechnung stellen (Auftragszentrum, stage Faktura) has no work instruction yet |
| warning | C4V-DOC-006 | `process:fernwartung` | Störung per Fernservice beheben (Service und Ersatzteile, stage Einsatz) has no work instruction yet |
| warning | C4V-DOC-006 | `process:fertigung_planen` | Fertigungsaufträge planen und freigeben (Arbeitsvorbereitung, stage Fertigung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:lead_gewinnen` | Leads aus Kampagnen und Messen gewinnen (Marketing, stage Anfrage) has no work instruction yet |
| warning | C4V-DOC-006 | `process:lead_qualifizieren` | Lead qualifizieren und Besuch planen (Vertrieb Außendienst, stage Anfrage) has no work instruction yet |
| warning | C4V-DOC-006 | `process:mahnwesen` | Zahlungseingang überwachen und mahnen (Finanzen, stage Faktura) has no work instruction yet |
| warning | C4V-DOC-006 | `process:materialbereitstellung` | Material für die Fertigung kommissionieren (Lager und Logistik, stage Fertigung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:montage` | Getriebemotoren montieren und prüfen (Montage und Endprüfung, stage Fertigung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:o2c` | Order-to-Cash (Vertrieb, stage Auftrag) has no work instruction yet |
| warning | C4V-DOC-006 | `process:p2p` | Procure-to-Pay (Einkauf, stage Beschaffung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:reklamation` | Kundenreklamation bearbeiten (8D) (Qualitätsmanagement, stage Meldung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:serviceeinsatz` | Serviceeinsatz planen (Service und Ersatzteile, stage Einsatz) has no work instruction yet |
| warning | C4V-DOC-006 | `process:teile_fertigen` | Verzahnte Teile fertigen und zurückmelden (Verzahnung und Teilefertigung, stage Fertigung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:variantenkonstruktion` | Neue Variante konstruieren und in den Baukasten aufnehmen (Entwicklung und Konstruktion, stage Konstruktion) has no work instruction yet |
| warning | C4V-DOC-006 | `process:verkaufschance` | Verkaufschance bearbeiten (Vertrieb Außendienst, stage Anfrage) has no work instruction yet |
| warning | C4V-DOC-006 | `process:wareneingang` | Wareneingang buchen und einlagern (Lager und Logistik, stage Beschaffung) has no work instruction yet |
| warning | C4V-DOC-006 | `process:wartung` | Wartung von Industriegetrieben beim Kunden durchführen (Service und Ersatzteile, stage Einsatz) has no work instruction yet |
| warning | C4V-LOC-001 | `element:marketing.messekontakte` | Shadow IT: trade-fair contacts in Excel |
| warning | C4V-LOC-001 | `interface:marketing.messe_import` | Its manual CSV import |
| warning | C4V-LOC-001 | `element:vertrieb.auftragsuebergabe` | Shadow IT: the order hand-over list |
| warning | C4V-LOC-001 | `interface:vertrieb.erp_auftragsliste` | Order data copied from the ERP into it |
| warning | C4V-LOC-001 | `element:arbeitsvorbereitung.kapazitaetsplanung` | Shadow IT: capacity planning in Excel |
| warning | C4V-LOC-001 | `interface:arbeitsvorbereitung.erp_kapazitaet` | The daily export of open production orders |
| warning | C4V-LOC-001 | `element:einkauf.lieferantenbewertung` | Shadow IT: supplier rating in Excel |
| warning | C4V-LOC-001 | `interface:einkauf.erp_bewertung` | Undocumented export into that Excel file |
| warning | C4V-LOC-001 | `element:teilefertigung.schichtplan` | Shadow IT: shift planning in Excel |
| warning | C4V-LOC-001 | `element:montage.werksbericht` | Shadow IT: the assembly plant's monthly report in Excel |
| warning | C4V-LOC-001 | `element:qualitaet.pruefmittelliste` | Shadow IT: calibration dates in Excel |
| warning | C4V-LOC-001 | `element:service.ersatzteilanfragen` | Shadow IT: an Access database for spare-part requests |
| warning | C4V-LOC-001 | `data:service.antriebsliste` | The local master data in it |
| warning | C4V-LOC-001 | `element:controlling.budgetplanung` | Shadow IT: budget planning in Excel |
| warning | C4V-LOC-001 | `interface:controlling.erp_budget` | The monthly export of actual costs |
| warning | C4V-KPI-008 | `measure:nettoumsatz` (alias „Umsatz“) ↔ `measure:umsatz` (Vertrieb) | Two „Umsatz“: Controlling's Nettoumsatz without intercompany and after credit notes, Vertrieb's with the intercompany invoices to the assembly plant and before credit notes |
| warning | C4V-KPI-008 | `measure:umsatz` ↔ `measure:nettoumsatz` (Controlling) | The same pair, reported at each of the two KPIs |
| warning | C4V-SRC-005 | `schema:bi_mart.dim_kunde` loads `crm_dbo.kunde` (group `kunde.kontakt`, CRM → BI) | The demo's intentional gap: the DWH's customer dimension loads from the CRM, but `crm_bi` carries the sales pipeline only, no customer data |
| info | C4V-IF-002 | `interface:erp_webshop_preise` | Monthly manual Excel export of prices to the webshop |
| info | C4V-IF-002 | `interface:marketing.messe_import` | Manual import (same interface as above) |
| info | C4V-IF-002 | `interface:vertrieb.erp_auftragsliste` | Manual copy (same interface as above) |
| info | C4V-IF-002 | `interface:arbeitsvorbereitung.erp_kapazitaet` | Manual export (same interface as above) |
| info | C4V-IF-002 | `interface:einkauf.erp_bewertung` | Manual export (same interface as above) |
| info | C4V-IF-002 | `interface:controlling.erp_budget` | Manual export (same interface as above) |
| info | C4V-CAP-001 | `capability:qualitaetspruefung` | No system supports quality inspection (inspection plans in a text template) |
| info | C4V-CAP-001 | `capability:instandhaltung` | No system supports maintenance of the machines |
| info | C4V-KPI-010 | `report:lieferantenbericht` on `einkauf.lieferantenbewertung` | Einkauf builds its supplier report in its own workbook (Lieferantenbewertung.xlsx) |
| info | C4V-KPI-002 | `measure:kundenzufriedenheit` | Service's NPS has a definition, but its survey data is not modelled yet |
| info | C4V-SRC-020 | `schema:crm_dbo` | The SaaS CRM has no container with a technology and no `dialect`: MCP and the context pack give the join pairs of its tables, no SQL text |
| info | C4V-SRC-003 | `schema:bi_mart.fakt_rueckmeldung` | The DWH loads the confirmations from the ERP (`RUECKMELDUNG`), which receives them from the MES and the assembly control station: a copy, but the one place both plants' confirmations meet |
| info | C4V-SRC-003 | `schema:bi_mart.fakt_lieferung` | The delivery notes come from the ERP's `LIEFERSCHEINKOPF`, a copy of the LVS's records (`wms_erp`) |
| info | C4V-SRC-003 | `schema:bi_mart.fakt_lieferung` | The same load from `LIEFERSCHEINPOS`, for the delivery note its header key names |
| info | C4V-SRC-003 | `schema:bi_mart.fakt_lieferung` | The same load from `LIEFERSCHEINPOS`, for the delivery note lines |
| info | C4V-SRC-003 | `schema:bi_mart.dim_material` | The material dimension loads the material numbers from the ERP's `MATERIAL`, which receives them from the PLM that leads them |
| info | C4V-SRC-009 | `data:lagerbestand` | Bestandswert uses `lagerbestand.wert`, but the ERP's month-end stock (`BESTAND_MONATSENDE`) has quantities only: the hosted service values the stock in its DWH |
| info | C4V-VS-004 | `process:angebot_kalkulieren` | Maschinenauftrag: Einkauf's „Zukaufkomponenten beschaffen“ reads the supplier inquiries (`lieferantenanfrage`) the quotation calculation writes, but no follow-up leads from the order into Einkauf |
| info | C4V-VS-004 | `process:reklamation` | Aftermarket-Auftrag: Service's „Serviceeinsatz planen“ reads the service order (`serviceauftrag`) the 8D complaint writes, but the complaint names only the exchange drive as its follow-up |
| info | C4V-VS-010 | `process:lead_gewinnen`, `Task_Messe` on `stage:maschinenauftrag.anfrage` | The Maschinenauftrag's target avoids spreadsheets: the trade-fair contacts are kept in Messekontakte.xlsx |
| info | C4V-VS-010 | `process:auftrag_anlegen`, `Task_Projekt` on `stage:maschinenauftrag.auftrag` | The Auftrag stage expects ERP, CRM, CPQ, PLM and LVS: the project schedule runs in the separate project planning tool |
| info | C4V-VS-010 | `process:auftragsklaerung`, `Task_Freigabe` on `stage:maschinenauftrag.auftrag` | The same tool, for the release of the clarified order |
| info | C4V-VS-010 | `process:auftragsklaerung`, `Task_Liste` on `stage:maschinenauftrag.auftrag` | The Excel hand-over list (Auftragsübergabe.xlsx), a spreadsheet the target avoids |
| info | C4V-VS-010 | `process:fertigung_planen`, `Task_Kapazitaet` on `stage:maschinenauftrag.fertigung` | Capacity planning in Excel (Kapazitätsplanung.xlsx), a spreadsheet the target avoids |
| info | C4V-VS-010 | `process:teile_fertigen`, `Task_Schicht` on `stage:maschinenauftrag.fertigung` | The shift plan in Excel (Schichtplan.xlsx), a spreadsheet the target avoids |

By type: 7 Medienbrüche (C4V-PR-003) and one read without a source (C4V-PR-005), 15 local
elements awaiting review in 9 departments (C4V-LOC-001) and one that looks like a catalog element
(C4V-LOC-002), 6 manual interfaces (C4V-IF-002), Stammdaten findings (C4V-MD-003, C4V-MD-004),
two direct OT accesses (C4V-OT-001), two capability gaps (C4V-CAP-001), and the three KPI
findings: one KPI name in two departments (C4V-KPI-008, at each), a report built in Excel
(C4V-KPI-010) and a KPI without data (C4V-KPI-002). The fields, the headers and lines and the
reports' interfaces are complete, so no other KPI or data rule (C4V-MD-006 to C4V-MD-010, C4V-KPI-001,
-003 to -007, -009, -011 to -014) has a finding. The physical sources have eight (spec 1.2): the
customer dimension loaded without an agreed interface (C4V-SRC-005), the CRM's schema without a
dialect (C4V-SRC-020), five loads from the ERP's copies of data another system creates or leads
(C4V-SRC-003: the confirmations, the delivery notes and their lines, the material numbers) and
the stock value the ERP does not store (C4V-SRC-009); no other SRC rule (C4V-SRC-001, -002, -004,
-006 to -008, -010 to -019) has a finding. The value streams (spec 1.3) have two: the hand-off
hints (C4V-VS-004) the tour shows on the process map, one in each stream; every core process sits
on a stage and every stage holds a process, so no other VS rule (C4V-VS-001 to -003, -005 to -008)
has one. The Maschinenauftrag states its target (spec 1.4): CRM and ERP, no spreadsheets, each
stage with the systems it needs. Six steps miss it (C4V-VS-010): four Excel files the target
avoids and two steps in the separate project planning tool; the Aftermarket-Auftrag states no
target, so it has none. The four linked processes (spec 1.5) form no loop (C4V-PR-010) and none
calls an archived process (C4V-PR-011); without the calls the findings are the same.

## KPIs, reports and the data model

Controlling's „Monatsbericht Geschäftsführung“ (`departments/controlling/kennzahlen.c4v`) shows
twelve lead-to-cash KPIs every month on the BI platform: Auftragseingang, Nettoumsatz,
Deckungsbeitrag, Liefertreue, Forderungslaufzeit (DSO), Offene Forderungen, Bestandswert,
Bestandsreichweite, Ausschussquote, Einkauf's Bestellvolumen and Lieferverzug, and Service's
Kundenzufriedenheit. Each KPI has a definition; the ones with data name the field they aggregate,
their time field, breakdowns as field paths and filters over code lists:

- **Sums, counts, an average and distinct values:** Auftragseingang sums the order lines'
  Nettowert by the header's Auftragsdatum, Nettoumsatz the invoice lines' Nettowert without
  intercompany (`where rechnung.art not in "IC"`), Lieferverzug averages the goods receipts' delay,
  Aktive Lieferanten counts distinct suppliers, the delivery KPIs count delivery lines.
- **Snapshots:** Bestandswert and Offene Forderungen sum periodic snapshots (`lagerbestand`,
  `offene_posten`) with `overTime last`: semi-additive, never summed over months.
- **Formulas:** Deckungsbeitrag (`nettoumsatz - herstellkosten`), Liefertreue, DSO,
  Bestandsreichweite and Ausschussquote (`ausschussmenge / (gutmenge + ausschussmenge) * 100`)
  are computed from other KPIs: non-additive.
- **Woher kommt die Zahl:** Nettoumsatz comes from `rechnungsposition.nettowert`, created in
  `erp.vertrieb` by the invoicing steps (`faktura`, `o2c`, `gutschrift`, …), and the
  Monatsbericht shows it; down to the column below ([Sources](#sources-and-the-hosted-services-dwh)).
- **The BI platform** (`bi`) is a hosted reporting service of an external provider under a
  managed-service contract that ends on 2027-09-30 with twelve months' notice
  (`hosting "external_provider"`, `contract_end`, `notice_period_months`, disposition `migrate`);
  the rest of the reporting lives in spreadsheets (the budget, the supplier rating, the assembly
  plant's Werksbericht). The scenario `soll-2027` builds the company's own DWH `bi_eigen` and
  moves the reports, the DWH's loads and the reporting steps there, and leaves the customer
  dimension behind ([the demo layer](../demo-company-layer/README.md)).

Every measure projects onto the MetricFlow shape of ADR-0040 §8 but Kundenzufriedenheit, which has
no data yet (`packages/engine/test/demo-layer.test.ts`).

### The bus matrix

The facts (transaction data with fields) × the dimensions they reach many-to-one, each cell the
roles (field paths from the fact); a line reaches the dimensions of its header, and
`kunde.zentrale` (Konzernzentrale) is the customers' parent-child hierarchy. The demo-layer test
asserts exactly this table against the derived business model.

| Fact | Kundenstamm (`data:kunde`) | Materialstamm (`data:material`) | Lieferantenstamm (`data:lieferant`) | Werk (`site`) | Gesellschaft (`legalEntity`) |
|---|---|---|---|---|---|
| `data:bestellposition` |  | `bestellposition.material` | `bestellung.lieferant` | `bestellung.werk` |  |
| `data:bestellung` |  |  | `bestellung.lieferant` | `bestellung.werk` |  |
| `data:kundenauftrag` | `kundenauftrag.auftraggeber`, `kundenauftrag.auftraggeber -> zentrale` |  |  | `kundenauftrag.werk` |  |
| `data:kundenauftragsposition` | `kundenauftrag.auftraggeber`, `kundenauftrag.auftraggeber -> zentrale` | `kundenauftragsposition.material` |  | `kundenauftrag.werk` |  |
| `data:lagerbestand` |  | `lagerbestand.material` |  | `lagerbestand.werk` |  |
| `data:lieferschein` |  |  |  | `lieferschein.werk` |  |
| `data:lieferscheinposition` |  | `lieferscheinposition.material` |  | `lieferschein.werk` |  |
| `data:offene_posten` | `offene_posten.kunde`, `offene_posten.kunde -> zentrale` |  |  |  |  |
| `data:rechnung` | `rechnung.rechnungsempfaenger`, `rechnung.rechnungsempfaenger -> zentrale` |  |  |  | `rechnung.gesellschaft` |
| `data:rechnungsposition` | `rechnung.rechnungsempfaenger`, `rechnung.rechnungsempfaenger -> zentrale` | `rechnungsposition.material` |  |  | `rechnung.gesellschaft` |
| `data:rueckmeldung` |  | `rueckmeldung.material` |  | `rueckmeldung.werk` |  |
| `data:wareneingang` |  |  |  | `wareneingang.werk` |  |

The delivery note and the goods receipt reference the order they belong to (`lieferschein.auftrag`,
`wareneingang.bestellung`): a related fact, never a dimension. All five dimensions are
conformed: two facts or more reach each, and the system that creates each fact has its key.

## Sources and the hosted service's DWH

The demo's physical layer (spec 1.2, `catalog/schemas/`): where the KPIs' numbers
physically come from, and the data warehouse of the hosted BI service. The demo-layer test
asserts the storage, the lineage, the coverage and the joins below.

- **ERP (`erp_dbo`, schema `dbo` of `ERPDB` on `erp.db`, dialect `tsql`):** the document tables
  with a column for every field the KPIs use: `RECHNUNGSKOPF` and `RECHNUNGSPOS` (the invoices:
  `RECHNUNGSART` for the intercompany filter, `BUKRS` for the Gesellschaft, `NETTO`,
  `HERSTELLKOSTEN`), `AUFTRAGSKOPF` and `AUFTRAGSPOS` (the customer orders), `BESTELLKOPF` and
  `BESTELLPOS` (the purchase orders), `WARENEINGANG` (the goods receipts, without the delay),
  `RUECKMELDUNG` (the confirmations of both plants), `BESTAND_MONATSENDE` (the stock at each
  month's end, quantities only), `LIEFERSCHEINKOPF` and `LIEFERSCHEINPOS` (the delivery notes)
  and `OP_MONATSENDE` (the open items at each month's end); and the master data the dimensions
  load, `LIEFERANT` and `MATERIAL`. The plant columns (`WERK`) hold the sites' `code` (1000,
  3000). Its loads land in `BIDW.raw_erp`.
- **CRM (`crm_dbo`, on the SaaS CRM):** `ACCOUNT` holds the contact and sales data the CRM leads
  (number, name, industry, customer group, country). No container, no dialect: join pairs, no
  SQL text (C4V-SRC-020). Its loads land in `BIDW.raw_crm`.
- **The hosted service's DWH (`bi_mart`, schema `mart` of `BIDW` on the container `bi.dwh`,
  dialect `tsql`), each table with its dbt model:** seven fact tables at the grain of their
  records, each loaded from its ERP tables through `erp_bi` (nightly), with a column for every
  role and date: `FACT_SALES` (`fct_sales`, the invoice lines), `FACT_ORDERS` (`fct_orders`, the
  order lines), `FACT_PURCHASE_ORDERS` (`fct_purchase_orders`, the purchase order lines),
  `FACT_CONFIRMATIONS` (`fct_confirmations`), `FACT_STOCK` (`fct_stock`, a periodic snapshot whose
  `STOCK_VALUE` the DWH computes), `FACT_DELIVERIES` (`fct_deliveries`, the delivery note lines)
  and `FACT_OPEN_ITEMS` (`fct_open_items`, a periodic snapshot). The conformed dimensions:
  `DIM_CUSTOMER` (`dim_customer`), historized behind a surrogate key and loaded from the CRM
  without an agreed interface (C4V-SRC-005, the demo's one intended gap); `DIM_MATERIAL` (`dim_material`),
  historized by its business key and loaded from the ERP's `MATERIAL`; `DIM_SUPPLIER`
  (`dim_supplier`), loaded from the ERP's `LIEFERANT`; the org dimensions `DIM_COMPANY`
  (`dim_company`), keyed by the legal entities' `code` (0100, 0300), and `DIM_PLANT`
  (`dim_plant`), keyed by the sites' `code`; the date dimension `DIM_DATE` (`dim_date`,
  `kind date`). The org and date dimensions are kept by the provider (no `loadsFrom`).
- **Woher kommt die Zahl, down to the column:** Nettoumsatz → `RECHNUNGSPOS.NETTO` (ERP) →
  `FACT_SALES.NET_AMOUNT` (DWH), loaded from that column only; Auftragseingang →
  `AUFTRAGSPOS.NETTO` → `FACT_ORDERS.NET_AMOUNT`; Offene Forderungen →
  `OP_MONATSENDE.OFFEN_BETRAG` → `FACT_OPEN_ITEMS.OPEN_AMOUNT`.
- **Coverage:** 15 of the 19 KPIs reach a source column (`physical.coverage.sourced`), so the
  Monatsbericht's „Herkunft der Zahlen“ draws source tables → DWH → KPIs → report for 8 of its 12
  KPIs. Four stay untraced on purpose, so the gaps stay visible:
  - **Kundenzufriedenheit:** no data at all (C4V-KPI-002): the survey runs outside the landscape.
  - **Lieferverzug:** kept in a local Excel tool: Einkauf works out each receipt's delay in its
    workbook Lieferantenbewertung.xlsx, so the ERP's `WARENEINGANG` has no delay column.
  - **Bestandswert** and, through its formula, **Bestandsreichweite:** the ERP keeps stock
    quantities only; the hosted service values them in its DWH (`FACT_STOCK.STOCK_VALUE`, no
    source column, C4V-SRC-009).
- **The joins** (SQL Server): `CUSTOMER_KEY` to the customer's surrogate key (no validity
  condition), `MATERIAL_NO` by the business key valid at the fact's date (`INVOICE_DATE`,
  `ORDER_DATE`, `CONFIRMATION_DATE`, `SNAPSHOT_DATE`, `SHIP_DATE`; half-open, NULL-safe),
  `SUPPLIER_NO` by the supplier's business key, `COMPANY_CODE` and `PLANT` to the org codes,
  `FACT_SALES.DATE_KEY` to the date dimension's key and every other date column to its calendar date
  by value. The customers' Konzernzentrale has no column in the customer dimension, so that join is
  reported as not derivable. In the ERP each line table joins its header (`RECHNUNG_NR`,
  `AUFTRAG_NR`, `BESTELL_NR`, `LIEFERSCHEIN_NR`), and the document tables join `MATERIAL` and
  `LIEFERANT` by their numbers (`MATNR`, `LIEFERANT_NR`).

## What the analyses should show

- **Order-to-Cash journey:** CRM → CPQ (`crm_cpq_anfrage`) → ERP (`cpq_erp_angebot`) → PLM for a
  new variant (`erp_plm_auftrag`) → the assembly plant's ERP (Medienbruch) → LVS (`erp_wms`) →
  carrier portal (`wms_spedition`) → ERP (`wms_erp`) → DMS (`erp_dms_belege`), across six
  departments and both sites.
- **Linked processes:** the step „Ware prüfen lassen“ of „Wareneingang buchen und einlagern“ leads
  to Qualität's „Wareneingangsprüfung“; the goods receipt itself is used by `p2p` (Einkauf) and
  `lohnarbeit` (Arbeitsvorbereitung).
- **Stammdaten map, Materialstamm:** PLM leads Konstruktionsdaten; the ERP leads Dispo, Einkauf,
  Vertrieb and Außenhandel; MES, assembly control station, the assembly plant's ERP, LVS, CAM, the
  spare-part catalogue and the webshop consume (the webshop only manually).
- **Capability heatmap:** gaps at Qualitätsprüfung and Instandhaltung.
- **Process map coloured by „Status“:** most of the order chain is „Abgestimmt“; Marketing's
  processes are drafts, Service's are mostly still open (three „In Abstimmung“, one draft, one to
  rework), Außendienst's are mixed (one „Abgestimmt“, one „In Abstimmung“, one draft), the
  Liefermahnung,
  the Fehlteile and the Maschinenstörung need rework, and Personal's processes have no status.
- **Betrieb und Portfolio:** the LVS and the assembly control station phase out until 2030-12-31
  (disposition `migrate`), the assembly plant's ERP is to be migrated onto the central ERP, the
  e-invoice inbox is planned, and the hosted BI service is to be replaced before its contract
  ends (2027-09-30); its contract-end hint is due now (twelve months' notice, C4V-VAL-009).

## Try it

```sh
pnpm install
pnpm --filter @c4visual/cli build
node apps/cli/dist/c4visual.mjs validate examples/demo-company --lang en --today 2026-12-01
```

It prints the 85 findings of the table above, the BI platform's contract-end hint (C4V-VAL-009,
due from 2026-09-30) and `0 errors, 60 warnings, 26 infos`.
