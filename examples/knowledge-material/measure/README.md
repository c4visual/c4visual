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
# after pnpm install, with Playwright's Chromium: three runs that together look at everything
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts --seed 1 --count 1000
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts --seed 2 --count 1000 --tagged
node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts --seed 3 --count 1000 --pages
```

`wrong` counts files with a value in another row or below another head, a missing text, two values in one sentence, or a table read down
one column and then the next. `--keep <folder>` writes these files. Two columns no further apart than two words, without a line, may become
one sentence: nobody sees them on paper either.
