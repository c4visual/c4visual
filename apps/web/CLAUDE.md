# apps/web

The React SPA for all audiences. `apps/server` serves it from `dist/` (`C4V_WEB_DIR`, index.html
for deep links, immutable `/assets/*`); in development Vite serves it and proxies `/api`. It never
authorizes anything: the server decides, the UI only hides what the API reports as unavailable.
Feature detail is in `notes/` (below): read the matching note before changing that code.

## Run

```sh
pnpm --filter @c4visual/web dev        # Vite on :5173, /api proxied to apps/server on :3000
pnpm --filter @c4visual/web build      # vite build → dist/
pnpm --filter @c4visual/web generate   # route tree (also run by turbo before typecheck/test/build)
pnpm --filter @c4visual/web test       # Vitest + Testing Library (jsdom)
pnpm e2e                               # root: Playwright E2E (e2e/) against the compose stack
```

## Rules

- **Audience mode** (Management/KeyUser/Expert) is a presentation preset per user (default from
  the role; viewer, admin → Management), never authorization. Only `preferences/audience.ts` knows
  where it lives; a preferences write starts from a read and sends nothing without one, since a
  partial `PUT` clears the other fields.
- **Edit entries** (every "Änderung vorschlagen", section edit mode, "BPMN bearbeiten", upload, …)
  show only when `showsEditEntries(audience)` **and** their role rule allow it; Management mode
  hides them for every role. A page opened by its address follows the role.
- Theme and language are per-browser preferences (localStorage). Language: stored choice →
  browser → session `defaultLocale` → German.
- Every route that shows model data has the ref in its URL. Link with typed routes
  (`<Link to="/r/$ref/landscape" params={{ ref }}>`); switch the current page's ref with
  `useRefNavigation()`. `src/generated/route-tree.gen.ts` is committed and never edited.
- Server state only through TanStack Query (`lib/api.ts`); no global stores for model data, no
  direct `fetch` in components. Per-ref queries use keys under `refQueryKey(ref)`; a commit
  invalidates that prefix and `refsQuery`.
- **Recorded moves**: every `commitChanges`, `createProposal` and
  `commitToProposal` caller sends its recorded moves as `movedPaths` or never moves a file; a new
  channel that deletes or moves a file sends its moves as the editor does.
- Heavy work (view derivation, ELK, Langium) runs in Web Workers; only the Datenhoheitsmatrix is
  derived on the main thread. Workers listen with `addEventListener`, never
  `self.onmessage` (elkjs uses it).
- **CSP** (`apps/server/src/web/security-headers.ts`): no inline script, handler or style in
  `index.html` (`test/csp.test.ts`), no `eval`/`new Function`, workers are files
  (`new Worker(new URL(…), import.meta.url)`, never `blob:`), nothing loaded from another origin
  (fonts and images included; no `data:` fonts). `zod` is aliased to `src/lib/zod-jitless.ts`.
  Vite's dev server sends no CSP: check such changes against the built app.
- **Bundle guard** (`vite-plugins/editor-bundle-guard.ts`): Management and KeyUser pages
  never download the editor or the modeler; Monaco, Langium, the LSP packages and the bpmn-js
  Modeler load only lazily, never from the entry or its static imports. Import
  `monaco-editor/editor/editor.api` plus features, never the bare entry; the Monarch grammar from
  `@c4visual/dsl/monarch`, never the dsl main entry. Raising a budget (`EDITOR_BUDGETS`) is a
  decision: say why in the PR with measured numbers and update the table in
  [notes/editor.md](notes/editor.md).
- No monaco-languageclient or `@codingame/monaco-vscode-*` (LGPL `jschardet`,
  [ADR-0028](../../docs/adr/0028-monaco-without-monaco-languageclient.md)); use the LSP package
  versions Langium brings. Monaco's worker via `?worker`, never `getWorkerUrl`. No TextMate and no
  `advanced-wasm` diff algorithm (no `wasm-unsafe-eval`). Every new diff editor use gets a
  real-browser check under the CSP.
- **Fonts** ([ADR-0019](../../docs/adr/0019-ofl-font-files.md)): IBM Plex files bundled unmodified
  from diagram-ui's `theme/fonts.css`, never from a CDN; a new weight or subset is a rule there and
  in `test/fonts.test.ts`. `vite-plugins/same-origin-fonts.ts` and `font-license-guard.ts` fail the
  build on another origin or an unlisted font; a new font file needs a decision and an entry in
  `scripts/embedded-licenses.mjs`. Never subset, convert or edit the codicon font
  ([ADR-0027](../../docs/adr/0027-codicon-font-file.md)).
