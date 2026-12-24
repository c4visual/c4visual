# @c4visual/diagram-ui

React components that render `ViewGraph`s (`<ViewCanvas>` on React Flow) and BPMN (`<BpmnView>`,
the bpmn-js viewer, and `<BpmnModelerView>`, the bpmn-js Modeler), plus the theme (design tokens,
IBM Plex fonts). Used by `apps/web` and the VS Code preview. It is presentation only: props in,
events out, never data fetching or business rules.

## Run

- `pnpm typecheck` runs both tsconfig projects: `src` (with `types: []`) and `test/` (Node types).
- Tests: Vitest + Testing Library in jsdom (`vitest.config.ts`); visual checks are Playwright tests
  in `apps/web` (`e2e/bpmn-view.spec.ts`, screenshot baselines).

## Rules

- Presentation only: no data fetching, no business rules. Props in, events out.
- Style with Tailwind classes and the tokens (CSS variables) of `src/theme/tokens.css`, the only
  file with raw colour values; light and dark must both work. `test/canvas-tokens.test.ts` fails on
  raw colours anywhere else in `src`.
- Never colour alone: patterns, icons or labels in heatmaps, status markers, findings and changes;
  a change overlay never uses a severity colour.
- **The bpmn.io watermark must remain visible** (bpmn.io license,
  [ADR-0014](../../docs/adr/0014-mit-license-dependency-policy.md)): never hidden, moved or
  recoloured; overlays set no `z-index`; the modeler's one watermark rule raises it to 1001.
- Accessibility: focusable nodes, aria labels from element names; edges labelled but not focusable.
- Performance: memoized node components; smooth interaction with ≥ 500 nodes.
- All UI text via `packages/i18n` (`useTranslation("ui")`; the app's i18next must load `ui` and
  `enums`). Computed keys go through `useTranslate`; `test/typed-keys.d.ts` mirrors apps/web's
  `CustomTypeOptions`, so `pnpm typecheck` catches untyped calls.
- **Modeler saves follow [ADR-0025](../../docs/adr/0025-bpmn-modeler-saves.md):**
  `saveXML({ format: true })` with `exporter="C4visual"` only when the drawing changed; ids never
  editable (the replace menu keeps them); default bpmn-js modules only, the one
  `additionalModules` entry being `modelerTranslateModule` (Modeler and viewer); no
  `moddleExtensions`, no properties panel, so a save adds no namespace.
- The Modeler is loaded with `import()` only; a static import of `bpmn-js/lib/Modeler` anywhere in
  `src` fails `test/bpmn-modeler-view.test.tsx`.
- The `@c4visual/diagram-ui/canvas` entry takes no bpmn-js, its style sheets or fonts;
  `src/shared/` imports only React and the canvas's `useTranslate`.
- bpmn-js and diagram-js services are used through structural types (`viewer-services.ts`,
  `modeler-services.ts`); diagram-js is not a direct dependency.
- After a bpmn-js upgrade: new `translate` templates go into `MODELER_TEMPLATES` and both `ui.json`
  files; every `--bio-*` and diagram-js variable must map to a token (`test/bpmn-modeler-i18n.test.ts`
  and `test/bpmn-theme.test.ts` fail otherwise).
- New element or edge kinds touch only the kind tables: `NODE_TYPES` (`kinds.ts`) and
  `EDGE_KIND_STYLES` (`edge-styles.ts`).
- Room comes from the layout (one source of truth, [packages/views/CLAUDE.md](../views/CLAUDE.md)
  "Room for what the canvas draws"): changing a card's or lane's size classes or what its meta, id
  or label line shows means changing `packages/views/src/layout/sizes.ts` too; the collapsed group
  card changes with `collapsedGroupSize`.
- Severity icons and chip colours come only from `src/shared/severity.tsx` (`SeverityIcon`,
  `SEVERITY_CHIP`); `test/severity.test.tsx` fails on another source.
- Apps never remount the canvas to refit it.
- Theme fonts: `url()`s are relative paths into this package's `node_modules`, never bare `@ibm/…`
  specifiers. Token names, values and Tailwind mapping are listed in apps/web/CLAUDE.md (Design
  tokens), whose tests check them. The app's Tailwind must scan this package (`@source` on
  `packages/diagram-ui/src`).
- Looks follow the approved designs in [docs/design/README.md](../../docs/design/README.md).
- Tests live in `test/`; shared setup belongs in `test/setup.ts`, not per-area helpers. Files share
  workers (`isolate: false`): a test restores the globals it changes, and no shared file mocks a
  module (`test/shared-workers.test.ts`); a file that needs `vi.mock` gets its own project.
