# Internal interview draft tools

`createInterviewDraftTools(host)` returns the eleven `INTERVIEW_DRAFT_TOOL_NAMES` in stable order:
`search_elements`, `list_files`, `get_file`, `draft_operation`, `write_department_text`,
`draft_process`, `draw_process_diagram`, and since 2026-11-17 `draft_operations`,
`note_open_point`, `resolve_open_point` and `rename_process` (below). Each definition has `name`, stable English model-facing
`description`, the actual strict zod `inputSchema`, common `InterviewToolResultSchema` output and
`run(unknown)`. These are in-process definitions, never added to `createMcpServer`, `/mcp` or CLI
registration. No provider SDK, model call, storage, proposal submission or commit is implemented
here.

- The semantic tool uses the actual `EditOperationSchema` variants without the catalog
  operations of ADR-0032 (`CATALOG_OPERATION_KINDS` of `model`: `addSystem`, `addInterface`,
  `addMasterData`, `addMasterDataGroup`, `setElementField`, `setProperty`, `addTransactionData`,
  `setOrigin`, `addSite`, `addCapability`, `supportCapability`, and the field and record
  structure operations `addField`, `attributesToFields`, `setGrain`, `setPartOf`, `setSnapshot`, and
  the schema operations `addSchema`, `addTable`, `addColumn`, `setSchemaField`, `setTableField`,
  `setColumnField`, and the value stream operations `addValueStream`, `addStage`), which are
  Experts' (ADR-0017: one department); `operationAllowed` refuses them as it refuses
  `promoteLocal` and `mapLocal`, and the server's manual draft API does too
  (`apps/server/src/ai/interview-draft-plan.ts`, `scopedOperation`).
- **Named, not left over.** `INTERVIEW_OPERATIONS` names each operation the interview drafts with and its form. A new
  operation kind reaches the AI only when it is added there and to the written-out list in `test/interview-tools.test.ts`.
- **No delete.** `removeProcess` (ADR-0022 update 2026-12-06) is left out of the vocabulary
  (`INTERVIEW_OPERATIONS`): deleting a process is the process page's and the editor's.
- **No documents yet.** The document operations (ADR-0022 update 2026-12-27) follow in 0.6.2. `removeStep` is in the vocabulary
  as `InterviewRemoveStepSchema`: the server answers for a document that loses its place ("it stays"), never the AI.
- **No called process.** `linkStep` is in the vocabulary as `InterviewLinkStepSchema`, without
  `calls` (ADR-0022 update 2026-12-23): the strict schema answers `invalid_input`. The server refuses
  it again where a draft does not pass these tools (`refuseCalledProcess`, and in free text).
- **A process's place and hand-offs (ADR-0017 update 2026-12-06).** The hand-off operations
  (`HAND_OFF_OPERATION_KINDS`: `setProcessStage`, `addFollowUp`, `removeFollowUp`,
  `declineHandOff`) are part of the vocabulary for the own department's processes (`process` is
  a mutation field). `valueStream`, `stage` and `followUp` are reference fields: the stage and
  stream exist in the catalog summary, a follow-up is an own process or another department's
  existing process (`foreignProcess`, read-only). `scope()` lists another department's processes
  reduced to key, name and the stages they sit on (no step, lane, BPMN, data, follow-up or
  description), so `search_elements` finds them by name; a follow-up that does not exist is
  refused `forbidden` as the operation. Tests: `test/interview-tools.test.ts` ("a process's place
  and hand-offs").
- **KPIs, reports and fields (ADR-0017 update 2026-11-28).** The KPI and report
  operations (`addMeasure`, `addReport`, `setMeasureField`, `setReportField`) are
  department operations and in the vocabulary of every interview (a focus steers questions, it
  grants nothing; one tool schema keeps the fixed prefix shared). After the shared variants the
  union carries ADR-0041's two field operations in their key-user form, `KeyUserAddFieldSchema`
  and `KeyUserSetFieldSchema` of `api-contract` (no `type`, `keyField`, `unit`, `unitField`,
  `references`, no field's display name), so the model never sees an attribute that stays with
  IT. `fieldTargetAllowed` admits them only on the department's data (`keyUserFieldOperation`,
  `fieldHolderDepartments`, `fieldOperationDepartments` of `model`, on the scoped draft: a
  catalog group or object it maintains, catalog transaction data its own steps write, or its own
  local data); the server checks them again on the planned-on base (`interviewFieldTarget`) and
  authorizes the planned catalog path. A KPI's data links (`from`, `aggregation`,
  `time`, `overTime`, `by`, `where`, `formula`) are in the shared `setMeasureField`
  but not in the interview's: the union carries `InterviewSetMeasureFieldSchema` of
  `api-contract` in its place (the business statements only, ADR-0017 update 2026-11-28), and
  the prompt says never to draft them, and the server refuses them on the manual correction route and
  a replayed intent too (`scopedOperation`, 403). The scope adds other departments'
  measures reduced to key, name and aliases (no definition, target, data link, caveat or
  question; `foreignMeasures`), which a report's `measures` may list and nothing targets;
  `recipients` may name another department's role like a performer. `measure` and `report` are
  mutation fields, `measures` and `recipients` reference fields. The catalog's fields reach the
  scope only for the department's data. `declaredKey` knows `addMeasure` and `addReport`
  (global ids: `measure:<id>`, `report:<id>`). Tests: `test/interview-kpi-tools.test.ts`.
