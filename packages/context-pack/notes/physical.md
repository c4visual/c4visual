# The physical chunks

`src/physical.ts` builds one chunk per fact and system (kind `physical`), `src/physical-markdown.ts`
renders it. Read before changing what a physical chunk holds, its aliases, its SQL text or its
caps. Decided in "Exports and AI" → Context pack, the ADR-0013 update of
2026-11-29 and ADR-0042 §3–§6, §9 and §12; the details below were following
them, invariant 2 and the pack's rules ([format](format.md)).

## Which chunks

- **Id** `physical:<fact key>@<system key>` (`physicalChunkId`), e.g.
  `physical:data:rechnungsposition@element:erp`: the fact's and the system's stable keys (the
  ADR's rule), no element key (its namespace `physical` is none), so `names` never picks it up.
  **Title** `<fact name> · <system name>`, the same in every locale.
- One chunk per fact of `semanticModel` (transaction data with fields) and per system whose tables
  hold it (`holds`), the system rolled up (`tableSystem`: a container counts as its system). A
  table whose schema names no system that resolves is left out, as in the dbt export. The tables
  read are `semanticModel(model).physical.tables` (the physical model's caps applied).
- **Order:** after the KPIs (`CONTEXT_PACK_CHUNK_KINDS` ends with `physical`, so the chunks
  keep their order), by fact key, then system key. Within a chunk the DWH tables first ("prefer
  the DWH for analytics"), then the source tables, each by key.
- `CONTEXT_PACK_FORMAT` stays `1`: a new kind is additive, a reader that switches on `kind`
  skips it.

## What a chunk holds

- The fact, the system, the grain and its key fields, the currency and the fiscal year's first
  month (as in the header, so the chunk reads on its own), the fact's caveats, and `dwh`: the
  fact's DWH tables in **every** system, by key ("For analytics prefer the data warehouse").
- Per table: its role (`fact` for a DWH table, `source`), the dialect (`schemaDialect`), the dbt
  model, the tables it loads from, the caveats of its schema and its own; then `from`, `joins`,
  `timeColumns` and `measures`.
- **`from`:** every table of the FROM with its alias, its physical name parts as written, its
  qualified name in its dialect (`quoteIdentifier` per part, `sql`) and its columns (physical name,
  SQL name, datatype, key, surrogate, history role, `references` with the role it stands for,
  else the canonical `maps` path with the end field's type, unit and code list, description and
  caveats).
- **`joins`** in the join paths' order (`joinPaths`): the table's header joins, then one line per role
  path. A derivable line carries the steps it adds, each with the column pairs, the validity
  condition and `on`, the `ON …` text; a line that is not derivable carries the join paths' `blocked`
  and `missing`. A second path of the same role is marked `alternative`.
- **`timeColumns`:** per date field of the fact and its headers (`timeRoles`), the date-typed,
  non-`references` column that holds it, in the table, then in a joined header table; none:
  not derivable.
- **`measures`:** per KPI over the fact (by key) its aggregation, `overTime`, additivity, the
  column of its `from` field, the date column of its `time`, its filters with their columns and
  the SQL: `SUM(…)`, `AVG(…)`, `MIN(…)`, `MAX(…)`, `COUNT(…)` or `COUNT(*)` for a record count,
  `COUNT(DISTINCT …)` (`COUNT(*)` over the whole object: its records are the table's rows), and
  per filter `col IN (…)` or, NULL-safe, `(col IS NULL OR col NOT IN (…))` (a filter drops only
  the codes it names); codes are the dialect's string literals (`sqlStringLiteral` in `src/sql.ts`:
  `'` doubled in standard SQL, `\` doubled too in Snowflake, `\`, `'` and line breaks
  backslash-escaped in BigQuery and Databricks, `N'…'` on SQL Server for a code outside ASCII),
  `true`/`false` of a `boolean` field the dialect's literals (`trueLiteral`, `0`/`FALSE`).
- **Not derivable** (`blocked`, no expression): `aggregation` (no aggregation), `field` (no
  column for the `from` field, or a sum over a whole object), `time` (no date-typed column for the
  `time` path: the dbt export's skip case), `where` (a filter path without a column on the table,
  a joined header or the dimension table of a derivable role line: the other skip case).

## Aliases and SQL text

- `f` the table, `h` its header table (`h1`, `h2` … when it has several), `d1`, `d2` … every other
  joined table in line order, so all lines combine into one query. `joinPaths` names each path's tables
  `f`, `h`, `d1` … `d` on their own; the chunk renames them. A header step that another line added
  already is not repeated: the later line reuses its alias.
- `on` is the join paths' fragment with the chunk's aliases: the same pairs, the same half-open,
  NULL-safe validity condition from the fact date, the same true literal (`onClause` writes it as
  `joinPaths` does). `test/physical.test.ts` holds every line to the join paths' fragment with the
  aliases taken out.
- SQL text only where `joinPaths` writes a fragment (the path's tables share a dialect) and the table
  has a dialect. **Without a dialect** (C4V-SRC-020) no `sql`, `on` or `expression` at all: the
  Markdown lists the column pairs as `` `f.CLIENT` = `d1.CLIENT` `` (physical names as written),
  the validity condition in words.
- The Markdown: an `sql` block (`FROM <table> f`, then `LEFT JOIN <table> <alias> ON …` per step,
  the role as a `--` comment at the line's end, a line that is not derivable as a comment with
  its reason; comments set keys and column names without code spans and names as written, the
  fence longer than any backtick run, both counted in linear time), a caveat
  line for LEFT JOIN, then the columns per alias, the date columns and the KPIs. Table aliases go
  without `AS`, which Oracle refuses for tables.

## Caps per chunk

| Cap | Value | Beyond it |
|---|---|---|
| `MAX_PHYSICAL_TABLES` | 8 | later tables of the fact in the system (DWH first, then by key) are left out, the chunk is `truncated` |
| `MAX_PHYSICAL_JOINS` | 32 | later JOIN lines of a table (header joins, then role paths) are left out, the table is `truncated` |
| `MAX_PHYSICAL_COLUMNS` | 64 | later columns of a FROM table (by key) are left out, that entry and the table are `truncated` |
| `MAX_PHYSICAL_MEASURES` | 32 | later KPIs of a table (by key) are left out, the table is `truncated` |

A `truncated` chunk or table says so in a caveat line. the join paths' own caps (16 paths per role, 6
hops) and the physical model's (1,000 tables per schema, 1,024 columns per table) apply before them.
`test/physical.test.ts` ("bounded") holds each cap on a generated workspace.
