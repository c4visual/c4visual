# Demo company

`routes/demo.ts` registers `loadDemo` (`POST /api/v1/admin/demo`, admin, token scope `commit`,
201, body `{ language }` or none for German): "Beispielunternehmen laden" loads Muster Antriebstechnik with a snapshot and a scenario
onto an empty repository, without a checkout. `demo/load-demo.ts` does the work; the steps come
from the demo layer `examples/demo-company-layer` on `examples/demo-company` ([its README](../../../examples/demo-company-layer/README.md)), read from `C4V_DEMO_DIR` (`Config.demoDir`; default the checkout's layer, the image sets
`/app/demo/demo-company-layer`). Pinned in `test/demo.test.ts`.

- **Refusals, before anything is written:** a configured push mirror (`config.mirror.url` set, with
  or without a token: it would publish the demo to the company's git host) is 409 `conflict` with
  `details.reason` `mirror-configured`; any ref (`GitWorkspace.hasRefs`: a branch, a tag, an
  archive ref) is 409 `conflict`, `not-empty` (`DemoRefusedDetails`); a language the layer does not have completely
  is 409 `conflict`, `language`. The route role refuses
  everyone below admin, the scope a token without `commit`. There is no remove action: starting
  over means new volumes (invariant 1).
- **The layer:** `readDemoLayer(dir)` parses `demo.json` (`DemoManifest`, zod: `commit` with a
  `WritableRef`, optional `patch` and the message; `snapshot` with a `RefSlug`, a
  `SnapshotSource` and an optional note; `scenario` with a `RefSlug` and a `ScenarioSource`),
  reads the example the manifest names (`FolderWorkspace`: the workspace files and the texts of its
  documents, so its README stays out) and applies each commit step's patch in memory (`applyPatch`: hunks found by their
  lines, exactly once; changed and new files, no deleted ones). A broken layer throws before the first
  write (500, logged). `packages/engine/test/demo-layer.ts` holds the same patch reader for the
  layer's own test (the engine test cannot import the server); `test/demo-patch-reader.test.ts`
  cross-checks the two on the layer's patches and broken variants of them (hunks, files
  and error messages), so change both readers together.
