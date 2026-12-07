# View export plumbing

`features/export/export-menu.tsx` uses the existing Radix menu, including its fullscreen portal,
with SVG, 2x PNG and PDF (Print), and current-table CSV/XLSX when rows are supplied. Export pictures
default to light; the existing radio-menu parts allow dark explicitly. Its source is a coherent
shown graph/table snapshot; callers disable it while the view is a placeholder or failed, so its
footer never names a new compiled commit for an old graph. Company/view/ref/full commit/date are
captured together on the user action; the existing `useToday` context supplies the local reference date. No server write or outbound service.
File names follow one rule: `<view>-<ref>-<date>.<ext>`, every word of the view stem in the UI
language (`export.fileName.*`, the tables' `explore.{interfaces,processMatrix}.fileName`, ASCII
transliterated: `faehigkeiten`, never an English stem beside a German view); only DSL IDs (the
journey's process, `prozess-o2c-ablauf-…`), the ref and the ISO date are not translated. The
`.xlsx` sheet is the localized view title within Excel's rule (`sheetName`: none of `[]:*?/\`, at
most 31 characters, no apostrophe at either end, also after the cut, since the title carries
free-text element names; the reserved name "History" gets a `_`; Microsoft's "Rename a
worksheet"). `tableXlsx` refuses a name outside that rule.

**The AI context pack.** In Expert mode (`useOptionalAudience`: none outside an
`AudienceProvider`, so the menu rendered alone has no Expert extras) `ExportMenu` adds the label
`export.contextPack` with „Markdown (.md)“ and „JSON (.json)“ after the picture and table items.
On a click it imports `@c4visual/context-pack` on demand (the view pages do not carry it) and
downloads `contextPackMarkdown`/`contextPackJson` of `contextPack(compiled.model, { locale:
currentLocale(i18n), commit: compiled.commit })`: the open ref's commit in the UI language,
byte-identical to MCP `get_context_pack`, built in the browser, no server round trip. The file
name follows the rule above with `export.fileName.contextPack` (`kontextpaket`, `context-pack`)
as the stem. The pack does not depend on the shown graph or the picture theme; it shares the
menu's busy and failure state. `test/export-context-pack.test.tsx` pins Expert-only and the
bytes in both languages.

**The dbt file.** In Expert mode, when the open ref has a DWH
system, `ExportMenu` adds after the context pack the label `export.dbt` („dbt für das
DWH-System“), the systems as radio items (`dbt-targets.ts`: `dwhSystems` by key, labelled
„System › Container“ when every DWH table of the system lies in one container's schemas, else the
system's name) and „dbt-Datei (_c4visual.yml)“ (`export.dbtFile`). The first system is chosen
until the user picks another; a ref without the chosen one falls back to its first. On a click it
imports `@c4visual/context-pack` on demand and downloads `exportDbt(compiled.model, { system,
locale: currentLocale(i18n), commit: compiled.commit })` as `_c4visual.yml`
(`application/yaml;charset=utf-8`): byte for byte what `c4visual export dbt --system <id>` writes
for that ref and language (apps/cli/notes/dbt-export.md). *Following the menu's
label „dbt-Datei (_c4visual.yml)“ and `DBT_EXPORT_PATH`:* the file is named like the file it
becomes in the project's `models/` folder, not by the `<view>-<ref>-<date>` rule. *Following the
approved design, which draws no field for them:* the web uses the default prefixes (`c4v_`, none for
metrics); `--prefix` and `--metric-prefix` are the CLI's. A ref without a DWH system shows no
section. It shares the menu's busy state; a failure shows `export.dbtError`.
`test/export-dbt.test.tsx` pins the targets, the choice, the bytes in both languages, Expert-only
and the error.

`browser-export.ts` rasterizes a self-contained SVG image to a 2x canvas; it inlines only the
existing same-origin IBM Plex faces for the image context, which cannot fetch external resources.
No new font/dependency or CSP relaxation. Standalone SVG keeps font-family text/fallback and
requires the installed font for exact metrics in another program. PNG allocation refuses an axis
above 16384px or above 64 million pixels; SVG/print stay available, never silently truncate a view.
The SVG DOM validator refuses active markup, event handlers and external render resources before
raster/print. The bpmn.io attribution hyperlink is permitted; it is not a rendering fetch.

PDF uses the browser's print: a temporary same-origin iframe with one
`@page` sized to the view, zero margins, inline SVG and own-origin print fonts. `printPageSize`
converts CSS pixels to physical points and uses `ceil(0.75 × pixels) + 1pt` per axis: the declared
reserve is under 2pt and prevents the actual native fractional-page conversion from cropping the
viewport. The native check keeps its original half-point comparison to that declared paper,
adds strict paper ≥ SVG bounds and still requires exactly one page; no tolerance widening. The browser's
Save as PDF dialog chooses the actual destination; no PDF library/service or automatic file write.
Native CI, not jsdom, must prove actual rendering/print-page/download behavior and preserve the
resulting artifacts. Browser/printer paper-size limits and manual PowerPoint/Inkscape compatibility
must be stated honestly in the viewing guides.

Table workbooks come from `export/table-xlsx.ts` (`tableXlsx`): one sheet of inline-string text
cells, bold frozen header, never a formula, fixed zip times (deterministic), on `fflate`. It is the
SPA's own writer because `packages/import` is Node only and never in the browser (root CLAUDE.md,
ADR-0032); it writes the same SpreadsheetML subset as the import template's `xlsx-writer.ts`, so
change their cell escaping together. CSV is `tableCsv` of `packages/views` (its `guardCsvFormula`
is the same rule as the import's `guardFormula`). Table download rows come from the same filtered
audience-specific rows/columns as the page (the Datenhoheitsmatrix: its filters).

Export page wiring: landscape/capabilities use `GraphExportMenu` in existing PageHeader actions
beside Present; the focus presentation hides the header, so it offers no export. Master-data object view pictures its shown
map; Matrix mode pictures the matrix with its cell-symbol legend. Both expose the current matrix
rows as CSV/XLSX, with display names in all audience modes. `export/table-rows.ts` shares its exact
row/column order, object/group names, severity words, maintenance names and translated cell symbols.
The two Architecture tables now use the header menu instead of the old single CSV button, retaining
`interfaceCsvRows`/`processMatrixCsvRows`, every filter, technical column and formula guard. Empty
filtered tables retain their disabled-download behavior. File names add that ISO local reference date.
The catalog overview has `CatalogExportMenu`: one existing-template XLSX and a CSV per content kind,
for every reading role in any mode. It reuses `templateUrl`; import-dialog links remain in place.

Native export evidence (`e2e/exports.spec.ts`) uses the actual uploaded example, worker,
fonts, bpmn-js and header menu for SVG/2x PNG downloads in both export themes. It isolates only
per-page audience preferences (the read-only specs share an account). The print check replaces
only `window.print` to retain the real iframe document, then Chromium prints that unchanged
HTML/CSS to PDF at its declared page size and asserts exactly one page. It is not an OS dialog,
PowerPoint or Inkscape compatibility test. The server's CSP/error guard remains active. Its PNGs
(`view-export-*.png`, `*-print.png`) reach CI's one `review-screenshots` artifact of a failed run;
the other files are attachments of the Playwright report, which CI uploads on
failure.
Do not run this native suite locally during takeover; CI supplies the actual images and PDFs.

Journey export uses `journey-export-menu.tsx`: default Flow is an explicitly registered nullable
`BpmnViewHandle`, captured with exact compiled/view/language identities; the header never reads
`ref.current` later under new metadata. The ready handle comes from the exact imported XML and
committed overlay snapshot, and rejects source changes during an asynchronous save. Explicit
Flow / System path radios use existing journey labels; without BPMN only System path is exported.
This preserves the live Flow's comparison policy while the path exports its shown marks. Adjacent
selected-step HTML details are not embedded. Graph exports omit transient selection/hover;
BPMN Flow retains its current task highlights and visible badge-detail mode, as its viewer shows.

The selected export theme receives the existing validated BrandingProvider accent for that theme;
`exportPalette` applies only its five permitted hex keys, leaving severity colours unchanged.
Async export keeps its trigger focusable with aria-busy, disables only the busy menu actions and
refuses duplicate work; disabling the trigger itself would lose the menu's keyboard return focus.

Without it, the outer rows of the matrix PNG come out at alpha 254. The canvas
paints the validated direct outer SVG background (a canonical chosen-theme hex) across all
integer pixels before compositing the SVG image. The exact opaque alpha 255 assertion remains;
no bitmap rewriting or alpha tolerance. Actual failed native images/logs stay historical.
