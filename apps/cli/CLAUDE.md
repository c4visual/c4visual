# apps/cli

The `c4visual` command line: offline validation and compilation for CI pipelines, consultants and
local development, the semantic diff of two revisions of a local clone, the spreadsheet import into
a local folder, plus the MCP tools over stdio. No server needed. It reads through
`@c4visual/workspace` and compiles with `@c4visual/engine`; it never commits and has no role check (it runs as
the local user).

## Run

```sh
pnpm --filter @c4visual/cli build
node apps/cli/dist/c4visual.mjs validate examples/muster-fertigung
```

Commands: `validate`, `build`, `assess` (value stream maturity), `mcp` (each with `--ref <rev>`), `init` (`--example`), `diff
<base> <head>`, `export <view>` (SVG, `--ref` too), `export context` (the AI context pack,
Markdown or JSON), `export dbt --system <id>` (the dbt file of a DWH system), `import <file>` (`--apply`). Details per command and option in
[Commands](notes/commands.md).

## Rules

- **Exit codes** (`EXIT_CODES`): `0` no errors (and at most `--max-warnings` warnings), `1` errors
  or too many warnings, `2` usage or IO failure. `build` writes its file also with errors; `assess`, `diff`,
  `init`, `mcp` exit 0 or 2; `import` exits 1 when refused (`introducedErrors`,
  `tooManyOperations`, `unsafePath`; nothing written, also with `--apply`), else 0 or 2.
- **Output:** human-readable and localized by default; `--json` prints exactly one JSON document on
  stdout. Logs and errors go to stderr (`c4visual: <message>`, plus a help hint for usage errors),
  never into stdout. `mcp`'s stdout carries only JSON-RPC (`console.log/info/debug` routed to
  stderr).
- **Language:** `--lang`, else the workspace's `defaultLocale` (`init` skips it; `--ref` uses the
  ref's), else the first non-empty of `LC_ALL`, `LC_MESSAGES`, `LANG` (`de*` → German), else the
  system locale (`Intl`), else English. All texts live in `packages/i18n` (`ui:cli.*`,
  `ui:diagnostics.severity.*`, `diagnostics:*`); plurals use `_one`/`_other` with `{{count}}`.
  Texts the web app has are shared through `Messages.ui` (`import.*`, `edit.errors.invalid.*`);
  a numeric `count` picks `<key>_one`/`<key>_other` before `<key>`, as i18next does.
- **Diagnostics** are rendered for Experts by `@c4visual/diagnostic-text` (ADR-0029):
  `renderMessage` passes `dslPath`. A human line is `path:line:column  Severity  CODE  message`
  (1-based), then a blank line and `0 errors, 17 warnings, 13 infos`.
- Read through `@c4visual/workspace` (`FolderWorkspace`, `GitWorkspace`), compile with
  `@c4visual/engine`. **Never `process.exit`:** `run` returns the code and the bin sets
  `process.exitCode`, so output is flushed first.
