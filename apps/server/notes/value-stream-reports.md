# Value stream reports (ADR-0045, #397)

Read before changing `ai/value-stream-report.ts`, `ai/value-stream-draft.ts`,
`ai/value-stream-impact.ts`, `routes/value-stream-reports.ts` or the `value_stream_reports` and
`value_stream_report_drafts` tables.

- **Routes:** `GET /api/v1/value-stream-reports?valueStream=` (viewer, `read`: the list of at most
  50, the newest whole, `main`'s commit, whether a new one could start), `GET …/:id` (viewer,
  `read`), `POST /api/v1/value-stream-reports` (expert, `tokenScope: none`: a login session only,
  so an API token never spends the AI budget). Reports judge `main`'s head; the web marks one of
  another commit „veraltet“.
- **Identity and cache:** one row per value stream, commit, locale, prompt version
  (`VALUE_STREAM_REPORT_PROMPT_VERSION`, raise it with every change of the instructions, the
  output schema or the context's format) and model (unique index). A request that finds its
  identity stored returns it (`cached: true`) without a provider call, an audit event or a look
  at the AI switch. Two requests of one identity on one process share one call (`running`); on
  two processes the unique index keeps the first, the second answers it as `cached`.
- **Order of refusals, nothing sent before them:** `ref_not_found` (no `main`),
  `element_not_found` (no such value stream on `main`), the stored report, `ai_unavailable` (off,
  no key), `ai_budget_exhausted` from `blocked()` (`blockedBudget` in `ai/budget-state.ts`: the lower bound `budgetReservation(0,
  maxOutputTokens)` against the per-report, the reports' month and the install's month, from the
  database alone). Then the count request (it sends the context) and the locked reservation
  (`reserveBudgetCall` with `purpose: "report"`, the report's id as the accounting id). A refusal
  of the locked reservation carries `sent: true` (`reportCounter` knows the count went out), so
  the panel never says „Nichts wurde gesendet“ then and the schedule uses the week (#423).
- **Ledger:** `ai_budget_calls.purpose` and `ai_monthly_usage.report_consumed_tokens` /
  `report_reserved_tokens` (migration `0053_value_stream_reports`); `changeCharge` moves the report
  counters with the month's for a report call; expiry and late settlement as for interviews.
  `interviewLimit` of a report call records `reportTokenLimit`. Admins see the month's report spend
  in `GET /api/v1/admin/ai` (`usage.reportConsumedTokens`, `reportReservedTokens`).
- **The call:** `valueStreamReportRequest`: the fixed instructions (English, the report in the
  locale's language; shared processes and `alsoAffects`; targets where the stream declares them),
  the context of `valueStreamReviewContext` (`packages/context-pack`) as compact JSON, adaptive
  thinking, the settings' effort and `maxOutputTokens`, `output_config.format` with
  `VALUE_STREAM_REPORT_SCHEMA` (no length or count constraints: the provider's subset). Its own
  `InterviewAnthropic` with a 120 s timeout (`VALUE_STREAM_REPORT_TIMEOUT_MS`); the server's
  close aborts it. A provider failure class goes to `AiProviderStatus` as an interview's does,
  also one of the count request (`reportCounter`, shared with the drafts). The dimension list of
  the instructions and of the schema (`valueStreamReportSchema`) is the stream's
  (`reportDimensionsOf`: `targetFit` only where its maturity has it, or, not assessable, where it
  states a target). The instructions explain the cut context (`truncated`, `processesCut`,
  `stepsCut`) and the linked processes (a step's `calls`: inside the step, no missing hand-off and
  no follow-up to suggest, data not checked across the link); prompt version 4 (#497), as is the
  draft's, which reads the same context.
- **Validation (`validateReport`):** JSON or `invalid_response`; per point text (trimmed, NUL
  removed, cut at 1,000 UTF-16 units as the contract counts, never inside a surrogate pair; the
  overall comment at 2,000), a dimension of the stream (`reportDimensionsOf`) and a severity, `refs` only keys of the
  context's `names` (deduplicated, at most 12), `alsoAffects` only other value streams a process
  of the point's refs stands on; a point without a valid ref is dropped; at most 12 per section;
  none left: `no_valid_points`. Failures store nothing; their tokens stay charged. A report keeps
  what the context's caps left out (`reportCutOf`: processes, findings, KPIs, processes with
  steps cut) in its `report` JSON as `cut`, answered as `ValueStreamReport.cut` and by MCP.
- **Interviews after a report:** `interviews` rows whose `process` a weakness or idea names,
  created after the report and begun (`active`, `paused`, `confirmed`, `submitting`,
  `submitted`; never an invitation not taken up, cancelled, expired or abandoned), the earliest
  per process.
- **F2 renames:** `followValueStreamRenames` (registered in `app.ts` with
  `models.onKeysRenamedOnMain`) moves the reports, drafts, the schedule and mails not sent yet of
  a renamed `valueStream:` key in one transaction; a schedule the new key has already stands
  (#423). It holds the advisory lock `VALUE_STREAM_RENAME_LOCK`, which a report's insert takes too:
  under it the insert stores the report under the stream's key on `main` now
  (`keyRenamedSince` of `model/renamed-since.ts`, the app's renamed-key trailers since the
  evaluated commit, with the service's `models`), the commit staying the one it read; so a rename
  while the AI answers never leaves a report under the retired key, for a weekly run or a
  request (#435).
- **Audit:** `value-stream-report` (kind `ai-settings`): report id, value stream, commit; never
  text. A cached answer records nothing.
- **MCP:** `serverMcpContext`'s `reports` gives `valueStreamReport` (`latest`, `report`), so
  `/mcp` lists `get_value_stream_report`.
- **Weekly schedule** (#398, `ai/value-stream-report-schedule.ts`, ADR-0045 update 2026-12-12):
  `value_stream_report_schedules` (migration `0054`), one row per scheduled stream (no row: off),
  `weekday` 1–7 (ISO). Routes `valueStreamReportSchedules` / `setValueStreamReportSchedule`
  (`/api/v1/admin/value-stream-report-schedules`, admin, `tokenScope: none`); turning one on needs
  the stream on `main` (`element_not_found`); one `value-stream-report-schedule` audit event
  (value stream, weekday). `scheduleValueStreamReports` runs `runDue` at ready (not awaited) and
  hourly (`deps.valueStreamReportScheduleIntervalMs`). Due from `nextRunAt(weekday, max(lastRunAt,
  updatedAt))`: the weekday's 00:00 UTC after it. `runOne` claims the row (`lease_owner`,
  `lease_until`, `VALUE_STREAM_REPORT_LEASE_MS` 15 min) with one `update … where lease free`, its
  `lease_owner` a token of that claim alone, re-checks due on the claimed row, decides and releases
  with the outcome on the row that holds the token (also after a rename moved it, #435); the
  report's mail takes the stored report's key. `decide`: no main / no
  stream → consumed `skipped`; the stream's latest report on main's head → consumed `unchanged`
  (before the AI switch: nothing sent); AI off / no key → `skipped`, not consumed; else
  `create({ actor: null })` (author `schedule`, audit actor `null`, `defaultLocale`):
  `ai_budget_exhausted` → `skipped` with the scope, not consumed (consumed when `sent`: the count
  went out), `queueValueStreamReportSkipped`;
  `ai_report_failed` → consumed `failed` with the reason; `cached` → `unchanged`; else `created`
  and `queueValueStreamReport` (score and the previous report's score). The server's close
  signal (`signal`) stops `runDue`; a check it cut short releases its lease and records nothing,
  so the schedule stays due at the next start.
- **Tests:** `test/value-stream-reports.test.ts` (scripted provider: validation, cache, roles,
  refusals before sending, failures, interviews, audit), `test/ai-budget-report.test.ts` (the
  ledger's report limits), `test/value-stream-report-schedule.test.ts` (the setting's access and
  audit, `nextRunAt`, the decision: moved, unchanged, AI off, budget; the lease with two
  schedulers, the mails and their texts).

## Drafts from an idea (#399, ADR-0045 update 2026-12-12)

- **Routes:** `POST /api/v1/value-stream-reports/:id/drafts` `{ idea, locale }` (expert, `none`),
  `GET /api/v1/value-stream-report-drafts/:id` (expert, `read`),
  `POST /api/v1/value-stream-report-drafts/:id/proposal` `{ planHash }` (expert, `none`). The
  report's `drafts` lists the newest draft of each idea with its proposal's number and state
  (`whole()`, a left join on `proposals`); a draft with an open proposal, else one with a closed
  one, wins over a newer draft without (#423).
- **Order of refusals before sending:** `not_found` (report or idea), `ref_not_found`,
  `element_not_found`, a stored ready draft of the same report, idea, commit, locale, prompt
  version (`VALUE_STREAM_DRAFT_PROMPT_VERSION`) and model (`cached`, no call), `ai_unavailable`,
  `ai_budget_exhausted` from the report service's `blocked()`. The call is a report call on the
  ledger (`purpose: "report"`, the draft's id as accounting id); provider failures are
  `ai_report_failed` with the report's reasons.
- **Audit:** `value-stream-idea-draft` (kind `ai-settings`, #690): value stream and commit, recorded right before the call, so also
  when it fails or is refused; never the idea or the draft. A `cached` answer records nothing, and requests that share one call
  (`running`) are one entry, the first person's.
- **Checking the answer (`checkDraftAnswer`):** not the schema's JSON: `invalid_response` (502,
  nothing stored). Otherwise a stored draft, refused on the first fault: no operation, more than
  40, an `op` outside `VALUE_STREAM_DRAFT_OPERATIONS` or a `linkStep` with `calls` (both
  `operation_not_allowed`), a shape `EditOperationSchema` refuses, a
  `process` (or an `addStage`/`setProcessStage` value stream) that is no key of the context's
  `names`, a `removeStep` on a process without a BPMN diagram on the planned commit
  (`step_without_bpmn`, the `hasBpmn` option; the context's `bpmn` flags by default). An accepted
  `removeStep` removes the step's `calls` with its other links. Then `planDraft`: `planEdits` on the commit of the context (`invalid_edit`, no paths:
  `no_changes`, a failing gate: `compile_errors` with the introduced errors), the preview
  (`editPreviewOf`) and `valueStreamImpact` (pure, `ai/value-stream-impact.ts`: the streams a
  changed process stands on before or after, or `addStage`/`setProcessStage` names; scores of
  `valueStreamMaturities` on both compiles; follow-ups and `handOffHintsOnStream` diffed per
  stream, at most 50 per list, the rest counted).
- **Stored:** `value_stream_report_drafts` (migration `0054`, also adding `ai` to the origin
  checks of `proposals` and `audit_events`); `draft` is `json`, never `jsonb`, so a re-plan of the
  stored operations gives the stored `planHash`. A check ties `status` to `planHash` and a
  proposal.
- **The proposal (`propose`):** one at a time per draft (`KeyedLock`); a draft with a proposal
  answers it, also one whose proposal (origin `ai`, `originRef` the draft) was made but not
  linked (`unlinkedProposal` links it); a refused one is `conflict`. `planDraft` checks every
  `removeStep` on the head it plans on: a process without a diagram there stores the draft
  refused (`step_without_bpmn`) and answers `conflict` `draft_refused` (#423). When `main` moved or the `planHash` differs, `planDraft`
  on the head: a refusal is `compile_errors`, `invalid_edit` or `invalid_changes`; another
  `planHash` or impact updates the row and answers 409 `ref_changed`
  (`ValueStreamDraftChangedDetails`). Then `proposeOperations` (origin `ai`, transport from the
  route, author „C4visual AI on behalf of“ `authorOf` the Expert, `originRef` the draft id, the
  proposal request id the draft id), title `draftProposalTitle`, description
  `draftProposalDescription` (i18n `ui.valueStreamDraft.proposal`, the draft's locale, ≤ 4000
  characters, the report's path `/r/main/process?stream=…&report=…`).
- **Tests:** `test/value-stream-drafts.test.ts` (scripted provider: a ready draft with its impact on
  two streams, cache, the proposal's origin, title, description, author and idempotence; refused
  drafts: an operation outside the list, the gate, an unknown target, a planner refusal, no
  operation, broken and refused answers; the re-plan before a proposal; roles, session only, 404s,
  AI off).
