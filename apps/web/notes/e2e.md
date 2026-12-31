# E2E (Playwright, `e2e/`)

The first-run journey in a real browser against the Docker deployment:
login → upload the example → the four views render → the Order-to-Cash journey shows the
CRM → ERP Medienbruch; plus `get_process_journey("o2c")` over the MCP endpoint, and viewers,
keyusers and experts signing in via OIDC. The specs that change the repository run
after them in the `writes` project. "Write paths and their tests" at the end of this section maps
the write paths to their specs and tests: a new one adds its row.

- **Run:** `pnpm e2e` (root, `scripts/e2e.mjs`; CI job `e2e`) builds the image, starts
  `compose.yaml` as project `c4visual-e2e` with empty volumes and a random local admin, waits for
  health, runs `playwright test` here and tears the stack down: containers, volumes, the mock
  images and the image it built, passed or failed. Options: `--port <n>` (default
  3998), `--project <name>` (compose project, default `c4visual-e2e`), `--image <tag>` (default
  `c4visual:e2e`), `--no-build` (starts an image a run with `--keep-image` or `--keep` left),
  `--keep` (prints the admin password and the `down` command), `--keep-image`;
  arguments after `--` go to Playwright (`pnpm e2e -- -g journey`). Parallel sessions on one
  machine each pass their own project, image and port (`pnpm e2e --project c4visual-e2e-151
  --image c4visual:e2e-151 --port 3151`), so none tears down or rebuilds another's stack;
  `pnpm docker-smoke` takes the same three options (defaults `c4visual-smoke`, `c4visual:smoke`,
  3999). Both start the stack through `scripts/compose-stack.mjs` (`createStack`: env file,
  build, admin hash, up, logs, down), so a change to how the deployment starts is made there once.
  Needs Docker and the Playwright browsers once:
  `pnpm --filter @c4visual/web exec playwright install chromium firefox webkit`. Report: `playwright-report/`
  (traces of failed tests), uploaded by CI on failure.
- **Firefox and WebKit:** after the shared setup, each browser signs in as an Expert, exports
  the data ownership matrix, restores a persisted DSL draft and appends a BPMN task. These
  projects leave the Git model intact and finish before the shared stack's write suite.
  Run just this path with `pnpm e2e -- --project firefox --project webkit`.
- **OIDC:** `e2e/compose.oidc.yaml` is layered over `compose.yaml`: the mock OIDC provider of the
  server tests (`apps/server/test/mock-oidc-provider.ts` with its sign-in page, copied into a
  small image) shares the c4visual container's network and is published on 127.0.0.1 one port
  below the stack (`--port 3998` → 3997), so the server and the browser use one issuer URL
  (`http://127.0.0.1:3997/realms/c4v`); `scripts/e2e.mjs` (`oidcSettings`) sets the server's
  `C4V_OIDC_*` and passes the provider's origin as `C4V_E2E_OIDC_URL`. Its users
  (`e2e/support/oidc.ts`: `viewer`, `keyuser-vertrieb`, `keyuser-einkauf`, `expert`, `admin`,
  each with an IdP group) and the role mappings of those groups are set up by `oidc.setup.ts`;
  `signIn(page, user, path)` signs one in through the app's redirect and the IdP's page.
  With OIDC configured, the local admin signs in on `/login?method=local`. The mock's image
  (`node:24-trixie-slim`, tag only) follows the major of the Dockerfile's digest-pinned `base`:
  bump both together (`scripts/base-images.test.mjs`).
- **The knowledge container** (`e2e/compose.knowledge.yaml`, `knowledgeSettings`): the suite's stack has it, the others do not. `scripts/e2e.mjs` bundles the real program with a start file
  that hands over an invented wiki in code (`apps/knowledge/test/e2e`); `writes/knowledge-site.spec.ts` reads it. The real image is `pnpm docker-smoke`'s.
- **Against another server:** `pnpm --filter @c4visual/web e2e` with `C4V_E2E_BASE_URL` (its
  `C4V_PUBLIC_URL`; default `http://127.0.0.1:3000`), `C4V_E2E_ADMIN_USERNAME` and
  `C4V_E2E_ADMIN_PASSWORD` (`e2e/support/env.ts`). The setup uploads to `main`, so the repository
  must be empty, and `C4V_E2E_OIDC_URL` must name its mock IdP. To iterate on specs, keep a
  stack (`pnpm e2e --keep`) and run them again with the printed credentials and IdP URL and
  `-- --project=chromium --no-deps` (the setup's session, users and mappings are reused; the
  write specs: `--project=writes --no-deps`).
