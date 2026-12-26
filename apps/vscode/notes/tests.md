# Tests

Vitest only (a real-VS-Code smoke is manual). `test/vsix.setup.ts` builds
the `.vsix` with the config of `pnpm build` into a temporary folder once per run; `buildVsix` builds
for production whatever `NODE_ENV` says, so the budget is checked on what ships.

- `vsix.test.ts`: exactly the expected entries and no `node_modules`, the shipped bundles equal to
  the setup's `dist/` (`differingFromDist` in `test/helpers.ts`: `Buffer.equals`, never a deep
  `toEqual` on megabytes of bytes) and a check that names a changed or missing bundle,
  under the budget, the manifest without the repository's fields and every file it names, the nls
  files of i18n, the identity and the listing (icon, links, banner, tags) in
  `extension.vsixmanifest`, and notices that list exactly the bundled npm packages.
- `bundles.test.ts`: the extension requires only Node built-ins and `vscode`, the server only
  built-ins, the preview script nothing and no `eval`/`new Function`, its style sheet the tokens
  and only its own font files; the extension loads with a stand-in for `vscode` and
  exports `activate` and `deactivate`; the server answers `initialize` over stdio and publishes the
  findings of `examples/tutorial`. Both run with `test/node-20.cjs` preloaded, which removes the
  built-ins Node 20 lacks (a stand-in, not a run on Node 20).
- `documents.test.ts`: the list of documents every compile gets, seen through the wrapped compiler of
  the engine, on a root with a root inside it: content ids, a saved, created, deleted, renamed (letter
  case only) and unreadable text, a moved and a deleted folder of texts, no compile without a change,
  and a text or a list that cannot be read holding up nothing else.
- `unreadable-checkout.test.ts`: a file that is not UTF-8 (at the start, after a file or folder
  event, behind an open buffer, fixed, deleted alone or with its folder): the rest compiled, its
  error, one notification for the files of one event, no rename or cross-file quick fix meanwhile; a
  root that cannot be read, then can; an empty root that gets only an unreadable file.
