# What depends on a system

`analysis/system-dependents.ts` answers „Was hängt an diesem System?“ for the
web's system page, its Berichtswesen tile and MCP. Derived, never declared (ADR-0015); pure, plain
JSON, every list sorted by key (steps by process, then their written order), no clock. Systems are
compared at system level (`systemOf`): asking for a module or container asks for its system, and a
dependent on a part counts for the system.

## The dependents

| Kind | Depends on the system when | Says why |
|---|---|---|
| `reports` | its tool (`system`) is the system | its KPIs |
| `measures` | the system creates its data's records (`MeasureOrigin.origin`) or leads its attribute group (`MeasureOrigin.leading`), or holds a DWH table or column storing its data or field (`MeasurePhysicalOrigin.dwhTables`, `dwhColumns`); a formula through its operands | `data`, `tables` |
| `steps` | its `system` is on the system (a step by hand is on none) | its declared system |
| `roles` | it performs a step on the system: the step's `role`, else the performer of its BPMN lane (`StepSequence.lanes`, from `stepSequences`); only `role:` performers | its steps |
| `interfaces` | it brings data into the system: as `target`, as `source` of a bidirectional one, as `middleware` (outgoing ones are not listed, the rule "incoming") | `end` |
| `tables` | a DWH table (`tableRole` other than `source`) on the system (`on`), or one loading from the system's tables, transitively (`loadsFrom`, bounded as `TableLineage.sources`) | `on`, `loadsFrom` |
| `localReports` | a report on a `local` tool (`isLocalElement`) that an interface feeds from the system (into the tool, or both ways) | `via`, its KPIs, `caveat: "sourcesNotModelled"` |

A report on the system's own tool is a `reports` entry, never a `localReports` one. The local
report's caveat stands because a local tool has no schema (`local schema` stays out, ADR-0042
§13): only the interfaces that feed it are known.

**Archived processes** (`isArchivedProcess`) are no dependents: neither their steps nor the roles of these count, in
both models of a compare (#851). `archivedProcesses` names those with a step on the system, so that a reader can say it.
A step of a process that only the scenario archives is `removed`.

## The compare with a scenario

`compareDependents(main, scenario, system)` lists `main`'s dependents and marks each by its
counterpart in the scenario (the same key, for a step the same process and step id; ADR-0004: a
scenario is a branch of the same workspace):

- **stays:** the counterpart still depends on the system.
- **moved** („im Szenario umgezogen“): the counterpart exists and no longer depends on it; `to`
  lists the systems it depends on now and did not before (empty when it moved to none, a step
  now done by hand).
- **removed:** no counterpart.

Each kind has its "depends on" systems (its anchors, the table above), so the compare is the same
rule for every kind. A report's anchors on either side are those of both report kinds: its tool's
system and, when the tool is local, the systems feeding it. So a report that switches between a
local tool and a system keeps the system it depends on: an Excel report rebuilt in the ERP that fed
it stays, and so does a BI report moved onto an Excel the BI feeds. A DWH table or an interface gone from the scenario is looked up by what
replaces it: a DWH table with the same `dbt` name, or with the same role and what it stores
(`holds`, `holdsOrg`, `kind`), anywhere; an interface from the same source system carrying some of
the same data. Only what the scenario adds counts as a replacement: an element main already had
is no replacement. With a replacement the mark is computed on the replacements (`replacedBy`, at most
`MAX_REPLACEMENTS`): moved when none of them depends on the system, stays when one still does.
Without one it is removed. Following the demo's scenario (Soll 2027 builds
its own DWH from the same sources in a new schema and moves loads, reports and steps; the
remainder on the old platform stays): new tables in a new schema replace the old ones, which
keys alone could not show.

The demo's `scenario/soll-2027` exercises each mark path on `bi`: its twelve facts and
dimensions are replaced by `bi_eigen_mart`'s by `dbt` name, `erp_bi` and `crm_bi` by `erp_bi_eigen` and
`crm_bi_eigen`, `ma_bi_lead` keeps its key and changes its target, and `bi_mart.dim_kunde` stays
(`packages/engine/test/demo-layer.test.ts`).

`counts` gives per kind `total`, `moved` and `removed`.

## The Berichtswesen tile

`contractEndReports(main, scenario?)` counts the reports whose tool sets a valid `contract_end`
(well-known property, spec §5: a malformed date or a workspace scale counts as none) per platform,
and of them those the scenario runs on another tool (`moved`) or no longer has (`removed`).
Whether the contract ends soon is C4V-VAL-009's question and needs the reference date; the tile's
count does not.

## Caps against hostile files

The lists are linear in the model (each element at most once per kind); the lookups are indexed
once per call and model.

| Cap | Value | What happens beyond it |
|---|---|---|
| `MAX_KPI_OPERANDS` | 64 measures | a KPI's walk through its formula operands (itself included) stops there |
| `MAX_REPLACEMENTS` | 64 | a gone table or interface lists the first replacements by key |

`test/analysis/system-dependents.test.ts` ("dependents: determinism and caps against hostile
files") holds each cap.
