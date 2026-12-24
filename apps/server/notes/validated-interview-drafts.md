# Validated interview drafts

`ai/interview-drafts.ts` provides `InterviewDraftService`, `InterviewDraftActor` and the shared
`InterviewTurnCursor`. `bindTurn({cursor,actor,locale,signal})` returns the in-process MCP draft
host. The later provider loop must use `publishHistory({cursor,actor,transcript,providerHistory,signal})`
for its transcript/provider blocks: it preserves all accepted architecture fields and advances
`cursor.fence` after guarded publication. The host advances that same cursor after each accepted
mutation. Do not call the low-level legacy store publication without a login binding from a route
or provider loop. `actor.loginSessionHash` is required private authentication context, never input
from a request DTO and never a logged/public field.
`correct` claims a durable manual turn, `preview` returns the scoped accepted view, and `replan`
is the real adapter for the existing resume coordinator. A replan that main refuses at one
operation (`invalid_edit` with its index, e.g. `archived_process`) drops that operation as an open
point `{ kind: "replan", reason }` and replays the rest, so a stored operation main no longer
accepts never leaves the interview without an exit; an operation inside a binding's range is not
dropped (#421). `correct` takes
`CorrectInterviewDraftRequest`'s 1–50 ordinary operations only (`InterviewDraftCorrection`): `writeDepartmentText` reaches the draft only through `bindTurn`'s draft tools, so a
proposal's free text is never hand-typed text attributed to the AI. Tests seed free text and agent
drafts with `test/interview-agent-draft.ts`. No provider call or Git commit occurs.
A failed/unfinished manual request retry is never presented as an accepted mutation.

`ai/interview-draft-plan.ts` replays complete active intent against the accepted base; changed-main
resume pins one supplied SHA and retains immutable original-base fallback ownership. The bounded
CompilePool has distinct trusted interview apply/process/diagram requests, with only validated
`interview.department` forwarded. Ordinary apply signatures/options remain closed. Every worker
wait is followed by fresh exact-login/role/grant checks (`livePrincipalOf`), then the SQL
owner/token/generation/revision/turn/lifetime fence protects publication. After those SQL waits,
publication locks the exact owner login row `FOR SHARE` and checks its expiry, writer lease and
interview lifetime against a fresh clock; the login lock stays held through the content update.
Logout committed before that boundary cannot publish a draft/replan or history update. Ordinary
global role loss retains an otherwise-valid own invitation's roleless authority. This orders the
actual SQL boundary; it does not claim that a response can be revoked after it was sent.
The checks after those worker waits read the fence with `probeTurn` (a plain read); the
publication's own locked read is the boundary. Final scoped preview and generic participant
disclosure use `readForAuthenticatedParticipant`, the stream's guard `readForDisclosure` (the same
checks without content):
current lifetime and exact login are checked after the last SQL lock wait, followed by synchronous
projection. No asynchronous principal refresh may follow that read and reopen its lifetime window.

Only server-produced generated segments are replaceable: private JSONB bindings identify the
process/path/start/count and canonical operation hash. A drawn segment (the host's
`drawProcessDiagram` behind `draw_process_diagram`) is the second binding form: the real
`planInterviewProcessDiagram` derives the diagram of a DSL-only own process from the complete
current intent, and its `setProcessBpmn` plus `setLanePerformer` operations are appended with the
generated BPMN, so later operations and replays keep the diagram, its coverage and its process
summary under the same checks. Its step links stay in the earlier DSL operations. A step of the base
that already has `calls` is drawn as a call activity there, also when redrawn (ADR-0025); the
interview itself still sets none. An agent batch's
link edit of a described process (`linkStep` with system, data, interfaces or `manual`) changes
its description like a rename, so a later description edit wins and a removed step leaves no
plain operation behind that would declare it again; only a performer taken off alone (`null`)
stays a plain later operation. A process with
a binding cannot be drawn again; `draft_process` for a drawn process refuses atomically (`id_taken`,
its `addProcess` is earlier intent). An edit of a drawn process in a batch (`linkStep`,
`removeStep`, `renameProcess`, `setLanePerformer`, a role rename its lanes show) never describes it
again (that would declare it twice): its drawn segment goes, the operation changes the DSL process
(`setLanePerformer` becomes a `linkStep` performer of each step its lane's performer performs, and a lane the DSL declares itself takes the new performer too, so the redrawn diagram keeps that one lane; a lane reassigned again in the same batch moves the steps of the performer it has by then) and
the diagram is drawn anew, appended, once the batch's operations are planned; a refusal names the
batch operation that asked (`batchIndex`, also for a described process). A participant's correction (`correct`) never names a step of a process whose diagram was drawn before the interview (422 `invalid_edit`, `unsupported_operation`, the operation's intent `index`), not even with the drawn label: its step names are the diagram's labels, and a DSL name would win over the drawing; a diagram the interview generated follows its DSL steps: a correction that changes what it shows (a step's name or performer, a lane's performer, a removed step, the process's name) is planned like the agent's batches (`planCorrection` → `planBatch`), so the diagram is generated again and its saved BPMN matches; links the diagram does not show and a performer taken off (`null`, the lane stays drawn) stay plain later operations, and a refusal of that path is the correction's `invalid_edit` of the operation. Refinement verifies the old binding,
regenerates from its original-base prefix, replaces that segment and reindexes later segments.
The host's `plannedDeclarations` (the `draft_operations` scope check: the keys an id-less
declaration gets) plans the batch on the files of the last snapshot's plan in the compile pool
(`planInterviewDeclarations`, kind `interviewDeclarations`, the engine's `plannedDeclarations`
in the worker), at most once per call; nothing is applied or published.
A step's called process (`calls`, ADR-0022 update 2026-12-23) is never drafted, whichever way:
`refuseCalledProcess` answers a `linkStep` that carries it with `outside_interview`, in
`scopedOperation` (the correction route, a replayed intent) and before `planBatch` routes anything
(the redraw of a generated diagram copies the fields it knows and would drop it without a word); the
planned model is compared with the base, so free text cannot declare one and a call `main` has stays. Only `removeStep` takes one away, with
the step and its other links (tested in `test/interview-draft-scope.test.ts`).
Every unrelated/later manual operation and raw fallback text stays in active history. Superseded
server-generated segments are replaced active intent, not an append-only audit log. An incompatible
later operation refuses refinement atomically. Overlay file existence is never ownership proof.

