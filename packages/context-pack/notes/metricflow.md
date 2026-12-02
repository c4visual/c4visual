# The MetricFlow export

`src/metricflow.ts` adds the `semantic_models:` and `metrics:` of one target system to the dbt
export (`exportDbt`, [dbt export](dbt.md)). Read before changing what a semantic model, an entity, a
dimension, a measure or a metric carries, how they are named, or why a KPI is skipped. Decided in
"Exports and AI" → MetricFlow and the rules "MetricFlow semantic models"
and "Record counts" (round 2), ADR-0042 §12 and ADR-0040 §8 with its update of 2026-11-29; the
details below were following them, MetricFlow's own rules and invariant 2.


## The projection

`metricFlowShape(measure, placement?)` of `packages/model` (`src/analysis/metricflow.ts`) is the one
mapping of a KPI onto MetricFlow; the export reads it and names its field paths physically. With a
placement (the fact the table holds, for a `distinct` over master data the role) a record count of
the fact is `agg: sum, expr: 1`, the count of a `partOf` ancestor `count_distinct` on its single key
field, a `distinct` over master data `count_distinct` on the role's field. `overTime average` has
no form. The model's tests read it through `packages/model/test/analysis/metricflow-shape.ts`, now a
re-export.

## Semantic models

- **A fact model** per fact table of the target with a dbt name (`tableRole` `fact`), named
  `<prefix><dbt>`, `model: ref('<dbt>')`, `config: {meta: {c4v_key}}`, the description of the
  table as its source entry would have it. Its entity is the fact id: one key column gives a
  `primary` entity on it, a composite grain (or none) `primary_entity: <fact id>`. A second dbt
  table of the same fact gets no model (its dimensions would be ambiguous).
- **Foreign entities:** one per role whose join path (`joinPaths`) is derivable, one field
  long, one step that is no header step, on one column pair, to a dimension table of the target
  with a dbt name that is no `kind date` table. Named by the role's field id
  (`rechnungsempfaenger`), `expr` the fact table's column. Multi-hop roles, header tables and
  composite pairs get none (a filter through them is skipped).
- **A dimension model** per dimension table × role (`<prefix><dbt>_<role>`; a
  `__` would be a dunder, which MetricFlow refuses in every name: `dbt parse` 1.12.7 fails on it). Its
  entity is the role: `primary` on the surrogate (`references`) or on the business key without
  history, `natural` on the business key with `history from`/`to`, plus `primary_entity` (which
  MetricFlow asks of a natural key's model) and the validity columns as time dimensions with
  `validity_params: {is_start}`/`{is_end}`. A business key with only `history current` gets none.
  Two facts reaching one table × role through different key columns keep the first.
- **Dimensions** (both kinds of model), named by the column id, `expr` the column in the table's
  dialect (quoted when it needs it, an unknown dialect like SQL Server): `time` with
  `time_granularity: day` for a date-typed, non-`references` column of a date field; `categorical`
  for a column of a code, flag, text or untyped field that references nothing (the role columns
  are entities, amounts and quantities measures). Columns that map nothing, `references` and
  `history` columns are none (but a natural key's validity).
- **Order:** the fact models by table key, then the dimension models by name; in a model the
  entities (the fact's own, then the roles in the join paths' order), the time dimensions, the
  validity, the categorical ones, each by column key, then the measures by key.
- **Names:** one name means one thing in the file (a measure, an entity of one dimension key, a
  time or a categorical dimension, a semantic model); a name that is no MetricFlow name
  (`[a-z][a-z0-9_]*[a-z0-9]`, no `__`, not `metric_time`) or already means something else is left
  out. The measure names are taken first.

## Measures and metrics

- **Placement:** a simple KPI stands on the first fact model (by table key) where it resolves: its
  data's own table, for a count or `distinct` of records then a table of one of its lines; a
  `distinct` over master data on the tables whose fact has a role to it, narrowed by `by`.
  The measure is `<metricPrefix><measure id>` with the projection's `agg`, `expr` (`1`, or the
  column that stores the projected field), `agg_time_dimension` (the time dimension of the column
  that stores `time`) and `non_additive_dimension` (`overTime last`/`first`).
- **Metrics** by measure key: `name` and the measure's name `<metricPrefix><measure id>`
  (`metricPrefix` is empty by default, ADR-0042 §11), `label` the KPI's name (a second KPI of the
  same name adds its id: MetricFlow wants every label once), `description`, `type`, `type_params`
  (`measure`, or a derived metric's `expr` from `formulaText` with the prefixed names and its input
  `metrics`), `filter` and `config: {meta}`: `c4v_key`, then the projection's `meta` (owner, `by`,
  unit, direction, target, aliases, caveats).
- **Filters** through the YAML writer's typed templates (`yamlTemplate`, `yamlTemplateConcat`):
  `{{ Dimension('<entity>__<dimension>') }} IN (…)` on a categorical dimension of the fact model
  (its entity the fact id) or of the dimension model the role before the path's last field reaches;
  `not in` NULL-safe (`(… IS NULL OR … NOT IN (…))`); codes the dimension table's dialect's string
  literals (`sqlLiteral(code, dialect)`, see [YAML writer](yaml.md)) and Jinja-escaped, `true` and
  `false` on a flag the dialect's literals.
- **Skipped, never exported wrong** (ADR-0042 §12), each in the header comment with its reason
  (`MetricFlowSkipReason`, by measure key; `Skipped: none` when every KPI is a metric): `noForm` (no
  data, no aggregation, a window without time), `overTimeAverage`, `noFactTable`, `field` (no
  column for the aggregated field), `distinctRoles`, `ancestorKey` (the counted key's column
  missing or the key composite), `noTime` (MetricFlow needs a time dimension for every measure),
  `time` (no date-typed column), `where`, `formulaWhere` (a formula with `where`: its derived
  metric would lose the filter), `name` (the id is no MetricFlow name) and `operand` (a formula operand without
  a metric, also an operand cycle).
- **Time spine:** when there are metrics and the target has a dbt-named `kind date` table, the
  header names it as the time spine's candidate (ADR-0042 §6: the export writes no `models:`).

## Tests

`test/metricflow.test.ts` compiles the demo company, the golden example and a fixture with one case
per rule once each: the demo's Nettoumsatz with its `INVOICE_TYPE` filter and `INVOICE_DATE` time
dimension, its four dimension models and the skip list (each KPI a metric or skipped, never both);
the golden example's filter through the customer dimension; the fixture's eleven skip reasons,
record and ancestor counts, a role's key, a snapshot's window, PostgreSQL quoting and flags, a
code with `'` and `{{`, a surrogate and a historized business key of one table, derived metrics,
labels, `metricPrefix`, determinism and de beside en. Two checks `dbt parse` does not make, read
from the YAML: the **resolution test** (every measure's time and window dimension is a time
dimension of its model, every `Dimension('…')` an entity path of its measure's model) and the
**parity test** (every exported metric equals `metricFlowShape` on its table); a broken copy proves
both catch what they check. `mf validate-configs` is not allowed: MetricFlow is BSL-licensed
(ADR-0014). The fixture project (`test/dbt-fixture/`) carries the demo's export with
`metricPrefix: "c4v_"`, as the project has a metric `nettoumsatz` of its own; it, and the rule
fixture's export in a scratch project, parsed green by hand with dbt-core 1.12.7 and dbt-postgres
1.11.0 and deprecations as errors; CI parses the fixture. dbt 1.12
reports each natural entity as `MFConverterIssue` (I078, "excluded from the OSI document"), a
warning that is no deprecation.
