# Structured process drafts

`planProcessDraft(files, description, { department, bpmnPath? })` consumes a shape-decoded
`ProcessDescription` and trusted caller department. The structural validator/generator still run;
the engine compiles actual input files to resolve role lanes, department fallback and existing
system/module, data/group and interface references. A lane may name another department's existing
role, read-only (ADR-0017). Catalog ownership metadata may name another
department; a reference to another department's local declarations is refused. Scope is not
client authorization: the server must still authorize every final planned path.

Without a `bpmnPath` the diagram goes to `departments/<id>/processes/<process id>.bpmn`; a process
whose id is a Windows device name (`aux`, `nul`, `prn`, `con`, `com1`, …) gets
`<process id>-2.bpmn` and keeps its id. A case twin of a commit file, or of a path a
process names (`caseFoldedPath` of `@c4visual/model`: process `O2C` beside `o2c.bpmn`), takes the
next suffix free in every spelling (`O2C-2.bpmn`), as the web app's `newDiagramPath` does; the
exact taken path stays the issue `path_exists`/`path_referenced`, never renamed. A written
path Windows cannot check out (`isPortableWorkspacePath` of `@c4visual/model`: a `bpmnPath` such
as `…/aux.bpmn`, or any file of a department folder `departments/con/`) is the issue `invalid_path`, before a draft is emitted
and in `validateProcessDraftResult`; a deleted path is not judged.

Successful output is `{ ok:true, process, description, operations, extraChanges, applied,
openPoints, summary }`. It uses only existing `addProcess` (explicit task IDs), `setLanePerformer`
and `linkStep` operations, with generated BPMN as `extraChanges`. Metadata fields are explicitly
projected; structural TypeScript subtypes carrying an extra operation selector cannot turn a task
link into an unrelated edit. External shape decoding still belongs to the strict shared schema. The explicit step order follows
real generated BPMN `stepOrder`, independently of arbitrary input node-array order. The normal
`applyOperations` targeted planners, generated-file hints, real compile and diagnostics delta run
with trusted interview context; no ordinary request schema or compiler gate is bypassed. Maximum
supported input is 100 tasks and 32 lanes, producing 133 operations, inside the approved 200-operation
interview submit allowance. The accumulated history cap is the interview session's, not this one
process batch. The helper writes neither Git nor SQL and makes no provider call.

Generation is new-file-only: default `departments/<department>/processes/<id>.bpmn`, or an explicit
safe owned BPMN path. Existing bytes and paths named by another process are never overwritten,
even when the named file is missing. Existing process IDs are not silently renamed; the normal
planner's indexed refusal is retained. Callers refining an interview-owned process must replay
from original base/verified draft history and replace only proven draft-owned intent/artifacts;
passing the current generated overlay as a new base is not ownership evidence.

`planProcessDiagram(files, processKey, options)` generates only for an actual DSL-only process.
Its linear flow is the DSL's written-order semantics (ADR-0030): explicit IDs, names, system/data/
interface links, manual flags, step performers and existing own role/department lanes are retained.
An unassigned DSL step remains semantically unknown and therefore refuses `unsupported_performer`;
ownership must never be inferred as performance. Explicit own-department step performers remain
supported. Lane labels come from existing model names; synthetic start/end/pool/flow/lane IDs avoid
authored IDs. A step with `calls` is drawn as a `bpmn:callActivity` (ADR-0025, update 2026-12-23):
`descriptionOfDslProcess` returns those ids as `callActivities` beside the description, because the
description is also the interview's input shape, which never names a call. It changes
only `setProcessBpmn` and needed lane declarations via existing operations. Missing names/performers, existing
BPMN/imports, actor/foreign performers, duplicate lane-performer mappings or unsupported/colliding
authored IDs refuse rather than inventing facts, merging identities or renaming steps.

`validateProcessDraftResult(applied, { department, generatedBpmnPaths })` is a reusable **process
batch** safeguard: every changed/deleted path must be safe and owned, every generated BPMN must
be named by an own process, parsed and fully task-mapped, and no new error may be introduced.
Ordinary compile reports an unreferenced BPMN only as info (C4V-PR-008), so a compile without new
errors is not this check. The helper is not whole-interview authorization: mixed drafts may
separately use the ADR-0026 `setMaintainedBy` catalog exception must validate that through
its real policy. Unrelated inherited errors remain inherited under the normal gate. Refusals
contain no partial operations/XML: structural `invalid_description`, context `invalid_context`,
indexed `operation_refused`, or `unsafe_result` with actual introduced diagnostics; no new C4V
code.

`ProcessDraftSummary` is `{ process, tasks, lanes, approximate, openPoints }`, plus the optional
`laneNames` (`{ id, name }[]`) that only the server's interview draft fills from its verified
process binding. Unsupported statements are retained as
`{ kind:"unsupported", reason, statement }`. no draft adds model-owned
`ProcessJoinApproximation` points: the analysis counts every reaching writer (ADR-0030, update
2026-11-16), so `approximate` is `false` for a new draft; the type stays for summaries stored
before. `summary.openPoints` and `openPoints` carry the same explicit evidence; these are not new
DSL facts or compiler findings. The interview session persists the points, and the submission
carries them into the associated proposal summary, where the review renders them. This seam does
not implement SQL persistence or a review screen. Server code reaches it through the worker
bridge and must not import this engine runtime on its main thread.
