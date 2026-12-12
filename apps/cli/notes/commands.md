# Commands

| Command | Milestone | Purpose |
|---|---|---|
| `c4visual validate [dir] [--ref <rev>]` | Core | Compile a folder (or a git ref), print diagnostics, exit code reflects errors |
| `c4visual build [dir] [--ref <rev>] [--out model.json]` | Core | Write the `CompileResult` as JSON (stdout without `--out` or with `-`) |
| `c4visual assess [dir] [--ref <rev>] [--stream <id>]` | v0.4.0 | Print each value stream's maturity score (`valueStreamMaturities` of `packages/model`, #396) with its dimensions; `--json` the analysis as data (`AssessJson`). Not a check: exit 0 also with errors, 2 for a usage or IO failure or an unknown `--stream` (`cli.assess.unknownStream`). The command was chosen over a change to `build` (which writes the `CompileResult` only) so `build`'s bytes stay what the compile gives |
| `c4visual mcp [dir] [--ref <rev>]` | Core | Serve the MCP tools over stdio for a local folder (or every ref of a git repository) |
| `c4visual init [dir]` | Core | Scaffold a workspace (`c4visual.json`, `catalog/`, `departments/`) |
| `c4visual init --example [dir]` | Core | Write the bundled Muster Fertigung example (`examples/muster-fertigung`, README included) |
| `c4visual diff <base> <head> [dir]` | Backlog | Semantic diff between two revisions of a git repository (a renamed element once) |
| `c4visual export <view> [dir] --format svg --out picture.svg` | Backlog | Derive/layout once and use the shared standalone SVG renderer; folder or `--ref` ([SVG view export](svg-view-export.md)) |
| `c4visual export context [dir] [--format markdown\|json] [--out pack.md]` | Data | The AI context pack of `packages/context-pack`, byte for byte `get_context_pack`'s; folder or `--ref` ([AI context pack export](context-pack-export.md)) |
| `c4visual export dbt [dir] --system <id> [--prefix <text>] [--metric-prefix <text>] [--out _c4visual.yml]` | Data | The dbt file of `packages/context-pack` for one DWH system, byte for byte the web's download; folder or `--ref` ([dbt export](dbt-export.md)) |
| `c4visual import <file> [dir] [--content <kind>] [--apply]` | Backlog | The server's spreadsheet import on a folder: a preview of each row; `--apply` writes the planned files |

`scripts/docs.test.mjs` requires [docs/model/expert-tools.md](../../../docs/model/expert-tools.md)
to list every command of `COMMANDS` (`src/args.ts`): change them together.

