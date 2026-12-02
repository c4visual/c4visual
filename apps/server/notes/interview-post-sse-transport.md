# Interview POST/SSE transport

`routes/interview-stream.ts` registers session-only, grant-aware `POST /api/v1/interviews/:id/turn`
with the shared strict `InterviewTurnRequest` (writer, revision, durable request UUID, locale and
at most 16,000 UTF-8 answer bytes). Actor and exact private login come only from authentication;
API tokens are refused centrally. The JSON body limit is 100,000 bytes to allow JSON escaping.
No model, provider/context, operation or raw file input belongs to this route. It changes no
SDK, credential, token-budget or provider-retry policy.

Use fetch with a same-origin cookie and a POST body; this is not an EventSource GET or a token in
a URL. The success media type is `text/event-stream`; each JSON data frame matches
`InterviewStreamEvent`. Error statuses before choosing the stream use ordinary `ApiError`.
After that, only closed safe reason codes can be sent, never arbitrary exception messages,
details, SQL parameters, SDK blocks or stacks. Cache-Control is no-store, and normal security
headers remain on the streamed response through Fastify's ordinary stream sender.

`ai/interview-event-writer.ts` serializes deliveries with at most 4,096 bytes of text per frame,
an 8,192-byte encoded frame, 4,000,000 bytes and 16,384 events per connection. JSON escaping
counts toward bounds. Writable backpressure is awaited, with a five-second per-delivery ceiling
and a ten-minute connection ceiling. Internal fixture limits may only lower the writer bounds.
The effective coordinator `onText` delivery signal is checked after asynchronous work and before
emission. A guard that cancels synchronously cannot leave an unhandled losing promise.

Every frame, including duplicate/stopped/error outcomes, follows current principal lookup and a
final exact-login/lifetime SQL read. Nonterminal started/text/tool/draft frames also require
current AI enablement and the exact active turn ID; a disable/re-enable cannot revive an old
turn even when generation/lease/status remain unchanged. No other await follows that final read
before synchronous framing/write. Final metadata can legitimately have no active turn. Lost
identity/lifetime/writer authority withholds even minimal IDs and ends the response.

The private agent's optional bounded observer exposes claim, safe tool-name/status and accepted
draft-revision notifications, never raw tool input/results or thinking. Draft events advertise
validated preview availability/staleness; fetch the existing draft GET for actual preview
content rather than carrying XML in SSE. Wire `revision` is the current accepted session revision;
completion's `turnRevision` preserves the historical result revision without regressing metadata.
Connection sequence is not a durable token-replay cursor. Reconnect reads the existing authorized
session/history/participation/draft endpoints; these remain model-free and owner history stays
available while AI is off. An identical POST UUID never launches twice; changed retry content
gets request_changed. Streamed partial text is provisional and never becomes provider history.

A completed request body is not a disconnect. Listen to request aborted and premature response
close, abort only that request controller, and detach listeners/clear deadlines. Never call
cancel(interviewId) on a connection close: it could abort a newer taken-over turn. The agent's
SQL claim, fence, settlement and durable native history remain authoritative. The chat UI and the
pasted-notes presentation live in the web app.

`test/interview-stream.test.ts` uses real listening HTTP and the existing concrete SDK/local
provider fixture. `interview-stream-fence.test.ts` controls actual final-read interleavings with
an independent app's SQL settings update; the bounded writer tests cover Unicode/JSON framing,
late callbacks, slow drain and finite caps. These fixtures make no paid provider calls.

The stream lifecycle uses preClose, not merely onClose: abort active request controllers before
HTTP draining, and set a closing flag so a request released from authentication SQL afterward
cannot enter a new provider turn. The handler registers/removes its controller without an await
between the closing check and registration. Native app.close and late-auth tests exercise this
actual order. A budget-exhausted completion may carry actual budgetScope (interview or month)
from reservation admission; no balance, limit or currency estimate is invented. The optional
carrier is absent on other stops and may be unknown on a durable retry.
