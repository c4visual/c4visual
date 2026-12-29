# Measuring the readers

Scripts for the measurement of [#658](https://github.com/c4visual/c4visual/issues/658). They are no product code, and the
readers they compare are no dependency of this repository.

| File | What it does |
|---|---|
| `expected.mjs` | What should come out of each PDF file, taken from its source |
| `score.mjs` | Compares; the rules at its top stood before the first run |
| `read-pdf.mjs` | Reads one file with one reader, in a process of its own |
| `layout.mjs` | Turns the positioned text of `unpdf`, which knows no headings and tables, into Markdown. A trial |
| `guard.mjs` | The container's first process: starts the reading one, ends it after a time, reports time and memory |
| `run-readers.mjs` | Starts a fresh container for each file (read-only, no network, no privileges, 2 processors, no swap) |
| `read-slides.ts` | A reader for PowerPoint files on the building blocks of `packages/import`. A trial |
| `random-tables.ts` | Random tables and pages with a known truth, printed by a browser and read by our own PDF reader (#661) |

The image is built from the `Dockerfile` here, for the processor of the machine. The scripts need Node 24 and Docker, and no
`pnpm install`:

```sh
docker build -t c4v-658-reader examples/knowledge-material/measure
node examples/knowledge-material/measure/run-readers.mjs --out <folder>             # who gets what right
node examples/knowledge-material/measure/run-readers.mjs --out <folder> --memory 2g --parallel 1 --repeat 3 --quiet   # time and memory
```

On another processor add its `--platform`, such as `linux/arm64`. The reader `liteparse-ocr` also needs Tesseract's language data
`deu` and `eng` in the image, below `/tessdata`; the `Dockerfile` leaves them out.

```sh
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/read-slides.ts   # the slides, after pnpm install
```

`--folder <folder>` reads other files, such as those of `make/second-set.mjs` (which writes what it expects beside them) or
`make/large_pdf.py`.

```sh
# after pnpm install, with Playwright's Chromium: five runs that together look at everything
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts --seed 1 --count 1000
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts --seed 2 --count 1000 --tagged
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts --seed 3 --count 1000 --shape pages
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts --seed 4 --count 1000 --shape faults
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts --seed 5 --count 300 --shape parts
```

`wrong` counts files with a value in another row or below another head, a missing text, two values in one sentence, or a table read down
one column and then the next, or a value that vanished at the edge of a page. `marked` counts those that say themselves that their layout is uncertain (`layout-doubtful`):
`wrong` has to be 0, `marked` small. `--keep <folder>` writes these files. Two columns no further apart than two words, without a line, may become
one sentence: nobody sees them on paper either.

## Measuring the search

| File | What it does |
|---|---|
| `pages.ts` | Reads the material and the real pages, and cuts them into passages |
| `ask.ts` | Asks the questions with the word search of „Anleitungen“, as it is and with a rule for whole questions |
| `ask-bm25.ts` | The same with BM25, the textbook way of ranking by words. The lists of words that `ask-meaning.ts` joins |
| `write-passages.ts` | Writes passages and questions for `embed.mjs`, which runs without this repository |
| `embed.mjs` | Turns texts into vectors with a search model |
| `ask-meaning.ts` | Joins words and vectors in several ways and counts the right pages |
| `join.mjs` | Compares ways of joining several searches for one question: the question, its translation, the searches of an AI client |
| `time-words.ts`, `time-index.ts` | How long the word search takes in PostgreSQL, as a scan and with an index |

**The real pages** are cloned into one folder and never committed: `MicrosoftDocs/dynamics365smb-docs` (`50626bf4da`),
`MicrosoftDocs/dynamics365smb-devitpro-pb` (`a5b235b7e2`), `odoo/documentation` (`9b847d9bae`, with its German translation), and of
`SAP-docs` `btp-cloud-platform`, `btp-connectivity`, `btp-integration-suite`, `cloud-alm-setup-admin-guide`,
`s4hana-cloud-advanced-financial-closing`, `sap-artificial-intelligence`, `sap-datasphere` and `sapui5`. `<read>` is the output of
`run-readers.mjs`, which has the pages of the PDF manuals. **The model** is laid into `<models>/arctic-m/` as `model.onnx` and
`tokenizer.json` and mounted at `/models`; [ADR-0053](../../../docs/adr/0053-knowledge-base-about-the-systems.md) names it. The scripts that run in this repository
need `--import ./apps/server/src/resolve-hooks.ts`; the word forms come from a PostgreSQL that `time-words.ts` tells how to start.

```sh
node … measure/write-passages.ts <read> <pages> <vectors> --inside
node embed.mjs arctic-m passage <vectors>/passages.jsonl <vectors>/arctic-m.0.f32 --batch 1       # in a container, see below
node embed.mjs arctic-m question <vectors>/questions.jsonl <vectors>/arctic-m.questions.f32 --batch 1
node … measure/ask-bm25.ts <read> <pages> <words> --only=inside
node … measure/ask-meaning.ts <vectors> <words> <out> inside --short
```

`embed.mjs` needs `onnxruntime-node` 1.31.1 and `@huggingface/tokenizers` 0.3.0, installed in a folder outside this repository. Run it
in a `node:24-trixie-slim` container without network and **with `ORT_DISABLE_TELEMETRY=1`**: without the switch the library sends usage
data. The other two lists of questions take part with `--fresh` and `--questions=<file>`, and their vectors are called after the file
(`arctic-m.fresh.f32`, `arctic-m.last-questions.f32`). `join.mjs` wants a list of its own, which says at its top how. `--part 0/8` splits the hours of work; the parts are then called `arctic-m.0.f32` to `arctic-m.7.f32`.
