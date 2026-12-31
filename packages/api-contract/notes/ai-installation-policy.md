# AI installation policy

`ai-settings.ts` carries nonsecret strict `AiSettings`/`InterviewRetention`, `AiMonthlyUsage`,
`AiDataNotice` and `AiSettingsResponse`. `aiSettings` (GET) and `updateAiSettings` (PUT) use
`/api/v1/admin/ai`, admin/session-only; admin configuration remains reachable while disabled or
missing a key. A PUT names every policy field, writes those that differ from `seen` (`mergeSeen` in `seen.ts`; without `seen` all of them) and rejects unknown fields, zero/forever retention,
invalid model identifiers and an output allowance above either token cap. No key field exists.
Responses expose `keyConfigured`, `availability` (`disabled`, then `missing_key`, otherwise
`available`) and `aiAvailable`. `Session.aiAvailable` defaults false when decoding older servers;
it means enablement plus key presence, not permission or remaining budget. `Session.gitHttp`
 is `C4V_GIT_HTTP` on the session, identity and login answers, also an installation
setting and never a grant; it too defaults false for older servers, so no git line shows that
cannot work. The optional
`Session.defaultLocale` (`de`/`en`) is the `defaultLocale` of `c4visual.json` on `main`: present
on the session and identity answers for a caller with a role, absent in the login answer, for
`role: null` and when the workspace sets none. Monthly usage separates
charged/pending tokens in one UTC accounting month owns reservation/settlement.
`consumedTokens` includes conservative charges for expired unknown usage, not only known actual
usage; it is an application charge counter, not a provider billing receipt.
The structured notice names all its outbound data categories (other departments' role names; the project briefing, version 3; other departments' KPI names and the department's
data fields, version 4; other departments' names, version 5; the value streams with their stages
and other departments' process names with their stages, version 6; a process interview's process
in full, `process-context`, version 7) and actual configured
retention; its `version` is `INTERVIEW_NOTICE_VERSION` ("7");
consent/session deadline and deletion enforcement are. Absolute expiry fields for active
and paused states both count from first start. AI policy writes add `ai-settings-change` to the audit log and
`ai-settings` to its kind filter (actor/time and `AuditEntry.aiSwitches`: what was turned on or off, no other value).

**Connection check and provider failures.** `AI_PROVIDER_FAILURES` / `AiProviderFailure`
are the classes of a failed provider request, by what an admin can do: `key_refused` (401, 402,
403), `model_unavailable` (404), `request_rejected` (other 4xx), `rate_limited` (429),
`provider_unavailable` (529, 5xx), `timeout`, `network`. Never a provider message.
`checkAiConnection` (`POST /api/v1/admin/ai/check`, admin and session only) takes the strict
`AiConnectionCheckRequest` (`model`, `effort`; no key field) and answers
`AiConnectionCheckResponse`: `outcome` (`AI_CONNECTION_OUTCOMES`: `ok`, `no_key`, the failure
classes, `throttled`), `model` (set exactly with `ok`), `checkedAt` and `retryAfterSeconds` (set
exactly with `throttled`, at most `AI_CONNECTION_CHECK_INTERVAL_SECONDS`, 10). The schema is
strict: no field can carry a provider text. `AiSettingsResponse.lastFailure` (`AiLastFailure`:
`reason`, `at`; `null` when none, left out by an older server) is the last provider failure of an
interview call. The audit log has `ai-connection-check` (kind `ai-settings`) with
`AuditEntry.aiCheck` (`AuditAiCheck`: the outcome, never `throttled`), set on that event only.
`INTERVIEW_TURN_STOP_REASONS` ends with the failure classes a generation call can stop with
(`timeout` was there); a failed token count stays `count_failed`. Tests:
`test/ai-settings.test.ts`.

`AiSettingsResponse.recommendedModel` (optional, #549): the new default for an install whose stored
model is an earlier default, with `providerRetentionDays` when the provider keeps requests longer
for it. Absent for a chosen model and from older servers.
