# Rules

- **Audience mode** (Management / KeyUser / Expert) is a presentation preset stored per user, with
  the default taken from the role (viewer, admin → Management). Never use it for authorization:
  the server decides, and the UI only hides what the API reports as unavailable. It follows the
  user: `preferences/audience.ts` reads it with the user's preferences
  (`userPreferencesQuery`, `GET /api/v1/me/preferences`, TanStack Query key `["preferences",
  userId]`) and `AudienceProvider` writes a choice there (`PUT`, the whole set: the other fields
  as last read go along; one write at a time, mutation scope `user-preferences`) and into this
  browser's localStorage keyed by user id. The write starts from a fresh read
  (`readUserPreferencesForWrite`, `staleTime: 0`: it shares a read under way and otherwise reads
  again, however young the cached read, since another tab or device may have changed a field;
  the mode, the colour profile and the mail switches all use it) and sends nothing without one, since `{ audience }` alone would clear a stored language and theme;
 a later write of language or theme does the same. The mode shown is the choice made in
  this page, else the server's (`resolveAudience`), else this browser's (the server unreachable,
  or a choice from), else the role's default; a failed write keeps the choice in the
  page and the browser. Without a session it is the anonymous user's, in this browser only. Only
  that module knows where it lives; `test/helpers.tsx`'s `mockApi` serves the two routes as the
  server does (`preferences` fixture, `storedPreferences()`; `preferencesRead` holds the `GET`
  back).