- `manifest.test.ts`: language, grammar (its scope equals the generated grammar's), activation,
  `capabilities` (Restricted Mode yes, virtual workspaces no, the description in both languages),
  commands and their texts in both languages, the semantic token types and modifiers (they match the
  dsl legend, with a standard super type and de/en descriptions), `@types/vscode` = engine minimum, `@types/node` and
  `lib` on Node 20, the language configuration, the Marketplace listing (id, a square PNG icon
  of at least 128 px, repository, bugs, homepage = the README's guide link, VS Code's category
  names, keywords, banner) and the README's absolute `https` links without SVG images.
  `pack.test.ts`: `packVsix` order, determinism and refusals, the listing as vsce writes it
  (tags, `Links.*`, `Branding.*`, the icon asset), the 30-tag limit, `shippedManifest`.
  `preview.test.ts`: the CSP (no remote source, no `unsafe-eval`), the page's escaping and theme
  class, the request name against the dsl's, `declarationKey`, the message guards, `isDarkTheme`,
  `uiLocale`. `preview-session.test.ts`: following, keeping the view between declarations and
  while a compile lacks the key, the pin across cursor moves and compiles, newest answers only,
  a stopped server, a view on its way dropped after a pin or its server's stop. `preview-webview.test.tsx` (jsdom): `startPreview` on a stand-in API renders
  the laid-out graph of `PreviewViews` (a tiny compiled workspace): empty state, header, meta
  line, the canvas filling the column, the selected node and edge, `ready` and `togglePin`, the
  pinned meta line, `theme`, foreign messages, English.
- `changelog.test.ts`: `extensionChangelog` keeps the release sections from the newest on (no
  preamble, Unreleased or HTML comment), makes every relative link (inline and reference) an
  absolute GitHub link on `main`, is deterministic, refuses a file without a release; the
  repository's own file starts at its newest release with only absolute links. `vsix.test.ts`
  checks that the `.vsix` ships it with the changelog asset.
- `grammar.test.ts`: the shipped grammar tokenized as VS Code does (`vscode-textmate` on
  `vscode-oniguruma`, VS Code's own tokenizer, test-only devDependencies): a `"""` block over
  three lines with `"` inside is one `string.quoted.triple` run with the double-quoted strings
  around it intact, `""` inside a one-line block, integers `constant.numeric.integer` and not the
  digits of an id, a string, a text block or a comment; the result is the generated grammar plus
  the two rules (and the generated one still breaks a block: when that fails, drop the step); the
  refusals. `vsix.test.ts` checks that the `.vsix` ships `shippedGrammar()`.
- `language-server.test.ts`: the server over in-memory streams on a temporary copy of
  `examples/muster-fertigung`: exactly the README's expected diagnostics with the CLI's
  messages, F12 across files, the hover's German labels, F2 with `renamedKeys` and a German
  refusal, the quick fixes' German titles (a local's promote with its edits and keys, a
  reference's suggestion), an unsaved buffer winning over a disk change until it closes, a `.bpmn` change and a deleted
  and restored folder on disk recompiling, `c4v/view` for the declaration at the cursor (equal to
  `previewTarget` + `deriveView` + `layoutView`), `c4v/modelChanged` per compile and `null` for a
  key the newest compile lacks, no watcher registered though the client allows it. One
  server for the file, the cases in order; one case per laid-out view, the expected view laid out
  once in the `c4v/view` hook.
- `outside-layout.test.ts`: a `.c4v` file outside the layout (C4V-FILE-006) on a tiny workspace:
  after a file event for it alone, in an open buffer (edited, closed), new, changed, deleted,
  moved into the layout and back, the server publishes what `compile` of the checkout reports,
  and F12 on a reference in the layout does not reach its declarations.
- `nested-checkouts.test.ts`: a root and a root inside it, each with its server over
  in-memory streams on tiny workspaces: every finding once, from its own root's server, as each
  root compiles on its own, also after a folder event re-reads the outer checkout.
- `nested-roots.test.ts`: with VS Code's own matcher (Monaco's `score`), every candidate
  `.c4v` next to and inside nested roots (shared prefixes like `b`/`b2`, spaces, umlauts, glob
  characters, `.0]^`, folders in other cases) reaches the innermost root's selector only, on a
  drive-letter and a POSIX root, both ways VS Code matches (a copy of the matcher per
  `isLinux`, mocked in Monaco's `platform`); no nested root keeps `**/*`.
- `checkout-clients.test.ts`: `CheckoutClients` on a stand-in host (roots set by the test,
  real `checkoutClientOptions`): a root added and removed, the outer client restarted when a
  nested root comes and goes (not for a root inside the nested one), restart, waiting requests
  sharing one run, a failed start, a failed stop holding up neither a restart nor a refresh,
  `stopAll`; `stopLanguageClient` on a client that throws as `vscode-languageclient` 11's does
  (running, starting, start failed, stopped, a timed-out stop); `clientAt` (the innermost root,
  drive letter and folders in another case); `watchCheckoutRoots` on the stub's watcher events
  (`fire`) and `workspaceFoldersChanged`, and both together. Created folders on fake
  timers and the stub's disk (`onDisk`, `statted`): one lookup after a burst of folders, a
  `stat` and no lookup for a file, no `stat` in `node_modules` and `.git`, nothing after a
  dispose; with `CheckoutClients`, a folder event that brings a root one level down starts its
  server, one that brings none leaves every client alone.
- `uri-converters.test.ts` (drive letters `c%3A` in either case, spaces and umlauts, UNC, the
  pass-throughs, a nested root's paths, folders in other cases) and `client-options.test.ts` (roots,
  nested roots, selector, the four watchers and their event kinds, the dropped events of a
  nested root (in any case but on Linux), `node_modules` and dot-folders, converters, init options) run against
  `test/vscode-stub.ts`, the Vitest alias for `vscode`: `Uri` is
  `vscode-uri` (VS Code's own Uri, a devDependency), `RelativePattern`, `workspace.findFiles` and
  `createFileSystemWatcher` record what they get; a watcher's `fire` and `workspaceFoldersChanged`
  report the events VS Code would.
