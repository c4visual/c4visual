# Demo layer: Muster Antriebstechnik with history and a Soll scenario

The demo company of C4visual, Muster Antriebstechnik, is the workspace
[`../demo-company`](../demo-company/README.md) plus this layer: a predecessor state kept as a
snapshot and one Soll scenario. The demo company stays exactly as it is; this folder only
describes what is built on top of it. It sits outside any workspace layout (no `c4visual.json`, no
`catalog/` or `departments/`), so the compiler never reads it as a workspace. The golden test
fixture [`../muster-fertigung`](../muster-fertigung/README.md) is not part of the demo. All
companies, places, vendors and URLs are fictional.

| Ref | Content |
|---|---|
| `snapshot/ist-2026-q3` | The predecessor: Q3 2026, before the warehouse (LVS) handed shipping orders to the carrier portal |
| `main` | The demo company, unchanged |
| `scenario/soll-2027` | „ERP-Konsolidierung Montagewerk“: the assembly plant's own small ERP instance is retired, the plant plans and checks its assembly orders in the central ERP, and the test bench reports through its software; „Eigenes DWH“: the company's own reporting platform with its own DWH replaces the hosted BI service and the plant's Excel report, the reports, the DWH's loads and the reporting steps move there; the customer dimension stays behind; „Neues ERP“: Einkauf writes its purchase orders in a new ERP, so the instruction and the test case at that step have to be revised |

## Files