- **Layout:** `playwright.config.ts` has three projects: `setup` (`oidc.setup.ts`: the IdP's users
  and their role mappings, see OIDC; `upload.setup.ts`: sign in through the local form, check
  that Management mode (the admin's default) offers no "Hochladen" and switch to Key-User mode,
 upload `examples/muster-fertigung` zipped with its folder through the dialog, check
  the preview's counts against the README's expected diagnostics and that its Medienbruch reads by
  name (no `o2c`, no `Task_…`), commit, switch back to Management mode, save the session to
  `e2e/.auth/admin.json`, git-ignored), `chromium` (`*.spec.ts` outside `writes/`, signed in with
  that state, run in parallel: `views.spec.ts` (the landscape starts as Management's overview
  of collapsed bands, "Alle aufklappen" shows the systems and a chevron collapses one band again;
  the click-through by single clicks, from the collapsed overview by department the open
  button of Vertrieb, of the ERP and of the ERP in its context down to its modules, back through
  the breadcrumb, and a card's details inside the diagram panel; each view opened from the sidebar, also Mein
  Bereich, switched to Vertrieb, and Architektur with its catalog tree and ERP's element page;
  Architektur's two tables, Schnittstellen with a filter and the saved CSV file,
  Prozesse × Systeme with a cell that opens the journey with its steps marked; the journey's Medienbruch on the BPMN task, in the step details and as the handover edge;
  the landscape starts at `READABLE_ZOOM`, Fit shows all of it, and the first real double click on
  ERP opens its context although the element panel narrows the canvas between the clicks;
  after Tab and each arrow key the focused landscape item lies inside the expanded diagram
  (`collapsed=none`, so the graph has off-screen items at zoom 0.8 rather than Management's small
  collapsed overview at zoom 1), Escape
  in the palette returns the focus to the search field, and the tab's title and the route
  announcement follow the page), `mcp.spec.ts` (the
  MCP SDK client over Streamable HTTP with the session cookie; 401 without one),
  `security-headers.spec.ts` (the shell and its assets carry the CSP, nosniff and the
  Referrer-Policy), `company-size.spec.ts` (in a 1024×560 window the Datenhoheitsmatrix
  scrolls inside its panel with the header row and the first column in place and the page never
  scrolls sideways; at 1024px the capability map starts at a zoom of at least 0.8 and its domains flow into columns; a KPI
  tile opens the process of its Medienbruch and the review tab of the shadow IT),
  `my-area.spec.ts` (Einkauf's "Wer nutzt was", light and dark: every chip inside
  its role card, "Lieferantenbewertung.xlsx" cut with an ellipsis; long single words, renamed
  in the model the page loads, cut inside the role card, the panel and the table without scrolling,
  while "Vertriebsinnendienst" stays whole; such words broken inside the finding card, the
  process card and the panel, measured per line of the word), `bpmn-view.spec.ts` (BpmnView on the Order-to-Cash journey, light and dark, opened from the landscape once IBM Plex
  Sans is loaded, since bpmn-js measures its label lines at import. Its sidebar navigation waits
  for the process-list URL and heading before selecting the strict process card: the
  landscape may contain several legitimate links with that process name. It checks the figure against its
  screenshot baseline, the bpmn.io watermark on top at its centre and corners (`elementFromPoint`),
  every badge row and data line inside its task's lane and off the other cards and labels, a click
  on the card selects the task (the overlay must not intercept it), Tab moves through the
  tasks in reading order with a visible `:focus-visible` ring inside the diagram) and
  `oidc.spec.ts` (without the admin's state: a viewer, a Vertrieb keyuser and an expert sign in via OIDC; the start mode per
  role, no upload button for viewers (the server refuses their uploads), the upload button for the
  keyuser, who stages a file of their own department (201; staging writes nothing, the proposal is
  `writes/keyuser-upload.spec.ts`) while their files outside it (another department's, the catalog)
  the department scope refuses (`forbidden` with `details.reason: "department"`, not the role
  check's `forbidden` without details), and a viewer switches to Expert mode and English and sees
  the element key; `tEn()` of `e2e/support/texts.ts` for the English texts)) and `writes` (see Write
  specs). `e2e/tsconfig.json` adds the Node types; `pnpm typecheck` checks both projects. Vitest
  excludes `e2e/`.
- **Rules:** texts come from `@c4visual/i18n` by key (`e2e/support/texts.ts`, `t()` typed like the
  app, browser locale `de`), never copied wording; locate by role and accessible name, or by the
  stable data attributes the app already renders (`.react-flow__node[data-id]`,
  `.react-flow__edge[data-id]`, `data-edge-label`, `data-code`, `data-element-id` of bpmn-js).
  Import `test`/`expect` from `e2e/support/test.ts`: an uncaught page error fails the test, and so
  does a CSP violation (a console error naming the policy; an init script reports the caught ones
  of the `securitypolicyviolation` event as such a line). A page the spec opens itself (a second
  browser context) gets the same check from `guardPage(page)`, which returns the check to run at
  the end.
  The `page` fixture also detaches the page's routes when the test ends (`releaseRoutes(page)`:
  `page.unrouteAll({ behavior: "ignoreErrors" })`). A test ends when its last assertion
  holds, not when the page is idle: a request sent late (a second session reload, a refetch) may
  still be inside its `page.route` handler, between `route.fetch()` and reading that answer's
  body, and closing the context disposes the answer ("apiResponse.json: Response has been
  disposed" failed interview-invitations' mutation 403 test that way). Not `behavior: "wait"`: a
  handler that holds its request on purpose would never let the test end. A spec whose own page
  keeps such a handler to the end calls `releaseRoutes` before it closes that context.
  `e2e/route-release.spec.ts` holds a handler until the context has closed and passes only with
  the release.
  Deterministic: wait for state with web-first assertions, never for time; no retries. The
  `chromium` specs only read after the setup's upload, so they stay independent of each other.
- **Screenshot baselines:** `toHaveScreenshot` of one element (not the page), with
  `animations: "disabled"`, the pointer moved off it and a small `maxDiffPixelRatio`. The
  committed baselines are `<spec>-snapshots/<name>-chromium-linux.png`, taken on the CI runner
  image (`.github/runner/Dockerfile`), whose Chromium and system fonts they depend on. The
  screenshot is compared in CI only (`ignoreSnapshots: !ci` in `playwright.config.ts`): a local
  `pnpm e2e` skips `toHaveScreenshot` and runs every other assertion, so it writes no
  `-win32` file (`.gitignore` excludes `-win32` and `-darwin` snapshots anyway). After a
  Chromium bump (Playwright) or a change of the runner image, the comparison may fail on pixels
  alone: take the baselines again the same way. After an intended change of the look, take the Linux files from CI again: the
  failed e2e job's `playwright-report` artifact holds each `-actual.png`.
- **Review screenshots in CI:** a spec that writes a PNG for a reviewer to look at
  (`TestInfo.outputPath`) needs no CI change: right after a failed primary suite, the step "Upload
  the review screenshots" keeps every `apps/web/test-results/**/*.png` (never `.auth`) for 5 days
  as the artifact `review-screenshots`. A green run keeps none: artifacts count against the
  account's Actions storage ([ci-runner.md](../../../docs/process/ci-runner.md#artifacts)), and
  this one was about 90 % of a run's. To look at a passing spec's PNGs, run `pnpm e2e` locally:
  they stay in `apps/web/test-results` (your machine's fonts, not the runner's). The upload is
  optional (`if-no-files-found: ignore`), so moving or dropping such a capture never fails the
  job; add no per-story upload step or pin for one. `scripts/ci.test.mjs` pins the one step. The guides'
  images keep their own upload (`guide-screenshots`, also on failure only).
- **Write specs (`e2e/writes/*.spec.ts`, project `writes`):** every spec that saves,
  proposes, pushes, merges or creates tokens. They run after the whole `chromium` project
  (`dependencies`), one at a time (`workers: 1`), so the read-only specs see `main` as the setup
  uploaded it, and start with the local admin's state like `chromium` (`test.use({ storageState:
  { cookies: [], origins: [] } })` for a spec that signs its own users in). **Run-unique files and
  ids only, never global counts:** an earlier write spec has changed `main` already, and a kept
  stack runs them again, so a spec names everything it creates after one `runId()` (files,
  department and DSL ids, branches, token names) and checks only what carries it (the new node,
  its own proposal, `auditFor` with its id), never "3 proposals" or "12 systems". Helpers
  (`e2e/support/writes.ts`, `signIn` in `support/oidc.ts`): `runId(prefix?)` (a fresh
  `lower_snake_case` id, `e2e_3f9a0c1d2b`), `createToken(request, scopes, { runId }?)` (an API
  token of the session's user, named `e2e <runId>` after the spec's run id or a fresh one, one
  day; 201 with exactly those scopes, in any order),
  `tokenRequest(playwright, token)` (a request context with only `Authorization: Bearer`, no
  cookies: `use` defaults reach every request context), `git(args, { cwd, token, allowFailure })`
  (`execFile` without a shell; no system or global git config, a fixed author, `main` as initial
  branch, no prompts; `LANGUAGE` set to the suite's locale, which git sends as `Accept-Language`,
  so the server's push lines come in the language of `t()`; the token as HTTP Basic password in an
  `http.extraHeader` from `GIT_CONFIG_*` variables, never in the arguments or the URL; fails on a
  non-zero exit unless
  `allowFailure`, which resolves `{ code, stdout, stderr }`), `GIT_URL`
  (`<base>/git/c4visual.git`, ADR-0024) and `auditFor(request, { runId, origin })` (an admin's
  session; pages `GET /api/v1/admin/audit?origin=…&cursor=…` (`{ events, nextCursor }`)
  and keeps the events of that origin that name the run id; every write channel's spec asserts its
  own events with it) and `asAdmin(playwright, use)` (runs `use` with a request context of
  the local admin, the setup's state, and disposes it: setup, clean-up and `auditFor`) and
  `workspace(page, ref)` (`GET /api/v1/refs/:ref/workspace` with the session of a page,
  a browser context or a request context; 200 and the contract's `WorkspaceResponse` with a
  commit, or the test fails; `{ commit, files, file(path) }`, `files` a map by path and `file`
  throwing for a missing path; every write spec reads a ref's files through it). Work
  trees go to
  `test.info().outputPath()`. `writes/harness.spec.ts` proves the helpers: `signIn`,
  `createToken` and `tokenRequest` against the deployment, `git` (what it sends: the Basic header,
  the `Accept-Language`) and `auditFor` against local HTTP servers, a unit-level proof kept beside
  `writes/git-clone-push.spec.ts`, which runs both against the deployment.
- **Git spec (`e2e/writes/git-clone-push.spec.ts`):** clone and push over smart HTTP
  (ADR-0024) with the machine's git, each test with its own OIDC user, token and `runId`. An
  `expert` token `[read, propose, commit]` clones `main` (at the commit of
  `/api/v1/refs/main/workspace`) and pushes `departments/<runId>/<runId>.c4v` (a department, a
  role, a local system): the `remote:` lines are exactly `gitPush.accepted`, the summary (1 file,
  3 added, 1 new warning) and the link to `/r/main`; L1 of the landscape (`focus=org:<runId>`)
  shows the department group and its local system; `auditFor` finds one `ref-update` of `main`
  over git with the expert and the token's name. A tip with an unknown reference is refused with
  exactly the refusal, the `compile-errors` rule, the `C4V-REF-001` line (`file:line:column`, the
  message of `packages/i18n` plus its `diagnostics.didYouMean` hint, which names the department's
  own `<runId>.werkzeug`) and the validate hint; `main` stays and nothing is audited. An expert's `[read]` token clones, its push stops at git's
  403 (receive-pack's advertisement needs `propose`); a viewer's `[read]` token gets 403 on the
  clone (`Requires role expert`). A `[read, propose]` token's push to `main` is refused
  (`token-scope`); to `proposal/<slug>` it creates the proposal (title and description from the
  commit, origin `git`), prints `gitPush.proposalCreated` and the review link, which opens the
  review page. `remoteLines` keeps git's `remote:` lines with git's padding trimmed.
- **Editor spec (`e2e/writes/editor.spec.ts`):** the DSL editor as the OIDC `expert`, under
  the CSP, with a check of the workers' consoles too (`workerErrors(page)` of
  `e2e/support/editor.ts`, on `page.on("worker")`: an error there, such as a blocked eval or wasm,
  fails the test). Its Monaco helpers are in `e2e/support/editor.ts` (`editorUrl`, `source`,
  `statusAt`, `viewLine`, `goTo`, `tab`, `saveFromDialog`, `savedText`, `literal`), shared with the
  rebase spec. One test edits `vertrieb.c4v` without saving: a broken
  reference gets a marker (`.squiggly-error`, F8's `.marker-widget` with the German message and
  the code) and an "neu" row in the diagnostics panel, Ctrl+Space completes `crm`, the hover
  names it (kind, Schlüssel, Datei), F12 opens `catalog/systems.c4v` in a new tab at the
  declaration, Shift+F12 peeks at the references in every file that names it (four), and F2 on
  the department id is refused with `editor.rename.department_id`, Ctrl+. on `crmx` opens Monaco's
  quick-fix menu (`.action-widget`) with `editor.codeAction.replaceReference` (`crm`), and Enter
  fixes the reference, and the example's own warning
  in the file (C4V-PR-003 on `step Task_Auftrag`) is one `.squiggly-warning` that F8 from line 1
  opens. One creates `catalog/<runId>.c4v` (a system) and a
  department that uses it through "Neue Datei", follows the preview from the department (L1) to
  the system (its context), renames the system with F2 in both files, saves with Ctrl+S ("Keine
  neuen Fehler", one commit on main) and finds the new key on the landscape. One adds a broken
  reference: the save dialog names the error with both buttons disabled, and `POST
  /api/v1/refs/main/commits` with the same change set answers 422 `compile_errors`. One opens
  `/r/<commit id>/editor`: the read-only note, no Speichern or Verwerfen, a keystroke shows
  `editor.panel.readOnlyMessage` and changes nothing; Ctrl+P there opens `vertrieb.c4v` with the
  focus in its EditContext, not on `<body>`. How it drives Monaco 0.57: the input is an
  EditContext, `role="textbox"` named `editor.panel.source` (focusable, drawn with no size: never
  wait for it to be visible); `keyboard.insertText` types one input event, which Monaco runs
  character by character (it indents after `{`, closes a `{` or `"` typed at the end of a line
  and overtypes that closing character when it comes next); the cursor moves with Ctrl+G `<line>:<column>`, then the spec waits
  until the go-to-line input is hidden and the EditContext has the focus again (a key pressed
  while the input closes is lost); positions come from the status row (`editor.status.position`)
  and from the example's files, lines from `.view-line` (spaces drawn as no-break spaces, so match
  them with `s`); the hover is a mouse hover over the end of a line's text (a plain line is one
  token); type into the rename box only once it has the focus (before, Ctrl+A and the text go to
  the file). A refusal of the rename itself (`invalid_id`, `id_taken`) reaches Monaco's
  notification service, which the standalone editor only logs to the console; refusals before
  the box opens (`department_id`, `bpmn_id`, `not_found`) are drawn as Monaco's message. The
  preview canvas is an `application` named `editor.preview.canvas`. `auditFor` finds the save as
  one `ref-update` of main (origin `editor`, transport `rest`, the expert, `old` the head it
  loaded, `new` the commit the saved note names, both paths sorted); the refused save left none.
