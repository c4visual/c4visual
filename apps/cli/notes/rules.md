# Rules

- **Exit codes** (`EXIT_CODES`): `0` no errors (and at most `--max-warnings` warnings), `1` errors
  found or too many warnings, `2` usage or IO failure (unknown command or option, bad value,
  missing folder, unreadable or non-UTF-8 file, unwritable `--out`, `init` would overwrite).
  `build` writes its file also when the workspace has errors. `diff`, `init` and `mcp` exit with
  0 or 2. `import` exits with 1 when the import is refused (`introducedErrors`,
  `tooManyOperations`, `unsafePath`; nothing is written, also with `--apply`), else 0 or 2.
- **Output:** human-readable and localized by default; `--json` prints exactly one JSON document
  on stdout. Logs and error messages go to stderr (`c4visual: <message>`, plus a help hint for
  usage errors) and never mix into stdout. `mcp`'s stdout carries only JSON-RPC (in the real
  process `console.log/info/debug` are routed to stderr).
- **Language:** `--lang`, else `defaultLocale` of the workspace's `c4visual.json`, else the first
  non-empty of `LC_ALL`, `LC_MESSAGES`, `LANG` (`de*` → German, anything else English), else the
  system locale (`Intl`, Windows), else English. `init` skips the workspace step. All texts live
  in `packages/i18n` (`ui:cli.*`, severities `ui:diagnostics.severity.*`, messages
  `diagnostics:*`); plurals use `_one`/`_other` keys with `{{count}}`.
- **Diagnostics** are rendered for Experts by `@c4visual/diagnostic-text` (ADR-0029):
  `renderMessage` passes `dslPath`, so element-key params become DSL paths (`erp.pps`) and step
  ids stay ids; lists are joined, `didYouMean` and `manualHandover` appended there. A
  human line is `path:line:column  Severity  CODE  message` (1-based, clickable in terminals),
  followed by a blank line and `0 errors, 15 warnings, 13 infos`.
- Read through `@c4visual/workspace` (`FolderWorkspace`) and compile with `@c4visual/engine`.
  Never `process.exit`: `run` returns the code and the bin sets `process.exitCode`, so output is
  flushed first.