- **Windows is first-class:** command-line paths resolve with `node:path` against the cwd (`\` and
  `/`, drive letters, UNC; a trailing `"` from cmd.exe dropped). Workspace paths stay POSIX
  (`FileSet`, JSON `file`). Printed paths use `/` everywhere, relative to the cwd when inside it,
  absolute otherwise; JSON `workspace` and `out` are absolute OS paths. No shell, no bash-only
  scripts.
- **`--ref <rev>` never reads the working tree or index**; files print by their paths in the
  commit's tree, `--json` adds `ref` and `commit`.
- **`init` and `init --example` never overwrite:** one existing file and nothing is written
  (`cli.error.fileExists`, exit 2). `init` paths stay portable: the company name lives in DSL text,
  never in a path; the first department is the fixed `it`.
- **`import` is the server's import, not a copy of it** (ADR-0032): same reader, planner and
  submit checks in the server's order, its path rules included (`checkFileChanges` without the size
  limits, `caseTwinOf`'s tree twin: `src/import-write.ts`); a folder only (`--ref` refused);
  `--apply` writes all or nothing, only onto files as planned, never onto an existing file for a new
  one; writes keep each file's line endings and BOM, nothing committed, no role check. Its refusal keys are chosen by
  `refusalMessage` exactly as the web dialog's `invalidProblem` chooses them: change them together
  (`test/import-refusal.test.ts` pins the keys).
- **`diff` counts a rename once**, from `C4visual-Renamed-Key` trailers, each pair only when
  `renamedKeysProblem` accepts it: a trailer cannot make anything but a genuine rename one.
- **`mcp` has no authentication:** `folderMcpContext` and `gitMcpContext` authorize every tool and
  ref; the process runs as the local user; roles and department scope are the server's job
  (ADR-0008). `list_refs` lists the managed refs of ADR-0004 as the server does. `validate_dsl`
  overlays in memory and writes nothing.
- **Bundled** into one executable ES module `dist/c4visual.mjs`: Vite SSR build, every
  dependency inlined, Node built-ins imported, no code splitting, `#!/usr/bin/env node` banner, not
  minified (license comments kept). Node 24+. `test/bundle.test.ts` checks it imports only
  built-ins.
- **Notices and SBOM:** the build writes `dist/THIRD-PARTY-NOTICES.txt` (via
  `bundleNotices` of `scripts/license-notices.mjs`, shared with the Docker image and VS Code) and
  `dist/c4visual-cli.cdx.json` (`scripts/sbom.mjs`) from the bundle's modules;
  `test/bundle.test.ts` checks both against the actual modules. `turbo.json` names those root
  scripts and the manifest in `build`'s and `test`'s inputs; `tsconfig.json` sets `allowJs`.
- **Version:** `src/version.ts` reads the root `package.json` (0.6.2, tag `v0.6.2`; the first
  release was 0.1.1); no test may expect a literal version. `scripts/version.test.mjs` checks every
  manifest against root. Each release's bump and tag are the owner's
  ([docs/process/release.md](../../docs/process/release.md)).
- **Public API** is `src/index.ts`, pinned by `test/index.test.ts`: change them together
  ([Public API](notes/public-api.md)).
- **Pinned together:** `scripts/docs.test.mjs` requires
  [docs/model/expert-tools.md](../../docs/model/expert-tools.md) to list every command of
  `COMMANDS` (`src/args.ts`) and [docs/reference/cli.md](../../docs/reference/cli.md) every command
  with each of its options; `test/tutorial.test.ts` replays
  [docs/model/tutorial.md](../../docs/model/tutorial.md) onto `examples/tutorial`;
  `validate.test.ts` and `init.test.ts` require exactly the example README's diagnostics. Change
  them together.
- **A new diagnostic code needs a fixture** in `test/diagnostic-params.test.ts`, which
  asserts every code of spec §15 raises exactly `diagnosticParams[code]`.
- **Example dates must not fall due:** `test/bundle.test.ts` runs the built CLI with the real clock
  (`validate --today`; examples/CLAUDE.md).
- **Tests** run in-process through `run` with captured streams (`test/helpers.ts`: `runCli`, temp
  workspaces; `now` fixed to 2026-11-14). Git tests use real temporary repositories (`git
  fast-import`); the only test on this repository's own git reads `HEAD` and never writes.
  `turbo.json` adds `examples/muster-fertigung` to `build`'s inputs and the tutorial to
  `test`'s.

## Map

```
src/
  main.ts            bin entry (bundle input)
  cli.ts             run: parse, dispatch, report failures (exit code 2)
  args.ts            parseCommandLine, COMMANDS, OPTIONS, COMMAND_OPTIONS
  help.ts            localized help texts
  context.ts         CommandContext (io, languages, path display), Command
  commands/          validate, build, assess, diff, export (views, context and dbt), import, init, mcp; compile-folder (validate, build, assess)
  report.ts          renderMessage, counts, exit outcome, human lines, DiagnosticJson
  example.ts         init --example: the example's files, inlined at build time
  mcp-context.ts     folderMcpContext
  git-mcp-context.ts gitMcpContext (mcp --ref)
  mcp-overlay.ts     the changed files and document texts of a tool call over the workspace
  git-refs.ts        listManagedRefs, resolveRef (--ref)
  workspace.ts       FolderWorkspace and GitWorkspace reads + error mapping
  locale.ts, paths.ts, messages.ts, io.ts, errors.ts, version.ts
vite.config.ts       the bundle, its notices and SBOM; vitest.config.ts keeps tests off SSR settings
turbo.json           build hashes the example and the notices scripts
```

## Notes

- [Commands](notes/commands.md): read before changing a command, option or argument parsing
  (`--ref`, a folder inside a clone, `init` and `init --example`, `diff`, `import`, their output).
- [Rules](notes/rules.md): read before changing exit codes, output, language, diagnostics
  rendering, path handling, `mcp` (refs, caching, `list_refs`) or the bundle and notices.
- [Public API (`src/index.ts`, pinned by `test/index.test.ts`)](notes/public-api.md): read before
  changing an export or a JSON shape (`ValidationJson`, `BuildJson`, `InitJson`, `DiffJson`,
  `ImportJson`).
- [Layout](notes/layout.md): read before adding or moving a source module.
- [Tests](notes/tests.md): read before changing a test file or what it pins (bundle, diagnostic
  params, diff, import, init, tutorial, git-ref, mcp).
- [Running it locally](notes/running-it-locally.md): read before changing how the bundle is built
  or started by hand.
- [`validate --today`](notes/validate-today.md): read before changing the date-relative
  findings of `validate`.
- [SVG view export](notes/svg-view-export.md): read before changing `c4visual export`, its
  options or its tests.
- [AI context pack export](notes/context-pack-export.md): read before changing `export
  context`, its options or what it passes to `packages/context-pack`.
- [dbt export](notes/dbt-export.md): read before changing `export dbt`, `--system`, the
  prefixes or what it passes to `exportDbt`.
- [Release version](notes/release-version.md): read before changing `src/version.ts` or a
  version check.
