# Matrices that fit the window

The Datenhoheitsmatrix (`/r/$ref/masterdata/data-ownership`), the Busmatrix
(`/r/$ref/masterdata/data-model?view=busMatrix`) and „Prozesse × Systeme“ (`/r/$ref/e/process-matrix`) as
[docs/product/views.md](../../../docs/product/views.md#matrices-that-fit-the-window) says:
one scroll area that fills the window and the switch „Zeilen: … | …“; the
table fills the width with columns as wide as their headings need and horizontal
headings that break only between words, the
Datenhoheitsmatrix folds its objects, and the Busmatrix has no switch. Read before changing the three matrix pages, `matrix-table.tsx`,
`matrix-axes.tsx` or the shell's height.

## One scroll area

- **The shell fills the window on these routes.** `FILL_WINDOW_SECTIONS` (route ids, matched
  exactly, in `components/shell/navigation.ts`; the Datenmodell tab only with `?view=busMatrix`,
  its diagram being the default: `fillsWindow`) makes `AppShell` pass `fill` to `ScreenFrame`
  (`h-dvh min-h-[720px]` instead of `min-h-screen`; in a public demo the banner's sibling gets
  `min-h-0`), gives the content column `h-full min-h-0` (the frame is a wrapping flex row: a line
  is as tall as its tallest item, so without `h-full` the column grew with the table) and `main`
  `min-h-0 flex-1`. Below 720px the page scrolls rather than squeeze the matrix to nothing. The
  Stammdaten object view (`/r/$ref/masterdata/$id`) keeps the scrolling page; its matrix keeps the
  height bound `MATRIX_MAX_HEIGHT` (`max(420px, 100dvh - 7rem)`).
- **The page's column shrinks to what is left.** Every box between `main` and the scroller is a
  flex column with `min-h-0`: the pages' wrapper (`flex min-h-0 flex-col gap-4` on the Busmatrix
  and „Prozesse × Systeme“; the Datenhoheitsmatrix's panel is a direct child of `main`), the panel
  (`MATRIX_FILL_PANEL`) and its body (`MATRIX_FILL_BODY`), and the scroller (`matrixScroller(true)`:
  `min-h-0`, no bound of its own). A small matrix keeps its own height (no `flex-1`). The panel's
  header row and the footnote of „Prozesse × Systeme“ (`shrink-0`) stay; only the table scrolls.
- **No scroll chaining.** The scroller is `overscroll-contain`: at its end the wheel stops, never
  handing over to the page.
- jsdom has no layout: `test/matrix-axes.test.tsx` and `test/master-data.test.tsx` check the
  classes; `e2e/demo/matrices-fit.spec.ts` measures the demo company at 1920×1080 and at
  2560×1250 (a 4K window at 150 %): no element but the matrix's scroller scrolls, the page has no
  room either way, the wheel leaves `scrollY` at 0, the footnote is in the window; the table fills
  the scroller's width and scrolls sideways exactly when its `min-width` exceeds it, nothing in the
  header is rotated, the Busmatrix names roles as text and has no switch.

## Full width, horizontal headings

[views.md](../../../docs/product/views.md#matrices-full-width-with-collapsible-objects) has the
full-width columns with horizontal headings.

- `matrix-axes.tsx`: `useMatrixColumns(first, minimums, text?)` and `MatrixColumns` (a
  `colgroup`: the first column's width, an optional text column's, every other column its share;
  see "Headings that break between words" below), `firstColumnWidth` (the widest row heading by
  `textWidth`/`monoWidth` of `packages/views`, 160–320px; a chevron adds `CHEVRON_ROOM`, a
  finding chip 72px), `HeadLabel` (`line-clamp-2 hyphens-manual`, `data-head-label`),
  `HeadingWords`, `FoldButton` (lucide chevrons, `aria-expanded`, „{{name}}
  aufklappen/zuklappen“, `data-fold`; `inline` in a column heading), `MATRIX_CELL` (centred),
  `COUNT_CHIP`/`COUNT_LOOK` (only „Prozesse × Systeme“ counts now).
- `matrix-table.tsx`: `MATRIX_TABLE` (`w-full table-fixed border-separate`), `MATRIX_THEAD`
  (the whole header sticky at the top, `z-[2]`, one or two lines), `MATRIX_HEAD_COLUMN` (centred),
  `MATRIX_HEAD_SECOND` (the second line), `MATRIX_CORNER` (frozen left, `z-[1]` inside the
  header), `MATRIX_ROW_HEAD` (frozen first column, `bg-inherit`), `TechnicalId` (the grey mono id
  under a row's name, Expert mode only). No inline `z-index` any more.
- **Screen readers and hover.** The heading's whole text is in the DOM (`line-clamp` cuts only
  the picture) and in the cell's `title`. What has no room moves into the heading as an `sr-only`
  part and into the `title`, also for row headings of „Prozesse × Systeme“ (its totals). A
  Datenhoheitsmatrix heading with a chevron carries `aria-label` = its title, so the button's
  name does not join the column's name. jsdom's accessible names drop the spaces around „·“, so
  tests compare `textContent` and `title`.
- **Busmatrix cells** name the roles as text (`[data-roles]`, one `[data-role]` each, one tone);
  a role through the header carries „über den Kopf …“ as its `title` and `sr-only` text. The
  record's fields and source are off the matrix (on the record page); the page header's export
  still adds „Felder“ and „mit Bedeutung“ (`withFieldCounts`).
- **Keyboard order** is the DOM's, as before: no `tabindex` in the tables; the switch comes after
  the filter, before the table; a chevron is a button before its object's name.

## Headings that break between words

- `matrix-headings.ts` (pure): `headingWords` splits a heading at spaces and after a hyphen
  written in the name when a letter follows (where Chromium breaks too); `headingLines` wraps the
  words greedily at 13px semibold (`textWidth`, the wider of the headings' weights);
  `headingTextWidth` is the narrowest text width with every word whole (the chevron's
  `CHEVRON_ROOM` with the first word) and at most two lines, up to `HEAD_TEXT_MAX` (240px; the
  demo company's longest process name needs about 202); `headingNeed` is a column's need
  over its headings, to which `planMatrixColumns` adds the padding and keeps at least
  `MATRIX_COLUMN_MIN` (96px); `shareColumns(room, minimums)` gives every column
  the equal share of the room or its minimum when that is larger (whole pixels; below the sum,
  the minimums).
- `useMatrixColumns` reads the room from the table's parent (the scroller's `clientWidth` minus
  its padding) in a callback ref, synchronously at mount (no frame with other widths) and on
  `ResizeObserver`; jsdom reports 0, so tests see the minimums. The table keeps `w-full` and its
  `min-width` is the sum, so `e2e/demo/matrices-fit.spec.ts` still finds "scrolls sideways
  exactly when the minimum exceeds the room". The Datenhoheitsmatrix with objects as columns
  (`columnNeeds`) widens the columns under an expanded object when its name after the chevron
  needs more than they have together (the planner's `spans`).
- `HeadingWords` renders each word as `inline-block [text-decoration:inherit]`
  (`data-heading-word`): Chromium's line clamp hides whole atomic inlines, so the ellipsis falls
  after a whole word (with plain text it cuts inside one), and the link's hover underline reaches
  the words. Names inside links take it through `DataName words`, `SystemName words`,
  `ProcessName words` and `DataLink`'s `children`. The text content is unchanged (the spaces are
  text nodes), so accessible names, `title` and the tests' `textContent` stay as they were.
- The chevron (`FoldButton inline`: `mr-1.5`, `align-[-3px]`) is the label's first child, so it
  sits on the first line, centred on the 13px text; the finding chip stays a block below.
- `test/matrix-headings.test.ts` compiles the demo company and checks every column heading of
  the three matrices, both ways round, in German and English: every word fits, two lines
  suffice. A heading that needs more than `HEAD_TEXT_MAX` would show „…“: raise the cap or
  accept it.

## Shrinking before scrolling

- `planMatrixColumns(room, needs)` (`matrix-headings.ts`, pure) sizes a table from what its columns
  need (`MatrixColumnNeeds`): the first column's text (`firstColumnNeed`: `wide` as
  `firstColumnWidth` without the padding, `narrow` its longest name with its `extra` or the
  corner's label on one line, never the ids), a fixed text column, the shared columns
  (`headingNeed`: `wide` = `headingTextWidth`, two lines; `narrow` = `headingWordWidth`, the
  longest word or the chevron with the first) and the headings over several columns (`spans`, an
  expanded object's). It returns `shrink`: `none` (padding 16), `padding` (14, 12, 10, 8:
  `HEAD_PADDING_COMPACT`), `first` (the first column between its `narrow` and `wide`, as far as
  needed), `words` (every heading's text capped, the widest cap that fits, never below `narrow`),
  or `scroll`: even all of it does not fit, and the plan is `none`'s (the look is kept: steps 1 and 2
  would only narrow the columns, step 3 would cut names, and none spares the scrollbar). An unknown room (0, jsdom) is `none`.
- `useMatrixColumns(needs)` reads the room as before (callback ref, `ResizeObserver` on the
  scroller, so the menu's fold and the window both recompute) and sets on the table
  `min-width: plan.minimum` and `--c4v-matrix-pad` (a side's padding). `MATRIX_PAD_X`
  (`px-[var(--c4v-matrix-pad,8px)]`) is the horizontal padding of `MATRIX_HEAD` (the column
  headings and the corner), `MATRIX_HEAD_SECOND` and `MATRIX_ROW_HEAD`; body cells keep `px-1`.
  The `colgroup` carries `data-shrink` for tests and screenshots.
- `TechnicalId` is `truncate` with the id as `title`: in a first column at its names' width an id
  ends in „…“.
- On the demo company (German, Management) the Datenhoheitsmatrix's objects need 1895px unshrunk
  and 1821px at 8px padding (its first column is already at its longest name): it fits at
  2000×975 with the menu folded (1833px of room in Playwright's Chromium), and scrolls at
  1920×1080 either way. `test/matrix-headings.test.ts` checks the order on small fixtures and the
  demo company at 1855px; `e2e/demo/matrices-fit.spec.ts` runs 1920×1080 and
  2000×975 with the menu open and folded, and checks every object column whole at 2000×975
  folded.

## Objects that fold (Datenhoheitsmatrix)

- `packages/views` `foldMasterDataMatrix(matrix, expanded)` folds the (filtered) matrix: a
  collapsed object is one row with `fold: "collapsed"` and the strongest kind per system; an
  expanded object keeps its own row (`fold: "expanded"`, the object-level consumers) and its
  groups; `foldableObjects`, `searchExpandedObjects` (groups shown without their object's row,
  which `filterMasterDataMatrix` keeps only when the object itself matches). The web never
  recomputes a cell.
- `useMatrixFold(foldable, searchExpanded, text)` (`matrix-table.tsx`): the expanded set is the
  user's choice (`preferences/matrix-expanded.ts`: `c4v.matrixExpanded.dataOwnership.<user>`, a JSON
  list, guarded like the rows) plus what the search expands, minus what the user collapsed while
  the same text stands. `FoldAllButtons`: „Alle aufklappen / Alle zuklappen“ after the switch.
- Objects as columns (`SystemRowsTable`): an expanded object heads a `colgroup` on the first line
  (`data-object`, `colSpan`), its group columns on the second (`data-column` per group); its own
  column „ganzes Objekt“ only when it has cells. A collapsed object's `th` spans both lines.
  Objects as rows (`DataRowsTable`): the chevron in the row heading, groups indented under it;
  „gepflegt von“ is a 220px text column.
- The exports (`masterDataRows`) take the unfolded filtered matrix: every group, as before.
- A model without Stammdaten: the panel says `views.matrix.empty` („Dieser Stand beschreibt noch
  keine Stammdaten.“) instead of an empty grid, and the matrix route leaves out „Objekt | Matrix“
  (no object to open); filters that hide every row say `views.matrix.filter.empty`.

## Which list goes down

- `useMatrixRows(matrix, axes, fallback)`: the user's choice (this page's, else
  `preferences/matrix-rows.ts`: `localStorage` `c4v.matrixRows.<matrix>.<user id>` through the
  guarded `storage.ts`; the public demo's visitor and a page without a session as `anonymous`),
  else the default `longerListDown(axes, lengths)`: the longer list, the design's former rows when
  both are as long. Counted on the whole matrix, so a filter never turns it; „ohne IT“ counts as a
  system. The Datenhoheitsmatrix counts its objects (as they show collapsed), so expanding never
  turns it. Never in the URL; the CSV and Excel downloads keep their orientation. The Busmatrix
  has no switch: `busMatrixRows` always puts the longer list down.
- `RowsSwitch`: the `Segmented` control (legend „Zeilen“, a visible „Zeilen:“ before it), in the
  panel's header row after the Filter button (Datenhoheitsmatrix, also in the object view) or the
  department select („Prozesse × Systeme“). Options: `views.matrix.rows.data|systems`,
  `explore.processMatrix.rows.processes|systems`.
- Swapped tables: rows `tr[data-system]` and columns `th[data-column]` (Datenhoheitsmatrix; the
  focused object's columns `bg-info-card`), rows `tr[data-column]` and columns `th[data-record]`
  (Busmatrix), rows `tr[data-system]` with „ohne IT“ last and columns `th[data-row]`, no
  department groups („Prozesse × Systeme“). The corner names the rows: „System“, „Dimension“.
- On the demo company the Datenhoheitsmatrix has 15 objects and 31 systems, so the systems go
  down and each object is a column (the guide screenshot); the README screenshot clicks „Zeilen:
  Daten“ (a row per object, the leading systems across, at 2080px: the columns are as wide as their headings need). The Busmatrix has 12 records
  and 6 dimensions: the records go down.
