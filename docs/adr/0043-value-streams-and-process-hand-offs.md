# ADR-0043: Value streams and process hand-offs

- **Status:** Accepted (the owner merged it, #240, before the language work, #228; the points of
  detail are marked in [Further decisions](#further-decisions))
- **Date:** 2026-12-05; updated 2026-12-12 ([value stream targets](#update-2026-12-12-value-stream-targets-spec-14), #407)
  and 2026-12-23 ([calls between processes](#update-2026-12-23-calls-between-processes-spec-15), #485)
- **Builds on:** [ADR-0002](0002-own-dsl-with-langium.md) (minor versions only add),
  [ADR-0003](0003-catalog-departments-local-elements.md) (the catalog is IT's, a department owns
  its folder), [ADR-0015](0015-derived-views.md) (views are derived),
  [ADR-0030](0030-handovers-follow-sequence-flow-reachability.md) (hand-overs inside a process),
  [ADR-0040](0040-business-data-model.md) (soft keywords, `SOFT_KEYWORDS`) and root invariants 1
  (git is the source of truth), 2 (a pure, deterministic pipeline) and 3 (stable ids, rename is
  a refactoring)
- **Amendments it needs**: [ADR-0003](0003-catalog-departments-local-elements.md) (the
  catalog-only namespaces `valueStream` and `stage`, its amendment of 2026-12-05) and, each in its own story of milestone v0.3.0,
  [ADR-0022](0022-semantic-edit-operations.md) (the operations for stages and follow-ups, #230)
  and [ADR-0017](0017-interview-assistant.md) (the interview asks where a process sits and what
  follows it, #239)

## Context

Most manufacturing companies think of their core work as one end-to-end flow, **Order-to-Cash**
(Anfrage → Angebot → Auftrag → Planung → Fertigung → Versand → Faktura → Zahlung), with local
variations; many also know Procure-to-Pay or Plan-to-Produce. C4visual knows processes per
department, their steps, systems and data, and the hand-overs between systems inside a process
(ADR-0030). It does not know where a process sits in that end-to-end flow, nor which process
starts after it. So a department cannot see who it hands work to, and nobody sees the gaps between
departments: an order that Innendienst enters and that Buchhaltung needs, with no agreed hand-off.

The forces:

- **Compatibility.** Spec 1.0 promises that later 1.x releases read existing workspaces with the
  same meaning; a new keyword must not collide with an identifier allowed before (ADR-0002,
  ADR-0040 §1). `stage` and `triggers` are plausible ids and property keys today.
- **Ownership.** The value stream is shared by every department, so IT/Experts maintain it, as
  the catalog (ADR-0003). Each department knows its own processes: where they sit and what
  follows them.
- **Git is the source of truth.** A placement, a declared follow-up and a declined hint are
  architecture facts that diff, review and history must show (invariant 1).
- **Low noise.** Hints derived from the data flows are only useful when they are few and right;
  existing workspaces must get no new findings until they adopt the feature.

## Decision

### 1. Value streams with ordered stages, in the catalog

```c4v
valueStream o2c "Order-to-Cash" {
  description "Vom Kundenkontakt bis zum Zahlungseingang"
  stage anfrage "Anfrage"
  stage angebot "Angebot"
  stage auftrag "Auftrag"
}
```

- `valueStream <id> "<name>" { stage <id> "<name>" … }` is a **catalog** declaration only:
  never in a department file (C4V-FILE-002, as every catalog kind) and never `local` (the grammar
  has no `local valueStream`). A stage may carry the common attributes (`description`, `tags`,
  `url`, `properties`) in a block; stages do not nest.
- **The declared order is the stage order.** An install may declare any number of value streams;
  each is fully its own (names, number of stages). The value streams themselves are ordered by
  file path, then position: the first is the one a view shows first.
- **Two new namespaces:** `valueStream:<id>` and `stage:<stream>.<stage>`. A stage is a part of its
  value stream, addressed by its dot path (`o2c.auftrag`), like a masterData group. The same stage
  id twice in one stream, or a value stream id twice, is C4V-ID-001. Rename (F2) follows both.
- **Order-to-Cash is a starter, not built in.** A workspace without a `valueStream` has none.
  The starter (#234) writes an ordinary catalog file through the one write path (ADR-0021), which
  the company then edits like any other; nothing about a value stream lives outside git.

### 2. A process names its place: `stage`

```c4v
process auftrag_erfassen "Auftrag erfassen" {
  category core
  stage o2c.auftrag
  triggers bedarf_planen, lieferung_kommissionieren
}
```

- `stage <stream>.<stage>` places the process on a stage. The statement takes one reference,
  always by the full path, and may be repeated: **at most one stage per value stream**, so one
  process may sit in several streams (Order-to-Cash and Procure-to-Pay both reach a
  „Wareneingang“). A second stage of the same stream is C4V-VS-002 (warning); the first written
  counts.
- Placement is optional. A management or support process (`category management|support`) may be
  placed too; the process map draws those in their bands (section 6), not on a stage.

### 3. Follow-up processes: `triggers`; predecessors are derived

- `triggers <process>, …` names the processes that start after this one: its own department's or
  another's (a read-only reference by the global process id, as a step's `role` may name another
  department's role). Any category, any value stream.
- **Predecessors are derived** as the inverse of `triggers`. There is no second keyword: one
  statement, written once by the department whose process hands over, so the two ends can never
  disagree.
- A process that triggers itself is C4V-VS-003 (warning); the entry is ignored. A repeated
  target counts once.

### 4. Hand-off hints derived from the data flows

A **hand-off hint** says: process B looks like a follow-up of process A, but A does not declare
it. B is a hint for A when all of these hold:

1. A step of A writes **transaction data** that a step of B reads, A ≠ B. A step that writes a
   header writes its lines (spec §14). Master data makes no hint: it is read everywhere and
   maintained by support processes, so it would only add noise.
2. A and B are placed on **a common value stream**, and on that stream B's stage is not before
   A's (a hint never points backwards).
3. Neither is a management or support process.
4. B is not reachable from A along declared `triggers` (directly or through other processes), and
   A is not reachable from B: a later reader of the order behind a declared chain is no missing
   hand-off.
5. A does not decline B with `notTriggers` (section 5).

A hint is the info C4V-VS-004 at A's process, with B and the data as params: A's department is
the one that can answer it, by declaring `triggers` or `notTriggers` in its own process. The
derivation reads only declarations; it never guesses from names. A process reports at most 64
hints, the first by B's key.

### 5. Declining a hint for good: `notTriggers`

```c4v
process auftrag_erfassen "Auftrag erfassen" {
  stage o2c.auftrag
  triggers lieferung_kommissionieren
  notTriggers auftrag_aendern   // the customer asks for a change, the order entry does not start it
}
```

- `notTriggers <process>, …` declares that this process does **not** hand over to the processes
  named, even though the data flows suggest it. It ends the hint C4V-VS-004 for that pair.
- It is a **DSL statement, not app data** (invariant 1): a declined hint is a decision about the
  architecture, visible in review, diff and history, and it travels with the workspace (clone,
  mirror, snapshot, scenario). A dismissal stored in PostgreSQL would vanish from all of them.
- `notTriggers` naming a process that the same process also `triggers` is C4V-VS-007 (warning):
  `triggers` counts. Naming itself is C4V-VS-003, as for `triggers`.

### 6. Findings, and no new findings before adoption

A new area `C4V-VS-*` (codes reserved here; the rules, messages and §15 rows land with #229):

| Code | Severity | Rule |
|---|---|---|
| C4V-VS-001 | warning | Two stages of one value stream share a display name |
| C4V-VS-002 | warning | A process placed on two stages of one value stream; the first written counts |
| C4V-VS-003 | warning | A process that `triggers` or `notTriggers` itself; the entry is ignored |
| C4V-VS-004 | info | Hand-off hint: a step of the process writes transaction data that a step of another process reads, and no `triggers` or `notTriggers` says whether it hands over (section 4) |
| C4V-VS-005 | info | A stage no process is placed on |
| C4V-VS-006 | info | A core process (`category core` or no category) placed on no value stream, while the workspace declares one |
| C4V-VS-007 | warning | A process that both `triggers` and `notTriggers` the same process; `triggers` counts |
| C4V-VS-008 | warning | A value stream without stages |
| C4V-VS-009 | warning | An active process `triggers` an archived one (`lifecycle end_of_life`; ADR-0009 update 2026-12-06, #272) |

The duplicate ids of a stage or value stream are C4V-ID-001, a value stream in a department file
C4V-FILE-002, unknown or wrong-kind references C4V-REF-001/002, as everywhere.

**Adoption.** Every rule about placement and hints needs a value stream: C4V-VS-004, -005 and -006
fire only once the workspace declares at least one `valueStream`. The other codes are about the
new statements themselves. So an existing workspace keeps exactly its findings until it adopts the
feature.

### 7. Soft keywords

`valueStream`, `stage`, `triggers` and `notTriggers` are **soft keywords** (spec 1.3), added to
`SOFT_KEYWORDS` and the grammar's `Id` rule at once, exactly as ADR-0040 §1 describes: they stay
valid ids, references, path segments, `properties` keys, BPMN ids and values wherever spec 1.0–1.2
allowed them. The reserved-word list stays at the 57 keywords of spec 1.0. `trigger` (interfaces,
reports) keeps its 1.0 role; `triggers` is a word of its own. As declaration ids, the camelCase
`valueStream` and `notTriggers` get C4V-ID-002 like any camelCase id.

### 8. Authorization

- **Value streams** are catalog files: Experts and admins maintain them (ADR-0003), through every
  channel of the one write path.
- **`stage`, `triggers` and `notTriggers`** sit in the department's own process, in its own
  folder: a department sets them for its own processes and never for another department's. No
  exception to the folder rule is needed (unlike ADR-0026 and ADR-0041): naming another
  department's process or a catalog stage is a read-only reference. KeyUsers do it through guided
  forms and proposals (the operations are #230's ADR-0022 amendment), the interview since
  ADR-0017's update of 2026-12-06 (#239).

### 9. Derived views

The **process map** is derived (ADR-0015), never declared: for a chosen value stream, its stages
in declared order as columns, the departments owning the placed processes as rows (sub-departments
under their parent by `partOf`), the processes in the cells; management and support processes as
bands above and below; core processes without a stage in a row „Nicht zugeordnet“. An area filter
is a department with its sub-departments (from `partOf`). Follow-ups, predecessors and hints are
relations of the model that the map and the process page („Vorher / Nachher“) highlight. The
layout is arithmetic and deterministic (#231), like the capability map's value-chain columns.

## Further decisions

Following the issue and the decisions above, these points of detail are settled:

- A stage is referenced only by its full path `<stream>.<stage>`; a bare stage id is C4V-REF-001
  with the full path as suggestion (following the keys `stage:<stream>.<stage>`).
- Processes without `category` count as core for C4V-VS-006 and for hints (most workspaces leave
  the category out; following the map, which draws them on the stages).
- Hints use exact transaction data plus the header → line rule of spec §14, not ADR-0030's
  approximate granularity of master-data groups (master data makes no hint at all).
- The noise rules are: transaction data only, a common value stream, no backwards hint, no
  management or support process, nothing reachable along `triggers` in either direction (following
  the issue's examples and the low-noise force).
- The decline keyword is `notTriggers`, beside `triggers` in completion and in the file, rather
  than a separate vocabulary (`independentOf`, `noHandOff`), which a reader would have to learn
  apart.
- The cap of 64 hints per process follows the other walks' caps (spec §14), so a hostile file
  cannot make the compile slow.

## Update 2026-12-12 — the AI review report

A value stream offers its readers, beside the rule-based maturity score (#396), an AI review report
([ADR-0045](0045-value-stream-ai-review-report.md), #397): strengths, weaknesses and ideas about
its process design, started by an Expert or admin on `main`'s head and kept as app data. Two
points touch this decision:

- **Shared processes.** A process stands on several value streams with one stage each, while its
  `triggers`, `notTriggers` and step links are global (§ Decision). The review's context lists the
  other value streams of each process, and a point that suggests changing such a process names
  them (`alsoAffects`, „betrifft auch“), so a fix for one stream is not mistaken for a local one.
- **Nothing here changes.** The report reads the hand-offs and hints this ADR derives; it adds no
  keyword, no finding and no edit operation, and it never changes the model.

## Consequences

- Every workspace written for spec 1.0–1.2 compiles with the same meaning and the same findings.
- Departments see who they hand work to and who hands to them; the gaps show as hints in the
  department that can close them.
- Each answer to a hint (`triggers` or `notTriggers`) is a reviewed change in git.
- The demo company (#236) should contain at least one real hint, so the feature shows what it is
  for; with transitive suppression, a reader behind a declared chain is no hint.
- The language work (#228), rules (#229), edit operations (#230), views (#231), the pages
  (#232, #233), the starter (#234), the exports and MCP read tools (#235), the demo (#236), the
  docs (#237) and the interview (#239) build on this record.

## Alternatives considered

- **Reusing the capability map** (capabilities as stages): rejected by the owner. Capabilities say
  what the company can do, not the order in which an order flows; a capability is not a step of a
  flow, and a process may support several capabilities across the stream.
- **Stages as process properties or tags** (`properties { stage "Auftrag" }`): no stable key, no
  order, no rename, no check for typos.
- **Value streams listing their processes** (`stage auftrag { processes auftrag_erfassen }`): one
  place to read, but every department would have to edit the catalog to place its own process,
  against ADR-0003's ownership; the process names its place instead.
- **Declared predecessors** (`after`), or both directions: two statements in two departments for
  one hand-off can disagree, and the review must check both; one direction, written by the
  handing department, cannot.
- **Hints dismissed as app data** (a table in PostgreSQL): invisible in review and history, lost
  in clones, mirrors, snapshots and scenarios (invariant 1).
- **Hints from master data too, or without the noise rules:** in a real Order-to-Cash nearly
  every process reads the customer and the order, so every process would get a hint for every
  later one.
- **Hints from BPMN call activities or message flows across processes:** BPMN stays pure and
  per process (ADR-0006); may be a later, additive source.

## Update 2026-12-12: value stream targets (spec 1.4)

The maturity score (#396) measures how complete and consistent a value stream is, not whether it
heads where the company wants: a stream that runs in spreadsheets and e-mail can score well.
Decided with the owner on 2026-12-12 (#407):

- **The target is model, not app data.** A value stream and each stage may state `expects
  category <category>, …`, `expects system <system>, …`, `avoids category …`, `avoids system …`
  and `guideline "<text>"` (repeatable; spec 1.4, §13 "Value stream targets"). They live in the
  catalog with the value stream, so they are reviewed in proposals, diffed, and may differ per
  scenario (a Soll can tighten them). Never in a department, never `local`.
- **Inheritance.** A stage's own `expects` (categories and systems together) replaces its
  stream's for that stage; `avoids` and guidelines add up, the stream's first. Avoided wins over
  expected. A system counts with its modules; `expects system` and `avoids system` accept
  `system`s only (C4V-REF-002 otherwise); a category is checked like a system's `category`
  (C4V-VAL-002 for a near miss).
- **Soft keywords.** `avoids`, `expects` and `guideline` join `SOFT_KEYWORDS` and the `Id` rule
  exactly as in section 7; the reserved words stay at 57.
- **C4V-VS-010** (info, reserved in #407): a step with a system of an active process placed on a
  stage runs outside that stage's target (`targetMiss` `outside`) or in an avoided system or
  category (`avoided`); one finding per step, at the process, for the first stage in the value
  streams' order it misses. Direction, not a rule, so info only. It fires only on a value stream
  that states `expects` or `avoids`: an existing workspace keeps its findings until it adopts a
  target (as section 6's adoption rule).
- **The „Zielbild“ dimension** of the maturity score (`targetFit`): the share of the steps with
  a system, on the stages with a target, that run in an expected system or category; a step on an
  avoided or a `local` system misses. It is present only when the stream states a target; it then
  weighs **15** beside the 100 of the six others (the score divides by the weights present, so
  every other dimension's share shrinks by 100/115, and the readers show each weight as that
  share). A stream without a target scores exactly as before.
- **Readers.** The process map's stage heads carry the target as their tooltip; MCP's
  `get_process_map` and `get_value_stream_maturity` return it per stage; the AI report (#397)
  reads `expects`, `avoids` and the guidelines as context.

Considered and not chosen: targets as app settings (invisible in review and scenarios, against
invariant 1); company-wide principles in the `company` block (a later story); targets for data
(the leading systems of Stammdaten already say where data belongs); warnings (a target is
direction, and a company adopting one should not see its workspace turn yellow).

## Update 2026-12-23: calls between processes (spec 1.5)

A step can call the process that describes it in full (`calls`,
[ADR-0048](0048-a-step-calls-a-process.md), #485). A call is no hand-off, but it explains the data
flow between the two processes, so two conditions change:

- **C4V-VS-004** (section 4) gets a sixth condition: neither process has a step that `calls` the
  other. A call answers the hint in either direction, beside `triggers` and `notTriggers`.
- **C4V-VS-006** (section 6) stays silent for a process that an active process with a stage calls:
  the called process has its place through its caller. It inherits no stage and stays under „Nicht
  zugeordnet“ on the process map.
- Both look at **direct calls only**. A call makes neither process a follow-up or predecessor of the
  other and is no edge of the reachability along `triggers`.
- **The maturity score follows:** an answered hint is no open hand-off in `handOffsResolved` (and no
  follow-up), and a process silent under C4V-VS-006 because of a call is left out of
  `coreProcessesPlaced`: neither placed nor missing, so it does not count in the total.
- The adoption rule of section 6 holds unchanged, and a workspace without `calls` keeps its
  findings and its scores.