- **Editor rebase spec (`e2e/writes/editor-rebase.spec.ts`):** the rebase flow with
  the real diff editor. Two sessions: the local admin in a browser context of its own (the setup's
  state, `guardPage` and `workerErrors` on its page too) and the OIDC `expert`. The admin puts
  `catalog/<runId>.c4v` (four systems) on main over the API; both open it; the expert renames the
  fourth system, the admin the second and saves. The expert's save is refused (`ref_changed`),
  "main wurde inzwischen geändert" replaces the save dialog and names the new head, the file is a
  conflict, and "Im Vergleich bearbeiten" (pressed) and "Aktualisieren" open the comparison: the
  path row names the new head, the plain editor's host is hidden, and the diff editor fills the
  tab panel (width, at least 420px high), side by side with the admin's line on the left and the
  expert's on the right. Of the two revert arrows (`.gutter .gutterItem .codicon-arrow-right`,
  Monaco's DOM; its button texts are Monaco's, not ours) the first takes the admin's hunk; the
  save ends the comparison, and main's file has both renames. The hunks stay off line 1: there
  Monaco folds a small hunk's toolbar into a "…" menu, accepted as is (Editor, "Diff
  editor").
- **Editor polish spec (`e2e/writes/editor-polish.spec.ts`):** the live preview with the
  real workers, the OIDC `expert` on `catalog/systems.c4v` (no save): the canvas at least 300px
  high with the legend collapsed (the toggle shows and hides it), an unsaved rename in the
  preview, then "Vorschau groß öffnen" with that graph (canvas wider than 1000px and higher than
  600px, the watermark visible) at 1440x1100, inside the 16px gutters at 390x844, and at 900x450
  with the close button in the window and the watermark reachable in the scroll body; Escape
  returns the focus to the opener each time. main's commit and file stay unchanged, and no worker
  reports an error. It keeps three named PNGs (`editor-preview-large`, `-phone`, `-short`) as
  visual evidence for CI's report, no baseline.
- **Proposal file diff spec (`e2e/writes/proposal-file-diff.spec.ts`):** "Änderungen
  anzeigen" in a real browser under the CSP. Over the API (the local admin) a run-unique
  comment-only file goes on main, a proposal rewrites its comment, and main then renames the file;
  the review's `files` names the renamed path, `textFiles` the original one. In Expert mode the
  Dateien section shows no diff editor until the action opens it: side by side (each side wider
  than 150px, higher than 250px), insert and delete marks, the commit labels as the textboxes'
  names, each described by the Monaco exit hint, and typed text changes neither side. The
  proposal and main keep their files, closing returns the focus to the action, and the run
  declines the proposal and removes its files.
- **MCP propose spec (`e2e/writes/mcp-propose-change.spec.ts`):** a change proposed over MCP.
  The OIDC `keyuser-einkauf` creates a `[read, propose]` token (`createToken`); the MCP SDK's
  client sends only `Authorization: Bearer` (`connectMcp` of `e2e/support/mcp.ts`, also used by
  `mcp.spec.ts`, with `toolJson` and `toolError`). `get_file` reads `einkauf.c4v` on main; every
  edit goes in after the department's first line (`department einkauf "Einkauf" {`, checked to
  occur once). `propose_change` on `catalog/<runId>.c4v` answers `forbidden`; a role that `uses`
  an unknown id answers `compile_errors` with exactly that C4V-REF-001 (English message, file,
  line); a `local system <runId>` creates the proposal (`proposal/<n>`, the review URL, the
  introduced C4V-LOC-001, `get_proposal`: open, origin `mcp`, `org:einkauf`, `mine`), and
  `get_file` shows main at the same commit and text and the branch with the change. The `expert`
  then signs in on the review page (cookies cleared), merges with "Übernehmen" once it is enabled
  and sees the merged note; main's element page `/r/main/e/element:einkauf.<runId>` shows the
  system, and `get_file` on main and `get_proposal` (merged) confirm it over MCP.
  `auditFor` finds exactly the branch `propose_change` created (origin and transport `mcp`, the
  keyuser and the token, the commit it answered, `einkauf.c4v`); the refused calls left none.
