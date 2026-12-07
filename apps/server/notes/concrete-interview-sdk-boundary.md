# Concrete interview SDK boundary

`ai/interview-anthropic.ts` owns the concrete official `@anthropic-ai/sdk` 1.8.0 Messages/count
transport (Apache-2.0, server dependency only). It is not the prompt/tool/history loop,
permission check or budget admission. Missing approved `config.ai.apiKey` refuses before SDK
construction; no credential chain, alternate endpoint or fallback model is consulted. The fixed
production endpoint, zero SDK retries (the adapter's own loop retries, see "Failure classes and
retries" below), no-op logger, log level off, and explicit disabled SDK
tracing/propagation are mandatory. A final fetch wrapper replaces ambient auth/profile/trace
headers with the trusted API-key/version/content headers and rejects redirects. Its optional
in-process fetch injection is a local-test seam, not an installation endpoint setting.

`InterviewAnthropic.countTokens(frozenRequest, signal)` projects only the SDK-supported counter
fields from the exact frozen generation body; `max_tokens` and `stream` remain generation-only.
Unknown generation fields are refused rather than silently omitted from the estimate. The full
snapshot already contains `stream:true`; neither operation rebuilds prompts/tools/effort from
live state. Provider counts must be nonnegative safe integers. No local tokenizer; the only retry
is the one of a rate limit or an overload, below.

**Failure classes and retries.** A failed call maps to an `AiProviderFailure` of the
contract instead of the single `provider_error` (`failureOf`): from the SDK's typed error class,
then the status, then (an `error` event inside a stream has no status) the error type; never from
a message. 401/402/403 `key_refused`, 404 `model_unavailable`, other 4xx `request_rejected`, 429
`rate_limited`, 529 and every 5xx `provider_unavailable`, 408 and a connection timeout `timeout`,
any other connection error `network`. `provider_error` remains for a failure no class fits;
`isProviderFailure` tells the classes from the adapter's other problems.

`countTokens` and `generate` retry a rate limit (429) or an overload (529, 503) up to
`INTERVIEW_ANTHROPIC_RETRIES` (2) times, in **the adapter's own loop**, not the SDK's `maxRetries`
(which stays 0). The SDK's retry facility would have to fit the budget/fence design, so the
adapter keeps an own loop: the SDK's policy also retries 408, 409, every other
5xx and connection errors, where the issue names 429, 529 and 503 only, and its waits know
neither the call's deadline nor that a started stream must not be replayed. The loop's rules:

- The wait is the provider's `retry-after-ms` or `retry-after` (seconds or an HTTP date),
  otherwise `INTERVIEW_ANTHROPIC_RETRY_BASE_MS` (1 s), doubled for the second retry
  (`retryBaseMs` is an internal lower-only test bound).
- It stays inside the call's one whole-call deadline: a wait that does not fit what is left ends
  the call with the class at once, and the deadline's signal (the turn's cancellation, the
  agent's 500 ms fence poll) ends a wait.
- A generation is retried only while nothing of its answer arrived: the request is awaited with
  `stream.withResponse()` (the iterator's listeners are registered before, so no event is lost),
  an HTTP error rejects there before any event, and after the first event no retry happens. So a
  text delta is never delivered twice and no usage is observed twice.
- The budget is untouched by a retry: both loops run inside the one `count` and the one
  `generate` callback of `runBudgetedCall`, so a call has one reservation and one settlement
  whatever the number of attempts (`test/interview-agent-provider-failures.test.ts`).

`check({ model, effort }, signal)` is "Verbindung prüfen": one `messages.countTokens` for the
model with `thinking: adaptive`, `output_config.effort` and one fixed sentence, inside
`INTERVIEW_ANTHROPIC_CHECK_TIMEOUT_MS` (15 s), never retried. It answers `null` (accepted) or a
failure class; an answer that is no count is `provider_unavailable`, a cancelled check `timeout`.
The token count was chosen over a one-token message: it costs no output tokens and the URL allow-list stays the two endpoints. It proves
the key, the model and that the request shape is accepted by the counting endpoint; it does not
prove generation capacity (the provider limits generation separately), which the operations guide
says. Tests: `test/interview-anthropic-failures.test.ts`.

`generate(request, {signal,onText?})` uses the real SDK stream and `finalMessage()`. A whole-call
wall-clock deadline (60 seconds by default, at most 120 seconds through this internal constructor)
extends through body consumption and awaited asynchronous text delivery. Only text deltas reach
that callback, never thinking or tool JSON. It must independently fence current session/actor
before emitting; abort cannot undo an already-performed callback. The application validates
raw per-block tool JSON strictly before accepting the SDK's tolerant object (an object within
the interview tools' depth and node limits, `INTERVIEW_TOOL_LIMITS`: a deeper input, kept in the
history, would make every later request unbuildable), rejects duplicate IDs/unclosed or
inconsistent blocks, and preserves native content/thinking/signatures while
removing SDK-only helper properties. Stream content is bounded at 16 MiB; an internal `responseByteLimit` may only lower that
ceiling (small local fixtures use the identical SDK/accounting path). Overflowing input is refused,
not truncated into executable content. A response with a NUL character (U+0000) in any string or
tool-input key is refused too (`invalid_response`, in a tool input `invalid_tool_input`), with its
usage settled and no text delivered after it: the session's `jsonb` content cannot hold one, and
its publication would otherwise fail as a storage outage. A participant's answer with one is a
`bad_request` of the turn request.

The result separates `message` (native SDK Message or null), optional complete `KnownBudgetUsage`,
and a bounded safe `problem` enum. Terminal message usage overwrites cumulative totals once;
output already includes thinking, and cache categories are disjoint. Missing terminal delta/stop
or invalid required counters remain unknown. Known complete usage survives refusal/max-token
termination, invalid tool input and late abort/delivery failure for honest settlement. A null
message/problem never authorizes tool execution. No raw upstream errors, headers, prompts or
credentials are logged or returned. The interview agent owns reservation, durable calls/history, live
ownership, app cancellation and actual tool schema validation; this boundary alone launches no application
interview and publishes no draft/history. `test/scripted-anthropic.ts` provides a reusable real
SDK/local loopback HTTP fixture, without SQL/compiler setup or any paid endpoint.
