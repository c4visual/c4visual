# Landscape answers

`landscape-search.ts` validates `colorBy=property&property=<key>`, `colorBy=standard` and a
bounded one/two-step `around`/`steps` without dropping filters, collapse or comparison;
`colorSearch` is what a drill-down and the breadcrumb carry, an explicit Standard included (the
neighbourhood is not carried: it belongs to its view; the switch „Kontext | Module | Container“ drops it too). **Start coloured:** without `colorBy` the landscape colours by `DEFAULT_COLOR_PROPERTY` (`lifecycle`);
the select writes Standard as `colorBy=standard`, so a copied link reopens uncoloured. The data
model diagram (`dataModelColoring`: Führendes System) and the lineage diagram
(`lineageColoring`: System) follow the same rule; the capability map keeps „Abdeckung“.
`answer-controls.tsx` holds "Einfärben nach" (the capability map's labelled FilterSelect, Standard, then `landscapeColorProperties` of `@c4visual/views`: the four well-known properties,
then authored `propertyScales`, the same keys `c4visual export landscape --color-by` takes;
`landscapeColoring` puts a URL property into the request only when the select offers it, else
Standard; no `colorBy` is Lebenszyklus, `standard` none) and the neighbourhood row (Segmented "1 Schritt / 2 Schritte", the hidden count, the
text button "Alle zeigen", which clears only `around`/`steps`); both sit in the diagram panel's header row beside the Filter
button. A card's sheet gets "Umfeld zeigen" as `ElementPanel`'s `secondaryAction` (nodes only,
not groups, summaries or the current centre). `edge-sheet.tsx`: an `interface` edge (a bundle
included, never a ghost) opens `EdgeSheet` in the place of the element panel, the interfaces of
`edge.elements` from `deriveInterfaceCatalog` grouped by system pair (`edgePairs`), with the
catalogue's texts (`table-texts.ts`) and one `from`/`to` catalogue link per one-way direction;
other edge kinds keep the element panel of `elements[0]`. The landscape passes `edgesFocusable`
through `DiagramPanel`; closing a sheet focuses the card or the SVG line again. `canvasHeight`
counts the property legend row. Tests: `landscape-answers.test.tsx` (page: sheet, links, focus,
neighbourhood URL, colour select and legend), `landscape-answer-controls.test.tsx`,
`landscape-answers-search.test.ts`; E2E `e2e/landscape-answers.spec.ts` (de/light, en/dark: the
header row on one line at 1440 and 1920 px, a real pointer click on the line's route, Escape and
Enter on the focused line, the neighbourhood), whose named `landscape-answers-*.png` land in the
`review-screenshots` artifact of a failed run. Lines join the
arrow keys' order, so `views.spec.ts`'s keyboard test counts a focused line as inside
when its route's midpoint is shown. The export draws the property row and legend; a colour profile's colours (ADR-0039) reach
the canvas, legend and export as described in [Colour profiles](colour-profiles.md).
