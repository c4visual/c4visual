# Language server on a checkout

- **Semantic tokens.** The server sends the dsl's semantic tokens; the manifest declares the
  non-standard token types with a standard super type and the three modifiers, so themes colour
  them. The .vsix ships the four new Plex Mono font files.
- **Roots.** `findCheckoutRoots`: `vscode.workspace.findFiles("**/c4visual.json",
  "**/node_modules/**")`, the folders of the hits, unique and sorted. One `LanguageClient` (and one
  server process) per root, named `C4visual (<folder>)`; none when no root is open, so a `.c4v`
  outside every checkout gets no language features. "Sprachserver neu starten" stops every client,
  looks for the roots again and starts them anew.
- **Roots that come and go.** `watchCheckoutRoots` calls `CheckoutClients.refresh` on a
  `c4visual.json` created or deleted outside `node_modules` (a watcher on `ROOT_SEARCH.include`,
  change events ignored), on a deleted folder that held a running root and on a created folder
  (one watcher on `**/*` for created and deleted paths: VS Code reports a deleted or created
  folder, not its files) and on `onDidChangeWorkspaceFolders`.
  `refresh` looks for the roots again (`findCheckoutRoots`), stops the clients of roots that went,
  starts clients for new ones and gives a root whose `nestedRoots` changed a new client (its
  selector, converters and file events are fixed at start; the outer server then reads the
  folder again or skips it), stopping before starting. Runs (refresh, restart, stopAll)
  go one after the other; the requests that arrive during a run share one more. A client that
  does not start stays listed, so the next run stops it; its own notification reports the failure.
  Stopping never throws (`stopLanguageClient`): `vscode-languageclient` 11's `stop()` throws
  unless the client runs, so a starting client is awaited first and only a running one is
  stopped; a stop that fails (the 2 s timeout) is in the client's output channel. `restart` takes
  the clients off the list before stopping them, and the stops run as `Promise.allSettled`, so one
  failed stop leaves no other server stopped but listed and keeps no new client from starting.
  `activate` does not fail on a client that does not start.
  After `stopAll` (`deactivate`) nothing starts. A deleted folder holds a root when the root's
  `c4visual.json` lies inside it (`checkoutPath`, so `/C:/…` from the watcher matches `/c:/…` from
  `findFiles`, and a UNC server in any case). and its
  comment.
- **A checkout folder that arrives whole.** A folder moved, copied or cloned into the
  workspace from outside VS Code (Explorer, `git clone` in a terminal) may raise only its folder's
  create event, none for its `c4visual.json`. The `**/*` watcher asks `vscode.workspace.fs.stat`
  once per created path; a folder (`FileType.Directory`, also a link to one) schedules a
  `refresh` once the folder creates have paused for `FOLDER_CREATE_DEBOUNCE_MS` (250 ms), so a
  burst of folders gets one lookup of the roots, a created file costs a `stat` and no lookup, and
  `findFiles` finds the root at any depth of the new folder. No `stat` for paths in
  `node_modules` (no roots there, `ROOT_SEARCH`) and `.git` (`files.exclude` hides it from
  `findFiles`, and git creates folders there on a fetch) or for a `c4visual.json` (the config
  watcher's event). A folder that brings no root costs one lookup and changes no client. Disposing
  drops a waiting lookup. first option (folder events →
  debounced `refresh`): a `stat` of `<folder>/c4visual.json` alone would miss a root deeper in
  the folder.
- **Nested roots.** A root inside another root belongs to its own client only: the outer
  server's `FolderWorkspace` (`skipNestedWorkspaces: true`; by default, as in the CLI, such a folder
  is read) skips every folder below its root that holds `c4visual.json`, and the outer client
  leaves `nestedRoots(root, roots)` (the outermost roots inside it) out of its selector, its
  converters and its file events. So a `.c4v` there reaches the innermost root's
  server only, and each finding is reported once.
