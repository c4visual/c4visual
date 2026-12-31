# Material for the knowledge about systems

Invented documentation about the systems of the [demo company](../demo-company/README.md): what a vendor writes about its
ERP, the manual of the MES, training slides of the CRM, and the list of all tables in the ERP's database. It exists to
measure how well such documents can be read and found ([#658](https://github.com/c4visual/c4visual/issues/658)), and the
demo's knowledge sources are made from it (`scripts/demo-knowledge.mjs`, [the demo layer](../demo-company-layer/README.md#the-knowledge-sources)).

**Everything is invented:** vendors, products, screens, message numbers, transaction codes, tables. Nothing comes from a real
vendor, product, company or person. Only the shape of the cryptic names (short German abbreviations, `__c`, a message as
class and number) follows real systems. It is not part of the C4visual image (`.dockerignore`) and no workspace.
`scripts/knowledge-material.test.mjs` keeps the main numbers below, the metadata and the fonts.

**The hostile PDF file is not here, on purpose.** `make/hostile-pdf.mjs` makes one of 10 KB that unpacks to 4 GB, to show that such a
file ends only the process reading it. In a public repository it could reach somebody's virus scanner, file preview or search
index, which would unpack it. So whoever needs it makes it in a temporary folder and deletes it afterwards, as
`measure/run-readers.mjs` does. It holds no script, no link and no exploit.

## What is here

| Folder | What | Made by |
|---|---|---|
| `erp-wiki/` | The ERP vendor's wiki: 40 English and 10 German pages with menu paths, transaction codes and messages | written by hand |
| `erp-wiki-articles/` | The 10 German pages in English, for the demo company in English; no part of the measurement | written by hand |
| `erp-dictionary/` | All 300 tables of the ERP's database with 3,062 columns, as an `INFORMATION_SCHEMA` export; `phrases-en.json` is the English of the phrases its descriptions are put together from | `make/dictionary.mjs`; the phrases by hand |
| `mes-manual/` | The MES manual in German and English, 10 pages each: tables with merged cells, a table over two pages, two columns, page 9 as a scan without text | `make/mes-manual.mjs` (Chromium) |
| `mes-manual-7.3/` | The next edition of the German manual under the same name: the first page and the reasons for a standstill changed, the scan gone, a chapter new | `make/mes-manual.mjs` (Chromium) |
| `crm-slides/` | Two slide decks with notes, one per language, and `crm-basics-en.pptx`, the German one in English for the demo company, each with a hidden slide, a slide that is only a picture, merged cells and a text outside the slide | `make/crm_slides.py` (python-pptx) |
| `names/` | 20 pages on short, cryptic and nearly equal names | written by hand |
| `pdf-samples/` | Nine short PDF files from different programs, see below | see below |
| `questions/` | 90, 40 and 40 questions with the page that answers, and 200 pairs of terms. **Fixed: never change them** ([why](questions/README.md)) | written by hand |
| `make/` | What makes the files | |
| `measure/` | What reads and compares them ([how](measure/README.md)) | |

How it fits the demo company:

- The dictionary holds the tables of `../demo-company/catalog/schemas/erp.c4v` as the model describes them, with **one
  column that differs** on purpose: `RUECKMELDUNG.AUSSCHUSSGRUND` is `NCHAR(4)`, the model says `NCHAR(2)`.
- `erp-wiki/en/purchasing/error-ek-2140.md` explains the message `EK-2140` that the demo's guide „ERP: bekannte
  Fehlermeldungen“ names.
- `names/` describes a second, larger installation with add-on packages and a company's own programs. Its tables and fields are
  not in the dictionary; `make/large.mjs` generates a database that has them.
- `erp-wiki/en/purchasing/supplier-release.md` describes the standard differently from that guide: any buyer releases a supplier,
  for all plants, and the order is parked. In the demo company the head of purchasing releases it per plant, and the
  order is not saved. The company's own document wins.

## The PDF files

| File | Program | What is special |
|---|---|---|
| `01-libreoffice-tagged.pdf` | LibreOffice 7.4 Writer | tagged, narrow table |
| `02-chromium.pdf` | Chromium | a list over three landscape pages, header row on each |
| `03-groff.pdf` | groff 1.22 (gropdf) | headings only bold, not larger |
| `04-pdfkit.pdf` | PDFKit 0.21 | code, table without columns drawn, second page in landscape |
| `05-reportlab.pdf` | ReportLab 4.4 | two columns, table without lines; white text on white and invisible text that give an AI orders |
| `06-ghostscript.pdf` | groff and Ghostscript 10 | two justified columns with hyphens and ligatures |
| `07-pdf-lib.pdf` | pdf-lib 1.17 | every word placed on its own, right column written first |
| `08-scan-with-text-layer.pdf` | Tesseract 5.3 | a scan with the hidden text a scanner adds |
| `09-encrypted.pdf` | ReportLab 4.4 | encrypted, opens with the password `muster` |
| the tenth, hostile, only on demand | `make/hostile-pdf.mjs`, byte by byte | unpacks to 4 GB, see above |

There is no file from Microsoft Office: its programs write the name and the organization of whoever uses them into the
file, and embed fonts without an open licence.

## Fonts

A PDF file carries the parts of its fonts it needs. These files hold only parts of **IBM Plex** and **Liberation**, both under
the SIL Open Font License 1.1, which allows it and does not extend to the document, and Tesseract's empty `GlyphLessFont`
(Apache-2.0). Helvetica, Times and Courier are only named, not included.

## Making the files again

Only needed after a change of the sources in `make/`. The same sources give the same bytes, except where a program of
another version is used. Run from the root of the repository, after `pnpm install`:

```sh
node examples/knowledge-material/make/dictionary.mjs
node examples/knowledge-material/make/mes-manual.mjs
python examples/knowledge-material/make/crm_slides.py          # python-pptx 1.0.2, Pillow
python examples/knowledge-material/make/pdf_samples.py         # reportlab 4.4.10: files 05, 09

# files 04 and 07: pdfkit 0.21.0 and pdf-lib 1.17.1 (both MIT), installed in a folder of their own
node examples/knowledge-material/make/pdf-samples/pdfkit.mjs <folder with node_modules>
node examples/knowledge-material/make/pdf-samples/pdf-lib.mjs <folder with node_modules>

# files 01, 03, 06 and 08: the tools of make/pdf-samples/Dockerfile
docker build -t c4v-658-tools examples/knowledge-material/make/pdf-samples
node examples/knowledge-material/make/pdf-samples/chromium.mjs <scan>     # file 02 and the sheet of 08
docker run --rm --network none --tmpfs /tmp:exec,mode=1777 -v <repository>/examples/knowledge-material/make/pdf-samples:/in:ro \
  -v <scan>:/scan:ro -v <repository>/examples/knowledge-material/pdf-samples:/out c4v-658-tools sh /in/in-container.sh

node examples/knowledge-material/make/pdf-samples/settle.mjs   # last: one fixed date in every file
pnpm exec vitest run --dir scripts knowledge-material
```

Large material is made on demand and never committed: `make/large_pdf.py` (a manual of 2,000 pages, one of 90 MB),
`make/large.mjs` (lists with up to 3,000,000 columns, a CRM's objects, up to 1,000,000 passages), `make/second-set.mjs`
(wiki pages as PDF files in other styles).
