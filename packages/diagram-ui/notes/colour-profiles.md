# Colour profiles (ADR-0039)

The palette of „Einfärben nach“ is ten colours (`PALETTE_COLOURS` in `src/canvas/palette.tsx`,
`PROPERTY_PALETTE` of `@c4visual/views/export`, the same list as the contract's, pinned by
apps/web's `colour-palette.test.ts`), each a token
triple per theme in `theme/tokens.css` (`--c4v-palette-<colour>-tint|border|text`, Tailwind
`bg-palette-*-tint`, `border-palette-*-border`, `text-palette-*-text`, written out in
`PALETTE_CLASSES` so Tailwind finds them). `test/palette.test.tsx` checks both themes: the
palette text and `text`, `text-2`, `text-3`, `text-muted` on the tint ≥ 4.5:1, the border ≥ 3:1
against the tint and `surface`, every tint distinct from `surface` and `surface-subtle`.

„Standard“ has default colours (ADR-0039 update 2026-11-30):
`STANDARD_PROPERTY_COLOURS` in `@c4visual/views/export` (`property-colours.ts`, shared with
`renderViewSvg` and the CLI) maps each built-in value of `lifecycle`, `criticality`, `hosting` and
`disposition` to a palette colour; `standardColours(property)` adds the aliases (`hoch` →
`high`'s), so an own `propertyScale` of the German words takes them. The system colourings
(`DATA_MODEL_COLOR_PROPERTY`, ADR-0039 update 2026-11-30) colour each system by its kind
(`STANDARD_SYSTEM_KIND_COLOURS`, from the facet's and bucket's `category`).
`useValueColours(property, buckets?)` returns `withStandardColours(property, profile's colours,
buckets)`: the defaults, overridden value by value by the profile (a name outside the palette
ignored), memoised; pass `graph.propertyColoring?.buckets` so a system colouring has its kinds.
The legend's property rows are `propertyLegendRows` of `@c4visual/views/export` (`data-legend`
`landscape:kind:<kind>` for a kind's row, `landscape:property:<value>` for the rest).
`test/system-kind-colours.test.tsx` checks the cards, a profile's override and the legend.
`test/standard-colours.test.tsx` checks the table (every built-in value, distinct per property,
aliases), the defaults' contrast in both themes and the capability map's tiles and legend.

The app wraps a page in `ColourProfileProvider` (property key → value → colour name).
`ViewCanvas` takes the colours of `colouredProperty(graph)` (the `propertyColoring`'s property,
else the capability map's `property`/`systemProperty` heatmap property) with `useValueColours`
and hands them to its nodes (`CanvasColours`/`useCanvasColours`); `ViewLegend` reads them itself
(for the landscape's buckets and the heatmap's), so the presentation's legend follows too. A
capability tile of a property colouring with a colour takes the palette's border and tint, its
bucket line the palette text, its third line `text-muted`, and `data-palette` (`data-tile` keeps
the look); a tile with a warning or error keeps its finding look; the domain columns never
colour. `facetColour(facet, colours)` is the one rule: a set value
with a palette colour; never "nicht angegeben", "gemischt" or a name outside the palette. A
coloured card or lane takes the tint as background (`propertyFill(facet, colour)`, borders keep
their priority: local, focus, findings, change states), its value line the palette text
(`propertyTextClass`) and `data-palette`; the legend sample takes tint and border.
`propertySwatchClass` is that sample for Administration · Farben. The process map's cards
(#402, `ProcessCardNode`) take the tint and the palette border in their default and faded looks
only (`data-palette`, the value in the title); a selection's looks (selected, predecessor,
follow-up, hint) stay as approved, so the colouring never hides them
(`test/process-map-colouring.test.tsx`). Without a provider (VS Code,
other hosts) everything is „Standard“, with its default colours.
