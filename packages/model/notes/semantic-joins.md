# Physical join paths

`analysis/semantic-joins.ts` computes `joinPaths(model, query?)`: for every fact of the derived
business model (`semanticModel`) × role, per table that holds the fact, the joins to the tables
that hold the role's dimension (ADR-0042 §3–§6). MCP (`get_join_path`), the context pack (the physical
chunk) and the dbt export (dbt, MetricFlow) read it. It is derived from `semanticModel` and sits beside it; it does not
change its output. Computed once per model (a
`WeakMap`), over the tables and columns `semantic-physical.ts` reads (`physicalTables`, its caps
applied). Pure, plain JSON, every list sorted.

## Rules

- **Which tables:** the fact tables of a fact are the tables whose `holds` names it. A table joins
  only tables of **its system and layer**: source tables join source tables, DWH tables DWH tables
  (`tableRole` `source` or not; a schema without a system counts as its own system), never the
  fact table itself. A dimension's tables are those whose `holds` names the master data or one of
  its groups, `holds site | legalEntity` for an org dimension, `kind date` for the date
  dimension. One path per candidate table (following ADR-0042 §3 "never
  guessed": two tables that hold the customer are two answers, not a choice).
- **Order of derivation** for a role path from a table:
  1. an **explicit `references`**: a column whose canonical `maps` is the role's and whose
     target is a column of a table read; one path per referenced table (several columns to one
     table are a composite foreign key), no validity condition;
  2. the table's **own columns** for the role: business-key pairs (the column mapping R → Kᵢ in
     canonical form, so a single key is the column mapping R itself; the dimension's
     non-`references` column mapping O.Kᵢ) over every key field of O; the org code (the column
     mapping the `type site` field, `orgCodeColumn`: the single key column, not surrogate, that maps
     nothing; a surrogate or a column that is no key never); the date (the day column mapping
     the date field, `dateDimensionColumn`);
  3. the **header**: a role that starts at a header field, from a line's table with no column
     for it nor for a shorter role on the way, goes through each header table of the system and
     layer (pairs over the header's key fields, its own and its headers'), then on from there;
  4. a **snowflake**: a role of several hops goes through the paths of the role without its last
     hop, then that hop from the table they reach;
  5. else the direct join, which reports what is missing.
- **Not derivable** (`derivable: false`, `blocked`): `noDimensionTable` (no table of the system
  and layer holds the dimension), `missingPair` (`missing` names the key fields without a column
  on either side; the pairs found are kept), `noKey` (master data without key fields, an org table
  without a single code column, a date table without a date column), `factDate`, `history`.
  C4V-SRC-012 reads the same `orgCodeColumn`: a surrogate-keyed org dimension is reported exactly
  when its org join is `noKey`, also on a mixed table whose mapped customer key would not stand in
  for the code. A
  path that is not derivable keeps the steps derived so far and has no `fragment`.
- **Two columns for one field** (C4V-SRC-013): the first by key is taken; the rule reports them.
- **The date dimension** is only joined where the system and layer have a `kind date` table or
  the table a `references` for the date field: a fact's own date column needs no join. It joins by
  value only from a column that holds days: a datatype whose type name is `date` (on Oracle, whose
  DATE carries a time of day, only when it maps a `date` field), or no datatype and a `date` field
  mapped. A `datetime`/`timestamp` column, or one without a datatype mapping a `datetime` field,
  equals a day only at midnight: no `=` join, the path is `missingPair` naming the field (ADR-0042
  §3: right or not derivable). A `DATE_KEY` joins through an explicit `references`, else the path
  is `missingPair`.
- **History** (ADR-0042 §4) on `businessKey` and `org` steps only, never on `references`, `header`
  or `date` steps. `history from` + `to` (with or without `current`): the validity condition
  `f.d >= d.FROM AND (d.TO IS NULL OR f.d < d.TO)`; only `current`: `d.CUR = <true literal>`;
  one of from and to alone, or a role written twice: `history`.
- **The fact date** of a validity condition: the canonical `time` of the measures over the fact
  (`SemanticFact.measures`). One time path: the date-typed, non-`references` column mapping it;
  none: the table's only date-typed column that maps a field; looked up in the fact table, then in
  the header table the path joined (alias `h`). Measures that name different time fields make it
  `factDate` (following ADR-0042 §4 "else not derivable": the join does not pick
  one measure's date for the others). Date-typed: a date `datatype` (`isDateDatatype`), or no
  datatype and a `date`/`datetime` field mapped.
- **Aliases:** `f` the fact table, `h` a header table, the dimension tables `d1`, `d2` … and the
  last one `d`. Each step carries both aliases, so a consumer that joins several roles in one
  query renames them from the structured form.
- **SQL text** (`fragment`, `ON …`): only for a derivable path whose tables all have one dialect
  (`schemaDialect`); names through `quoteIdentifier` (quoted only when not plain in the dialect's
  folded case), `history current` against `trueLiteral` (`1` on SQL Server, Oracle and DB2, whose
  flags are numbers; `TRUE` elsewhere; following the two examples).
  Without a dialect (C4V-SRC-020) the structured pairs only, `dialect` absent.
- **Header joins** (`headerJoins`): every line table × each table of a `partOf` ancestor in its
  system and layer, on the ancestor's key fields, with the same fragment rules (`f` → `h`).

## Caps against hostile files

| Cap | Value | What happens beyond it |
|---|---|---|
| `MAX_JOIN_FACT_TABLES` | 64 | later tables of a fact (by key) get no joins |
| `MAX_JOIN_PATHS_PER_ROLE` | 16 | later paths of one fact table and role, and later candidate tables of one step (by key), are left out |
| `MAX_JOIN_PATHS` | 10,000 | the analysis stops adding paths |
| `MAX_HEADER_DEPTH` | 6 | a fact's header joins reach its nearest 6 `partOf` headers (walked only that far, and only for a fact with tables), and one header join uses the key fields of at most 6 objects |
| `MAX_HEADER_JOINS` | 10,000 | the analysis stops adding header joins |

The roles themselves are capped by `semanticModel` (6 fields per path, 500 roles per fact), and
the tables and columns by `semantic-physical.ts`. `test/analysis/semantic-joins.test.ts`
("joinPaths: queries, determinism and limits") holds each cap.
