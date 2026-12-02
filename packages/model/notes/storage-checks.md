# Storage and load checks

C4V-SRC-001, C4V-SRC-009 and C4V-SRC-011 (`src/rules/src/`) compare what the physical tables
store with the Datenhoheit of the data (spec §8 "Storage checks", ADR-0042 §7, §8, ADR-0005).
C4V-SRC-003, -004, -005, -007, -010 and -016 judge a DWH table by what it loads and keeps (spec §8
"Load checks of the data warehouse", ADR-0042 §2, §3, §7, §8); C4V-KPI-012 stays silent where a
DWH covers the fact.

## Rules

- **System level everywhere:** a table's system is `tableSystem` (a schema on a container counts
  as its system); leading systems, origins and consumers roll up with `systemOf`. A schema whose
  `system` does not resolve is not checked.
- **C4V-SRC-001** reads only source tables (`tableRole` `source`) and every group they hold
  (`tableHeldGroups`: an object its key group, plus the group of each mapped field). Master data:
  `groupAvailableIn`, the reading of C4V-KPI-011 (group-level leading systems, consumers and
  receivers; an object-level consumer does not count for a group). Transaction data:
  `factAvailableIn` (`analysis/semantic-model.ts`, shared with C4V-KPI-012): the origin, else the
  header's, or an interface carrying the data or a `partOf` header to the system's target,
  bidirectional source or middleware. A group without a leading system (C4V-MD-001) and
  transaction data without an origin are not checked (as C4V-KPI-011); a `leading` or `origin`
  that does not resolve (C4V-REF-001) counts as none.
- **C4V-SRC-009** reads every field a measure uses (`from`, and every field of the `time`, `by`,
  `where`, `unit` paths that resolve). The field's systems are its group's leading systems or its
  object's origin (else its header's); the check fires only when a table of one of them stores the
  object (it `holds` the object or a group of it, or a non-`references` column stores a field of
  it) and no table of them has a non-`references` column whose canonical `maps` ends at the field.
  At the object; `measure` is a param so the interview's findings parity leaves it out with the
  department's KPI (`apps/server/src/ai/eval/findings-parity.ts`).
