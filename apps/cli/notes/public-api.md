# Public API (`src/index.ts`, pinned by `test/index.test.ts`)

- `run(argv, io: CliIo) → Promise<ExitCode>`: the whole CLI; `argv` = the arguments after
  `c4visual`. `CliIo { cwd, env, systemLocale?, stdin, stdout, stderr }`; `processIo()` is the
  real process. `EXIT_CODES { ok: 0, errors: 1, failure: 2 }`, `ExitCode`, `CliError` (a usage
  or IO failure with a `ui:cli.*` key and params).
- `parseCommandLine(argv) → CommandLine` (`run` | `help` | `version` | `error`), `COMMANDS`,
  `COMMAND_OPTIONS`, `CommandName`, `CommandOptions`.
- `folderMcpContext({ root, locale, onError? }) → McpContext`, `FOLDER_REF` (`"workspace"`): the
  MCP host of `c4visual mcp`, reusable by other local hosts (VS Code).
- `gitMcpContext({ workspace: GitWorkspace, folder?, defaultRef, locale, onError? }) → McpContext`
  (`GitMcpContextOptions`): the host of `c4visual mcp --ref` for a local git repository; `folder`
  reads that folder of each commit's tree.
- `renderMessage(diagnostic, locale)` (Expert rendering: `renderDiagnostic` with `dslPath`),
  `VERSION` (from package.json).
- JSON shapes: `ValidationJson` (`validate --json`: `workspace`, `ref?`, `commit?`, `folder?`, `locale`,
  `valid`, `counts`, `maxWarnings?`, `tooManyWarnings?`, `diagnostics: DiagnosticJson[]` with `code`, `severity`,
  `message`, `target?`, `file?`, `line?`, `column?`, `endLine?`, `endColumn?`, `params`),
  `BuildJson` (`build --out <file> --json`: `ValidationJson` + `out`), `AssessJson` (`assess
  --json`: `workspace`, `ref?`, `commit?`, `folder?`, `locale`, `valueStreams:
  ValueStreamMaturity[]` of `packages/model`), `InitJson` (`workspace`,
  `locale` = the written `defaultLocale`, `files`), `DiffJson` (`diff --json`: `workspace` = the
  absolute `[dir]`, `folder?`, `base` and `head` as `DiffSideJson { ref, commit }`, `mergeBase`
  (`null` for unrelated histories), `changeCount`, `diff: ModelDiff`), `ImportJson` (`import
  --json`: `workspace`, `file` (absolute), `locale`, `format`, `csv?`, the server preview's
  `sheets`, `rows` and `infos`, `operations`, `maxOperations`, `planHash?`, `files: { path, change
  }[]`, `introduced` and `resolved` as `DiagnosticJson[]`, `status`).