- **Another department as a report's recipient (ADR-0017 update 2026-11-29).** The scope
  adds other departments declared in their own folder, reduced to key, kind and name (no
  description, parent, sites, usages or properties; `foreignDepartment`, `foreignDepartments`),
  so the search finds a department by its name. `allowedReferences` admits one only in
  `recipients`: as a performer, lane, parent, usage or target it is refused like any other
  foreign element. Tests: `test/interview-kpi-tools.test.ts`, `test/interview-tools.test.ts`.
- The separate fallback uses public
  `WriteDepartmentTextSchema`, the same option in `InterviewOperationSchema`. Process input uses
  `ProcessDescriptionSchema`. `InterfaceTriggerSchema` supplies correction kinds without copying
  the vocabulary. The fallback result's `freeText: true` comes from its accepted operation;
  semantic operations give `false`. The provider cannot supply this marker.
- `draft_operation`'s description says to draft each described process with `draft_process`, so
  it gets a generated diagram; `addProcess` alone yields no BPMN (found by the live
  baseline eval: the agent used `addProcess` for every process). `draw_process_diagram
  {process}` gives an own process that exists only as DSL steps its generated diagram through the
  host's `drawProcessDiagram`. Before the host call it refuses a foreign/unknown process, one that
  already has a diagram, steps without a name or performer (naming the step and the
  `linkStep performer` fix) and a step performed by another department's role (the generator
  draws lanes only for the department and its roles); the host's real generator still decides.
  Its texts say a process with decisions must start with `draft_process`: the planner cannot yet
  convert a process that already exists as DSL steps (it refuses `id_taken`). The `manual` flag
  of `linkStep` and of the description's task links carries `MANUAL_STEP_DESCRIPTION` (performed
  without IT; re-typing between systems is a Medienbruch the compiler reports, C4V-PR-003).
