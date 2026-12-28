# Layout

```
src/
  keys.ts            element keys: build, parse, compare
  source.ts          positions, ranges, provenance
  diagnostic.ts      Diagnostic and its sort order
  diagnostics-delta.ts  introduced/resolved findings of a change, renames and moves mapped
  renamed-keys.ts    renamedKeysProblem: a renamedKeys map holds genuine renames only;
                     renamedKeysOf, composeRenames: the renamed-key trailers of commits
  model.ts           CompanyModel, PartialModel, FileSet, element unions, iteration
  paths.ts           safe workspace-relative paths (uploads, validate_dsl)
  edit.ts            edit operation types, summaries and failures (ADR-0022)
  types/             element types per namespace, value sets and level defaults
  merge.ts           partial models → company model, ID-001, FILE-003, FILE-004, VAL-004
  usage.ts           derived usage: department usage, system users
  measure-data.ts    a measure's data: field, object, fact, default `time`, fiscal year
  field-paths.ts     field paths: reach, ancestors, start, a measure's paths, DSL text
  formula.ts         a measure's formula: its operands, its DSL text (loops, no recursion)
  dialect.ts         SQL dialects of physical schemas: alias table, folding, quoting (spec 1.2)
  table-roles.ts     a table's loads (direct, transitive), its derived role (source, fact,
                     dimension, dwh) and its system (spec 1.2)
  schema-mappings.ts what a table holds, a column mapping's identity and canonical form, the date
                     dimension's date column (spec 1.2)
  rules/
    rule.ts          Rule, RuleContext, finding
    index.ts         RULES, runRules
    cycles.ts        the cycle helpers of ORG-001, MD-007, KPI-005, PR-010, SRC-006 (capped `cycle`)
    <area>/          one file per diagnostic code (cap, if, kpi, loc, md, org, ot, pr, src, sys,
                     val)
  analysis/          system-of.ts, lineage.ts, journey.ts, coverage.ts, ot-boundary.ts,
                     department-findings.ts, semantic-model.ts (the derived business model:
                     facts, dimensions, bus matrix, additivity, KPI origin, coverage),
                     semantic-physical.ts (its physical layer: storage, table and column
                     lineage, the KPI origin to the column, coverage),
                     semantic-joins.ts (the physical join paths per fact and role)
                     documents.ts (which element a `describes` relates, an element's documents; spec 1.6)
                     test-case-coverage.ts (the steps no test case describes, with their branch; #578)
                     work-instructions.ts (processes without an instruction, whose department is told; spec 1.7)
                     process-calls.ts (the steps that call a process, "used by"; spec 1.5)
                     system-dependents.ts (what depends on a system, the scenario compare,
                     the Berichtswesen tile's counts)
  diff.ts            semantic diff of two models: keys and fields
  diff-summary.ts    a diff in summary lines (added, removed, changed, steps)
  index.ts
```
