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

The image needs Node 24, in `/app/node_modules` the packages `unpdf` 3.1.0, `@llamaindex/liteparse` 2.26.0 and
`@llamaindex/liteparse-linux-x64-gnu` 2.26.0, and in `/tessdata` the language data `deu` and `eng` of Tesseract,
which only `liteparse-ocr` uses:

```sh
node examples/knowledge-material/measure/run-readers.mjs --out <folder> --image <image>             # who gets what right
node examples/knowledge-material/measure/run-readers.mjs --out <folder> --image <image> --memory 2g --parallel 1 --repeat 3 --quiet   # time and memory
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/read-slides.ts   # the slides
```

`--folder <folder>` reads other files, such as those of `make/second-set.mjs` (which writes what it expects beside them) or
`make/large_pdf.py`.