- **One answer, one call (ADR-0017 update):** `draft_operations {operations}` takes
  1 to `INTERVIEW_BATCH_OPERATIONS` (25) department operations for the host's
  `applyOperations`, which accepts them together or not at all. `operationAllowed` checks each in
  order, a later one may target what an earlier one declares, and a refusal names
  `operations.<n>` (the host outcome's `index`, read only for this tool). The declared key is the
  `id`'s (`declaredKey`); an operation that declares without an `id` (`addRole`, `addProcess`,
  `addLocalSystem`, `addLocalInterface`, `addMeasure`, `addReport`) declares what its planner
  allocates. The tool never predicts that id: when the check refuses an operation after such a
  one, it asks the host's `plannedDeclarations(operations)` once for the whole batch and checks
  again with those keys: at most one planning run per call, whatever the number of declarations
  and references. The host plans on the draft its last `snapshot` returned with the engine's
  `plannedDeclarations` (the planners `applyOperations` runs); the server runs it in its compile
  pool (`CompilePool.planInterviewDeclarations`, a worker task under the session's key), so
  neither the engine runtime nor a planning run reaches the server's main thread, and this
  package imports only the engine's types for it. Without capacity (an overloaded or closed pool)
  the host answers `service_unavailable` and the call is that retryable refusal, the draft as it
  was, like every other draft method. A planner refusal before the refused reference, or with no refused
  reference left, is the answer (`planner_refused` at its index, nothing applied). Tests:
  `test/interview-batch-declarations.test.ts` (one case per id-less planner, `role:d.sales` beside
  an unused catalog system `sales`, the planning runs counted). A host may refuse with
  its own fixed words (`{ refused: { field, reason } }`, mapped to `planner_refused`): a drawn
  diagram, a role still referred to, an unknown open point. `note_open_point {statement, reason?}`
  (default `clarification`) and `resolve_open_point {statement}` call the host's `noteOpenPoint`
  and `resolveOpenPoint`; `rename_process {process, name}` sends `renameProcess` through
  `applyOperation` for an own process. The server's prompt prefix no longer advertises
  `draft_operation` for a new interview; the tool stays for older frozen prefixes.
- A step whose performer the participant does not know goes into the department lane: the lane's
  `performer` is the department key, with an open point (`unknown_reference`) naming the unknown
  performer. `draft_process`'s description and the lane performer's
  `LANE_PERFORMER_DESCRIPTION` say so, and a lane performer that is no role or department
  reference (null, omitted, a system, free text) is refused with one issue on its field whose
  reason names the department lane and whose `allowedValues` is `[department]`. the
  model saw `anyOf: [{}, {}]` and the reason "Expected a bounded element reference", and the live
  eval's agent dropped the step. `draw_process_diagram`'s missing-performer refusal names the
  department key for an unknown performer too.
- `InterviewDraftHost` supplies trusted department/locale, live `authorize`, a current draft
  `snapshot`, atomic `applyOperation`, `setProcess` and `drawProcessDiagram`. Authorization runs
  first on **every** call. The factory rechecks after loading the snapshot and before returning
  data, so a known revocation during either awaited phase prevents further disclosure. A valid
  mutation can finish before revocation becomes known at the final output check: that final
  `forbidden` withholds output and does **not** prove rollback. The host/session revision remains
  authoritative; orchestration must not blindly retry it as an unaccepted operation. The host must
  still recheck its live session/lease fence atomically at update, replay against the original base,
  compile/gate the tentative draft and authorize **all actual planned/generated paths**. These are
  obligations of the integrating session, not durable-session guarantees of this package.
- The factory independently limits mutation targets to the own department; references must exist
  in the scoped own/catalog model. The one exception is a `performer` (`linkStep`,
  `setLanePerformer`) or `draft_process` lane: it may also name another department's existing,
  non-local role, read-only (ADR-0017 update 2026-11-11). A missing role, a foreign role in
  any other field and every other foreign element are refused. Shared catalog descriptions cannot
  be edited, foreign files and other foreign references cannot be accessed, and promotion/mapping
  stays in Expert review. The existing
  own-department `setMaintainedBy` exception still needs the host's actual path authorization.
- The existing search/file definitions execute against a constrained context, not the ordinary
  caller's broad MCP context. Their interview-specific descriptions name only available tools,
  the fixed context and the actual smaller bounds; external MCP descriptions remain unchanged.
  Search exposes own department elements plus catalog **key/kind/name**
  summaries; catalog descriptions/tags are not searched. The catalog's physical layer (namespace
  `schema`: schemas, tables, columns, ADR-0042) is not in the scope, so no `schema:` key or
  physical name is searched, answered or counted in the 2,000-element bound, as in the host's
  catalog summary (`test/interview-physical-scope.test.ts`). Other departments contribute their
  reviewed roles only, reduced to key and name (no description, tags, count, usages or
  properties), counted in the 2,000-element bound. `search_elements` with a `department` narrows to what the
  scope holds of it, so another department's gives what the search without it gives (#695). File listing/reading exposes only own
  department `.c4v` files. No ref selection, foreign department file text, global diagnostics,
  journeys, proposal readers or arbitrary element detail are offered. No golden expected answers
  are loaded. Output never includes arbitrary planner params, thrown errors or host secrets.
