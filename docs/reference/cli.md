# Command line

<p class="lead">Every command and option of <code>c4visual</code>, the command line that checks, compiles, exports, compares and imports a workspace without a server.</p>

The command line is one file, `c4visual.mjs`, that runs with Node 24 or later. Where to get it
and how to keep it at the version your server runs: [Get the command
line](../model/expert-tools.md#get-the-command-line). This page writes `c4visual` for
`node <path>/c4visual.mjs`.

## Usage

```text
c4visual <command> [folder] [options]
```

| Command | Does |
|---|---|
| [`validate`](#c4visual-validate) | Checks a workspace and prints its findings |
| [`build`](#c4visual-build) | Compiles a workspace and writes the model, findings and analyses as JSON |
| [`assess`](#c4visual-assess) | Prints the maturity score of each value stream with its dimensions |
| [`export`](#c4visual-export) | Writes a view as SVG, the AI context pack, or the dbt file of a DWH system |
| [`diff`](#c4visual-diff) | Compares two revisions of a git repository |
| [`import`](#c4visual-import) | Imports a spreadsheet into a workspace folder |
| [`init`](#c4visual-init) | Creates a new workspace |
| [`mcp`](#c4visual-mcp) | Serves the MCP tools over stdio for a local folder |

`[folder]` is the workspace folder, by default the current one. `c4visual <command> --help`
prints the options of one command.

## Options of every command

| Option | Does |
|---|---|
| `--lang de\|en` | The language of the output. Default: `defaultLocale` in `c4visual.json`, then the system language. |
| `-h`, `--help` | Shows the help. |
| `-v`, `--version` | Shows the version. |

## Exit codes

| Code | Means |
|---|---|
| `0` | No errors |
| `1` | Errors found, or more warnings than `--max-warnings` allows (`import`: refused) |
| `2` | A usage or IO failure: an unknown option, a missing folder, a file that cannot be read |

## Read a git revision

`validate`, `build`, `assess`, `export` and `mcp` read a folder's files by default. With `--ref <rev>` they
read the commit `<rev>` (a branch, tag, commit id or any other git revision) from the git
repository in the folder instead: a bare repository, a clone or its `.git` folder. In a folder
inside a clone, they read that folder of the commit. Nothing is checked out. Either way the texts of documents
(`.md` below `catalog/` and `departments/<id>/`) are read as well.

```sh
c4visual validate . --ref main
c4visual validate . --ref scenario/soll-2027
```

## c4visual validate

```text
c4visual validate [folder] [options]
```

Checks a workspace and prints its findings, the same ones the app shows
([Diagnostics](diagnostics.md)).

| Option | Does |
|---|---|
| `--ref <rev>` | Reads the commit `<rev>` instead of the folder's files ([Read a git revision](#read-a-git-revision)). |
| `--today <date>` | The reference date of the date-relative hints (vendor support ended, the last day to give notice for a contract within 90 days or past), as `YYYY-MM-DD`. Default: today. |
| `--json` | Prints JSON on stdout; messages go to stderr. |
| `--max-warnings <n>` | Exits with code `1` when there are more than `<n>` warnings. |

```sh
c4visual validate .
c4visual validate . --max-warnings 0 --json > findings.json
```

Each finding is one line: file, line and column, severity, code and message. A count ends the
report.

```text
departments/vertrieb/vertrieb.c4v:41:10  Warning  C4V-PR-003  Manual handover (Medienbruch) in the process “o2c”: …
catalog/capabilities.c4v:26:14  Info  C4V-CAP-001  No system or module supports the capability “qualitaetspruefung” (gap).

0 errors, 17 warnings, 13 infos
```

## c4visual build

```text
c4visual build [folder] [options]
```

Compiles a workspace and writes the result as JSON: the model, the findings and the analyses.

| Option | Does |
|---|---|
| `--ref <rev>` | Reads the commit `<rev>` instead of the folder's files. |
| `-o`, `--out <file>` | Writes the JSON to `<file>` instead of stdout. |
| `--json` | Prints JSON on stdout; messages go to stderr. |
| `--max-warnings <n>` | Exits with code `1` when there are more than `<n>` warnings. |

```sh
c4visual build . --out model.json
```

## c4visual assess

```text
c4visual assess [folder] [options]
```

Prints the maturity score of each value stream, from 1.0 to 10.0, with its dimensions (six, seven
with **Target fit** when the stream states a target), as the
process map's badge shows it ([The maturity score](../model/value-streams.md#the-maturity-score)).
The score is computed by fixed rules from the model: the same commit gives the same score. It is
no check: the exit code is `0` also when the workspace has errors, `2` for a usage or IO failure.

| Option | Does |
|---|---|
| `--ref <rev>` | Reads the commit `<rev>` instead of the folder's files: compare a snapshot or a scenario with today. |
| `--stream <id>` | Only this value stream, by id (`maschinenauftrag`) or key (`valueStream:maschinenauftrag`). Default: every value stream. An unknown one exits with code `2`. |
| `--json` | Prints JSON on stdout: per value stream its score, each dimension's score, weight (the fixed weight, not the share) and counts, and the elements that lost points with a reason. |

```sh
c4visual assess .
c4visual assess . --ref snapshot/ist-2026-q3 --stream maschinenauftrag
c4visual assess . --json > maturity.json
```

```text
Maschinenauftrag: maturity 8.6 / 10
  Coverage: 90 % (weight 17 %)
  Flow continuity: 93 % (weight 17 %)
  System support: 91 % (weight 17 %)
  Data: 61 % (weight 13 %)
  Steering: 40 % (weight 9 %)
  Consistency: 100 % (weight 13 %)
  Target fit: 95 % (weight 13 %)
```

A value stream that states a target (spec 1.4) gets the seventh dimension **Target fit**; each
weight is then the dimension's share of the weights present (the target fit's 15 beside the
others' 100). Without a target the six dimensions keep their weights of 20, 20, 20, 15, 10 and
15 %.

## c4visual export

```text
c4visual export <view> [folder] [options]
```

Writes a picture of a view as SVG, the AI context pack as Markdown or JSON, or the dbt file of a
DWH system. Compiler errors exit with code `1` and write nothing; warnings are allowed.

| `<view>` | Writes |
|---|---|
| `landscape` | The company landscape |
| `processJourney` | A process journey: the systems and interfaces of one process (`--focus`) |
| `masterDataMap` | The master data map; with `--focus` one object's |
| `capabilityHeatmap` | The capability map |
| `data-model` | The data model diagram; with `--focus <record>` that record's star |
| `lineage` | Where the numbers of a KPI (`--measure`) or a report (`--report`) come from |
| `process-map` | The process map: a value stream's stages × the departments with their processes (`--stream`, default the first; `--area`) |
| `context` | The AI context pack: the business data model for an AI assistant, no records |
| `dbt` | `models/_c4visual.yml` for the DWH system `--system` names |

| Option | Does |
|---|---|
| `--ref <rev>` | Reads the commit `<rev>` instead of the folder's files; the footer or header then names it. |
| `--format <value>` | `svg` (default) for a view; `markdown` (default) or `json` for `context`. |
| `-o`, `--out <file>` | Writes to a file. Without it, or with `-`, stdout holds only the output and stderr the report. |
| `--focus <key>` | The element in focus: required for a process journey; the landscape's element (`element:erp`), the master data map's object (`data:material`), the data model's record. Lineage refuses it: it takes `--measure` or `--report`. |
| `--audience <value>` | `management` (default), `keyUser` or `expert`. |
| `--theme <value>` | `light` (default) or `dark`. |
| `--level <value>` | Landscape: `L0` (default), `L1`, `L2` or `L3`. |
| `--grouping <value>` | Landscape: `department` (default), `site` or `isa95`. |
| `--parts <value>` | Landscape at `L3`: `functional` or `technical`. |
| `--collapsed <value>` | Landscape: `auto` (default), `all` or `none`. |
| `--color-by <value>` | Landscape: a property key (`lifecycle`, `criticality`, `hosting`, `disposition` or a key with a `propertyScale`). Capabilities: `coverage`, `local`, `property` or `systemProperty`. Data model: `standard` (default) or `leadingSystem`. Lineage: `standard` (default) or `system`. Process map: `standard` (default), `reviewStatus`, `lifecycle` or `department`. |
| `--property <key>` | The property key of a capability colouring. |
| `--measure <id>` | Lineage: the KPI, by id (`nettoumsatz`) or key (`measure:nettoumsatz`). |
| `--report <id>` | Lineage: the report, by id (`monatsbericht`) or key (`report:monatsbericht`). |
| `--stream <id>` | Process map: the value stream, by id (`auftragsabwicklung`) or key (`valueStream:auftragsabwicklung`). Default: the workspace's first. |
| `--area <id>` | Process map: a department and the departments below it, by id (`vertrieb`) or key (`org:vertrieb`). Default: every department. |
| `--system <id>` | dbt: the DWH system, by id (`bi`) or key (`element:bi`). |
| `--prefix <text>` | dbt: the prefix of the source, exposure and semantic model names. Default: `c4v_`. |
| `--metric-prefix <text>` | dbt: the prefix of the metric and measure names. Default: none, they keep the KPI's id. |
| `--today <date>` | The date stamped on a picture, as `YYYY-MM-DD`. Default: today. |

```sh
c4visual export landscape . --out landscape.svg
c4visual export processJourney . --focus process:o2c --audience expert --out o2c.svg
c4visual export lineage . --report monatsbericht --color-by system --out herkunft.svg
c4visual export process-map . --stream auftragsabwicklung --area vertrieb --out prozesslandkarte.svg
c4visual export context . --format json --lang en --out context-pack.json
c4visual export dbt . --ref main --system bi --out models/_c4visual.yml
```

The command line has no database, so a picture always uses the built-in colours, never an
admin's colour profile. What each export holds, and how a dbt project uses the dbt file: [Expert
tools](../model/expert-tools.md#4-the-command-line-in-ci).

## c4visual diff

```text
c4visual diff <base> <head> [folder] [options]
```

Compares two revisions of a git repository: the elements added, removed and changed between
`<base>` and `<head>`, and the value scales and the settings in `c4visual.json` that differ. A document whose text differs is a changed
document; the text itself is not shown. The folder is a git repository (bare, a
clone or its `.git` folder) or a folder inside a clone. An element renamed in C4visual between
the two counts as one changed element.

| Option | Does |
|---|---|
| `--json` | Prints JSON on stdout; messages go to stderr. |

```sh
c4visual diff snapshot/ist-2026-q3 main
c4visual diff main scenario/soll-2027 --json > changes.json
```

## c4visual import

```text
c4visual import <file> [folder] [options]
```

Imports a spreadsheet (`.xlsx`, `.xls`, `.ods`, `.csv`, `.tsv` or `.txt`) into a workspace folder, as the app's
import does: additive, at most 500 changes, and refused when it would add an error. Without
`--apply` it only prints the preview. The sheets and their columns: [Import from
spreadsheets](../model/import.md).

| Option | Does |
|---|---|
| `--content <content>` | What a CSV file holds: `systems`, `masterData`, `interfaces`, `capabilities`, `measures`, `fields` or `tables`. Default: recognised from its columns. |
| `--apply` | Writes the planned changes into the folder: all files or none. |
| `--json` | Prints JSON on stdout; messages go to stderr. |

| Code | `import` exits with it when |
|---|---|
| `0` | The preview was printed or the files written, also when nothing changes |
| `1` | The import is refused: it adds an error, more than 500 changes, or a path the app refuses (one Windows cannot check out, or one that differs from another only in upper and lower case) |
| `2` | A usage or IO failure, or a file the import cannot read or refuses (no known columns, more than 1000 rows in a sheet, too large); with `--apply` also a file changed since the preview was planned, a file to add that exists already, a read-only file to change or delete, or a failed write (then nothing is written) |

```sh
c4visual import systeme.xlsx .
c4visual import schnittstellen.csv . --content interfaces --apply
```

## c4visual init

```text
c4visual init [folder] [options]
```

Creates a new workspace: `c4visual.json`, `catalog/` and `departments/`, with the company, one
commented system and the IT department. It never overwrites a file: when one of its files
exists, it writes nothing.

| Option | Does |
|---|---|
| `--example` | Writes the reference workspace Muster Fertigung GmbH instead: German content with findings on purpose. |
| `--name <name>` | The company's display name. Default: “My company”. Not together with `--example`. |
| `--json` | Prints JSON on stdout; messages go to stderr. |
| `--lang de\|en` | Here: the language of the new workspace, its `defaultLocale` and its comments. With `--example` it sets the language of the messages only. |

```sh
c4visual init my-company --name "Muster GmbH" --lang de
c4visual init --example muster-fertigung
```

## c4visual mcp

```text
c4visual mcp [folder] [options]
```

Serves the C4visual MCP tools over stdio for a local folder, for an MCP client on your machine.
There is no sign-in: every tool may read the folder. Logs go to stderr. The tools for proposals, comparisons, comments, reports and
[knowledge about the systems](../model/expert-tools.md#knowledge-about-the-systems) exist on the server only.

| Option | Does |
|---|---|
| `--ref <rev>` | Serves the git repository in the folder instead of its files: `list_refs` lists `main`, the scenarios, proposals and snapshots, and the tools read `<rev>` by default. |

```sh
c4visual mcp /path/to/clone --ref main
```

How to add it to an MCP client, and what each tool does: [MCP
clients](../model/expert-tools.md#a-local-folder-over-stdio).
