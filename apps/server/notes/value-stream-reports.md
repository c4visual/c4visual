# Value stream reports (ADR-0045, #397)

Read before changing `ai/value-stream-report.ts`, `routes/value-stream-reports.ts` or the
`value_stream_reports` table.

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
  no key), `ai_budget_exhausted` from `blocked()` (the lower bound `budgetReservation(0,
  maxOutputTokens)` against the per-report, the reports' month and the install's month, from the
  database alone). Then the count request (it sends the context) and the locked reservation
  (`reserveBudgetCall` with `purpose: "report"`, the report's id as the accounting id).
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
  close aborts it. A provider failure class goes to `AiProviderStatus` as an interview's does.
- **Validation (`validateReport`):** JSON or `invalid_response`; per point text (trimmed, NUL
  removed, cut at 1,000 characters), a known dimension and severity, `refs` only keys of the
  context's `names` (deduplicated, at most 12), `alsoAffects` only other value streams a process
  of the point's refs stands on; a point without a valid ref is dropped; at most 12 per section;
  none left: `no_valid_points`. Failures store nothing; their tokens stay charged.
- **Interviews after a report:** `interviews` rows whose `process` a weakness or idea names,
  created (invited) after the report, the earliest per process.
- **Audit:** `value-stream-report` (kind `ai-settings`): report id, value stream, commit; never
  text. A cached answer records nothing.
- **MCP:** `serverMcpContext`'s `reports` gives `valueStreamReport` (`latest`, `report`), so
  `/mcp` lists `get_value_stream_report`.
- **Tests:** `test/value-stream-reports.test.ts` (scripted provider: validation, cache, roles,
  refusals before sending, failures, interviews, audit), `test/ai-budget-report.test.ts` (the
  ledger's report limits).