- **URIs.** The server works on `c4visual:/<path>` (`workspaceDocumentUri` of dsl, unchanged); the
  client's `uriConverters` map `file:///<root>/<path>` to it and back, drive letters in either case
  (`file:///c%3A/…` and `Uri.file`'s `/C:/…`), encoded spaces and umlauts, UNC shares (the server
  is the authority, compared case-insensitively). Everything else passes through unchanged, also
  the root folder itself, so Langium's workspace manager finds no `c4visual:/` folder to load, and
  a nested root's paths, in both directions.
- **Client options** (`checkoutClientOptions`): document selector `{ scheme: "file", language:
  "c4visual", pattern: { baseUri: <root>, pattern: "**/*" } }` (only `.c4v` buffers reach the
  server: Langium would try to build any other open document); `synchronize.fileEvents` with
  four watchers under the root (the extension disposes them with the client):
  `**/*.{c4v,bpmn}`, `c4visual.json` and `{catalog,departments}/**/*.md` (the texts of documents)
  report changes, `**/*` (`CREATE_DELETE_PATTERN`) every path created or deleted, since VS Code
  reports a created, deleted or renamed folder, not its files. So each event comes once, and any
  other changed file sends none. The
  middleware drops events inside `node_modules` and dot-folders (`.git`'s lock files come and go
  with every git command). **The server registers no watcher of its own:** Langium's
  `**/*` (by dynamic registration, which VS Code allows) brought every file change of the VS Code
  workspace to every root's server; `fileWatchers: []` of `createC4visualLspServices` turns it
  off. (watchers relative to the root) and Langium's reason
  for `**/*` (folder events); `language-server.test.ts` asserts that nothing is registered.
  `initializationOptions` `{ root: <fsPath>, locale: uiLocale(vscode.env.language) }`.