- **Design tokens**: diagram-ui's `tokens.css` is the only file with raw colour values (tests
  enforce none in `src/`); use the Tailwind token classes or `var(--c4v-…)`, never hex values or
  Tailwind's default palette (removed). Branding changes only the accent tokens, never severity
  colours or `on-accent`.
- **Design** ([ADR-0012](../../docs/adr/0012-ui-design-direction.md),
  [docs/design/README.md](../../docs/design/README.md)): check the approved designs and their
  open points before inventing styles; propose visual changes in words before changing the look.
- **i18n**: all text in de + en, no hard-coded strings in components; `t()` keys are type-checked
  (`src/i18n/i18next.d.ts`) and "no hard-coded strings" tests render with marked resources. Texts
  live in their feature's section of `ui.json` (`shell.*`, `explore.*`, `edit.*`, …). Diagnostic
  messages go only through `features/diagnostics/render.ts` (`@c4visual/diagnostic-text`,
  ADR-0029), not i18next.
- Technical ids (element keys, BPMN ids) only in Expert mode, in Plex Mono. Accessibility target:
  WCAG 2.2 AA; never present jsdom or DOM checks as screen-reader evidence.
- **Dialogs**: every button row carries `border-border border-t px-[18px] py-3` (its test
  checks `border-t`). `DialogContent` returns focus to the opener; a dialog that sends
  focus elsewhere calls `event.preventDefault()` in `onCloseAutoFocus`. One leave/discard dialog:
  `components/leave-dialog.tsx`.
- **Page titles**: a page names itself through `PageHeader`/`StatusPanel`
  (`usePageTitle`); `BrandingValueProvider` is the one writer of `document.title`.
- The BPMN views and the modeler keep the bpmn.io watermark visible (bpmn.io license).
- `useToday()` (`features/portfolio/today.tsx`) is the one place that reads the current day;
  tests fix it (`TEST_TODAY`).
- Horizontal table scrollers are positioned (`relative`); do not add nested overflow wrappers.

- **Tests** live in `test/*.test.ts(x)`; a file with a `vi.mock` goes into the isolated project
  `web-mocking` (`MOCKING` in `vitest.config.ts`). Workers share module state: reset global
  changes in `test/setup.ts`, restore spies, never mutate the shared compile result. Keep one-time
  warm-up at module level, never raise a timeout. Wait on the event with `test/settle.ts`
  helpers, not longer `waitFor`/`find*` timeouts; no role queries inside a poll over long
  lists. Expected errors stay off the console; a route error component or duplicate React
  keys fail any test. An answer a test only needs entered is pasted, not typed.
