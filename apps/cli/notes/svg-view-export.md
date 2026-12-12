# SVG view export

`export <view> [dir]` uses `compileFolder`, the same folder/Git-ref/folder-in-clone reader and
language choice as validate/build, then `deriveView`/`layoutView` and exactly
`@c4visual/views/export.renderViewSvg`. No browser/DOM/server or separate renderer. Views are the
canonical `ViewType` names: landscape, processJourney, masterDataMap, capabilityHeatmap.
`--format svg` is optional because it is the only CLI format; PNG/PDF remain browser operations.
`--out` writes UTF8 (parent directories created); absent or `-` writes only SVG to stdout and the
normal diagnostic report to stderr. With an output file, stdout is the report plus its path.
Compiler errors return `1` without writing a misleading partial picture; usage/IO failures return `2`.
Warnings and infos are permitted and become the view's normal finding badges.

**The lineage diagram.** `export lineage --measure <id> | --report <id>` (exactly one; an
id or a full `measure:`/`report:` key) sends `{ type: "lineage", focus }`, `--color-by
standard|system` its `colorBy`; `--focus` is refused for it, `--measure`/`--report` for every
other view (and for context and dbt). Missing or both: `cli.error.lineageFocus`; a key that is no
KPI or report of the workspace: `cli.error.lineageNotFound` (exit `2`). The picture's title is
„Herkunft der Zahl“ for a KPI, „Herkunft der Zahlen“ for a report (`explore.lineage.title.*`).
Golden SVGs `test/golden/export/lineage-*.svg` in `test/export.test.ts`.

`export process-map` (#235) takes `--stream` and `--area` and, since #402, `--color-by
standard|reviewStatus|lifecycle|department` (`PROCESS_MAP_COLOR_BY`) as its `colorBy`: the cards
tinted with Standard's colours, the legend under the colouring's name, as the web page draws it
(`test/export.test.ts`, „process-map --color-by“).

Defaults: Management, light, landscape L0 grouped by department, audience-default collapse (`auto`).
`--audience management|keyUser|expert`, `--theme light|dark`, `--focus <ElementKey>`, landscape
`--level`/`--grouping`/`--parts`/`--collapsed auto|all|none`, and capability
`--color-by`/`--property` use the existing view vocabularies/validation. A journey requires a
process focus. Landscape `--color-by <property key>` sends the web landscape page's
request (`colorBy: "property"`, `property`); after the compile the key must be one of
`landscapeColorProperties(model)` from `@c4visual/views` (the four decided fields, then authored
`propertyScale` keys), the list the web's select offers, else the usage error
`cli.error.exportOption` (exit `2`) names the allowed keys. `--property` stays capability-only. Inapplicable view-specific options are
refused; `--parts` is documented as L3-only.
`--today YYYY-MM-DD` supplies the footer date, else the passed `CliIo.now` local date; no date is
read by derivation/layout/rendering. `--today` does not add portfolio findings to the compile.
A folder honestly says ref/commit `workspace`; `--ref` names its exact resolved full SHA, never a
working tree or guessed HEAD. `viewLabelText` resolves the same namespaces/plurals/default words
as the web view worker, including custom category fallbacks.

`test/export.test.ts` compares all four real-example graph types/both themes, and the landscape
coloured by lifecycle (light), byte-for-byte with the shared renderer, plus file determinism,
explicit date, real temporary bare-Git ref, custom category, invalid options, no file on compiler errors and public parser/help pins. The built CLI's
export path is exercised separately in `test/bundle.test.ts`. These are SVG source/Node proofs;
no manual PowerPoint/Inkscape compatibility claim. The CLI journey is the architecture graph
(systems/interfaces); the browser's BPMN Flow export uses its own viewer SVG by the issue Decision.
