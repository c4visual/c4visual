# dbt export

`export dbt [dir] --system <id>` writes the dbt file (ADR-0042 §11, §12, `packages/context-pack`)
of the compiled folder or `--ref` commit for one DWH system: exactly `exportDbt(model, { system,
locale, commit, prefix, metricPrefix })`, the bytes the web's „Exportieren“ menu downloads for the
same ref, language and system (`apps/web/notes/view-exports.md`). `dbt` is a pseudo-view of
`export` like `context`: `parseExportArguments` returns `DbtExportArguments` (`view: "dbt"`,
`system`, `prefix`, `metricPrefix`) and the command branches after the compile (`dbtText`).

- **Target:** `--system` is required (`cli.error.dbtSystemMissing`). It names one of the model's
  DWH systems (`dwhSystems`: the systems that hold a DWH table, the web picker's choices), by id
  (`bi`) or key (`element:bi`); anything else, a container or a system without a DWH table too,
  is `cli.error.dbtSystem` with the list (exit `2`), and a model without a DWH system is
  `cli.error.dbtNoDwh`. *Following the rule "one target DWH system" and
  the picker's choices: `exportDbt` itself accepts any system, the CLI offers what the web offers.*
- **Prefixes:** `--prefix <text>` (sources, exposures, semantic models; default `c4v_`) and
  `--metric-prefix <text>` (metrics and measures; default none), ADR-0042's update of 2026-11-30.
  Each is checked before the compile with `isDbtPrefix` (`cli.error.dbtPrefix`) and may be empty
  (`--prefix ""` or `--prefix=`: `OptionSpec.empty`, the only options that take an empty value).
- **Language and commit:** the compile's locale, as for every command; `--ref` passes the resolved
  full commit into the header, a folder none.
- **Refused:** the view options, `--format` (the file has one format) and `--today` (it names no
  date) are `cli.error.exportViewOption`; the dbt options on a view or `context` too.
- **Errors and output:** as for the context pack ([AI context pack export](context-pack-export.md)):
  compiler errors return `1` and write nothing; without `--out` (or `-`) only the file on stdout,
  with a file the report and `cli.export.wroteDbt` on stdout.

`test/export-dbt.test.ts` compares stdout and files in both languages and with both prefixes with
the package's text, a bare-Git ref's file with its commit, and the refusals; `test/help.test.ts`
pins the help's dbt lines.
