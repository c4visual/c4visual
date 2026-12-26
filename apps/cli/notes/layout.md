# Layout

```
src/
  main.ts          bin entry (bundle input): process.exitCode = await run(argv, processIo())
  cli.ts           run: parse, dispatch, report failures (exit code 2)
  args.ts          parseCommandLine, COMMANDS, OPTIONS, COMMAND_OPTIONS
  help.ts          localized help texts
  context.ts       CommandContext (io, languages, path display), Command
  commands/        validate, build, diff, import, init, mcp; compile-folder (shared by validate and build)
  report.ts        renderMessage, counts, exit outcome, human lines, DiagnosticJson
  example.ts       init --example: the example's files, inlined at build time
  mcp-context.ts   folderMcpContext
  git-mcp-context.ts  gitMcpContext (mcp --ref)
  mcp-overlay.ts   withOverlay: validate_dsl's files over a folder or commit (both MCP contexts)
  git-refs.ts      listManagedRefs, resolveRef: the managed refs of a repository or clone (--ref)
  workspace.ts     FolderWorkspace and GitWorkspace (--ref) reads + error mapping
  locale.ts, paths.ts, messages.ts, io.ts, errors.ts, version.ts
vite.config.ts     the bundle and its THIRD-PARTY-NOTICES.txt; vitest.config.ts keeps the tests off its SSR settings
turbo.json         build hashes examples/muster-fertigung (bundled by example.ts) and the notices scripts
```