- **Windows is first-class:** paths on the command line resolve with `node:path` against the cwd
  (`\` and `/`, drive letters, UNC; a trailing `"` from cmd.exe's `"C:\dir\"` is dropped).
  Workspace paths stay POSIX (`FileSet`, JSON `file`). Printed
  paths use `/` on every platform: relative to the cwd when inside it, absolute otherwise. JSON
  `workspace` and `out` are absolute OS paths. No shell, no bash-only scripts.
- **`mcp` has no authentication:** `folderMcpContext` and `gitMcpContext` authorize every tool
  and ref. The process runs as the local user and reads only what that user can read anyway;
  roles and department scope are the server's job (ADR-0008). A folder has one ref, `workspace`
  (kind `folder`, also `defaultRef`).
  Every tool call re-reads the folder and recompiles only when a file or the text of a document
  changed (by its content id); `validate_dsl`
  overlays in memory and writes nothing. `list_files` and `get_file` answer from the
  folder's `FileSet` (`FolderWorkspace.readFiles`: `c4visual.json`, `*.c4v`, `*.bpmn`, LF),
  read again on every call, and the `.md` texts of documents from the files (`listDocuments`,
  `readDocumentText`); one that cannot be read answers `unreadable`.
- **Documents** (ADR-0049): every compile, on a folder, a `--ref` and in both MCP hosts, gets the
  list of the texts with their content ids beside the `FileSet` (`WorkspaceContent`, read by
  `readFolderContent` and `readCommitContent` in `src/workspace.ts`; `withOverlay` for
  `validate_dsl`). A text that is not UTF-8, too large or oddly named is marked in it and stops no
  command. `diff` shows a changed text as the document's changed `content`.
  `test/documents.test.ts` compares the ids with the server's rule (`contentIdOf` of the stored text).
- **`mcp --ref <rev>`** serves the repository through `gitMcpContext`: `defaultRef` is `rev` as
  given; `list_refs` lists the managed refs of ADR-0004 as the server does (branches `main`,
  `scenario/<slug>`, `proposal/<id>`, tags `snapshot/<slug>`, by `refKind` of
  `@c4visual/api-contract` (the CLI takes from that package only this, `diffChangeCount`,
  `snapshotNoteOf` and the import's types), sorted with `compareRefs`, each with `commit` and `committedAt`; a
  snapshot also with `snapshot { createdAt, createdBy, note? }` from its annotated tag, as the
  server's `list_refs`: the tagger's date and name and the note of the tag message
  (`snapshotNoteOf` of `@c4visual/api-contract`: without the app's subject line and without a
  signature block, left out when empty); a lightweight tag has none). All of it, the commit dates
  included, comes from one `GitWorkspace.listRefHeads` (`refs/heads/`, `refs/remotes/`,
  `refs/tags/`): one `for-each-ref` and one `cat-file --batch` for the annotated tags, never a
  git process per commit (`listManagedRefs`, `test/git-ref.test.ts` counts them).
  **Which refs it lists:** the local branches `main`, `scenario/*`, `proposal/*`, the tags
  `snapshot/*`, and a clone's remote-tracking `refs/remotes/<remote>/{main,scenario/*,proposal/*}`
  under their short names (`scenario/erp-2027`), so the scenarios and proposals fetched from the
  server show although `git clone` checks out `main` only. Each name is listed once: a local
  branch wins over a remote-tracking one of the same name, and of several remotes `origin` wins,
  then the remote first by name (`listManagedRefs` in `src/git-refs.ts`). Every listed name is accepted as `ref` (`resolveRef`). Other
  branches and tags (`topic/*`, `v1`, a remote's `HEAD`) are not listed, but every tool takes any
  revision as `ref`. Each call resolves its ref again (a moved branch shows up at once); the files
  and compile result of the 16 most recently used commits stay in memory. `list_files` lists a
  commit with `GitWorkspace.listFiles` (blob sizes from `ls-tree -l`, no blob read, as the server); `get_file` answers from the kept files, for a document by
  reading its one blob.
- **Bundled** into one executable ES module, `dist/c4visual.mjs` (`pnpm build`): Vite's SSR build
  (Rolldown, the bundler the repo already uses for apps) with every dependency inlined, Node
  built-ins imported, no code splitting, a `#!/usr/bin/env node` banner, not minified (readable
  stack traces; license comments kept). Needs Node 24+. `test/bundle.test.ts` checks that it
  imports only built-ins.
- **Notices:** the build also writes `dist/THIRD-PARTY-NOTICES.txt` (`NOTICES_FILE`): a
  plugin in `vite.config.ts` passes the modules of the bundle's chunks (Rolldown's `moduleIds`) to
  `bundleNotices` of `scripts/license-notices.mjs`, the helper the Docker image and the VS Code
  extension share, so every inlined npm package is listed with its license and notice files. The
  workspace's own packages are covered by LICENSE. The same module set also writes
  `dist/c4visual-cli.cdx.json` via `scripts/sbom.mjs`: npm purls, versions and licenses
  identify bundled packages to scanners; the root package supplies the artifact version.
  `test/bundle.test.ts` checks the shipped inventory against the actual modules.
  `turbo.json` names all root scripts and the canonical package manifest it
  reads in `build`'s and `test`'s inputs; `tsconfig.json` sets `allowJs` for them.
- **CI artifact:** on `main` the `verify` job of `.github/workflows/ci.yml` runs this build
  after every check (and after the VS Code extension) and uploads `dist/c4visual.mjs`,
  `THIRD-PARTY-NOTICES.txt` and `c4visual-cli.cdx.json` as the artifact `c4visual-cli` (7 days),
  the way pipelines get the CLI until releases exist; `release.yml` builds the same three files.
  No npm package. `scripts/ci.test.mjs` pins those steps and reads the package name, `bin`, the
  `build` script and the three file names in `vite.config.ts`: change them together. How Experts
  get and use it: [the Expert tools guide, "The command line in CI"](../../../docs/model/expert-tools.md#4-the-command-line-in-ci).