Final checks cover every planned/extra path, configured FileChanges limits, the existing no-new-
errors gate and full referenced generated BPMN coverage. An operation outside the interview (its
target, a reference, a path, `setProcessBpmn`'s or `addProcess`'s diagram outside the department's
folder) is refused as that operation: `forbidden` with `reason: "outside_interview"` and its
intent `index` (`outsideInterview`), which the draft host returns as `refused` with the batch
index, and confirmation and replan record as a `planner` issue of that operation; a bare
`forbidden` stays the live permission's. After applying, an own process may name only a `.bpmn`
of the department's folder unless the base already named that file for it, whichever operation or
free text set it; the preview shows no step names (in its elements and its findings' `steps`) and no step
sequence of a process whose diagram lies outside the folder, in the base or the draft. Expert roles do not expand a department
interview. Only genuine own-department `setMaintainedBy` plans may change catalog files. The actual
compiled model supplies preview facts; catalog output is key/kind/name only. A `performer` may name
another department's existing, non-local role read-only (never a target, ADR-0017 update
2026-11-11); the preview's `catalog` then also lists that role's key/kind/name, and only for
roles an own step or lane names. `previousNames` lists the base names of own elements the draft
renames, for the confirmation's "heißt jetzt"; a stored intent without the field replays
without it, like `findings`. `generated` lists the processes with a binding (described or drawn
by the interview), sorted, so the participant's correction form edits only their step names
(`drawnStepNames` refuses the others); the same replay rule holds. Process approximation
points are recomputed from actual accepted DSL links; only previous process-owned points are
retired, preserving unexamined general points. Optional draft JSON keeps pre-draft sessions valid
without a new SQL column/migration. Private bindings/provider history never enter public responses.

REST classifies an otherwise-valid forbidden fallback as 422 `invalid_edit` by strict replacement
validation; malformed payloads/unknown flags remain 400. The ordinary HTTP MCP endpoint recognizes
only an exact strict `write_department_text` request and returns the standard MCP `isError:true`
`invalid_edit` result after SDK transport validation. It does not invent a per-tool HTTP 422,
register an interview tool, widen file-based `propose_change` or inspect DSL text heuristically.
All ordinary tool inventories remain unchanged. Provider journaling/resume, confirmation and
submit/recovery live elsewhere; this host does not claim those guarantees.

`test/interview-draft-auth-postgres.test.ts` is an opt-in real PostgreSQL control using an owned
random database, independent production pools and an observer-confirmed SQL lock wait. Pre-fix
controls reproduced publication after logout, accepted moved-main replan after logout and private
preview disclosure after logout; the active-invitation/global-role-loss control passed. The guarded
seven-case suite then passed on PostgreSQL 17.9 at c6c901a4, separately archived from the REDs with
source hashes and owned-container cleanup. Independent-backend and observed-Lock assertions passed;
the pass reporter omitted console IDs, so no IDs are inferred for that run. The suite also checks
fresh lease/lifetime after the exact login wait and guarded provider-history publication.
No provider or external credential is
used, and only the explicitly supplied disposable `C4V_TEST_DATABASE_URL` server is accessed.
