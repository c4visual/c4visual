# Architektur: the tables

*Decided by the maintainer; the look is built from approved parts
(docs/design/README.md, "Schnittstellen and Prozesse × Systeme"), what they show is in
docs/product/views.md ("Tables on Architektur").*

- **Tabs** (`ArchitectureTabs`): the `Segmented` control under the page header of the catalog
  page and of both tables, as `ReviewTabs`: each tab its own route at the same ref
  (`/r/$ref/e`, `/r/$ref/e/interfaces`, `/r/$ref/e/process-matrix`; static segments, so they win
  over `/r/$ref/e/$key`, whose keys always hold a colon). Every audience sees them; all three
  keep the sidebar's Architektur entry active. The fourth tab, „Datenquellen“, shows
  in Expert mode only: [datenquellen.md](datenquellen.md).
- **Both tables derive in `@c4visual/views`**, on the main thread from the compiled model of
  `useCompiled` (no layout, so no worker): `deriveInterfaceCatalog(model, diagnostics,
  collator.compare)` and `deriveProcessSystemMatrix(model, { stepSequences }, collator.compare)`,
  ordered by name in the page's language (`Intl.Collator`), then narrowed by
  `filterInterfaceCatalog` / `filterProcessSystemMatrix` with the URL's filters
  (`tables-search.ts`: zod schemas whose invalid values fall away; `interfacesSearch` keeps only
  the set params, so the URL has no empty ones). The route passes `search` and `onSearchChange`
  (`navigate({ search, replace: true })`), as the diagnostics route.
- **Schnittstellen** (`InterfacesPage`): the diagnostics list's panel. Header: h2, the count
  line of the shown rows ("20 Schnittstellen · 2 manuell", filtered "2 von 20 Schnittstellen ·
  2 manuell"). The header's Export menu downloads the shown table as a picture, CSV or Excel. Filter row: the search field (its own state, so typing never
  waits for the router; the URL follows and, when it changes elsewhere, sets the field;
  `maxLength` is `MAX_TEXT`, the 200 characters `InterfacesSearch.q` keeps, because a longer `q`
  falls away and would empty the field), "Von" and
  "Nach" (`FilterSelect`: the systems interfaces start and end at, a `<->` one in both), the
  department (the rows' owners), the checkboxes "Nur manuelle", "Nur mit Befunden", "Nur lokale"
  and "Filter zurücksetzen" while a filter is set. Rows `tr[data-interface=<key>]`; the cells'
  texts come from `table-texts.ts`, which the CSV uses too. A schedule trigger and the format
  ("Excel (XLSX)") may wrap, Art, the other triggers and Richtung stay on a line. Expert mode adds "DSL-Pfad" and "Quelle" (`SourceLink` to the
  declaration) and the finding codes as the chips' tooltip; both wrap after a dot or slash
  (`DotBreaks`, `SourceLink wrap`; „long ids wrapping after a dot“), so the Expert table
  fits a 1920px window („Quelle“ was cut off) and scrolls sideways in its panel only where
  the columns cannot fit (at 1280 the demo company's table needs 1601px; `min-w` 1400px, 1080px
  without the Expert columns). Without them the example needs 1133px in
  German and 1102px in English (measured in Chromium at 1440 × 900 with IBM Plex); the panel of a
  1440px window is 1153px wide, 1138px beside a 15px scroll bar and 1136px beside a 17px one, so
  the table fits with a few pixels to spare. A model with longer unbreakable names (an endpoint,
  a data name, a protocol) scrolls inside the panel, never the page.
- **Prozesse × Systeme** (`ProcessMatrixPage`): the Datenhoheitsmatrix's panel. Header: h2,
  "3 Prozesse · 5 Systeme", the department select; the header's Export menu downloads the shown picture/CSV/Excel. The hint is the footer
  line, under the scroller (`shrink-0`). The table (`border-separate`, so sticky cells keep their
  dividers) scrolls in the Datenhoheitsmatrix's scroller, which takes the room the window leaves
  ([matrices-fit-the-window.md](matrices-fit-the-window.md)): the page never scrolls,
  the header row (`MATRIX_THEAD`, columns sharing the full width, horizontal headings) and the first column
  (`MATRIX_FROZEN`) stay. „Zeilen: Prozesse | Systeme“ beside the select swaps the axes. With a
  row per process: rows `tr[data-row=<process key>]` under a department row
  `tr[data-department]`; cells `td[data-system=<key|none>]`; swapped, rows `tr[data-system]` and
  columns `th[data-row]`. A count is a
  `<Link>` to the journey with `search={{ system }}`, its `title` and `aria-label` the sentence
  "Procure-to-Pay · ERP: 3 Schritte (<Module>)". The column "ohne IT" shows only when a shown
  process has such steps.
- **The journey's `?system=`** (`features/process-journey/journey-search.ts`: `JourneySystem`,
  `NO_SYSTEM`, `parseJourneySystem`, `stepsOnSystem`): while no step and no item of the journey
  pane is chosen, the steps on that system are the highlighted ones (`BpmnView highlighted`; the
  step list of a process without BPMN marks them with `aria-current` and the selected step's
  2px accent border), the first of them is the step shown, and the journey pane selects the
  system's card. Choosing a step (also the one shown) or an item ends it. The step list now also
  marks the steps of a system or interface chosen in the journey pane, as the BPMN pane does.
- **CSV** (the Export menu's `downloadBlob`, `features/export/browser-export.ts`): `tableCsv` of `@c4visual/views` over the rows of
  `interfaceCsvRows` / `processMatrixCsvRows`: exactly the shown rows and columns in the page's
  language (Expert: plus DSL path and source, or the paths after the names), saved as
  `schnittstellen-<ref>.csv` / `prozesse-systeme-<ref>.csv` (`interfaces-`, `processes-systems-`
  in English). A Blob download needs no CSP exception (`e2e/views.spec.ts` saves one under the
  server's policy).
- Tests: `test/architecture-tables.test.tsx` (search params, CSV rows and the formula guard, the
  tabs and the palette entries, both pages: rows, links, filters in the URL, Expert additions,
  empty states, English, the saved file), `test/process-journey.test.tsx` (`?system=` with and
  without BPMN, `none`); E2E: two tests in `e2e/views.spec.ts`.