- **E2E**: texts from `@c4visual/i18n` by key (`e2e/support/texts.ts`), never copied wording;
  locate by role/name or the app's data attributes; import `test`/`expect` from
  `e2e/support/test.ts` (page errors and CSP violations fail). Deterministic: web-first waits,
  never time, no retries. Write specs use run-unique ids (`runId()`), never global counts.
  Screenshots are compared only in CI. After a Chromium, runner-image or intended look change,
  retake the guide screenshots (`docs/img/`, the README's in its `readme/`) with
  `pnpm e2e --retake-guides`, the baselines from the failed job's `playwright-report`.
- The OIDC mock image's `node:24-trixie-slim` major follows the Dockerfile's base: bump both
  (`scripts/base-images.test.mjs`). `scripts/ci.test.mjs` pins the e2e artifact steps.

## Map

```
index.html, public/      HTML entry, favicon; tsr.config.json: route generation
vite-plugins/            same-origin-fonts, font-license-guard, editor-bundle-guard
e2e/, playwright.config.ts   Playwright suite
src/main.tsx, app.tsx    entry (fonts, theme, i18n, query client, router); provider stack
src/router.ts            createAppRouter; routes/ file routes; generated/ route tree
src/index.ts             shareable setup: i18n, locale, branding helpers
src/components/ui/       shadcn components (owned, adapted to the tokens)
src/components/shell/    app shell: sidebar, top bar, palette, page header, status pages
src/components/auth/     sign-in page
src/features/views/      compiled model query, view worker, frame, panels, findings
src/features/landscape/  landscape page, drill-down, KPIs, filter bar
src/features/process-journey/  process list, journey, step links without BPMN
src/features/process-edit/     process editor: modeler, linking, findings, save, rebase
src/features/masterdata/, capabilities/, element/, my-area/   other view pages
src/features/catalog/    Architektur: catalog tree, overview, the tables, Datenquellen and table pages
src/features/kpis/       Kennzahlen: KPI catalogue, report inventory, KPI and report pages, the coverage report „Herkunft“
src/features/portfolio/  well-known properties, useToday
src/features/diagnostics/, upload/, import/   diagnostics list and renderer, upload, spreadsheet import
src/features/proposals/  Prüfung: list, review page, Gespräch, actions, refresh, local elements
src/features/edit/       guided-form plumbing, edit panel, forms, section edits, "Neuer Prozess"
src/features/editor/     Expert DSL editor: files, save, rebase, drafts, preview, Monaco, LSP
src/features/working-copy/   live compile of unsaved changes (worker + language server)
src/features/scenarios/  scenarios, snapshots, comparison, scenario sync
src/features/account/, admin/, demo/, interviews/   their pages
src/lib/                 api client, auth, drafts, query client, refs and small helpers
src/i18n/, preferences/, theme/   i18n, preferences + audience, CSS, branding, titles
test/                    Vitest files and helpers (helpers.tsx, settle.ts, example.ts)
```

## Notes

- [Stack](notes/stack.md): before changing a library.
- [Run](notes/run.md): the package's commands.
- [Structure](notes/structure.md): read before adding or moving a module.
- [Routes](notes/routes.md): before changing routes, navigation or the palette.
- [Review: diagnostics and upload](notes/review-diagnostics-and-upload.md): before changing diagnostics, upload or import.
- [Prüfung: the proposal list](notes/pruefung-the-proposal-list.md): before changing the proposal list, its filters or rows.
- [Prüfung: the badge and the unread markers](notes/pruefung-the-badge-and-the-unread-markers.md): before changing proposal activity, the badge or unread dots.
- [Prüfung: the tabs and Lokale Elemente](notes/pruefung-the-tabs-and-lokale-elemente.md): before changing the review tabs or local elements.
- [Prüfung: the review page of a proposal](notes/pruefung-the-review-page-of-a-proposal.md): before changing the proposal review page, its slots or redaction.
- [Prüfung: the Gespräch of a proposal](notes/pruefung-the-gespraech-of-a-proposal.md): before changing proposal comments and Rückfrage.
- [Prüfung: the actions of a proposal](notes/pruefung-the-actions-of-a-proposal.md): before changing merge, decline, withdraw or title edits.
- [Prüfung: refreshing a proposal and its conflicts](notes/pruefung-refreshing-a-proposal-and-its-conflicts.md): before changing the refresh and conflict dialog.
- [Sign-in](notes/sign-in.md): before changing the session guard, `/login` or sign-out.
- [MCP sign-in: the consent page (ADR-0034)](notes/mcp-sign-in-the-consent-page.md): before changing `/oauth/consent`.
- [Account: API tokens](notes/account-api-tokens.md): before changing the API token page and dialogs.
- [Administration: AI assistant](notes/administration-ai-assistant.md): before changing the AI settings page.
- [Interview project briefing (ADR-0017)](notes/interview-project-briefing.md): before changing the Projektbriefing panels or their audit and notice texts.
- [Administration: Spiegelung](notes/administration-spiegelung.md): before changing the mirror status page.
- [Email notifications (ADR-0036)](notes/email-notifications.md): before changing the notification and mail pages.
- [Scenarios and snapshots](notes/scenarios-and-snapshots.md): before changing the ref switcher or scenario dialogs.
- [Scenario diff view](notes/scenario-diff-view.md): before changing comparison, the change overlay or ghosts.
- [Beispielunternehmen laden](notes/beispielunternehmen-laden.md): before changing the demo load.
- [Public demo (ADR-0037)](notes/public-demo.md): before changing the public-demo banner or visitor.
- [Administration: role mappings](notes/administration-role-mappings.md): before changing role mappings.
- [Administration: audit log and all tokens](notes/administration-audit-log-and-all-tokens.md): before changing the audit page or all-tokens list.
- [Administration: direct roles and offboarding](notes/administration-direct-roles-and-offboarding.md): before changing direct roles or offboarding.
- [Local accounts (ADR-0038)](notes/local-accounts.md): before changing local accounts or the password pages.
- [Administration: Personen](notes/administration-personen.md): before changing the person access page.
- [Guided edits: the plumbing](notes/guided-edits-the-plumbing.md): before changing guided forms, the edit panel or section edits.
- [Design tokens](notes/design-tokens.md): before changing tokens, fonts or branding.
- [Rules](notes/rules.md): the full text of the package-wide rules above.
- [Views](notes/views.md): before changing the view worker or view pages.
- [The process map on Prozesse](notes/process-map.md): before changing the map section, its address, area chips or the list's area filter.
- [Architektur: the tables](notes/architektur-the-tables.md): before changing the interface catalogue, process matrix or CSV.
- [Architektur › Datenquellen](notes/datenquellen.md): before changing the Datenquellen tab, a table's page, the table list download, a system page's „Tabellen“ or `views/ui/breaks.tsx`.
- [„Was hängt an diesem System?“](notes/system-dependents.md): before changing a system page's dependents, its Überblick link or tile.
- [Element pages](notes/element-pages.md): before changing an element page's card, rail or header buttons.
- [„Herkunft der Zahlen“](notes/lineage-diagram.md): before changing the lineage diagram page or its „Herkunft als Diagramm“ links.
- [Kennzahlen and Berichte](notes/kpis.md): before changing the KPI catalogue, the report inventory, their pages or Mein Bereich's KPI card and forms.
- [Stammdaten fields and records](notes/stammdaten-fields-and-records.md): before changing the Stammdaten tabs, „Felder“, Bewegungsdaten, record pages, the data model diagram or Mein Bereich's field card and form.
- [Matrices that fit the window](notes/matrices-fit-the-window.md): before changing the Datenhoheitsmatrix, the Busmatrix, „Prozesse × Systeme“, their columns, the folding objects, the axis switch or the shell's fill mode.
- [View exports](notes/view-exports.md): before changing `features/export` or a view's Export menu.
- [Process editor](notes/process-editor.md): before changing the process editor, linking, save or rebase.
- [Editor](notes/editor.md): before changing the DSL editor, Monaco, the guards or the working copy.
- [Design reference](notes/design-reference.md): where the approved designs live.
- [Tests](notes/tests.md): read before writing or changing Vitest tests and helpers.
- [E2E (Playwright, `e2e/`)](notes/e2e.md): before changing E2E specs or baselines.
- [Interview invitation UI](notes/interview-invitation-ui.md): before changing invitation management.
- [Scoped participant entry](notes/scoped-participant-entry.md): before changing the participant routes and shell.
- [Bounded pasted-note answers](notes/bounded-pasted-note-answers.md): before changing pasted-note answers.
- [Interview evidence in proposal review](notes/interview-evidence-in-proposal-review.md): before changing interview evidence on the review page.
- [Interview chat and deterministic consent](notes/interview-chat-and-deterministic-consent.md): before changing the interview chat or consent.
- [Compose interview lifecycle](notes/compose-interview-lifecycle.md): before changing the interview lifecycle, guide screenshots or the README's screenshots.
- [Betrieb und Portfolio](notes/betrieb-und-portfolio.md): before changing portfolio properties or findings.
- [Compact property controls](notes/compact-property-controls.md): before changing the filter menu or fact lists.
- [About C4visual](notes/about-c4visual.md): before changing the about dialog.
- [Installed help](notes/installed-help.md): before changing the Help entry and guide links.
- [Release-review polish](notes/release-review-polish.md): before changing the language and property formatting it settles.
- [Accessibility follow-up](notes/accessibility-follow-up.md): before changing accessibility semantics or statement.
- [Landscape answers](notes/landscape-answers.md): before changing "Einfärben nach", "Umfeld zeigen" or the edge sheet.
- [Colour profiles (ADR-0039)](notes/colour-profiles.md): before changing Administration · Farben, the profile select or the profile choice.
- [Linked processes (ADR-0048)](notes/linked-processes.md): before changing a linked step's marker or card, „Genutzt von“ or `?step=`.
- [Process comments (ADR-0044)](notes/process-comments.md): before changing `features/process-comments`, the comment rail, markers or the overview „Kommentare“.
