# ADR-0048: A step calls a process

- **Status:** Accepted (the owner merges it before the language work, #486)
- **Date:** 2026-12-23
- **Updated:** 2026-12-26, a work instruction can stand at its step
  ([ADR-0049](0049-documents-belong-to-processes-and-steps.md); see [Update 2026-12-26](#update-2026-12-26))
- **Builds on:** [ADR-0002](0002-own-dsl-with-langium.md) (minor versions only add),
  [ADR-0003](0003-catalog-departments-local-elements.md) (a department owns its folder),
  [ADR-0006](0006-bpmn-files-and-bpmn-js.md) (links live in the DSL by BPMN element id),
  [ADR-0009](0009-first-class-domain-concepts.md) (archived processes),
  [ADR-0021](0021-one-write-path.md) (the "no new errors" gate),
  [ADR-0030](0030-handovers-follow-sequence-flow-reachability.md) (hand-overs inside a process),
  [ADR-0040](0040-business-data-model.md) (soft keywords) and
  [ADR-0043](0043-value-streams-and-process-hand-offs.md) (follow-ups and hand-off hints)
- **Amends:** [ADR-0043](0043-value-streams-and-process-hand-offs.md): the conditions of C4V-VS-004
  and C4V-VS-006 (its update of 2026-12-23)

## Context

A step is sometimes described in full by a process of its own. Goods receipt in Logistics includes
the incoming inspection, which Quality owns and describes. Or one step hides a longer procedure of
the same department. C4visual could not say so: `triggers` means "that process starts after this
one", not "that process runs inside this step, and then I continue". So the two processes stayed
unconnected, or the same steps were described twice.

The forces:

- **Ownership.** Each department describes its own processes. Naming another department's process
  must change nothing there, and must not let one department block another's save.
- **No hidden gaps.** The findings about a step (a Medienbruch, a missing link) must not disappear
  because the step points somewhere else.
- **Compatibility.** Existing workspaces keep their meaning and their findings (ADR-0002).
- **One source for a fact.** The link has to work for processes with and without a drawing, survive
  a new drawing tool, and show in review, diff and history.

## Decision

### 1. `calls` names the process that describes a step

```c4v
step pruefen "Ware prüfen lassen" {
  system wms
  reads pruefbefund
  via qms_wms
  role lager
  calls ware_pruefen   // Quality's process; this one continues afterwards
}
```

- `calls <process>` is a statement of a `step`, with or without a BPMN file, on any flow node (task,
  event, gateway or sub-process). It is **single-valued with one target**: the first one written
  counts, a further one in the same step is C4V-SYN-002, as for `system`.
- The target is any process of the workspace by its global id, in the own department or another one:
  a read-only reference, as with `triggers`. An unknown name is C4V-REF-001, another kind of
  element C4V-REF-002.
- **One statement covers both cases.** Whether a call goes into more detail or to another
  department follows from who owns the called process. No level numbers are stored.
- **"Used by" is derived**, never declared: the steps of other, active processes that call a process.
- `calls` is a **soft keyword** (ADR-0040 §1), written as spec 1.5: it stays an id, a reference and
  a value wherever an earlier workspace used it. The reserved words stay at 57.

### 2. The link is a DSL statement, not a BPMN call activity

The link lives in the `.c4v` file by step id (ADR-0006, root invariant 7). A BPMN call activity is
only one way to *draw* a step; `calledElement` in a file is kept but never read as a link (update
2026-12-23: it is kept while the step is drawn as a call activity; clearing the link in the process
editor gives the task its earlier type back, which has no place for it,
[ADR-0025](0025-bpmn-modeler-saves.md#update-2026-12-23)). Drawing
tools write their own technical ids there, a process without a drawing could not call anything, and
a link inside the XML would be a second source beside `system`, `reads` and `role`.

### 3. The calling step stays an ordinary step

The step keeps its own `system`, `reads`, `writes`, `via` and `role`: they say what it hands over and
needs back. Adding `calls` to a step changes nothing in the Medienbruch analysis (C4V-PR-003,
C4V-PR-005), in the BPMN step coverage (C4V-PR-004) or in the step-based criteria of the maturity
score (steps with a system, handovers, target fit). A step that holds only `calls` counts as mapped,
as any step does, and as a step without a system.

**The limit, stated openly:** data is not followed into the called process. C4visual does not check
that the called process writes what the calling step reads, and a Medienbruch between a step of one
process and a step of the other is not found. The calling step's own `reads`, `writes` and `via` are
the contract between the two, and they are checked like every step's.

### 4. A call answers a hand-off hint, but is no hand-off

- The hint C4V-VS-004 between two processes ends, **in either direction**, when a step of one calls
  the other: the data flow the hint noticed is explained.
- Neither process becomes the other's follow-up or predecessor. A call is no edge of the
  reachability along `triggers`.
- The called process **inherits no stage**. C4V-VS-006 (a core process on no value stream) stays
  silent for a process that an active process with a stage calls: it has its place through its
  caller. The process map still lists it under „Nicht zugeordnet“.
- **Direct calls only.** When A calls B and B calls C, the call from A says nothing about C. If only
  A has a stage, C keeps C4V-VS-006. If A and C are placed on a common value stream, a hint between
  them stays until `triggers`, `notTriggers` or a direct call answers it.
- These two are the only findings a call ends. From spec 1.6 a direct call also answers C4V-DOC-006, when
  the called process has a work instruction ([Update 2026-12-26](#update-2026-12-26)).
- **The maturity score follows the two hints.** An answered hint is no longer open in
  `handOffsResolved` and counts as no follow-up either. A process for which C4V-VS-006 stays silent
  because of a call is left out of `coreProcessesPlaced`: neither placed nor missing, so it does not
  count in the total. A called process that names a stage of its own still counts in
  `processesConnected` like every core process there: it needs a predecessor (except on the first
  stage with a process) and a follow-up (except on the last), and a call is neither.

### 5. Findings

| Code | Severity | Rule |
|---|---|---|
| C4V-PR-010 | warning | A process that calls itself, directly or through other processes. Reported at each active process on a loop, with one shortest loop through it, as C4V-KPI-005 gives it |
| C4V-PR-011 | warning | An active process that calls an archived one (`lifecycle end_of_life`). Reported at the caller, once per archived process |

- **A loop is a warning, not an error.** An error would let the gate of ADR-0021 refuse one
  department's save because of another department's call.
- **Archived processes.** An archived process's own calls count for nothing: no loop, no "used by",
  no effect on the two hints. An archived process that is still called keeps its "used by", so the
  callers are visible.
- **Removing** a called process breaks the reference (C4V-REF-001) and is refused as for
  `triggers`. **Archiving** it stays possible and gives the callers C4V-PR-011.

### 6. Who writes what

`calls` sits in the calling department's own process, in its own folder. No exception to the folder
rule is needed (unlike [ADR-0026](0026-keyuser-maintained-by.md) and
[ADR-0041](0041-keyuser-fields-of-department-data.md)), and the called department is not asked: it
sees who uses its process. The edit operation is an amendment of
[ADR-0022](0022-semantic-edit-operations.md) (#488).

### 7. How deep to go

Give a step a process of its own when it **has another owner**, **is used in more than one place**,
or **makes the diagram hard to read**. Stop where one role finishes the step in one go in one system.
The click-by-click work instruction is no process: from spec 1.6 it is a document at the step, in
C4visual or linked from there ([ADR-0049](0049-documents-belong-to-processes-and-steps.md)). A called
process normally names no stage: it runs inside its caller's.

### 8. The AI review of a value stream sees the link

A call ends a hint, so the AI review report ([ADR-0045](0045-value-stream-ai-review-report.md)) would
see one process write what the other reads without a follow-up or a hint, and take it for a gap.
Decided with the owner on 2026-12-23: its context names the called process per step (key and name),
and the prompt says that a linked process is no missing hand-off (#497, with an update of ADR-0045).

## Further decisions

Points of detail that follow from the above:

- `calls` and `triggers` may name the same process (it runs inside a step *and* another round starts
  afterwards): no finding, and the follow-up counts as any follow-up. `calls` beside `notTriggers` is
  redundant, not wrong.
- An unresolved `calls` stays a dangling key and relates nothing, as every unresolved reference.
- The review status of the two processes is independent: an approved process may call a draft. The
  process page shows it; it is no finding.
- "Used by" is ordered by the calling process's key, then the step's id.

## Not in this version

- Following data and Medienbrüche into the called process, or comparing the inputs and outputs of
  the two.
- One step that calls several processes: their order and branching belong in the diagram.
- Versions of a called process. (Documents at a step came with spec 1.6,
  [ADR-0049](0049-documents-belong-to-processes-and-steps.md).)
- The interview assistant neither asks about linked processes nor writes `calls`; that would change
  its data notice ([ADR-0017](0017-interview-assistant.md)) and needs a story of its own. Its fixed
  instructions only say what a link it reads means: inside the step, no follow-up (#523). No AI
  draft writes the statement either (#488), and the AI context pack stays unchanged (#492).

## Consequences

- Every workspace written for spec 1.0 to 1.4 compiles with the same meaning and the same findings:
  C4V-PR-010 and C4V-PR-011 need a `calls`.
- Two departments describe one flow without describing the same steps twice, and the owner of a
  shared process sees who depends on it.
- A reader must know that the link is a pointer, not a checked contract. The process page and the
  MCP tools say so where the link shows.
- The language work (#486), the rules (#487), the edit operation (#488), the process page (#489),
  the forms (#490), the drawing (#491), the MCP tools (#492), the demo company (#493), the guides
  (#494) and the AI review (#497) build on this record.

## Alternatives considered

- **Reading BPMN call activities** (`calledElement`): see section 2. ADR-0043 left call activities as
  a possible later source of *hints*; that stays open.
- **Reusing `triggers`**: it says what comes afterwards. Mixing "inside" with "after" would make
  every follow-up on the process map ambiguous.
- **A parent on the called process** (`partOf`) or level numbers: allows one parent only, so a
  process shared by two callers could not be described, and the levels would need upkeep.
- **The called process declares its users**: two departments would maintain one fact and could
  disagree (ADR-0043 rejected `after` for the same reason).
- **A loop as an error**: section 5.
- **Letting a call resolve a Medienbruch or a missing system**: it would hide real gaps behind a
  link nobody checks.
- **Calls as edges of the reachability for hints**: it would silence many hints nobody has answered.

## Update 2026-12-26

Update 2026-12-26 ([ADR-0049](0049-documents-belong-to-processes-and-steps.md), spec 1.6, #552): section 7
said that the click-by-click work instruction stays in the company's document system, and links from a step
to documents were not in this version. Now a `document` belongs to a step or a process, as a Markdown file
in the department's folder or as a link to the other system.

- **How deep to go does not change.** Where one role finishes the step in one go in one system, the
  process ends and the instruction begins.
- A document describes the steps of its own department's processes only. A step that another department
  describes calls that department's process, and that process carries the document.
- So a call ends a third finding: a process whose step calls a process with a work instruction gets no
  C4V-DOC-006. Direct calls only, as for the two hints of section 4.
