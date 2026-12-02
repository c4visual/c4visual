# Owns

- **`<ViewCanvas>`** on React Flow (`@xyflow/react`), in `src/canvas/` (see below):
  - node types per element kind: groups (lanes), system, module, container, component, actor,
    role, asset, zone, capability tile, data objects; generic fallback
  - edge types: interface, uses, leading, consumes, manual handover; the data model's reference,
    partOf and relatedFact with an arrowhead at what they reference (rendered in the web); the lineage diagram's loadedInto, basisFor and shownIn with an arrowhead
    at the target; generic style for process, origin, relationship,
    maintains and unknown kinds
  - legend, minimap, zoom controls, keyboard navigation
  - the wheel scrolls the page; Ctrl + wheel zooms ("Wheel" below and `src/shared/`)
- **Semantic zoom:** animated drill-down between landscape levels (`ViewCanvas`; see below).
- **`<BpmnView>`** (bpmn-js viewer) and **`<BpmnModelerView>`**, with overlays:
  system/data badges per task, finding chips and card colours, markers on unmapped tasks,
  highlight sync with the journey pane.
- **The theme** (`src/theme/`, ADR-0012, ADR-0019): `tokens.css` (the design tokens,
  light on `:root`, dark on `.dark`, and their Tailwind colours in `@theme inline`; the only file
  with raw colour values) and `fonts.css` (IBM Plex `@font-face` rules on IBM's split woff2
  files; `@ibm/plex-sans` and `@ibm/plex-mono` are this package's dependencies, and the
  `url()`s are relative paths into this package's `node_modules`, never bare `@ibm/…`
  specifiers, because a Tailwind entry inlines the file and rebases only relative ones).
  Exports: `@c4visual/diagram-ui/theme.css` imports both, for a Tailwind entry that takes the
  whole look after `@import "tailwindcss"` (the VS Code preview);
  `@c4visual/diagram-ui/theme/fonts.css` and `…/theme/tokens.css` are the parts, which
  `apps/web` imports at its own places (fonts in `main.tsx`, tokens in `index.css`) so its
  built stylesheet keeps its order. The token names, values and Tailwind mapping are listed in
  apps/web/CLAUDE.md (Design tokens), whose tests check them.
