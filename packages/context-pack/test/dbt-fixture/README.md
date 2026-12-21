# The dbt fixture project

A dbt project for `dbt parse` in CI ("Exports and AI" →
`dbt parse` in CI): it proves that the dbt export of the demo company parses in a real project
beside the project's own YAML, with deprecations as errors.

CI's job `docker` runs `node scripts/dbt-parse.mjs` (`pnpm dbt-parse` from the repository root,
also locally with Docker): the CI-only image of `ci-images/dbt` (dbt Labs' dbt-core 1.12 image by
digest plus a hash-pinned `dbt-postgres` 1.11.0, ADR-0016's update of 2026-11-30) parses a copy of
this folder in a container without network, usage reporting off.

- `models/_c4visual.yml`: the demo company's export for its reporting platform `bi` (locale `de`,
  no commit, metric and measure names prefixed `c4v_` by `metricPrefix`), written by `test/dbt-fixture.test.ts`, which fails when it is stale. Refresh it with
  `pnpm --filter @c4visual/context-pack exec vitest run test/dbt-fixture.test.ts -u`; never edit
  it by hand.
- `models/*.sql`: stub models named like the demo's `dbt` names (the facts `fct_sales`,
  `fct_orders`, `fct_purchase_orders`, `fct_confirmations`, `fct_stock`, `fct_deliveries`,
  `fct_open_items` and the dimensions `dim_customer`, `dim_material`, `dim_supplier`,
  `dim_company`, `dim_plant`, `dim_date`); the facts and the customer and supplier dimensions
  read the export's sources by name, so a renamed source or table fails the parse. Parsing never
  runs their SQL.
- `models/metricflow_time_spine.sql`: the time spine MetricFlow asks for once a project has
  metrics.
- `models/_project.yml`: the project's own properties, with the clash cases: a model it
  documents itself (`fct_sales`; the export never writes `models:`), a source `erp` with a table
  named like the export's `rechnungsposition`, and a metric named like the demo's measure
  `nettoumsatz` (the export's metrics are `c4v_nettoumsatz` and so on; MetricFlow wants every
  label once, so the project's metric has a label of its own).
- `dbt_project.yml`: requires the dbt versions the export is written for
  (`DBT_SUPPORTED_RANGE`, held to it by the test) and turns usage reporting off
  (`send_anonymous_usage_stats: false`).
- `profiles.yml`: a PostgreSQL profile without real credentials; parsing connects to nothing.

The export carries the demo's reports as exposures of the facts their KPIs read, the
`relationships` tests from the ERP's line tables to their headers, and the MetricFlow semantic
models of the seven facts and their customer, material, supplier, company and plant dimensions
with sixteen KPIs as metrics (the skip list in its header names the other three). dbt 1.12 warns once for the material dimension's
natural key (`MFConverterIssue`, "excluded from the OSI document"): a warning, no deprecation.
