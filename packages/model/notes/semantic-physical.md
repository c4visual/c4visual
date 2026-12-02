# Physical layer of the derived business model

`analysis/semantic-physical.ts` computes `SemanticModel.physical` and `findSource(model, field)`
from the schemas, tables and columns (spec 1.2, ADR-0042 §2, §7). One index per model (a
`WeakMap`, like `schema-mappings.ts` and `table-roles.ts`), so `semanticModel` and `findSource`
share the work. Pure, plain JSON, every list sorted.

## Rules

- **A column stores** the field its `maps` path ends at in canonical form (`canonicalMapping`),
  when the path resolves. A column with `references` maps the role its key stands for, not a
  value: it is **never storage and never lineage** (ADR-0042 §2). Surrogates, validity columns
  and org code columns map nothing and store nothing.
- **A table stores** the groups it `holds` (an object its key group: the groups of its key fields,
  or the object for an object without groups; transaction data is its own group) and the groups
  of the fields its storing columns map. An object is stored by every table that stores one of
  its groups or holds it. A line table that carries its header's key stores the header too.
- **Leading first:** a table or column is `leading` when its system (`tableSystem`: a container
  counts as its system) is one of the leading systems of the field's group (master data; for an
  object, of any of its groups) or the system that creates the records (transaction data: its
  `origin`, else its nearest header's), compared with `systemOf`.
- **Table lineage** follows `loadsFrom` only (`tableDirectLoadSources`, a self-load adds
  nothing), level by level; `sources` is the transitive set, `loadedBy` the direct inverse.
- **Column lineage** exists for every storing column of a DWH table (`tableRole` other than
  `source`): the candidates are the storing columns of the **same field** in the **nearest
  level** of load sources that has any (a chain of loads through a staging table is no
  ambiguity). Then the preferences narrow them, each only when it keeps at least one candidate:
  the columns with the **same mapping identity** (ADR-0042 §2: the canonical `maps`, role chain
  and field, so `rechnung.auftraggeber -> branche` loads from the client's column, never the
  recipient's, which C4V-SRC-013 accepts beside it; without such a column, e.g. `kunde.branche`
  feeding `rechnung.kunde -> branche`, every column storing the field stays a candidate), the
  tables of the leading system (master data), of the origin system (transaction data), and a
  table that `holds` the field's object or group (so a fact loading from the invoice header and
  line tables takes the header's key from the header table; following
  ADR-0042 §2 and the demo rows, where `FACT_SALES` has no C4V-SRC-016). Two or more left:
  `ambiguous` (C4V-SRC-016, reads it through `physicalColumnLineage`). `origins` follows `sources` to the columns of source tables.
- **KPI origin:** a measure's `from` field → its storing columns split into source and DWH
  columns; its data (`measureObject`) → the source and DWH tables storing it. A formula has
  neither; its coverage comes from its operands.
- **Coverage:** `sourced` = a field measure with a source column, a record count whose data a
  source table stores, a formula whose operands are all sourced (`closeOverFormulas`, a
  worklist over the operands' dependents, linear also for a long formula chain; shared with the
  coverage's `timed`). `facts` = the
  derived facts with the `fact` tables that `holds` them directly (a header is not covered by its
  lines' fact table); `dimensions` = the derived dimensions with the `dimension` tables that hold
  the object or one of its groups, or `holds site | legalEntity`.

## Caps against hostile files

| Cap | Value | What happens beyond it |
|---|---|---|
| `MAX_TABLES_PER_SCHEMA` | 1,000 | later tables of the schema (by key) are not read |
| `MAX_COLUMNS_PER_TABLE` | 1,024 (SQL Server's limit) | later columns of the table (by key) are not read |
| `MAX_LINEAGE_DEPTH` | 16 loads | a table's `sources` and a column's `origins` stop there |
| `MAX_LINEAGE_TABLES` | 256 | the tables one lineage walk visits, the candidates of one column, the columns one `origins` walk visits |

The rules (`tableLoadSources`, the SRC checks) read every table; only this analysis is capped.
The origin of transaction data (`recordOrigin` in `field-paths.ts`, also `factOrigin`) is resolved
once per record and model along its `partOf` chain, so a long chain is walked once, not once per
record.
`test/analysis/semantic-model.test.ts` ("semanticModel: physical caps against hostile files")
holds each cap.