| Path | Content |
|---|---|
| `demo.json` | The manifest: the steps in order, with ref names, commit messages and the snapshot note |
| `predecessor.patch` | Unified diff on the demo company: the predecessor state |
| `scenario.patch` | Unified diff on the demo company: the scenario's overlay |
| `pictures/` | The pictures the company's documents name, see [below](#the-pictures) |
| `knowledge/` | The knowledge sources of the company's ERP, MES and CRM, see [below](#the-knowledge-sources) |
| `approvals.json` | The texts that come approved, see [below](#the-approvals) |
| `translations/en/` | The English texts of the demo company, see [below](#the-other-language) |
| `import/` | Excel/CSV samples for the import: `systeminventar.xlsx` (three sheets) and `systeme.csv` (`;`, Windows-1252), saved by Excel; [its README](import/README.md) lists what each row does |

## The manifest

`demo.json` has the workspace it builds on (`example`, relative to this folder: `../demo-company`) and the `steps`,
which a loader runs in order on an empty repository:

| `kind` | Fields | Effect |
|---|---|---|
| `commit` | `ref`, `patch` (optional), `message` | One commit onto `ref` with the demo company, `patch` applied when given. It writes the company's workspace files (`c4visual.json`, `*.c4v`, `*.bpmn` and the documents' texts, `*.md` below `catalog/` and `departments/<id>/`) whose content differs from the head of `ref` (all of them on an empty `main`) through the upload write path: an overlay, so it never deletes a file. The company's `README.md` is not committed, because a Markdown file in the root is no workspace file |
| `snapshot` | `name`, `ref`, `note` (optional) | Tags the head of `ref` as `snapshot/<name>`, with `note` as the tag message |
| `scenario` | `name`, `from` | Starts `scenario/<name>` at the head of `from` |

The steps: the predecessor onto `main` → `snapshot/ist-2026-q3` → the demo company onto `main`
→ `scenario/soll-2027` from `main` → the scenario overlay onto `scenario/soll-2027`. Names are
ref slugs (`RefSlug`); messages and the note are German, like a real customer's history
(in the English demo company they are English).

## The patches

Both patches are unified diffs (`git diff` output) of the demo company, with paths relative to its root
(`a/catalog/…`, `b/catalog/…`). They change existing files and may add new ones (`--- /dev/null`, one hunk
of added lines, for a path the company does not have); no deleted or renamed files, since an upload
overlays a branch and cannot delete. In an existing file a hunk is
found by its lines (context and removed lines), not by its line numbers, and must occur exactly
once in the file. So the company may change elsewhere, also in the same file, and the patches
still apply; a change inside a hunk's lines fails the demo-layer test until the patch is
regenerated.

`predecessor.patch`:

- removes the interface `wms_spedition` (LVS → Speditionsportal) and the `via wms_spedition` of
  the steps `Task_Versand` (`o2c`) and `Task_Spedition` (`auftragsversand`): in Q3 2026 shipping
  orders were still typed into the carrier portal by hand.

`scenario.patch`:

- „ERP-Konsolidierung Montagewerk“: on `main` the assembly plant runs its own small ERP instance
  `erp_montage` beside the central ERP. It receives the item master every night
  (`erp_montage_material`), but its assembly orders are typed again (the Medienbruch in `o2c`,
  C4V-PR-003, and the read without a source in `montage`, C4V-PR-005), and the test bench's PLC
  writes its results straight into its database (`pruefstand_erp_direkt`, C4V-OT-001). The
  scenario removes `erp_montage` and `erp_montage_material`, adds the site `montagewerk` to the
  central `erp`, and:
  - the step `Task_Fertigung` of `o2c` and `Task_Fehlteile` of `montage` run in `erp.pps`, and the
    roles of the plant use `erp.pps` instead of `erp_montage`;
  - `pruefstand_erp_direkt` gives way to `pruefstand_erp` (test bench software → ERP, REST,
    carrying `pruefprotokoll`);
  - the plant's spreadsheet report `montage.werksbericht` (Werksbericht.xlsx) is removed, the
    steps of `werksbericht_erstellen` run on the own DWH `bi_eigen`.
- „Eigenes DWH“: on `main` the BI platform `bi` is a hosted reporting
  service of an external provider under a contract that ends on 2027-09-30, with the provider's
  DWH `bi_mart` on its container `bi.dwh`. The scenario adds the company's own platform
  `bi_eigen` (planned, private cloud) with its container `dwh` (Microsoft SQL Server) and sets
  `bi` to `lifecycle "phase_out"` until 2027-09-30, disposition `retire`. It moves:
  - **the loads:** the new schema block `bi_eigen_mart` (in the existing
    `catalog/schemas/bi.c4v`, schema `mart` of `BIDW` on `bi_eigen.dwh`) rebuilds the seven
    fact tables (`FACT_SALES`, `FACT_ORDERS`, `FACT_PURCHASE_ORDERS`, `FACT_CONFIRMATIONS`,
    `FACT_STOCK`, `FACT_DELIVERIES`, `FACT_OPEN_ITEMS`) and the dimensions `DIM_CUSTOMER`,
    `DIM_MATERIAL`, `DIM_SUPPLIER`, `DIM_COMPANY`, `DIM_PLANT` and `DIM_DATE` with the same dbt
    models, loaded from the same ERP and CRM tables; `bi_mart` keeps only its customer dimension;
  - **the deliveries:** `erp_bi_eigen` (ERP → `bi_eigen`) carries everything `erp_bi` carried and
    replaces it, `crm_bi_eigen` (CRM → `bi_eigen`) carries the sales pipeline and the customers'
    contact group (`kunde.kontakt`) and replaces `crm_bi`, and `ma_bi_lead` goes to `bi_eigen`;
    the Kostenstelle and the Sachkonto name `bi_eigen` as their consumer, the Managementbericht
    (`bericht`) is created there;
  - **the reports and steps:** `monatsbericht` (Controlling) and `wochenbericht` (Vertrieb) run on
    `bi_eigen` (`system bi_eigen`), and so do the ten process steps that ran on `bi`, with
    `via erp_bi_eigen` and `via crm_bi_eigen` where they named `erp_bi` and `crm_bi`; the
    controllers use both platforms.

  The intended remainder stays on the old platform: `bi_mart.dim_kunde` (`DIM_CUSTOMER` with the
  customers' versions before the move), still loaded from the CRM without an agreed interface.
  „Vergleichen mit“ `main` shows the new system, schema and interfaces, the removed `erp_bi` and
  `crm_bi` (replaced by `erp_bi_eigen` and `crm_bi_eigen`), the twelve tables that left `bi_mart`,
  the changed `bi` and `ma_bi_lead`, the new consumers and origin of Kostenstelle, Sachkonto and
  the Managementbericht, and the reports' and steps' new tool; on `bi`'s „Was hängt an diesem
  System?“ every report, KPI, step, role, interface and DWH table is „im Szenario umgezogen“ but
  the customer dimension (`compareDependents`, `packages/engine/test/demo-layer.test.ts`).
- „Neues ERP“: Einkauf is the first department on a new ERP. The new file `catalog/erp-neu.c4v` adds the
  planned system `erp_neu` and its interface with today's ERP, `erp_neu_erp` (both ways: suppliers and
  material over, purchase orders back). The step `bestellen` of `p2p` runs in `erp_neu`, the role
  `einkaeufer` uses it, and Lieferantenstamm and Materialstamm name it as a consumer. Today's ERP and the
  step `freigabe` stay as they are, so „Betroffene Dokumente“ against `main` lists the instruction
  `bestellung_anlegen` and the test case `bestellung_testen` as „nicht überarbeitet“, and not
  `bestellung_freigeben`. The scenario holds **no revised text**: everybody can try the revision
  (`packages/engine/test/demo-document-marks.test.ts`, `apps/web/e2e/demo-case/`).

To change a patch, apply it to a copy of the demo company, edit the copy and diff again, for
example from a scratch folder:

```sh
cp -r <repo>/examples/demo-company base && rm base/README.md && cp -r base soll
(cd soll && git -c core.autocrlf=false apply <repo>/examples/demo-company-layer/scenario.patch)
# edit soll/…
git -c core.autocrlf=false diff --no-index base soll | sed -e 's#a/base/#a/#g' -e 's#a/soll/#a/#g' -e 's#b/soll/#b/#g' -e '/^index /d'   > <repo>/examples/demo-company-layer/scenario.patch
```

## The other language

The demo company exists in English, too (#1027). The German one is the source: files, ids, links, dates and figures are made once, there. `translations/en/` holds only words, and the server exchanges them
when it reads the layer, after the patches. So neither the patches nor the files exist twice.

| File | Content |
|---|---|
| `names.json` | The word list: departments, roles, systems, sites, vendors, and whatever stands in several pieces. An established word is decided here and used in all other lists |
| `catalog.json`, `departments.json`, `drawings.json`, `layer.json` | The other texts of `catalog/`, of `departments/`, the names in the `.bpmn` files, and the messages of `demo.json` |
| `kept.json` | What stays as it is, because it is no word of a language: `active`, `ERP`, a company's name |
| `documents/…`, `documents.json` | The documents as whole files, below the paths of the German ones, and the hash of the German file each was made from |
| `knowledge/` | The knowledge sources in English, see [below](#the-knowledge-sources) |
| `comments.json` | Comments of the `.c4v` files that are German, and the first line of each drawing's comment, line by line |
| `import/` | The import sample of the English company, made by `node scripts/demo-import-sample.mjs`; what each row does is the table of [the German one](import/README.md) |
| `pictures/`, `knowledge/` | The pictures of the documents and the knowledge sources, each with the file name of the German one. `node scripts/demo-pictures.mjs --language en` draws the pictures from `pictures/pictures.html` and corrects their addresses in the documents |
| `todo.json` | The pieces that are not translated yet: none for English. A new language starts with all of them. While there is one, nothing offers English; `[]` once all are. From the release after that on, a changed text here needs the public demo's step in the upgrade notes, as a changed German one does |

- **An entry is `"German text": "English text"`**, the whole text between the quotes. A description of several lines is one line here. The same German text is the same English one everywhere. Where a file needs another word, the entry says so:
  `"Wareneingang @departments/logistik/logistik.c4v"` is the role „Goods Receiving“, while the record is a „Goods receipt“.
- **Whoever changes a German text** runs `node scripts/demo-texts.mjs`: it names the text that has no English one and the entry nobody needs any more. For a document it says that the German one has changed; after the English one
  is up to date, `--seen <path>` notes that. `--list catalog` prints what a piece still lacks, and `--out <folder>` writes the English demo company for an editor.
- **Names of tables and columns stay German** (`RECHNUNGSKOPF`, `KUNDEN_NR`): they are the physical names of the company's database, and the data dictionary has the same ones.
- **What the translation must keep** (`apps/server/test/demo-texts.test.ts`): the figures of each text, the elements, links and findings of all three states. No German word is left. Nothing is invented: no new company, product or person.

## The pictures

Git holds no pictures ([ADR-0049](../../docs/adr/0049-documents-belong-to-processes-and-steps.md) §6), so
they lie here and not in the workspace. A load puts every `pictures/*.png` into the picture store before its
first commit. A text names a picture by the SHA-256 of the file, `![…](picture:<hash>)`.

They are drawn: `pictures/pictures.html` holds one `<figure>` per picture, with no real software, company or
person in it. After a change there, run `node scripts/demo-pictures.mjs`: it takes the pictures again and
corrects their addresses in the texts of the demo company. `apps/server/test/demo-pictures.test.ts` checks that
each text finds its pictures and that no picture is left over.

## The approvals

Four texts of departments come approved, so that the demo shows both: `kundenauftrag_anlegen`, `bestellung_freigeben`,
`lieferung_annehmen` and `endpruefung_am_pruefstand`. They read „Freigegeben von Einkauf (Beispielunternehmen)“: no person gave them
([ADR-0049](../../docs/adr/0049-documents-belong-to-processes-and-steps.md#update-2026-12-30-the-demo-company-brings-approvals-of-its-own)).
`approvals.json` names the document, its text and the department; only a load onto an empty repository stores them. The guide
`erp_fehlermeldungen` is approved by the admin who loads the demo, as every guide to a system an Expert brings in.

**`bestellung_anlegen` has to stay open:** the tour and `apps/web/e2e/demo-case/work-instructions.spec.ts` let the Key-User approve it.
Whoever moves a text or renames a department is told by `packages/engine/test/demo-layer.test.ts` and `apps/server/test/demo-approvals.test.ts`.

## Expected diagnostics

`packages/engine/test/demo-layer.test.ts` replays the manifest on the demo company and asserts
**exactly** these findings per ref (code, severity and target), cross-checked against the tables
and counts below, like the golden test. The company's four linked processes (`calls`, spec 1.5) and its
documents (spec 1.6) are the same on all three refs: neither patch touches them, and they add or resolve no
finding on any. The scenario changes the step two of the documents describe, which is a mark in the app and no finding.

### `snapshot/ist-2026-q3`

0 errors, 33 warnings, 25 infos: the same findings as `main`. The predecessor differs from `main` by
the interface `wms_spedition` only, which no finding is about; the physical schemas
(`catalog/schemas/`) are there already, with the same eight SRC findings (C4V-SRC-005 at
`schema:bi_mart.dim_kunde`, C4V-SRC-020 at `schema:crm_dbo`, the five C4V-SRC-003 and the
C4V-SRC-009 of the ERP's copies and the stock value).

### `main`

The demo company: exactly the expected diagnostics of
[its README](../demo-company/README.md#expected-diagnostics) (0 errors, 33 warnings, 25 infos).

### `scenario/soll-2027`

0 errors, 29 warnings, 25 infos. The scenario resolves these four findings of `main` and
introduces none; the other findings of `main` stay as they are, the two SRC findings of the
hosted service's DWH (C4V-SRC-005, C4V-SRC-020) and the stock value without a source column
(C4V-SRC-009) among them. The five C4V-SRC-003 infos move with their tables: the own DWH loads
the confirmations, the delivery notes and the material numbers from the same ERP copies, so each
is reported at the table of `bi_eigen_mart` instead of `bi_mart` (`fakt_rueckmeldung`,
`fakt_lieferung` three times, `dim_material`), with the same params. Its reporting step changes
no finding: `erp_bi_eigen` carries every fact the moved reports' KPIs are computed from (no
C4V-KPI-012), and Einkauf's Excel report (C4V-KPI-010) and the two „Umsatz“ (C4V-KPI-008) stay.
The own DWH adds no other SRC finding: `bi_eigen.dwh` has a technology (a dialect, no
C4V-SRC-020), `erp_bi_eigen` carries every record the facts hold, the materials and the suppliers
and `crm_bi_eigen` the customers (no C4V-SRC-005), and every fact table keeps its grain, every
role and its time column.
The new ERP adds no finding: `erp_neu_erp` carries what the step reads and writes (no C4V-PR-003), and it is a
consumer of the suppliers and the material (no C4V-PR-005).
The remainder `bi_mart.dim_kunde` keeps the demo's intended gap, C4V-SRC-005 with the same target and params.

| Severity | Code | Target | Why it goes |
|---|---|---|---|
| warning | C4V-LOC-001 | `element:montage.werksbericht` | The plant's spreadsheet report moves onto the own DWH |
| warning | C4V-OT-001 | `interface:pruefstand_erp_direkt` | The test bench reports through its software (`pruefstand_erp`) |
| warning | C4V-PR-003 | `process:o2c`, `Task_Auftrag` (erp) → `Task_Fertigung` (erp_montage), data `kundenauftrag` | The assembly order is planned in the central ERP, no handover between systems is left |
| warning | C4V-PR-005 | `process:montage`, `Task_Fehlteile` reads `fertigungsauftrag` in `erp_montage` | The missing parts are checked in `erp.pps`, where the assembly order is created |

## Who uses it

- The server's demo loader runs the manifest on an empty repository; the Docker
  image carries the example and this layer (`/app/demo/demo-company` and
  `/app/demo/demo-company-layer`).
- „Beispielunternehmen laden“ in an empty install and `pnpm demo`
  go through that loader.
- „Beispielunternehmen daneben laden“ in an install in use ([ADR-0035](../../docs/adr/0035-read-only-demo-refs.md)) runs the same manifest through the
  demo-refs loader (`apps/server/src/demo/load-demo-refs.ts`): the commits land on the read-only
  refs `demo/main`, `demo/ist-2026-q3` (the snapshot) and `demo/soll-2027` (the scenario), never
  on a company ref.
- The import samples in `import/` are not loaded: an Expert imports them by hand
  (`apps/server/test/import-sample.test.ts` and the E2E spec
  `apps/web/e2e/writes/spreadsheet-import.spec.ts` pin what they do).

## The knowledge sources

What others wrote about the ERP, the MES and the CRM ([ADR-0053](../../docs/adr/0053-knowledge-base-about-the-systems.md)), as finished pages and tables, so that the demo needs no knowledge container:

| File | System | Source | Content |
|---|---|---|---|
| `erp-wiki-en.json` | `erp` | „Beispiel ERP: Wiki des Herstellers (englisch)“ | 40 pages in six folders; each folder is a page too, 46 in all |
| `erp-wiki-de.json` | `erp` | „Beispiel ERP: Wiki des Herstellers (deutsch)“ | 10 pages in four folders; each folder is a page too, 14 in all |
| `erp-datenbank.json` | `erp` | „ERP-Datenbank“ | 300 tables with 3,062 columns |
| `mes-handbuch.json` | `mes` | „Beispiel MES: Bedienhandbuch“ | a PDF manual of 10 pages; page 9 is a scan, which no search finds |
| `crm-schulung.json` | `crm` | „Beispiel CRM: Schulungsunterlagen“ | 8 PowerPoint slides with their notes, one hidden, one only a picture |
| `pictures/` | | | The two pictures of the manual and the slides, named by their hash |

`node scripts/demo-knowledge.mjs` makes them from [the invented material](../knowledge-material/README.md); never edit them by hand (`scripts/demo-knowledge.test.mjs`). Each file holds the
system, what is said about the source, the basis of the copy (invented for the demo) and a yes for excerpts to an AI. The load brings them in after the company
(`apps/server/src/demo/demo-knowledge.ts`); the demo beside real data (`demo/*`) has none, and a public demo starts only with exactly these or none.
The manual and the slides are kept as the knowledge container would hand them out and take the way of an uploaded file, so an Expert finds them under „Diese Dateien bleiben“ and can replace the manual by
its next edition (`../knowledge-material/mes-manual-7.3/`).

The same command makes the English ones, under the same file names in `translations/en/knowledge/`: the wiki's German pages from their English counterparts in `erp-wiki-articles/`, the slides from `crm-basics-en.pptx`,
the manual from its English edition, and the dictionary's descriptions from `erp-dictionary/phrases-en.json`, phrase by phrase; its tables and columns keep their names. The test holds page against page: figures, codes, headings, steps
and rows. A phrase without an English one stops the command.

The company's guide „ERP: bekannte Fehlermeldungen“ and the English page on `EK-2140` answer the same question. The page on releasing suppliers says something else than the company does: the company's
own document counts.
