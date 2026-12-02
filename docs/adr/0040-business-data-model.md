# ADR-0040: The business data model: KPIs, reports and fields in the DSL

- **Status:** Accepted (KPIs and reports only in department folders; the language details
  following ADR-0002, ADR-0003, ADR-0005, ADR-0009 and ADR-0015, and marked so in
  [Further decisions](#further-decisions))
- **Date:** 2026-11-28
- **Updated:** 2026-11-29: §8 amended for the MetricFlow export: record counts, a `partOf` ancestor's
  count, `overTime average` skipped and listed, the projection in `packages/model/src` (see [Update 2026-11-29](#update-2026-11-29-8-record-counts-overtime-average-the-projection)).
- **Amends:** [ADR-0003](0003-catalog-departments-local-elements.md) (three new typed namespaces;
  department files also declare measures and reports) and
  [ADR-0005](0005-master-data-attribute-groups.md) (fields keyed per object, also in transaction
  data)
- **Builds on:** [ADR-0002](0002-own-dsl-with-langium.md) (spec 1.0, minor versions only add),
  [ADR-0009](0009-first-class-domain-concepts.md) (first-class domain concepts),
  [ADR-0015](0015-derived-views.md) (views are derived) and root invariants 1 (git is the source
  of truth), 3 (stable ids, rename is a refactoring) and 6 (one leading system per group)

## Context

Reporting, and AI that writes reports, needs to know what the company's business data means:
which KPIs exist, who owns their definition, which reports show them, which fields an object has,
which system leads them, which process step creates a record and how a figure is computed.
C4visual knows the leading system per attribute group (ADR-0005), the origin of transaction data
and which step on which system reads or writes which data, but not the KPIs, the reports or the
fields. "Kennzahlen und Daten" adds that business layer (the physical layer, tables,
columns, the DWH and dbt, is [ADR-0042](0042-physical-sources-and-dwh.md)'s).

Four forces shape the language:

- **Compatibility.** Spec 1.0 promises that every later 1.x release reads existing workspaces
  with the same meaning, and that a new keyword is added only where it cannot collide with an
  identifier allowed before (ADR-0002, amendment 2026-11-14). Words such as `field`, `measure`,
  `type`, `unit` or `time` are likely ids, property keys and BPMN ids in existing workspaces.
- **Stable identity.** KPIs, reports and fields are referenced by URLs, diffs, comments, MCP and
  formulas. A field that moves from one group to another, or an object that gets groups, must keep
  its key (invariant 3).
- **Ownership.** Departments own their KPIs and reports; IT owns the catalog's Stammdaten and
  transaction data (ADR-0003).
- **No business data.** The workspace describes what data means, never the data itself
  (invariant 1, the security overview).

## Decision

### 1. Soft keywords and the version label

- Every statement keyword this layer adds is a **soft keyword**. One compiler-free list,
  `SOFT_KEYWORDS`, lives in `packages/model` beside `DSL_RESERVED_WORDS` (`dsl-keywords.ts`), so
  the api-contract, the import and the interview tools read it without loading Langium.
- The grammar gets one datatype rule `Id returns string: ID | 'field' | 'measure' | …` (every
  soft keyword), used at every `name=`, every QualifiedName segment, every BPMN id, every
  `PropertyEntry` and `propertyScale` key and every `Value`. A soft keyword therefore stays a valid
  declaration id, reference, unquoted property key and BPMN id. `Value` also accepts the 1.0
  keywords `count`, `site` and `legalEntity`, which become values of the new closed sets
  (`aggregation count`, `type site`, `type legalEntity`).
- `reservedWords()` (`packages/dsl`) is the grammar's keywords **minus** `SOFT_KEYWORDS`, so the
  reserved-word list (`DSL_RESERVED_WORDS`, spec §2) stays exactly the 1.0 list. `manual` keeps its
  1.0 role (reserved as an id, accepted as a value).
- The words this layer adds: `field`, `type`, `unit`, `value`,
  `references`, `aliases`, `caveat`, `grain`, `snapshot`, `measure`, `from`, `aggregation`,
  `time`, `overTime`, `by`, `where`, `in`, `not`, `formula`, `direction`, `target`, `question`,
  `report`, `measures`, `recipients`. All of them are in `SOFT_KEYWORDS` and the
  `Id` rule at once, so later language changes only add statements; a word a later change needs
  beyond them goes to `SOFT_KEYWORDS` in the same change as its grammar, never to
  `DSL_RESERVED_WORDS`. Words that are
  1.0 keywords already (`key`, `partOf`, `description`, `system`, `trigger`, `schedule`) keep their 1.0 role.
  Closed value sets (`type`, `aggregation`, `overTime`, `snapshot`, `direction`) are `Value`s
  checked by C4V-VAL-001, not keywords.
- The tooling follows the list: rename, `suggestId`, the api-contract `Identifier` and the
  import's `isImportId` accept the soft keywords as ids; `ExpectedTokens` collapses them into
  `ID`; completion leaves them out at id and value positions; the `generate` script colours them
  only at a statement start (Monarch and TextMate). An unfinished statement that swallows a soft
  keyword on the next line is reported as C4V-SYN-001 by a post-link pass, as a reserved keyword
  there would be. A compatibility fixture uses every soft keyword as a declaration id, a
  reference, an unquoted property key and a BPMN id and compiles with zero diagnostics;
  `syntax-errors.test.ts` keeps its C4V-SYN-004 cases.
- **Version label.** The additions are written as **spec 1.1**. If they land before the first
  release tag, the first released language is that spec, and the release names it 1.0. Either
  way the soft keywords keep every workspace written before compatible, and `dslVersion` stays
  `"0"` (ADR-0002: minor versions only add).

### 2. Three new namespaces

The typed namespaces of ADR-0003 and spec §4 (org, element, data, interface, capability,
process, role) get three more:

| Namespace | Declared by | Key example |
|---|---|---|
| `field` | `field` inside a masterData group, an implicit group or transactionData | `field:kunde.nummer`, `field:rechnung.datum` |
| `measure` | `measure` inside a department block | `measure:nettoumsatz` |
| `report` | `report` inside a department block | `report:monatsbericht` |

- **Fields are keyed per object**, `field:<object>.<field>`, where `<object>` is the object's data
  path (`kunde`, a local object's `einkauf.lieferantenbewertung`). A field id is unique across the
  object's groups: two fields with one id in two groups of one object are C4V-ID-001. The group is
  the field's containment and its leading-system context, not part of its key, so a field keeps
  its key when it moves group or when the object gets groups (invariant 3). An object-level field
  beside explicit groups is C4V-MD-006.
- **`DataField` is its own grammar type, not a `DataElement`.** `carries`, `reads` and `writes`
  keep their accepted kinds (masterData, group, transactionData); a field there is C4V-REF-002.
  Field-level `carries`, `reads` and `writes` are a non-goal.
- **Measures and reports are declared in a department block** in `departments/<id>/`, never
  in the catalog and never `local`. Their ids are **global**, with the same `scopingDepartment`
  exemption as processes: `measure:nettoumsatz`, not `measure:controlling.nettoumsatz`. The
  owner is the block's department; company KPIs sit with Controlling or Geschäftsführung. Two
  measures with the same display name or alias in different departments are C4V-KPI-008, the
  same id twice is C4V-ID-001.
- Rename, diff, comments, MCP and permissions use these keys like every other key; a KeyUser
  maintains the department's own measures and reports under the folder rule of ADR-0003 without
  an exception.

### 3. Fields and record structure

- A field has a `type`: `text`, `number`, `amount`, `quantity`, `date`, `datetime`, `boolean`,
  `code`, `site`, `legalEntity`. `key` flags a key field (the object's `key "…"` stays its
  label). `value "code" "label"` describes a code list (one string: a code without a label); a
  code field may instead `references` a masterData code table. `unit` is a literal (`"EUR"`) or a
  field of the same record or its header (a `record` scope level). `references` accepts
  masterData (a dimension) and transactionData (a related fact); a masterData field that
  references its own object is a parent-child hierarchy. `aliases`, `caveat` and `description`
  sit on objects, fields, measures and reports.
- **Org dimensions** are `type site` and `type legalEntity`, never a reference to one site or
  legal entity. They are conformed by construction; the hierarchy Werk → Gesellschaft →
  Unternehmen comes from the existing org statements.
- **Transaction structure:** `grain` is the label ("Eine Zeile je Rechnungsposition"); the key
  fields, plus the header's through `partOf`, are the grain. `partOf` makes a line of a header:
  the line reaches its header's dimensions, never the other way. `snapshot periodic` marks a
  periodic snapshot fact (Bestand, offene Posten); accumulating snapshots are a non-goal.

### 4. Field paths

A field path (`time`, `by`, `where`, a path `unit`) is a **start field**, then **one `->` hop per
reference**:

- The start is one of three forms: `<fact>.<field>` (a field of the measure's fact),
  `<ancestor>.<field>` (a field of one of its `partOf` ancestors, `rechnung.datum`) or
  `<line>.<header>` followed by at least one `->` hop (`rechnungsposition.rechnung -> datum`).
  Both header forms are the same role: the header segment adds nothing to the role. The segment
  after the object resolves among the object's own fields first and to the `partOf` header only
  when no field has that id (spec §4's innermost-first rule).
- Each hop is resolved among the fields of the object that the previous field `references` (or
  of the header). Every hop is **many-to-one**, so the dimension's role is exactly the written
  chain (`auftraggeber -> kundengruppe`: "Auftraggeber → Kundengruppe"); the header hop names no
  role of its own.
- The hops get **one new level in `packages/dsl/src/scope-levels.ts`**, shared by the scope
  provider and `resolveReferenceText`, so the linker and the edit API resolve a hop the same way.
  Rename, navigation and diff work per hop (renaming a field in the middle of a path rewrites that
  hop).
- A path that does not start at the fact or an ancestor is C4V-KPI-004. The spec's
  section only writes down the grammar of the hops; the resolution is decided here.

### 5. The measure language

Only a measure's name is required: a KPI is valid before any data is modelled (C4V-KPI-001 asks
for a `description`, C4V-KPI-002 reports the coverage). The statements:

| Statement | Meaning |
|---|---|
| `from` | the numeric field it aggregates, or a transactionData or masterData (for `count`, `distinct`) |
| `aggregation` | `sum`, `count`, `distinct`, `average`, `min`, `max` |
| `time` | the time field or path; defaults to the fact's only date field (C4V-KPI-007 otherwise) |
| `overTime` | the behaviour over time: `sum`, `last`, `first`, `average` (a snapshot fact needs one, C4V-KPI-006) |
| `by` | a breakdown path, repeated |
| `where` | a filter path with `in` or `not in` and a list of values, repeated lines are ANDed; only over `code` fields (codes checked against the field's code list, C4V-KPI-013) and `boolean` fields (`true`, `false`) |
| `formula` | an arithmetic expression over measure cross-references, numbers and `+ - * / ( )` |
| `unit` | the result's unit (a literal) |
| `direction` | `up` or `down` (which way is better) |
| `target` | free text ("≥ 95 %"), never checked against data |
| `question` | an example question the KPI answers: free text, repeatable, never checked, shown as „Beispielfragen“ and carried by the context pack |

- **Every name is a cross-reference, none in strings:** the `from` field, every path hop and
  every `formula` operand resolve through the linker, so rename, navigation and diff follow them
  (invariant 3).
- **`formula`** is a grammar expression, not a string: the usual precedence (`*` and `/` before
  `+` and `-`, left to right), parentheses, numbers (an integer or a decimal with a point) and
  measure references. Parentheses nest at most 32 levels, the block limit of spec §2, so a hostile
  file cannot slow the compile; the spec's section on `formula` names the diagnostic. A parse error
  is C4V-SYN-001, an unknown KPI C4V-REF-001, a cycle C4V-KPI-005. `formula` and `from` exclude
  each other: a formula measure takes its data from its operands (the spec's section names the
  check).
- Reports: `system` (the tool), `measures`, `recipients` (departments, roles, actors),
  `trigger schedule "…"`, `description`, `aliases`. A report on a `local` system is C4V-KPI-010
  (Excel reporting).
- The workspace setting `fiscalYearStart` in `c4visual.json` (a month, default January; spec §3,
  like `currency`) is read by the model, MCP and the context pack.
- Time windows (rolling 90 days, year-to-date, prior period) are a non-goal: written in `caveat`
  now, an additive 1.x statement later.

### 6. Additivity

The model derives each measure's **additivity**; nobody declares it:

| Additivity | Measures | Meaning |
|---|---|---|
| additive | `sum` and `count` without `overTime` or with `overTime sum` | may be summed over every dimension, time included |
| semi-additive | `sum` or `count` with `overTime last`, `first` or `average` | may be summed over every dimension except time (Bestand, offene Posten) |
| non-additive | `average`, `distinct`, `min`, `max` and every `formula` | never summed; recomputed from the facts (`min` and `max` re-aggregate with the same function) |

A measure without `from` and `formula` has no additivity yet (it is not linked to data).

### 7. The derived model

The business model is **derived, never declared** (ADR-0015): one pure analysis,
`packages/model/src/analysis/semantic-model.ts`, computes facts (transaction data with fields:
grain, key fields, degenerate dimensions, header, snapshot, the writing steps, the measures),
dimensions with their roles (masterData and org dimensions reached many-to-one; conformed when two
facts reach the same object and its key group is available in each fact's origin system;
hierarchy levels; date fields as time roles; a reference to transaction data is a related fact,
never a dimension), the bus matrix, each measure's additivity, its origin ("Woher kommt die
Zahl?": measure → field → group → leading system or origin → writing steps → reports) and
coverage. It lives in `packages/model`, not in `packages/views`, because MCP cannot depend on
views; views, MCP, the context pack and the web wrap it.

### 8. The MetricFlow mapping

The measure language maps onto MetricFlow's semantic layer, so the export (dbt ≥ 1.8) has no
surprises. The model's test projects every demo-company measure onto this shape:

| C4visual | MetricFlow | Notes |
|---|---|---|
| `aggregation sum`, `count`, `average`, `min`, `max` | measure `agg`: `sum`, `count`, `average`, `min`, `max` | |
| `aggregation distinct` | `agg: count_distinct` | |
| `overTime last` / `first` | `non_additive_dimension` on the time dimension, `window_choice: max` / `min` | `overTime sum` needs none; `overTime average` has no MetricFlow form (see the update of 2026-11-29) |
| `time` | `agg_time_dimension` | |
| `where` | metric `filter` | over the dimensions the path reaches |
| `formula` | metric `type: derived` with `expr` and its input metrics | |
| `by` | `meta` only | MetricFlow derives a metric's dimensions from the semantic model |
| `unit`, `direction`, `target`, `aliases`, `caveat`, owner | `meta` | `description` and the display name map to `description` and `label` |
| — | `cumulative` metrics, windows, `grain_to_date` | non-goal (time windows) |

Amended for the export: record counts, a `partOf` ancestor's
count, `overTime average` and where the projection lives, see
[Update 2026-11-29](#update-2026-11-29-8-record-counts-overtime-average-the-projection).

### 9. No business data

The workspace holds names, meanings, code lists (as declared) and free-text targets, **never
records, samples, row counts, profiling or data quality figures** (invariant 1). A `value` is a
code of a code list, never a data row; a `target` is never checked against data. MCP, the context
pack and the exports carry only what the files declare.

## Further decisions
Following the ADRs above, these points of detail are settled:

- `manual` keeps its 1.0 role and is not in `SOFT_KEYWORDS` (it stays reserved as an id, as spec
  1.0 says); the list holds only words that are new in spec 1.1 (following ADR-0002's promise).
- A local object's fields are keyed by the local object's path
  (`field:einkauf.lieferantenbewertung.<field>`), so promote and map carry them like the object's
  groups (following spec §4's department-scoped paths).
- A measure has no `owner` statement: its owner is the department block.
- The header hop of a path is written as the header's id and names no role (following the
  example `rechnungsposition.rechnung -> datum` and the words "Auftraggeber → Kundengruppe").
  A segment after the object resolves to the object's own field first and to the `partOf` header
  only when no field has that id (following spec §4's innermost-first rule); `<ancestor>.<field>`
  and `<line>.<header> -> <field>` are the same role.
- `where` over a `boolean` field takes the values `true` and `false`; the operators are `in` and
  `not in` (following the example `not in "IC"`).
- The formula's nesting limit is 32 levels, the block limit of spec §2; a
  formula measure has no `from` (following the example, where `dso` has only a formula).
- Additivity of `count` (additive), `min` and `max` (non-additive, re-aggregable) and of a measure
  not yet linked to data (none), which the three classes leave open (following the usual
  BI reading of a sum).
- The MetricFlow details: `window_choice` for `last` and `first`, `overTime average` and the
  `meta` fields (following MetricFlow's semantic-model spec; ADR-0042 owns the export itself).

## Consequences

- Every workspace written for spec 1.0 keeps compiling with the same meaning; the cost is a
  datatype rule at every id position, a post-link pass for swallowed soft keywords and the
  compatibility fixture.
- KPIs, reports and fields get stable keys that rename, diff, comments and MCP follow; a field
  moving group changes no key.
- KPIs and reports follow the department folder: KeyUsers maintain their own without a new
  permission rule; the key-user field exception for catalog groups is its own decision,
  [ADR-0041](0041-keyuser-fields-of-department-data.md).
- The derived model, the context pack and the export share one reading of each measure.
- ADR-0003 and ADR-0005 carry amendment notes that point here.

## Alternatives considered

- **Reserved keywords:** simpler grammar, but breaks every workspace that uses `field`, `type`,
  `unit` or `time` as an id or property key, which spec 1.0 forbids within a major version.
- **Fields keyed per group** (`field:kunde.allgemein.nummer`): mirrors the containment, but a field
  moving group, or an object getting groups, would change its key (invariant 3).
- **Fields as `DataElement`s:** `carries kunde.nummer` would start to resolve, changing what
  interfaces and steps accept; field-level data flow is a later decision of its own.
- **KPIs in the catalog, or in both catalog and departments:** not chosen by the maintainer; one owner
  per KPI and the folder rule keep permissions simple.
- **Formulas and paths as strings:** no parser work, but rename and diff could not follow the names
  inside them (invariant 3).
- **A declared semantic layer** (facts and dimensions written in the DSL): duplicates what the
  fields and references already say and needs maintenance (ADR-0015).

## Update 2026-11-29 (§8: record counts, `overTime average`, the projection)

An amendment of §8 ("dbt + MetricFlow";
the rules "Record counts" and "No target DWH, import size": "`overTime average`
skipped (closes ADR-0040 §8's open point)") and [ADR-0042](0042-physical-sources-and-dwh.md)
§12. The rest of §8 stands.

| C4visual | MetricFlow | Notes |
|---|---|---|
| `aggregation count` whose `from` is a transaction data or master data (a **record count**) | measure `agg: sum`, `expr: 1` | at the fact table's grain: each row counts once; a `count` over a field keeps `agg: count` on its column |
| `aggregation count` whose `from` is a **`partOf` ancestor** of a line-grain fact (count of invoices over a fact table of invoice lines) | `agg: count_distinct` on the ancestor's key column in the fact table | **skipped** when the fact table has no column for the ancestor's key or the ancestor's key is composite |
| `overTime average` | — | **skipped and listed** in the export's header comment with its reason; never exported wrong and no longer carried in `meta` (closes §8's open point) |

- **Skipped, never exported wrong:** a skipped measure gets no metric; the export's header
  comment names it with its reason, and the context pack's physical chunk says "not derivable"
  for it. ADR-0042 §12 lists the other skip cases (no fact table of the target, `distinct` with
  several roles and no `by`, a `time` path without a date-typed column, a `where` path
  without a column).
- **The projection moves into `packages/model/src`:** `packages/model/src/analysis/metricflow.ts`,
  pure and exported, is the one projection of a measure onto MetricFlow; the dbt export
  (`packages/context-pack`) reads it, and a parity test holds every exported metric to it.
  `packages/model/test/analysis/metricflow-shape.ts` becomes the thin test-side copy or
  re-export.
- **The dbt version** is ADR-0042 §11's (the dbt-core minor current when the export was written, its
  forward syntax), which replaces §8's "dbt ≥ 1.8".

Following the rule "Record counts" (`agg: sum, expr: 1`,
the ancestor's `count_distinct`), ADR-0042 §12 (skip and list, never export wrong) and the
existing row of §8 for a count over a field (unchanged).