- **Another language (#1027):** `readDemoLayer(dir, { language: "en", translate })` plays the German steps, patches included, reads the lists (`demo/demo-texts.ts`) and has the texts of the finished files exchanged (`demo/demo-exchange.ts`, the engine's `exchangeTexts`), in the compile worker (`CompilePool.translateDemo`), where the parser is: `.c4v` texts by their place in
  the syntax tree, names in drawings by their attribute, whole documents, messages and the snapshot's note, comments that are listed, and `defaultLocale`. A text is addressed by its German words, so nothing has to say that it has changed.
  **A text without a translation refuses the whole language, before anything is written:** half a company in each of two languages would look like a mistake of the model. So a layer of somebody's own (`C4V_DEMO_DIR`) without
  `translations/en`, or with an old list, loads in German as before and not in English. German never touches this code. `demoLanguages(dir)` (`GET /api/v1/admin/demo`) names a language only once its `todo.json` is `[]` (one that cannot be read is logged and never stops German), and
  `readDemoCompany` refuses another one with 409 `conflict`, `language`, also for a list that says it is complete and is not, and for a picture or knowledge source without a counterpart (`missingFiles`). The compile worker is asked once per load, before the first write (`once` in `routes/demo.ts`), so approvals and the public demo's check cannot fail for a busy one. Pictures and knowledge sources of a language are its own files (`translations/en/pictures`, `translations/en/knowledge`), the approvals the German list with
  the translated names and the word "(demo company)" (`documents/demo-word.ts`, which knows both). The choice says nothing about AI: provider, model and prices are the install's, and a workspace's `defaultLocale` only names a language. Pinned in `test/demo-language.test.ts`, with a small company in two languages.
  Pinned in `test/demo-texts.test.ts`: the same elements, links and findings in all three states, the same figures, no German left.
- **The pictures** the documents name are files beside the layer (`pictures/*.png`, since git holds none).
  `demo/demo-pictures.ts` cleans them like an upload and stores them after the check and before the first commit
  (`PictureService.addCleaned`, all or none), for `loadDemoRefs` too: a full store refuses with
  `picture_store_full` while nothing is written, and one an admin removed for good stays removed. A layer
  without the folder has none. Pinned in `test/demo-pictures.test.ts`, `test/demo.test.ts` and `test/demo-refs.test.ts`.
- **Its knowledge sources (#668):** `demo/demo-knowledge.ts` brings `knowledge/*.json` in after the refs, in the route, through `KnowledgeSourceService` and the entrance: the systems have to be on `main`, and a load runs only once, so a source
  that fails is taken away again and logged and never fails the load. `holdsOnlyDemoKnowledge` compares the database with the files for the public demo. `demo/*` refs get none. Pinned in `test/demo-knowledge.test.ts` and `test/demo.test.ts`.
- **Its approvals (#853):** `demo/demo-approvals.ts` stores a confirmation for each text of the layer's `approvals.json` after the refs, on the load's own head of `main`, with the department's name and no person
  (`documents/demo-word.ts`; a flag `demo` goes to lists and AI clients, which name no person). No audit entry of a confirmation: nobody gave one. One that fails is logged. `holdsOnlyDemoApprovals` lets a public demo start with them, told by what they carry and not by the list, which another release may change. `demo/*` refs get none. Pinned in
  `test/demo-approvals.test.ts`, `test/demo.test.ts`, `test/demo-refs.test.ts` and `test/public-demo.test.ts`.
- **Every step checked before the first write** (`checkDemoSteps`): the steps are played
  in memory on the empty repository the load found. The chain (a commit onto a ref that exists
  by then, `main` may be empty; a snapshot's or scenario's source with a commit by then; no
  snapshot or scenario named twice) is a broken layer (500). Each commit step goes through the
  upload path's checks: `extractUpload` with the upload limits (`payload_too_large`, so a low
  `C4V_UPLOAD_MAX_MB` refuses before anything is written, whichever step exceeds it), laid over
  its ref's files, compiled (`ModelService.compileFiles`, not cached) and gated against that
  ref's compile (`requireGate`: `compile_errors`), at least one file that differs
  (`invalid_upload` `no-changes`). Rights are not checked there: the route admits admins with
  the `commit` scope, and each step authorizes again. The check costs one compile per commit
  step besides the staging's.
- **The steps, in order, each as the calling admin over REST** (`DEMO_TRANSPORT`), each through
  its channel's write path (ADR-0021) and audited by it: a `commit` is `stageUpload` +
  `commitUpload` (`authorizeChange`, the write gate, only the files that differ from the head,
  CAS on the staged head, origin `upload`, the manifest's message, `authorOf` the caller); a
  `snapshot` is `authorizeSnapshot` + `ModelService.createSnapshot` (origin `ref`, the caller as
  tagger, the note); a `scenario` is `createScenario` (origin `ref`). So the demo's five
  `ref-update` events reach the audit log (and would reach a mirror). Every step works on the
  heads the load itself left: the first commit stages with `stageUpload`'s `expectedBase: null`
  (`main` must still not exist), each later commit with the commit its ref got from the load's
  previous step, and a snapshot or scenario takes the load's own commit of its source after
  checking that the ref still points to it (the scenario is created from that commit id; a
  snapshot the load took is a source too, at the commit it tagged). A ref
  another write created or moved meanwhile (an import finishing while the load compiles) is 409
  `ref_changed` with `{ ref, expected, actual }`: the demo is never laid over someone else's
  commit. Each step checks again;
  after the check only a concurrent write can refuse one, which propagates with its write path's
  code and details while the steps before it stay: `ref_changed` when another write moved a ref
  meanwhile (also a snapshot or scenario that exists already, with `{ ref }`: the repository was
  empty when the load began) or `ref_not_found`. Only the refusals of the mirror and of a
  non-empty repository are `conflict`, always with `DemoRefusedDetails` (`ROUTES.loadDemo.errors`
  lists every code). Tests: a limit only the scenario commit exceeds, a later commit the gate
  refuses or that changes nothing, the broken chains, a snapshot or scenario created meanwhile
  (by the test's audit port, right after the first commit), an import that creates `main` right
  after the emptiness check, another write that moves `main` after the first commit, and a
  scenario that starts from a snapshot the load took.
- **One at a time:** `createDemoLoader` chains the loads of one process, so a second request waits
  and then gets `not-empty`; across processes the first commit's CAS onto an empty `main` lets one
  win. The answer is `ModelService.listRefs()` after the load (`RefsResponse`).
- **The quick start's logins** (ADR-0038 amendment of 2026-11-27): with
  `config.quickStartLogins` (`C4V_QUICKSTART_LOGINS`, set only by compose.quickstart.yaml,
  read at startup by `quickstart/logins-list.ts`: `logins.tsv` and `login-<user name>` beside it,
  each login a valid "Konto anlegen" with a password within the rules and not the bootstrap
  admin's name; refused with `C4V_PUBLIC_DEMO` and while local accounts are off), the route's last
  step after a successful load is `createQuickStartLogins` (`quickstart/quickstart-logins.ts`):
  each missing login as a ready local account (`createLocalAccount` with `mustChangePassword:
  false`, the hash through the login throttle's `run`), audited by `recordAccountCreated` as an
  admin's create, the loading admin as the actor; an account of that name is `kept` as it is.
  Never at startup, never on a refused load. A failure is logged at error ("quick start logins
  not created") and the route still answers 201: the demo stands. Pinned in
  `test/quickstart-logins.test.ts`.
- `pnpm demo` first creates a local account per demo person (ADR-0038; no OIDC, so
  `C4V_LOCAL_ACCOUNTS=auto` is on) as the local admin `setup`, and replaces each one-time password
  through `loginWithNewPassword` with the password the demo keeps; then it seeds through this
  route, adds two KeyUser proposals and an Expert's Rückfrage, and the Einkauf KeyUser's interview
  up to its submitted proposal (`scripts/demo-seed.mjs` with `scripts/demo-proposals.json`,
  each person signed in with their account). No test identity provider is in the demo. The
  interview's AI is the stand-in of `pnpm e2e --interview-mock`: the seed programs its replies,
  switches the AI assistant on for the interview and restores the settings afterwards.
  `test/demo-seed.test.ts` runs that seed against a listening server with local accounts and a
  scripted provider with the stand-in's `PUT /mock/script`, on the demo company (so the loader
  answers `not-empty`); both files are `$TURBO_ROOT$` test inputs in `turbo.json`. Not here: the
  web dialog.
  `pnpm docker-smoke` checks the files below `/app/demo` against the checkout
  (`checkDemoFiles`, SHA-256 per file).

### The demo beside real data ([ADR-0035](../../../docs/adr/0035-read-only-demo-refs.md))

`routes/demo.ts` also registers `loadDemoRefs` (`POST /api/v1/admin/demo-refs`, admin, token
scope `commit`, 201, no body); `demo/load-demo-refs.ts` does the work. It writes the same demo
layer as read-only refs below `refs/demo/`, beside the company's refs, which it never touches:
`demo/main` (the demo company on the predecessor), `demo/ist-2026-q3` (the predecessor) and
`demo/soll-2027` (the overlay), `demoRefName` mapping each manifest ref. Pinned in
`test/demo-refs.test.ts`.

- **Refusal:** any demo ref (`GitWorkspace.listDemoRefs`) is 409 `conflict`, `demo-present`
  (`DemoRefsRefusedDetails`), also when a concurrent load's transaction won. A repository without
  any ref (`hasRefs`) is 409 `conflict`, `empty`: its demo belongs on `main` (`loadDemo`), which
  any ref, a demo ref too, would block for good; the web hides the action there as well. No
  mirror refusal:
  the mirror's refspecs never name `refs/demo/*` (ADR-0031), so a mirrored install may show the
  demo too.
- **The write:** each commit step is a `GitWorkspace.writeCommit` (no ref moves) as the calling
  admin, its files on top of its demo ref's parent (files the step lacks deleted), the message
  with `C4visual-Origin: upload` as on an empty install; snapshot and scenario steps name the
  commit their source holds. Then one create-only `createDemoRefs` transaction: all refs or none
  (a failed load leaves unreachable objects and, unused, the pictures it stored first). No gate: the layer is the one `loadDemo` gates
  and `packages/engine/test/demo-layer.ts` compiles. Each created ref is one `ref-update` audit
  event, origin `ref`, old `null`, no paths.
- **Read-only everywhere:** `ModelService.listRefs` lists them (kind `demo`, after the snapshots)
  and `resolve` maps `demo/<slug>` to `refs/demo/<slug>`; a branch `refs/heads/demo/x` is never
  listed. Every write names its targets positively (`authorizeChange`'s `isWriteTarget`, the
  contract's `WritableRef`, `UploadRef`, `EditableRef`, `ScenarioSource`, `SnapshotSource`), so
  uploads, edits, commits, proposals, scenarios, snapshots and MCP's `propose_change` refuse a
  demo ref (400 or `ref`); pushes refuse `refs/demo/*` and `refs/heads/demo/*` as
  `unmanaged-ref` (`test/git-push-rules.test.ts`); clones never see them (`ADVERTISED_REFS`,
  `test/git-http.test.ts`). The compile cache prune keeps their commits (`refCommits`). No route
  moves or deletes a demo ref.