- **The selector with nested roots** (`ownedPatterns`). VS Code's globs know no exclusion, so the
  filters spell out what is left: in each folder on the way to a nested root its files (`*`) and
  every other subfolder (`<name glob>/**`), the names by their letters (`otherNames`: for `b` and
  `b2`, `[!b.-0\-^]*`, `[].0^]*`, `b[!2.-0\-^]*`, `b[].0^]*`, `b2?*`). VS Code copies a class into
  its regular expression as it is, so `[!e]` also matches `/` and `\` (on Windows `d[!e]*/**` took
  `d\x.c4v`), and a glob class can name neither `/` nor, after `!`, `]`: every negated class ends
  with the ranges `.-0` and `\-^`, and the names going on with `.`, `0`, `]` or `^` get a class of
  their own. A nested root with `{` or `}` in its path cannot be spelled (VS Code counts braces to
  split at `/`, also inside a class) and stays in the outer selector; its converters and file
  events still leave it out. A watcher's glob cannot leave a folder out either: the client's
  `middleware.workspace.didChangeWatchedFile` drops a nested root's events.
- **Case.** VS Code matches a selector pattern's base folder without case on Windows and
  macOS (`isLinux` in its glob) but the glob part with case. So with `PATHS_IGNORE_CASE`
  (`process.platform !== "linux"`, the default of `checkoutClientOptions`, `nestedRoots`,
  `uriConverters` and `checkoutPath`) `otherNames` gives every letter all its `caseVariants` (the
  UTF-16 units with the same lower case: `[!bB…]`, `[bB]2?*`, `k` also the Kelvin sign), the
  nested roots are found and left out of the converters and file events in any case, and the root
  prefix matches in any case: a document opened as `B/x.c4v` beside the nested folder `b` reaches
  the nested client only, which maps it. On Linux everything keeps its case. and VS Code's matcher. A path relative to a root keeps the document's case.
- **Server** (`startCheckoutLanguageServer`, written after the web editor's worker
  `apps/web/src/features/working-copy/worker/language-server.ts`, not imported: no app imports an
  app): on `initialize` it reads the root once with `FolderWorkspace.readDecodableFiles()` (nested workspaces skipped) into
  `CheckoutFileSystem` and `compiler.load`s it (`createCompiler({ session })` on the LSP services'
  session). A buffer's text (`didOpen`/`didChange`) is the file's text: open buffers win. A file
  event re-reads that one file (`FolderWorkspace.readFile`), whose text counts unless a buffer holds it; closing a
  buffer re-reads its file. An event for a folder (VS Code reports a deleted, created or renamed
  folder, not its files) reads the checkout again; events in `node_modules` and dot-folders are
  ignored. Changes wait `UPDATE_DEBOUNCE_MS` (150 ms, the web editor's; faster service sets
  do not speed up session updates) and compile together (`compiler.update`). Folders in
  `CheckoutFileSystem` list nothing, so the compiler's session is the only loader. A `.c4v` file
  outside the layout (C4V-FILE-006) stays ignored when a buffer or a file event makes Langium
  build its document: the compiler limits the session to the layout's files, so the document has
  no part in the compile and exports nothing (`outside-layout.test.ts`; its buffer still has
  hovers and completion against the workspace).
- **Texts of documents** (`.md` below `catalog/` and `departments/<id>/`, ADR-0049;
  `documents.test.ts`). Every compile gets their list with the content ids (`readDocuments` with
  model's `contentIdOf`); the texts themselves are never held, nor are they in `CheckoutFileSystem`.
  A text counts once it is saved, as a `.bpmn` does: `markdown` stays out of the document selector,
  which would also offer the `.c4v` completion, hover and rename in Markdown files. A changed text is
  read alone (`readDocument`); a created or deleted one lists all texts again, because after a rename
  in the letter case only Windows and macOS still find the file by its old name; a folder's event
  brings them with the checkout, also for a folder that held nothing but texts. The same list as
  before compiles nothing. A text that is not UTF-8 or is too large stands in the list as unreadable:
  no error and no notification of the server's, unlike a `.c4v` or `.bpmn`. One that cannot be
  opened (locked, no permission) never makes the checkout `unread`: the list marks it unreadable, and a
  changed one keeps its last entry, with a warning in the output channel.
- **Files that cannot be read** (`unreadable-checkout.test.ts`). A clean Problems panel must mean
  that everything was checked, so the user is told. A file that is not UTF-8 is left out
  (`FolderWorkspace.readDecodableFiles`) and the rest is compiled without it, so files that refer to
  it may show findings that follow; the texts say so. The file carries an error of the server's own
  (`publishWorkspaceDiagnostics`' `hostErrors`, no `C4V-…` code: for the CLI it is a read error, not
  a finding) and a `window/showMessage` notification names the files that became unreadable, once,
  all of one debounce together (`publish`). The texts name both steps of the repair, reopening with
  the real encoding before saving as UTF-8: VS Code opens such a file as UTF-8 and shows U+FFFD, and
  saving that writes it for good. While a `.c4v` file is left out, a rename is refused
  (`file_unreadable`) and the quick fixes that edit other files are not offered (`unreadableFile` of
  `createC4visualLspServices`), since its references would be left behind. The same holds when a file turns bad later: it leaves the compile, as
  after a restart. An open buffer's text is still compiled, and the error stays until the saved
  file is UTF-8 again (every file event reads the file, also behind a buffer). A root that cannot be
  read at all (missing, no permission) is logged, shown once per failure and served empty; until a
  read of the whole checkout succeeds, every file event and closed buffer reads the checkout again
  instead of its one file. A single file that a file event cannot read for another reason (locked)
  is logged and the compiler keeps what it had. The texts are `ui:vscode.unreadable.*`.
- **Words.** Findings are published per file after every compile with the CLI's messages:
  `renderDiagnosticWith(diagnostic, diagnosticTexts(locale), dslPath)` (ADR-0029). The hover's
  labels (`ui:editor.hover`, `enums:elementKind`) and a refused rename's reason
  (`ui:editor.rename.*`, a `ResponseError` `RequestFailed` with the `RenameFailure` as `data`)
  come from `packages/i18n` in the same language. A rename answers `renamedKeys` beside `changes`.
  The quick fixes' titles (`ui:editor.codeAction.*`, `quickFixTitleText`, element keys as DSL
  paths) too; VS Code applies their edits itself (a promote into a new catalog file as a
  `CreateFile`, which the client's URI converters map into the checkout), and the file is saved
  as any other edit.
- `idle()` resolves once every received change is compiled and published (a waiting debounce runs
  at once): for tests.
