# Tests

Vitest + Testing Library for components (jsdom, `vitest.config.ts`; `test/setup.ts` runs
Testing Library `cleanup`, `vi.restoreAllMocks` and `vi.unstubAllGlobals` after every test, stubs
`ResizeObserver`, `DOMMatrixReadOnly` and element sizes for React Flow and loads
`test/bpmn-svg-polyfill.ts` for bpmn-js; `test/vite-env.d.ts` declares `import.meta.glob`); visual
checks run as Playwright tests in `apps/web` (BpmnView: `e2e/bpmn-view.spec.ts`, with screenshot
baselines). Shared test setup belongs in `test/setup.ts`, not in
per-area helpers.

- **Types.** `tsconfig.json` type-checks `src` (plus `test/typed-keys.d.ts`) with
  `types: []`, so a Node API in `src` is a type error; `test/tsconfig.json` adds the Node types for
  the tests, which read stylesheets and tokens from disk, and for `vitest.config.ts` (it
  reads the core count from `node:os`). `pnpm typecheck` runs both projects;
  `test/tsconfig.test.ts` guards the split. Test files need no `/// <reference types="node" />`.
- **i18n:** `test/i18n.tsx` is the one i18next helper of the canvas and BPMN tests:
  `createI18n(locale)` loads the real resources of `@c4visual/i18n` (every namespace,
  synchronously, never registered globally), so tests read expected texts through `i18n.t`
  (`translator`) and a missing key fails; `withI18n` and `renderWithI18n` wrap a tree in its
  provider.

- **Shared workers.** Test files share at most four workers, each with one jsdom and one
  module graph (`isolate: false`, as in `apps/web`). With a fresh worker per file, creating
  jsdom took a third to a half of the package's time with two cores (GitHub's 2-vCPU runner, CI
 ), where one worker runs every file in turn. So module and global state survives
  from file to file: `test/setup.ts` runs again before every file (its stubs are idempotent) and
  resets what tests change globally; a test restores what else it changes (stylesheets in
  `document.head`, the `dark` class). Every file gets the BPMN polyfill, so no result depends on
  whether a BPMN test ran earlier in the same worker. No file mocks a module: a `vi.mock` applies
  only to modules evaluated after it, so a file that needs one gets an isolated project of its
  own, like `web-mocking` in `apps/web/vitest.config.ts`; `test/shared-workers.test.ts` fails on a
  module mock in the shared files.
- `test/canvas-fit.test.tsx` gives the diagram area a size (spies on `offsetWidth`/`offsetHeight`
  of the element around `.react-flow`), records the ResizeObservers to report resizes and reads
  the viewport from `.react-flow__viewport`'s transform. The setup's 1px sizes make every other
  test fit into 1 × 1 (zoom 0.1); nothing else depends on the viewport.
- `test/canvas-click-sequence.test.tsx` sends a double click's second click to another target
  with the click count a browser gives it (`fireEvent.click(target, { detail: 2 })`); mouse down
  and up only outside React Flow, whose d3-zoom needs a `view` that jsdom's events cannot carry.
  The real case, the panel narrowing the canvas between the clicks, is `apps/web/e2e/views.spec.ts`.
- Canvas: `test/canvas-fixture.ts` is a small laid-out graph with every node and edge style.
  Clicks use `fireEvent` (user-event's pointer events have no `view`, which d3-zoom needs);
  keyboard tests use user-event.
- `test/canvas-heatmap.test.tsx` covers the tiles and legend for coverage, local, property and
  the graded property steps, the tile lines (systems, processes, their text styles, the
  aria label, English, no heatmap data),
  and checks that their colour classes are tokens with a light and a dark value in
  `src/theme/tokens.css` (read from disk; a file of this package, so a token edit reruns the
  tests without an extra `turbo.json` input).
- `test/canvas-tokens.test.ts` fails on raw colours in `src` but `theme/tokens.css` and checks
  that the kind tables cover the view-graph vocabulary. Scripts come through `import.meta.glob`
  (`?raw`); `src/**/*.css` is read from disk with `node:fs`, and a self-check proves every source
  has content (an empty CSS module would pass trivially). The check (`test/raw-colours.ts`, shared
  with `test/bpmn-theme.test.ts`) skips comments (a reference in a comment is no
  colour) and catches hex values, colour functions, Tailwind palette classes and CSS named colours:
  in `.css` in colour-bearing declarations (`color`, `background*`, `fill`, `stroke`, `border*`,
  `outline*`, the shadows, `*-color`, custom properties such as `--xy-edge-stroke`), in scripts in
  the string values of such style keys (`style={{ color: "white" }}`), in SVG colour attributes
  (`fill="black"`) and in arbitrary Tailwind values (`bg-[white]`); `transparent`, `currentColor`,
  `inherit` and `none` stay allowed.
- **One comment scanner:** `test/strip-comments.ts` (`stripComments(source,
  "script" | "css")`) blanks comments in place and reads past strings, templates, regexes and JSX
  closing tags, so a `/*` or `//` inside them (`/[/*]/`, `"a/*b"`, `"see //x #fff"`) hides no
  code; `css` knows only `/* */`. The raw-colour check and `test/severity.test.tsx` skip comments
  with it, and so does apps/web's raw-colour check, which imports it as
  `@c4visual/diagram-ui/test/strip-comments` (the package's one test export: an app may depend on
  a package, never the other way round). `test/strip-comments.test.ts` covers it.
- `test/theme.test.ts` checks the theme exports: the three paths exist, `theme.css` imports
  `fonts.css` then `tokens.css` and nothing else, and a tiny Vite build of a Tailwind entry in a
  temporary folder outside the repo (no `node_modules`, so no IBM packages) that imports
  `theme.css` emits all ten woff2 files, points every `url()` at them and carries the tokens.
- BPMN tests render through `test/bpmn-test-utils.tsx`, which renders inside `act` until the
  import has finished and loads the example's `order-to-cash.bpmn`; the SVG matrices, transform
  lists, `getBBox`, `rect.x` / `circle.cx` (the Modeler's label link) and canvas text metrics
  bpmn-js needs in jsdom come from `test/bpmn-svg-polyfill.ts` through the setup, i18next from
  `test/i18n.tsx`. The utils read the stylesheets from disk with Node APIs, because Vitest turns
  CSS imports, `?raw` included, into empty strings.
- `renderBpmnModeler` (same utils) waits until the Modeler has loaded and the first `onChange`
  (or `onError`) came, and returns the Modeler the view created (from a spy on
  `Modeler.prototype.importXML`); tests run commands through its services (`modeling`,
  `bpmnReplace`, `commandStack`, ...) inside `act`, as jsdom cannot drag. `parent` renders a
  wrapper, e.g. one that keeps `selection` in state. Without an `exporterVersion` it passes
  `TEST_EXPORTER_VERSION`. It also returns its `i18n`, `switchLanguage(locale)` (changes the
  language and resolves with the new Modeler once it has imported) and `lastImported()` (the XML
  of the last `importXML`). diagram-js-direct-editing reads and writes
  the editor's `innerText`, which jsdom keeps as a plain property: tests set that, not
  `textContent`. Each test creates one Modeler (0.1 to 0.5 s).
