# AI context pack export

`export context [dir]` writes the AI context pack (ADR-0013 update 2026-11-28,
`packages/context-pack`) of the compiled folder or `--ref` commit: exactly
`contextPackMarkdown` or `contextPackJson` of `contextPack(model, { locale, commit })`, the text
MCP `get_context_pack` returns for the same commit and locale. `context` is a pseudo-view of
`export`: `parseExportArguments` returns `ContextExportArguments` (`view: "context"`, `format`)
instead of the view arguments, and the command branches after the compile.

- **Format:** `--format markdown|json`, default `markdown` (`get_context_pack`'s default); `svg`
  and anything else are `cli.error.exportOption` (exit `2`).
- **Language:** the compile's locale (`--lang`, else `defaultLocale`, else the environment), as
  for every command; the pack's labels follow it, its data does not.
- **Commit:** `--ref` passes the resolved full commit, so the header names it; a folder passes
  none (the pack then has no `commit`, as for a working copy). The pack never names the ref, the
  path, a date or the user, so `--today` is refused (`cli.error.exportViewOption`), as are the
  view options (`--audience`, `--focus`, `--theme`, `--level`, `--grouping`, `--parts`,
  `--collapsed`, `--color-by`, `--property`).
- **Errors:** compiler errors return `1` and write nothing, as for a picture: a pipeline must not
  hand an AI the meaning of a partial model. *Following the export command's
  rule ([SVG view export](svg-view-export.md)); MCP answers on any compiled model.*
- **Output:** `--out` absent or `-`: only the pack on stdout, the report on stderr; a file
  (folders created): the report and `cli.export.wroteContext` on stdout (`writeExport`, shared
  with the SVG).

`test/export-context.test.ts` compares stdout and files in both formats and languages with the
package's text, a bare-Git ref's pack with its commit, and the refusals; `test/bundle.test.ts`
runs the built CLI once (`--format json`).
