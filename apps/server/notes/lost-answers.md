# A save whose answer got lost (#939, #961)

A proxy may cut the answer off while the save goes on, and Chromium sends a POST a second time by itself when the connection
had been used before and breaks before any answer (one `fetch()`, up to seven POSTs in a trial, one per open connection that breaks). So one click could make two
proposals, and one's own commit came back as „wurde inzwischen geändert“.

- **Which routes:** those with `once: true` in `ROUTES` (`packages/api-contract`): proposals, commits, comments, imports, scenarios,
  snapshots, sources and what else is created with one request. The web app names each click in the `Idempotency-Key` header
  (`REPEAT_HEADER`). Without it, or with something else than a UUID in it, a route answers as before: programs, the CLI and MCP.
- **`RequestMemory`** (`routes/request-memory.ts`) sits in front of every such handler, in `addContractRoute`, after access
  control and the body's check. The same id gets the answer of the first run, while it runs and after; with another content, or
  after the person's role or departments changed, 409 `conflict`.
- **`GET /api/v1/requests/:id`** (`requestOutcome`, session only, the person's own) waits 5 seconds for a running save, then says
  `running`, or how it ended. An invited person without a role may not ask: their comment still comes in once, and the page says
  that it does not know. Do not open the route for them.
- **What is kept:** in memory only, `REPEAT_LIMITS`: 10 minutes, 20 per person, 500 in all, an answer up to 32 KB; of the request
  a hash. A restart forgets it.
- **Never `once`:** the report of a reader (the memory would tie a person to it for 10 minutes, ADR-0052), an API token and the
  password of a local account (their answers are secrets). A report or a token that comes twice can be deleted.
- **Stopping:** the server waits for these saves (`preClose`), also when their connection is gone. Without the header it does not.
- Proposals of the guided forms carry an id of their own as well (`requestId`), kept with the proposal: sent again after a restart,
  they still find the one they made.
- Tests: `test/request-memory.test.ts` (with a proxy), `test/once-routes.test.ts` (each kind sent three times). A new route that
  creates something: mark it, and add it there.
