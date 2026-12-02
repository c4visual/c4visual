# Standalone export

Standalone export is the separate `@c4visual/views/export` subpath, so derivation/layout
callers do not load rendering code. `renderViewSvg(graph, { metadata, labelText, theme? })` consumes
the exact already-laid-out shown graph, including filters, collapsed groups/bundles and comparison
markers. `renderTableSvg({ rows, metadata, labelText, theme? })` pictures the caller's current rows
and columns. Both return `{ svg, width, height }`, standalone SVG with inline approved light
(default)/dark tokens, badges, legend and company/view/ref/commit/date footer. No DOM, clock or new
runtime dependency. Metadata date and localized labels are explicit inputs. IBM Plex text remains
text with font-family fallback; existing `layout/sizes.ts` Plex advances size/wrap it. Exact metrics
in another program require that font installed, not outlined text or an external font fetch.

Optional `accent` in both SVG option types is the caller's already-derived chosen-theme branding.
Optional `propertyColours` of `renderViewSvg` (ADR-0039) is the active colour profile's colours of
the graph's coloured property (`colouredProperty`: the `propertyColoring`'s, else the capability
map's `property`/`systemProperty`), value → palette colour name. The renderer draws
`withStandardColours(property, propertyColours, buckets)` (`export/property-colours.ts`, ADR-0039 update
2026-11-30): „Standard“'s default colours of the well-known values and their aliases
(`STANDARD_PROPERTY_COLOURS`, `standardColours`) and, for the system colourings
(`DATA_MODEL_COLOR_PROPERTY`: the data model's leading system, the lineage's system), each
system its kind's colour from the buckets' `category` (`STANDARD_SYSTEM_KIND_COLOURS`: Ebene 4
blue, Ebene 3 teal, Shopfloor green, extern grey), overridden value by value by the profile's. The
legend's property rows come from `propertyLegendRows` (shared with diagram-ui's legend): one per
bucket, for a system colouring the kinds present (labelled `views.legend.category.<kind>`), then
the systems a profile colours on their own, then „gemischt“ and „nicht angegeben“. A
coloured value's card or lane takes `palette-<colour>-tint`, its value line
`palette-<colour>-text` and its legend sample tint and `palette-<colour>-border`
(`EXPORT_THEMES` inlines the tokens); a capability tile of a property colouring takes tint and
border, its bucket line the palette text (a tile with a warning or error keeps its finding look);
"nicht angegeben", "gemischt", ghosts, a value without a colour and a name outside the palette
keep the Standard look. Without `propertyColours` (the CLI) the picture is „Standard“ with its
defaults; an own key without a profile's colours is byte for byte the uncoloured picture. These
colours are the renderer's, never the graph's (the package rule "semantics only").
`exportPalette(theme, accent?)` accepts only the existing five own accent keys and #rrggbb values,
matching web branding CSS; invalid/foreign/inherited keys leave canonical defaults and severity
colors intact. It never derives a new palette or mutates EXPORT_THEMES. The export subpath also
re-exports the same Plex `textWidth` for the DOM-based BPMN export adapter; no second metric table.

Landscape property colouring is drawn as diagram-ui draws it: a faceted card or group
takes only the background of its tile look (`propertyLook`: grade 1–3 `info-card`/`info-bg`/
`info-card-border`, "not set" `surface-subtle`, any other value and "mixed" `surface`; borders,
change, local and removed fills keep their priority); its value row is `propertyFacetParts` text in
the 16px the layout reserves (cards: under the meta and ID lines; groups: only when collapsed, under
the count line); the legend continues after the entries with the property's name (semibold, the
canvas legend's "Legende · <property>") and one full tile sample (border and fill) per drawn bucket.

The capability map's tiles and legend samples take diagram-ui's `TILE_SURFACE`: a graded bucket
its `propertyLook` with border and width (grade 1 and 2 `info-card-border` 1px, grade 3
`info-line` 1.5px), the gap and unsupported, local and overlap looks a 1.5px border. An edge's
`<title>` (its tooltip) is its label, else its kind's translated name (`views.legend.edge.<kind>`),
never the internal kind. An edge label longer than two 132px lines keeps its first wrapped line
and, as its second, the rest of the text with its spaces, cut with an ellipsis (the canvas's
`line-clamp-2`).

`test/export.test.ts` has example golden SVG files for all four graph types/both themes and the
property-coloured landscape (expanded and collapsed, every look), plus direct graph
counts/routes/badges, collapsed/bundled paths, comparison, deterministic nonmutation,
geometry refusal and markup-safety assertions. `scripts/export-tokens.test.mjs` separately pins
all inline palette values to `diagram-ui`'s canonical CSS without giving this package Node or DOM
types. Keep that pin/goldens current when approved tokens change. Real application/native download
and print proof belongs to browser CI; SVG source goldens alone establish no PowerPoint/Inkscape
manual compatibility claim.