- `src` uses no Node APIs (type error); test i18n only via `test/i18n.tsx` (real resources); BPMN
  tests render through `test/bpmn-test-utils.tsx`; clicks use `fireEvent`, keys user-event.
- `test/strip-comments.ts` is the one comment scanner and the package's one test export, used by
  apps/web (an app may depend on a package, never the other way round).

## Map

- `src/index.ts`: root export (everything). Further entries: `/canvas`, `/platform`,
  `/theme.css`, `/theme/fonts.css`, `/theme/tokens.css`, `/test/strip-comments`.
- `src/canvas/`: `<ViewCanvas>`. `view-canvas.tsx` (component, styles), `to-flow.ts` (graph →
  React Flow), `nodes.tsx`, `edges.tsx`, `badges.tsx`, `legend.tsx`, `icons.tsx`, `kinds.ts` and
  `edge-styles.ts` (kind tables), `fit.ts` (fit, start view, reveal), `drill.ts` (semantic zoom),
  `actions.tsx` (chevron, open button), `click-sequence.ts` (double click), `navigation.ts`
  (keyboard), `heatmap.ts` (capability tiles), `process-map.ts` and `process-map-nodes.tsx` (the
  process map's selection roles, stage headers, rows and cards), `vocabulary.ts`, `use-translate.ts`,
  `view-canvas.css` (React Flow variables → tokens).
- `src/bpmn/`: `bpmn-view.tsx` (viewer), `bpmn-modeler-view.tsx` (Modeler), `overlay-layer.tsx`
  (`useBpmnOverlayLayer`), `overlay-model.ts`, `task-overlay.tsx`, `diagram-nodes.ts`,
  `initial-viewport.ts`, `modeler-fit.ts` (fit and scroll beside the palette),
  `modeler-translate.ts`, `retype-activity.ts` (a task's type changed in place),
  `viewer-options.ts`, `viewer-services.ts`, `modeler-services.ts`, `types.ts`, `bpmn-view.css`, `bpmn-modeler.css`.
- `src/shared/`: `page-wheel.tsx` (wheel scrolls the page, zoom keys), `platform.ts`,
  `severity.tsx`.
- `src/theme/`: `tokens.css`, `fonts.css`, `theme.css`.

## Notes

- [Owns](notes/owns.md): read before changing what the package exports or the theme's files and
  export paths.
- [Rules](notes/rules.md): read for the full wording of the package rules above.
- [ViewCanvas (`src/canvas/`)](notes/viewcanvas.md): read before changing the canvas: props,
  room from the layout, fit, semantic zoom, click-through, wheel, double click, kind tables, look,
  change overlay, heatmap, keyboard, i18n, styles.
- [Shared (`src/shared/`)](notes/shared.md): read before changing `page-wheel.tsx`,
  `platform.ts` or `severity.tsx`.
- [Design reference](notes/design-reference.md): read before changing node, lane, severity or
  connector styles.
- [BpmnView (`src/bpmn/`)](notes/bpmnview.md): read before changing the viewer: label geometry,
  task props, findings, overlays and badge rows, changes, highlight, low zoom, initial view,
  wheel, theme, sub-processes, watermark, overlay layer, drill-down titles.
- [BpmnModelerView (`src/bpmn/`)](notes/bpmnmodelerview.md): read before changing the Modeler:
  lazy load, modules, translations, language switch, selection, `onChange`, ids, a task drawn as a
  call activity (`retypeTask`), the handle, fit and scroll beside the palette, keyboard, theme,
  watermark.
- [Tests](notes/tests.md): read before changing test setup, shared workers, the raw-colour and
  comment scanners, theme build test or the BPMN test utils.
- [Release-review legend and labels](notes/release-review-legend-and-labels.md): read
  before changing the step legend, finding badge titles or heatmap property words.
- [Control boundary contrast](notes/control-boundary-contrast.md): read before changing
  `border-control` or the Modeler SVG's accessible name and role.
- [Read-only BPMN picture export](notes/bpmn-picture-export.md): read before changing
  `BpmnViewHandle.saveSVG` or `src/bpmn/export-*.ts`.
- [Landscape answers](notes/landscape-answers.md): read before changing the property
  value row and legend or `edgesFocusable`.
- [Colour profiles (ADR-0039)](notes/colour-profiles.md): read before changing the palette tokens,
  `palette.tsx` or how a profile's colours reach cards, lanes and the legend.