- **C4V-SRC-011** reads DWH fact tables (`tableRole` `fact`) and the measures whose `measureFact`
  is transaction data the table `holds` directly (a header is not covered by its lines' fact
  table) and whose `time` resolves; a non-`references` column must map the same canonical path
  (`canonicalMapping`, the mapping's identity). At the table, `measure` as a param.

## Load checks

- **What a load carries** (`rules/src/loads.ts`, `loadedGroups`): the attribute groups both the
  loading table and the table it loads from hold (`tableHeldGroups`); a load whose tables share no
  group is not checked. Only direct loads (`tableDirectLoadSources`, a self-load adds nothing).
  The interfaces are indexed once per check (`carriedData`: what reaches a system, for
  C4V-SRC-003; `tableLoads`: what travels from one system to another, per interface, for
  C4V-SRC-005), so loads and interfaces never multiply.
- **C4V-SRC-003** reads loads of DWH tables from **source** tables only: a load from a staging
  table is judged at the staging table's own loads. Leads (master data: a leading system of the
  group; transaction data: the origin, else the header's) gives nothing; receives (the group
  lineage's `receivers`; an interface carrying the data or a `partOf` header to the system) an
  **info** ("copy, not the leading system": following the wording, for
  every receiver, declared consumer or not); anything else a **warning**, also a declared
  consumer that no interface delivers to. The rule's severity is `warning`; the info is the same
  code with `severity: "info"` (the first code of two severities, as reserved). A
  group without a leading system and transaction data without an origin are not checked (as
  C4V-SRC-001, a `leading` or `origin` that does not resolve counting as none).
- **C4V-SRC-004** reads dimensions with two or more direct loads and the master-data objects they
  `holds` (an object or a group's object). Each table they load from needs a column without
  `references` whose canonical `maps` ends at each key field; for a single key field a column
  ending at a field that references the object counts too (following ADR-0042
  §2's mapping identity: `rechnung.kunde` is the customer's number). Objects without key fields,
  org and date dimensions are not checked. The missing key fields are the param `fields`.
- **C4V-SRC-005** reads every direct load whose two tables' systems differ (`tableSystem`). An
  interface counts when it leads from the source table's system to the loading table's: source to
  target, source to middleware, and target to source of a bidirectional one (following KPI-012's receiving ends plus the sending end the rule "from the source system"
  names). It carries the group or its object, for transaction data the data or a `partOf` header
  (a header carries its lines). One finding per load and group. The check reads `tableLoads`
  (`analysis/table-loads.ts`): its `uncovered` groups are the findings, its `interfaces`
  the covering interfaces the views' loads table shows with their rhythm.
- **C4V-SRC-007** reads fact tables and the transaction data they `holds` directly; the grain is
  its key fields and its headers'. A column (a `references` one counts: a `STICHTAG_KEY` keeps the
  grain) whose canonical `maps` is the single key field keeps it. The missing fields are `fields`.
- **C4V-SRC-010** reads the roles of the derived model (`factRoles`, with its caps). A role is
  covered when a column (a `references` one counts, ADR-0042 §2) maps the role's path or a prefix
  of it in canonical form (a snowflake joins the rest through the dimension). Only the shortest
  uncovered roles are reported (a role behind a reported one is left out), as text (`role`,
  `fieldPathText`). A role that starts at a header field is covered only by the fact table's own
  columns, not through a header table (following the rule "no column for a
  role"). Date fields are C4V-SRC-011's.
- **C4V-SRC-016** reads `ColumnLineage.ambiguous` of the physical layer (`physicalColumnLineage`:
  the nearest load level with a column, then the leading system, the
  origin and a holding table). At the DWH column; the candidates are `columns`.
- **C4V-KPI-012** stays silent for a fact that a DWH fact table (`tableRole` `fact`) of the tool's
  system `holds` directly (the rule "SRC-005 and KPI-012"; a header is not covered by its
  lines' fact table, nor a line by its header's, as in `PhysicalCoverage.facts`).

## Caps against hostile files

The rules read every table and column (only `semanticPhysical` is capped, see
[Physical layer](semantic-physical.md)). Their work and output grow linearly with the file, except
where one finding is a pair of two unbounded sets:

| Cap | Value | What happens beyond it |
|---|---|---|
| `MAX_SRC011_MEASURES_PER_TABLE` (`rules/src/src-011.ts`) | 64 | a fact table is checked for the first 64 measures over its data (by key); a fact's measures are sorted once, so many fact tables cost 64 per table |
| `MAX_CYCLE_KEYS` (`rules/cycles.ts`) | 64 | a C4V-SRC-006 `cycle` (as C4V-KPI-005's, C4V-MD-007's and C4V-ORG-001's) holds the first 64 keys; the searches of a component share a budget of 64 steps per table and load |

C4V-SRC-001 is one finding per table and held group, C4V-SRC-009 one per measure and used field:
both bounded by the text that declares them. `test/rules/src/src-011.test.ts` holds the cap.

The load checks are linear in the file too: C4V-SRC-003 and -005 one finding per load and group
(the loads are written in `loadsFrom`), the interfaces indexed once; C4V-SRC-004 one per load and
held object; C4V-SRC-007 one per fact table and held data; C4V-SRC-010 one per fact table and
role, the roles capped by the derived model (`MAX_ROLE_PATH` 6 fields, `MAX_ROLES_PER_FACT` 500),
computed once per fact and checked against a set of the table's mapped paths
(`test/rules/src/src-010.test.ts` holds the cap); C4V-SRC-016 reads the physical layer, capped
there ([Physical layer](semantic-physical.md)).
