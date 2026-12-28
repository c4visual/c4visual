# Format of the context pack

What each chunk holds and how it reads. The chunks come by kind (header, Stammdaten, facts, KPIs,
then the physical chunks, then the documents), each kind by key. Readers: MCP `get_context_pack` (the text byte for
byte), the CLI's `c4visual export context` and the web's download, and every AI
client that splits the pack into chunks. Following ADR-0013 (update 2026-11-28),
ADR-0040 §7 and §9 and the rule "Context pack".

## Chunks

| Kind | Id | From | Data |
|---|---|---|---|
| `header` | `header` | the model's settings | `format`, `company` and `companyName` (the `company` element, when declared), `currency` (`currencyOf`), `fiscalYearStart` (`fiscalYearStartOf`, 1–12), `locale`, `commit` (only when passed), `contents` (every other chunk: id, kind, title) |
| `masterData` | `data:<id>` | every `masterData`, `local` ones included | `description`, `businessKey`, `owner`, `aliases`, `caveats`, `groups` (from `masterDataLineage`: group key, `implicit`, `description`, `leading`, `maintainedBy`, `consumers`), object-level `consumers`, `fields`, `measures` (KPIs whose origin data is the object) |
| `fact` | `data:<id>` | every fact of `semanticModel` (transaction data with fields; one without fields has no chunk) | `description`, `aliases`, `caveats`, `grain`, `keyFields`, `degenerateDimensions`, `header`, `lines`, `snapshot`, `origin`, `fields`, `dimensions` (roles grouped by dimension, `conformed`), `timeRoles`, `relatedFacts`, `writtenBy` (with the step's display name), `measures` |
| `measure` | `measure:<id>` | every measure of `semanticModel` | what `explain_measure` answers without `fiscalYearStart` (it is in the header) and without diagnostics: definition, owner department, unit or `unitPath`, direction, target, additivity, aliases, caveats, questions, `from`, aggregation, `overTime`, fact, `time`, `by` (with the dimension), `where`, `formula` (`formulaText`), operands, facts (formula only), `origin`, `reports` |
| `physical` | `physical:<fact key>@<system key>` | per fact of `semanticModel` and system whose tables hold it | `fact`, `system`, `grain`, `keyFields`, `currency`, `fiscalYearStart`, `caveats`, `dwh` (the fact's DWH tables, every system), `tables`: per table its role, dialect, dbt model, loads, caveats, `from` (aliased tables with columns), `joins` (header joins and role paths with their `ON` text), `timeColumns`, `measures` (aggregate expression, date column, WHERE); see [physical chunks](physical.md) |
| `documents` | `documents` | every `document`, in one chunk; none without one | per document its key, `kind`, `department` (absent in the catalog) and `describes` (`target`, `step`, the step's `name`). Its title is the company's name. Never a text, a file, a content id or an address, and nothing of what the app records (approved, changed, reports): that is no part of a commit |

A field (`fields`): `field`, `group`, `type`, `keyField`, `unit` or `unitField`, `references`,
`values` (code and label as declared), `description`, `aliases`, `caveats`; by key. Every chunk but
the header carries `names` (key → display name for every key it holds), so a chunk reads on its
own. Lists and flags that are empty or false are left out, like the MCP answers.

## Markdown

- The header: `# <title>` (`ui:contextPack.title` with the company's name), the intro sentence,
  one `- **Label:** value` line per header field (the month by name), then **Inhalt**/**Contents**
  with one line per chunk.
- A physical chunk: `## <kind label>: <fact> · <system>`, its id, then its lines and one `###`
  section per table with an `sql` block or the column pairs ([physical chunks](physical.md)).
- Every other chunk: `## <kind label>: <display name>`, the key in backticks on its own line, the
  description as a paragraph (a KPI's as `Definition`; a line that would open a heading, a setext
  underline, a code fence or an HTML block escaped with a backslash), then `- **Label:** value`
  lines and `###` sections (Datengruppe, Felder, Dimensionen, Geschrieben von, Woher kommt die
  Zahl?). An implicit group's lines stand at the object level.
- A reference reads ``Kundenstamm (`data:kunde`)``, a field path
  ``Rechnungsempfänger → Branche (`field:rechnung.kunde` → `field:kunde.branche`)``, codes in
  backticks; enum values by their `enums` label in the locale. A code span (`code` in
  `render.ts`) without a backtick stands in single backticks; with one, its fence is one backtick
  longer than the longest backtick run inside, a space on both sides, so no run closes the span
  early (a Databricks name with a backtick is quoted with it doubled). Blank lines collapse to one; every
  chunk ends with one newline, and the whole pack joins the chunks with a blank line.

## JSON

`{ format, locale, chunks }`, each chunk `{ id, kind, title, data, markdown }` in that order,
`JSON.stringify` with two spaces and a final newline. `data` is the same in de and en (but the
header's `locale`); `title` is the display name (the header's is its localized heading).
