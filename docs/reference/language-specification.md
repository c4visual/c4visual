# Language specification

<p class="lead">The authoritative description of the .c4v language: every statement, how names resolve, how the files merge into one model, and every diagnostic.</p>

For a first introduction, read [The .c4v language](../model/language.md); for the findings in
plain words, [Diagnostics](diagnostics.md).

| § | Covers |
|---|---|
| [1](#1-goals-and-principles)–[5](#5-common-attributes) | Goals, lexical structure, files and layout, names and references, common attributes and properties |
| [6](#6-organization-and-actors)–[11](#11-shop-floor-ot) | The catalog: organization and actors, systems, Stammdaten and transaction data with fields and [physical schemas](#physical-schemas-spec-12), interfaces, capabilities, the shop floor |
| [12](#12-departments)–[13](#13-processes-and-bpmn-linking) | Departments with their roles, local elements, [KPIs](#measures-spec-11) and [reports](#reports-spec-11), processes and BPMN, [value streams and follow-up processes](#value-streams-spec-13), [their targets](#value-stream-targets-spec-14), [linked processes](#linked-processes-spec-15) and [documents](#documents-spec-16) |
| [14](#14-merge-semantics) | How the files merge into one model |
| [15](#15-diagnostics) | Every diagnostic with its severity and rule |
| [16](#16-grammar-summary-informative) | The grammar in short |
| [17](#17-example-kpis-reports-and-fields-spec-11)–[21](#21-example-documents-spec-16) | Five complete examples |

Status: **spec 1.7**, the language of release 0.6.1 and later; release 0.6.0 brought spec 1.6,
release 0.5.0 spec 1.5, release 0.4.0 spec 1.4, and the first release (0.1.1) shipped spec 1.2. The Langium grammar
`packages/dsl/src/c4visual.langium` is the normative syntax; this document describes the
semantics. The executable reference is
[examples/muster-fertigung](../../examples/muster-fertigung/README.md).

**Compatibility promise.** The language has a version of its own, `major.minor`
([ADR-0002](../adr/0002-own-dsl-with-langium.md)):

- A **minor** version (1.1, 1.2, …) only adds to the language: new declarations, statements,
  values and diagnostics. A workspace that compiles with a release keeps compiling, with the same
  meaning, with every later release of the same major version. A new keyword is added only where
  it cannot collide with an identifier that was allowed before.
- A **breaking** change (a workspace that compiled no longer does, or means something else) needs
  a new **major** version. It raises `dslVersion` in `c4visual.json` (§3), and the release notes
  ([CHANGELOG](../../CHANGELOG.md)) carry a migration note that names the step for existing files.
  A check that was missing for something this reference already forbids is a fix, not a breaking
  change; the release notes name it as well.
- `dslVersion` marks the file format: `"0"` for every spec 1.x. An upgrade of C4visual never
  rewrites the `.c4v` and `.bpmn` files in git.

**Version label (spec 1.1).** The additions for KPIs, reports and fields are written as
**spec 1.1**, marked so in this reference; they start with the soft keywords of §2. They landed
before the first release tag, which shipped them as part of spec 1.2; every workspace written for
spec 1.0 keeps compiling ([ADR-0040](../adr/0040-business-data-model.md)). [§17](#17-example-kpis-reports-and-fields-spec-11)
is a complete example of them.

**Version label (spec 1.2).** The additions for the physical layer (source tables and columns,
the declared DWH, lineage; [ADR-0042](../adr/0042-physical-sources-and-dwh.md)) are written as
**spec 1.2**, marked so in this reference; they start with the soft keywords of §2. Every
workspace written for spec 1.0 or 1.1 keeps compiling with the same meaning.
[§18](#18-example-physical-sources-and-the-dwh-spec-12) is a complete example of them.

**Version label (spec 1.3).** The additions for value streams, the place of a process on them and
its follow-up processes ([ADR-0043](../adr/0043-value-streams-and-process-hand-offs.md)) are
written as **spec 1.3**, marked so in this reference; they start with the soft keywords of §2.
Every workspace written for spec 1.0, 1.1 or 1.2 keeps compiling with the same meaning and the
same findings. [§19](#19-example-value-streams-hand-offs-and-targets-spec-13-14) is a complete example of
them. Spec 1.3 also makes `lifecycle` and `lifecycle_until` well-known on processes (§5,
[ADR-0009](../adr/0009-first-class-domain-concepts.md) update 2026-12-06): `lifecycle
"end_of_life"` archives a process ([§13](#archived-processes-spec-13)). This adds no keyword and
no reserved word; a process `lifecycle` that was a free property before is now checked like a
system's (C4V-VAL-005, C4V-VAL-006), and one written `end_of_life` archives its process. Spec 1.3
also makes `review_status` well-known on processes (§5, [ADR-0009](../adr/0009-first-class-domain-concepts.md)
update 2026-12-12): a process's review status ([§13](#review-status-spec-13)), checked like
`lifecycle` (C4V-VAL-006); again no keyword and no reserved word.

**Version label (spec 1.4).** The **target** of a value stream and its stages: the systems or
system categories its steps should run in, those they should not, and guidelines
([ADR-0043](../adr/0043-value-streams-and-process-hand-offs.md) update 2026-12-12) are written as
**spec 1.4**, marked so in this reference; they start with the soft keywords of §2. Every
workspace written for spec 1.0 to 1.3 keeps compiling with the same meaning and the same
findings: C4V-VS-010 fires only on a value stream that states a target.
[§19](#19-example-value-streams-hand-offs-and-targets-spec-13-14) shows them beside spec 1.3.

**Version label (spec 1.5).** A step can **call** the process that describes it in full, with
`calls` ([ADR-0048](../adr/0048-a-step-calls-a-process.md)). This is written as **spec 1.5**,
marked so in this reference; `calls` is a soft keyword (§2). Every workspace written for spec 1.0
to 1.4 keeps compiling with the same meaning and the same findings: C4V-PR-010 and C4V-PR-011 fire
only where a step has `calls`. [§20](#20-example-linked-processes-spec-15) is a complete example.

**Version label (spec 1.6).** A `document` keeps a work instruction or a test case beside the process or
the step it belongs to, and a guide beside its system
([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)). This is written as **spec 1.6**,
marked so in this reference; it starts with the soft keywords of §2. Every workspace written for spec
1.0 to 1.5 keeps compiling with the same meaning. **Its findings can grow**, unlike with the versions
before, but never by an error:

- C4V-DOC-006 (warning): a process on a stage of a value stream has no work instruction. In spec 1.6 it
  also appeared where no document existed yet; spec 1.7 changes that.
- C4V-DOC-002 (info) and C4V-DOC-005 (warning): only where Markdown files already lie below a
  department's folder or `catalog/`, which were ignored before.

[§21](#21-example-documents-spec-16) is a complete example.

**Version label (spec 1.7).** The workspace settings can say which departments are told about missing work
instructions, with `workInstructionWarnings` in `c4visual.json` (§3,
[ADR-0050](../adr/0050-missing-instruction-warning-follows-the-department.md)). This is written as
**spec 1.7**, marked so in this reference. It adds no keyword and no diagnostic, and every workspace written
for spec 1.0 to 1.6 keeps compiling with the same meaning. **This version removes findings**: without the
setting, C4V-DOC-006 now appears only in departments that have a work instruction of their own (§13). A
workspace never gets a finding from it that spec 1.6 did not report. `"company": "always"` brings back
exactly those of spec 1.6.

## 1. Goals and principles

- **Readable by KeyUsers, writable by Experts.** Plain keywords, one statement per line, no
  punctuation noise (no semicolons, no quotes around identifiers).
- **Domain-first.** Departments, Stammdaten with leading systems, processes, interfaces,
  capabilities and shop-floor assets are built in, not encoded in tags.
- **Many files, one model.** Ownership comes from the folder; the merge is deterministic.
- **Stable identifiers** link everything across files, versions, comments and permissions.
- **Order-insensitive**, except steps of processes without BPMN, which run in written order.
- **Tool-friendly.** Designed for a Langium language server: completion, validation, rename,
  code actions.

## 2. Lexical structure

| Element | Syntax | Notes |
|---|---|---|
| Comments | `// line`, `/* block */` | |
| Identifier | `[A-Za-z_][A-Za-z0-9_]*` | Case-sensitive. Convention: `lower_snake_case`; transliterate umlauts (`stückliste` → `stueckliste`). |
| Reference | `id` or `id.id(.id)*` | Dot paths address parts (`erp.pps`, `material.dispo`) and department-scoped elements (`vertrieb.innendienst`). |
| String | `"Text mit Ümläuten"` | Escapes `\"`, `\\`, `\n`. |
| Text block | `"""…"""` | Multi-line text for descriptions; common indentation is stripped. |
| Integer | `0`, `42` | |
| Decimal | `0.5`, `1.19` | Digits, a point and digits (spec 1.1): a number in a `formula` (§12). |
| Operators | `+ - * / ( )` | Only in a `formula` (spec 1.1, §12); elsewhere unknown characters (C4V-SYN-003), as in spec 1.0. |
| List | `a, b, c` / `"x", "y"` | Comma-separated. |
| Block | `{ … }` | Statements are separated by whitespace or newlines. |

**Keywords** are lowercase; compound keywords use camelCase (`masterData`, `transactionData`,
`legalEntity`, `maintainedBy`, `partOf`). The keywords of spec 1.0 are reserved and cannot be used
as identifiers; those added since spec 1.1 are soft (below).
A keyword written where only an identifier fits (`masterData vendor "…"`, `uses asset`, the
`properties` key `owner`) is C4V-SYN-004, whose message says that the word is a keyword: choose
another id (it proposes one made from the word, `vendor_id`, `master_data_id`), or write a
`properties` key in quotes (`"owner"`). A keyword that starts a new line
after an unfinished statement (a lone `owner` above `category core`) is not meant as an id: that
stays C4V-SYN-001, which expects an `ID` there. The reserved words are the 57 keywords of spec
1.0. The keyword `manual` is also a value of the open sets (`protocol manual`), never an id. Value
sets (`category`, `protocol`, `format`, `trigger`, `kind`) are identifiers checked by the
validator, not grammar keywords, which keeps the reserved-word list short.

**Soft keywords (spec 1.1).** The words spec 1.1 adds for its statements are **soft keywords**:
`aggregation`, `aliases`, `by`, `caveat`, `direction`, `field`, `formula`, `from`, `grain`, `in`,
`measure`, `measures`, `not`, `overTime`, `question`, `recipients`, `references`, `report`,
`snapshot`, `target`, `time`, `type`, `unit`, `value`, `where`. A soft keyword is a keyword only
where its statement starts; everywhere else it stays an identifier: a declaration id, a reference
and each segment of a dot path, a `properties` key, a `propertyScale` property, a BPMN id and a
value (`system field "…"`, `uses erp.field`, `properties { type "…" }`, `step value`). So a workspace written for spec 1.0 that uses these
words keeps compiling with the same meaning, and the reserved words stay those of spec 1.0. A
value also takes the spec 1.0 keywords `count`, `site` and `legalEntity` (values of the closed
sets spec 1.1 adds, such as `type site`); as ids they stay reserved. Editors colour a soft keyword
only at a statement start: first on its line or right after `{` or `}`, not followed by `.` or
`->`, never inside `properties`. Completion never offers one where an id or a value goes, and the
`expected` of a syntax error names them all as `ID`. A statement left unfinished at the end of its
line (a lone `owner` above a line that starts with a soft keyword) takes that word for its
identifier: when it names nothing (or is no value of a closed set), the finding is C4V-SYN-001 at
the word, with `expected` `ID`, as for a reserved keyword there, not C4V-REF-001 or C4V-VAL-001.
Where the word names a declaration or is a valid value, nothing is reported: the file compiled
under spec 1.0 (ADR-0002).

**Soft keywords (spec 1.2).** The words spec 1.2 adds for its statements (the physical sources
and the declared DWH, [ADR-0042](../adr/0042-physical-sources-and-dwh.md)) are soft keywords in
the same way, all added at once: `column`, `database`, `datatype`, `dbt`, `dialect`, `history`,
`holds`, `landing`, `loadsFrom`, `maps`, `schema`, `surrogate`, `table`. Everything said above
holds for them: they stay ids, references, path segments, `properties` keys, BPMN ids and values
wherever a workspace of spec 1.0 or 1.1 used them, editors colour them only at a statement start,
and an unfinished statement that takes one from the next line is C4V-SYN-001. Like `overTime`,
the camelCase `loadsFrom` as a declaration id gets the info C4V-ID-002 (not `lower_snake_case`),
as any camelCase id does; as a BPMN id, a reference or a `properties` key it raises nothing. The
closed values of spec 1.2 (`to`, `current`, `date`, the dialect names, and `from`, already a soft
keyword of spec 1.1) are values checked by C4V-VAL-001; spec 1.2 adds no soft keyword for them. The reserved words stay the 57 keywords of spec 1.0.

**Soft keywords (spec 1.3).** The words spec 1.3 adds for value streams and follow-up processes
([ADR-0043](../adr/0043-value-streams-and-process-hand-offs.md)) are soft keywords in the same
way, all added at once: `notTriggers`, `stage`, `triggers`, `valueStream`. Everything said for
spec 1.1 holds for them: they stay ids, references, path segments, `properties` keys, BPMN ids and
values wherever a workspace of spec 1.0, 1.1 or 1.2 used them, editors colour them only at a
statement start, and an unfinished statement that takes one from the next line is C4V-SYN-001.
The camelCase `valueStream` and `notTriggers` as declaration ids get the info C4V-ID-002, as any
camelCase id does. `trigger` keeps its spec 1.0 role (an interface's or a report's `trigger`);
`triggers` is a word of its own. The reserved words stay the 57 keywords of spec 1.0.

**Soft keywords (spec 1.4).** The words spec 1.4 adds for the targets of value streams
([ADR-0043](../adr/0043-value-streams-and-process-hand-offs.md) update 2026-12-12) are soft
keywords in the same way, all added at once: `avoids`, `expects`, `guideline`. Everything said for
spec 1.1 holds for them: they stay ids, references, path segments, `properties` keys, BPMN ids and
values wherever a workspace of spec 1.0 to 1.3 used them (`system expects "…"`, `expects system
expects`, `category avoids`), editors colour them only at a statement start, and an unfinished
statement that takes one from the next line is C4V-SYN-001. The reserved words stay the 57
keywords of spec 1.0.

**Soft keyword (spec 1.5).** The word spec 1.5 adds for linked processes
([ADR-0048](../adr/0048-a-step-calls-a-process.md)) is a soft keyword in the same way: `calls`.
Everything said for spec 1.1 holds for it: it stays an id, a reference, a path segment, a
`properties` key, a BPMN id and a value wherever a workspace of spec 1.0 to 1.4 used it (`step calls
"…"`, `reads calls`), editors colour it only at a statement start, and an unfinished statement that
takes it from the next line is C4V-SYN-001. The reserved words stay the 57 keywords of spec 1.0.

**Soft keywords (spec 1.6).** The words spec 1.6 adds for documents
([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)) are soft keywords in the same way,
all added at once: `describes`, `document`, `file`. Everything said for spec 1.1 holds for them: they
stay ids, references, path segments, `properties` keys, BPMN ids and values wherever a workspace of spec
1.0 to 1.5 used them (`system document "…"`, `protocol file`), editors colour them only at a statement
start, and an unfinished statement that takes one from the next line is C4V-SYN-001. The `kind`, `url`,
`step` and `interface` of a document are keywords of spec 1.0. The reserved words stay the 57 keywords
of spec 1.0.

A value outside a **closed** set (asset and document `kind`, process `category`,
interface and report `trigger`, measure `direction`, `aggregation` and `overTime`, field `type`, transaction data `snapshot`, schema `dialect`, table `kind`, column `history`) and a `level` outside 0–4 are C4V-VAL-001, at the value, with a "did you mean
…?" suggestion when an allowed value is close (`schedule "…"` for a trigger close to `schedule`);
the value is ignored, so a default applies where one exists. Open sets (system `category`,
`protocol`, `format`) accept any identifier. A system `category` that is no known value but close
to one (`scda`, the same closeness rule) is C4V-VAL-002 (info, at the value, with "did you mean
`scada`?"); the value is kept as written. A value close to none (`hausintern`), differing from a
known one only in case (`SCADA`) or shorter than four characters (`cam`, `pdm`: categories of
their own, one letter from `cad` and `plm`) gets no finding.

A character that starts no token, outside strings and comments (an umlaut in an identifier, `§`,
`;`, a single quote, a typographic quote such as `“` or `„` pasted from a text document), is
C4V-SYN-003 at the character; its message names the three usual causes (letters outside A–Z, text
without straight quotes, a `;` at the end of a statement). When the characters are letters inside a
word, the diagnostic suggests the word transliterated to an identifier ("did you mean
`stueckliste`?" for `stückliste`): umlauts as `ae`, `oe`, `ue`, `ß` as `ss`, other accents
dropped, case kept; no suggestion when that is no identifier or a keyword. Such a word is reported
once, at its unknown letters, not again as C4V-SYN-001 at its remaining letters. An unclosed
string or block comment stays C4V-SYN-001. A block comment that is never closed runs to the end of
the file: it is reported once, at its `/*`, and what follows it is comment.

Blocks (`{` … `}`) nest at most 32 levels deep. The `{` of a block nested deeper is C4V-SYN-005;
the file is read up to that block and the rest of it is left out. The parentheses of a `formula`
(spec 1.1, §12) nest at most 32 levels deep as well, counted apart from the blocks: the `(` nested
deeper is C4V-SYN-007, and the file is read up to it. A file the parser cannot read at
all because it runs out of stack is C4V-SYN-006 at its start and counts as empty: a guard for
what the limits above do not catch, with no known file that reaches it (a long text does not). A
file reports at most 100 syntax errors (C4V-SYN-001, -003, -004, -005, -006, -007): the first ones
by position. These limits keep a damaged or hostile file from slowing down or stopping the compile,
with the same result in the server, the CLI and the editors.

All six codes are syntax errors: the file's syntax tree is partial, so neither a planner nor the
rename edits it (§4, ADR-0022).

## 3. Files and workspace layout

```
c4visual.json                    workspace settings
catalog/**/*.c4v                 shared elements, owned by IT/Experts
departments/<id>/**/*.c4v        one department each, owned by that department
departments/<id>/**/*.bpmn       BPMN 2.0 files of that department's processes
departments/<id>/**/*.md         texts of that department's documents (spec 1.6)
catalog/**/*.md                  texts of the documents about systems (spec 1.6)
```

- **`c4visual.json`**: `{ "dslVersion": "0", "defaultLocale": "de" }`. `dslVersion` marks the
  file format and changes only with a breaking change of the language (the compatibility promise
  above); it is a string, `"0"` for spec 1.x, and the same version written as a number (`0`) is
  accepted. If the file is missing, is not a JSON object, or does not set a `dslVersion` the
  engine supports, the result is a single error (C4V-FILE-005) and nothing else is compiled. The optional `"currency"` is the ISO 4217 code
  (three letters, `"CHF"`) of the well-known property `cost_per_year` (§5); without it, or with
  any other value, the currency is EUR. The optional `"fiscalYearStart"` (spec 1.1) is the month
  the fiscal year starts in, a whole number from `1` (January) to `12` (`"fiscalYearStart": 4` for
  a fiscal year from April); without it, or with any other value, the fiscal year is the calendar
  year. The KPIs (§12) are reported in it; nothing in a compile reads a date (ADR-0009). The optional
  `"workInstructionWarnings"` (spec 1.7) says which departments get C4V-DOC-006, below.
- **Catalog files** may contain the top-level declarations `company`, `actor`, `system`,
  `masterData`, `transactionData`, `interface`, `capability`, `zone`, `asset`, `schema` (spec 1.2,
  §8), `valueStream` (spec 1.3, §13), `document` (spec 1.6, §13) and `propertyScale` (§5). Split and
  name them freely.
- **Department files** contain only `department <id> …` blocks, and `<id>` must equal the folder
  name (C4V-FILE-001). A department's measures (KPIs) and reports (§12) are declared in these
  blocks, never in the catalog; so are its documents (spec 1.6, §13). Exactly one block per department carries the display name: that is the
  **declaration**. Further blocks with the same id (without a name) in other files of the same
  folder are **contributions**, so a large department can be split across files.
- **Markdown files** (spec 1.6) hold the texts of documents (§13): `*.md`, written in lower case, below
  `departments/<id>/`, where `<id>` is an identifier (§2), and below `catalog/`. The compile reads their
  names and their **content ids**, never their text. The content id is the git blob id of the stored text:
  UTF-8 without a byte order mark, CRLF line endings written as LF. A file no document names is C4V-DOC-002
  (info). One that is not UTF-8, is larger than 1 MiB or has a name the server refuses (below) is
  C4V-DOC-005 (warning): the model and all other files are read as usual, and the file gets neither
  C4V-DOC-001 nor C4V-DOC-002. One that is not UTF-8 or too large has no content id. A `.md` file anywhere else is
  ignored without a finding, as before.
- Other files (a README in the root, images) are ignored, and so are `.c4v` and `.bpmn` files outside
  the folders above (a root `systems.c4v`, `departments/x.c4v`, `catalog/o2c.bpmn`). Such a
  `.c4v` or `.bpmn` file is reported (C4V-FILE-006, at the file), so a file in the wrong folder
  does not go missing unnoticed; a process whose `bpmn` names it still gets C4V-PR-001.
- **File and folder names** must be ones every checkout can create, Windows and macOS included:
  no Windows device name (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`, in any
  letter case, also before an extension: `aux.c4v`), none of `< > " | ? *`, no dot or space at
  the end of a name, no name longer than 255 bytes in UTF-8, and no two paths that differ only in upper and lower case
  (`catalog/Actors.c4v` beside `catalog/actors.c4v`). Git for Windows refuses to check out a
  tree with such a name, and a case-insensitive file system keeps one file of two. A department
  folder is named after its id, so a department cannot be called `con` or `aux`. This is a rule
  of the server, not a diagnostic: the app, uploads and `git push` refuse a change that writes
  such a path (an existing one can still be read, deleted and moved away); the compiler reads
  whatever a folder holds, except a Markdown file with such a name (C4V-DOC-005, spec 1.6).

### Warnings about missing work instructions (spec 1.7)

`"workInstructionWarnings"` in `c4visual.json` says where a missing work instruction is a warning (C4V-DOC-006,
§13), for the whole company and for single departments:

```json
{
  "dslVersion": "0",
  "defaultLocale": "de",
  "workInstructionWarnings": {
    "company": "automatic",
    "departments": { "vertrieb": "never", "service": "always" }
  }
}
```

| Value | C4V-DOC-006 for a process of the department |
|---|---|
| `"automatic"` | Once the department has a work instruction of its own (§13). This is the default |
| `"always"` | From the start |
| `"never"` | Not at all |

- **`"company"`** holds for every department without an entry of its own. Without it, or with any other
  value, it is `"automatic"`.
- **`"departments"`** names departments by their id, the name of their folder. A department without an entry,
  or with any other value, has the company's choice. A department inside another one (`partOf`) has the
  company's as well, not the choice of the department above it.
- The three values are written exactly so, in lower case. A wrong value, an unknown member and a department
  that does not exist are ignored without a finding.
- Every version of the workspace has its own file, so a scenario keeps its choice until it is refreshed.
- A tool for spec 1.6 or older ignores the setting and reports C4V-DOC-006 as spec 1.6 does.

## 4. Names, namespaces and references

Identifiers are unique **per namespace** across the workspace, so a department `produktion` and a
capability `produktion` may coexist.

| Namespace | Declared by | Key example |
|---|---|---|
| `org` | `company`, `legalEntity`, `site`, `department` | `org:einkauf` |
| `element` | `system`, `actor`, `zone`, `asset` and their parts `module`, `container`, `component` | `element:erp.pps` |
| `data` | `masterData` and its `group`s, `transactionData` | `data:material.dispo` |
| `interface` | `interface` | `interface:erp_mes_fa` |
| `capability` | `capability` (nested ones too) | `capability:beschaffung` |
| `process` | `process` | `process:o2c` |
| `role` | `role` (department-scoped) | `role:vertrieb.innendienst` |
| `measure` | `measure` in a department block (spec 1.1) | `measure:nettoumsatz` |
| `report` | `report` in a department block (spec 1.1) | `report:monatsbericht` |
| `field` | `field` in a masterData group, an implicit group or transactionData (spec 1.1) | `field:kunde.nummer` |
| `schema` | `schema` and its parts `table`, `column` (catalog only, spec 1.2) | `schema:erp_dbo.rechnungskopf.nummer` |
| `valueStream` | `valueStream` (catalog only, spec 1.3) | `valueStream:o2c` |
| `stage` | `stage` inside a `valueStream` (spec 1.3) | `stage:o2c.auftrag` |
| `document` | `document` in a department block or in the catalog (spec 1.6) | `document:einkauf.bestellung_anlegen`, `document:erp_fehler` |

- **Parts** (`module`, `container`, `component`, masterData `group`) are scoped to their parent and
  referenced by dot path: `erp.pps`, `erp.app.api`, `material.dispo`. Inside their own system
  block, parts are referenced by bare id (`app -> db`), or by their path relative to the system
  (`app.api`). The tables and columns of a `schema` (spec 1.2, §8) are its parts in the same
  way: `erp_dbo.rechnungskopf`, `erp_dbo.rechnungskopf.nummer`, and inside their schema block
  `rechnungskopf`, `rechnungskopf.nummer`. The stages of a `valueStream` (spec 1.3, §13) are its
  parts too, in their own namespace `stage`, and are referenced only by their full path
  (`o2c.auftrag`): nothing inside a value stream refers to its stages.
- **Department-scoped** elements (roles, documents and `local` declarations, with their parts) have the path
  `<department>.<id>` (`einkauf.lieferantenbewertung.<part>`). Inside their own department, in any
  of its files, they are referenced by bare id (or the path relative to the department).
- **Fields** (spec 1.1, §8) are keyed **per object**, `field:<object>.<field>`, whatever group
  holds them: `field:kunde.nummer`, a local object's `field:einkauf.lieferantenbewertung.note`. A
  field id is unique across the object's groups (C4V-ID-001), and a field keeps its key when it
  moves to another group or the object gets groups (ADR-0040). A field is referenced by
  `<object>.<field>` (a measure's `from` and the start of a field path, §12; inside its department
  a local object's `<object>.<field>` relative to it, `lieferantenbewertung.note`); `carries
  kunde.nummer` is C4V-REF-002, since only those positions, a field's `unit` and a field path's
  `->` hop accept a field, the `unit` and the hop by the field's bare id (below). A field and a
  group of one object may share an id (two namespaces).
- **Documents** (spec 1.6, §13) have the key `document:<department>.<id>` in a department and
  `document:<id>` in the catalog. No statement refers to a document. **Steps have no key**: a document
  names one by its process and its id, `<process> step "<step id>"`, the address of a step in every
  statement that links to one.
- Process ids are global (`process:o2c`), although processes are declared in departments. So are
  measure and report ids (`measure:nettoumsatz`, `report:monatsbericht`, spec 1.1): a measure, a
  report, a process, a role and a department may share one id.
- **Resolution** looks a reference up innermost first: (0) inside a field, the fields of the
  field's object by their id, whichever group holds them (the **record** level, spec 1.1); (1)
  inside a system block (catalog or `local`), the parts of that system, and inside a schema block
  its tables and columns (spec 1.2); (2) inside a department
  block, the department-scoped elements of that department; (3) the global namespace by full path.
  A field's `unit` names a field of the same record only: it resolves in the record level alone
  (`unit waehrung`; a field of another object is C4V-REF-001). For a line of transaction data
  the record level also holds the fields of its `partOf` header, and of the header's header,
  after its own (§8): a line's `unit waehrung` names the header's currency, and a field of the
  line with the same id wins. A header never reaches its lines' fields. A **field path**'s `->`
  hop (spec 1.1, §12) has a level of its own, the **path** level: the fields of the object that the
  segment before it references (`references`), by their id, with those of that object's `partOf`
  headers after its own; after a segment that references nothing no hop resolves. A field path's
  start resolves at the levels above, and after the global level it may name a line's `partOf`
  header by `<line>.<header>` (the **header** level) when the line has no field of that id.
  Other departments' roles or local elements need the full path (`logistik.versand`). A document's
  `describes` in a department sees the processes of that department only (spec 1.6): one of another
  department is C4V-REF-001. If an id is declared twice (C4V-ID-001), the
  reference resolves to the first declaration by file path, then position: the one the merge keeps.
- A department id must not equal a top-level `element` id (system, actor, zone, asset) or the
  id of a master data or transaction data object, because `<department>.<local>` shares the path
  syntax with `<system>.<part>`, with `<object>.<group>` and with `<object>.<field>`
  (C4V-ID-003): a catalog `masterData kunde` with the field `umsatz` and a department `kunde`
  with `local transactionData umsatz` would both be `kunde.umsatz` at a measure's `from`. Local
  objects, parts and the other namespaces may share a department's id: no path of theirs can
  equal a path of the department.
- Each reference position resolves within the namespace(s) of the kinds it accepts (see §16; a
  lane's `role` shares the namespaces `role`, `element` and `org` with a step's `role`), so the
  same id in different namespaces never collides (`carries kunde` is the masterData, `-> kunde`
  the actor). Where a position takes several namespaces and a path is declared in more than one
  of them (a field and a group of one object are both `<object>.<id>`, a role and a `local`
  element of one department both `<department>.<id>`), it names the declaration of a kind the
  position accepts: `from material.dispo` is the field, `reads material.dispo` the group, a
  step's `role pruefer` the role. A target of a kind the position does not accept is C4V-REF-002, also when the id
  exists only in another namespace (`uses einkaeufer`, a role). An id that exists nowhere is
  C4V-REF-001. Both carry a `suggestion` when a visible path of an accepted kind is close, also
  matching a trailing part (`versand` → `logistik.versand`, `pps` → `erp.pps`). A C4V-REF-001 of a
  dot path whose prefix resolves also names that prefix's key (`prefix`: `element:erp` for
  `erp.fehlt`), and a C4V-REF-002 the key of the declaration its text names (`named`:
  `data:material.dispo` for `uses material.dispo`); so does the C4V-REF-001 of a document that describes
  a process of another department (spec 1.6). Both are hints for the rename, `named` also for a promote or
  map (§14).
- **Keys** (`<namespace>:<path>`) are the stable identity used by URLs, diffs, comments, MCP and
  permissions. Renaming an id is a refactoring that rewrites all references.
- **Renaming** (the editor's F2) changes the declared id, every copy of a duplicated id and, in
  every reference, only the segment that names the declaration (`erp.pps` → `erp.planung` or
  `sap.pps`), also in the prefix of a reference that does not resolve (`erp.fehlt` →
  `sap.fehlt`, which stays unresolved) and in a reference of a kind its position does not accept
  (`uses material.dispo` → `uses werkstoff.dispo`, which stays C4V-REF-002). It lists every renamed key, parts included (`element:erp` and `element:erp.pps` →
  `element:sap` and `element:sap.pps`), so diffs and the "no new errors" check follow the
  element. These ids **cannot be renamed**:
  - **BPMN ids:** lanes and steps (the BPMN element ids, and the step ids of processes without
    `bpmn`, which stand in for them); a BPMN id changes in the diagram. The step id of a `describes`
    line (spec 1.6) is such an id.
  - **Department ids:** the id is the folder name (`departments/<id>/`) and the prefix of every
    role, document and `local` key of the department (backlog).
  - **Invalid ids:** a new id that is no identifier (§2) or a reserved word.
  - **Collisions:** a new key that is declared already, a top-level element id or a master data
    or transaction data id equal to a department id (C4V-ID-003), or a rename after which any reference resolves differently (a
    department-local id would shadow the renamed one, the renamed one would capture another
    reference, or an unknown name would start to resolve), also a reference of the wrong kind
    that would name another declaration and an unknown name that would become one.
  - Files with a syntax error (§2) are not edited, so a rename that would touch one is refused
    too.

## 5. Common attributes

Every element block may contain:

```c4v
description "Kurzbeschreibung"       // or a """text block"""
tags "kritisch", "cloud"
url "https://intranet.example/erp"
properties {
  lifecycle "active"
  contract_end "2027-12-31"
}
```

`properties` hold portfolio and compliance data (lifecycle, cost, criticality, GDPR, NIS2)
([ADR-0009](../adr/0009-first-class-domain-concepts.md)). Keys are identifiers or strings, values
are strings. Any key is allowed; the keys below are **well-known**: they stay `properties`, but
their values are typed by convention, checked and shown as labelled fields.

**Well-known properties.** One table (`WELL_KNOWN_PROPERTIES` in `packages/model`) names the
keys, what they hold and on which elements:

| Key | Holds | Well-known on |
|---|---|---|
| `lifecycle` | `planned`, `active`, `phase_out` or `end_of_life`; on a process `end_of_life` archives it (§13, spec 1.3) | system, module, interface, capability, asset, process |
| `lifecycle_until` | date: the planned end of the current phase | system, module, interface, capability, asset, process |
| `criticality` | `low`, `medium`, `high` or `critical`; the German words `niedrig`, `mittel`, `hoch`, `kritisch` are aliases | system, module, interface, capability, asset |
| `hosting` | `on_premises`, `private_cloud`, `saas`, `hybrid` or `external_provider` | system |
| `business_owner` | text: a role or department name; on a process who answers for it, never checked | system, module, interface, capability, asset, process |
| `it_owner` | text: a role or department name | system, module, interface, asset |
| `vendor_support_until` | date | system, asset |
| `contract_end` | date | system, asset |
| `notice_period_months` | whole number | system, asset |
| `cost_per_year` | number, in the workspace's currency (`currency` in `c4visual.json`, §3; default EUR) | system, asset |
| `users` | whole number: the approximate number of users | system, module |
| `disposition` | `keep`, `invest`, `migrate` or `retire` | system, module |
| `code` | text: the code under which the source systems store the org element (a Werk's plant number, a legal entity's company code; spec 1.2) | site, legalEntity |
| `review_status` | `draft`, `in_review`, `approved` or `rework`: how far the process's modelling has got (§13, spec 1.3); without it a process has no status | process |

```c4v
system erp "ERP" {
  properties {
    lifecycle "active"
    criticality "high"
    hosting "on_premises"
    business_owner "Leitung Auftragsabwicklung"
    it_owner "IT-Anwendungsbetreuung"
    vendor_support_until "2031-12-31"
    contract_end "2028-12-31"
    notice_period_months "12"
    cost_per_year "184000"
    users "320"
    disposition "invest"
  }
}
```

- Keys are compared exactly (`Lifecycle` is a free property). On an element kind the table does
  not list for a key, the key is a free property: nothing is checked.
- A date is a calendar date written `YYYY-MM-DD`. A whole number has digits only (`12`); a
  number may have decimals after a point (`1250.50`), no sign, no thousands separator and no
  currency. The owners are free text and are never checked against people.
- A malformed date or number is C4V-VAL-005 (warning, at the value). A value outside a key's
  values is C4V-VAL-006 (warning, at the value, with a "did you mean …?" suggestion when a value
  or alias is close). The value is kept as written; readers then show it as text.
- A `propertyScale` (below) for a well-known key replaces that key's built-in check: the scale's
  values are the company's own words, a value outside it is C4V-VAL-003, and readers show the
  values as written instead of the built-in labels.
- **Findings.** A system whose `lifecycle` is `end_of_life` while a step of a process in use still
  runs on it or one of its parts is C4V-VAL-007 (info). Two more findings depend on a **reference
  date**: C4V-VAL-008 (info), `vendor_support_until` lies before that date on a system that steps
  of processes in use still name, and C4V-VAL-009 (info), a contract whose last day to give notice
  (`contract_end` minus `notice_period_months`) is at most 90 days away or has passed (off without
  both keys and once the contract has ended). Its message names that day and says when it has
  passed; for a contract that ends on the last day of a month it is the last day of a month, too
  (2029-06-30 and three months: 2029-03-31). An archived process (§13) is not in use: it counts neither here nor for C4V-SYS-002.
  *(2026-12-30, #784: archived processes counted until 0.6.3, and C4V-VAL-009 appeared on the last
  day to give notice.)* A compile never reads a clock (the same files give the same diagnostics), so it does
  not report these two: `portfolioDateFindings(model, today)` in `packages/model` computes them
  for a date its caller passes in. The CLI's `validate --today <YYYY-MM-DD>` (default: the
  current date) and the web app (the viewer's current day) show them beside the compile's
  findings. All three are off for elements without the keys.

**Property scales.** A catalog file may declare the values of a property in order, from lowest
to highest:

```c4v
propertyScale criticality "niedrig", "mittel", "hoch"
```

- The key is written as in `properties` (an identifier or a string) and names the property on
  every element and part that sets it, in the catalog and in departments. A scale is no element:
  it has no key, is no reference target and is not renamed.
- It is a top-level catalog declaration: in a department file it is C4V-FILE-002 and does not
  count (departments use the catalog's scales). Inside a block it is a syntax error.
- Values are compared exactly (case and spaces count). A value listed twice ranks at its first
  position.
- One scale per property: the first declaration (by file path, then position) counts; every
  further one is C4V-VAL-004 (warning, at its key) and ignored.
- A value of the property outside its scale is C4V-VAL-003 (warning, at the value, with a "did you
  mean …?" suggestion when a scale value is close). The value is kept as written; it is simply not
  ranked. Properties without a scale stay free text.
- The capability heatmap's colour-by property modes use the order: each value on the scale gets a
  graded tile from lowest to highest, a value outside it a plain one
  ([views](../product/views.md)).

**`url` of a document** (spec 1.6). On every other element `url` is a link beside what the model says. On
a `document` it is the place of the text itself, in another system, and takes the place of `file`: exactly
one of the two is written (C4V-DOC-001, §13).

`owner <department>` is available on systems, masterData and interfaces: the accountable department.
For `local` elements it defaults to the declaring department.

**Repeated statements.** Statements may be written in any order, and every statement is kept.
A **single-valued** statement (`description`, `url`, `owner`, `category`, `vendor`, `level`,
`technology`, `key`, `origin`, `protocol`, `format`, `trigger`, `middleware`, `city`,
`legalEntity`, `site`, `zone`, `kind`, `partOf`, `count`, `bpmn`, a step's `system`, `role` and
`calls` (spec 1.5), a document's `file` (spec 1.6), a report's `system`,
transaction data's `grain` and `snapshot`)
takes effect once per block: the first one written counts, and each further one in the same block
is ignored and reported (C4V-SYN-002, warning, at the extra statement; not at one whose keyword
is itself a syntax error, such as `properties { owner "Max" }`, which C4V-SYN-004 reports).
**List** statements
(`tags`, `sites`, `supports`, `uses`, `maintainedBy`, `consumers`, `attributes`, `carries`,
`capabilities`, `reads`, `writes`, `via`) add up: all their entries count, in the order written,
duplicates included. A document's `describes` lines (spec 1.6) add up too, but a target written twice
counts once (§13). Every `leading` counts too, so a second leading system of one attribute group
is C4V-MD-002 (§8). `external` and `manual` mean the same when repeated, and `properties` blocks
add up, where a key written again keeps its first value. Blocks of a department in several files
are not one block: what a contribution may set is §3 and C4V-FILE-004.

## 6. Organization and actors

```c4v
company muster "Muster Fertigung GmbH" {
  legalEntity mf_gmbh "Muster Fertigung GmbH"
  site werk_a "Werk A" {
    city "Musterstadt"
    legalEntity mf_gmbh
  }
}

actor kunde "Kunde" {
  description "Industriekunde (B2B)"
  uses webshop
}
```

- Exactly one `company` per workspace (C4V-ORG-002).
- `site` = plant or location (Werk, Standort). Systems, zones and departments reference sites.
- `actor` = external person or organization (customer, supplier, carrier). Actors can `use`
  elements, be interface endpoints and perform process lanes.
- Departments declare themselves in their folder (§12) and form a hierarchy with `partOf`.

## 7. Systems

```c4v
system erp "ERP" {
  category erp
  vendor "Beispiel ERP AG"
  owner it
  level 4
  sites werk_a, werk_b
  supports auftragsabwicklung

  module pps "Produktionsplanung (PPS)" {
    supports produktionsplanung
  }

  container app "ERP-Applikationsserver" {
    technology "Java"
    component api "REST-API" { technology "JAX-RS" }
  }
  container db "ERP-Datenbank" { technology "Microsoft SQL Server" }
  app -> db "liest und schreibt"
}

system speditionsportal "Speditionsportal" {
  external
  category logistics
}
```

- **`category`**: open set. Known values (`erp`, `mes`, `plm`, `cad`, `crm`, `wms`, `dms`, `qms`,
  `bi`, `edi`, `ecommerce`, `hr`, `office`, `spreadsheet`, `database`, `logistics`, `scada`, `other`)
  drive icons and the default level. A value of four or more characters close to a known one is
  likely a typo and C4V-VAL-002 (info, "did you mean …?", §2); it is kept as written, like any
  other value.
- **`level`**: ISA-95 level 0–4 for layered views (another number is C4V-VAL-001). Defaults:
  `mes`/`wms` → 3, `scada` → 2, everything else → 4.
- **`module`**: a functional part, the way KeyUsers think (FiBu, PPS, Einkauf). It can `support`
  capabilities and be used, referenced in steps and be an interface endpoint.
- **`container` / `component`**: technical parts (C4 levels 2 and 3) for Experts.
- **`->`** inside a system relates its own parts (technical internals). Integration between systems
  is always an `interface` (§9). An endpoint that is a part of another system (`app -> erp.db`
  inside `system mes`) is C4V-REF-003, with a "did you mean …?" suggestion when the system has a
  part of that trailing id (`db`) other than the relationship's other endpoint; one that is no
  part at all is C4V-REF-002.
- **`external`**: operated by a third party; no owner required.

## 8. Stammdaten and transaction data

```c4v
masterData material "Materialstamm" {
  key "Materialnummer"
  owner produktion

  group konstruktion "Konstruktionsdaten" {
    leading plm
    maintainedBy konstruktion
    consumers erp
    attributes "Benennung", "Zeichnungsnummer", "Werkstoff"
  }
  group dispo "Dispositionsdaten" {
    leading erp
    maintainedBy produktion
  }

  consumers mes, wms
}

// Without groups: object-level statements define one implicit group.
masterData arbeitsplan "Arbeitsplan" {
  leading erp
  maintainedBy produktion
  consumers mes
}

transactionData fertigungsauftrag "Fertigungsauftrag" {
  origin erp
}
```

- **`group`** = attribute group (Sicht). Each group has **exactly one** `leading` system
  (C4V-MD-001/002). Leading systems are systems or modules.
- **Implicit group:** without `group` blocks, object-level `leading`/`maintainedBy` describe a single
  group addressed by the object itself. Mixing both styles is C4V-MD-005.
- **`maintainedBy`**: departments that enter and maintain the data (Pflegeverantwortung).
  **`owner`**: the accountable department (Datenverantwortung).
- **`consumers`** on the object means "consumes at least one group"; on a group it means "consumes
  this group". Each consumer should receive the data through an interface (C4V-MD-003).
- **`attributes`**: informal field list for documentation and search. Fields with a key of their
  own are `field` declarations (below, spec 1.1).
- **Data references:** `material` (the object, all groups), `material.dispo` (one group),
  `fertigungsauftrag` (transaction data).
- **`transactionData`** (Bewegungsdaten: orders, deliveries, invoices): `origin` is the system where
  records are created. Interfaces `carry` it, and process steps `read`/`write` it.

### Fields (spec 1.1)

A **field** (Feld) is one field of an object's record: of a master-data object or of transaction
data. It gives the field a stable key, so KPIs, reports and the AI can name it
([ADR-0040](../adr/0040-business-data-model.md)).

```c4v
masterData kunde "Kundenstamm" {
  key "Kundennummer"
  aliases "Debitor", "Customer"
  group allgemein "Allgemeine Daten" {
    leading crm
    field nummer "Kundennummer" {
      key
      type text
      description "Eindeutige Nummer des Kunden, vom CRM vergeben."
      aliases "Debitorennummer"
    }
    field branche "Branche" { type code  value "MB" "Maschinenbau"  value "AU" "Automotive" }
    field kundengruppe "Kundengruppe" { references kundengruppe }   // a code table
    field zentrale "Zentrale" { references kunde }                  // a parent-child hierarchy
  }
}

masterData lieferant "Lieferantenstamm" {
  leading erp
  field nummer "Lieferantennummer"     // in the implicit group
}

transactionData rechnung "Ausgangsrechnung" {
  origin erp
  aliases "Faktura"
  field nummer "Rechnungsnummer" { key }
  field auftraggeber "Auftraggeber" { references kunde }         // a dimension
  field auftrag "Kundenauftrag" { references kundenauftrag }     // a related fact
  field werk "Lieferwerk" { type site }                           // an org dimension
  field datum "Rechnungsdatum" {
    type date
    caveat "Bei Sammelrechnungen das Datum der letzten Lieferung."
  }
  field nettowert "Nettowert" { type amount  unit waehrung }     // a unit from the record
  field waehrung "Währung" { type code }
  field gewicht "Bruttogewicht" { type quantity  unit "kg" }      // a literal unit
}
```

- **Where:** inside a `group`, at object level of a masterData **without** groups (its implicit
  group), or inside a `transactionData`. Anywhere else `field` is a syntax error (C4V-SYN-001). An
  object-level field of a masterData **with** groups is C4V-MD-006 (error): with groups every
  field belongs to one, which gives it its leading system.
- **Only the display name is required**; the block and every statement are optional.
- **Key:** `field:<object>.<field>` (§4), keyed per object, not by group: the group is the
  field's containment and its leading-system context (the group's `leading`, ADR-0005), never
  part of its key.
  Two fields with one id in two groups of one object are C4V-ID-001; two objects may each have a
  field `nummer`. Moving a field to another group keeps its key, and so does giving an object
  without groups its first groups. Renaming the object renames its fields' keys
  (`field:kunde.nummer` → `field:debitor.nummer`); renaming a group renames none.
- **No data flow yet:** a field is no data element, so `carries`, `reads` and `writes` keep their
  kinds (masterData, group, transactionData) and a field there is C4V-REF-002 (§16).
- **`aliases "…", "…"`**: other names the business uses, on a field and on the masterData and
  transactionData object. **`caveat "…"`**: a pitfall of reading it; repeated statements add
  caveats, on a field and on the objects. `description` is the field's meaning (single-valued, a
  second one is C4V-SYN-002, §5); `tags`, `url` and `properties` work as on every element (§5).
- **`type`**: what the field holds, a closed value set: `text`, `number`, `amount`, `quantity`,
  `date`, `datetime`, `boolean`, `code`, `site`, `legalEntity`. Any other value is C4V-VAL-001
  (with a "did you mean …?" suggestion; the value is then dropped). `site` and `legalEntity` are
  **org dimensions**, conformed by construction: the field holds a site or a legal entity of the
  company, and the hierarchy Werk → Gesellschaft → Unternehmen comes from the org statements
  (§6), never from a `references`. Without `type` the field's type is open.
- **`key`**: flags a **key field**, one of the fields that identify a record (several make a
  compound key); repeating it changes nothing. The object's `key "…"` stays its label (the
  business name of the key, `businessKey`). A masterData with fields whose label names none of
  its key fields, by display name or alias, is C4V-MD-009 (info): flag the field with `key`, or
  declare it. Names compare without case, umlauts, spaces and punctuation (as C4V-LOC-002).
- **`value "<code>" "<label>"`**: one code of the field's **code list**, in source order;
  `value "<code>"` is a code without a label, and repeated statements add codes. Only the
  declared codes are part of the model, never records, samples or counts. A `code` field may
  instead `references` a masterData that is its code table.
- **`unit`**: a literal (`unit "EUR"`, `unit "kg"`) or a field of the same record that holds the
  unit row by row (`unit waehrung`, the record level of §4; another object's field is
  C4V-REF-001).
- **`references <object>`**: what the field points to, a masterData (a dimension or a code table)
  or a transactionData (a related fact). A masterData field that references its own object makes
  a **parent-child hierarchy** (`field zentrale { references kunde }`). A group, a field or any
  other kind there is C4V-REF-002.
  - **The key must reach the record's origin:** a field of transaction data that references
    master data is C4V-KPI-011 (warning, at the field) when the system that creates the records
    (the transaction data's `origin`, a line's header's when the line has none) neither leads,
    consumes (`consumers`) nor receives through an interface (§9; the target, the source of a
    bidirectional interface or the middleware, at system level as master-data lineage reads
    them) the attribute group holding the master data's key field (the object itself for an
    object without groups): the records name a customer whose number that system cannot know.
    Transaction data without origin and master data without key field are not checked.
- `type`, `unit` and `references` are single-valued (a second one is C4V-SYN-002, §5).
- **`attributes` and fields:** an `attributes` entry of a masterData with fields that equals the
  display name of one of its fields (normalized as above) is C4V-MD-010 (info), at the object or
  group that lists it: the field says the same with a key of its own, so the entry can go. An
  object without fields is never checked, by either rule.

### Transaction structure (spec 1.1)

Transaction data states its **grain** (what one record is), its **header** and whether its
records are **periodic snapshots**, so a line reaches its header's dimensions and a stock figure
is never summed over time ([ADR-0040](../adr/0040-business-data-model.md)).

```c4v
transactionData rechnung "Ausgangsrechnung" {
  origin erp
  grain "Eine Ausgangsrechnung"
  field nummer "Rechnungsnummer" { key }
  field auftraggeber "Auftraggeber" { references kunde }
  field waehrung "Währung" { type code }
}

transactionData rechnungsposition "Rechnungsposition" {
  partOf rechnung                      // inherits the header's key and dimensions
  grain "Eine Zeile je Rechnungsposition"
  field position "Position" { key }
  field material "Material" { references material }
  field nettowert "Nettowert" { type amount  unit waehrung }   // the header's currency
}

transactionData lagerbestand "Lagerbestand" {
  snapshot periodic
  grain "Bestand je Material und Monatsende"
  field stichtag "Stichtag" { key  type date }
  field material "Material" { key  references material }
  field wert "Bestandswert" { type amount  unit "EUR" }
}
```

- **`grain "…"`**: the grain's label, how the business says what one record is. The grain
  itself is the record's **key fields** (`key` on a field) plus those of its header, through
  `partOf`: a Rechnungsposition is one `position` of one `rechnung.nummer`. Transaction data with
  fields but no key field of its own is C4V-MD-008 (info, at the transaction data): flag the
  fields that identify a record with `key`. A line needs a key of its own (its position); the
  header's does not count. Transaction data without fields is never checked.
- **`partOf <transactionData>`**: the **header** of a line (Kopf, Position). The line inherits the
  header's key and dimensions: its fields reach the header's fields (the record level of §4), so
  a line's `unit` may name a field of its header, and of the header's header. A line reaches its
  header's dimensions, never the other way. `partOf` here is its own statement, not the
  department's (§12): it accepts transactionData only, a masterData or any other kind is
  C4V-REF-002 (§16). A cycle (`a partOf b`, `b partOf a`, or `a partOf a`) is C4V-MD-007 (error,
  at every transaction data on the cycle, the `cycle` starting with it); the lines that only lead
  into a cycle get none. Master data has no lines (a non-goal of spec 1.1).
- **`snapshot periodic`**: the records are **periodic snapshots**, the state at each period's end
  (Bestand, offene Posten), so a figure over them is never summed over time. A closed value set
  with one value in spec 1.1 (accumulating snapshots are not part of it); any other value is
  C4V-VAL-001 and is dropped. Without `snapshot` the records are events (an invoice, a delivery).
- `grain`, `partOf` and `snapshot` are single-valued (a second one is C4V-SYN-002, §5).

### Physical schemas (spec 1.2)

A **`schema`** block says where data physically lives: exactly one physical schema of one system
or container, with its tables and columns under their physical names
([ADR-0042](../adr/0042-physical-sources-and-dwh.md)). It is declared only in catalog files.
[§18](#18-example-physical-sources-and-the-dwh-spec-12) is a complete workspace that uses every
statement of this section.

```c4v
schema erp_dbo "dbo" {
  system erp.db                     // technology "Microsoft SQL Server" → dialect tsql
  database "ERPDB"
  landing "BIDW" "raw_erp"          // where its loads land: the database, then the schema
  table rechnungskopf "RECHNUNGSKOPF" {
    holds rechnung
    column nummer "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }
    column datum "RECHNUNGSDATUM" { datatype "DATE"  maps rechnung.datum }
  }
  table rechnungsposition "RECHNUNGSPOS" {
    holds rechnungsposition
    column rechnung "RECHNUNG_NR" { key  maps rechnung.nummer }   // the header's key
    column position "POS_NR" { key  maps rechnungsposition.position }
  }
  table werk "WERK" {
    holds site                      // an org dimension: its key column is the plant code
    column werk "WERK_NR" { key }
  }
}

schema crm_dbo "dbo" {
  system crm                        // a system without a container: no dialect (C4V-SRC-020)
  table kunde "ACCOUNT" {
    holds kunde
    column nummer "ACCOUNT_NO" { key  maps kunde.nummer }
  }
}
```

- **Physical names are the display names:** the quoted name of a `schema` is the physical schema
  name, of a `table` the table name, of a `column` the column name. The ids are C4visual's own:
  keys are **id paths** in the namespace `schema` (§4), `schema:erp_dbo`,
  `schema:erp_dbo.rechnungskopf`, `schema:erp_dbo.rechnungskopf.nummer`. A **physical rename**
  edits the quoted name and keeps the key; an **id rename** is the F2 rename (§4), which lists
  the keys of the tables and columns below the renamed id too.
- **`system <ref>`**: the system or the container the schema belongs to (C4V-REF-002 for any
  other kind, §16). **`database "<db>"`**: the database the schema is in; optional.
  **`landing "<database>" "<schema>"`**: where a source schema's loads land (the landing zone the
  dbt sources read); landed tables keep the source's physical names; on a schema whose tables
  load it has no meaning (C4V-SRC-017, below). All three and `dialect` are
  single-valued (a second one is C4V-SYN-002, §5).
- **The dialect** decides how physical names compare and are quoted. It comes from the
  `technology` of the container `system` names, matched case-insensitively where a word starts:
  "sql server", "mssql", "azure sql", "fabric", "synapse" → `tsql`; "postgres" → `postgres`
  ("PostgreSQL 16" too); "oracle", "hana", "db2", "snowflake", "databricks", "bigquery",
  "duckdb" → the value of the same name; the first match in this order wins. A closed
  **`dialect`** on the schema overrides it: `tsql`, `postgres`, `oracle`, `hana`, `db2`,
  `snowflake`, `databricks`, `bigquery`, `duckdb` (any other value is C4V-VAL-001 and is
  dropped). A schema on a system (no container) has no technology, so without `dialect` it has
  **no dialect** (C4V-SRC-020, info): MCP and the context pack then give structured join pairs
  and no SQL text.
- **Names compare in the dialect's folded case:** SQL Server, the other dialects and an unknown
  dialect compare case-insensitively; Oracle, DB2, HANA and Snowflake fold to upper case;
  PostgreSQL folds only plain unquoted names to lower case, so two PostgreSQL names that differ
  only in case are distinct. Two tables of a schema or two columns of a table with the same
  physical name in that sense are C4V-SRC-008 (error, at each later one). SQL text writes a name
  as it is when it is a plain identifier in the dialect's folded case and quotes it otherwise
  (`[…]` on SQL Server, backticks on Databricks and BigQuery, `"…"` elsewhere).
- **One block per physical schema:** two `schema` blocks with the same `system`, database and
  schema name are C4V-SRC-014 (error, at the later one); the `system` references compare as
  written, the names in the dialect's folded case, and a missing `database` is one value. A block on
  a system and a block on one of its containers are not compared (two containers can be two
  servers, and a system-level block is not rolled down to them), unlike the system-level
  comparison of ADR-0042's other physical checks.
- **Placement:** `catalog/` only, one block per schema, no contributions; a `schema` in a
  department file is C4V-FILE-002, and one in a department block or after `local` is C4V-SYN-001.
  The editor's default file for a new block is `catalog/schemas/<system>.c4v` (the system's
  top-level id; ADR-0022's `addSchema` writes there unless it names another catalog file), a
  choice, not a rule.
- Tables and columns are **parts of their schema** (§4): `<schema>.<table>`,
  `<schema>.<table>.<column>`, and inside their own schema block also relative to it
  (`rechnungskopf.nummer`). `description`, `tags`, `url` and `properties` (§5) go on all three,
  and so does **`caveat "<text>"`** (spec 1.2): a pitfall of reading the data, one per statement,
  repeated statements add (the "always" lines of the context pack, as a KPI's or a field's caveat
  of spec 1.1).

**What a table holds and what its columns map (spec 1.2,
[ADR-0042](../adr/0042-physical-sources-and-dwh.md) §2, §5).**

- **`holds <data>`** on a table names what it stores: a masterData, a group or a
  transactionData (C4V-REF-002 for any other kind, §16), or the keyword **`site`** or
  **`legalEntity`** for an org dimension table. Repeated statements add. A table holds the
  **groups** of what it names: an object its key group (the group of its key fields; a
  masterData without groups and transaction data are their own group), a named group that
  group, plus the group of every field its columns map.
- **`column <id> "<name>" { … }`** takes **`key`** (a flag: part of the table's key; several make
  a compound key), **`datatype "<text>"`** (the physical type as written, never checked) and
  **`maps <path>`**, the field the column stores: a field path as a measure writes one (§12, spec
  1.1), from a field of what the table holds or of a held line's header, then one `->` hop per
  reference (`maps rechnung.kunde -> branche` stores the customer's industry in an invoice
  table). `datatype` and `maps` are single-valued (C4V-SYN-002, §5). Rename and the diff follow
  every segment, as in a measure's paths.
- **A mapping's identity** is its role chain without header hops and its terminal field. A path
  that ends in the single key field of the object its last hop reaches is the same mapping as the
  reference field before it: `maps rechnung.kunde -> nummer` is `maps rechnung.kunde`. The
  **canonical form** drops a header hop and that trailing key hop (`rechnung.datum`, not
  `rechnungsposition.rechnung -> datum`); another form is C4V-SRC-015 (info, with the canonical
  one).
- **Checks:** a `maps` path that does not start at what the table holds or at the header of a
  line it holds is C4V-SRC-002 (warning; a table without `holds` starts nowhere); two columns of
  one table with the same mapping identity are C4V-SRC-013 (warning, at the later one).
- **Org dimension tables:** in a table that `holds site` or `holds legalEntity` the single column
  that is a `key`, not `surrogate` and maps nothing is the **org code** (a key column with `maps`,
  such as a customer key beside it, neither counts nor competes); its values are the codes the
  org elements carry as the well-known property **`code`** (§5, `properties { code "1000" }` on a
  site).

**How a DWH table is keyed and versioned (spec 1.2,
[ADR-0042](../adr/0042-physical-sources-and-dwh.md) §2, §4, §6).**

```c4v
schema bi_mart "mart" {
  system bi.dwh
  table fakt_umsatz "FACT_SALES" {
    holds rechnungsposition
    loadsFrom erp_dbo.rechnungsposition              // a DWH table: it loads (below)
    column rechnung "INVOICE_NO" { key  maps rechnung.nummer }
    column position "LINE_NO" { key  maps rechnungsposition.position }
    column kunde_key "CUSTOMER_KEY" { references bi_mart.dim_kunde.kunde_key  maps rechnung.kunde }
    column datum_key "DATE_KEY" { references dim_datum.datum_key  maps rechnung.datum }
    column datum "INVOICE_DATE" { datatype "DATE"  maps rechnung.datum }
  }
  table dim_kunde "DIM_CUSTOMER" {
    holds kunde
    column kunde_key "CUSTOMER_KEY" { key  surrogate }
    column nummer "CUSTOMER_NO" { maps kunde.nummer }      // the business key
    column gueltig_ab "VALID_FROM" { history from }
    column gueltig_bis "VALID_TO" { history to }
  }
  table dim_datum "DIM_DATE" {
    kind date
    column datum_key "DATE_KEY" { key  surrogate }
    column datum "CALENDAR_DATE" { datatype "DATE" }      // the date column
  }
}
```

- **`references <schema>.<table>.<column>`** on a column is a **physical foreign key**, for
  surrogate keys: the column it names (inside its own schema block also relative to it,
  `dim_datum.datum_key`). The position accepts a column (a table or a schema is C4V-REF-002,
  §16); single-valued (C4V-SYN-002, §5). The target is a `key` column of **another table of the
  same system** (the schemas' `system`s compared at system level: a container counts as its
  system), or of the column's **own table only for a parent-child hierarchy**, a column whose
  `maps` ends at a field that references its own object (§8, spec 1.1); any other target is
  C4V-SRC-019 (warning). A key column of a table the column's table **loads into** (a table that
  loads from it, directly or transitively, also in another system) is allowed too.
- **On a column with `references`, `maps` names the role** the key stands for, not the column's
  value: `CUSTOMER_KEY` stands for the invoice's recipient, `DATE_KEY` for its date. Such a
  column takes part in joins and role coverage and stays outside value lineage, so it is never a
  second mapping of its field (C4V-SRC-013): a fact column that gives the date's value maps it
  without `references` (`INVOICE_DATE` beside `DATE_KEY`).
- **`surrogate`** (a flag) marks a `key` column that maps nothing: a key the DWH generates
  (`surrogate` together with `maps` is C4V-SRC-017). A **dimension** (a DWH table that holds
  master data or an org dimension and no transaction data, below) with a surrogate key and no **business-key column** for a part of what it holds is C4V-SRC-012 (info): no column without
  `surrogate` and `references` maps a key field of the master data it holds, or, for an org
  dimension it holds, it has no org code (the single column that is a `key`, not `surrogate` and
  maps nothing), so its org join is not derivable, whatever mapped key columns stand beside (a
  table that also holds the customer); a plain column that is no key never counts. Its rows cannot
  be matched to the source records. Not reported for the date dimension.
- **`history from | to | current`** marks a dimension's **validity columns**, a closed value set
  (C4V-VAL-001 otherwise; single-valued): `from` and `to` bound a half-open interval [from, to),
  `current` flags the current version. Joins derived from business keys add the validity
  condition; a join through a `references` to a surrogate key never does, since the surrogate
  already names one version (ADR-0042 §4).
- **`kind date`** on a table marks the **date dimension**, a closed value set {`date`}
  (C4V-VAL-001 otherwise; single-valued). Its **date column** is its `key` column with a date
  datatype or, with a `surrogate` key, the one column that maps nothing, references nothing and
  has a date datatype. A datatype is a date type when its type name, before any `(` or blank and
  ignoring case, is `date`, `smalldatetime` or starts with `datetime` or `timestamp`. A fact's
  date column joins the date dimension by value when it holds days (a datatype named `date`, on
  Oracle only for a `date` field; or no datatype and a `date` field): a `datetime` or `timestamp`
  column's join is reported as not derivable. A fact's `DATE_KEY` joins only through an explicit
  `references`. Roles (source, fact, dimension) are derived, never a `kind` (below).

**What a DWH table loads from and which dbt model it is (spec 1.2,
[ADR-0042](../adr/0042-physical-sources-and-dwh.md) §2, §7, §9).**

```c4v
schema bi_mart "mart" {
  system bi.dwh
  caveat "Nachts geladen: Buchungen des laufenden Tages fehlen."
  table fakt_umsatz "FACT_SALES" {
    dbt "fct_sales"
    holds rechnungsposition
    loadsFrom erp_dbo.rechnungsposition, erp_dbo.rechnungskopf
    caveat "Gutschriften sind negative Zeilen."
    column nettowert "NET_AMOUNT" { maps rechnungsposition.nettowert  caveat "In Belegwährung." }
  }
  table dim_kunde "DIM_CUSTOMER" {
    dbt "dim_customer"
    holds kunde
    loadsFrom crm_dbo.kunde
  }
}
```

- **`loadsFrom <schema>.<table>, …`** on a table names the tables it is loaded from (inside its
  own schema block also relative to it, `loadsFrom stage`). The position accepts a table (a schema
  or a column is C4V-REF-002, §16); repeated statements add. Loads are read **transitively**: a
  table loads from the tables of its `loadsFrom`, theirs and so on. A **self-load** (`loadsFrom`
  the table itself, an incremental load) is allowed; a **cycle** of two or more tables is
  C4V-SRC-006 (error, at each table on it, with a shortest cycle through it). Column-level loads
  are a non-goal; the F2 rename of a table rewrites every `loadsFrom` that names it.
- **Roles are derived, never declared** ([ADR-0015](../adr/0015-derived-views.md)): a table is a
  **DWH table** when it loads from a table, or when it loads from none, no table loads from it,
  its schema has no `landing` and another table of its system (compared at system level; a schema
  whose `system` does not resolve counts on its own) loads. Every other table is a **source**: one
  without `loadsFrom` in a system without loads, and one without `loadsFrom` that a table loads
  from or whose schema has a `landing`, so the operational tables of a system whose reporting
  tables load from them stay sources. A DWH table that holds transaction data is a **fact**, one
  that holds master data (an object or a group), an org dimension or is `kind date` a
  **dimension**, any other DWH table is an **other DWH table** (`dwh`).
- **`dbt "<model>"`** on a DWH table names its dbt model: a dbt node name
  (`[A-Za-z_][A-Za-z0-9_]*`), unique per system; another name, or one an earlier table of the same
  system (by key, names compared exactly) has, is C4V-SRC-018 (warning). Single-valued
  (C4V-SYN-002, §5).
- **Meaningless statements** are C4V-SRC-017 (warning; the statement and the table's role as
  params): `dbt` on a source table, `landing` on a schema one of whose tables loads from a table
  (at the schema), `history` on a column of a table that is no dimension, `kind date` on a table
  that is no dimension, and `surrogate` together with `maps`.

**Storage checks against the Datenhoheit (spec 1.2, [ADR-0042](../adr/0042-physical-sources-and-dwh.md)
§7, §8, [ADR-0005](../adr/0005-master-data-attribute-groups.md)).** They compare what the tables
store with the leading systems, origins, consumers and interfaces of the data, at system level: a
schema on a container counts as its system, and a leading system, origin or consumer that is a
module or container as its system.

- A **source table** may store an attribute group (per group it holds: an object its key group, a
  named group that group, plus the group of each field its columns map) only when its system leads
  the group, consumes it or receives it through an interface (master data, as C4V-KPI-011 reads
  it), or creates the records or receives them through an interface that carries them or their
  header (transaction data: a header carries its lines). Anything else is C4V-SRC-001 (warning, at
  the table): a copy nobody keeps in step. DWH tables are judged by their loads instead. A group
  without a leading system (C4V-MD-001) and transaction data without an origin are not checked.
- A field a **measure** uses (its `from` field and every field on its `time`, `by`, `where` and
  `unit` paths) that no column of a table of its leading or origin system stores, though a table of
  that system already stores the field's object, is C4V-SRC-009 (info, at the object, the measure
  as a param). Where no table of that system stores the object yet, nothing is reported.
- A **DWH fact table** needs a column without `references` that maps the `time` of each measure
  over the transaction data it holds (compared in canonical form); otherwise C4V-SRC-011 (warning,
  at the table, the measure as a param). A `references` column such as `DATE_KEY` maps the role,
  never the date's value, so the fact keeps the date column beside it (`INVOICE_DATE`).

**Load checks of the data warehouse (spec 1.2, [ADR-0042](../adr/0042-physical-sources-and-dwh.md)
§2, §3, §7, §8).** They judge a DWH table by what it loads and keeps, at system level as above. A
load carries the attribute groups both its tables hold.

- A **DWH table** that loads a group from a source table whose system neither leads it nor
  creates its records is C4V-SRC-003 (warning, at the DWH table); when that system receives the
  group through an interface it is a copy, not the leading system, and the finding is an info. A
  load from another DWH table (a staging table) is judged at that table's own loads.
- A **dimension** that loads from two or more tables needs, in each of them, a column for every
  key field of the master data it holds; otherwise C4V-SRC-004 (warning, at the dimension): the
  rows of that table cannot be matched to the others'.
- A load from a table of **another system** needs an interface from that system to the loading
  table's system that carries the group (or its object; a header carries its lines), manual ones
  included; otherwise C4V-SRC-005 (warning, at the loading table): the load bypasses every agreed
  interface, and its rhythm, which comes from the interface, is unknown.
- A **fact table** with no column for a key field of the transaction data it holds (its own or its
  headers', a `references` column counts) is aggregated above the grain: C4V-SRC-007 (info, the
  missing key fields as a param). One with no column for a role its fact reaches (or for a part of
  the role's path from its start: the customer's column also joins the customer group behind it),
  so the role's dimension cannot be joined, is C4V-SRC-010 (info, the shortest such roles only).
- A DWH column whose **column lineage** stays ambiguous after the preferences (a column with the
  same mapping identity, the leading system, the origin, a table holding the field's object or
  group) is C4V-SRC-016 (warning, at the column,
  the candidate columns as a param).
- C4V-KPI-012 (§12) stays silent for a fact that a DWH fact table on the report's tool holds: the
  data warehouse already covers it.

## 9. Interfaces

```c4v
interface erp_mes_fa erp -> mes "Fertigungsaufträge" {
  protocol rest
  format json
  trigger schedule "alle 15 Minuten"
  carries fertigungsauftrag, material, arbeitsplan, stueckliste.fertigung
  owner it
}

interface erp_webshop_preise erp -> webshop "Artikel und Preise (Excel-Export)" {
  protocol manual
  format xlsx
  trigger manual
  carries material.vertrieb
}
```

- **Header:** `interface <id> <source> -> <target> "<name>"`, or `<->` for bidirectional.
- **Endpoints:** systems, modules, containers, components, assets or actors.
- **`protocol`** (open set): `rest`, `soap`, `odata`, `graphql`, `rfc`, `idoc`, `file`, `sftp`, `db`,
  `mq`, `mqtt`, `opcua`, `modbus`, `as2`, `oftp2`, `email`, `manual`, `other`. `manual` means a
  human moves the data (export/import, re-typing) and raises C4V-IF-002. A manual interface
  documents a process handover but does not resolve its Medienbruch: C4V-PR-003 stays and names
  the interface (§13).
- **`format`** (open set): `json`, `xml`, `csv`, `xlsx`, `edifact`, `idoc`, `pdf`, `binary`, `other`.
- **`trigger`** (closed set, C4V-VAL-001): `event`, `manual`, `ondemand` or
  `schedule "<free text>"`.
- **`middleware <system>`**: the data passes through an integration system (EDI converter,
  integration platform) without changing hands. If the middleware is a meaningful hop of its own,
  model two interfaces instead (as the example does for EDI): source → hub and hub → target. A
  process handover across the hub is carried by the two together when both carry the data and
  neither is `protocol manual` (§13).
- **`carries`**: data references (§8). An interface without `carries` raises C4V-IF-001.

## 10. Capabilities

```c4v
capability supply_chain "Supply Chain" {
  capability beschaffung "Beschaffung"
  capability bestandsfuehrung "Bestandsführung"
}
```

- Nested capabilities form the capability map (L1 → L2 → L3).
- All capability ids are global, without dot paths: capabilities are *things* in a hierarchy, not
  *parts*.
- Linked from systems/modules via `supports` and from processes via `capabilities`. A capability
  without support is a gap (C4V-CAP-001).

## 11. Shop floor (OT)

```c4v
zone ot_werk_b "Fertigungsnetz Werk B" {
  site werk_b
  level 2
}

asset cnc_01 "5-Achs-Fräszentrum" {
  kind machine
  zone ot_werk_b
  level 1
  vendor "Beispiel Werkzeugmaschinen AG"
}

interface cnc_01_edge cnc_01 -> edge_werk_b "Maschinendaten" {
  protocol opcua
  carries maschinendaten
}
```

- **`zone`**: a network/security zone in the IEC 62443 sense, at a site. `level` = the highest ISA-95
  level inside (0–4, like every `level`).
- **`asset`** kinds (closed set, C4V-VAL-001): `machine`, `plc`, `hmi`, `scada`, `terminal`,
  `gateway`, `sensor`, `robot`, `agv`, `other`. Level defaults: machine/plc/sensor/robot/agv → 1, hmi/scada/terminal/gateway → 2.
- Assets can be interface endpoints and be used by roles. An OT element at level ≤ 2 connected
  directly to a level-4 system raises C4V-OT-001: it bypasses level 3 and the zone boundary.

## 12. Departments

```c4v
department einkauf "Einkauf" {
  partOf geschaeftsfuehrung
  sites werk_a, werk_b

  role einkaeufer "Einkäufer/in" {
    count 6
    uses erp.einkauf, dms, lieferantenbewertung
  }

  uses dms "Lieferantenverträge ablegen"

  local system lieferantenbewertung "Lieferantenbewertung.xlsx" {
    category spreadsheet
  }

  local interface erp_bewertung erp -> lieferantenbewertung "Umsätze je Lieferant" {
    protocol manual
    carries lieferant
  }

  process p2p "Procure-to-Pay" { /* §13 */ }
}
```

- **`partOf`**: parent department; no cycles (C4V-ORG-001).
- **`role`**: an internal role. No personal names (GDPR); `count` is the number of people in the
  role.
- **`uses <refs> ["purpose"]`**: elements used by the department or a role. A department's usage is
  the union of its own and its roles' `uses`.
- **`local system | interface | masterData | transactionData`**: same syntax as in the catalog, but
  department-scoped. Local elements are shadow IT or not-yet-cataloged knowledge. They raise
  C4V-LOC-001 (review queue) until an Expert **promotes** them to the catalog or **maps** them to an
  existing catalog element (§14).
- Declaring a catalog kind without `local` in a department file is C4V-FILE-002.

### Measures (spec 1.1)

A **measure** (Kennzahl, KPI) is a figure the company steers by, declared in its department's
block beside the processes ([ADR-0040](../adr/0040-business-data-model.md)). Company KPIs sit with
Controlling or Geschäftsführung.

```c4v
department controlling "Controlling" {
  measure nettoumsatz "Nettoumsatz" {
    description "Fakturierter Nettowert nach Gutschriften, ohne Intercompany."
    aliases "Umsatz", "Net sales"
    unit "EUR"
    direction up
    target "+5 % gegenüber dem Vorjahr"
    caveat "Gutschriften sind negative Positionen."
    question "Wie hoch war der Nettoumsatz im letzten Quartal?"
  }
  measure bestandswert "Bestandswert" {
    from lagerbestand.wert           // a numeric field, by its object's path
    aggregation sum
    overTime last                    // a periodic snapshot: never summed over months
  }                                  // time: the snapshot's only date field, its Stichtag
  measure rechnungen "Rechnungen" {
    from rechnung                    // a whole transactionData, to count
    aggregation count
    time rechnung.datum
  }
  measure nettoumsatz_extern "Nettoumsatz ohne Intercompany" {
    from rechnungsposition.nettowert
    aggregation sum
    time rechnungsposition.rechnung -> datum           // the line's header, then its date
    by rechnungsposition.rechnung -> auftraggeber -> kundengruppe
    by rechnung.waehrung                               // the row-level unit (C4V-KPI-009)
    where rechnungsposition.rechnung -> art not in "IC"
  }
  measure dso "Forderungslaufzeit (DSO)" {
    unit "Tage"
    direction down
    formula offene_posten / nettoumsatz * 90   // computed from other KPIs
  }
  measure liefertreue "Liefertreue"   // valid: a KPI before its definition and its data
}
```

- **Only the display name is required**, so a KPI can be written down before anyone agrees on it
  or models its data. The block and every statement are optional.
- **Owner and key:** the measure belongs to the department of its block (a contribution block's
  measure too, §3); there is no `owner` statement. Its id is global, `measure:<id>` (§4), and
  unique across the workspace (C4V-ID-001). A measure is never `local` and never declared in the
  catalog or outside a department block: there it is a syntax error (C4V-SYN-001), as is
  `local measure`. A key user maintains the department's own measures under the folder rule of
  ADR-0003.
- **`description`** is the measure's agreed **definition**: what is counted, and what not. A
  measure without one (or with a blank one) is C4V-KPI-001 (warning).
- **`aliases "…", "…"`**: other names the business uses for the figure; repeated statements add
  to the list.
- **`unit "…"`**: the unit of the result (`"EUR"`, `"Tage"`, `"%"`), as written.
- **`direction up | down`**: which way the number gets better, a closed value set (C4V-VAL-001
  for any other value, with a "did you mean …?" suggestion; the value is then dropped).
- **`target "…"`**: the target as free text (`"≥ 95 %"`); it is never checked against data.
- **`caveat "…"`**: a pitfall of reading the number; **`question "…"`**: an example question the
  measure answers. Both may be repeated, each adds one.
- **`from <object>.<field>` or `from <object>`**: the data the measure is computed from: a
  numeric field (`from rechnungsposition.nettowert`), or a whole transactionData or masterData
  for `count` and `distinct` (`from kundenauftrag`). A group (or any other kind) is C4V-REF-002,
  a name that resolves to nothing C4V-REF-001. A measure without `from` and without `formula`
  (below) is valid: it is linked to no data yet, C4V-KPI-002 (info), the KPIs' coverage finding.
- **`aggregation sum | count | distinct | average | min | max`**: how the records are
  aggregated, a closed value set (C4V-VAL-001). `sum`, `average`, `min` and `max` compute with
  the values, so they need a field of `type number`, `amount` or `quantity` (§8): over a field
  of another type, or over a whole object, they are C4V-KPI-003 (error). A field without `type`
  is not checked. `count` counts records, `distinct` distinct values.
- **`time <path>`**: the field the measure is reported over per day, month or year, a **field
  path** (below): `time rechnung.datum`, or `time rechnungsposition.rechnung -> datum`.
  Without `time` the measure takes the only date field (`type date` or `datetime`) of its
  **fact**, the transactionData of its `from` field or the one `from` names; the compiled model
  carries that field as its `time` (a path of that one field). A fact with no date field or with
  several is C4V-KPI-007
  (warning) without `time`: nobody knows by which date the figure is reported. A line's own
  fields count, not its header's: a measure over invoice lines names the header's date with
  `time rechnung.datum` (or `time rechnungsposition.rechnung -> datum`). A measure over a
  masterData has no fact and no default.
- **`overTime sum | last | first | average`**: how the measure is aggregated over time, a closed
  value set (C4V-VAL-001). A measure over a periodic snapshot (`snapshot periodic`, §8) without
  `overTime` is C4V-KPI-006 (warning): a month-end stock summed over three months is no
  quarter's stock, so say which value a longer period shows (`last` for a stock).
- **`by <path>`**: a breakdown, a field path: what the measure can be broken down by (`by
  rechnung.auftraggeber -> kundengruppe`, the customer's group; `by rechnungsposition.material`,
  the material). Repeated statements add breakdowns.
- **`where <path> in "<value>", …`** (or `not in`): a filter, a field path to a `code` or
  `boolean` field and the values the records keep (`in`) or drop (`not in`): `where
  rechnung.art not in "IC"`. Repeated `where` lines are ANDed. A value is a string, or an
  identifier for its text: a `boolean` field takes `true` and `false`. A value its field does not
  have, a code outside the field's code list (§8) or anything but `true` and `false` for a
  `boolean` field, is C4V-KPI-013 (warning, one per value); a field without a code list is not
  checked. A `where` path that ends at a field of another type (`text`, `number`, `amount`,
  `quantity`, `date`, `datetime`, `site`, `legalEntity`) is C4V-KPI-015 (warning, one per `where`
  line, spec 1.2): a list of values filters codes and yes/no values, never amounts, dates or free
  text. A field without `type` is not checked.
- **`unit <path>`**: instead of a literal, the field that holds the result's unit row by row
  (`unit rechnung.waehrung`), a field path.
- **Row-level units:** a measure that `sum`s or `average`s a field whose unit is a field of the
  record (`unit waehrung`, §8) adds up euros and dollars unless it is broken down by that unit: a
  measure without a `by` path that ends at the unit field is C4V-KPI-009 (warning). A literal
  unit, `count`, `distinct`, `min` and `max` are not checked.
- **`formula <expression>`**: a measure computed from other measures (below).
- `description`, `unit`, `direction`, `target`, `from`, `aggregation`, `time`, `overTime` and
  `formula` are single-valued (a second one is C4V-SYN-002, §5); `tags`, `url` and `properties` work as on
  every element (§5).

**Formulas (spec 1.1, [ADR-0040](../adr/0040-business-data-model.md) §5).** A measure computed
from other measures states its arithmetic as an expression, never as text: every operand is a
reference, so rename, navigation and the diff follow it.

```c4v
formula offene_posten / nettoumsatz * 90
formula (umsatz - nettoumsatz) / umsatz * 100
```

- **Operands:** measures, by their id (measure ids are global, so a formula may name another
  department's measure), and numbers: an integer (`90`) or a decimal with a point (`1.19`), kept
  as written. There is no sign before an operand (`0 - a` for `-a`), no function and no string. A
  name that resolves to nothing is C4V-REF-001 (with "did you mean …?").
- **Operators:** `+`, `-`, `*` and `/`, with or without spaces around them. A formula runs from
  `formula` to the first word that cannot continue it (the next statement); outside a formula
  the operators and parentheses stay unknown characters (C4V-SYN-003, §2), so a hyphen still
  cuts an id (`it-ops`). `*` and `/` bind before `+` and `-`; operators of one
  level apply left to right (`a / b * 90` is `(a / b) * 90`); parentheses group. They nest at most
  32 levels deep (C4V-SYN-007, §2). A malformed formula (an operator without its operand, an
  unclosed parenthesis, two operands without an operator) is C4V-SYN-001, and the measure then
  has no formula in the model.
- **Its data:** a formula measure takes its data from its operands, so `formula` and `from`
  exclude each other: a measure with both is C4V-KPI-014 (error). A measure with a formula is
  linked to data (no C4V-KPI-002) and has no fact of its own (no C4V-KPI-007). Its additivity is
  derived: a formula is never summed, it is recomputed from its operands (non-additive,
  ADR-0040 §6).
- **Cycles:** a measure whose formula reaches itself, directly or through the formulas of its
  operands, can never be computed: C4V-KPI-005 (error), at every measure on the cycle, with the
  cycle from it back to it. A measure that only computes with a measure on a cycle is not on it.
- **Rename:** renaming a measure rewrites every operand that names it, in every department (§4);
  the comments and the layout of the formula are kept.
- **In the model:** the formula is plain data: a number (`{ number: "90" }`), a measure
  (`{ measure: "measure:nettoumsatz" }`) or an operation, its operands and the operators between
  them, one precedence level per operation (`a + b * c` is `a` plus the operation `b * c`).
  Parentheses become a nested operation; around one operand or the whole formula they leave no
  trace.

**Field paths (spec 1.1, [ADR-0040](../adr/0040-business-data-model.md) §4).** A `time`, `by`,
`where` and `unit` path names its field from the measure's data, so the role of every breakdown is
the written chain ("Auftraggeber → Kundengruppe"), and rename, navigation and the diff follow each
segment:

```c4v
by rechnungsposition.rechnung -> auftraggeber -> kundengruppe
// the start: a field by its object's path, or a line's `partOf` header (`rechnung`) when the
// line has no field of that id; each hop: a field of the object the segment before references
```

- **The start** is a field of the measure's data (`rechnungsposition.material`), a field of one
  of its `partOf` ancestors (`rechnung.datum`), or `<line>.<header>` followed by at least one
  hop (`rechnungsposition.rechnung -> datum`). The segment after the line resolves among the
  line's own fields first and names its header only when no field has that id. Both header forms
  are the same path: the header segment names no field, so the compiled model carries
  `rechnung.datum` for either. A header without a hop is C4V-REF-002 (a path ends at a field).
- **Each `->` hop** names a field by its id among the fields of the object the segment before
  references (`references`, §8; after a header, among the header's fields), and of that object's
  `partOf` headers (the path level of §4). Every hop is many-to-one: a hop never leads from a
  header to its lines. A hop that names a field of another object, or that follows a field
  without `references`, is C4V-REF-001; after a segment that names nothing, the hops after it get
  no finding of their own.
- **Where it starts:** a path that starts neither at the measure's data (the object of its
  `from` field, or the object `from` names) nor at a `partOf` ancestor of it is C4V-KPI-004
  (warning): it names no field of the records the measure aggregates. A measure without `from` is
  not checked.
- **Rename:** renaming a field rewrites every hop and start that names it, renaming an object
  every start segment and header segment that names it (`rechnungsposition.rechnung -> datum` →
  `rechnungsposition.faktura -> datum`, §4).
- **Same name, two departments:** a measure whose display name or alias equals the display name
  or alias of another department's measure is C4V-KPI-008 (warning), at each of them: two
  "Umsatz" that may mean two things. Names compare without case, umlauts, spaces and punctuation
  (as C4V-LOC-002 compares them: "Netto-Umsatz" is "Nettoumsatz"); two measures of one department
  are not compared, they share one owner. Agree on one definition, or tell the names apart.

### Reports (spec 1.1)

A **report** (Bericht) shows KPIs to the people who steer by them: the tool it runs on, the
measures it shows, its recipients and its rhythm. Like a measure it is declared in its
department's block ([ADR-0040](../adr/0040-business-data-model.md)).

```c4v
department controlling "Controlling" {
  report monatsbericht "Monatsbericht Geschäftsführung" {
    description "Kennzahlen des Vormonats."
    aliases "Monatsreport"
    system bi
    measures nettoumsatz, dso, liefertreue
    recipients geschaeftsfuehrung, controller, hausbank
    trigger schedule "monatlich, 3. Werktag"
  }
  report einkaufsbericht "Einkaufsbericht"   // valid: only the name is required
}
```

- **Only the display name is required**; the block and every statement are optional.
- **Owner and key:** the report belongs to the department of its block (a contribution block's
  report too, §3); there is no `owner` statement. Its id is global, `report:<id>` (§4), and unique
  across the workspace (C4V-ID-001). A report is never `local` and never declared in the catalog
  or outside a department block: there it is a syntax error (C4V-SYN-001), as is `local report`.
- **`system <ref>`**: the tool the report runs on, a system (a module or any other kind is
  C4V-REF-002). It may be a `local` system of the department: a report built in Excel is
  C4V-KPI-010 (info), so the company sees where its reporting lives outside the catalog; promote
  the tool (§14) or move the report to a catalog system.
- **`measures <ref>, …`**: the KPIs the report shows, measures of any department (measure ids are
  global, §4; any other kind is C4V-REF-002).
  The report's tool must get the data of its KPIs: a fact a measure is computed from (its `from`
  object's records, and through `formula` its operands', transitively) that the tool's system
  neither creates (the fact's `origin`, or its header's) nor receives through an interface
  carrying the fact or one of its headers (the target, the source of a bidirectional interface,
  the middleware; manual interfaces count) is C4V-KPI-012 (warning, at the report, one per fact).
  A tool whose system has a DWH fact table that `holds` the fact needs neither (spec 1.2: the data
  warehouse covers it; a header is not covered by its lines' fact table).
- **`recipients <ref>, …`**: who receives it: departments, roles and actors, as a step's `role`
  accepts them (§13); a role of the report's own department by its bare id, another
  department's by its full path (`vertrieb.innendienst`).
- **`trigger`**: its rhythm, the statement of an interface (§9): `trigger schedule "monatlich"`
  for a regular report, `trigger ondemand`, `event` or `manual` otherwise (C4V-VAL-001 for any
  other value).
- **`aliases "…", "…"`**: other names the business uses for the report.
- `system`, `trigger` and `description` are single-valued (a second one is C4V-SYN-002, §5);
  repeated `measures`, `recipients` and `aliases` statements add to their lists; `tags`, `url` and
  `properties` work as on every element (§5).

## 13. Processes and BPMN linking

```c4v
process o2c "Order-to-Cash" {
  category core
  bpmn "processes/order-to-cash.bpmn"
  capabilities auftragsabwicklung

  lane Lane_Innendienst { role innendienst }
  lane Lane_Versand { role logistik.versand }

  step Task_Auftrag {
    system erp.vertrieb
    reads angebot, kunde
    writes kundenauftrag
  }
}

process p2p "Procure-to-Pay" {
  category core
  step bestellen "Bestellung anlegen" {
    system erp.einkauf
    reads lieferant, material
    writes bestellung
    role einkaeufer
  }
  step versenden "Bestellung an Lieferanten senden" {
    system edi
    reads bestellung
    via erp_edi_bestellung, edi_lieferant_bestellung
  }
}
```

- **`category`** (closed set, C4V-VAL-001): `core`, `support` or `management` (Kern-,
  Unterstützungs-, Managementprozess) for the process map.
- **`bpmn "<path>"`**: a BPMN 2.0 XML file with diagram interchange (DI), relative to the declaring
  `.c4v` file. BPMN files stay tool-neutral: no custom extension attributes
  ([ADR-0006](../adr/0006-bpmn-files-and-bpmn-js.md)). A missing file is C4V-PR-001; a file that
  cannot be read (for example not well-formed XML, not BPMN 2.0, or with a `<!DOCTYPE`) is
  C4V-PR-007, whose message names the reason (§15). Either way the process gets nothing from
  BPMN and its steps run in written order. A `.bpmn` file below `departments/<id>/` that no
  process names is not read; it is reported as C4V-PR-008 (info, at the file), whatever channel
  left it there.
- **With BPMN**, `step <bpmnId>` and `lane <bpmnId>` reference flow nodes and lanes (or
  participants) by their BPMN id; names come from the BPMN file. A name in the DSL
  (`step <bpmnId> "<name>"`) wins over the flow-node name; a blank one counts as none. Ids
  outside the identifier syntax are written as strings: `step "sid-4F2A-91C3" { … }`. Unmapped
  tasks lower the coverage (C4V-PR-004).
- **Without BPMN**, `step <id> "<name>"` declares the steps in execution order; a name is required
  (C4V-PR-006).
- **A step id and a lane id are used once per process**, with or without BPMN: findings, comments,
  links and edits address a step by its id. A second `step` with an id the process has already, and
  likewise a second `lane`, is C4V-PR-009 (error, at each copy after the first). A step and a lane
  are told apart by their keyword, and other processes may use the same ids.
- **Step attributes:** `system` (element performing the step), `reads`/`writes` (data), `via`
  (interfaces used or triggered), `role` (role, actor or department performing it; BPMN lanes usually
  cover this), `manual` (performed without IT: paper, phone), `calls` (spec 1.5: the process that
  describes the step in full; see [Linked processes](#linked-processes-spec-15)).
- **Lane attributes:** exactly one of `role`, `actor` or `department`.
- A step or lane `role` may name another department's role by its full path (`role
  logistik.versand`). The interview assistant (ADR-0017) writes only its own department's files and
  may reference another department's **existing** role this way, read-only, as a step or lane
  performer; it never changes that role or anything else of the other department.
- **`stage`**, **`triggers`** and **`notTriggers`** (spec 1.3): the process's place on a value
  stream, the processes that follow it and the hand-offs it declines; see [Value
  streams](#value-streams-spec-13).

**Step order** follows BPMN sequence flows from the start events (deterministic traversal:
tie-break by DI x-position, then id; loops visited once). Without BPMN, written order is used. It is
the display order: the journey numbers its steps in it, task lists show it, and a new step link is
placed by it.

**Reachability** ([ADR-0030](../adr/0030-handovers-follow-sequence-flow-reachability.md)). A step
`W` *reaches* a step `S` when a path of BPMN edges leads from `W`'s flow node to `S`'s. The edges
are the sequence flows (loop flows included), an activity to its boundary events, a throwing link
event to the catching link events of the same link name in its process or sub-process (off-page
connectors; the name is the link event definition's, else the event's own), an expanded
sub-process to the nodes directly inside it that nothing leads to (its start events and other
nodes without an incoming flow; every node directly inside when there are none), every node
inside an expanded sub-process to its boundary events, the nodes where it completes (those
directly inside that lead on by no flow; a sub-process inside through where that one completes)
to its flow targets, and the message flows between pools. So no edge passes a step inside a
sub-process. An event sub-process counts as reached by
every node of the process or sub-process it sits in. A message flow whose end is a pool's border
(the participant, not a node inside it) stands for every node of that pool's process at that end,
and one that starts on an expanded sub-process's border for the sub-process and every node inside
it; a black-box pool (a participant without a process) has no steps, so its message flows add no
edge and nothing passes through it. Steps in different pools reach each other only along message
flows. Reachability depends on the flows only, never on DI positions. A node that no start event of
its process reaches along these edges without the message flows (a fragment, or every node of a
drawing without flows) counts as reached by every step before it in step order; a message flow
never ends that fallback. A link event without a name, or whose name no event of the other kind
in its process or sub-process has, adds no edge, and neither does the association from a
compensation boundary event to its handler: the catching side and the compensation handler are
then such fragments. Without BPMN, every step reaches the steps written after it.

**Process journey and Medienbruch.** For each step `S` with a system and each data reference `d`
in `S.reads`, the *writers* of the read are its reaching definitions
([ADR-0030](../adr/0030-handovers-follow-sequence-flow-reachability.md), as amended): every step `W` that has a system, writes `d` and reaches `S` along a path on which no
other step with a system writes `d`. Each writer gives its own handover. After a join, that is one
handover per branch whose last writer differs, and a writer before the split also counts when a
branch passes it on without writing `d` again: Start → `W0` (CRM, writes `d`) → split → `X` (ERP,
writes `d`) | an empty branch → join → `S` (ERP, reads `d`) has the writers `W0` and `X`, so the
run through the empty branch, a Medienbruch `W0` → `S`, is reported. Parallel branches that both
write `d` before their join each hand over, since either write can be the last. Writers that do
not reach `S` (on another branch of an exclusive or parallel gateway) do not count. Over a loop
flow a writer reaches `S` whatever its place in step order: a writer after `S` hands over to the
next pass of `S`, and `S` itself is a writer of its own read when a loop leads back to it (no
handover: one system). The same holds across pools: a step of another pool that writes `d` and
reaches `S` along a message flow is a writer whichever pool is drawn on top, and a writer between
the message and `S` overwrites it. The drawn order only numbers the steps, so a handover can come
from a step with a higher number. A step without a system (by hand: `manual`, or no `system` yet)
that writes `d` is passed through: it is never a writer, so the last system that wrote `d` before
it hands over, and printing from one system, signing on paper and retyping into another is a
handover between the two systems. When no step that writes exactly `d` reaches `S` (one on
another branch does not count), a step that writes `d` at the other granularity counts in the same
way: the master-data object of a group `d`, or a group of an
object `d` (never a sibling group). Such a handover is approximate, and its interface must carry
what was written or read (a group written and its object read: that group or the object). A step
that no start event of its process reaches (see Reachability) and a process without BPMN follow
one path, the step order: the writer is the closest step before `S` that has a system and writes
`d`; for such a step in a BPMN process, when there is none, the writers that reach it along a real
path count (a message flow into a fragment). If a writer `W` and `S` run on different systems
(compared at system level; modules collapse to their system), an interface from `W`'s system to
`S`'s system (directly, or with that system as middleware) whose `protocol` is not `manual` must
carry `d` or its object or group, or a chain of interfaces through intermediate systems must (an
integration hub modelled as two interfaces, §9): each hop with a `protocol` other than `manual` and
each carrying `d` or its object or group. A chain is looked for only when no such single interface
exists; the shortest one counts (of several as short, the choice follows the interface keys, never
the file order), and its interfaces and intermediate systems show in the journey like a single
interface's. Otherwise C4V-PR-003 reports a **Medienbruch** for that writer: the data is handed
over by hand. A manual interface (`protocol manual`) from `W`'s system to `S`'s carrying `d`
documents the handover but does not resolve it: C4V-PR-003 is still reported and names the
documenting interfaces as a hint (the optional param `manualInterfaces`, which a diagnostics delta
ignores; a manual hop of a chain is not named), and C4V-IF-002 is raised on the interface as
before. If the read has no writer (typically master data, data written only on another branch, or
data written only by hand), `S`'s system must be a leading system or consumer of `d` (C4V-PR-005;
for transaction data, a system that creates it, its `origin` or its `partOf` header's, or receives
it through an interface carrying it or one of its headers, as target, bidirectional source or
middleware, as C4V-KPI-012 reads it).
C4V-PR-005 means "no writer reaches `S` on any path": a path to `S` on which no step writes `d` is
not reported while another path has a writer.

**Limits.** The analysis follows the flow edges; it evaluates no gateway conditions or token
semantics, so a write on one parallel branch never reaches a read on its sibling, and two
exclusive branches that a loop flow connects reach each other. Some edges stand for several nodes
and are approximate: a message flow whose end is a pool's border stands for every node of that
pool, so every writer of the sending pool reaches every node of the receiving one directly, a message
flow starting on an expanded sub-process's border stands for every node inside it (every writer
inside reaches the receiver directly), and a
round trip whose two ends are both borders can connect two exclusive branches of one pool; an event
sub-process is reached by every node around it, so every writer around it reaches its steps. A
writer at the other granularity is approximate too (see above). The fallback for a node no start
event reaches covers only the steps before it in step order and the writers along a real path.
Older interview drafts may carry an approximation open point where the analysis chose one of
several writers; new drafts carry none, because these cases are exact. A step that `calls` a
process (spec 1.5) is an ordinary step here: the analysis does not follow data into the called
process.

### Value streams (spec 1.3)

A **value stream** is an end-to-end flow of the company, such as Order-to-Cash, cut into ordered
**stages**. Processes name the stage they sit on and the processes that follow them; the process
map and the process page's „Vorher / Nachher“ are derived from that
([ADR-0043](../adr/0043-value-streams-and-process-hand-offs.md), [ADR-0015](../adr/0015-derived-views.md)).

```c4v
// catalog/value-streams.c4v
valueStream o2c "Order-to-Cash" {
  description "Vom Kundenkontakt bis zum Zahlungseingang"
  stage angebot "Angebot"
  stage auftrag "Auftrag"
  stage versand "Versand"
  stage faktura "Faktura" {
    description "Rechnung, Gutschrift und Mahnung"
  }
}
```

```c4v
// departments/vertrieb/auftrag.c4v
department vertrieb {
  process auftrag_erfassen "Auftrag erfassen" {
    category core
    stage o2c.auftrag
    triggers lieferung_abwickeln
    notTriggers auftrag_aendern
    step auftrag_anlegen "Auftrag anlegen" {
      system erp
      reads angebot
      writes kundenauftrag
    }
  }
}
```

- **`valueStream <id> "<name>" { … }`** is a catalog declaration only: in a department file it is
  C4V-FILE-002, and there is no `local valueStream` (§12). It holds its `stage`s and the common
  attributes (§5). An install may declare any number of value streams; none is built in (the
  app's Order-to-Cash starter writes such a catalog file). Value streams are ordered by file path,
  then position; a view that shows one shows the first by default.
- **`stage <id> "<name>"`** inside a value stream declares a stage, with an optional block of
  common attributes; stages do not nest. **The written order is the stage order.** The key is
  `stage:<stream>.<stage>`; the same stage id twice in one stream is C4V-ID-001, two stages of
  one stream with the same display name are C4V-VS-001 (warning), and a value stream without
  stages is C4V-VS-008 (warning).
- **`stage <stream>.<stage>`** inside a process places the process on that stage. It takes one
  reference, by its full path (a bare `stage auftrag` is C4V-REF-001, with `o2c.auftrag` as
  suggestion), and may be repeated for other value streams: **at most one stage per value
  stream**, so a process may sit in several streams. A second stage of the same stream is
  C4V-VS-002 (warning, at the process); the first written counts. Any category may be
  placed; the process map draws management and support processes in their bands, not on a stage.
- **`triggers <process>, …`** names the follow-up processes: the processes that start when this
  one hands over, the own department's or another's, by their global id (a read-only reference,
  as a step's `role` may name another department's role). Repeated `triggers` lines add up, and a
  process named twice counts once. **Predecessors are derived** as the inverse: there is no
  statement for them. A process that names itself is C4V-VS-003 (warning); that entry is ignored.
- **`notTriggers <process>, …`** declines a hand-off hint for good (below): this process does not
  hand over to the processes named, whatever the data flows suggest. Naming itself is C4V-VS-003;
  naming a process the same process also `triggers` is C4V-VS-007 (warning), and `triggers`
  counts.
- **Who writes what.** Value streams are catalog files, maintained by Experts and admins (§3).
  `stage`, `triggers` and `notTriggers` are statements of a department's own process in its own
  folder; naming a catalog stage or another department's process changes nothing there.

**Hand-off hints.** A process B is a **hint** for a follow-up of a process A (C4V-VS-004, info,
at A's process, with B and the data as params) when all of these hold:

1. a step of A writes transaction data that a step of B reads, and A is not B (a step that writes
   a header writes its lines, §14; master data makes no hint);
2. A and B sit on a common value stream, and on that stream B's stage is not before A's;
3. neither has the `category` `management` or `support` (a process without category counts as
   core);
4. B is not reachable from A along `triggers`, directly or through other processes, and A is not
   reachable from B;
5. A does not decline B with `notTriggers`;
6. neither calls the other: no step of A `calls` B and no step of B `calls` A (spec 1.5, direct
   calls only).

A's department answers a hint in its own process, with `triggers` (B follows) or `notTriggers`
(it does not). A call answers it too (spec 1.5): the one process then runs inside a step of the
other and is no follow-up. A process reports at most 64 hints, the first by B's key.

**Adoption.** The findings about placement and hints need a value stream: C4V-VS-004, C4V-VS-005
(info: a stage no process is placed on, at the stage) and C4V-VS-006 (info: a core process, or
one without category, placed on no value stream, at the process, unless an active process placed
on a stage calls it, spec 1.5) are reported only once the workspace declares at least one
`valueStream`. A workspace without one gets no new finding.

### Value stream targets (spec 1.4)

A value stream can state its **target** („Zielbild“): the systems or system categories its steps
should run in, those they should not, and guidelines in plain words. The target is direction, not
a rule: a step that misses it is an info (C4V-VS-010) and a miss in the maturity score's
„Zielbild“ dimension, never a warning or an error. Like the value stream it is IT's, in the
catalog; a scenario (Soll) can tighten it.

```c4v
// catalog/value-streams.c4v
valueStream maschinenauftrag "Maschinenauftrag" {
  expects category erp, crm
  avoids category spreadsheet, office
  guideline "Kundendaten werden nur im CRM gepflegt, Aufträge nur im ERP."

  stage angebot "Angebot" { expects category crm }
  stage auftrag "Auftrag" { expects system erp }
  stage versand "Versand"
}
```

- **`expects category <category>, …`** and **`expects system <system>, …`**, inside a
  `valueStream` or a `stage`: the steps there should run in one of these systems or in a system
  of one of these categories (a system's `category`, §7). Both forms may be combined; repeated
  lines add up, an entry written twice counts once.
- **`avoids category <category>, …`** and **`avoids system <system>, …`**: the steps there should
  not run in these systems or categories.
- **`guideline "<text>"`** (also a `"""` text block), repeatable: for readers and the AI only,
  never measured.
- **Scoping.** A system is referenced by its id, as everywhere (§4); it must be a `system` (a
  module, a container or an actor is C4V-REF-002, an unknown name C4V-REF-001). A category is a
  value of the open set of §7: any identifier, and one close to a known category but not one
  (`scda`) is the info C4V-VAL-002, as for a system's `category`.
- **Inheritance.** A stage's `expects` (categories and systems together) **replaces** its stream's
  for that stage; a stage without `expects` has its stream's. `avoids` and the guidelines **add
  up**: the stream's, then the stage's. A stage's target is thus its own `expects` or its
  stream's, and the `avoids` of both. A value stream **states a target** when it or one of its
  stages has an `expects` or `avoids` line; guidelines alone state none.
- **How a step fits.** Only steps with a `system` count; a module counts as its system. A step
  misses its stage's target when its system, or the system's category, is avoided (avoided wins
  over expected), or when the stage expects anything and the system is neither expected nor of
  an expected category. A stage that only avoids accepts every other system.
- **C4V-VS-010** (info, at the process): a step of an active process placed on a stage misses
  that stage's target. One finding per step and system, for the first stage (in the value
  streams' order, §13) it misses; its params name the stage, the system and, as `targets`, the
  expected categories and systems (`targetMiss` `outside`) or the avoided system or category it
  matches (`targetMiss` `avoided`). A value stream that states no target gets none, so a
  workspace keeps exactly its findings until it adopts targets.
- **The maturity score** (the value stream assessment) adds the dimension „Zielbild“ (target fit)
  when the stream states a target: the share of the steps with a system, on the stages with a
  target, that run in an expected system or category; a step on an avoided system or category,
  or on a `local` system, misses. Without a target the score keeps its six dimensions and weights
  ([value streams guide](../model/value-streams.md)).
- **Merge.** The statements belong to their value stream or stage; value streams are catalog
  declarations without contributions (§14 step 9), so a target is stated in one place. Only in
  catalog files, never in a department, never `local`; a target statement elsewhere is
  C4V-SYN-001.

### Archived processes (spec 1.3)

A process the department no longer runs can be **archived** instead of deleted: it keeps its
files and its history, leaves the everyday views and can be restored. A process is archived when
its `lifecycle` (§5) is `end_of_life`; restoring it removes the key or sets another value. There
is no keyword of its own ([ADR-0009](../adr/0009-first-class-domain-concepts.md) update
2026-12-06).

```c4v
process reklamation_fax "Reklamation per Fax" {
  properties {
    lifecycle "end_of_life"
    lifecycle_until "2026-06-30"
  }
  step erfassen "Fax erfassen" { manual }
}
```

- `planned`, `active` and `phase_out` mean on a process what they mean on a system; such a
  process stays in every view. `lifecycle_until` is the date the current phase ends.
- An archived process leaves the process list, the process map, the process page's „Vorher /
  Nachher“ of other processes and the step × system matrix. It is placed on no stage and is no
  follow-up, predecessor, decline or hint of another process (§14 step 9), and it gets no
  value-stream finding (C4V-VS-002 to C4V-VS-007) and no Medienbruch (C4V-PR-003). The systems of
  its steps are not in use through it (C4V-SYS-002, C4V-VAL-007, C4V-VAL-008; §5). Its own
  checks of the BPMN file and the references stay (C4V-PR-001, C4V-PR-002, C4V-REF-001, …).
- It stays in search, the editor, its own page and the diff.
- An active process that names an archived one in `triggers` is C4V-VS-009 (warning, at the
  active process, once per archived process): the hand-off ends there. `notTriggers` naming an
  archived process is no finding; it declines nothing.
- An active process with a step that `calls` an archived one is C4V-PR-011 (warning, at the active
  process, once per archived process, spec 1.5). An archived process's own `calls` count for
  nothing: no loop, no „Genutzt von“ and no effect on a hint or on C4V-VS-006.
- A document that describes an archived process is C4V-DOC-003 (warning, at the document, spec 1.6); its
  `describes` line stays. An archived process gets no C4V-DOC-006.
- A workspace that declares its own `propertyScale lifecycle` (§5) archives the processes whose
  value is written exactly `end_of_life`.

### Review status (spec 1.3)

How far a process's **modelling** has got is its review status, the well-known property
`review_status` (§5): `draft` (Entwurf), `in_review` (In Abstimmung), `approved` (Abgestimmt) or
`rework` (Überarbeitung nötig). It says nothing about whether the process runs; that is its
`lifecycle`. There is no keyword of its own
([ADR-0009](../adr/0009-first-class-domain-concepts.md) update 2026-12-12).

```c4v
process angebot_erstellen "Angebot erstellen" {
  category core
  properties { review_status "approved" }
}
```

- A process without the key has no status („ohne Status“); it is never treated as approved.
- Another value is C4V-VAL-006 (warning, at the value), as for `lifecycle`; a `propertyScale
  review_status` (§5) replaces the four values with the company's own words.
- The status changes no finding and no view's content. The process page and the process list
  show it, the process map can colour its cards by it, and the diff shows a change as one line.
- Who set it and when is not in the model: the app's log and the git history answer it
  ([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)). An archived process keeps
  its status as written; the app sets none on it.

### Linked processes (spec 1.5)

A step that is described in full by a process of its own names it with `calls`: that process runs
**inside** this step, then this process continues. `triggers` says something else, that a process
starts **after** this one ([ADR-0048](../adr/0048-a-step-calls-a-process.md)).

```c4v
process wareneingang_buchen "Wareneingang buchen" {
  step pruefen "Ware prüfen lassen" {
    system wms
    reads pruefbefund
    via qms_wms
    role lager
    calls ware_pruefen
  }
}
```

- **`calls <process>`** inside a `step` names one process by its global id, of the own department
  or another one (a read-only reference, as with `triggers`). It works with and without a BPMN
  file, on any flow node. A further `calls` in the same step is C4V-SYN-002, and the first counts
  (§5); an unknown name is C4V-REF-001, another kind of element C4V-REF-002.
- **Used by** („Genutzt von“) is derived: the steps of other, active processes that call a
  process.
  There is no statement for it.
- **The step keeps its own links.** Its `system`, `reads`, `writes`, `via` and `role` say what it
  hands over and needs back, and they are checked as for every step. Adding `calls` changes neither
  the Medienbrüche nor the coverage nor the step-based criteria of the maturity score; a step that
  holds only `calls` counts as mapped, as any step does.
- **Not followed.** Data is not followed into the called process: nothing checks that it writes
  what the calling step reads, and a Medienbruch between the two processes is not found.
- **Hints.** A call answers the hand-off hint C4V-VS-004 between the two processes in either
  direction, but makes neither a follow-up of the other. The called process inherits no stage;
  C4V-VS-006 stays silent for a process that an active process with a stage calls. Both look at
  direct calls only. From spec 1.6 a direct call also answers C4V-DOC-006, when the called process has a
  work instruction ([Documents](#documents-spec-16)). A call ends no other finding.
- **The maturity score** follows the two: an answered hint is no open hand-off (and no follow-up),
  and a process without C4V-VS-006 because of a call is not counted among the core processes to
  place. A called process that names a stage of its own still needs its predecessor there (except on
  the first stage with a process) and its follow-up (except on the last), and a call is neither;
  normally it names no stage, because it runs inside its caller's.
- **C4V-PR-010** (warning, at each active process on the loop): a process calls itself, directly or
  through other processes.
- **C4V-PR-011** (warning, at the caller, once per archived process): an active process calls an
  archived one.
- **Removing** a called process leaves C4V-REF-001 at its callers; **archiving** it leaves
  C4V-PR-011.
- **Drawing.** A BPMN call activity is only a way to draw the step. `calledElement` in a `.bpmn`
  file is not read as a link; it is kept while the step is drawn as a call activity
  ([ADR-0025](../adr/0025-bpmn-modeler-saves.md#update-2026-12-23)).

**How deep to go.** Give a step a process of its own when it has another owner, is used in more than
one place, or makes the diagram hard to read. Stop where one role finishes the step in one go in one
system. The click-by-click work instruction is a document at that step (spec 1.6, below), in C4visual or
linked from there.

### Documents (spec 1.6)

A **document** says how a step is done or how it is tested, or helps with a system. Its text is a Markdown
file in the workspace, or it stays in another system and is linked
([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)).

```c4v
// departments/einkauf/einkauf.c4v
department einkauf "Einkauf" {
  document bestellung_anlegen "Bestellung im ERP anlegen" {
    kind work_instruction
    file "anleitungen/bestellung-anlegen.md"
    describes p2p step "bestellen"
  }
  document bestellung_testen "Testfall: Bestellung mit Rahmenvertrag" {
    kind test_case
    file "testfaelle/bestellung-rahmenvertrag.md"
    describes p2p
  }
  document reklamation "Reklamation an Lieferanten" {
    kind work_instruction
    url "https://dms.example/a/4711"
  }
}
```

```c4v
// catalog/dokumente.c4v
document erp_fehler "Bekannte Fehler im ERP" {
  kind system_guide
  file "anleitungen/erp-fehler.md"
  describes erp
  describes interface erp_mes_fa
}
```

- **`document <id> "<name>" { … }`** stands in a department block, in any file of the department, or at the
  top level of a catalog file. The department owns its documents, IT those of the catalog. There is no
  `local document`. A document may carry the common attributes (§5).
- **`kind`** is required: a document without it is C4V-SYN-001, at the document. Its closed set depends on
  the place. A value that does not fit is C4V-VAL-001 only, not a missing one as well. Either way the
  document stays in the model without a kind and answers no C4V-DOC-006.

  | Value | Where | Meaning |
  |---|---|---|
  | `work_instruction` | department | How a step or a process is done (Arbeitsanweisung) |
  | `test_case` | department | How a step or a process is tested, for example after a change (Testfall) |
  | `system_guide` | catalog | How something is set up in a system, known errors and what helps (Systemanleitung) |

- **`file "<path>.md"`** names the text, relative to the declaring `.c4v` file as `bpmn` is. The file lies
  below the department's own folder, for a document of the catalog below `catalog/`. A path that names no
  such file is C4V-DOC-001 (error). When a file there differs in upper and lower case only, the message
  names it: Windows and macOS do not notice the difference, git does. Several documents may name one file.
- **`url "<address>"`** instead of `file` links a text that stays in another system (§5). A document with
  neither or with both is C4V-DOC-001.
- **`describes`** says what the document belongs to. It is repeatable with one target per line; the same
  target written twice counts once. Without a line, the document belongs to the department as a whole, in
  the catalog to the systems as a whole.

  | Form | Where | Names |
  |---|---|---|
  | `describes <process>` | department | A whole process |
  | `describes <process> step "<step id>"` | department | One step of it, by its id in quotes |
  | `describes <system>` | catalog | A system or a module |
  | `describes interface <interface>` | catalog | An interface. A system and an interface may share an id (§4), so the word says which is meant |

  Another kind of element is C4V-REF-002, and so is a `local` system, module or interface: it can be
  described once it is in the catalog. A form in the wrong place is C4V-REF-002 too, at the reference, also
  when the element exists: `describes interface …` in a department, `describes … step …` in the catalog. A
  name that resolves to nothing is C4V-REF-001 only.
- **Only the own department's processes.** A process of another department is C4V-REF-001. A step that
  another department describes in full `calls` that department's process, and the document stands there.
- **Which steps there are.** The steps of the `.c4v` file and the **drawn tasks** of the BPMN file, also
  without a `step`: tasks of every kind, call activities and collapsed sub-processes, as the coverage
  (C4V-PR-004) counts them. An event, a gateway or an expanded sub-process counts only with a `step`. A
  `describes` line that names no such step is C4V-DOC-004 (warning). While the BPMN file a process names is
  missing or cannot be read, its tasks are unknown and nothing is reported. A process without `bpmn` has
  the steps of the `.c4v` file only.
- **The text** is a closed subset of Markdown: headings, paragraphs, bold and italic, lists, task lists,
  tables, quotes, code, links and pictures. Raw HTML is shown as text. A picture is named by the hash of
  its content, `![Bestellmaske](picture:<64 hexadecimal digits>)`; the app stores it outside git. The
  Markdown file has no front matter: what the document is and what it belongs to stands in the `.c4v` file.
- **A test case** has three sections: starting state, test data, and a table of steps with the expected
  result of each. The app offers them as a template and says when the table is missing. That is no
  diagnostic, because a compile never reads the text.
- **Approval is not in the language.** The version on `main` is the published one. The app records who
  approved a text or took it over, and for which state of its step. For a document with `url` the other
  system says it.
- **C4V-DOC-006** (warning, at the process): a process that is not archived and is placed on a stage has no
  work instruction. It is reported once per process, whatever its `category`, and names the process and its
  first stage in the order of the value streams. A `work_instruction` for the process or one of its steps
  answers it, also with `url`, and so does one of a process that a step `calls`. A `test_case` does not.
  A document with a finding of its own, such as a missing file or a step that is gone, still answers: one
  mistake gives one finding. Processes outside the value streams get no such finding, and the maturity score
  does not change.
- **Which departments get C4V-DOC-006** (spec 1.7): the one that owns the process decides. By default it gets
  the finding once it has **a work instruction of its own**: a document it declares with the `kind`
  `work_instruction`, with `file` or `url`. It counts whatever it describes, also without `describes`, for an
  archived process or with a finding of its own. A `test_case` does not count, nor does a document of the
  catalog or of another department. An instruction of a process that a step `calls` answers the calling
  process and does not count for its department. The settings can say `always` or `never` instead, for the
  company or for one department
  ([§3](#warnings-about-missing-work-instructions-spec-17)). So the first work instruction of a department
  can bring the finding to its other processes on value streams.
- **C4V-DOC-003** (warning, at the document, once per process): it describes an archived process, or a step
  of one.
- **Removing** a described process or step in a form or in the process editor removes its `describes` line
  in the same save. A step is gone only when neither the `.c4v` file nor the drawing has it: a task that
  stays in the drawing keeps its line. When it was the document's last line, the person decides whether the
  document stays for the department. The interview and „Prozess löschen“ in the text editor and VS Code
  cannot ask: there it stays.
- **Merging versions.** A text changed on both sides is never merged line by line: one of the two whole
  texts is chosen, as for a `.bpmn` file.

## 14. Merge semantics

1. **Collect** all files of a ref and classify them by folder (§3).
2. **Parse and link** every `.c4v` file in one shared index, so cross-file references resolve.
3. **Build** a partial model per file. Each element records its provenance: file, range, owning
   department or catalog, and `local` flag.
   - **Provenance:** the range is the declaration's text; a `local` declaration's range starts at
     the `local` keyword. The owning department is the folder's (`departments/<id>/`, also for a
     block whose id differs, C4V-FILE-001); a file outside the department folders has none, unless
     the declaration is inside a `department` block. `local` marks a `local` declaration and its
     parts; roles, processes, measures, reports and documents are not local. Steps, lanes and relationships carry the
     provenance of their element at their own range.
   - **Repeated statements** (§5): a single-valued statement takes the first one written in the
     block (the others are C4V-SYN-002); list statements concatenate in the order written,
     duplicates kept; every `leading` is kept (C4V-MD-002); a repeated `properties` key keeps its
     first value.
   - **Unresolved references** (C4V-REF-001/002) stay in the model as dangling keys: the text as
     written, in the namespace of the position (`owner itt` → `org:itt`, `uses einkaeufer` →
     `element:einkaeufer`; a step's or lane's `role` → `role:<text>`; a step's
     `calls` → `process:<text>`; a field's `unit` → `field:<object>.<text>`, the
     key the field would have in its record, spec 1.1). No element has such a key,
     so rules skip it and the typo is reported once, as REF-001/002 (no C4V-MD-001 for
     `leading plmm`, no C4V-SYS-001 for `owner itt`). A document's `describes` (spec 1.6) is the exception:
     its text can be the key of an element that exists, so step 11 says what holds.
   - **Values and defaults:** a value outside a closed set (C4V-VAL-001) is dropped, and a
     default applies where one exists (`level`, §7 and §11; a `local` element's `owner`, §5).
     After a syntax error (§2), a declaration without a
     valid identifier is left out with everything in it, and a missing display name falls back to
     the id. An identifier that error recovery made up counts as none, so the declaration, step,
     lane or `propertyScale` is left out and its id is not checked (no C4V-ID-002, C4V-ID-003,
     C4V-FILE-001 or C4V-FILE-002 about it): one that an unknown character cuts out of a word (`st`
     of `stück`, `men` of `menü`, `a` of `a-b`, `mes` of `§mes`), and one the parser reached by
     skipping a token (`fast` of `system 2fast`; the id of the next line's declaration after a
     lone `system`). Unknown characters that are no letter or digit and end the word (`crm;`,
     `mes“`) leave the id the author's: the declaration stays and references to it resolve. The
     syntax error is the one finding about the declaration; a finding about a statement inside it
     (a second `owner`, an unknown reference) stays, without a target element. No rule reports an element
     the author never wrote.
4. **Merge** = union of all elements. Two declarations with the same key are an error
   (C4V-ID-001). There is no implicit merging of declarations; only department blocks have
   contributions. The catalog's `propertyScale`s are merged by property, the first one counting
   (C4V-VAL-004 for the others), and every property value that counts is checked against its
   property's scale (C4V-VAL-003, §5) or, for a well-known property without a scale, against
   what its key holds (C4V-VAL-005, C4V-VAL-006, §5).
5. **Local elements** keep department-scoped keys (`element:einkauf.lieferantenbewertung`) and the
   review status `local`.
6. **Promote** (review action, operation `promoteLocal`): move the declaration with its parts and
   comments (the comment lines directly above it, a trailing comment on its last line) into a
   catalog file, without `local` and re-indented for the top level. The file is the one
   chosen, else the catalog file that declares the most elements of the kind (systems;
   interfaces; `masterData` and `transactionData`), else `catalog/systems.c4v`,
   `catalog/interfaces.c4v` or `catalog/masterdata.c4v`; a missing file is created. In the file
   it goes beside its id neighbour among the declarations of its keyword: after the one with the
   greatest smaller id, else before the one with the smallest id (ids compare by code units; the
   file's other lines keep their order), and at the end of a file that has none. The id stays,
   unless another one is chosen because the catalog has it already. A system, interface or
   `masterData` without `owner` gets `owner <department>`, the owner it had by default (§5),
   where the catalog writes it: after the last of a system's `description`, `category` and
   `vendor` (an interface's `description`, `protocol`, `format`, `trigger`, `middleware` and
   `carries`; a `masterData`'s `description` and `key`), else as the first statement. The
   key becomes `element:lieferantenbewertung` and its parts' keys follow
   (`data:einkauf.liste.kopf` → `data:liste.kopf`); they are renamed for the change's findings and
   history, and the element's own findings are matched across the move (ADR-0021), so a promote
   changes nothing but the keys and the review status (C4V-LOC-001 goes).
   Bare references in the department keep their text and resolve to the catalog element; every
   other reference gets the shortest text that resolves to it at its place (§4), so
   `einkauf.lieferantenbewertung` in another department or in the catalog becomes
   `lieferantenbewertung`; a field path's start in the header form whose line is the local keeps
   its header (`vertrieb.zeile.besuch` becomes `zeile.besuch`). A reference of a kind its position
   does not accept (C4V-REF-002) that names the local or a part follows in the same way (another department's `uses einkauf.liste`,
   a local `masterData`, becomes `uses liste`) and stays C4V-REF-002. The promote is refused if
   the new id is taken (a catalog element of the
   namespace, or a department for a top-level element or data object, C4V-ID-003), if the declaration refers to
   another department-scoped element, also by a reference of the wrong kind (a catalog element
   must not depend on a local one: promote
   that one first), if a department-local id hides the catalog element at a reference (for a
   reference of the wrong kind: if an element its position accepts has the new path), or if the
   local is declared more than once (C4V-ID-001: remove the other copies first, for promote and
   map alike).
7. **Map** (review action, operation `mapLocal`): rewrite all references to the local element so
   they point to an existing catalog element of the same kind (a local system to a catalog
   system, a local interface to a catalog interface, local `masterData` to catalog `masterData`,
   local `transactionData` to catalog `transactionData`), then delete the local declaration with
   its parts and the comments directly above it. The local's fields (of a `masterData` or
   `transactionData`) are carried first: a field goes to the target's field of the same id; one
   the target lacks moves into the target's group of the same id, or into a target without
   groups, after the holder's last field; one without such a place goes with the local. A
   reference to a carried field by its id within a record (a line's `unit`, a `->` hop) keeps its
   text; one by its object's path (a measure's `from`, a field path's start, a column's `maps`)
   gets the target's field (`from liste.lieferant` becomes `from bestellung.lieferant`), and a
   field path's start in the header form keeps its line (`zeile.liste` becomes
   `zeile.bestellung`); one whose line is the local gets the catalog element as its line and
   keeps the header (`zeile.besuch` becomes `position.besuch`). Each other reference gets the shortest text that
   resolves to the catalog element at its place once the local is gone (§4), so a local `dms`
   that hid the catalog's `dms` leaves its bare references unchanged. A list that would then name
   the catalog element twice keeps it once (`uses erp.einkauf, dms, lieferantenbewertung` →
   `uses erp.einkauf, dms`). A reference of a kind its position does not accept (C4V-REF-002)
   that names the local gets the catalog element's text in the same way (`uses liste`, a local
   `masterData`, becomes `uses kunde`) and stays C4V-REF-002. The key is renamed `local → target` for the change's findings and
   history, and so is the key of every carried field (`field:einkauf.liste.nr` →
   `field:kunde.nr`). The map is refused if a part of the local (a module, container, component,
   attribute group, or a field the map does not carry) is referenced from outside it, also by a reference of the wrong kind, if a
   field that only moves into the target is named by its object's path (it is not declared there
   before the map), if a field id that a hop or a `unit` looks up through the headers would then
   name another field (the target's header has a field of that id), if a field path's start
   names the header through the local as its line and the catalog element's `partOf` names
   another header or none, or it has a field of the header's id, if a
   department-local id hides the catalog
   element at a reference (for a reference of the wrong kind: if an element its position accepts
   has the catalog element's path), or if the local is declared more than once (C4V-ID-001). Whether the catalog element fits every position (C4V-REF-002) is left
   to the "no new errors" check of the change.
8. **Derived relations:** department usage (own + roles), system usage per department, process
   participation (lanes and step roles), capability coverage, master-data lineage, and the
   **derived business model** (spec 1.1, [ADR-0040](../adr/0040-business-data-model.md) §7):
   - **Facts** are transaction data with fields of their own: the grain (its key fields plus its
     headers'), the degenerate dimensions (key fields without `references` that are no date and no org
     dimension, the headers' included), header and lines, snapshot, origin (a line's header's when it has none),
     the steps that write it (a step writing a header writes its lines) and the measures over it.
   - **Dimensions** are the master data and the org dimensions (`type site`, `type legalEntity`)
     a fact reaches many-to-one, through its fields and its headers' (never its lines') and on
     through the fields of each master data a field references; each reach is a **role**, its
     field path. A dimension is **conformed** when two facts reach it (a header and its line count as two) and its key group is
     available (led, consumed or received) in each fact's origin system; org dimensions are
     conformed by construction. Its hierarchy levels are the references out of it (its own object:
     a parent-child hierarchy) and, above a site, legal entity and company. A reference to
     transaction data is a **related fact**, never a dimension; the date fields of a fact and its
     headers are its time roles.
   - **Bus matrix:** facts × dimensions with their roles. **Additivity** per measure: `sum` and
     `count` additive, semi-additive with `overTime last`, `first` or `average`; `average`,
     `distinct`, `min`, `max` and every `formula` non-additive (ADR-0040 §6).
   - **Origin of a KPI** ("Woher kommt die Zahl?"): its field, the field's group and leading
     system (master data) or the fact's origin (transaction data), the steps that write the data
     and the reports that show the KPI. **Coverage:** KPIs with a definition, linked to data, with
     a time field (a formula: when all its operands have one); fields per fact.
   - **Physical layer** (spec 1.2, [ADR-0042](../adr/0042-physical-sources-and-dwh.md) §2, §7,
     §8): **storage** per object, attribute group and field: a column stores the field its
     `maps` ends at in its canonical form, a table stores what it `holds` (an object its key
     group) and the groups of the fields its columns map; the tables of the system that leads the
     group (master data) or creates the records (transaction data: its origin, else its header's)
     come first, systems compared at system level (a schema's container is its system). A column
     with `references` maps the role its key stands for: it is **never storage and never
     lineage**. **Table lineage** follows `loadsFrom` only, read transitively. **Column
     lineage:** a DWH column is loaded from the non-`references` columns that store the same
     field in the nearest tables its table loads from (a chain of loads is no ambiguity),
     preferring a column with the same mapping identity (two roles that end at one field stay
     apart), then the tables of the leading system, then of the origin system, then a table
     whose `holds` names the field's object or group; two or more left are
     ambiguous (C4V-SRC-016). The **origin of a KPI** goes on to the column: its field's source
     columns (of source tables, the leading system's first) and DWH columns, and the source and
     DWH tables that store its data. **Coverage:** KPIs reaching a source column (a record
     count: a source table storing its data; a formula: all its operands), facts with a fact
     table and dimensions with a dimension table.
   - **Join paths** (spec 1.2, [ADR-0042](../adr/0042-physical-sources-and-dwh.md) §3–§6): per
     fact × role and per table that holds the fact, the join to each table of the same system and
     layer (source tables join source tables, DWH tables DWH tables) that holds the role's
     dimension. An explicit `references` wins, without a validity condition; else the
     business-key pairs over every key field of the dimension (composite keys), the org code
     (`holds site | legalEntity`) or the date column (`kind date`); a role starting at a header
     field goes through the header's table on the header's key fields, a role of several hops
     through the previous hop's table. A missing pair is reported as not derivable, never
     guessed. Joins by business key or org code get the validity condition
     `f.d >= d.FROM AND (d.TO IS NULL OR f.d < d.TO)` from the fact date (the date-typed,
     non-`references` column mapping the time of the fact's measures; without a measure the
     table's only such column; measures with different time fields: not derivable), or
     `history current` against the dialect's true literal (`1` on SQL Server, Oracle and DB2,
     `TRUE` elsewhere). The `ON …` text exists only with a dialect, its names quoted only where
     the dialect's folded case needs it; without one the structured pairs only. MCP reads the
     physical layer through `find_source` (storage and lineage of a field) and `get_join_path`
     (the join paths of a fact), and `explain_measure`, `get_fact`, `get_data_object` and
     `get_element` carry it too ([ADR-0013](../adr/0013-mcp-server-and-ai-assistance.md), update
     2026-11-29).
   A role path follows at most 6 fields and a fact gets at most 500 roles, the join paths are capped (64 tables per fact, 16 paths per table and role, 10,000 paths) and a fact's header joins reach at most 6 headers (10,000 header joins), so a hostile file
   cannot make the walk slow. At most 1,000 tables of a schema and 1,024 columns of a
   table are read (the first by key), and a lineage walk follows at most 16 loads and visits at
   most 256 tables or columns. Joins are derived for at most 64 tables of a fact, 16 paths per
   table and role, and 10,000 paths in all.
   - **What depends on a system** (spec 1.2): the reports whose tool it is,
     the KPIs whose data it creates (the origin) or leads (the attribute group) or whose DWH
     tables or columns it holds (a formula through its operands), the process steps on it, the
     roles performing them (a step's `role`, else its BPMN lane's performer), the interfaces
     bringing data into it (as target, as source of a bidirectional one, as middleware), the DWH
     tables on it or loading from its tables, and the reports on a `local` tool an interface
     feeds from it (their sources a caveat: a local tool has no schema). Compared with a
     scenario (same keys, ADR-0004), each is **stays**, **moved** („im Szenario umgezogen“: it
     no longer depends on the system; a gone DWH table or interface also when the scenario
     replaces it, a table by the same `dbt` name or the same role and `holds`, an interface by the
     same source system carrying some of the same data; only an element new in the scenario
     replaces) or **removed**. The reports on a
     platform with a valid `contract_end` are counted, and how many a scenario moves.
   A role path follows at most 6 fields and a fact gets at most 500 roles, so a hostile file
   cannot make the walk slow. At most 1,000 tables of a schema and 1,024 columns of a
   table are read (the first by key), and a lineage walk follows at most 16 loads and visits at
   most 256 tables or columns. A KPI's walk through its formula operands visits at most 64
   measures, and a gone table or interface lists at most 64 replacements.
9. **Process hand-offs** (spec 1.3, [ADR-0043](../adr/0043-value-streams-and-process-hand-offs.md)):
   value streams have no contributions (one declaration each, as every catalog element), and
   their stages keep the written order. Their targets (spec 1.4) are their own and their stages'
   `expects`, `avoids` and `guideline` lines, each list in written order with each entry once;
   a stage's target is derived from its stream's as §13 says. Per process the model derives its **place** on each value
   stream (the first `stage` of that stream, C4V-VS-002 for the others), its **follow-ups** (the
   `triggers` targets in written order, each once, without itself, a target it also declines
   included: C4V-VS-007), its **predecessors** (every process whose follow-ups name it, by key)
   and its **declined** processes (`notTriggers` minus its follow-ups and itself). The **hints**
   of §13 follow from these, the direct calls between the two processes (step 10) and the steps'
   `reads` and `writes`: the reachability along
   `triggers` is computed once per process, the hints are sorted by A's and then B's key, and a
   process keeps at most 64. Unresolved `stage`, `triggers` and `notTriggers` references stay
   dangling keys (step 3) and place or relate nothing. An archived process (§13) is left out:
   it has no place, follow-up, predecessor, decline or hint, and no process relates to it. The process map, „Vorher / Nachher“, MCP
   and the exports read these relations; none of them is declared twice.
10. **Linked processes** (spec 1.5, [ADR-0048](../adr/0048-a-step-calls-a-process.md)): a step
    keeps the first `calls` of its block. Per process the model derives **used by**: every step of
    another, active process that calls it, by the calling process's key, then the step's id; an archived
    process that is still called has its callers too. The loops of C4V-PR-010 follow the calls of
    active processes to active processes, each pair once. Calls are no edges of the reachability
    along `triggers`.
11. **Documents** (spec 1.6, [ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)): a
    document keeps its `kind`, the path of its `file` with the content id of that file, or its `url`, and
    its `describes` targets in written order, each once. A changed text thus shows as a changed document in
    a comparison. Per process and step, and per system, module and interface, the model derives the
    documents that describe it, by the document's key. A target relates the document only when `describes`
    accepts it at that place (§16). Every other one, such as a process of another department or a `local`
    system, stays in the model as written but relates nothing: it answers no C4V-DOC-006 and gets no
    C4V-DOC-003 or C4V-DOC-004. The document still counts as one with a `describes` line, and a work
    instruction still counts as one of the department that declares it (spec 1.7, §13).

## 15. Diagnostics

Every diagnostic has a stable code, severity, params and source range. Messages are localized in
`packages/i18n` (`diagnostics.<code>`). The audience mode decides how findings are shown: Key user mode opens
on the own department, Expert mode adds the code and the source, Management mode shows the messages alone.

The `cycle` of C4V-ORG-001, C4V-MD-007, C4V-KPI-005, C4V-PR-010 and C4V-SRC-006 holds at most 64
keys: a cycle of up to 64 keys (from the element back to it) is given whole, a longer one by its
first 64 keys. A cut path does not end with the element (or is the element alone); the message shows
it with a final ellipsis (`a → b → c → …`, in German and English alike). For C4V-KPI-005, C4V-PR-010
and C4V-SRC-006 it is the element itself twice when the element names itself, else its shortest cycle
(of several, the first in key order) when that has up to 64 keys and the search for it stays within
a fixed number of steps, else the keys every cycle through the element starts with (as long as each has only one next key
on the cycle; at least the element itself). The path is an explanation: a change compares these
findings by code and element, never by the path, so fixing one cycle or renaming a member leaves
the findings of the other elements on a cycle as they are.

**The Markdown files are an input of the compile** (spec 1.6, §3): their names, their content ids and which
of them cannot be read. A caller that does not know them, such as a plan of a single department, gets no
C4V-DOC-002 and no C4V-DOC-005, and C4V-DOC-001 only for what the `.c4v` file shows by itself.

| Code | Severity | Rule |
|---|---|---|
| C4V-SYN-001 | error | Syntax error (also an unclosed string or block comment, a `document` without `kind`, spec 1.6, and an unfinished statement that took a soft keyword of the next line for its identifier, §2) |
| C4V-SYN-002 | warning | Single-valued statement written again in the same block (a second `owner`, `category`, …); only the first takes effect (§5) |
| C4V-SYN-003 | error | Unknown character outside strings and comments (`ü`, `§`, `;`, a typographic quote); for letters inside a word, suggests the transliterated id (`stückliste` → `stueckliste`, §2) |
| C4V-SYN-004 | error | Keyword written where only an identifier fits, on the line of the token before it: a declaration's id, a reference, a value, a `properties` key (`masterData vendor "…"`, §2) |
| C4V-SYN-005 | error | Block nested more than 32 levels deep; the file is read up to that block (§2) |
| C4V-SYN-006 | error | File the parser cannot read (it ran out of stack; a guard that no known file reaches); it counts as empty (§2) |
| C4V-SYN-007 | error | Parentheses of a `formula` nested more than 32 levels deep; the file is read up to that parenthesis (§2, spec 1.1) |
| C4V-REF-001 | error | Unknown reference (with "did you mean …?" suggestion) |
| C4V-REF-002 | error | Reference to the wrong kind of element (e.g. `leading` must point to a system or module) |
| C4V-REF-003 | error | Relationship (`->`) endpoint is a part of another system (§7); integration between systems is an `interface` (with "did you mean …?" suggestion when the own system has a part of that id) |
| C4V-ID-001 | error | Duplicate identifier in a namespace |
| C4V-ID-002 | info | Identifier does not follow the `lower_snake_case` convention (BPMN ids exempt: lanes, steps of processes with `bpmn`, steps written as strings) |
| C4V-ID-003 | error | Department id equals a top-level element id or a master data or transaction data id |
| C4V-FILE-001 | error | Department block id does not match its folder `departments/<id>/` |
| C4V-FILE-002 | error | Element declared in the wrong place (catalog kind in a department without `local`, or `department` in the catalog) |
| C4V-FILE-003 | error | Department declared more than once, or only contributed and never declared |
| C4V-FILE-004 | error | Department contribution sets an attribute reserved for its declaration |
| C4V-FILE-005 | error | `c4visual.json` is missing or does not set a supported `dslVersion`; the workspace is not compiled further (§3) |
| C4V-FILE-006 | warning | `.c4v` or `.bpmn` file outside the workspace layout is ignored (§3) |
| C4V-ORG-001 | error | Cycle in the `partOf` hierarchy |
| C4V-ORG-002 | error | Workspace has no `company`, or more than one |
| C4V-MD-001 | error | Attribute group has no leading system |
| C4V-MD-002 | error | Attribute group has more than one leading system |
| C4V-MD-003 | warning | A declared consumer receives no interface carrying the object or group |
| C4V-MD-004 | warning | Leading system is a local (unreviewed) element |
| C4V-MD-005 | error | Object-level `leading`/`maintainedBy` mixed with `group` blocks |
| C4V-MD-006 | error | Object-level `field` of a masterData with `group` blocks: the field belongs in a group (§8, spec 1.1) |
| C4V-MD-007 | error | Cycle in the `partOf` headers of transaction data; reported at each transaction data on the cycle (§8, spec 1.1) |
| C4V-MD-008 | info | Transaction data with fields but no key field of its own: its grain is open (§8, spec 1.1) |
| C4V-MD-009 | info | The `key "…"` label of a masterData with fields names none of its key fields (§8, spec 1.1) |
| C4V-MD-010 | info | An `attributes` entry of a masterData with fields equals the display name of one of its fields: the field describes it (§8, spec 1.1) |
| C4V-IF-001 | warning | Interface carries no data |
| C4V-IF-002 | info | Manual interface (`protocol manual`), a candidate for automation |
| C4V-IF-003 | error | Interface source and target are the same element |
| C4V-LOC-001 | warning | Local element awaiting review (shadow IT): promote or map it |
| C4V-LOC-002 | warning | Local element looks like an existing catalog element (similar name) |
| C4V-PR-001 | error | BPMN file not found |
| C4V-PR-002 | error | Step or lane refers to an id not found in the BPMN file |
| C4V-PR-003 | warning | Medienbruch: data handed over between systems without a non-manual interface, or a chain of them through intermediate systems, carrying it; a manual interface documents it and is named as a hint |
| C4V-PR-004 | info | BPMN tasks without a step mapping (coverage below 100 %) |
| C4V-PR-005 | warning | Step reads data in a system that is neither leading nor consumer of it |
| C4V-PR-006 | error | Step of a process without BPMN has no name |
| C4V-PR-007 | error | BPMN file cannot be read; the message names the reason (`invalid`: not well-formed XML, also an empty file or one without a root element; `notBpmn`: XML, but not BPMN 2.0; `doctype`: declares a `<!DOCTYPE`; `tooDeep`: elements nested more than 100 levels deep, refused before parsing; `unsupportedId`: an element id with anything but ASCII letters, digits, `_`, `-` and `.`, or starting with a digit, `-` or `.`, which the BPMN parser would leave out with everything inside it; an element id used twice is `invalid`; `unsupportedElement`: an element of the BPMN model namespace that the BPMN parser does not know or does not accept at that place, which it would leave out with everything inside it and every flow that references it, or an element whose tag name is a valid XML name with a character outside ASCII, which the parser cannot read; elements of vendor namespaces with ASCII names stay opaque); the process uses its written step order |
| C4V-PR-008 | info | BPMN file below `departments/<id>/` is not named by any process (§13) |
| C4V-PR-009 | error | Step id or lane id used more than once in one process; reported at each copy after the first (§13) |
| C4V-PR-010 | warning | A process calls itself, directly or through other processes (a step's `calls`); reported at each active process on the loop, with a shortest loop through it; an archived process's calls count for nothing (§13, spec 1.5) |
| C4V-PR-011 | warning | A step of an active process `calls` an archived one (`lifecycle` `end_of_life`); reported at the calling process, once per archived process (§5, §13, spec 1.5) |
| C4V-SYS-001 | warning | Internal system without `owner` |
| C4V-SYS-002 | info | System not used by any role, actor, department or process in use (an archived process does not count) |
| C4V-DOC-001 | error | A document without a valid text (spec 1.6): its `file` does not exist, or is no `.md` file below the document's own folder; or it has neither `file` nor `url`, or both. `textProblem` says which (`missing`, `outside`, `neither`, `both`) (§13) |
| C4V-DOC-002 | info | A Markdown file below `departments/<id>/` or `catalog/` that no document names, at the file (spec 1.6, §3) |
| C4V-DOC-003 | warning | A document describes an archived process (`lifecycle` `end_of_life`), or a step of one; once per document and process (spec 1.6, §13) |
| C4V-DOC-004 | warning | A `describes … step` line names a step that neither the `.c4v` file nor the drawing has; silent while the BPMN file the process names is missing or cannot be read (spec 1.6, §13) |
| C4V-DOC-005 | warning | A Markdown file below `departments/<id>/` or `catalog/` that cannot be read: not UTF-8, larger than 1 MiB or with a name the server refuses (`unreadable`: `encoding`, `size`, `name`); the only finding about the file (spec 1.6, §3) |
| C4V-DOC-006 | warning | A process that is not archived and is placed on a stage of a value stream has no work instruction, neither for itself nor for a step, nor does a process it calls; once per process, with its first stage (spec 1.6, §13). From spec 1.7 only where its department has a work instruction of its own, or as `workInstructionWarnings` in `c4visual.json` says (§3) |
| C4V-CAP-001 | info | Leaf capability without a supporting system or module (gap); parent capabilities aggregate their children |
| C4V-OT-001 | warning | OT element (level ≤ 2) connected directly to a level-4 system |
| C4V-KPI-001 | warning | Measure without `description`: the KPI has no agreed definition (§12, spec 1.1) |
| C4V-KPI-002 | info | Measure linked to no data: no `from` and no `formula` (§12, spec 1.1) |
| C4V-KPI-003 | error | `sum`, `average`, `min` or `max` over a field that is not `number`, `amount` or `quantity`, or over a whole transactionData or masterData (§12, spec 1.1) |
| C4V-KPI-004 | warning | A `time`, `by`, `where` or `unit` path of a measure that does not start at the measure's data or a `partOf` ancestor of it (§12, spec 1.1) |
| C4V-KPI-005 | error | Cycle in the formulas of measures: a `formula` that reaches its own measure, directly or through the formulas of its operands; reported at each measure on the cycle (§12, spec 1.1) |
| C4V-KPI-006 | warning | Measure over a periodic snapshot (`snapshot periodic`) without `overTime` (§12, spec 1.1) |
| C4V-KPI-007 | warning | Measure without `time` whose fact has no date field or more than one (§12, spec 1.1) |
| C4V-KPI-008 | warning | Two measures of different departments share a display name or alias; reported at each (§12, spec 1.1) |
| C4V-KPI-009 | warning | `sum` or `average` over a field whose unit is a field of the record (row-level), and no `by` path ends at that unit field (§12, spec 1.1) |
| C4V-KPI-010 | info | Report whose `system` is a `local` system: reporting outside the catalog, such as in Excel (§12, spec 1.1) |
| C4V-KPI-011 | warning | A field of transaction data `references` master data, and the transaction data's origin (its header's for a line without one) neither leads, consumes nor receives through an interface the attribute group holding that master data's key field; one per field and key group (§8, spec 1.1) |
| C4V-KPI-012 | warning | A report's `system` gets the records of a fact its measures are computed from (their own, and through `formula` their operands') neither through an interface nor as their origin, and no DWH fact table of the tool's system holds it (spec 1.2); one per report and fact (§12, spec 1.1) |
| C4V-KPI-013 | warning | A `where` value its field does not have: a code outside the field's code list, or anything but `true` and `false` for a `boolean` field; one per value (§12, spec 1.1) |
| C4V-KPI-014 | error | Measure with both `formula` and `from`: a formula takes its data from its operands (§12, spec 1.1) |
| C4V-KPI-015 | warning | A `where` path of a measure that ends at a field whose `type` is neither `code` nor `boolean`; a field without `type` is not checked; one per `where` line (§12, spec 1.2) |
| C4V-SRC-001 | warning | A source table (a table that is no DWH table) holds an attribute group its system neither leads, consumes nor receives through an interface (master data), or transaction data its system neither creates (its `origin`, else its header's) nor receives through an interface carrying it or its header; per group the table holds (an object its key group, plus the groups of the fields its columns map), compared at system level; a group without a leading system, transaction data without an origin and a schema without a resolving `system` are not checked; reported at the table (§8, spec 1.2) |
| C4V-SRC-002 | warning | A column's `maps` path does not start at what its table `holds` (a held object, a held group's object) or at the header of a line it holds; a table without `holds` starts nowhere (§8, spec 1.2) |
| C4V-SRC-003 | warning | A DWH table loads (`loadsFrom`, direct) an attribute group from a source table whose system neither leads it nor creates its records (transaction data: its `origin`, else its header's); per load and group both tables hold, compared at system level; an **info** instead when the system receives the group through an interface (a copy, not the leading system); a load from another DWH table is judged at that table's loads; a group without a leading system, transaction data without an origin and a schema without a resolving `system` are not checked; reported at the DWH table (§8, spec 1.2) |
| C4V-SRC-004 | warning | A dimension loads from two or more tables (`loadsFrom`, without itself) and one has no column without `references` for every key field of the master data the dimension holds (its `maps` ending at the key field in canonical form; for a single key field also a field that references the object); the missing key fields as a param; reported at the dimension (§8, spec 1.2) |
| C4V-SRC-005 | warning | A table loads (`loadsFrom`, direct) an attribute group both tables hold from a table of another system, and no interface from that system to the loading table's system carries it (its source to its target or middleware, or back over a bidirectional one; the group, its object, or for transaction data a `partOf` header: a header carries its lines; manual interfaces count); systems compared at system level; reported at the loading table (§8, spec 1.2) |
| C4V-SRC-006 | error | A cycle of two or more tables in their `loadsFrom` (a self-load is allowed); reported at each table on it, with a shortest cycle through it (§8, spec 1.2) |
| C4V-SRC-007 | info | A DWH fact table has no column (a `references` column counts) whose `maps` is a key field of the transaction data it holds or of its `partOf` headers, in canonical form: aggregated above the grain; the missing key fields as a param; reported at the table (§8, spec 1.2) |
| C4V-SRC-008 | error | Two tables of a schema, or two columns of a table, with the same physical name in the dialect's folded case (on PostgreSQL two names that differ only in case are distinct); reported at each later one (§8, spec 1.2) |
| C4V-SRC-009 | info | A field a measure uses (its `from` field, every field of its `time`, `by`, `where` and `unit` paths) has no column (without `references`, its `maps` ending at the field) in a table of the system that leads its attribute group or creates its records, though a table of that system already stores its object; compared at system level; one per measure and field, reported at the object, the measure as a param (§8, spec 1.2) |
| C4V-SRC-010 | info | A DWH fact table has no column (a `references` column counts) that maps a role of the transaction data it holds, or a part of the role's path from its start (in canonical form), so the role's dimension cannot be joined; only the shortest such roles, the role's path as a param; reported at the table (§8, spec 1.2) |
| C4V-SRC-011 | warning | A DWH fact table has no column without `references` that maps the `time` path (in canonical form) of a measure over the transaction data it holds; one per table and measure (at most 64 per table, the first by key), the measure as a param (§8, spec 1.2) |
| C4V-SRC-012 | info | A dimension (a DWH table that holds master data or an org dimension and no transaction data; not `kind date`) has a `surrogate` key and no business-key column for a part of what it holds: none without `surrogate` and `references` maps a key field of the master data it holds, or the org dimension it holds has no org code (the single column that is a `key`, not `surrogate` and maps nothing, whatever mapped key columns stand beside); reported at the table (§8, spec 1.2) |
| C4V-SRC-013 | warning | Two columns of one table map the same field (the same mapping identity: `rechnung.kunde -> nummer` is `rechnung.kunde` when `nummer` is the single key field of `kunde`); reported at the later one; a column with `references` maps a role and is never compared (§8, spec 1.2) |
| C4V-SRC-014 | error | Two `schema` blocks for the same `system`, database and schema name; reported at the later one (§8, spec 1.2) |
| C4V-SRC-015 | info | A column's `maps` path is not in its canonical form (through a line's header, or ending with a hop to the single key field of the referenced object); the canonical one as a param (§8, spec 1.2) |
| C4V-SRC-016 | warning | The column lineage of a mapped, non-`references` column of a DWH table stays ambiguous: two or more columns of the nearest tables it loads from store the field after the preference for a column with the same mapping identity, then the leading system, then the origin, then a table whose `holds` names the field's object or group; the candidate columns as a param; reported at the column (§8, spec 1.2) |
| C4V-SRC-017 | warning | A physical statement where it has no meaning, by the table's derived role: `dbt` on a source table, `landing` on a schema whose tables load (at the schema), `history` on a column of a table that is no dimension, `kind date` on a table that is no dimension, `surrogate` together with `maps`; the statement and the role as params (§8, spec 1.2) |
| C4V-SRC-018 | warning | A table's `dbt` name is no dbt node name (`[A-Za-z_][A-Za-z0-9_]*`), or an earlier table (by key) of the same system has it; reported at the table (§8, spec 1.2) |
| C4V-SRC-019 | warning | A column's `references` names a column that is no `key` column of another table of the same system (compared at system level) or of a table that loads from the column's table, or of its own table without a parent-child hierarchy (its `maps` ending at a field that references its own object); reported at the column (§8, spec 1.2) |
| C4V-SRC-020 | info | Schema without a dialect: no `dialect`, and its `system` is no container whose `technology` the alias table matches; MCP and the context pack give join pairs, no SQL text (§8, spec 1.2) |
| C4V-VAL-001 | error | Unknown value for a closed value set (asset `kind`, document `kind` (spec 1.6), process `category`, interface and report `trigger`, measure `direction`, `aggregation` and `overTime`, field `type`, transaction data `snapshot`, schema `dialect`, table `kind`, column `history`), or a `level` outside 0–4 (with "did you mean …?" suggestion) |
| C4V-VAL-002 | info | System `category` that is no known value but close to one (with "did you mean …?" suggestion); the value is kept as written, and one close to no known value or shorter than four characters (`cam`) gets no finding (§2, §7) |
| C4V-VAL-003 | warning | Property value outside the declared `propertyScale` of its property (with "did you mean …?" suggestion); the value is kept but not ranked (§5) |
| C4V-VAL-004 | warning | `propertyScale` of a property declared again; only the first (by file path, then position) counts (§5) |
| C4V-VAL-005 | warning | Well-known property whose value is no date (`YYYY-MM-DD`), whole number or number, as its key holds; the value is kept as written (§5) |
| C4V-VAL-006 | warning | Well-known property whose value is none of the key's values, without a declared `propertyScale` (with "did you mean …?" suggestion); the value is kept as written (§5) |
| C4V-VAL-007 | info | System with `lifecycle` `end_of_life` that steps of processes in use still name (§5) |
| C4V-VAL-008 | info | Date-relative, not part of a compile: `vendor_support_until` before the reference date on a system that steps of processes in use still name (§5) |
| C4V-VAL-009 | info | Date-relative, not part of a compile: the last day to give notice (`contract_end` minus `notice_period_months`) at most 90 days after the reference date, or past, until the contract ends (§5) |
| C4V-VS-001 | warning | Two stages of one value stream share a display name (compared as C4V-LOC-002 normalizes names); reported at each later stage (§13, spec 1.3) |
| C4V-VS-002 | warning | A process placed on two stages of one value stream; the first `stage` written counts, reported at the process once per further stage (§13, spec 1.3) |
| C4V-VS-003 | warning | A process that names itself in `triggers` or `notTriggers`; the entry is ignored, reported at the process (§13, spec 1.3) |
| C4V-VS-004 | info | Hand-off hint: a step of the process writes transaction data that a step of another process on a common value stream reads, at a stage not before its own, and no `triggers` or `notTriggers` says whether it hands over; neither is a management or support process, neither reaches the other along `triggers` and neither calls the other (spec 1.5); at most 64 per process, reported at the handing process (§13, spec 1.3) |
| C4V-VS-005 | info | A stage no process is placed on; only when the workspace declares a value stream (§13, spec 1.3) |
| C4V-VS-006 | info | A core process (`category core` or no category) placed on no value stream, while the workspace declares one, and called by no active process that is placed (§13, spec 1.3; calls spec 1.5) |
| C4V-VS-007 | warning | A process that names the same process in `triggers` and in `notTriggers`; `triggers` counts, reported at the process (§13, spec 1.3) |
| C4V-VS-008 | warning | A value stream without stages (§13, spec 1.3) |
| C4V-VS-009 | warning | An active process that names an archived process (`lifecycle` `end_of_life`) in `triggers`; the archived process is no follow-up, reported at the active process once per archived process (§5, §13, spec 1.3) |
| C4V-VS-010 | info | A step with a `system` of an active process placed on a stage runs in a system outside that stage's target: none of its effective `expects` (by system or by category), or one the stage or its stream `avoids`; only on a value stream that declares `expects` or `avoids`; one finding per step and system, at the process, for the first stage (in the value streams' order) it misses; `targetMiss` names which (§13, spec 1.4) |

## 16. Grammar summary (informative)

```ebnf
File            = { CatalogDecl | DepartmentBlock } ;
CatalogDecl     = Company | Actor | System | MasterData | TransactionData
                | Interface | Capability | Zone | Asset | Document | Schema | ValueStream
                | PropertyScale ;

Company         = "company" Id STRING "{" { LegalEntity | Site | Common } "}" ;
LegalEntity     = "legalEntity" Id STRING [ Block<Common> ] ;
Site            = "site" Id STRING [ Block<"city" STRING | "legalEntity" Ref | Common> ] ;
Actor           = "actor" Id STRING [ Block<Uses | Common> ] ;

System          = "system" Id STRING "{" { SystemStmt } "}" ;
SystemStmt      = "category" Value | "vendor" STRING | "owner" Ref | "level" INT
                | "sites" RefList | "supports" RefList | "external"
                | Module | Container | Relationship | Common ;
Module          = "module" Id STRING [ Block<"supports" RefList | Common> ] ;
Container       = "container" Id STRING [ Block<"technology" STRING | Component | Common> ] ;
Component       = "component" Id STRING [ Block<"technology" STRING | Common> ] ;
Relationship    = Ref "->" Ref [ STRING ] [ Block<"technology" STRING | Common> ] ;

MasterData      = "masterData" Id STRING "{" { "key" STRING | "owner" Ref | Group | Field
                | GroupStmt | Described | Common } "}" ;
Group           = "group" Id STRING [ Block<Field | GroupStmt | Common> ] ;
GroupStmt       = "leading" Ref | "maintainedBy" RefList | "consumers" RefList
                | "attributes" StringList ;
TransactionData = "transactionData" Id STRING [ Block<"origin" Ref | "grain" STRING
                | "partOf" Ref | "snapshot" Value | Field | Described
                | Common> ] ;   (* spec 1.1: grain, partOf, snapshot; snapshot: periodic *)
Field           = "field" Id STRING [ Block<"key" | "type" Value | "unit" ( STRING | Id )
                | "value" STRING [ STRING ] | "references" Ref | Described
                | Common> ] ;   (* spec 1.1; type: text | number | amount | quantity | date
                                   | datetime | boolean | code | site | legalEntity *)
Described       = "aliases" StringList | "caveat" STRING ;             (* spec 1.1 *)

Schema          = "schema" Id STRING "{" { "system" Ref | "database" STRING
                | "landing" STRING STRING | "dialect" Value | "caveat" STRING | Table
                | Common } "}" ;
                (* spec 1.2; dialect: tsql | postgres | oracle | hana | db2 | snowflake
                   | databricks | bigquery | duckdb *)
Table           = "table" Id STRING [ Block<Column | Holds | "kind" Value
                | "loadsFrom" RefList | "dbt" STRING | "caveat" STRING
                | Common> ] ;                         (* spec 1.2; kind: date *)
Holds           = "holds" ( Ref | "site" | "legalEntity" ) ;              (* spec 1.2 *)
Column          = "column" Id STRING [ Block<"key" | "datatype" STRING
                | "maps" Path | "references" Ref | "surrogate" | "history" Value
                | "caveat" STRING | Common> ] ;       (* spec 1.2; history: from | to | current *)

Interface       = "interface" Id Ref ( "->" | "<->" ) Ref STRING
                  [ Block<"protocol" Value | "format" Value | "trigger" Trigger
                  | "middleware" Ref | "carries" RefList | "owner" Ref | Common> ] ;
Trigger         = Value | "schedule" STRING ;       (* event | manual | ondemand *)

Capability      = "capability" Id STRING [ Block<Capability | Common> ] ;
ValueStream     = "valueStream" Id STRING "{" { Stage | Target | Common } "}" ;   (* spec 1.3 *)
Stage           = "stage" Id STRING [ Block<Target | Common> ] ;                 (* spec 1.3 *)
Target          = ( "expects" | "avoids" ) ( "category" Value { "," Value } | "system" RefList )
                | "guideline" ( STRING | TEXT_BLOCK ) ;                          (* spec 1.4 *)
Zone            = "zone" Id STRING [ Block<"site" Ref | "level" INT | Common> ] ;
Asset           = "asset" Id STRING [ Block<"kind" Value | "zone" Ref | "level" INT
                | "vendor" STRING | Common> ] ;

DepartmentBlock = "department" Id [ STRING ] "{" { DeptStmt } "}" ;
DeptStmt        = "partOf" Ref | "sites" RefList | Role | Uses | Local | Process | Measure
                | Report | Document | Common ;
Role            = "role" Id STRING [ Block<"count" INT | Uses | Common> ] ;
Uses            = "uses" RefList [ STRING ] ;
Local           = "local" ( System | Interface | MasterData | TransactionData ) ;
Measure         = "measure" Id STRING [ Block<"unit" ( STRING | Path ) | "direction" Value
                | "target" STRING | "aliases" StringList | "caveat" STRING
                | "question" STRING | "from" Ref | "aggregation" Value | "time" Path
                | "overTime" Value | "by" Path
                | "where" Path [ "not" ] "in" FilterValue { "," FilterValue }
                | "formula" Sum | Common> ] ;
                (* spec 1.1; direction: up | down; aggregation: sum | count | distinct
                   | average | min | max; overTime: sum | last | first | average *)
Path            = Ref { "->" Id } ;   (* spec 1.1: a field path, §12 *)
FilterValue     = STRING | Id ;       (* spec 1.1: a code, or true | false *)
Sum             = Product { ( "+" | "-" ) Product } ;   (* spec 1.1: a formula, §12 *)
Product         = Factor { ( "*" | "/" ) Factor } ;
Factor          = DECIMAL | INT | Ref | "(" Sum ")" ;   (* Ref: a measure; ( ) at most 32 deep *)
Report          = "report" Id STRING [ Block<"system" Ref | "measures" RefList
                | "recipients" RefList | "trigger" Trigger | "aliases" StringList
                | Common> ] ;   (* spec 1.1 *)

Process         = "process" Id STRING "{" { "category" Value | "bpmn" STRING
                | "capabilities" RefList | "stage" Ref | "triggers" RefList
                | "notTriggers" RefList | Lane | Step | Common } "}" ;
                (* spec 1.3: stage, triggers, notTriggers *)
Lane            = "lane" BpmnId "{" ( "role" Ref | "actor" Ref | "department" Ref ) "}" ;
Step            = "step" BpmnId [ STRING ] [ Block<"system" Ref | "reads" RefList
                | "writes" RefList | "via" RefList | "role" Ref | "manual" | "calls" Ref
                | Common> ] ;   (* spec 1.5: calls *)
Document        = "document" Id STRING "{" { "kind" Value | "file" STRING | Describes
                | Common } "}" ;
                (* spec 1.6; kind is required: work_instruction | test_case in a department,
                   system_guide in the catalog *)
Describes       = "describes" ( Ref [ "step" STRING ] | "interface" Ref ) ;       (* spec 1.6 *)
Id              = ID | <a soft keyword of §2> ;   (* every id position *)
BpmnId          = Id | STRING ;

Common          = "description" ( STRING | TEXT_BLOCK ) | "tags" StringList | "url" STRING
                | "properties" "{" { ( Id | STRING ) STRING } "}" ;
PropertyScale   = "propertyScale" ( Id | STRING ) StringList ;   (* lowest value first *)
Value           = Id | "manual" | "count" | "site" | "legalEntity" ;   (* value sets; keywords as values *)
Ref             = Id { "." Id } ;
RefList         = Ref { "," Ref } ;
StringList      = STRING { "," STRING } ;
Block<X>        = "{" { X } "}" ;
```

Accepted kinds per reference position:

| Position | Accepts |
|---|---|
| `owner`, `maintainedBy`, department `partOf`, lane `department` | department |
| `sites`, zone `site` | site |
| site/legal `legalEntity` | legal entity |
| `supports`, `capabilities` | capability |
| `leading`, `origin`, `middleware`, step `system` | system, module |
| report `system` | system |
| schema `system` | system, container (spec 1.2) |
| `consumers`, `uses` | system, module, container, asset |
| interface endpoints | system, module, container, component, asset, actor |
| relationship `->` (inside a system) | module, container, component (of that system, C4V-REF-003) |
| `carries`, `reads`, `writes` | masterData, group, transactionData (a field is C4V-REF-002, spec 1.1) |
| field `references` | masterData, transactionData (spec 1.1) |
| field `unit` | field of the same record or of its `partOf` headers, by its id (spec 1.1) |
| transaction data `partOf` | transactionData (spec 1.1) |
| `via` | interface |
| step `role`, lane `role` | role (step `role` also accepts actor, department) |
| report `recipients` | department, role, actor |
| report `measures` | measure |
| measure `formula` operand | measure (spec 1.1) |
| measure `from` | field (by `<object>.<field>`), masterData, transactionData (spec 1.1) |
| table `holds` | masterData, group, transactionData; or the keyword `site` or `legalEntity` (spec 1.2) |
| column `references` | column (spec 1.2; a `key` column of an allowed table, C4V-SRC-019) |
| table `loadsFrom` | table (spec 1.2; a cycle of two or more tables is C4V-SRC-006) |
| field path start (`time`, `by`, `where`, measure `unit`, column `maps`) | field (by `<object>.<field>`); a line's `partOf` header (by `<line>.<header>`) before a `->` hop (spec 1.1; `maps` spec 1.2) |
| field path `->` hop | field of the object the segment before references, or of its `partOf` headers, by its id (spec 1.1) |
| lane `actor` | actor |
| asset `zone` | zone |
| process `stage` | stage (by `<stream>.<stage>`, spec 1.3) |
| process `triggers`, `notTriggers` | process (spec 1.3) |
| step `calls` | process (spec 1.5) |
| value stream and stage `expects system`, `avoids system` | system (spec 1.4) |
| `describes` of a document in a department, `describes … step` (department only) | process of the same department (spec 1.6) |
| `describes` of a document in the catalog | system, module; not a `local` one (spec 1.6) |
| `describes interface` (catalog only) | interface; not a `local` one (spec 1.6) |

## 17. Example: KPIs, reports and fields (spec 1.1)

A small workspace of the example company Muster Fertigung that uses every statement spec 1.1 adds:
fields with type, key, unit, code list and references, a header with its lines, periodic
snapshots, KPIs on data with time, breakdowns, filters and formulas, and the report that shows
them. It compiles with **zero diagnostics**: `packages/engine/test/spec-example.test.ts` reads the
blocks below, each into the file its first line names (the JSON block into `c4visual.json`), and
compiles them. The sections above explain each statement; [the workspace
guide](../model/concepts.md#kpis-reports-and-fields) shows how to grow such a model in a real
workspace.

The settings name the month the fiscal year starts in (§3), here April:

```json
{ "dslVersion": "0", "defaultLocale": "de", "currency": "EUR", "fiscalYearStart": 4 }
```

The organization and the systems (§6, §7):

```c4v
// catalog/organization.c4v
company muster "Muster Fertigung GmbH" {
  legalEntity mf_gmbh "Muster Fertigung GmbH"
  site werk_a "Werk A" {
    city "Musterstadt"
    legalEntity mf_gmbh
  }
}

actor hausbank "Hausbank" {
  description "Erhält den Monatsbericht zur Kreditlinie."
}
```

```c4v
// catalog/systems.c4v
system crm "CRM" {
  category crm
  owner it
}

system erp "ERP" {
  category erp
  owner it
}

system wms "Lagerverwaltung (WMS)" {
  category wms
  owner it
}

system bi "BI-Plattform" {
  category bi
  owner it
}
```

Stammdaten with fields (§8): the key field sits in the group whose leading system assigns the
number; a field that references its own object makes a hierarchy, one that references another
masterData a dimension (here a code table):

```c4v
// catalog/masterdata.c4v
masterData kunde "Kundenstamm" {
  key "Kundennummer"
  aliases "Debitor", "Customer"
  caveat "Interessenten sind keine Kunden: sie stehen nur im CRM."
  group allgemein "Allgemeine Daten" {
    leading crm
    maintainedBy vertrieb
    consumers erp
    field nummer "Kundennummer" {
      key
      type text
      description "Eindeutige Nummer des Kunden, vom CRM vergeben."
      aliases "Debitorennummer"
    }
    field branche "Branche" { type code  value "MB" "Maschinenbau"  value "AU" "Automotive"  value "SO" }
    field kundengruppe "Kundengruppe" { references kundengruppe }   // a code table
    field zentrale "Konzernzentrale" { references kunde }           // a parent-child hierarchy
  }
}

masterData kundengruppe "Kundengruppe" {
  key "Kundengruppe"
  leading crm
  maintainedBy vertrieb
  field schluessel "Kundengruppe" { key  type code }
  field bezeichnung "Bezeichnung" { type text }
}

masterData material "Materialstamm" {
  key "Materialnummer"
  leading erp
  field nummer "Materialnummer" { key  type text }
  field sparte "Sparte" { type code  value "NM" "Neumaschinen"  value "ET" "Ersatzteile" }
}
```

Transaction data with its structure (§8): an invoice and its lines, delivery lines, and two
periodic snapshots, the stock and the open items at each month's end:

```c4v
// catalog/transactions.c4v
transactionData rechnung "Ausgangsrechnung" {
  origin erp
  aliases "Faktura"
  grain "Eine Ausgangsrechnung"
  field nummer "Rechnungsnummer" { key }
  field auftraggeber "Auftraggeber" { references kunde }    // a dimension
  field werk "Lieferwerk" { type site }                     // an org dimension, conformed
  field datum "Rechnungsdatum" {
    type date
    caveat "Bei Sammelrechnungen das Datum der letzten Lieferung."
  }
  field art "Rechnungsart" { type code  value "RE" "Rechnung"  value "GU" "Gutschrift"  value "IC" "Intercompany" }
}

transactionData rechnungsposition "Rechnungsposition" {
  origin erp
  partOf rechnung                      // inherits the header's key and dimensions
  grain "Eine Zeile je Rechnungsposition"
  field position "Position" { key }
  field material "Material" { references material }
  field menge "Menge" { type quantity  unit mengeneinheit }   // a unit from a field of the record
  field mengeneinheit "Mengeneinheit" { type code }
  field nettowert "Nettowert" { type amount  unit "EUR" }     // a literal unit
}

transactionData lieferposition "Lieferscheinposition" {
  origin wms
  grain "Eine Zeile je Lieferscheinposition"
  field lieferschein "Lieferscheinnummer" { key }
  field position "Position" { key }
  field material "Material" { references material }
  field versanddatum "Versanddatum" { type date }
  field termingerecht "Termingerecht" {
    type boolean
    description "Vollständig zum bestätigten Liefertermin versandt."
  }
}

transactionData lagerbestand "Lagerbestand" {
  origin wms
  snapshot periodic
  grain "Bestand je Material, Werk und Monatsende"
  field stichtag "Stichtag" { key  type date }
  field material "Material" { key  references material }
  field werk "Werk" { key  type site }
  field wert "Bestandswert" { type amount  unit "EUR" }
}

transactionData offener_posten "Offener Posten" {
  origin erp
  snapshot periodic
  grain "Ein offener Posten je Monatsende"
  field stichtag "Stichtag" { key  type date }
  field beleg "Belegnummer" { key }
  field kunde "Kunde" { references kunde }
  field betrag "Offener Betrag" { type amount  unit "EUR" }
}
```

The interfaces (§9) bring each record's key to the system that creates the records (no
C4V-KPI-011) and the facts of the KPIs to the report's tool (no C4V-KPI-012):

```c4v
// catalog/interfaces.c4v
interface crm_erp_kunden crm -> erp "Kunden und Kundengruppen" {
  protocol rest
  format json
  trigger event
  carries kunde, kundengruppe
}

interface erp_wms_material erp -> wms "Materialstamm" {
  protocol idoc
  format idoc
  trigger event
  carries material
}

interface erp_bi_faktura erp -> bi "Fakturen und offene Posten" {
  protocol db
  trigger schedule "nächtlich"
  carries rechnung, offener_posten
}

interface wms_bi_logistik wms -> bi "Bestände und Lieferungen" {
  protocol file
  format csv
  trigger schedule "nächtlich"
  carries lagerbestand, lieferposition
}
```

The departments (§12). Controlling's declaration holds its role; its KPIs and its report sit in a
second file of its folder, a contribution block, as processes may sit in a file of their own:

```c4v
// departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v
department geschaeftsfuehrung "Geschäftsführung" {}
```

```c4v
// departments/it/it.c4v
department it "IT" {
  partOf geschaeftsfuehrung
}
```

```c4v
// departments/vertrieb/vertrieb.c4v
department vertrieb "Vertrieb" {
  partOf geschaeftsfuehrung
  uses crm "Kunden pflegen"
}
```

```c4v
// departments/logistik/logistik.c4v
department logistik "Logistik" {
  partOf geschaeftsfuehrung
  uses wms "Bestände und Versand buchen"
}
```

```c4v
// departments/controlling/controlling.c4v
department controlling "Controlling" {
  partOf geschaeftsfuehrung
  role controller "Controller/in" {
    count 3
    uses bi, erp
  }
}
```

```c4v
// departments/controlling/kennzahlen.c4v
department controlling {
  measure nettoumsatz "Nettoumsatz" {
    description "Fakturierter Nettowert nach Gutschriften, ohne Intercompany."
    aliases "Umsatz", "Net sales"
    unit "EUR"
    direction up
    target "+5 % gegenüber dem Vorjahr"
    from rechnungsposition.nettowert
    aggregation sum
    time rechnungsposition.rechnung -> datum          // the line's header, then its date
    by rechnungsposition.rechnung -> auftraggeber -> kundengruppe
    by rechnungsposition.material -> sparte
    by rechnung.werk
    where rechnungsposition.rechnung -> art not in "IC"
    caveat "Gutschriften sind negative Positionen mit Rechnungsart GU."
    question "Wie hoch war der Nettoumsatz je Kundengruppe im letzten Quartal?"
  }

  measure absatzmenge "Absatzmenge" {
    description "Fakturierte Menge je Mengeneinheit, ohne Intercompany."
    unit rechnungsposition.mengeneinheit            // the result's unit, row by row
    from rechnungsposition.menge
    aggregation sum
    time rechnung.datum
    by rechnungsposition.mengeneinheit              // never adds pieces and metres
    by rechnungsposition.material
    where rechnung.art in "RE", "GU"
  }

  measure bestandswert "Bestandswert" {
    description "Bewerteter Bestand aller Lager am Monatsende."
    unit "EUR"
    direction down
    from lagerbestand.wert
    aggregation sum
    overTime last                    // a periodic snapshot: never summed over months
    by lagerbestand.werk
  }                                  // time: the snapshot's only date field, its Stichtag

  measure offene_posten "Offene Forderungen" {
    description "Summe der offenen Posten am Monatsende."
    unit "EUR"
    direction down
    from offener_posten.betrag
    aggregation sum
    overTime last
    by offener_posten.kunde -> kundengruppe
  }

  measure dso "Forderungslaufzeit (DSO)" {
    description "Tage, bis eine Forderung im Mittel bezahlt ist."
    aliases "Days Sales Outstanding"
    unit "Tage"
    direction down
    target "≤ 45 Tage"
    formula offene_posten / nettoumsatz * 90
    caveat "Nettoumsatz der letzten 90 Tage."
  }

  measure lieferpositionen "Versandte Lieferpositionen" {
    description "Anzahl der versandten Lieferscheinpositionen."
    from lieferposition              // a whole transactionData, to count
    aggregation count
  }                                  // time: its only date field, the Versanddatum

  measure termingerecht "Termingerecht versandte Lieferpositionen" {
    description "Anzahl der Lieferscheinpositionen, die zum bestätigten Termin versandt wurden."
    from lieferposition
    aggregation count
    where lieferposition.termingerecht in true
  }

  measure liefertreue "Liefertreue" {
    description "Anteil der Positionen, die zum bestätigten Termin vollständig geliefert wurden."
    aliases "On-time delivery"
    unit "%"
    direction up
    target "≥ 95 %"
    formula termingerecht / lieferpositionen * 100
  }

  report monatsbericht "Monatsbericht Geschäftsführung" {
    description "Die Steuerungskennzahlen des Vormonats, kommentiert vom Controlling."
    aliases "Management-Report"
    system bi
    measures nettoumsatz, dso, liefertreue, bestandswert
    recipients geschaeftsfuehrung, controller, hausbank
    trigger schedule "monatlich, 3. Werktag"
  }
}
```

Each KPI states its definition (no C4V-KPI-001) and its data, through `from` or a `formula` (no
C4V-KPI-002); a KPI written down with its definition before its data
(`measure liefertreue "Liefertreue" { description "…" }`) is valid as well and reported as
C4V-KPI-002 (info) until it is linked. The model derives the rest
([ADR-0040](../adr/0040-business-data-model.md)): `nettoumsatz` and `absatzmenge` are additive,
`bestandswert` and `offene_posten` semi-additive over time, `dso` and `liefertreue` non-additive;
`rechnungsposition` reaches `kunde` in the role Auftraggeber through its header; and the number of
`nettoumsatz` comes from `rechnungsposition.nettowert`, created in the ERP.

## 18. Example: physical sources and the DWH (spec 1.2)

A small workspace of the example company Muster Fertigung that uses every statement spec 1.2 adds:
the physical schemas of an ERP database and a CRM with their tables and columns, keys, data
types and mappings to fields, and a data warehouse with a fact table and its dimensions (one
historized behind a surrogate key, one historized by its business key, an org dimension and the
date dimension), its loads and its dbt models. It compiles with **zero diagnostics**:
`packages/engine/test/spec-example-1-2.test.ts` reads the blocks below, each into the file its
first line names (the JSON block into `c4visual.json`), and compiles them. §8 explains each
statement ([physical schemas](#physical-schemas-spec-12)); [the workspace
guide](../model/concepts.md#physical-sources-and-the-data-warehouse) shows how to grow such a
model in a real workspace. The business part (fields, a header with its lines, one KPI and its
report) is a shorter version of §17's.

```json
{ "dslVersion": "0", "defaultLocale": "de", "currency": "EUR" }
```

The organization, with the code each legal entity is stored under (the well-known property
`code`, §5), and the systems (§6, §7). The ERP's database and the data warehouse are containers
whose `technology` gives their schemas the SQL dialect `tsql`:

```c4v
// catalog/organization.c4v
company muster "Muster Fertigung GmbH" {
  legalEntity mf_gmbh "Muster Fertigung GmbH" {
    properties { code "1000" }
  }
  legalEntity mf_service "Muster Service GmbH" {
    properties { code "2000" }
  }
  site werk_a "Werk A" {
    city "Musterstadt"
    legalEntity mf_gmbh
  }
}
```

```c4v
// catalog/systems.c4v
system erp "ERP" {
  category erp
  owner it
  container db "ERP-Datenbank" {
    technology "Microsoft SQL Server"
  }
}

system crm "CRM" {
  category crm
  owner it
}

system bi "BI-Plattform" {
  category bi
  owner it
  container dwh "Data Warehouse" {
    technology "Microsoft SQL Server"
  }
}
```

Stammdaten and transaction data with the fields the tables store (§8, spec 1.1):

```c4v
// catalog/masterdata.c4v
masterData kunde "Kundenstamm" {
  key "Kundennummer"
  group allgemein "Allgemeine Daten" {
    leading crm
    maintainedBy vertrieb
    consumers erp, bi
    field nummer "Kundennummer" { key  type text }
    field name "Name" { type text }
    field kundengruppe "Kundengruppe" { type code  value "A" "Großkunde"  value "B" "Mittelstand" }
  }
}

masterData material "Materialstamm" {
  key "Materialnummer"
  leading erp
  consumers bi
  field nummer "Materialnummer" { key  type text }
  field sparte "Sparte" { type code  value "NM" "Neumaschinen"  value "ET" "Ersatzteile" }
}
```

```c4v
// catalog/transactions.c4v
transactionData rechnung "Ausgangsrechnung" {
  origin erp
  grain "Eine Ausgangsrechnung"
  field nummer "Rechnungsnummer" { key }
  field rechnungsempfaenger "Rechnungsempfänger" { references kunde }
  field gesellschaft "Gesellschaft" { type legalEntity }
  field rechnungsdatum "Rechnungsdatum" { type date }
  field art "Rechnungsart" { type code  value "RE" "Rechnung"  value "GU" "Gutschrift" }
}

transactionData rechnungsposition "Rechnungsposition" {
  origin erp
  partOf rechnung
  grain "Eine Zeile je Rechnungsposition"
  field position "Position" { key }
  field material "Material" { references material }
  field nettowert "Nettowert" { type amount  unit "EUR" }
}
```

The interfaces (§9) carry every group the data warehouse loads from another system, so no load
bypasses them (no C4V-SRC-005); a load's rhythm is its interface's `trigger`:

```c4v
// catalog/interfaces.c4v
interface crm_erp_kunden crm -> erp "Kunden" {
  protocol rest
  format json
  trigger event
  carries kunde
}

interface crm_bi_kunden crm -> bi "Kunden für das DWH" {
  protocol db
  trigger schedule "nächtlich"
  carries kunde
}

interface erp_bi_faktura erp -> bi "Fakturen und Material" {
  protocol db
  trigger schedule "nächtlich"
  carries rechnung, material
}
```

The ERP's source tables (§8, physical schemas). Each table `holds` its data and each column
`maps` the field it stores, in canonical form (the line's header key as `rechnung.nummer`, no
C4V-SRC-015); a column for every field the KPI uses, so its number can be followed down to a
column (no C4V-SRC-009). The schema's `landing` is where its loads arrive in the data warehouse,
the tables the dbt sources read:

```c4v
// catalog/schemas/erp.c4v
schema erp_dbo "dbo" {
  description "Tabellen der Ausgangsrechnung in der ERP-Datenbank"
  system erp.db                     // technology "Microsoft SQL Server" → dialect tsql
  database "ERPDB"
  landing "BIDW" "raw_erp"
  table rechnungskopf "RECHNUNGSKOPF" {
    holds rechnung
    column nummer "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }
    column empfaenger "KUNDEN_NR" { datatype "NVARCHAR(10)"  maps rechnung.rechnungsempfaenger }
    column gesellschaft "BUKRS" { datatype "NCHAR(4)"  maps rechnung.gesellschaft }
    column datum "RECHNUNGSDATUM" { datatype "DATE"  maps rechnung.rechnungsdatum }
    column art "RECHNUNGSART" { datatype "NCHAR(2)"  maps rechnung.art }
  }
  table rechnungsposition "RECHNUNGSPOS" {
    holds rechnungsposition
    column rechnung "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }
    column position "POS_NR" { key  datatype "INT"  maps rechnungsposition.position }
    column material "MATNR" { datatype "NVARCHAR(18)"  maps rechnungsposition.material }
    column nettowert "NETTO" {
      datatype "DECIMAL(15,2)"
      maps rechnungsposition.nettowert
      caveat "In Belegwährung."
    }
  }
  table material "MATERIAL" {
    holds material
    column nummer "MATNR" { key  datatype "NVARCHAR(18)"  maps material.nummer }
    column sparte "SPARTE" { datatype "NCHAR(2)"  maps material.sparte }
  }
}
```

The CRM is a SaaS system without a container; its vendor provides a PostgreSQL replica for
reporting. `dialect` names its SQL dialect, so the schema has one (no C4V-SRC-020), and its plain
lower-case names are written unquoted:

```c4v
// catalog/schemas/crm.c4v
schema crm_public "public" {
  system crm
  dialect postgres
  landing "BIDW" "raw_crm"
  table kunde "account" {
    holds kunde
    column nummer "account_no" { key  datatype "varchar(10)"  maps kunde.nummer }
    column name "account_name" { datatype "varchar(80)"  maps kunde.name }
    column kundengruppe "segment" { datatype "char(1)"  maps kunde.kundengruppe }
  }
}
```

The data warehouse (§8, how a DWH table is keyed and versioned, what it loads from). `loadsFrom`
makes a table a DWH table; what it holds makes it a fact (transaction data) or a dimension (master
data, an org dimension, the date dimension), never a declared `kind`. `dbt` names each table's dbt
model:

```c4v
// catalog/schemas/bi.c4v
schema bi_mart "mart" {
  description "Kennzahlenmodell der Berichtsplattform"
  system bi.dwh
  database "BIDW"
  caveat "Nachts geladen: Buchungen des laufenden Tages fehlen."

  // The invoice lines at their grain: a column for each key field, each role and the date.
  table fakt_umsatz "FACT_SALES" {
    dbt "fct_sales"
    holds rechnungsposition
    loadsFrom erp_dbo.rechnungsposition, erp_dbo.rechnungskopf
    caveat "Gutschriften sind negative Zeilen."
    column rechnung "INVOICE_NO" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }
    column position "LINE_NO" { key  datatype "INT"  maps rechnungsposition.position }
    // A surrogate foreign key: `maps` names the role it stands for, the Rechnungsempfänger.
    column kunde_key "CUSTOMER_KEY" {
      datatype "INT"
      references bi_mart.dim_kunde.kunde_key
      maps rechnung.rechnungsempfaenger
    }
    column material "MATERIAL_NO" { datatype "NVARCHAR(18)"  maps rechnungsposition.material }
    column gesellschaft "COMPANY_CODE" { datatype "NCHAR(4)"  maps rechnung.gesellschaft }
    column datum_key "DATE_KEY" {
      datatype "INT"
      references dim_datum.datum_key
      maps rechnung.rechnungsdatum
    }
    // The date's value beside its key: the KPI's time and the date dimension's join by value.
    column datum "INVOICE_DATE" { datatype "DATE"  maps rechnung.rechnungsdatum }
    column art "INVOICE_TYPE" { datatype "NCHAR(2)"  maps rechnung.art }
    column nettowert "NET_AMOUNT" { datatype "DECIMAL(15,2)"  maps rechnungsposition.nettowert }
  }

  // Historized behind a surrogate key: each version of a customer has its own CUSTOMER_KEY;
  // CUSTOMER_NO is the business key.
  table dim_kunde "DIM_CUSTOMER" {
    dbt "dim_customer"
    holds kunde
    loadsFrom crm_public.kunde
    column kunde_key "CUSTOMER_KEY" { key  surrogate  datatype "INT" }
    column nummer "CUSTOMER_NO" { datatype "NVARCHAR(10)"  maps kunde.nummer }
    column name "CUSTOMER_NAME" { datatype "NVARCHAR(80)"  maps kunde.name }
    column kundengruppe "CUSTOMER_GROUP" { datatype "NCHAR(1)"  maps kunde.kundengruppe }
    column gueltig_ab "VALID_FROM" { datatype "DATE"  history from }
    column gueltig_bis "VALID_TO" { datatype "DATE"  history to }
    column aktuell "IS_CURRENT" { datatype "BIT"  history current }
  }

  // Historized by its business key: a fact joins the version valid at its date.
  table dim_material "DIM_MATERIAL" {
    dbt "dim_material"
    holds material
    loadsFrom erp_dbo.material
    column nummer "MATERIAL_NO" { key  datatype "NVARCHAR(18)"  maps material.nummer }
    column gueltig_ab "VALID_FROM" { key  datatype "DATE"  history from }
    column gueltig_bis "VALID_TO" { datatype "DATE"  history to }
    column sparte "DIVISION" { datatype "NCHAR(2)"  maps material.sparte }
  }

  // An org dimension: its single key column is the company code, the legal entities' `code`.
  table gesellschaft "DIM_COMPANY" {
    dbt "dim_company"
    holds legalEntity
    column code "COMPANY_CODE" { key  datatype "NCHAR(4)" }
    column name "COMPANY_NAME" { datatype "NVARCHAR(60)" }
  }

  // The date dimension: its date column is CALENDAR_DATE, the dated column beside the surrogate.
  table dim_datum "DIM_DATE" {
    kind date
    dbt "dim_date"
    column datum_key "DATE_KEY" { key  surrogate  datatype "INT" }
    column datum "CALENDAR_DATE" { datatype "DATE" }
  }
}
```

The departments (§12): the KPI whose number the tables trace, and the report on the BI platform
that shows it:

```c4v
// departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v
department geschaeftsfuehrung "Geschäftsführung" {}
```

```c4v
// departments/it/it.c4v
department it "IT" {
  partOf geschaeftsfuehrung
}
```

```c4v
// departments/vertrieb/vertrieb.c4v
department vertrieb "Vertrieb" {
  partOf geschaeftsfuehrung
  uses crm "Kunden pflegen"
  uses erp "Rechnungen schreiben"
}
```

```c4v
// departments/controlling/controlling.c4v
department controlling "Controlling" {
  partOf geschaeftsfuehrung
  uses bi "Berichte erstellen"

  measure nettoumsatz "Nettoumsatz" {
    description "Fakturierter Nettowert nach Gutschriften."
    unit "EUR"
    from rechnungsposition.nettowert
    aggregation sum
    time rechnung.rechnungsdatum
    by rechnung.rechnungsempfaenger -> kundengruppe
    by rechnungsposition.material -> sparte
    by rechnung.gesellschaft
    where rechnung.art in "RE", "GU"
  }

  report monatsbericht "Monatsbericht Geschäftsführung" {
    description "Die Steuerungskennzahlen des Vormonats."
    system bi
    measures nettoumsatz
    recipients geschaeftsfuehrung
    trigger schedule "monatlich, 3. Werktag"
  }
}
```

The model derives the rest ([ADR-0042](../adr/0042-physical-sources-and-dwh.md)). The ERP's and
the CRM's tables are **sources**; `FACT_SALES` is a **fact** and the other `mart` tables are
**dimensions**. The number of `nettoumsatz` comes from `RECHNUNGSPOS.NETTO` in the ERP and reaches
`FACT_SALES.NET_AMOUNT` in the data warehouse along `loadsFrom`. In the data warehouse the fact
joins its dimensions in four ways: the customer through the surrogate key, without a validity
condition (`ON f.CUSTOMER_KEY = d.CUSTOMER_KEY`); the material by its business key, in the version
valid at the KPI's `time`, the invoice date (`ON f.MATERIAL_NO = d.MATERIAL_NO AND f.INVOICE_DATE
>= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.INVOICE_DATE < d.VALID_TO)`); the legal entity by its
code (`ON f.COMPANY_CODE = d.COMPANY_CODE`); and the date through `DATE_KEY`. In the ERP the line
table `RECHNUNGSPOS` joins its header `RECHNUNGSKOPF` on `RECHNUNG_NR`. The dbt export for the
system `bi` reads the ERP's and the CRM's tables as the sources `c4v_erp_dbo` and `c4v_crm_public`
in their landings `BIDW.raw_erp` and `BIDW.raw_crm`, and writes the semantic model `c4v_fct_sales`
with the metric `nettoumsatz`.

## 19. Example: value streams, hand-offs and targets (spec 1.3, 1.4)

A small workspace of the example company Muster Fertigung that uses every statement spec 1.3
adds: a value stream with its stages, processes of three departments placed on them, their
follow-up processes across departments and a declined hand-off hint; and every statement spec 1.4
adds: the value stream's target. It compiles with **zero diagnostics**:
`packages/engine/test/spec-example-1-3.test.ts` and `spec-example-1-4.test.ts` read the blocks
below, each into the file its first line names (the JSON block into `c4visual.json`), and compile
them, as for §17 and §18. §13 explains each statement ([value streams](#value-streams-spec-13),
[targets](#value-stream-targets-spec-14)).

```json
{ "dslVersion": "0", "defaultLocale": "de" }
```

The organization, the systems and the data the processes hand on (§6–§9). The interface carries
the customer and the quotation from the CRM to the ERP, so the order entry reads both where they
arrive (no C4V-PR-005):

```c4v
// catalog/organization.c4v
company muster "Muster Fertigung GmbH" {}
```

```c4v
// catalog/systems.c4v
system crm "CRM" {
  category crm
  owner it
}

system erp "ERP" {
  category erp
  owner it
}
```

```c4v
// catalog/data.c4v
masterData kunde "Kundenstamm" {
  key "Kundennummer"
  leading crm
  maintainedBy vertrieb
  consumers erp
}

transactionData angebot "Angebot" { origin crm }
transactionData kundenauftrag "Kundenauftrag" { origin erp }
transactionData lieferung "Lieferung" { origin erp }
transactionData rechnung "Ausgangsrechnung" { origin erp }
transactionData zahlungseingang "Zahlungseingang" { origin erp }
```

```c4v
// catalog/interfaces.c4v
interface crm_erp_vertrieb crm -> erp "Kunden und Angebote" {
  protocol rest
  trigger event
  carries kunde, angebot
}
```

The value stream (§13): five stages in the order an order flows. Every stage has a process
(no C4V-VS-005). Its target (spec 1.4): every step runs in the ERP, except on the Angebot stage,
which expects the CRM instead; spreadsheets and office tools are avoided everywhere. Every step
fits, so there is no C4V-VS-010:

```c4v
// catalog/value-streams.c4v
valueStream o2c "Order-to-Cash" {
  description "Vom Angebot bis zum Zahlungseingang"
  expects system erp
  avoids category spreadsheet, office
  guideline "Kundendaten werden nur im CRM gepflegt, Aufträge nur im ERP."
  stage angebot "Angebot" {
    expects category crm
    guideline "Jedes Angebot entsteht im CRM, nie in einer Tabelle."
  }
  stage auftrag "Auftrag"
  stage versand "Versand"
  stage faktura "Faktura"
  stage zahlung "Zahlung"
}
```

The departments and their processes. Each core process sits on a stage (no C4V-VS-006) and names
the process that follows it, also in another department; the support process stays off the
stream. Each department links the instruction for its processes, which stays in another system (spec 1.6,
no C4V-DOC-006). The order entry declines the hint for „Auftrag ändern“, which also reads the order it
writes: a change comes from the customer, not from the order entry:

```c4v
// departments/it/it.c4v
department it "IT" {}
```

```c4v
// departments/vertrieb/vertrieb.c4v
department vertrieb "Vertrieb" {
  process kunden_pflegen "Kunden pflegen" {
    category support
    step kunde_anlegen "Kunde anlegen" {
      system crm
      writes kunde
    }
  }

  process angebot_erstellen "Angebot erstellen" {
    category core
    stage o2c.angebot
    triggers auftrag_erfassen
    properties { review_status "approved" }
    step angebot_anlegen "Angebot anlegen" {
      system crm
      reads kunde
      writes angebot
    }
  }

  process auftrag_erfassen "Auftrag erfassen" {
    category core
    stage o2c.auftrag
    triggers lieferung_abwickeln
    notTriggers auftrag_aendern
    properties { review_status "approved" }
    step auftrag_anlegen "Auftrag anlegen" {
      system erp
      reads angebot, kunde
      writes kundenauftrag
    }
  }

  process auftrag_aendern "Auftrag ändern" {
    category core
    stage o2c.auftrag
    triggers lieferung_abwickeln
    properties { review_status "in_review" }
    step auftrag_anpassen "Auftrag anpassen" {
      system erp
      reads kundenauftrag
      writes kundenauftrag
    }
  }

  document verkauf "Angebote und Aufträge bearbeiten" {
    kind work_instruction
    url "https://dms.example/a/2100"
    describes angebot_erstellen
    describes auftrag_erfassen
    describes auftrag_aendern
  }
}
```

```c4v
// departments/logistik/logistik.c4v
department logistik "Logistik" {
  process lieferung_abwickeln "Lieferung abwickeln" {
    category core
    stage o2c.versand
    triggers rechnung_stellen
    properties { review_status "draft" }
    step lieferung_anlegen "Lieferung anlegen" {
      system erp
      reads kundenauftrag
      writes lieferung
    }
  }

  document versenden "Lieferungen versenden" {
    kind work_instruction
    url "https://dms.example/a/3100"
    describes lieferung_abwickeln
  }
}
```

```c4v
// departments/buchhaltung/buchhaltung.c4v
department buchhaltung "Buchhaltung" {
  process rechnung_stellen "Rechnung stellen" {
    category core
    stage o2c.faktura
    triggers zahlung_buchen
    step rechnung_anlegen "Rechnung anlegen" {
      system erp
      reads lieferung
      writes rechnung
    }
  }

  process zahlung_buchen "Zahlungseingang buchen" {
    category core
    stage o2c.zahlung
    step zahlung_zuordnen "Zahlung zuordnen" {
      system erp
      reads rechnung
      writes zahlungseingang
    }
  }

  document fakturieren "Rechnungen und Zahlungen buchen" {
    kind work_instruction
    url "https://dms.example/a/4100"
    describes rechnung_stellen
    describes zahlung_buchen
  }
}
```

The model derives the rest ([ADR-0043](../adr/0043-value-streams-and-process-hand-offs.md)). The
predecessors are the inverse of `triggers`: „Lieferung abwickeln“ has two, „Auftrag erfassen“ and
„Auftrag ändern“; „Angebot erstellen“ and „Auftrag ändern“ have none. The process map of `o2c`
has the five stages as columns and Vertrieb, Logistik and Buchhaltung as rows, with „Kunden
pflegen“ in the band of the support processes. Every transaction data a process writes is read by
a declared follow-up, or by „Auftrag ändern“, which the order entry declines, so there is no hint.
Without its `notTriggers` line, „Auftrag erfassen“ would get the info C4V-VS-004 for „Auftrag
ändern“ (reads Kundenauftrag); without `triggers lieferung_abwickeln` in „Auftrag ändern“, that
process would get one for „Lieferung abwickeln“.

The target derives the rest of spec 1.4. The Angebot stage expects the CRM (its own `expects`
replaces the stream's ERP), every other stage the ERP; all five avoid spreadsheets and office
tools, and the Angebot stage has both guidelines. Every step with a system runs where its stage
expects it, so the maturity score's „Zielbild“ dimension is met in full. Were „Angebot anlegen“
linked to the ERP instead, it would get the info C4V-VS-010 (`targetMiss` `outside`, `targets`
`crm`).

The review statuses (§13) say how far the modelling has got: the two Vertrieb processes on the
order are „Abgestimmt“, „Auftrag ändern“ is „In Abstimmung“, „Lieferung abwickeln“ a draft, and
the processes of Buchhaltung and „Kunden pflegen“ have no status yet („ohne Status“).

## 20. Example: linked processes (spec 1.5)

This example is a complete workspace: the goods receipt of a small company, with an incoming
inspection that Qualität describes and a putaway that Logistik describes in a process of its own
([Linked processes](#linked-processes-spec-15)). Put each block into the file its first line names;
together they compile without a finding.

The catalog, with the interfaces that carry the inspection order and its result:

```json
{ "dslVersion": "0", "defaultLocale": "de" }
```

```c4v
// catalog/organization.c4v
company muster "Muster Fertigung GmbH" {}
```

```c4v
// catalog/systems.c4v
system erp "ERP" {
  category erp
  owner it
}

system wms "Lagerverwaltung" {
  category wms
  owner it
}

system qms "QM-System" {
  category qms
  owner it
}
```

```c4v
// catalog/data.c4v
transactionData bestellung "Bestellung" { origin erp }
transactionData wareneingang "Wareneingang" { origin wms }
transactionData pruefbefund "Prüfbefund" { origin qms }
```

```c4v
// catalog/interfaces.c4v
interface erp_wms erp -> wms "Bestellungen" {
  protocol rest
  trigger event
  carries bestellung
}

interface wms_qms wms -> qms "Prüfaufträge" {
  protocol rest
  trigger event
  carries wareneingang
}

interface qms_wms qms -> wms "Prüfbefunde" {
  protocol rest
  trigger event
  carries pruefbefund
}
```

```c4v
// catalog/value-streams.c4v
valueStream p2p "Procure-to-Pay" {
  stage bestellung "Bestellung"
  stage wareneingang "Wareneingang"
}
```

The departments. „Wareneingang buchen“ calls „Ware prüfen“ in Qualität and „Ware einlagern“ in its own
department; „Retoure annehmen“ calls the same inspection:

```c4v
// departments/it/it.c4v
department it "IT" {}
```

```c4v
// departments/einkauf/einkauf.c4v
department einkauf "Einkauf" {
  process material_bestellen "Material bestellen" {
    category core
    stage p2p.bestellung
    triggers wareneingang_buchen
    step bestellung_anlegen "Bestellung anlegen" {
      system erp
      writes bestellung
    }
  }

  document bestellen "Material bestellen" {
    kind work_instruction
    url "https://dms.example/a/1100"
    describes material_bestellen
  }
}
```

```c4v
// departments/logistik/logistik.c4v
department logistik "Logistik" {
  role lager "Lagermitarbeiter/in" {}

  process wareneingang_buchen "Wareneingang buchen" {
    category core
    stage p2p.wareneingang
    step annehmen "Lieferung annehmen" {
      system wms
      reads bestellung
      writes wareneingang
      via erp_wms
      role lager
    }
    step pruefen "Ware prüfen lassen" {
      system wms
      reads pruefbefund
      via qms_wms
      role lager
      calls ware_pruefen
    }
    step einlagern "Ware einlagern" {
      system wms
      reads wareneingang
      role lager
      calls ware_einlagern
    }
  }

  process ware_einlagern "Ware einlagern" {
    category core
    step platz_suchen "Lagerplatz bestimmen" {
      system wms
      reads wareneingang
    }
    step ablegen "Ware ablegen und Platz bestätigen" {
      system wms
    }
  }

  process retoure_annehmen "Retoure annehmen" {
    category support
    step erfassen "Retoure erfassen" {
      system wms
      writes wareneingang
      role lager
    }
    step pruefen "Retoure prüfen lassen" {
      system wms
      reads pruefbefund
      via qms_wms
      role lager
      calls ware_pruefen
    }
  }
}
```

```c4v
// departments/qualitaet/qualitaet.c4v
department qualitaet "Qualität" {
  process ware_pruefen "Ware prüfen" {
    category core
    stage p2p.wareneingang
    step befund "Ware prüfen und Befund erfassen" {
      system qms
      reads wareneingang
      writes pruefbefund
      via wms_qms
    }
  }

  document pruefen "Ware prüfen" {
    kind work_instruction
    url "https://dms.example/a/5100"
    describes ware_pruefen
  }
}
```

The model derives the rest ([ADR-0048](../adr/0048-a-step-calls-a-process.md)). „Ware prüfen“ is used
by two steps, `pruefen` in „Retoure annehmen“ and `pruefen` in „Wareneingang buchen“; „Ware einlagern“
by one, `einlagern` in „Wareneingang buchen“. Without the `calls` lines the workspace would get three
infos: the hand-off hints C4V-VS-004 between „Wareneingang buchen“ and „Ware prüfen“, one in each
direction (each writes what the other reads), and C4V-VS-006 for „Ware einlagern“, a core process
without a stage. The calls answer them, but they are no follow-ups: „Ware prüfen“ has neither a
predecessor nor a follow-up. It names a stage here only to show the two hints, so the maturity score
expects a predecessor for it (§13); a called process normally names none, as „Ware einlagern“ does.

The calls answer a warning as well (spec 1.6): the instruction for „Ware prüfen“ is also the one for
„Wareneingang buchen“. Without the calls and with the setting `"always"` (§3, spec 1.7) that process would
get C4V-DOC-006. By default it would not, because Logistik has no work instruction of its own.

## 21. Example: documents (spec 1.6)

This example is a complete workspace: a small company that orders material and receives it. Einkauf
keeps a work instruction and a test case beside its process, Logistik links an instruction in another
system, and IT writes down the known errors of the ERP ([Documents](#documents-spec-16)). Put each block
of `.c4v` into the file its first line names and each text into the file named above it; together they
compile without a finding.

The catalog, with the document about the ERP and its interface to the warehouse:

```json
{ "dslVersion": "0", "defaultLocale": "de" }
```

```c4v
// catalog/organization.c4v
company muster "Muster Fertigung GmbH" {}
```

```c4v
// catalog/systems.c4v
system erp "ERP" {
  category erp
  owner it
}

document erp_fehler "Bekannte Fehler im ERP" {
  kind system_guide
  file "anleitungen/erp-fehler.md"
  describes erp
  describes interface erp_wms
}

system wms "Lagerverwaltung" {
  category wms
  owner it
}
```

```c4v
// catalog/data.c4v
transactionData bestellung "Bestellung" { origin erp }
transactionData wareneingang "Wareneingang" { origin wms }
```

```c4v
// catalog/interfaces.c4v
interface erp_wms erp -> wms "Bestellungen" {
  protocol rest
  trigger event
  carries bestellung
}
```

```c4v
// catalog/value-streams.c4v
valueStream p2p "Procure-to-Pay" {
  stage bestellung "Bestellung"
  stage wareneingang "Wareneingang"
}
```

`catalog/anleitungen/erp-fehler.md`, one entry per error:

```markdown
## Meldung X-1042: „Lieferant gesperrt“

**Ursache:** Der Lieferant hat keine gültige Freigabe für dieses Werk.

**Was hilft:** Freigabe im Lieferantenstamm prüfen. Fehlt sie, den strategischen Einkauf ansprechen.

## Die Bestellung kommt nicht im Lager an

**Ursache:** Die Schnittstelle überträgt nur freigegebene Bestellungen.
```

The departments. „Bestellung anlegen“ describes one step, the test case the whole process, and „Im ERP
anmelden“ belongs to the department as a whole:

```c4v
// departments/it/it.c4v
department it "IT" {}
```

```c4v
// departments/einkauf/einkauf.c4v
department einkauf "Einkauf" {
  document erp_anmelden "Im ERP anmelden" {
    kind work_instruction
    url "https://dms.example/a/1200"
  }

  role einkaeufer "Einkäufer/in" {}

  process material_bestellen "Material bestellen" {
    category core
    stage p2p.bestellung
    triggers wareneingang_buchen
    step bestellen "Bestellung anlegen" {
      system erp
      writes bestellung
      role einkaeufer
    }
    step freigabe "Bestellung freigeben" {
      system erp
      reads bestellung
      role einkaeufer
    }
  }

  document bestellung_anlegen "Bestellung anlegen" {
    kind work_instruction
    file "anleitungen/bestellung-anlegen.md"
    describes material_bestellen step "bestellen"
  }

  document bestellung_testen "Testfall: Bestellung anlegen und freigeben" {
    kind test_case
    file "testfaelle/bestellung.md"
    describes material_bestellen
  }
}
```

```c4v
// departments/logistik/logistik.c4v
department logistik "Logistik" {
  role lager "Lagermitarbeiter/in" {}

  process wareneingang_buchen "Wareneingang buchen" {
    category core
    stage p2p.wareneingang
    step annehmen "Lieferung annehmen" {
      system wms
      reads bestellung
      writes wareneingang
      via erp_wms
      role lager
    }
  }

  document lieferung_annehmen "Lieferung annehmen" {
    kind work_instruction
    url "https://dms.example/a/4711"
    describes wareneingang_buchen step "annehmen"
  }
}
```

`departments/einkauf/anleitungen/bestellung-anlegen.md`:

```markdown
1. **Einkauf > Bestellung > Neu** öffnen.
2. Lieferant und Werk wählen.
3. Je Position Material, Menge und Liefertermin eintragen.
4. **Speichern**. Das ERP zeigt die Bestellnummer.

> Mit Rahmenvertrag schlägt das ERP den Preis vor. Nicht überschreiben.
```

`departments/einkauf/testfaelle/bestellung.md`, with the three sections of a test case:

```markdown
## Ausgangslage

Testsystem, angemeldet als Einkäufer/in. Der Lieferant ist freigegeben.

## Testdaten

Lieferant 70010, Material 100-200, Menge 50.

## Schritte

| Schritt | Erwartetes Ergebnis |
|---|---|
| Bestellung mit den Testdaten anlegen | Das ERP vergibt eine Bestellnummer |
| Bestellung freigeben | Der Status ist „freigegeben“ |
| Lagerverwaltung öffnen | Die Bestellung ist dort sichtbar |
```

The model derives the rest ([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)). The keys
are `document:erp_fehler`, `document:einkauf.erp_anmelden`, `document:einkauf.bestellung_anlegen`,
`document:einkauf.bestellung_testen` and `document:logistik.lieferung_annehmen`. The step „Bestellung
anlegen“ has one document, its process two: the one of its step and the test case. Without
`bestellung_anlegen` the process would get C4V-DOC-006, because a test case is no instruction and
„Im ERP anmelden“ describes no process: Einkauf still has an instruction of its own. `lieferung_annehmen` is
the only one of Logistik, although the linked text itself is not in C4visual. Without it, „Wareneingang
buchen“ would get C4V-DOC-006 only with the setting `"always"` (§3, spec 1.7).