- **Keyuser upload spec (`e2e/writes/keyuser-upload.spec.ts`):** the OIDC
  `keyuser-vertrieb` stages `departments/vertrieb/<runId>.c4v` (a contribution to the department
  with a `local system <runId>`) onto main through the API: the preview names the added file and
  `element:vertrieb.<runId>`, its C4V-LOC-001 and no error, `canCommit`. Proposing it
  (`…/uploads/<id>/propose`) answers 201 with an open proposal of origin `upload` on main's
  commit, `org:vertrieb`, no catalog, the keyuser as creator; the branch's workspace has the file,
  main's commit and files stay, the detail has the description and the `created` event. The
  keyuser withdraws it at the end, so a kept stack collects no open proposals of this spec. The
  scope refusals of the same keyuser are in `oidc.spec.ts`; the upload dialog's proposal flow
  is e2e-proposal-flow's.
- **Process editor spec (`e2e/writes/process-edit.spec.ts`):** the process editor under the
  CSP, with the workers' consoles checked as in the editor spec. Two serial tests: the OIDC
  `keyuser-vertrieb` opens `/r/main/process/o2c/edit?task=Task_Auftrag` (the selection opens
  bpmn-js's context pad), appends a task with `[data-action="append.append-task"]`, types its
  name (`E2E <runId>`) into the label editor (`.djs-direct-editing-parent`, Enter commits) once the
  save bar counts the new task (the live read of the drawing has run and left the label edit
  open) and checks the editor holds the whole name, reads the id bpmn-js gave it from its focus
  button (`data-bpmn-id`), links "ERP · Vertrieb" (the System menu button, named label plus
  value) and reads Kundenauftrag (the Liest group's "Daten hinzufügen") in the Verknüpfung
  panel, and sends it as a proposal ("1 Aufgabe neu", "0 neue
  Fehler", the dialog's gate; under the open save dialog a hit test at every context pad entry and
  at the watermark finds the dialog or its backdrop, never the canvas, `coveredByDialog`); the proposal's journey (`/r/proposal%2F<n>/process/o2c`) shows the
  system badge (`.djs-overlays[data-container-id=<id>] [data-chip="systems"]`) and main's commit
  and files stay as they were. Then the `expert` merges it on the review page ("Übernehmen", the
  closed note "Übernommen. …") and main's journey shows the task with its badge, in Expert mode
  by DSL path (`erp.vertrieb`). `auditFor` finds the proposal's branch by its title: one
  `ref-update` (origin `bpmn`, the keyuser, `old` `null`, both files). The step adds no finding (ERP · Vertrieb reads what the step
  before it writes), so the read-only specs also pass on a kept stack. A third test checks the
  bpmn.io watermark: with the palette and `Task_Rechnung`'s context pad open, the canvas is
  scrolled with the mouse wheel (diagram-js scrolls 0.75 px per wheel pixel) until the pad
  overlaps the watermark, and in light and dark (the top bar's theme toggle) the watermark is
  visible and answers `document.elementFromPoint` at its centre and near its corners. A fourth
  opens `?task=Task_Angebot` and `?task=Task_Rechnung` on a 390px phone: each task is
  scrolled in whole, clear of the palette and the watermark (`shownBesidePalette`), at the zoom
  of the start.
- **Process editor rebase spec (`e2e/writes/process-edit-rebase.spec.ts`):** the `expert` links
  `Task_Rechnung` of Order-to-Cash to Procure-to-Pay (drawn as a call activity) and does not save;
  the local admin commits `catalog/<runId>.c4v` to main through the API. "Speichern" is refused
  (`ref_changed`), "main wurde inzwischen geändert" names the new head, "Aktualisieren" keeps the
  drawing and the link, and the next save goes onto that head with both files. `afterAll` puts both
  files back and deletes the admin's, so the specs after it find Order-to-Cash as it was.
- **Proposal flow spec (`e2e/writes/proposal-flow.spec.ts`):**
  ADR-0023, seven serial tests (`mode: "serial"`; each goes on from the one before) around
  `departments/einkauf/<runId>.c4v`, a contribution to Einkauf with one local system per line
  that the local admin commits before the tests (`commitChanges` with the setup's state) and,
  with the third proposal's `<runId>_c.c4v`, removes again after them; after a failure it also
  declines the run's proposals that are still open (`declineProposal`), so Einkauf, its review
  queue and "Meine Vorschläge" look as before on a kept stack. The OIDC `keyuser-einkauf` uploads files from
  "Prüfung" ("Hochladen", one `.c4v` into the folder `departments/einkauf`; the preview's change
  chip and new system, no commit message, no "Übernehmen"; the number from "Vorschlag öffnen"):
  the file with a second system as proposal 1, "in Prüfung" on its page and "in Prüfung bei der
  IT" in "Meine Vorschläge"; the same file with another system on the same line as proposal 2 and
  a new file as proposal 3, both clean before the first merges. The `expert` comments on the new
  system (its diff row's button: anchored, counted) and merges proposal 1 (the closed note
  "Übernommen. …", the chip "übernommen"); proposal 2 then has a `content` conflict ("Konflikt",
  "veraltet", "Übernehmen" disabled with "Erst aktualisieren: …") and proposal 3 is stale but
  clean. The keyuser sees proposal 1 übernommen with the comment, gets the plain "muss
  aktualisiert werden" notice and no "Aktualisieren" on proposal 2, and refreshes proposal 3 from
  its stale note. The expert opens the conflict dialog from the Übernahme panel ("Im Vergleich
  bearbeiten" with git's markers). The comparison is Monaco's diff editor side by side in the
  dialog (narrower than 900px; main's version on the left without D, the merge on the right with
  it), and its revert arrows (`.gutter .gutterItem .codicon-arrow-right`), clicked until
  none is left, take main's version of every hunk: no marker is left. The hunks stay off line 1 (the
  department's line and A come first): there Monaco folds a small hunk's toolbar into a "…" menu
  (Editor, "Diff editor"). Then the expert replaces the text in the diff editor (focus on the
  textbox named `proposals.refresh.dialog.editLabel`, which Monaco and the textarea fallback both
  carry, Ctrl+A, `insertText` of the department's line with `{}`, ArrowLeft, `insertText` of the
  system lines without indentation: Monaco's auto-closed `}` would otherwise end up twice),
  refreshes and merges proposal 2, then merges proposal 3, stale again and still clean. The files
  are checked over `GET /api/v1/refs/:ref/workspace`: every system once, no conflict marker on the refreshed branch
  or on main. The seventh test reads the audit log: the three uploads (origin `upload`, the
  keyuser, each branch created with its one file) and eight `merge` events (three merges into
  main and the three branches deleted after them, by the expert; the keyuser's refresh of the
  third and the expert's of the second).
- **Guided form spec (`e2e/writes/keyuser-form-proposal.spec.ts`):**
  three serial tests around one `Werkzeug <runId>`. The OIDC `keyuser-vertrieb` opens Mein Bereich
  (`/r/main/my-area`): "Wir nutzen ein Werkzeug, das fehlt" is open, without the ID field, with
  its LOC-001 note; Name, Art "Excel-Liste" and "Wer nutzt es?" (the Außendienst by its key)
  preview the new tool with exactly one new finding (`[data-state="introduced"]` with
  `data-code` C4V-LOC-001, "Keine neuen Fehler", neither the id nor the file in Key-User mode);
  "Vorschlag senden" with a run-unique title gives the sent state, the number from "Vorschlag
  öffnen", an open proposal of origin `form` for `org:vertrieb` without the catalog (the branch
  has the `local system` and the role's `uses`, main has neither) and its row in "Meine
  Vorschläge", without a reload. The `expert` reviews it: the semantic diff names the tool, the
  Diagnosen table has one row (C4V-LOC-001, "neu"; `GET …/review` the same), a comment anchored
  on the tool, "Übernehmen"; main's file and element page have the system and its C4V-LOC-001.
  Then from "Prüfung", tab Lokale Elemente (`article[data-element]`, `data-finding`), "In den
  Katalog übernehmen" into "Neue Katalogdatei …" `catalog/<runId>.c4v` (the run id reaches the
  audit's paths): the key change, the files (neu, geändert), "Diagnosen · 1 behoben" with the
  resolved C4V-LOC-001, "Übernehmen", "Gespeichert"; the row leaves the list, main's
  `…/diagnostics?code=C4V-LOC-001` names neither key, and the element route has the catalog key in
  that file. `auditFor` finds the proposal's create (origin `form`, the keyuser), the merge into
  main (`merge`) and the promote (`review`, with both paths), the expert as actor. Before the tests
  the local admin keeps main's files; afterwards it declines the proposal if it is still open and
  restores (or deletes, when new) every file of main that mentions the run id, in one commit.
- **Audit page spec (`e2e/writes/audit-page.spec.ts`):** the local admin (the project's
  state) creates a proposal named after the run id over the API (origin `form`, a local system in
  `departments/einkauf/<runId>.c4v`), commits onto it (`editor`) and declines it (`review`), so
  main stays; `auditFor` has one event per origin. `/admin/audit?kind=proposals` lists the three
  rows by the proposal's title (WAS: `admin.audit.what.proposalCreated`, `…Changed`,
  `…Deleted`), each with its HERKUNFT chip (`proposals.origin.*`) and STAND (`proposal/<n>`, "neu",
  "gelöscht"); the create's "1 Datei" discloses the file. The HERKUNFT select (`combobox` named
  `admin.audit.origin.label`) set to `form` puts `origin=form` in the URL and keeps only the
  create. A failure before the decline declines the proposal afterwards.
- **Scenario lifecycle spec (`e2e/writes/scenario-lifecycle.spec.ts`):** the
  end-to-end part of scenarios and snapshots (the rest is in the server and views tests) in seven
  serial tests around one run id (every ref slug carries it as
  `e2e-<hex>`). The OIDC `expert` takes "Snapshot anlegen" on main from the ref switcher (the final
  name, the note; the snapshot opens), then "Szenario daraus anlegen" on its row (the snapshot
  preselected; the scenario opens at the snapshot's commit); `auditFor` has both with the origin
  `ref`. On the scenario's Mein Bereich (`?department=org:vertrieb`) the expert records a local tool
  with its id and "Speichern": exactly one `form` ref-update on the scenario, from the fork point,
  main unchanged, `GET /api/v1/compare` (fork) from the snapshot's commit. The `keyuser-vertrieb`'s
  switcher has "Vergleichen" but no create or archive action (the routes answer 403), and its form
  sends a proposal targeting the scenario. While it is open, "Archivieren" names it, is disabled
  with "Offener Vorschlag #N" and the route answers 409 `proposal_open`; the expert merges it on the
  review page. On the scenario's landscape the chip reads the `changeCount` of the fork compare
  (no `[data-change]` before), "Änderungen zeigen" marks both tool nodes `data-change="added"` and
  not ERP, and the chip's side list (`#comparison-changes`) has the same count, "main · Abzweig
  (Standard)", both commits and "Neu · 2". "Snapshot anlegen" on the scenario: listed with author
  and note at the scenario's head with both tools; read-only (the editor's `readOnly.snapshot`
  note, no edit panel on Mein Bereich, a commit onto it 400 `bad_request`). Last "Archivieren"
  succeeds, the page switches to main, the scenario leaves the ref list (both snapshots stay) and
  the archive is audited (`ref`, `new: null`). Signs in on main's landscape and then opens the
  scenario's pages, so no encoded ref travels through the IdP redirect. Afterwards the local admin
  declines the proposal if it is still open and archives the scenario if it is still listed;
  snapshots cannot be deleted, so a kept stack keeps the run's two.
- **Scenario sync spec (`e2e/writes/scenario-sync.spec.ts`):** the
  end-to-end part of a scenario's refresh and proposal (the rest is in the server tests) in five serial
  tests around one run id. Before them the local admin puts `catalog/<runId>.c4v` (three systems)
  on main, creates `scenario/sync-e2e-<hex>` from main over the API, renames the second system on
  it and adds `catalog/<runId>_s.c4v`. A commit on main renames the same system otherwise and adds
  `catalog/<runId>_m.c4v`: the OIDC `expert`'s fork notice reads "1 Commit" with "Aus main
  aktualisieren" (`baseCommitsSinceFork` 0 before, 1 after). The button opens the conflict dialog
  (`GET …/refresh` names only the run file; "Im Vergleich bearbeiten" pressed and the send
  disabled; main's file under "nur in main geändert", the scenario's under "nur im Szenario
  geändert"); "Fassung des Szenarios" (its hint, "Keine neuen Fehler") and "Aktualisieren" refresh
  it: the notice and its button are gone, the scenario has its own version and both files, the
  fork compare starts at main's head (`baseCommitsSinceFork` 0) and holds only the scenario's
  changes, and `auditFor` has exactly one `merge` ref-update of the scenario by the expert. "Als
  Vorschlag für main" on the switcher's scenario row: the title prefilled "Szenario <slug>", the
  meta line with the fork compare's `changeCount` and head, no note; "Vorschlag anlegen" opens
  `/r/main/review/proposals/<n>` with "aus scenario/<slug>" in the subtitle (origin `scenario`,
  target `main`, `source` the scenario and its head, the branch at that head), and the scenario's
  note reads "Vorschlag #n für main ist offen." with "Vorschlag öffnen". "Übernehmen" merges it:
  main has the scenario's version and both files, the scenario keeps its head, one `merge`
  ref-update of main for the proposal. The scenario's note then reads "Mit Vorschlag #n in main
  übernommen.", and its "Archivieren" archives the scenario (the page switches to main).
  Afterwards the local admin declines the proposal if it is still open, archives the scenario if
  it is still listed and removes the run's three files from main.
- **Spreadsheet import spec (`e2e/writes/spreadsheet-import.spec.ts`):** the
  browser part of the import (the rest is in the server tests) in five serial tests on
  `scenario/import-e2e-<hex>`, which the local admin creates from main before them. The samples are
  the demo company's (`examples/demo-company-layer/import/`: `systeminventar.xlsx`, three
  sheets saved by Excel, and `systeme.csv`, its "Systeme" sheet as `;`-separated Windows-1252; their
  README lists each row's action). Their ids are fixed, so the spec writes them onto its scenario
  only, never onto main. The OIDC `expert` opens "Aus Tabelle übernehmen" from the landscape's page
  header (Expert mode), downloads "Vorlage herunterladen (.xlsx)" (`page.waitForEvent("download")`,
  the file name `c4visual-vorlage-scenario-import-e2e-<hex>.xlsx`, saved to
  `test.info().outputPath()`) and imports it: every row of every sheet tab
  `[data-action="unchanged"]`, footer "0 Änderungen", both buttons disabled with
  `import.dialog.blocked.nothing`. The sample: the tabs "Systeme 7", "Stammdaten 3",
  "Schnittstellen 5" (`aria-pressed`), each row's `data-row` and `data-action` as the README lists
  them, "Hersteller: Beispiel CRM GmbH → Beispiel CRM SE", the LVS matched by name, the skipped rows'
  `import.issue.unknown_reference` with their column (their checkbox disabled), "Diagnosen · 2 neu"
  (two `[data-code="C4V-SYS-002"][data-state="introduced"]`); "Als Vorschlag speichern" gives
  "Vorschlag angelegt" with the number from "Vorschlag öffnen" (origin `import`, target the
  scenario, the branch has `system caq`, the scenario's head stays), whose review page opens; the
  expert declines it. Then the preview is open while the admin commits the sample's CRM vendor onto
  the scenario: "Übernehmen" opens `import.dialog.moved.title` (the new head, the previewed one,
  the note with 11 changes, nothing written), "Aktualisieren" shows footer "11 Änderungen" at the
  new head with the CRM row Unverändert, and "Übernehmen" writes one commit ("Übernommen", the
  done sentence with its commit): `system caq` and `system pmv` in `catalog/systems.c4v` of the
  scenario, no `etikettendruck`, main's head and file unchanged, `auditFor` exactly one `import`
  ref-update of the scenario (the admin's head → the commit, `rest`, the expert), and the
  scenario's landscape shows `element:caq` and `element:pmv`. Importing the sample again shows
  only Unverändert and the two skipped rows, and `systeme.csv` (after "Andere Datei") is read as
  Systeme (the select preselected, `import.dialog.content.hint`), shows "Prüfmittelverwaltung" with
  its umlauts and plans nothing; the head stays. The `keyuser-vertrieb` sees no "Aus Tabelle
  übernehmen" in Key-User or Expert mode, and the preview, commit, proposal and template routes
  answer 403. Afterwards the local admin declines the proposal if it is still open and archives
  the scenario if it is still listed.
- **KPI → data → context pack spec (`e2e/demo/kpi-data-context.spec.ts`):**
  KPIs, their data and the context pack in the browser, on the demo company of the project `demo` (after
  `demo-load.spec.ts`, one worker, files in alphabetical order), one test in steps. The local
  admin signs in through the local form; `keepPreferencesInPage` answers
  `/api/v1/me/preferences` in the browser (as `exports.spec.ts`), so the mode switches never reach
  the stored preferences and the guides' screenshots after it still start in Management mode.
  „Kennzahlen“ from the sidebar: 19 `tr[data-measure]`, 18 `td[data-linked="true"]`,
  Kundenzufriedenheit „ohne Daten“, Nettoumsatz's row with Controlling, EUR, its target and the
  link „Monatsbericht Geschäftsführung“. Nettoumsatz's page (`/r/main/kpis/measure%3Anettoumsatz`):
  the aliases, the definition, unit and owner (`[data-fact]`), and the region „Woher kommt die
  Zahl?“ (`data-origin="data"`): the field Nettowert of the Rechnungsposition (text in Management
  mode), „aus dem führenden System“ Vertrieb und Fakturierung, the step `Task_Rechnung` of
  „Ausgangsrechnung stellen“ with Auftragszentrum, the report; the process link opens the journey.
  Back on the catalogue (no „Aus Tabelle übernehmen“ in Management mode) the link
  „Kennzahlenhandbuch herunterladen (.xlsx)“ downloads `c4visual-vorlage-main.xlsx`; in Expert
  mode the import dialog reads its bytes (no path: the output folder's umlaut) and shows footer
  „0 Änderungen auf main“ at main's head, the tab „Kennzahlen 19“ with every row Unverändert, both
  buttons disabled with `import.dialog.blocked.nothing`; Escape closes it and main's head stays.
  Stammdaten · Datenmodell (the segmented control): the coverage line „19 Kennzahlen“, „18 mit
  Daten verknüpft“, 12 `tr[data-record]` (the README's bus matrix), the invoice lines' roles per
  column (customer 2, material 1, company 1, no plant). The page header's Export menu (`.first()`)
  shows „KI-Kontextpaket“ and downloads
  `kontextpaket-main-<date>.md`, which names main's commit and equals MCP `get_context_pack`
  (`locale: "de"`, with the browser's session cookie) byte for byte. It writes nothing; main's head
  is checked at the end. `packages/import/test/demo-handbook.test.ts` holds the same round trip
  without a browser, in both languages.
- **The capability map in value-chain columns (`e2e/demo/map-capability-columns.spec.ts`):**
  the local admin opens the Fähigkeitenlandkarte of the demo company at 3840×1859, 1920×1080 and
  1440×900: the domains are in the declared order, flow down balanced columns with level tops and no
  gaps, every card is equally wide, no name is cut, the map fills the panel's width at a readable
  zoom (and its height where it is fitted below zoom 1; at 3840 the height stays partly empty, an
  open question for the maintainer). Each window attaches `capability-map-<width>×<height>.png`. The file name
  sorts after `demo-load.spec.ts`, which the demo project's one-worker alphabetical order needs.
- **The matrices fit the window (`e2e/demo/matrices-fit.spec.ts`):** the local
  admin, at 1920×1080 and at 2560×1250 with device scale 1.5 (a 4K window at 150 %), opens the
  Datenhoheitsmatrix (both orientations), the Busmatrix and „Prozesse × Systeme“: no element but
  the matrix's scroller scrolls, the page has no room either way, the scroller's
  `overscroll-behavior-y` is `contain`, the wheel scrolls it to its end and leaves `scrollY` at 0,
  the first header cell and the footnote of „Prozesse × Systeme“ are in the window; each table
  fills the scroller's width and scrolls sideways exactly when its `min-width` exceeds it, no
  header element is rotated, the Datenhoheitsmatrix has a column per object and the Busmatrix
  names roles as text without a switch. It writes
  nothing (the axis choice stays in the page's `localStorage`); details in
  [matrices-fit-the-window.md](matrices-fit-the-window.md).
- **Sources, dependents, lineage and dbt (`e2e/demo/sources-lineage-dbt.spec.ts`):** data
  sources, dependents, lineage and the dbt export in the browser on the demo company of the project `demo`,
  one journey in three tests (each signs in, so each stays well inside the suite's timeout).
  The local admin signs in through the local form and switches to Expert mode
  (`keepPreferencesInPage`, as the KPI spec: nothing reaches the stored preferences). (1)
  Architektur › Datenquellen: RECHNUNGSPOS on „Quellsysteme“, FACT_SALES and DIM_CUSTOMER on
  „DWH“ (`?side=dwh`); FACT_SALES's page (`[data-fact]` loadsFrom, dbt `fct_sales`, the column
  NET_AMOUNT, „Herkunft als Diagramm“) and its „Kennzahlen“ link Nettoumsatz, whose „Woher kommt
  die Zahl?“ names RECHNUNGSPOS.NETTO (`[data-hop="stored"]`) and FACT_SALES.NET_AMOUNT „geladen
  aus RECHNUNGSPOS.NETTO“; RECHNUNGSPOS's page (the column NETTO, „Geladen in“ FACT_SALES); back
  on the KPI, the DWH hop's „Berichtsplattform (BI)“ opens the platform. (2) The BI platform's
  `section#dependents`: 51 unmarked rows with every art (report, KPI, step, role, interface, DWH
  table) and, in Expert mode, its „Tabellen“; „Vergleichen mit“ `scenario/soll-2027` sets
  `compare`, the count line „Verglichen mit …: 50 von 51 umgezogen, 1 bleibt“, the one row shown is
  DIM_CUSTOMER (`data-mark="stays"`, „ohne vereinbarte Schnittstelle“), „50 umgezogene anzeigen“
  opens 50 `data-mark="moved"` rows. Architektur › Überblick: `[data-dependents-link="element:bi"]`
  under the contract-end hint opens `#dependents`; Berichtswesen's „Bis zur Quelle belegt“ („15 von
  19 Kennzahlen“, a link to `/r/main/kpis/origin?sourced=no`) and `[data-contract-end-tile]` („2 Berichte auf
  Berichtsplattform (BI), Vertrag bis 31.12.2027“), which opens `#dependents` too. (3) From the BI
  platform's Monatsbericht row its report page and `[data-lineage-link]`: „Herkunft der Zahlen“
  with the four lanes, the cards RECHNUNGSPOS, FACT_SALES, the report, Nettoumsatz „bis zur Quelle
  belegt“ and the collapsed card of the 4 untraced KPIs; „Präsentieren“ hides the page header,
  „Alles einpassen“ brings FACT_SALES and the report into the window, Escape ends it. „Exportieren“
  in Expert mode has „dbt für das DWH-System“ with the BI platform chosen and downloads
  `_c4visual.yml`: its first three lines are the generated note, `Commit: <main's head>` and
  `Zielsystem: Berichtsplattform (BI) (element:bi)`, then `version: 2`, no `models:`, the metric
  `nettoumsatz` and the exposure `c4v_monatsbericht` on `ref('fct_sales')`. Back on the diagram,
  the grey card's `[data-open="lineage:untraced"]` opens „Herkunft der Kennzahlen“ with
  `sourced=no` and `report=report:monatsbericht`: the tab „Herkunft“ pressed, the count line „8 von
  12 Kennzahlen bis zur Quelle belegt“, 4 `tr[data-sourced="false"]`; „Alle“ shows the 12 with
  Nettoumsatz's RECHNUNGSPOS.NETTO. The counts are the
  demo's, as in `test/system-dependents.test.tsx`, `test/data-sources-demo.test.tsx` and
  `test/lineage-demo.test.tsx`. Each leg attaches review screenshots (`TestInfo.outputPath`) of
  the screens it walks. It writes nothing; main's head is checked at the end.
- **Public demo spec (`e2e/public-demo/public-demo.spec.ts`):** the visitor's
  Expert mode opens one band (Ebene 4 · Geschäft, where the ERP is), not „Alle aufklappen“: the
  whole demo company opened is the largest layout a browser of the suite computes (157 items, four
  ELK runs, about 3 s; 7 to 24 s in a container with two CPUs shared by four browsers), and on
  `main` it failed there in 10 of 112 runs from 2026-11-28 (9 times the renderer died, „Target
  crashed“, once the view worker failed), after Chromium 158 → 159 with Playwright 1.65.1; none
  in 177 pull-request runs, none before. Not
  memory: every runner's cgroup counted `oom_kill 0`, the VM overcommits (`vm.overcommit_memory`
  1), Playwright passes `--disable-dev-shm-usage`, the renderer peaks at about 330 MB and the main
  thread's heap at 23 MB; not a render loop or the zoom: the crash comes while the view worker
  still computes, before the graph is drawn. About 200 local runs of the step (Windows and Linux
  Chromium 159, one to four browsers on 0.3 to 4 CPUs, V8 flags that delay or stress concurrent
  compilation) never crashed. `scripts/e2e.mjs` runs this project with `DEBUG=pw:browser`, so a
  crash's own reason (Chromium's stderr: a fatal V8 error, a signal) is in the job log.
  „Alle aufklappen“ itself stays covered on the example (`views.spec.ts`).

### Write paths and their tests

The write paths and the spec or test that proves each. CI runs them all: the E2E specs in job `e2e` ("E2E (Playwright against
compose)", `pnpm e2e`), the Vitest files in job `verify` ("Lint, typecheck, test, licenses",
`pnpm test`), the server's in job `server` (its two halves, "Server tests"). E2E paths are relative to
`apps/web/e2e/`, server tests to `apps/server/test/`. A spec or test that a row names must
not be renamed or narrowed without updating this table. `scripts/e2e.test.mjs` checks that every
spec in `writes/` is named here or is one of its exceptions, which save nothing of their own.

| # | Write path | Spec or test (test names quoted) |
|---|---|---|
| 1 | Golden + incremental | `packages/engine/test/golden.test.ts` ("the expected diagnostics are the README's table and counts", "each finding points at the element it is about"); `packages/engine/test/incremental.test.ts` (describe "a scripted sequence of edits on the example": each step deep-equals `compile()`) |
| 2 | First-run journey unchanged | `upload.setup.ts` (login, upload of the example, the README's counts); `views.spec.ts` (the four views, "the Order-to-Cash journey shows the Medienbruch between CRM and ERP"); `mcp.spec.ts` ('get_process_journey("o2c") returns …') |
| 3 | Guided forms | `writes/keyuser-form-proposal.spec.ts`: "the Vertrieb keyuser adds a local tool with the form; …", "an expert reviews the proposal, only C4V-LOC-001 introduced, comments and merges it", "the expert promotes the tool from the review queue; C4V-LOC-001 disappears" |
| 4 | Editor | `writes/editor.spec.ts`: "markers, hover, completion, a definition in another file, …" (the example's C4V-PR-003 as a warning squiggle and F8's marker; F12 into `catalog/systems.c4v`), "a new system: F2 renames it in every file, the preview follows the cursor, the save reaches the landscape" (one commit), "a save that adds an error is refused, in the browser and by the server", "a commit id opens read-only"; `writes/editor-rebase.spec.ts`: "main moved under unsaved work: the comparison takes the other session's hunk and saves onto the new head"; `writes/editor-polish.spec.ts` (the live preview opens the unsaved model) |
| 5 | Process editor | `writes/process-edit.spec.ts`: "a Key-User appends a task, links a system and data and saves it as a proposal" (the author is the Vertrieb keyuser, the channel's lowest role), "an expert merges the proposal; main's journey shows the task with its system badge", "the bpmn.io watermark stays visible and on top …, light and dark"; no CSP violation through `support/test.ts` and `workerErrors`; `writes/process-edit-rebase.spec.ts`: "main moved under a linked step: 'Aktualisieren' keeps the drawing and the link, and the save goes onto the new head" |
| 6 | Proposals | `writes/proposal-flow.spec.ts`: its seven serial tests (upload as proposal, the `content` conflict after the first merge, file-by-file resolution in the comparison, the stale proposal refreshed and merged, no conflict marker on the branch or on main); `writes/keyuser-upload.spec.ts` (a KeyUser's file of the own department becomes a proposal); `writes/proposal-file-diff.spec.ts` (a proposal of nothing but a comment is reviewed side by side) |
| 7 | MCP | `writes/mcp-propose-change.spec.ts`: "an Einkauf keyuser proposes a change over MCP, an expert merges it in the UI" (`get_file`, `forbidden` on a catalog path, `compile_errors`, main unchanged until the merge) |
| 8 | Git | `writes/git-clone-push.spec.ts`: "an expert's commit token clones main and pushes a new department; the landscape shows it", "a push whose tip has an unknown reference is refused with C4V-REF-001; main stays", "an expert's read token clones, but its push stops at git's 403", "a viewer's read token cannot clone: 403, the role, not the scope" |
| 9 | Least privilege | `token-scopes.test.ts`: "an Expert [read, propose] token is refused on every route that changes main" (403 `details.scope: "commit"` on `mergeProposal`, `declineProposal`, `commitEdits`, `commitChanges` and every other `commit` route); `permissions.test.ts`: "an Expert [read, propose] token is refused for commit and merge, on every write target"; `proposal-merge.test.ts`: "keyuser 403, an Expert [read, propose] token 403, a [read, commit] token merges"; `proposal-routes.test.ts`: "a reviewer declines with a reason; keyusers and [read, propose] tokens cannot" |
| 10 | Audit | `auditFor` per origin: `form`, `merge`, `review` in `writes/keyuser-form-proposal.spec.ts`; `editor` in `writes/editor.spec.ts`; `bpmn` in `writes/process-edit.spec.ts`; `upload` and `merge` in `writes/proposal-flow.spec.ts`; `mcp` in `writes/mcp-propose-change.spec.ts`; `git` in `writes/git-clone-push.spec.ts`; the admin audit page: `writes/audit-page.spec.ts` (`form`, `editor`, `review`) |
| 11 | Interview readiness | `propose-operations.test.ts`: "takes a principal and a transport, never a session: a Vertrieb interview invitee …" (operations plus a generated `.bpmn` in one proposal over `interview`, refused over `rest`); `proposals.test.ts`: "a Vertrieb invitee proposes over the interview only, in its department, and never reviews" (`ProposalService`; another department `department`, `rest` refused); `permissions.test.ts`: the `vertriebInvitee` rows of `authorizeChange` (propose over `rest` and `mcp`: `role`); `proposal-routes.test.ts`: "read only their own grant's proposals and nothing else" (GET of its own proposal, 403 on another) |
| 12 | Interview submission | `interview/lifecycle.spec.ts` (`--interview-mock`): "AI-off consent submits once; a lost real response and original-payload retry recover one receipt", "Expert amends through the real editor, then merges the linked diagram with audit evidence" |
| 13 | Review status and comments | `writes/process-review.spec.ts`: "the department's keyuser sets the status with one commit of its own and comments on a step" (the `process-review-status` audit event), "the expert answers the comment and sets it to done; main has one commit more" |
| 14 | AI review of a value stream | `interview/value-stream-review.spec.ts` (`--interview-mock`): "an expert's AI review becomes a draft, a proposal and, reviewed, a commit" (`main` unchanged until the merge) |
| 15 | Spreadsheet import | `writes/spreadsheet-import.spec.ts`: "the sample: Neu, Ändern, Unverändert and Übersprungen; Als Vorschlag speichern proposes it", "Übernehmen after the scenario moved: the new preview, one import commit, the new systems on the landscape", "a KeyUser gets only their department's local tools import; the catalog routes refuse" |
| 16 | Scenarios and snapshots | `writes/scenario-lifecycle.spec.ts` (snapshot, create, edit, propose into, archive), `writes/scenario-sync.spec.ts` ("Aus main aktualisieren", "Als Vorschlag für main"), `writes/scenario-archives.spec.ts` (restore) |
| 17 | Processes as a whole | `writes/process-generate.spec.ts` (generated diagram), `writes/process-hand-offs.spec.ts` (follow-ups), `writes/process-owner.spec.ts` (who answers for it), `writes/archive-process.spec.ts`, `writes/remove-process.spec.ts`, `writes/generated-bpmn.spec.ts` (a generated diagram is edited in the real modeler and saved as a proposal) |
| 18 | Colour profiles | `writes/colour-profiles.spec.ts`: "an admin's profile colours SaaS red for a viewer; „Standard“ restores" |
| 19 | Local accounts | `demo/local-accounts.spec.ts` (`--demo`): "the admin creates a Key-User account and gets its one-time password once", "the Key-User signs in, sets a new password first and sends a proposal" |
| 20 | Demo company | `demo/demo-load.spec.ts` (`--demo`) |
| 22 | The page of a document | `writes/documents.spec.ts`: the text read in the worker under the CSP, a picture enlarged inside the window on a desktop and a phone, the sheet as an A4 PDF, a printed code after a rename and across a sign-in, a scenario's text beside main's |
| 24 | A work instruction from start to end | `demo-case/work-instructions.spec.ts` (`--demo -- --project demo-case`, a stack of its own because it changes the demo's `main`): a Key-User brings in a Word file for a step of `p2p`, an Expert merges it, a viewer finds and reads it, and its mark comes and goes with a change of the step. In the demo's scenario a step moves to a new ERP: the Key-User revises and approves its instruction, a viewer reports a mistake, the text is corrected and the report closed (#575). Later releases extend this case |
| 21 | Pictures of documents | `writes/pictures.spec.ts`: "an admin sees a picture, deletes it for good and allows it again"; the download of a version's documents in "an Expert downloads the documents of a version as one archive" |
| 23 | Word files | `writes/word-import.spec.ts`: "ten Word files become proposals of a scenario and are accepted together", "on a phone the page never scrolls sideways" |
| 25 | Warnings about missing work instructions | `writes/instruction-warnings.spec.ts`: "an admin switches a department's warning off; the process page still says what is missing" (one save, Vertrieb's finding on `main` goes and comes back, 390 px without sideways scrolling) |
| 27 | A wiki as a knowledge source | `writes/knowledge-site.spec.ts`: an Expert looks at an invented wiki, is told no for a forbidden page, has the rest read by the knowledge container and uses it; an invented MediaWiki over its interface, with a redirect that leads inside and a picture above its licence |
| 28 | What helps a value stream next | `demo-case/next-steps.spec.ts` (same stack, on a scenario of its own): the three problems of the Maschinenauftrag, the way to the very step, the others unfolded, the line that leads to the table, one put aside; and the three of the Aftermarket-Auftrag |
| 40 | The demo company in English | `demo-case/english-beside.spec.ts` (same stack): an admin loads it beside the German one through the dialog of the ref switcher; names, a drawing and an instruction with its picture are English, `main` stays German. Once per stack: `demo/*` cannot be loaded again |
| 26 | Purchasing revises with the AI | `demo-case/ai-drafts.spec.ts` (same stack; the `--demo` stack has the stand-in AI, off until this spec turns it on): in a copy of the demo's scenario a Key-User has the instruction and the test case at „Bestellung anlegen“ revised for the new ERP, settles the open points, approves both, and has a further test case drafted for an exception; then all three and the process's test cases are ready |
| 29 | Writing a document | `writes/write-document.spec.ts`: "a Key-User writes an instruction with a pasted picture and proposes it", "after the merge an Expert finds it, and what they did not save is back in a new tab" |
| 30 | Approving a document | `writes/approve-document.spec.ts`: another department cannot approve it, on the page or past it; the department approves it, also in one step with a correction; an earlier version is proposed again |
| 31 | Linking a document | `writes/link-document.spec.ts`: "the warning in Mein Bereich becomes a proposal with the process filled in", "the merge puts the document at the process and takes the warning away", "deleting the process asks what happens to its document" |
| 32 | Remarks and instructions beside the diagram | `writes/process-instructions.spec.ts`: "a remark on what was just read lands on its step, and typed text survives the reading" |
| 33 | Reports of readers | `writes/reader-reports.spec.ts`: a viewer reports, the department reads only its own, and an Expert writes the text from a report and closes it |
| 34 | What waits | `writes/what-waits.spec.ts`: "the Key-User finds it from main, confirms one text and approves the other", "the Expert finds the conflict at „Prüfung“" |
| 35 | Documents a change touches | `writes/affected-documents.spec.ts`: the list from the comparison and Mein Bereich, as a file, and with a proposal whose text is taken over |
| 36 | Files as a knowledge source | `writes/knowledge-files.spec.ts`: an Expert brings files in, looks at them and uses the new state; a new edition replaces a manual, and a page keeps its address. `writes/knowledge-replacement.spec.ts`: a file that was read is replaced before the state is used, and a damaged one replaces nothing; the question in one window is about what another window has made of the state |
| 38 | Areas of the app | `writes/areas.spec.ts`: "an admin switches areas off and on again", "with every area off the others stand, and on again all is back" |
| 37 | A process save that takes a document's place away | `apps/web/test/process-save-documents.test.tsx` (the question before the save), `edit-documents.test.ts` (what is saved): no E2E |
| 39 | A knowledge source corrected in two windows | `writes/knowledge-two-windows.spec.ts`: two people, each with a window of their own; the older one takes back no "no" on AI, and when both have changed the basis it is refused once, also for a double click (#1015); a "no" on AI is saved although the basis or the files beside it are refused (#1040, #1045) |

### Proposal operation summaries

The existing review Description panel lists stored operation summaries in batch/operation order
through `summaryText` and the shared `edit.summary.*` translations. It uses the current model and
review names for the selected audience. File-sourced/older proposals omit the list. Raw operations,
transcripts, extra file paths and new interview screens are not added to this panel. The shared
summary schema leaf and renderer are extended by the dedicated interview fallback story.