- **Edit entries and the mode**: Management mode hides the edit entries, whatever
  the role, as "Prüfung" carries no actions besides comments there. Every edit entry (the edit
  panel "Änderung vorschlagen" and the section edit modes of Mein Bereich, "BPMN bearbeiten",
  "Verknüpfung bearbeiten", "Diagramm anlegen", "Neuer Prozess", "Meine Vorschläge", and the
  upload: `UploadButton` "Hochladen", the palette's `UploadCommandGroup`, the diagnostics list's
  upload hint, all through `UploadProvider`'s `available`) shows only when
  `showsEditEntries(audience)` (Key-User and Expert mode) **and** its role rule allow it. Admins
  start in Management mode, so they switch modes to edit. A page opened by its address (the process
  editor, the Expert editor) follows the role, so switching modes there never drops unsaved
  changes.
- Theme (`light`/`dark`/`system`, `THEME_PREFERENCES` of the contract) and language are
  per-browser preferences (localStorage); the server's preferences have fields for both,
  which the app neither reads nor writes yet. Language: stored choice → browser language → the session's `defaultLocale`
  (`<WorkspaceLanguage>`, not stored) → German.
- Every route that shows model data has the ref in its URL, so deep links stay valid.
- **Recorded moves**: every `commitChanges`, `createProposal` and
  `commitToProposal` caller either sends its recorded moves as `movedPaths` or never moves a file.
  The DSL editor (`features/editor/save-dialog.tsx`: `saveRequest`, `proposalCommitRequest`,
  `createProposalRequest` of `save.ts`) sends `recordedMoves`. The process editor
  (`features/process-edit/save-dialog.tsx`: `processCommitRequest`,
  `processProposalCommitRequest`, `processProposalRequest`, `processExpertProposalRequest`)
  never moves a file: `processFileChanges` diffs the loaded files against the working copy, which
  gets only link operations (no planner of the edit vocabulary deletes a file, ADR-0022) and the
  drawing's `.bpmn` (a new diagram at another path adds a file, the old `.bpmn` stays), so its
  `delete` is empty and nothing pairs as a move. The guided forms and "Neuer Prozess"
  (`features/edit/use-edit.ts`: `createProposal` and `commitToProposal` with `source:
  "operations"`) send operations, whose bodies have no `movedPaths`: the server plans them, and
  the plans (with `extraChanges`, upserts of the template only) delete no file. A new channel that
  deletes or moves a file sends its moves as the editor does.
- **Dialog footers**: every dialog's button row carries `border-border border-t px-[18px]
  py-3`, the 1px top line of the approved designs, also on a short confirmation with only a
  sentence (header divider and footer line meet). The base row is
  `flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3`; `ReviewFooter`
  (`features/proposals/review-submit.tsx`) adds `items-center` for its reason line. A new dialog
  keeps the border classes; its test checks `border-t` on the buttons' parent.
- **Dialog focus**: `DialogContent` (`components/ui/dialog.tsx`, also the palette's
  `CommandDialog`) returns the focus, once the dialog has closed, to the control that had it when
  the dialog opened: the app's dialogs are controlled and have no `DialogTrigger`, and Radix
  returns the focus only to a trigger. It remembers `document.activeElement` in
  `onOpenAutoFocus` (before the caller's handler) and, in `onCloseAutoFocus` after the caller's
  handler, focuses it unless the caller prevented the event, the control left the document or
  something else took the focus (the `<body>` guard of `LeaveDialog`). A dialog that opens
  while another one closes (a palette entry that opens the upload dialog) finds the focus on
  `<body>` and takes over the closing dialog's opener (the module's `handover`). A new dialog needs
  no focus code; one that sends the focus elsewhere calls `event.preventDefault()` in its
  `onCloseAutoFocus` (`test/dialog-focus.test.tsx`).
- **Dialog height**: the `DialogContent` panel is at most `calc(100dvh-108px)` high and scrolls
  itself (`overflow-y-auto`): Radix locks the page's scrolling and the panel is fixed, so a
  taller one would hide its button row. A dialog that passes only a width needs nothing more; one
  with its own flex layout and inner scrolling sets its own `max-h-*`/`h-*` and overflow classes,
  which replace the base ones (`test/dialog-panel.test.tsx`).
- **Page titles and the route announcement** (`theme/page-title.ts`): the browser tab
  reads "<page> · C4visual · <name>", with the ref before "C4visual" on a ref other than `main`
  (`refDisplayName`: "Order-to-Cash · scenario/erp-2027 · C4visual"). `PageHeader` and
  `StatusPanel` name the page with `usePageTitle(name, ref?)`: a `title` that is a string, else
  the header's `documentTitle` prop (the plain name of a title with markup: process, element,
  Stammdaten object, Mein Bereich, the process editor), so a new page gets its title from its
  header. `BrandingValueProvider` is the one writer of `document.title` (`pageTitle(page,
  documentTitle(name))`; without a mounted header the branding's title alone).
  `RouteAnnouncer` (`components/shell/route-announcer.tsx`, in the root route, outside the
  shells) is one visually hidden `aria-live="polite"` region that reads `shell.pageAnnouncement`
  ("Seite: <page>", the same name and ref) once the resolved path has changed: not for the first
  page, not for search params (the landscape's level and focus), and not again for the tabs of
  one page, whose name stays. The text is state, set in an effect: on a path change
  (`resolvedLocation.pathname`), and for a name that arrives later (with the data) while the
  search params are still those the path change arrived with (`location.searchStr`, which a
  navigation changes before the page renders the new params). A change of search params that
  renames the page (a drill-down's header names the focus) changes the tab title and leaves the
  region's text. It moves no focus (the
  skip link targets `<main id="content">`).
  Tests: `test/page-title.test.tsx`; `test/branding.test.tsx` pins the titles with branding.
- Heavy work (view derivation, ELK, and Langium) runs in Web Workers; the main thread stays
  responsive. The Datenhoheitsmatrix alone (`deriveMasterDataMatrix`, a linear pass with no
  layout) is derived on the main thread.
- **CSP**: the server sends a Content-Security-Policy with every file of the build
  (`apps/server/src/web/security-headers.ts` explains each directive): own origin only, no inline
  scripts, no `eval`/`new Function`, no framing; inline styles are allowed. So `index.html` keeps
  no inline script, event handler or style (`test/csp.test.ts`), workers are files
  (`new Worker(new URL(…), import.meta.url)`, never `blob:`), and nothing is fetched or loaded
  from another origin (fonts and images included; `data:` images are fine, `data:` fonts are not:
  `vite-plugins/same-origin-fonts.ts` fails the build on a font URL to another origin or `data:`;
  `vite-plugins/font-license-guard.ts` on a font file under an unchecked license, see Editor).
  `vite.config.ts` aliases `zod` to `src/lib/zod-jitless.ts`, which turns off zod's `new Function` probe before the
  first schema is built (in `main.tsx` it would run after the shared chunk's schemas). Vite's dev
  server sends no CSP, so check CSP-relevant changes against the built app; the E2E suite runs
  against the Docker image, under the policy.
