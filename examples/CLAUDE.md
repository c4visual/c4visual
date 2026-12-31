# examples/

Reference workspaces. `muster-fertigung/` is the small reference workspace and the **golden
test fixture** for the engine (the CLI's `init --example`, the E2E upload). `demo-company/` is the
larger demo company people see: „Beispielunternehmen laden“, `pnpm demo`, the quick
start, the public demo and the guide and README screenshots load it: Muster Antriebstechnik,
20 departments, 79 processes, 22 BPMN files, two sites. `demo-company-layer/` is the demo layer on top of `demo-company/`:
a manifest, a predecessor patch for `snapshot/ist-2026-q3` and a scenario patch for
`scenario/soll-2027`; it is not a workspace. Its `import/` holds the import samples:
`systeminventar.xlsx` and `systeme.csv`, saved by Excel (binary, never edited as text), pinned by
`apps/server/test/import-sample.test.ts` and `apps/web/e2e/writes/spreadsheet-import.spec.ts`. `tutorial/` is the last state of
[docs/model/tutorial.md](../docs/model/tutorial.md): English content like the
tutorial (Expert docs are English), and `apps/cli/test/tutorial.test.ts` replays the
tutorial and compares the result file by file, so the tutorial and this folder change together.
`knowledge-material/` is no workspace but invented vendor documentation about the demo company's systems (wiki, PDF
manuals, slides, a dictionary of 300 tables) with 90 questions, for measuring readers and search (#658). It is not in the
image, and its `questions/` never change. Its hostile PDF is made on demand in
a temporary folder (`make/hostile-pdf.mjs`) and never committed ([README](knowledge-material/README.md)).
`skill-cases/` is no workspace either: what the cases of the ready-made skills lay over the demo company in a test installation, with a hidden instruction to an AI on
purpose ([README](skill-cases/README.md)). Not in the image, never loaded where people work.

## Rules

- Fictional company and vendors ("Beispiel ERP AG"). Never put real customer or personal data here.
  The demo company is invented from its brief and general knowledge only: every place,
  company, vendor, product, person and figure is fictional; never take names, data or wording from
  another source.
- Content (names, descriptions) is German, like a real customer workspace (`tutorial/`
  excepted). Comments that explain DSL features are English.
- **The demo company exists in English, too** (#1027), and German is its source: the lists in `demo-company-layer/translations/en/` hold the other texts, and the server exchanges them when it reads
  the layer. Whoever changes a German text of `demo-company/` or `demo.json` changes its entry as well: `node scripts/demo-texts.mjs` names what is missing or left over
  ([how](demo-company-layer/README.md#the-other-language)). A change of the German files makes every public demo start over with empty volumes, also one of a comment.
- The workspace must always compile with exactly the diagnostics listed under "Expected diagnostics"
  in its README. Changing the example or the rules means updating that list in the same change.
- Aim to use every construct of [docs/reference/language-specification.md](../docs/reference/language-specification.md) at least once. When
  adding a language feature, add it here.
- `c4visual init --example` (`apps/cli/src/example.ts`) bundles every file of
  `muster-fertigung/`, README included; a new file there ships with the CLI.
- BPMN files must open in bpmn.io / Camunda Modeler: valid BPMN 2.0 with diagram interchange (DI).
- Every catalog system of `muster-fertigung/` carries the well-known properties (spec §5), `criticality` in the words of the catalog's own scale. Their dates trigger no
  date-relative finding (C4V-VAL-008, C4V-VAL-009) before 2028-12-31: `c4visual validate` and the
  web app compute those for the current day, so a date that falls due changes what the README's
  "Try it", `apps/cli/test/bundle.test.ts` (the built CLI, the real clock) and the E2E suite
  see. The in-process tests fix the day (the CLI helper's `now`, `TEST_TODAY` of
  `apps/web/test/helpers.tsx`). When a date comes within a year, move it out in the same change
  as the README's "Betrieb und Portfolio" line.
- `demo-company/` compiles with exactly the expected diagnostics of its README (no error: the demo
  loads through the write gate), pinned by `packages/engine/test/demo-layer.test.ts`; its dates
  trigger no date-relative finding before 2029-10-02 but one on purpose: the BI platform's
  contract-end hint (C4V-VAL-009, `bi`'s twelve months' notice, due 2026-07-02 to 2027-09-30, the
  link of „Was hängt an diesem System?“; its README's "Try it" counts it). Its physical
  schemas (`catalog/schemas/`) exist on `main` only: the patches change them, and add none. Keep its BPMN
  files valid with DI, its KeyUser departments `vertrieb` and `einkauf` and the ids that
  `scripts/demo-proposals.json` names (the seeded proposals and interview), and
  `scenario.patch`'s hunks.
- The demo company's documents (spec 1.6) stand in `dokumente.c4v` files of their own, so no patch hunk meets them.
  Their pictures lie in `demo-company-layer/pictures/`, drawn from `pictures.html` by `node scripts/demo-pictures.mjs`,
  which also corrects the addresses in the texts (`apps/server/test/demo-pictures.test.ts`).
- Its knowledge sources lie in `demo-company-layer/knowledge/`, the English ones in `translations/en/knowledge/`, both made from `knowledge-material/` by `node scripts/demo-knowledge.mjs`: after a change of the wiki, the
  dictionary, the MES manual or the slides there, or of what the readers make of these two, run it again. A German article, slide or phrase of the dictionary has an English one there, too.
- The demo layer never changes the demo company. Its patches change existing files, may add new ones and
  find each hunk by its lines, so edits elsewhere keep them working; an edit inside a hunk's
  lines, or a rule change that moves a finding, means regenerating the patch or updating the
  expected diagnostics in the same change (`packages/engine/test/demo-layer.test.ts`; the
  layer's README says how).
- `knowledge-material/`: every binary file is made by a script there with open tools and open fonts and carries only
  invented names (`scripts/knowledge-material.test.mjs`); never one from an Office program. Its dictionary follows
  `demo-company/catalog/schemas/erp.c4v`: after a change there run `make/dictionary.mjs`.
- The import samples (`demo-company-layer/import/`) import onto the golden example (the E2E
  spec) and onto the demo's `main` and scenario with exactly the rows of their README; their
  column Werke stays empty, since the two workspaces have different sites. An example or scenario edit that changes a
  row's effect (a vendor, a description, the ids they name) updates that README and
  `apps/server/test/import-sample.test.ts` in the same change.
