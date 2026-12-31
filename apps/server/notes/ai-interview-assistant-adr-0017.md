# AI: interview assistant ([ADR-0013](../../../docs/adr/0013-mcp-server-and-ai-assistance.md), [ADR-0017](../../../docs/adr/0017-interview-assistant.md))

- **Connection check and last failure**: `POST /api/v1/admin/ai/check`
  (`routes/ai-settings.ts`, `checkAiConnection`, admin and session only) answers an
  `AiConnectionOutcome`: `no_key` without a key (no provider request, no rate limit), otherwise
  `InterviewAnthropic.check` with the body's model and effort (`ok` names that model). It reads
  and writes no settings row, reserves no budget and logs nothing. It does not look at `enabled`:
  an admin checks a key before switching the assistant on, and the request carries only the model
  name and a fixed sentence (ADR-0013, update 2026-11-14). `ai/provider-status.ts`
  (`AiProviderStatus`, one per app, in memory as the mirror's status) admits one provider request
  per `AI_CONNECTION_CHECK_INTERVAL_SECONDS` (10 s) for the whole process, whoever presses
  (`throttled` with `retryAfterSeconds` before that), and keeps the last provider failure of an
  interview call. Every check that ran (also `no_key`) records one `ai-connection-check` audit
  event (migration `0033_ai_connection_check_audit`; `details` `{ outcome }`, kind `ai-settings`;
  never the key, the model or a provider text); a throttled press records nothing. The agent
  reports a failure through `InterviewAgentOptions.providerFailed` (class and time; after the
  adapter's retries; not when the turn was cancelled): for a failed count, whose stop stays
  `count_failed` for the participant, and for a failed generation, which stops with the class.
  `GET`/`PUT /api/v1/admin/ai` answer it as `lastFailure` (`null` when none; gone after a restart;
  no participant, no turn). Tests: `test/ai-connection-check.test.ts`,
  `test/interview-agent-provider-failures.test.ts`.
- **Settings**: `ai_settings` is one nonsecret singleton, initialized lazily with
  `ai/defaults.ts`; `C4V_AI_MODEL` supplies only its first-install model. An upgrade never changes a
  stored model: `recommendedAiModel` names the new default (`recommendedModel` of the response) to an
  install on one of `EARLIER_DEFAULT_AI_MODELS`, never for a chosen model or with another
  `C4V_AI_MODEL`; the page checks the connection, then saves (#549). A new default is measured first,
  the old one joins that list, and what its provider terms change is named. `GET`/`PUT /api/v1/admin/ai`
  are admin/session-only (`tokenScope: none`), reachable without enablement or a key. PUT takes
  the strict complete policy and, in `seen`, the one the admin saw: under the lock on the row only what they changed is written, each value for itself (`write/seen.ts`, #1047), so what
  somebody else has switched off stays off. `changed_meanwhile` when both changed the same, or when both changes together break a limit; without `seen` (a page of 0.6.6, a script) all of it is replaced.
  It records `ai-settings-change` (actor and time, the switches it turned, whether `seen` was missing; no other value) in the same transaction, under a savepoint: no switch without its entry, two in the order they were
  turned, and one that fails holds nothing back. A save that changes nothing makes none.
  `Session.aiAvailable` is exactly enabled AND key configured, never an authorization grant or
  a budget promise. Older responses decode as false. All settings reads make no provider call.
  The response includes UTC-month charged/pending counters from `ai_monthly_usage` (absent = 0);
  atomic reservation/settlement is in `ai/budget.ts`, not this settings endpoint.
- **Atomic token budgets**: `ai/budget.ts` reserves/settles per-call, per-interview and
  existing UTC-month counters; `ai_budget_calls` stores immutable UUID, hash, model, month,
  estimated input, complete output allowance and admission caps, never prompt/transcript/key data.
  Budget admission only reads an EXISTING configured policy; a missing row means disabled with
  no bootstrap write. Only configuration owner `readAiSettings(db, config.ai.defaultModel)` initializes
  the first-install model, so budget-first access cannot override `C4V_AI_MODEL`.
  The internal `ai_interview_usage.interview_id` is a trusted stable UUID binds it to
  sessions; it grants no rights and is not a public route. No SDK/provider client is introduced.
  `freezeBudgetRequest` copies/deep-freezes the actual JSON body, including `model`/`max_tokens`,
  retaining field/array order. The canonical hash is separate; the injected counter and generation
  thunk receive the SAME frozen object. Only the first `admitted` outcome may generate; duplicates
  never do, even across months or policy changes. Invalid/failed counting makes no reservation or
  generation call. The adapter counts every input-affecting field of this body and
  still checks current availability, authorization and the ownership fence before
  generation/applying results. A budget reservation is not authorization.
- **Counting policy, verified 2026-11-08**: official [token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting)
  is an estimate and does not apply caching logic. Admission reserves `input + ceil(input*10/100)
  + 256 + max_tokens`. The 10%/256 allowance is an application margin, not a proven upper bound
  or a provider recommendation. The full configured output allowance includes thinking; never
  infer a token upper bound from UTF-8 bytes. Units are raw tokens: each input/cache-read/cache-write
  token and output token counts once. The inherited issue's "rates/prices" wording does not turn
  these limits into currency; no price metadata or speculative cache discount affects admission.
  [Official cache usage](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#tracking-cache-performance)
  reports disjoint uncached/read/creation inputs; settlement adds these and output once. Provide
  COMPLETE final usage only, not intermediate streaming counts; partial/invalid/missing usage
  leaves its durable reserve occupied. SDK usage mapping and network calls live in the interview agent.
- **Atomic admission/recovery**: lock live `ai_settings` SHARE, then month → interview →
  call. Capacity is checked against current persisted caps after counting (not caller-supplied old
  limits); admin disable/model/output changes refuse safely instead of mutating the frozen body.
  Select the UTC month at admission and recheck after lock waits; a boundary retries without
  recounting. Settle/sweep need no settings lock and always lock month → interview → call. The
  sweep selects due candidates unlocked first, so concurrent server instances do not reverse the
  lock order. Every balance/call mutation is one SQL transaction; no in-process mutex protects
  capacity. Duplicate settlement is idempotent; conflicting final usage is refused.
  `test/ai-budget-postgres.test.ts` is opt-in via `C4V_TEST_DATABASE_URL`, creates/drops its own
  random database, proves separate backend PIDs and deliberately observed row-lock waits. PGlite
  queues transactions on one connection; its Promise.all checks alone are not cross-backend
  locking evidence. Record real-PostgreSQL execution separately; a skipped test is not a pass.
- **Unknown/late usage**: the reservation expires after 10 minutes from admission
  (implementation choice). Its full reserve stays occupied through abort/crash/stream failure;
  startup and a minute timer move at most 1,000 due calls per sweep from reserved to consumed.
  Work left for the next sweep remains occupied. Unknown usage is never silently released.
  Known usage arriving after expiry retains at least the original reserve, even before the sweep
  marks it unknown. Later actual excess is charged once in its ORIGINAL month and persisted and
  returned as `overshootTokens`; consumed totals may exceed caps and then block further admission.
  Before expiry, complete known usage releases only known unused capacity. This is an honest
  application limit, not an absolute provider-billing guarantee. Sweep errors retain balances and
  log the failure; shutdown stops the timer and awaits an active sweep.
- **Turn integration**: `runBudgetedCall` returns explicit budget/counter/uncertainty
  outcomes without changing a draft/session. The interview agent maps denial to a clear resumable end of turn;
  deterministic confirmation/submit does not call this service or require budget/model
  availability. The foundation tests prove no generation on denial, not an implemented chat UI.
- **Limits (sized 2026-11-17, ADR-0017 update)**: explicit `medium` effort, 16,000
  maximum total output tokens (thinking included), 18,000,000 tokens per interview, 200,000,000
  per UTC month, from the measured cost of a live interview (about 89,000 tokens per reply before
  the catalog and excerpt were deduplicated). Since the second update of that day a 40-answer
  interview is estimated at about 8 million (about 25,000 for the first call, 4,000 more per
  answer, 2 calls per answer); `test/interview-token-growth.test.ts` pins the growth.
  Each output allowance must fit both caps. Limits are tokens, not money or calls; cache reads
  count at full weight. Defaults fill only a missing settings row (`readAiSettings`), so saved
  settings keep their values. The provider's output ceiling for the verified initial model is
  128,000; effort is a behavior signal, not another hard token cap. Model-specific request
  compatibility is the interview agent's.
- **Admission and warnings**: `budget-state.ts` reads an interview's use and the
  lower bound of its next call (`budgetReservation` of the largest counted input) without locks.
  `InterviewAgent.turn` refuses a turn whose lower bound no longer fits before the turn-start
  draft check, publication or any provider request; the session response carries `budget` and
  `canOpen`, the admin's settings response `interviewsNearLimit` (80 % or refused, at most 50).
- **Prompt growth**: `interviewUserMessage` sends each part of `currentDepartment`
  against what the history holds (`sentInterviewContext` replays its full copies, `"unchanged"`
  markers and change sets in order): `"unchanged"`, for elements and step sequences a change set
  `{changed, removed}` by key when it is at most half the full copy, else the full value (the
  replay recognises a change set by its exactly two keys before it reads a value as a full copy:
  a step-sequence record is an object too, keyed by process keys). Parts are
  compared as canonical JSON (sorted keys: the stored draft comes back from JSONB reordered) and
  elements go without their provenance line ranges (an edit moves every later range). Measured on
  a 16-answer demo replay: 12.0 MB of requests before, 3.4 MB after (ADR-0017 update
  2026-11-17). The prefix allows parallel tool use and no longer advertises
  `draft_operation` (`SUPERSEDED_TOOLS`); a frozen prefix keeps what it had. An opening turn (`opening: true`, no text, only while history and transcript are
  empty) carries `interviewStart` instead of `participantAnswer` and adds no user transcript row.
- **Provider verification**: [Opus 5.5 overview](https://platform.claude.com/docs/en/models/opus-5-5/overview),
  [breaking changes](https://platform.claude.com/docs/en/models/opus-5-5/whats-new-opus-5-5),
  [effort](https://platform.claude.com/docs/en/build-with-claude/effort). The initial model preserves
  ADR-0013's recorded convention; the docs confirm its identifier, medium default, adaptive
  thinking, tool-choice restrictions and output bound. They do not prove an interview quality or
  cost advantage over cheaper models: reconsider the configurable choice with the eval.
  No Anthropic SDK or requests are needed for defines draft tools and adds the
  server-only SDK/provider loop.
- **Finite retention policy (session enforcement/cleanup)**: approved defaults are 14 days
  for unstarted invitations and 90 days after proposal closure for transcript deletion. Separate
  implementation choices are 7 days active inactivity, 30 days paused inactivity, 90 days active
  absolute expiry and 90 days paused absolute expiry; both absolute deadlines count from the
  original first start, never resume/pause. Sensitive contents of cancelled, expired and abandoned
  interviews are each pruned after 30 days from their logical terminal timestamp independently of
  a proposal closing; canonical identity and accounting records remain. Every period is configurable
  from 1 to 3,650 days, never zero/forever. The data-notice contract (version 7)
  identifies answers, pasted notes, department excerpts, required catalog summaries, other
  departments' role names, other departments' KPI names and the department's data fields,
  the value streams with their stages, other departments' process names with their stages,
 other departments' names, a process interview's process in full and the project briefing ([briefing and focus](interview-briefing-and-focus.md)) sent to Anthropic,
  plus the actual configured periods persists consent and enforces session deadlines/cleanup.
  `test/interview-opening-notice.test.ts` sorts every part of the opening call after
  Begin (and its token count) into one of `AI_DATA_NOTICE_FIELDS` (the briefing's field carries the
  focus too), expects every field but answers and pasted notes, and pins the participant's sentence
  on Begin (`interview.dataNotice.counting`, de/en) to each of them: a new part of the request
  needs a notice field, and the sentence names it, in the same change.
- Policy (ADR-0017 update 2026-11-08): off by default; an admin enables it
  in settings. The admin configuration remains reachable while off or missing a key; interview
  controls require enablement and a key. Read the API key only from `ANTHROPIC_API_KEY` or
  `ANTHROPIC_API_KEY_FILE`, never the database, browser, tools or logs.
- **Before writing any Claude API code, load the `claude-api` skill** and follow it (SDK usage,
  current model behavior).
- SDK `@anthropic-ai/sdk`. The recorded initial model convention is `claude-opus-5-6` (since 0.5.1);
  verify current provider availability before implementing API calls. Keep one configurable
  server default via `C4V_AI_MODEL`; do not hard-code ids in tools, browser or domain packages.
  Snapshot the selected model for each budgeted request (ADR-0013 update 2026-11-08).
- Known Claude Opus 5.6 constraints, beyond those of Opus 5.5 below: 30 days of data retention at the
  provider; a request with a JSON schema can end with `schema_enforcement_failed` (#545); an edit to
  `system`, `tools` or an earlier message with replayed thinking blocks is a 400 on every account.
- Known Claude Opus 5.5 constraints: thinking can't be disabled (control depth with
  `output_config.effort`; the default is `medium`, so set it explicitly); forced `tool_choice`
  (`any`/`tool`) returns 400, so use `auto` + instructions or structured outputs; check
  `stop_reason === "refusal"` before reading content.
- **Pipeline:** structured output (schema from zod) of semantic edit operations (ADR-0022) →
  `engine.applyOperations` (the `dsl` edit API) → engine compile → proposal. Never write files
  straight from model text. The only DSL text is the interview's `writeDepartmentText` fallback
  (`InterviewOperationSchema`, transport `interview` only): a new or appended `.c4v` file of the
  interview's own department, marked "Freitext" in the summaries.
- Ground the model with read-only lookup tools (the same queries as the MCP read tools). Cache the
  stable prompt prefix (spec, conventions, catalog summary). Stream long requests.
- **Interviews:** the tool loop reuses the `packages/mcp` read tools with the caller's permissions,
  plus draft tools whose inputs are the guided-form edit operations (zod-validated) and the
  free-text fallback for what no operation covers. Compile the
  working copy after every applied operation. Processes come back as a structured description;
  `packages/bpmn` generates the BPMN, never the model.
- **Invitations** grant proposal rights for one department only through the interview and only
  until submit, cancel or expiry: a `Grant` (`auth/permissions.ts`) of `read` and `propose` on
  the department over the `interview` transport, served by the `GrantSource` (live grants only)
  to `grantAware` routes, checked by `authorizeChange`.
- Planned post-submit access: end propose only after recoverably completed submit;
  retain revocable REST read/comment access to that one proposal until close. Rückfrage stays
  in its thread and never restores file-write rights. Experts amend; another KeyUser creates a
  separate form proposal. This remains delivery work, not an existing grant source.
- Enforce token limits per interview and month with an atomic reservation before each call.
  Counting failure makes no generation call. Treat estimates with a conservative margin,
  reserve full output/thinking allowance, and settle usage idempotently in its original month.
  Unknown usage/expired reservations stay conservatively charged; never use byte length as a
  proven token bound or release missing usage.
- Started/paused inactivity/absolute expiry and abandoned/cancelled/expired cleanup are defined
  in the session section above. The ADR's 14-day unstarted invitation and 90-day post-close
  defaults remain; maintenance uses the actual finite policy and logical terminal/closure times.
  Successful submit/association is the durable submission's, not a synthetic lifecycle transition.

- ADR-0022's amendment permits only trusted interview submit to
  plan 1–200 operations into one proposal commit. Ordinary channels stay at 1–50. At runtime this
  means: deterministic confirmed snapshot/hash, re-confirm changed
  plans, durable submitting attempt and enduring session/proposal identity after closure.
  SQL/Git are reconciled, not atomic. `ProposalService.create` inserts its row before branch,
  content commit, operation metadata, head update and event. Inject failures at those actual
  boundaries and coordinate generic reconciliation. A trailer is only a lookup hint; adoption
  requires trusted attempt/snapshot/base/tree/path/ownership verification and current authority.

### Moved from the admin guide

[`docs/operate/ai-assistant.md`](../../../docs/operate/ai-assistant.md) is a plain admin guide
(before switching on, what is sent, what it costs, what is kept, setup, switching off, what is
drafted): no issue numbers, no internal mechanisms. Its app links are
`ai-settings-page.tsx`'s `keyGuide` (`#set-it-up`) and `dataGuide`
(`#what-is-sent-to-anthropic`), checked by `scripts/docs.test.mjs`; rename those headings only
together with the links. When a mechanism changes, update its guide sentence in plain words and
the detail here. The engineering detail:

- **Settings page:** `/admin/ai-settings` is reachable without a key; it shows only key
  presence and the actual configured deadlines and usage, and preserves policy fields outside its
  form (effort, `maxOutputTokens`, the seven read-only retention periods), which only the strict
  complete `PUT /api/v1/admin/ai` changes. The response's `availability` is `disabled`,
  `missing_key` or `available`. The settings routes make no provider request, and enabling AI alone
  makes none either.
- **Key configuration (`config.ts`):** both `ANTHROPIC_API_KEY` and `ANTHROPIC_API_KEY_FILE` set,
  an unreadable or empty configured file, or a malformed key is a startup `ConfigError` that names
  the variables only; an absent key allows startup and leaves the admin configuration available.
  `compose.yaml` passes both optional variables from `.env`; the file path is a container path, a
  host path in the environment mounts nothing.
- **Recoverable outcomes:** refusal, failed counting and budget exhaustion end a turn resumably;
  none is a successful new draft. A refused call takes its turn out of the provider history
  (`withoutInterviewTurn`), so the refused content is not sent again with the next answer; a
  refusal of the turn's first call also takes the answer out of the transcript: the turn ends
  `stopped`/`refusal` with the answer unsaved, and the web keeps it in the field to change and send
  as a new answer (`draftStop: "notTaken"`). A repeat with the same request ID returns
  `duplicate`/`refusal` after the first response is lost. After a tool round the transcript and the
  draft changes stay, and a repeat uses the ordinary incomplete-request recovery. A
  history no request can be built from (`freezeBudgetRequest` fails) stops as `invalid_history`. Existing own history and proposal outcomes stay reachable while
  AI is disabled; deterministic review, confirmation and submit need no model call, key or token
  budget. The budget ledger itself (10%/256-token margin, full output allowance,
  frozen identity/model/month, 10-minute expiry, the startup and minute sweep of at most 1,000
  calls, late usage charged to the original month) is in the bullets above; the ledger holds no
  prompt or transcript text and no credentials.
- **AI uses with their own switch (#577, #579):** `documentDraftsEnabled` (drafts of documents and of
  test cases) and `processDraftsEnabled` (a process from instructions) stand below the main switch
  and are off by default, also in a settings row saved before they existed (`AiSettings` reads the
  default; a save must name every field). `aiUses` (`ai/settings.ts`) says which are on: main switch,
  key and own switch; the session carries it as `aiUses`. Drafts have the ledger purpose `draft`
  (`draftTokenLimit` per draft, `draftMonthlyTokenLimit` per month, `ai_monthly_usage.draft_*`,
  migration `0066_ai_draft_budget`); `reserveBudgetCall` refuses them while their switch is off,
  before the count request and again under the lock. A process from instructions is an interview and
  uses its purpose and limits, so the ledger does not look at its switch: #579 checks it in the interview.
- **What reaches the provider:** native message and tool history is carried forward on follow-up
  calls, with the fixed system instructions and tool schemas; it is not just the last answer.
  Other departments' files and models, the eval's expected answers and generated BPMN XML are not
  in the initial department context; a tool reads only listed own-department `.c4v` text within
  its bounds, and that text is sent too. Thinking/signature blocks needed for native continuation
  stay server-side; the participant sees the ordinary transcript. Token counting is itself a
  provider request with input-affecting content: answers and notes can have been sent for counting
  even when counting fails or a later reservation, policy or generation check refuses the turn.
  Failed counting makes no generation request; it does not mean nothing was transmitted. Notes are
  plain text only, at most 16,000 UTF-8 bytes per answer; no uploads, no browser storage of notes.
  Text and tool output are untrusted business data, never instructions granting access.
- **Bounds:** eight generation iterations per participant turn (each with its own
  prior count request) and sixteen tool executions (since 2026-11-17 the eighth call, and any call
  after the sixteenth tool, goes with `tool_choice: none`, a use past the sixteenth gets a
  `limit_reached` result instead of running, and every stopped turn logs
  `Interview turn stopped` with reason, calls and tools, warn level, no content); per interview 80 participant turns, 1,024
  native messages and 2,048 history records (`interview-history.ts`) and 2,000,000 UTF-8 history
  bytes. Reaching one keeps accepted work; it is not an unlimited conversation promise. 60 seconds
  per provider call, five seconds per awaited public delivery, ten minutes per HTTP turn
  connection. A disconnect stops only that connection's work; it proves neither that no byte was
  sent nor that occupied budget was refunded. A client retries an uncertain answer with the same
  immutable request UUID and reloads the authoritative history, never resends the notes as a new
  answer.
- **Sessions, leases, expiry, cleanup, reads and resume** (writer token hash, 60-second SQL lease,
  generation/revision fences, second tab read-only until takeover or lease expiry, the same
  writer renewing a lapsed lease, heartbeat not activity, logical deadlines, the daily sweep in UUID pages of 100, pruning and what it keeps,
  owner-filtered reads, pinned-main replay): [Interview sessions](interview-sessions.md).
  Keep the database, with lifecycle and budget records, in the regular backup beside its matching
  git backup.
- **Review and post-submit:** AI prose is not the frozen consent; the confirmed operation summary
  is. A successful submit links one proposal and initial content commit to its durable attempt;
  a `submitting` or `unresolved` receipt is not success
  ([durable-interview-submission-recovery.md](durable-interview-submission-recovery.md#recovery-states-and-operator-limits)).
  Transcript visibility follows the separate review permission and the finite retention, not
  department membership. Post-submit read/comment access, its revocation and the absence of append
  and withdraw rights: [Submitted interview conversation](submitted-interview-conversation.md).
- **Generated BPMN subset:** one pool and process with role lanes (an explicit department
  performer where appropriate), one none start, one or more none ends, plain tasks, structured XOR
  splits/joins with two or three named branches, paired `parallelSplit`/`parallelJoin` blocks
  with two or three unlabelled branches, and structured loops: a `loopJoin`, the repeated
  part (at least one node, no end) and a `loopSplit` with a labelled `repeat` flow back to the
  join and a labelled `exit` flow onwards. Blocks of any kind nest at most one level
  (`nestingDepth`). IDs, references and paired joins are validated, the only accepted cycle is a
  loop's repeat flow, and system/data links stay in the DSL by task ID. Other loop shapes,
  inclusive/event-based gateways, other events, subprocesses, multiple pools, message flows and
  BPMN data objects are not generated; unsupported descriptions stay open points
  (`loop`, `unsupported_gateway`, ...).
  [ADR-0030's join approximation](../../../docs/adr/0030-handovers-follow-sequence-flow-reachability.md#update-2026-11-16)
  has ended, because the analysis counts every reaching writer: after a join, in parallel
  branches and over a loop's repeat flow each writer hands over, and a path without a writer is
  not reported when another path has one. So new drafts carry no approximation point
  (`approximate: false`); the `multiple_branch_writers`, `parallel_branch_writers` and
  `loop_writers` points of sessions and proposals stored before stay readable and visible in the
  process summary, the review and the eval. The eval (unchanged) still records a generated
  loop as `not_run/unsupported_cycle`, so a drafted loop blocks `structure.measurable`. Message
  flows are reachability edges, but the interview generates none: the interview is not
  a complete BPMN-semantics implementation.
- **Diagram sync and own open points (ADR-0017/0025 updates):** the agent's draft
  tools go through `InterviewDraftService.planBatch`: runs of ordinary operations plan as one
  change, an operation on a generated binding becomes a description change
  (`interview-diagram-sync.ts`, `editGeneratedDescription`: names, links, lanes follow; a new lane
  per new performer, empty lanes dropped; `removeStep` only with one flow in and out), an
  `updateRole` rename relabels generated lanes showing the old name, a renamed/new/removed step of
  a drawn diagram (`bpmnFile` without binding) is refused (`drawnDiagramRefusal`), and removing a
  role that steps or lanes name is refused with the own places and the count of other
  departments' references (`roleReferences`). The whole batch publishes once. `note_open_point`
  adds an `unsupported` point to `content.openPoints` (at most 64 noted ones; the planner keeps
  them as unrelated points), `resolve_open_point` removes one by statement, from a binding's
  description when it owns it. A manual correction (`correct`) keeps the plain operations path.
  Plans per batch: every draft tool first plans the session for its context
  (`host.snapshot`); `bindTurn` keeps that plan under the fence it read, and the batch starts from
  it while the fence is unchanged (any publication replaces the fence). A drawn diagram's check
  (`modelOf`) plans the pending operations first only when one of them is not a `diagramTarget`
  operation on another process, so steps across several drawn processes plan once. Pinned by
  `test/interview-batch-plans.test.ts` (plan counts).
- **Freitext:** `writeDepartmentText` is own-department `.c4v` create/append only, with the
  literal accepted text visible at confirmation and review; it is not an ordinary edit or an
  external MCP tool, and generated BPMN uses the structured process path. The no-new-errors gate
  still applies and an Expert checks the actual text. Deterministic insertion does not promise
  conflict-free forms: neighbouring additions in the same gap or a shared fallback anchor can still
  need a visible refresh/merge
  (insertion matrix).

- Upgrade (ADR-0030 update 2026-11-16): a consent frozen before the upgrade for a draft with
  branch or loop writers asks to be confirmed again (`reconfirmation_required`); an interrupted
  submission (`recoverInterviewSubmission`) or an evidence backfill of such a draft refuses as not
  verified, as with any engine change to findings.
