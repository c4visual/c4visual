# ADR-0042: Physical sources and the declared DWH: schemas, tables and columns in the DSL

- **Status:** Accepted (the dbt and MetricFlow export and the lineage; the points of detail are
  marked in [Further decisions](#further-decisions))
- **Date:** 2026-11-29
- **Updated:** 2026-11-30: a dimension model is named `<prefix><dbt>_<role>`, not
  `c4v_<dbt>__<role>` (§11, §12): MetricFlow refuses a double underscore in every name; see
  [Further decisions](#further-decisions); `dbt parse` in CI runs on dbt Labs' dbt-core image by digest plus one hash-pinned
  `dbt-postgres` install, as no official adapter image carries dbt-core 1.12 (§11; ADR-0016 update
  2026-11-30)
- **Updated:** 2026-12-28: beside the described schemas a data dictionary as app data
  ([update](#update-2026-12-28-the-data-dictionary-beside-the-model))
- **Builds on:** [ADR-0002](0002-own-dsl-with-langium.md) (minor versions only add),
  [ADR-0003](0003-catalog-departments-local-elements.md) (the catalog is IT's),
  [ADR-0005](0005-master-data-attribute-groups.md) (one leading system per group),
  [ADR-0015](0015-derived-views.md) (views and roles are derived),
  [ADR-0040](0040-business-data-model.md) (fields keyed per object, field paths, measures, the
  derived business model, the MetricFlow mapping) and root invariants 1 (git is the source of
  truth), 2 (a pure, deterministic pipeline) and 3 (stable ids, rename is a refactoring)
- **Amendments it needs**: ADR-0003 (the namespace `schema`), ADR-0009 (the
  well-known property `code`), ADR-0013 (the MCP tools and the physical chunk), ADR-0016 (CI-only
  tools: the `dbt parse` image), ADR-0022 (the schema operations), ADR-0032 (the `tables` sheet)
  and ADR-0040 §8 (record counts, `overTime average`)

## Context

The business data model says what the business data means: KPIs, reports, fields, the facts and dimensions derived
from them (ADR-0040). It does not say where the data physically lives, how it reaches the
reports or how a data warehouse (DWH) joins it. "Datenquellen und DWH" adds that physical
layer: source tables and columns per system, the declared DWH (tables of a system that load from
source tables), checks against the Datenhoheit, physical join paths and lineage, what depends on
a system, the dbt and MetricFlow export and the schema import. Every part builds on one
reading of that layer; this ADR records it so that no part decides the language on its own.

Five forces shape it:

- **Compatibility.** Spec 1.0 promises that every later 1.x release reads existing workspaces
  with the same meaning (ADR-0002); `table`, `column`, `schema` or `history` are likely ids and
  property keys today.
- **Stable identity.** Tables and columns are referenced by loads, foreign keys, mappings, diffs,
  MCP and the exports. Their keys must survive a physical rename and a regrouping (invariant 3).
- **Correct joins.** An AI or a BI partner that writes SQL from C4visual must get the join right:
  surrogate keys, composite business keys, header joins, validity intervals and the dialect's
  quoting. A join C4visual cannot derive is reported, never guessed.
- **Datenhoheit.** The leading system per group (ADR-0005) is the yardstick: data stored or
  loaded where it is neither led nor received is a finding.
- **No business data.** The workspace describes tables and columns, never their rows (invariant
  1, ADR-0040 §9): no samples, row counts or profiling.

## Decision

### 1. `schema`: one physical schema of one system or container

```c4v
schema erp_dbo "dbo" {
  system erp.db
  database "ERPDB"
  landing "BIDW" "raw_erp"
  table rechnungsposition "RECHNUNGSPOS" {
    holds rechnungsposition
    column rechnung "RECHNUNG_NR" { key  maps rechnung.nummer }
    column position "POS_NR" { key  maps rechnungsposition.position }
    column nettowert "NETTO" { datatype "DECIMAL(15,2)"  maps rechnungsposition.nettowert }
  }
}
```

- A `schema` block is **exactly one physical schema of one system or container**: `system` names
  the system or one of its containers, the display name is the physical schema name and
  `database` the database (optional). C4V-SRC-014 (error) refuses two blocks for the same system,
  database and schema.
- **Keys are id paths** in the new namespace `schema`: `schema:<schema id>`,
  `schema:<schema id>.<table id>`, `schema:<schema id>.<table id>.<column id>`. They are stable
  under regrouping and physical renames.
- **Physical names are the quoted display names.** On import the ids come from `suggestId`, with
  a taken set per schema and per table, rows sorted by physical name. A **physical rename** edits
  the quoted name and keeps the key; an **id rename** is the F2 rename (`renameDeclaration`
  rewrites every `loadsFrom`, `references` and `maps` that names it), like every other id.
- **Name comparison and quoting follow the dialect** (§9): SQL Server and an unknown dialect
  compare case-insensitively; Oracle and DB2 fold to upper case; PostgreSQL folds only plain
  unquoted names to lower case, so two PostgreSQL names that differ only in case are distinct.
  C4V-SRC-008 (error) reports two tables of a schema or two columns of a table with the same
  physical name in the dialect's folded case. An identifier is quoted only when it is not a plain
  identifier in the dialect's folded case.
- **Placement:** `catalog/` only, one block per schema, no contributions; never in a department,
  never `local`. The editor's default file for a new block is `catalog/schemas/<system>.c4v`, a
  choice, not a rule (Soll 2027 adds its block inside `catalog/schemas/bi.c4v`).
- `caveat` sits on schemas, tables and columns: "always" lines in the context pack.

### 2. Tables, columns and what they hold

- **`holds`** names what a table stores: masterData, a group, transactionData, or the keyword
  alternatives `site` and `legalEntity` (§5). An object holds its key group; a named group holds
  that group; a table also holds the groups of the fields its columns map.
- **`column <id> "<physical name>" { … }`** takes `key` (part of the table's key), `datatype "…"`
  (the physical type as text), `maps`, `references`, `surrogate`, `history` and `caveat`.
- **`maps`** takes an field path (ADR-0040 §4). A mapping's **identity** is (the role chain
  without header hops, the terminal field); a path that ends in the single key field of the last
  hop's object is the same mapping as the reference field itself. The **canonical form** drops
  header hops and that trailing key hop (`rechnung.rechnungsdatum`, not
  `rechnungsposition.rechnung -> rechnungsdatum`); C4V-SRC-015 (info) offers it. A `maps` path
  that does not start at what the table holds (or a held line's header) is C4V-SRC-002; two
  non-`references` columns of one table that map the same field are C4V-SRC-013.
- **`references`** is a physical foreign key (for surrogate keys). It targets a `key` column of
  another table, in the same system or in a table the column's table loads into; its own table
  only for a parent-child hierarchy; anything else is C4V-SRC-019. **On a column with
  `references`, `maps` names the role the key stands for, not the column's value:** such a column
  takes part in joins and in role coverage (C4V-SRC-010) and is outside value lineage,
  `find_source`, `accepted_values`, C4V-SRC-011 and C4V-SRC-013. A fact column that satisfies
  C4V-SRC-011 or feeds `agg_time_dimension` maps the time field without `references`
  (`INVOICE_DATE` beside `DATE_KEY`).
- **`surrogate`** marks a key column that maps nothing: a DWH-generated key. `surrogate` together
  with `maps` is meaningless (C4V-SRC-017). A dimension with a surrogate key and no business-key
  column (not `kind date`) is C4V-SRC-012.
- **Roles are derived, never declared** (ADR-0015, ADR-0040 §7): a table without `loadsFrom` in a
  system without loads is a **source**; a DWH table that holds transaction data is a **fact**; one
  that holds master data or an org dimension is a **dimension**. There is no `kind fact` or
  `kind dimension`.

### 3. Joins

- **An explicit `references` wins.**
- Otherwise joins are **derived from business keys**: the pairs (a fact column mapping R → Kᵢ, a
  dimension column mapping O.Kᵢ) over **every** key field of O, so composite keys work. A missing
  pair means **"not derivable"**: reported, never guessed.
- **Line → header** joins use the header's key fields.
- **Org dimensions** join by the org code (§5); **the date dimension** by value (§6).

### 4. History

- `history from | to | current` marks a dimension's validity columns.
- The validity condition is added **only to joins derived from business keys**, never to a join
  through a `references` to a surrogate key: the surrogate already names one version.
- **The fact date** is the date-typed, non-`references` column that maps the measure's `time`;
  without a measure, the table's only such date column; else the join is reported as not
  derivable.
- Intervals are **half-open** [from, to); the open end is **NULL-safe**:
  `f.d >= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.d < d.VALID_TO)`. `history current` takes the
  dialect's true literal (`1` on SQL Server, `TRUE` on PostgreSQL).

### 5. Org dimensions

- `holds site | legalEntity` is a **keyword alternative** beside the cross-reference, so
  `keywordsOf('Value')` is unchanged.
- In such a table the single `key` column is the **org code**: it maps nothing and is not
  `surrogate`. Its join pair is (the fact column mapping the `type site` or `type legalEntity`
  field, that key column).
- The org element's code is the **well-known property `code`** (text; kinds site and
  legalEntity), an ADR-0009 amendment.

### 6. The date dimension

- `kind` on a table has the closed set {`date`} (C4V-VAL-001 otherwise).
- A `kind date` table's **date column** is its `key` column with a date datatype or, with a
  surrogate key, the column that maps nothing and has a date datatype.
- A fact's date column joins it **by value**; a fact's `DATE_KEY` only through an explicit
  `references` (amended 2026-12-02: only a column that holds days joins by value, see
  [Further decisions](#further-decisions)).
- **No time-spine output:** the export writes no `models:` (§11); the dbt header comment names
  the candidate model.

### 7. Loads and lineage

- **`loadsFrom`** sits at table level and is read **transitively**. A self-load is allowed
  (incremental loads); a cycle of two or more tables is C4V-SRC-006 (error).
- **Column lineage** is derived: the non-`references` columns that map the same field in the
  tables a table loads from, preferring the system that leads the group, then the origin; still
  ambiguous is C4V-SRC-016 (refined 2026-11-29, amended 2026-12-02: the same mapping first, see [Further decisions](#further-decisions)). Column-level `loadsFrom` is a non-goal.
- **The load rhythm** comes from the interface that covers the load; tables have no `trigger`.
- **Storage checks compare at system level:** a schema's container and a group's leading, origin
  or consumer part roll up to their system (`systemOf`, KPI-012's helper). A header carries its
  lines (an interface that carries `rechnung` covers its lines' loads).

### 8. Checks (area SRC)

The codes are reserved here and registered in spec §15 and `packages/i18n` by the story that
implements each one (the table
names it):

| Code | Severity | Check |
|---|---|---|
| C4V-SRC-001 | warning | a source table holds a group its system neither leads, has as origin, consumes nor receives (per group; a header carries its lines) |
| C4V-SRC-002 | warning | a `maps` path does not start at what the table holds (or a held line's header) |
| C4V-SRC-003 | warning | a DWH table loads a group from a system that neither leads nor receives it (info when the source is a receiving consumer: "copy, not the leading system") |
| C4V-SRC-004 | warning | a dimension loads from two or more tables and one has no column mapping the object's key |
| C4V-SRC-005 | warning | a cross-system `loadsFrom` with no interface from the source system to the DWH system that carries the data |
| C4V-SRC-006 | error | a `loadsFrom` cycle of two or more tables |
| C4V-SRC-007 | info | a fact table carries fewer key fields than its transaction data ("aggregated to …") |
| C4V-SRC-008 | error | two tables of a schema or two columns of a table with the same physical name (in the dialect's folded case) |
| C4V-SRC-009 | info | a field a measure uses has no column, where its object is already held by a table of its leading or origin system (anchored at the object, the measure key as a param) |
| C4V-SRC-010 | info | a fact table has no column for a role its fact reaches, so the dimension cannot be joined |
| C4V-SRC-011 | warning | a DWH fact table has no non-`references` column for a measure's `time` field (the measure key as a param) |
| C4V-SRC-012 | info | a dimension with a surrogate key and no business-key column (not `kind date`) |
| C4V-SRC-013 | warning | two non-`references` columns of one table map the same field |
| C4V-SRC-014 | error | two schema blocks for the same system, database and schema |
| C4V-SRC-015 | info | a `maps` path in a non-canonical form (the canonical one as a param) |
| C4V-SRC-016 | warning | column lineage ambiguous after the leading-system, origin and holding-table preference |
| C4V-SRC-017 | warning | a physical statement where it has no meaning (the statement and the table's role as params) |
| C4V-SRC-018 | warning | a `dbt` name that is no valid dbt node name, or used twice in one system |
| C4V-SRC-019 | warning | a `references` target that is not a key column of an allowed table |
| C4V-SRC-020 | info | a schema without a dialect (no matching container technology, no `dialect`): no SQL text |

**Meaningless statements** are C4V-SRC-017: `dbt` on a source table, `landing` on a schema whose
tables have `loadsFrom`, `history` or `kind date` on a table that is not a dimension, `surrogate`
together with `maps`.

### 9. dbt names, the landing zone and the dialect

- **`dbt "<model>"`** on a DWH table names its dbt model: a valid dbt node name
  (`[A-Za-z_][A-Za-z0-9_]*`), unique per system, else C4V-SRC-018.
- **`landing "<database>" "<schema>"`** (two strings) on a **source** schema is where its loads
  land; dbt sources read it. Landed tables keep the source's physical names (renamed or prefixed
  landed tables are a non-goal).
- **The dialect** comes from the **container's** `technology` through an alias table, matched
  case-insensitively by word: "sql server", "mssql", "azure sql", "fabric", "synapse" → `tsql`;
  "postgres" → `postgres`; "oracle" → `oracle`, "hana" → `hana`, "db2" → `db2`, "snowflake" →
  `snowflake`, "databricks" → `databricks`, "bigquery" → `bigquery`, "duckdb" → `duckdb`. A
  closed **`dialect`** on the schema overrides it: `tsql`, `postgres`, `oracle`, `hana`, `db2`,
  `snowflake`, `databricks`, `bigquery`, `duckdb`. A schema with no dialect (a system without a
  container, such as a SaaS CRM, or a technology the alias table does not match) is C4V-SRC-020 (info):
  MCP and the context pack then return structured join pairs and no SQL text.

### 10. Language additions: soft keywords, spec 1.2

- **Soft keywords** (ADR-0040 §1): `schema`, `table`, `column`, `database`, `holds`, `maps`,
  `datatype`, `loadsFrom`, `surrogate`, `history`, `landing`, `dbt`, `dialect`, added to
  `SOFT_KEYWORDS` and the grammar's `Id` rule **at once**, so the language stories
  only add statements. The values (`from`, `to`, `current` after `history`, `date` after `kind`,
  the dialect names) are `Value`s checked by C4V-VAL-001, not keywords. Words that are 1.0 or 1.1
  keywords already (`system`, `key`, `kind`, `references`, `caveat`) keep their role.
- The compatibility fixture uses every new soft keyword as a declaration id, a reference, an
  unquoted property key and a BPMN id and compiles with zero diagnostics; the camelCase
  `loadsFrom` takes the same C4V-ID-002 exemption `overTime` has.
- **The reserved words stay** "the grammar's 57 identifier-like keywords" (`DSL_RESERVED_WORDS`,
  spec §2).
- The additions are written as **spec 1.2**. The spec §17 example test stays frozen to the 1.1
  words, its titles unchanged; a new **§18** example (the example, written against the demo
  company) with its own test covers 1.2 and compiles with zero diagnostics. `dslVersion` stays
  `"0"` (ADR-0002: minor versions only add).

### 11. The dbt export

- **One target DWH system per export:** `c4visual export dbt --system <id>` (a download with a
  system picker in the web) writes one file, `models/_c4visual.yml`. `ref()`, semantic models and
  metrics exist only for that system's tables with a `dbt` name; every other table (source
  schemas through their `landing` or their operational location with a header comment, other
  systems' DWH tables) is a `sources:` entry.
- **Never `models:`:** the export documents the company's own dbt models through `ref()` and
  sources, and never overwrites or clashes with the project's model properties.
- Identifiers and quoting per dialect; descriptions from the business meaning. `data_tests`:
  `not_null` on keys, `unique` only on a single-column key or a surrogate, `relationships` only
  within one schema or landing, `accepted_values` from code lists (never on a `references`
  column), each with `arguments:` and `config: {severity: warn}`; `config: {meta: {c4v_key,
  leading_system, owner}}`.
- **Prefixed names:** sources `c4v_<schema id>`, exposures `c4v_<report id>`, semantic models
  `c4v_<dbt>` and `c4v_<dbt>__<role>`; metric and measure names keep the measure id, with an
  option `--prefix <text>`.
- **The dbt version:** the dbt-core minor that is current when the export was written, pinned in the CI
  image, written in its forward syntax (`config: {meta}`, `arguments:`); the supported range
  stands in the file's header comment and the expert guide; **the pin moves with dbt's support
  window** (Dependabot).
- **The YAML writer** lives in `packages/context-pack`, hand-written (no new runtime dependency):
  every workspace scalar double-quoted with escapes, the Jinja openers `{{`, `{%`, `{#` escaped
  (generated filter templates exempt), a fixed key order.
- **`dbt parse` in CI** on dbt Labs' official adapter image pinned by digest, telemetry off,
  deprecations as errors; an isolated CI-time tool, never shipped or bundled (the ADR-0016
  amendment). No official adapter image carries dbt-core 1.12, so it is dbt Labs' dbt-core
  image by digest plus one hash-pinned `dbt-postgres` install (ADR-0016, update 2026-11-30).
- Deterministic: byte-identical per commit, locale and target system, identical from the CLI and
  the web.

### 12. The MetricFlow projection

- Per fact table with a `dbt` name, **one semantic model**: entities from the grain (a composite
  grain gets `primary_entity: <fact id>` at model level), one foreign entity per role, time
  dimensions from date columns with `time_granularity`, categorical dimensions from code columns.
- **One dimension semantic model per dbt-named dimension table × role** a fact reaches
  (`c4v_<dbt>__<role>`, primary entity = the role): a surrogate-keyed one has `type: primary` on
  the surrogate and no `validity_params`; a business-keyed one with history has `type: natural`
  plus `validity_params` from `history from`/`to`.
- **Metrics** from the measures: simple; `derived` from `formula`; filters from `where` through
  typed templates (only code literals from the workspace, SQL-quoted and Jinja-escaped);
  `agg_time_dimension` from `time`; `non_additive_dimension` from `overTime last`/`first`.
  **Record counts** are `agg: sum, expr: 1` at the table's grain; a `partOf` ancestor's count over
  a line-grain fact is `count_distinct` on the ancestor's key column (the ADR-0040 §8 amendment).
- **Skipped and listed in the header comment, never exported wrong:** `overTime average` (closes
  ADR-0040 §8's open point), measures without a fact table of the target, `distinct` with several
  roles and no `by`, a `time` path without a date-typed column, a `where` path without a column on
  the fact or an emitted dimension model, an ancestor count whose key column is missing or
  composite.
- **The resolution test** proves that every `Dimension('…')` and time dimension resolves to an
  emitted entity path, which `dbt parse` does not check. **`mf validate-configs` is not allowed:**
  MetricFlow is BSL-licensed (ADR-0014).
- The projection lives in `packages/model/src/analysis/metricflow.ts`; the existing MetricFlow test files and
  titles stay as they are, and a parity test holds every exported metric to the projection.

### 13. What stays out

Schemas as a whole, with tables nobody has described (they are the data dictionary's, app data beside the model:
[update 2026-12-28](#update-2026-12-28-the-data-dictionary-beside-the-model)).
A live database connection or scanner; generated queries, ETL jobs or DDL (C4visual gives join
predicates only); a generated target DWH; Power BI, Qlik or Tableau semantic models (the next
milestone's lead item); column-level `loadsFrom`; staging layers; `local schema`; renamed or
prefixed landed tables; data values, profiling and row counts (invariant 1); time windows; record
lifecycle.

## Further decisions
Following the ADRs above, these points of detail are settled:

- Tables and columns are **parts of their schema** under spec §4's parts rule: written as
  `<schema>.<table>` and `<schema>.<table>.<column>` (`loadsFrom erp_dbo.rechnungsposition`,
  `references bi_mart.dim_kunde.kunde_key`), and inside their own schema block also relative to it
  (`dim_kunde.kunde_key`), as a system's parts are (following spec §4). The excerpt's full form is
  always valid.
- The schema's own key is `schema:<schema id>` and a table's `schema:<schema id>.<table id>`, one
  namespace for all three levels (following the demo rows `schema:crm_dbo` and
  `schema:bi_mart.dim_kunde`); a schema id is unique in the namespace (C4V-ID-001).
- The dialect is read only from a **container's** `technology`, never from a system's own
  (following the excerpt's `crm_dbo`: "a SaaS system without a container, so no dialect").
- The values of `history`, `kind` and `dialect` are `Value`s checked by C4V-VAL-001, as spec 1.1's
  closed sets are (following ADR-0040 §1).
- `database` is optional (following the excerpt's `crm_dbo`, which has none); C4V-SRC-014 compares
  a missing database as one value.
- **Join paths:** a table joins only tables of its own system and layer
  (source tables join source tables, DWH tables DWH tables), one answer per table that holds the
  dimension; a role that starts at a header field goes through the header's table when the line's
  table has no column for it, a role of several hops through the previous hop's table; measures
  over one fact with different `time` fields make the validity condition not derivable (§4's
  "else"); the true literal is `1` on SQL Server, Oracle and DB2 and `TRUE` elsewhere (following
  §3, §4 and the examples).
- The ADR names the amendments of other ADRs; each amended ADR carries its own note.
- **MetricFlow:** a dimension model is named `<prefix><dbt>_<role>`
  (`c4v_dim_customer_rechnungsempfaenger`), replacing §11's and §12's `c4v_<dbt>__<role>`:
  MetricFlow's name rule refuses `__` in a semantic model's name too, and `dbt parse` 1.12.7
  fails on it (following §11's `dbt parse` green in CI). A natural key's model also states
  `primary_entity`, which MetricFlow asks of it. An entity is named by the role's field id, a
  dimension by the column id, a metric and its measure by the measure id after the export's
  `metricPrefix` (empty by default, §11: "keep the measure id"; a project with a metric of the
  same name, the fixture's clash case, sets it); one name means one thing in the file, a second
  KPI of the same name adds its id to the label (MetricFlow wants every label once). Only roles
  of one field joined in one step on one column get an entity and a dimension model; the date
  dimension gets none (the header names it as the time spine's candidate, §6). Besides §12's skip
  cases a KPI is skipped without a time field (MetricFlow needs a time dimension for every
  measure), without a column for its field, with an id that is no MetricFlow name, with a
  formula that has `where` (`formulaWhere`: its derived metric would lose the filter), or with a
  formula operand that has no metric (following §12: never exported wrong). The CLI and the web
  picker expose `metricPrefix` beside `prefix` (`--metric-prefix <text>`, the
  same identifier validation); `--prefix` stays the prefix of sources, exposures and semantic
  models. Amended: the CLI exposes `--prefix` and `--metric-prefix`; the web
  picker downloads with the default prefixes (`c4v_`, none for metrics): the web menu has no
  prefix field, and `--prefix` is a CLI option. A web prefix control waits for its design.

## Consequences

- Every workspace written for spec 1.0 or 1.1 keeps compiling with the same meaning; the cost is
  thirteen more words in the `Id` rule and the compatibility fixture.
- Tables and columns get stable keys that rename, diff, comments, MCP and the exports follow; a
  physical rename changes no key.
- Joins come out right or are reported as not derivable: surrogate keys, composite business keys,
  header joins, org and date dimensions and history are expressed in the language, not guessed by
  an AI.
- The Datenhoheit gets physical checks (SRC-001 to SRC-020) that compare at system level, so one
  gap is reported once.
- The dbt export is scoped to one target system, never touches the project's `models:` and is
  checked by `dbt parse` in CI; MetricFlow output is either right or listed as skipped.
- Seven ADRs carry amendment notes.

## Alternatives considered

- **Reserved keywords:** a simpler grammar, but breaks every workspace that uses `table`,
  `column` or `history` as an id or property key (ADR-0002).
- **Keys from physical names** (`schema:ERPDB.dbo.RECHNUNGSPOS`): no ids to choose, but a
  physical rename or a database move would change every key (invariant 3).
- **A schema block per system with several physical schemas inside:** fewer blocks, but the
  dialect, `landing` and `database` belong to one physical schema; one block per schema keeps
  them single-valued.
- **Declared roles** (`kind fact | dimension`): explicit, but duplicates what `holds` and
  `loadsFrom` already say and can contradict them (ADR-0015).
- **History on every join to a historized dimension:** wrong for surrogate-keyed joins, where
  the key already names one version and the extra condition drops rows.
- **Guessed joins** (by column name or position): wrong joins look plausible; "not derivable" is
  safer for an AI that writes SQL.
- **A generated DWH, ETL or DDL:** a different product; C4visual describes and checks, the
  company's tools build (Backlog: "Ziel-DWH vorschlagen").
- **`models:` in the export or `mf validate-configs` in CI:** the first clashes with the
  project's own model properties; the second is BSL-licensed (ADR-0014).
- **Column lineage refined.** It reads the nearest level of load sources that has a column for the field (a chain of loads through a staging table is no ambiguity). After the leading system and the origin, a third tie-break picks a table whose declared `holds` names the field's object or group (the demo's invoice header and line tables both map `rechnung.nummer`). C4V-SRC-016 uses this rule.
- **Amended 2026-12-02: column lineage per mapping.** Before the leading system, the first tie-break picks a candidate column with the same mapping identity (§2: the role chain without header hops, then the terminal field) as the DWH column, so two roles that end at one field (`rechnung.auftraggeber -> branche`, `rechnung.rechnungsempfaenger -> branche`, which C4V-SRC-013 accepts side by side) each load from their own role's column. Without such a candidate every column storing the field stays a candidate, as before (`kunde.branche` feeding `rechnung.kunde -> branche`).
- **Amended 2026-12-02: a by-value date join needs days.** §6's by-value join compares the fact's date column with `=` against the date column, so only a column that holds days joins: a datatype whose type name is `date` (on Oracle, whose DATE carries a time of day, only when it maps a `date` field), or no datatype and a `date` field mapped. A `datetime` or `timestamp` column equals a day only at midnight: its join to the date dimension is reported as not derivable (the field without a pair), following §3 "right or not derivable"; no cast is generated. The fact date of a validity condition (§4) still accepts every date type.
- **What a scenario moved.** A dependent of a system is „im Szenario umgezogen“ when its counterpart in the scenario (the same key) no longer depends on the system. A DWH table or an interface the scenario no longer has counts as moved when the scenario replaces it: a DWH table with the same `dbt` name, or with the same role and what it holds, elsewhere; an interface from the same source system carrying some of the same data; only an element the scenario adds (absent from main) replaces, never a look-alike main already had. So Soll 2027's own DWH in a new schema moves the old tables, and a table still on the old platform is the remainder. The rules are in `packages/model/notes/system-dependents.md`.

## Update 2026-12-28 (the data dictionary beside the model)

[ADR-0053](0053-knowledge-base-about-the-systems.md) §9, #657. Schemas, tables and columns stood in `catalog/` and nowhere else.
From #664 on a system can also have a **data dictionary** („Datenlexikon“): an uploaded list of its tables and columns, in PostgreSQL, as broad as IT chooses.

- **The model stays the only place that says what a table means:** what it holds, what a column maps, how tables join, what
  loads from where. The dictionary only says what the database has, and no check, join, lineage, export, view or context pack reads it.
- **It has no keys, no declaration and no spec change.** Its rows are found by system, database, schema and name.
- **Comparing is a question, not a finding.** The two are matched by §1's rules, names compared in the schema's dialect. Experts see
  where they differ. A match that is not unique is shown as such, as a join that is not derivable is (§3).
- **What stays out stays out** (§13): no connection to a database and no scanner. A person exports the list and uploads
  it. Records, samples and row counts are never stored (ADR-0040 §9).
- **Why not in `catalog/`:** hundreds of thousands of columns nobody has described would burden every compile, clone and view, and the few
  tables that matter would be lost among them.