Options: `--ref <rev>` (validate, build, assess, mcp), `--stream <id>` (assess; the export's
process map has its own), `--json` (validate, build, diff, import, init),
`--max-warnings <n>` (validate, build), `-o, --out <file>` (build), `--name <name>` (init: the
company's display name), `--example` (init), `--content <kind>` and `--apply` (import), `--system <id>`, `--prefix <text>` and
`--metric-prefix <text>` (export dbt, [dbt export](dbt-export.md)), `--lang de|en` (all), `-h, --help`, `-v, --version`. `c4visual help [command]` = `--help`. Options may come
anywhere, as `--opt value` or `--opt=value`; `--` ends them. `[dir]` defaults to the cwd. `diff`
takes its two revisions as the first two positional arguments, before `[dir]`; fewer is
`cli.error.diffRevisions` (a usage error). `import` takes the spreadsheet as its first positional
argument, before `[dir]`; none is `cli.error.importFile`, a `--content` other than `systems`,
`masterData`, `interfaces`, `capabilities`, `measures`, `fields`, `tables`
(`IMPORT_SHEET_KINDS`, which the help's `--content` line names too) is `cli.error.content`
(usage errors).

**`--ref <rev>`** reads the commit `rev` from the git repository at `[dir]` instead of the
folder's files, so a CI pipeline checks a branch or tag without checking it out. `[dir]` is a bare
repository, the `.git` folder of a clone, the top folder of a clone or a folder inside its working
tree (`GitWorkspace.openFolder`); anything else (also a folder inside a git directory) is
`cli.error.notRepository`. `rev` is any
revision git understands (`main`, `origin/scenario/erp-2027`, `snapshot/ist-2026`, `main~1`, an
abbreviated id; `GitWorkspace.resolveRevision`), or a managed branch name a clone has only as a
remote-tracking branch (`scenario/erp-2027` for `origin/scenario/erp-2027`, by the rule of
`listManagedRefs` below; `resolveRef` in `src/git-refs.ts`); one without a commit is
`cli.error.unknownRef` (exit code 2). The working tree and index are never read. The language falls back to the
`defaultLocale` of the ref's `c4visual.json`. Human output starts with `Read <rev> (commit <id>)
from the git repository “<dir>”.` (`cli.ref.read`) and a blank line, and prints files by their
paths in the commit's tree (they have no OS path); `--json` adds `ref` (as given) and `commit`.

**A folder inside a clone** reads only that folder of the commit's tree, by the paths in
it (`readFiles(commit, { folder })`), so `c4visual validate examples/muster-fertigung --ref
HEAD` in this repository reports the README's diagnostics. The folder's path in the tree is the
way down from the clone's top level to `[dir]`'s real path (the file system's letter case). The
first line is `Read the folder “<folder>” of <rev> (commit <id>) from the git repository
“<top>”.` (`cli.ref.readFolder`; `<top>` as `[dir]` spells it, so a short name such as
`USERNA~1` stays); files print by their paths in the commit's tree (`<folder>/catalog/x.c4v`);
`--json`'s `workspace` is `[dir]`, its `file`s are relative to it, and it adds `folder`. A
commit without the folder is `cli.error.refFolderMissing` (exit code 2); `unknownRef` names the
top level. `mcp` reads the folder of every ref (`gitMcpContext`'s `folder`), and a ref whose
commit lacks it reads as an empty workspace; the start message is `cli.mcp.startedRefFolder`.
Following the existing rule that `--ref` prints a file by its path in the
commit's tree, and `--json`'s rule that `file`s are relative to `workspace`.

**`init` path portability.** The supported input is the company's display name
(`--name`); its derived company identifier lives in DSL text, never in a path. The first
department is the fixed `it` (`departments/it/it.c4v`); no department-id option exists. The issue's
older device-name-department finding is unreachable in the current scaffold (unchanged). Preserve valid company names such as Con/AUX/NUL/COM1; `test/init.test.ts` runs the actual
CLI and asserts its fixed department, retained display name and portable output paths. No new
CLI option or fictional refusal is added.

**`init --example`** writes every file of `examples/muster-fertigung` unchanged (LF):
German content with the findings its README lists, so `validate` reports exactly those. The files
are inlined into the bundle at build time (`src/example.ts`, `import.meta.glob` with `?raw`), so the
bundle needs no repository; `turbo.json` adds the example to `build`'s inputs. Like `init`, it never
overwrites: one existing file and nothing is written (`cli.error.fileExists`, exit code 2).
`--name` is refused with it (`cli.error.exampleName`, a usage error); `--lang` sets only the
messages, and `--json`'s `locale` is the example's `defaultLocale` (`de`). The human output names
the example (`cli.init.createdExample`) and ends with `cli.init.exampleFindings`.

**`diff <base> <head> [dir]`** compares two revisions of the git repository at `[dir]`,
as the server's compare in `direct` mode (`GET /api/v1/compare`): `base` → `head` as
given. `[dir]` is opened and each revision read as `--ref` does (`openRepository`,
`readCommitFiles`: any revision git understands or a managed name a clone has only as a
remote-tracking branch; a folder inside a clone compares that folder; the same refusals, exit
code 2). Both sides are compiled (their findings are not reported) and diffed with `diff` of
`@c4visual/model`. **Renames count once:** the renamed keys are those of the commits'
`C4visual-Renamed-Key` trailers between the two (`renamesBetween` in `src/commands/diff.ts`, the
server's `comparedRenames`): `mergeBase..head` when `base` is the merge base, else
`mergeBase..base` undone and `mergeBase..head` applied (`composeRenames`; the merge base compiled
only then, an empty model when it lacks the folder); none for unrelated histories. A local
repository has no audit log, so every commit's trailers are read, and each composed pair counts
only when `renamedKeysProblem` accepts it (`planned: false`): a trailer cannot make anything but a
genuine rename one: a rename counts once, as in compare's direct mode. The language is `--lang`, else `head`'s `defaultLocale`, else `base`'s, else the
environment. Human output: `cli.diff.compared` (or `comparedFolder`), a blank line, one line per
element sorted by key (`+ system plm`, `- system crm`, `~ system sap`: marker, kind, DSL path),
each changed element's field changes indented by four spaces (`key: "element:erp" →
"element:sap"`, `+ path: value` set, `- path: value` removed, `tags: + "cloud", - "core"`,
`steps (order): a, b → b, a` for a written order that is a fact: step ids, and at `stages` a
process's stage keys, `stages (order): stage:o2c.auftrag, stage:o2c.versand → …`; values as JSON,
an order's ids and keys as they are, paths joined with `.`), then the value scales that
differ (`ModelDiff.propertyScales`) by property (`+ propertyScale criticality`,
`- propertyScale lifecycle`, `~ propertyScale criticality` with `values: [...] → [...]` indented
below; a property that is no identifier quoted, as in the DSL), a blank line and
`cli.diff.summary`, whose three numbers count the scales with the elements; no change (no element
and no scale) is `cli.diff.none`. `--json` prints a `DiffJson` (`changeCount` =
`diffChangeCount`, scales included). Exit code 0, or 2 when it cannot run.

**`import <file> [dir]`** runs the server's spreadsheet import (ADR-0032 and its update
2026-11-14) on the folder `[dir]` (a folder only: `--ref` is refused, the command writes). The
same code as the server: `readImportFile` with `DEFAULT_IMPORT_READ_LIMITS` (the server's default
`C4V_UPLOAD_MAX_MB`), `planImport` of `@c4visual/import` on the folder's compile with the
engine's `applyOperations` in process, then the submit's checks in the server's order
(`requireSubmittable`, the gate, then `commitFiles`' case twin): more than
`IMPORT_LIMITS.maxOperations` operations is `tooManyOperations`, no operation or no changed file
`nothing`, a path `checkFileChanges` refuses `unsafePath`, an introduced error
`introducedErrors`, a written path with a case twin in the resulting tree (the folder's files less
the deleted plus the written, the server's `caseTwinOf` over `findCaseTwin` of
`@c4visual/model`) `unsafePath`, else `ready`; `--apply` writes a `ready` plan (`written`).
Only `checkFileChanges`' size limits (those of a request body) do not apply to a folder: its path
rules do (`isSafeWorkspacePath`, `isPortableWorkspacePath`, no twins among the written paths),
because a folder on Windows or macOS is a case-insensitive file system where a planned new
`catalog/schemas/sap.c4v` would open an existing `SAP.c4v`. `unsafePath` is exit code 1 with
the web dialog's text (`import.errors.caseTwin` or `import.errors.unsafePath`) in
`cli.import.unsafePath` and `pathProblem` in the JSON. `writePlannedFiles`
(`src/import-write.ts`) writes all or nothing as far as a folder allows: it first checks that every
changed or deleted file still has the text of the plan's snapshot (`cli.error.importChanged`),
that this process may write it in place (`access` with `W_OK`: no write permission on POSIX, the
read-only attribute on Windows, a read-only file system: `cli.error.importReadOnly`, as the v0.1.1
writer refused it) and that no new file exists (`cli.error.importExists`). Then it stages every file into a temporary
`<file>.import-<pid>-<n>.tmp` beside it (recorded before it is written, so a partial one is removed
too; a replacement with the permission bits of the file it replaces, a new file with the process's
defaults). Last, file by file, it compares each changed or deleted file with its checked bytes
right before `rename` or `rm`, and puts a new file in place only while its name is free (`link`,
else an exclusive `copyFile`). A file changed or appeared meanwhile, or any failure, undoes what
was done (old bytes back, new files and temporary files removed): `cli.error.importChanged`,
`importExists` or `importWrite` (naming the workspace file, never the temporary one that `rename`,
`link` or `copyFile` report as their source). A replaced file is put back the way it was replaced:
its old bytes staged under the freed temporary name, then renamed over it, because a file without
write permission (one made read-only after the check) cannot be opened in place but its folder lets a rename replace it. The undo touches a replaced or new file only while it holds
exactly the bytes the import wrote, and restores a deleted one only while its name is free, so a
save made in between is kept; every file it leaves as it is (saved meanwhile, or not restorable) is
named (`cli.error.importPartial`, `importChangedPartial`), never dropped; exit code 2. A staged
replacement is created with its file's mode (the umask can only narrow it), then `chmod`ed to it
exactly, so it is never wider. Tests inject `writeFile` and `beforeApply` (`WriteOptions`) to
fail a write or save an edit meanwhile. Files are written
with the line endings and byte order mark they had on disk (`FolderWorkspace` reads CRLF as LF
and drops a BOM; the planner works on LF), new files with LF. In a file that mixes CRLF and LF,
every line the plan kept keeps its own terminator (`withLineEndings` in `src/line-endings.ts`
aligns the planned lines with the original's by a line diff), and a new or changed line takes the
ending most lines of the file have, LF on a tie; nothing is committed, and there is no role check
(the local user, as `init`). The language is `--lang`, else the folder's `defaultLocale`, else the
environment. Human output: `cli.import.read`, then per content sheet `cli.import.sheet_*` (the kind
`import.sheet.*` in parentheses unless the sheet's name is the kind's label) and one line per row
(`import.dialog.table.row`, the action `import.dialog.action.*` padded, the DSL path and the name),
each change (`import.dialog.table.change[New]`), issue (`import.issue.<code>`, `planner_failed`'s
reason as `edit.errors.invalid.<reason>[_variant]` with `ref` the folder, chosen by
`refusalMessage` exactly as the web dialog's `invalidProblem` in Expert mode chooses it; change
them together, `test/import-refusal.test.ts` pins the keys) and note
(`import.info.*`) indented by six spaces; the file's notes; `cli.import.summary`; the files
(`+`, `~`, `-`, paths as `validate` prints them); the new findings as `validate`'s lines; the
resolved count; and the outcome (`cli.import.preview`, `wrote_*`, `nothing`,
`introducedErrors_*`, `tooMany`, `unsafePath`). The texts the web app has are shared through
`Messages.ui` (`import.*`, `edit.errors.invalid.*`). A file the import refuses is
`cli.error.import` with the web app's reason (`import.errors.*`), exit code 2. `--json` prints an
`ImportJson`. No row exclusion (the dialog's unticking): the Expert edits the file. A preview, then apply, with the same results as the server import and
the safe default of a dry run first.

**The scaffold lives in `packages/engine`.** `init` calls `scaffoldFiles` of
`@c4visual/engine` (with `identifierOf`), the same files the web's "Eigenes
Unternehmen anlegen" commits; the comments are `ui:scaffold.template.*` (shared with the web and
the server's first import), the default and fallback name `scaffold.companyName` (from
`cli.init.companyName`).
