# A save whose answer got lost (#939, #961)

A proxy may cut the answer off while the save goes on. So one click could make several proposals, and one's own commit came back
as „wurde inzwischen geändert“.

**One click can be seven requests.** Measured on 2026-12-30 with Chromium 161: the built page, the real server, and between them a
small Node proxy that passed each save on, waited for the server's answer and then closed the browser's connection without a
byte. One click on „Kommentieren“, and one on „Speichern“ in the DSL editor, arrived seven times each. With a plain page and server
and one open connection it was two requests for one `fetch()`; none was repeated on a new connection, after a 504 page, or when the
answer broke off in the middle. That Chromium goes through its open connections one by one is our reading, not proven. No code of ours
sends a save again, so none can stop it: that is why the server has to remember.

- **Which routes:** those with `once: true` in `ROUTES` (`packages/api-contract`): whatever is saved with a `POST`. The test "comes in
  once, or says here why not" in `test/routes.test.ts` there names every other `POST` with its reason, so a new save cannot forget it.
  The web app names each click in the `Idempotency-Key` header (`REPEAT_HEADER`). Without it, or with something else than a UUID in
  it, a route answers as before: programs, the CLI and MCP.
- **`RequestMemory`** (`routes/request-memory.ts`) sits in front of every such handler, in `addContractRoute`, after access
  control and the body's check. The same id gets the answer of the first run, while it runs and after; with another content, or
  after the person's role or departments changed, 409 `conflict`.
- **`GET /api/v1/requests/:id`** (`requestOutcome`, session only, the person's own) waits 5 seconds for a running save, then says
  `running`, or how it ended. An invited person without a role may not ask: their comment still comes in once, and the page says
  that it does not know. Do not open the route for them.
- **What runs and what is kept stand apart** (#1003). A running save is always known, whatever the number: else it could come in
  twice, and a server that stops would not wait for it. There is no limit for them; each runs anyway, known or not. Only the
  answers are limited, `REPEAT_LIMITS`: 10 minutes, 20 per person, 500 in all, 32 KB (bytes) each; the one that ended first goes
  first. A timer forgets them after their time, also when no other save comes; it keeps no server alive. Of the request only a hash is held. In memory only: a restart forgets it.
- **A save that failed** (#1011) is told again with the status and code of its first answer. What an error becomes is said in one
  place, `errorAnswerOf` (`src/error-answer.ts`): the error handler sends and logs it, the memory keeps it (`KeptAnswer`). The text
  of an error that is not the server's own is told at most once and never kept. A new kind of error goes there, with a line in
  `test/error-answer.test.ts`.
- **Headers** (#1002): what the save's handler says as `Cache-Control` is said again with its answer; no other header is, never a
  cookie. `requestOutcome` always says `no-store`, also when it refuses (`noStore` of `addContractRoute`). A route that is `once`
  and says something else than `Cache-Control` that matters needs a thought first: `test/once-headers.test.ts`.
- **Never `once`:** the report of a reader (the memory would tie a person to it for 10 minutes, ADR-0052), an API token and the
  password of a local account (their answers are secrets), an interview invitation and one's own interview (the answer names the
  person; #979). A report or a token that comes twice can be deleted; a second invitation is refused, and only one mail goes out.
- **What the page says of a save that is not `once`** (#1020), also `PUT`, `PATCH` and `DELETE`: never that it failed, but that nobody knows, and what to do then
  (`orUnknown` of the web's `lib/api.ts`). `shell.unknown.again` where the same button does the same again and a second time is as good as one, else `list` or `page`; words of its own where these do not help: a password, a
  token and an account (shown once), a reader's report (nobody can look). A new save takes one of them. A page whose saves name the version they start from (the project briefing) must not move it by itself, also when the network comes back and loads it again (#1041): where both have changed the same text, the draft keeps its version, so that the server refuses the save. The refusal then says that it may have been one's own save. A refusal after it may be the answer to the browser's own second request, and the page cannot tell:
  "the current password is wrong", "the one-time password is no longer valid" and "this username is taken" therefore name that case, too. The server's check of a password knows nothing of this.
- **Merge and refresh** need nothing more: they are fenced by the heads in their request, so a second one without an id is refused
  (`proposal_not_open`, `proposal_changed`), as before.
- **Stopping:** the server waits for these saves (`preClose`), also when their connection is gone. Without the header it does not. One whose request was accepted before and whose body came in after that begins later: so it waits twice more, 7 seconds at
  most each, when no request is open any more and right before the database closes; then none begins any more (#1022). The Compose files give it 30 seconds (`stop_grace_period`), as Kubernetes does.
- **An answer that was too large to keep:** the second request gets 409 `conflict` with `AnsweredDetails`. That is no refusal; the page says that it does not know (#1022). A page of 0.6.6 or older takes it for a refusal, as before.
- Proposals of the guided forms carry an id of their own as well (`requestId`), kept with the proposal: sent again after a restart,
  they still find the one they made.
- Tests: `test/request-memory.test.ts` (with a proxy), `test/once-routes.test.ts` (each kind sent three times). A new route that
  creates something: mark it, and add it there.
