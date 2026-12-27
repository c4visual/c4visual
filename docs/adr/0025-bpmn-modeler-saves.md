# ADR-0025: BPMN files saved by the modeler

- **Status:** Accepted
- **Date:** 2026-11-05
- **Extends:** [ADR-0006](0006-bpmn-files-and-bpmn-js.md) (the modeler) and
  [ADR-0007](0007-editing-dsl-and-guided-forms.md) (minimal text edits). **Qualifies:** core
  invariant 4 in the root `CLAUDE.md`.
- **Updated:** 2026-11-08, the translate module (a clarification; see [Update 2026-11-08](#update-2026-11-08))
- **Updated:** 2026-11-17, the interview and drawn diagrams (see
  [Update 2026-11-17](#update-2026-11-17))
- **Updated:** 2026-12-23, a step linked to a process is drawn as a call activity (see
  [Update 2026-12-23](#update-2026-12-23))
- **Updated:** 2026-12-27, the documents of tasks that leave the drawing (see
  [Update 2026-12-27](#update-2026-12-27))

## Context

ADR-0006 puts a bpmn-js modeler in the browser, so KeyUsers draw their processes and link
the tasks to systems and data in a side panel. ADR-0007 and invariant 4 forbid whole-file
regeneration or pretty-printing for UI edits: forms, linking and AI produce minimal `TextEdit`s
through the `dsl` edit API.

A drawing cannot be saved that way. bpmn-js keeps the diagram as a moddle object tree, not as
text, and `saveXML` serialises the whole tree again. Nothing maps a moved shape back to a text
edit of the original XML. Without a recorded exception, the modeler either breaks invariant 4 or
cannot exist, and "linking only, no drawing" would contradict ADR-0006 (KeyUsers draw processes).
So the question is not whether a modeler save rewrites the `.bpmn`, but when, and what it keeps.

What a re-serialisation through bpmn-moddle keeps is known: every element and attribute it reads,
including unknown (vendor) elements and attributes with their namespace declarations. It drops
what the object tree has no place for: XML comments, whitespace and line breaks, attribute order.
It also leaves out attributes whose value equals the BPMN schema default (moddle-xml does not
serialise default values, e.g. `cancelActivity="true"`); the meaning is unchanged. The example's
`order-to-cash.bpmn` starts with such a comment.

## Decision

### When the `.bpmn` is written

- **The `.bpmn` is rewritten only when the drawing changed**: the modeler's command stack is not
  back at the state it loaded (any shape, label, flow or lane change; undoing everything clears
  it). A save that only changed links touches only the `.c4v` and leaves the `.bpmn`
  byte-identical.
- The `.c4v` changes are [ADR-0022](0022-semantic-edit-operations.md) operations (`linkStep`, `setLanePerformer`, `removeStep`,
  `setProcessBpmn`), planned through the `dsl` edit API into minimal `TextEdit`s; the `.c4v` is
  never regenerated.
- One save is one `FileChanges` with both files when both changed (the `.c4v` links and the
  `.bpmn` drawing), with origin `bpmn` ([ADR-0021](0021-one-write-path.md)). Links to BPMN ids the drawing no longer has
  are removed in the same change and listed in the save dialog: orphaned step links with
  `removeStep`, orphaned lane links by clearing the lane's performer (`setLanePerformer`).
- On `ref_changed` the operations are re-planned against the new head (ADR-0022); the `.bpmn`
  follows the pick-one rule below.
- A new diagram for a process without one is a new `.bpmn` file from a template with
  deterministic ids, written together with the `bpmn "…"` line of the process.

### How it is written

- bpmn-js serialises with **`saveXML({ format: true })`**: UTF-8, the XML declaration, indented,
  LF line endings.
- Before serialising, the modeler sets **`exporter="C4visual"`** and `exporterVersion` (the
  running C4visual version) on `bpmn:definitions`, replacing what an earlier tool wrote there.
- The modeler uses **bpmn-js's default modules only**: no properties panel, no moddle extension
  (Camunda, Zeebe, …), no custom attributes (invariant 7). A save declares no namespace the input
  did not declare.

### What a save keeps and what it does not

| Kept | Not kept |
|---|---|
| Element ids, names, types | XML comments |
| Pools, lanes, flow nodes, sequence and message flows | Formatting: whitespace, indentation, line breaks |
| Diagram interchange (shapes, edges, label bounds) | Attribute order and quoting |
| Vendor extension elements and attributes with their namespaces | The previous `exporter` / `exporterVersion` |
| Text annotations and `documentation` | Attributes written with their BPMN default value (e.g. `cancelActivity="true"`); the meaning is unchanged |

- The first drawing save of a hand-written or imported file therefore changes nearly every line;
  later saves of a file the modeler wrote change only what was drawn.
- **Reviews use the semantic diff and the BPMN diff, not the text diff.** The model's semantic
  diff shows changed links; the structural BPMN diff (flow nodes, lanes and flows added, removed,
  renamed, retyped, moved between lanes) shows the drawing. The raw XML diff stays available to
  Experts but is not the review basis.
- A `.bpmn` changed on both sides of a merge is never merged as text: the whole file is a
  conflict, and the Expert keeps one side ([ADR-0023](0023-change-proposal-workflow.md) resolves conflicts per file; for a `.bpmn`
  the "edited text" resolution is not offered). `git merge-tree` merges non-overlapping hunks
  cleanly, so the rule is enforced explicitly: the proposal service (review, merge and refresh)
  treats every `*.bpmn` changed between the merge base and both heads as conflicted even when
  merge-tree reports it clean, and accepts only the proposal side or the target side as its
  resolution. The browser editor's update after `ref_changed` classifies such a file the same
  way. A save whose `.bpmn` changed upstream since it was loaded does not merge either; the user
  picks one version.

### Ids

- **Existing BPMN ids are never changed** (invariant 3): the modeler has no id field, and the
  replace menu (task → user task, gateway → other gateway, …) keeps the element's id, which the
  modeler's tests pin. The DSL links by these ids (ADR-0006), so a type change keeps its links.
- New elements get the ids bpmn-js generates (`Activity_…`, `Gateway_…`, `Flow_…`); once saved,
  they are stable like any other id. Deleting an element and drawing a new one is a removal plus
  an addition, never a rename.

### What the modeler does not do

- **Processes declared only in the DSL** (steps in order, no BPMN) get no drawing from their
  steps. A generated diagram for them comes with the interview assistant's BPMN
  drafts, from `packages/bpmn` (ADR-0017). The modeler offers an empty template only for
  processes without BPMN and without steps.
- A `.bpmn` without diagram interchange (some Bizagi exports) cannot be shown by bpmn-js, so it
  cannot be drawn, and the modeler never invents DI. The process editor page
  (`/r/$ref/process/$id/edit`) then shows a notice instead of the canvas, plus the step-linking
  panel listing the file's tasks: step and lane links go through the same operations and the
  same save, which never writes the `.bpmn`. Experts can also use the DSL editor. The journey's
  step-link form stays for processes without BPMN only.
- `packages/bpmn` reads only, beside the interview's generator (ADR-0017). Within the app UI,
  the modeler is the only part that re-serialises an existing `.bpmn`. The new-diagram template
  (`apps/web`) and the drafts write new files; uploads and git pushes carry files as given
  (ADR-0021). `packages/bpmn` tests the round trip.

## Consequences

- Invariant 4 reads: `.c4v` edits are targeted `TextEdit`s; `.bpmn` files saved by the modeler
  follow this ADR. ADR-0007's ban on whole-file regeneration holds for every `.c4v` and for every
  UI edit except a modeler drawing save.
- The first drawing save drops the comments in the example's `order-to-cash.bpmn` (and in any
  hand-written file). Authors who need notes in a diagram use BPMN text annotations or
  `documentation`, which are kept.
- Files round-trip through external tools as before (ADR-0006): ids stay stable, and vendor
  extensions written by Signavio, ADONIS, Bizagi or Camunda Modeler survive a C4visual save.
- A round-trip guard in `packages/bpmn` (parse, serialise with `format: true`, parse again) must
  give the same parse result and step order for every fixture, keep vendor elements and
  attributes, and add no namespace. The modeler view tests pin the id rules and the exporter.
- The save and review UI need `diffBpmn` next to the semantic diff, and proposal review, merge
  and refresh as well as the editor's update after `ref_changed` must treat a `.bpmn` changed on
  both sides as one conflict, tested with two non-overlapping edits to one `.bpmn`.
- Text diffs of `.bpmn` files in plain git tools look large after the first save; reviewers in the
  app are not affected.

## Alternatives considered

- **Linking only, no drawing:** keeps every `.bpmn` byte-identical, but contradicts ADR-0006
  (KeyUsers draw processes in the browser) and leaves every drawing change to external tools.
- **Text-patching the original XML** (map each command to a minimal XML edit): would keep
  comments and formatting, but means a second serialiser for every bpmn-js command (moves,
  re-routed flows, label bounds, lane resizes) next to bpmn-moddle. Large, fragile, and it buys
  only comments and whitespace.
- **Rewrite on every save, also link-only:** simpler to build, but every link change would touch
  the `.bpmn`, reformat a hand-written file without any drawing change, and make conflicts on the
  `.bpmn` far more common.
- **Serialise without `format: true`:** one long line; no reviewable text diff at all and worse
  for external tools and plain git.
- **Editable ids in a properties panel:** an id change silently breaks every DSL link to it
  (invariant 3), and the properties panel brings vendor-specific modules. Renaming a BPMN id, if
  ever needed, is a refactoring that rewrites the DSL references too.

## Update 2026-11-08

Update 2026-11-08: besides bpmn-js's default
modules the modeler gets one module, `modelerTranslateModule`
(`packages/diagram-ui/src/bpmn/modeler-translate.ts`). It only replaces diagram-js's
`translate` service with the German and English UI texts (ADR-0011). It adds no behaviour, no
moddle extension and nothing to a save, and it changes no decision, so it needs no superseding ADR.

## Update 2026-11-17

Following the interview's live run
([ADR-0017, update 2026-11-17](0017-interview-assistant.md#update-2026-11-17--one-draft-step-per-answer-consistent-diagrams-own-open-points)).
This ADR lets the modeler rewrite a `.bpmn` only when its drawing changed, through a person's save.
The interview assistant has no drawing and no modeler: it never writes a `.bpmn` that it did not
generate itself in the same interview.

- **Generated diagrams:** a diagram the interview generated is generated again from its changed
  structured description when a step is renamed, gets another performer or is removed, and when a
  lane's performer changes. That file is the interview's own artifact until the proposal is
  merged, so no drawn layout is lost.
- **Drawn diagrams:** for a process whose `.bpmn` exists on the interview's base, the interview
  changes only the DSL: links and performers of existing steps and lanes. A renamed, new, removed
  or reordered step would make the DSL disagree with the drawing (a DSL step name wins over the
  drawn label), so it is refused and recorded as an open point (`drawn_diagram`) for the Expert,
  who changes the drawing in the modeler under the rules above.

## Update 2026-12-23

Following [ADR-0048](0048-a-step-calls-a-process.md) (`calls`) and #491. BPMN readers expect a step
that another process describes to look like a call activity, so the process editor draws it as one.
The link itself stays in the `.c4v`.

- **A link change that redraws a task is a drawing change.** Setting a called process in the
  process editor draws the task, of any type, as a `bpmn:CallActivity`; clearing it gives the task its
  earlier type back. That save writes the `.bpmn` as well as the `.c4v`, and the first one of a
  hand-written file rewrites it like any drawing change. Every other link-only save still leaves
  the `.bpmn` byte-identical, also one that only names another process for a call activity.
- **The type given back** is the one the task had before it was linked in this session, else the one
  it had when the editor loaded, else a plain task. So a step that was already linked and drawn as
  a call activity at load becomes a plain task, and a call activity that had no link stays one. A
  call activity without a link is valid. One exception: a task that was linked and cleared in this
  session, then made a call activity by hand and linked again, gets its first type back when it is
  cleared again; the editor cannot tell it from the undone redraw of the cleared link.
- **A link set before the canvas has the diagram** (it is still loading, also after a language
  switch) is drawn once it has, and the save waits for it. **During a label edit** the redraw waits
  until the user ends the edit, on this task or another.
- **Never redrawn:** events, gateways and sub-processes; an element that is a call activity already;
  a task that a flow from an event-based gateway reaches (BPMN allows only receive tasks and catch
  events there); a file without diagram interchange, which has no canvas. Their link is
  saved in the `.c4v` alone, and in a drawn diagram the marker shows it. A step linked outside the editor (the DSL
  editor, git, MCP), or whose link is applied again onto another version of the drawing, keeps its
  drawing until its link changes in the editor.
- **A diagram C4visual generates** from the steps of a process without one ("Diagramm erzeugen")
  draws every step that has `calls` as a `bpmn:callActivity` from the start (added 2026-12-24, #522):
  there is no drawing yet whose look could be kept. Ids, names, flows and links are the same either
  way. The interview draws through the same generator: a process it describes itself has none, since
  it sets no call, but when it draws the diagram of an existing process without one, the steps that
  already have `calls` are drawn as call activities too, also when a later change redraws it.
- **Undo covers the drawing only,** as for every link. The redraw is one command of the modeler;
  undoing it leaves the link and its marker. With no other drawing change left, the save then
  leaves the `.bpmn` byte-identical.
- **How:** a command of our own (`packages/diagram-ui/src/bpmn/retype-activity.ts`), registered on the
  modeler's command stack. It changes the type in place: in the XML only the element's tag
  changes. bpmn-js's replace, which the replace menu uses, is no option here: it resets the
  size to 100 x 80 and drops vendor extension elements and attributes, which the table above
  promises to keep. It is no additional module and no moddle extension, so "default modules only"
  holds.
- **What a type cannot hold leaves the file:** a user task's `implementation` and `rendering` (with
  the vendor form data inside it), a script task's `script` and `scriptFormat`, and the
  `calledElement` of a call activity whose link is cleared. ADR-0048 keeps `calledElement` and
  never reads it; a plain task has no place for it. Until the diagram is imported again, changing
  the type back writes the value again. The save dialog and the linked-processes guides say so.

## Update 2026-12-27

A task may have documents ([ADR-0049](0049-documents-belong-to-processes-and-steps.md)), also one without a `step`
(#562):

- **A save takes the `describes` lines of deleted tasks along,** in the same `FileChanges` as the drawing, as it does
  with orphaned links. The save dialog names the documents. A task that is drawn differently but still a task keeps
  them; one that became an event, a gateway or an expanded sub-process and has no `step` does not.
- **A document that would lose its last line is asked about in the save dialog** before anything is sent: it stays for
  the department or it is deleted. Nothing is preselected. The browser passes the answer to the planner the server
  uses too ([ADR-0022](0022-semantic-edit-operations.md#update-2026-12-27-documents)).
- **The change set of a save may delete Markdown files:** the texts of the documents that go.
- A line that named nothing in the loaded commit already stays as it is, as an old broken link does.
