# Import samples of the demo company

Spreadsheets an IT department of Muster Antriebstechnik might keep, for „Aus Tabelle übernehmen“
([ADR-0032](../../../docs/adr/0032-spreadsheet-import.md)). They import onto
the golden example and onto the demo's `main` and `scenario/soll-2027` alike: an Expert sees each
row's effect, takes them over as one commit or proposes them. All companies and vendors are
fictional.

For the demo company in **German**. The English one has the same rows with English names in `../translations/en/import/`
(`scripts/demo-import-sample.mjs`): these files would give its elements German names, and the row without an ID would find no system.

| File | Content | Saved by |
|---|---|---|
| `systeminventar.xlsx` | The sheets „Systeme“, „Schnittstellen“ and „Stammdaten“, headers as in the German template | Excel for Microsoft 365 (de-DE), „Excel-Arbeitsmappe“ |
| `systeme.csv` | The „Systeme“ sheet of the workbook | the same Excel, „CSV (Trennzeichen-getrennt)“: `;`, Windows-1252, CRLF |

The column Werke is empty in every row, so each row means the same on the golden example and on
the demo company, whose sites differ.

Keep the bytes as they are (`.gitattributes` marks them binary). Excel saved them through its COM
automation with personal information removed from the file properties
(`Workbook.RemovePersonalInformation`), as the import fixtures of `packages/import/test/fixtures/`.
To change a sample, edit the workbook in Excel, save it again (and the „Systeme“ sheet as CSV), and
update the tables below and the tests that pin them in the same change.

## What each row does

On `main` and on `scenario/soll-2027`, in the order the import applies the sheets (systems, then
Stammdaten, then interfaces). The rows of `systeme.csv` are those of „Systeme“.

### Systeme

| Row | ID | Name | Action | Why |
|---|---|---|---|---|
| 2 | `erp` | ERP | Unverändert | Every filled cell equals the model; the empty Beschreibung leaves ERP's description |
| 3 | `crm` | CRM | Ändern | Hersteller: Beispiel CRM GmbH → Beispiel CRM SE |
| 4 | `plm` | PLM | Unverändert | Only ID, name, category, owner and level filled, all as in the model |
| 5 | (none) | Lagerverwaltung (LVS) | Ändern | Matched by its name (`wms`); Hersteller: Beispiel LVS AG |
| 6 | `caq` | CAQ-System | Neu | A new catalog system (category `qms`) |
| 7 | `pmv` | Prüfmittelverwaltung | Neu | A new catalog system; its umlauts test the CSV's encoding |
| 8 | `etikettendruck` | Etikettendruck | Übersprungen | Spalte Verantwortlich: „versand“ is no department |

### Stammdaten

| Row | ID | Name | Action | Why |
|---|---|---|---|---|
| 2 | `lieferant` | Lieferantenstamm | Unverändert | Its implicit group: leading `erp`, consumer `dms`, Pflege `einkauf` |
| 3 | `pruefmerkmal` | Prüfmerkmal | Neu | Led by `caq`, a system of the same file; consumer `mes` |
| 4 | `arbeitsplan` | Arbeitsplan | Ändern | Adds the consumer `caq` (a list cell only adds) |

### Schnittstellen

| Row | ID | Name | Action | Why |
|---|---|---|---|---|
| 2 | `erp_mes_fa` | Fertigungsaufträge | Unverändert | Equal to the model; the empty Auslöser leaves the schedule |
| 3 | `erp_dms_belege` | Belegarchivierung | Ändern | Adds a description |
| 4 | `erp_caq_pruefauftrag` | Prüfaufträge | Neu | ERP → CAQ, carries `material` and `arbeitsplan` |
| 5 | `caq_mes_merkmale` | Prüfmerkmale | Neu | CAQ → MES, carries `pruefmerkmal` |
| 6 | `etikettendruck_wms` | Etikettendaten | Übersprungen | Spalte Quelle: „etikettendruck“ is unknown (its row was skipped) |

The workbook plans 12 operations in `catalog/systems.c4v`, `catalog/masterdata.c4v` and
`catalog/interfaces.c4v` and adds no error: two infos C4V-SYS-002 (no role, department or process
uses `caq` and `pmv` yet), and every interface the new Stammdaten need carries them, so no
C4V-MD-003. Importing either file again on the result plans nothing: every row is Unverändert but
the two skipped ones. `systeme.csv` alone plans the 6 operations of its rows.

## Who uses them

- `apps/server/test/import-sample.test.ts` pins the tables above on both refs, the plan's
  findings, the re-import and the CSV's encoding.
- The E2E spec `apps/web/e2e/writes/spreadsheet-import.spec.ts` imports them in the browser onto a
  scenario of its own.