- **Value sets.** A value outside a closed set of the shared schema (process `category`,
  trigger `kind`, measure `direction`, `aggregation`, `overTime`, a field `type`, `level`, …: the
  model's lists, the compiler's C4V-VAL-001 sets, as `z.enum`/`z.literal` in `api-contract`) is
  `invalid_input` with one issue on its field whose reason names the field, the value as sent and
  the allowed values (`ui:mcp.errors.interview.valueNotAllowed`), and `allowedValues` lists them.
  A trigger object with an unknown kind names `….trigger.kind`; a trigger that is no object keeps
  the structured-trigger reason. The open sets stay open (spec §2), but `draft_operation` and
  `draft_operations` refuse a value of a local system's `category` or a local interface's
  `protocol` or `format` that is no known value (`KNOWN_SYSTEM_CATEGORIES`,
  `KNOWN_INTERFACE_PROTOCOLS`, `KNOWN_DATA_FORMATS`) but close to one by the compiler's
  C4V-VAL-002 rule (`closestAllowedValue`, re-exported by `engine`), case differences included
  (`manuell`, `Manual` → `manual`; `ui:mcp.errors.interview.valueNotKnown`, `allowedValues` the
  known values), before the host is called, every refused operation of the call named
  (`operations.<n>.protocol`), every matching field of an operation at once. A near miss is
  refused once per value (`<op>.<field>=<value>`, kept for the tool set's life): sent again
  unchanged it passes, as the company's own word (`smtp` near `sftp`, `xlsm` near `xlsx`). Every
  operation of a call is checked against the values refused before the call, so one value in
  several operations is named in each; only the issues a call answers (at most 16) are recorded,
  so a near miss past the limit is named on the next call. Free
  text (`write_department_text`) is not checked: it stays the Expert's review item. A value close to none (`hausintern`, `excel`) or shorter than four
  characters (`ftp`, `cpq`) passes. The live eval of 2026-11-29 drafted `protocol
  manuell`, which lost the Medienbruch (C4V-IF-002) and showed up only in the quality-gate scorer. These
  reasons are rendered in English like every interview tool reason; their texts are in `ui.json`
  in both languages. The guided forms are unchanged: they choose a protocol from fixed choices,
  and the shared schema refuses a closed-set value there as before. Tests:
  `test/interview-tools.test.ts` and the scripted turn in
  `apps/server/test/interview-value-sets.test.ts` (refusal, then the corrected retry in the same
  answer).
- Engineering bounds (`INTERVIEW_TOOL_LIMITS`, UTF-16 code units, not tokens): 64,000 per complete
  JSON input, 32,000 per complete JSON output, 16,000 per full file text, 50 own files, 2,000 scoped
  model elements, depth 32, 10,000 JSON nodes, 16 correction issues. JSON size is counted
  cumulatively, including escaped strings and array length, before any whole serialization.
  Sparse arrays/accessors/cycles are rejected. Oversized contexts/results are
  refused whole, never silently truncated. Existing shared operation/graph limits also apply.
  These are implementation choices, independent of the approved 200-operation confirmed submit.
- Results are `{ok:true,data}` or `{ok:false,error:{code,issues:[{field,reason,allowedValues?}]}}`.
  Schema errors retain field paths; trigger kinds come from the shared schema. Planner refusals
  expose the stable reason and safe identifier suggestion only. Non-planner host outcomes retain
  existing API codes `compile_errors`, `ref_changed`, `forbidden`, `service_unavailable`,
  `payload_too_large` or `conflict`, with fixed correction/state guidance. Compiler hints are
  bounded stable codes located in own department source only; they are explicitly not a full
  diagnostic transcript, and never carry raw message/params or foreign source. Public tests drive these actual
  tools with a scripted provider double, real planners and same-turn corrected retries; the actual
  Messages loop, persistence and participant-facing localized rendering live in the server and the web.

The related public types are `InterviewDraftHost`, `InterviewDraftOutcome`, `InterviewDraftTool`,
`InterviewDraftToolName`, `InterviewToolResult`; the runtime exports additionally include
`INTERVIEW_TOOL_LIMITS`, `INTERVIEW_DRAFT_TOOL_NAMES`, `InterviewToolResultSchema` and the factory.


### Ordinary transport fallback refusal

`MCP_ERROR_CODES` adds `invalid_edit`. The ordinary server HTTP transport returns that standard
`isError:true` tool-result envelope only for an exact strict invocation of the unregistered
interview-only `write_department_text` tool. SDK protocol/headers/origin validation remains;
malformed/unknown-flag calls retain SDK errors. No interview draft tool is registered or listed by
`createMcpServer`; ordinary file-based `propose_change` and its schema remain unchanged. This is
an MCP result code, not a per-tool HTTP 422 status. REST edit routes use HTTP 422 where ADR-0022
specifies that transport. CLI/other hosts continue to expose only their registered tools.

### `link_document` (#579, ADR-0017 update 2026-12-28)

The factory adds `link_document` only when the host names `documents` (the documents the interview starts from), so the tool
list and with it the cached prefix of every other interview stay as they are. It takes a document of that list and the
processes of the department with an optional step, and applies `setDocumentField` with `describes` through `applyOperation`;
the document operations stay out of `draft_operations`. A step the process has not is answered with the ids of its steps. An
accepted change that took places away (`InterviewDraftOutcome.droppedLinks`) says so in the tool's answer.

`runTogether` (#695): the calls of one answer that stand in a row are one `applyOperations`, on one read of the draft, because each
change plans the whole draft anew. Every call keeps an answer of its own. A call that is refused before planning, two calls for one document or
a plan that refuses let them run one by one; only a lack of capacity, permission or revision is the answer to each at once.

### The id of `draft_process` (#695)

The AI often writes the process's key where the id belongs. `withProcessId` takes the `process:` off before the schema reads the input;
the advertised schema does not mention it, and a wrong rest is refused as before.
