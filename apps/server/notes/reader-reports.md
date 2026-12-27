# Reports of readers (ADR-0052)

`reader-reports/service.ts` (`ReaderReportService`) is the one writer of `reader_reports` and `reader_report_help`;
`routes/reader-reports.ts` serves the contract routes. Not to be confused with the model's `report` elements and the
AI reports of value streams.

**Nobody may find out who reported.** Storing no name is the small part. Whatever holds a person **and** a time or a place
gives it back, and the request log holds the user id and the time of everything else a person does: so whatever tells the minute of a
report tells the name. What was closed, each with a test in `test/reader-report-privacy.test.ts`:

- **The route is `anonymous`** (`ContractRouteOptions`): `request.log` is silent, `anonymous-routes.ts` logs a refusal by route and
  status alone, the error handler writes to `app.log`, the load monitor calls it `background`. The handler logs nothing itself.
- **Requests are logged by their route** (`loggedUrl`, `app.ts`), never by their address, and `genReqId` is random: Fastify's own
  ids are counted, so a gap would show a request nobody wrote down.
- **The limit's window follows the clock** (`RateLimit`, `aligned`): `Retry-After` would else tell anyone the second of the hour's
  first report. Its key is the user id, so a second sign-in brings no second limit. In memory only.
- **`create` reads the models with `peekCompiled`**, never with `getCompiled` or `compiledCommit`, and follows no history: `compiled_models`
  keeps when a commit was last used.
- **`proposal_reads` has no time** any more: who opened a proposal stands there by name.
- **`upkeep`, hourly,** deletes and inserts all rows in a random order in one transaction under a table lock: `ctid` is the
  order they came in, `xmin` the transaction, which other tables tie to a time. Then, and after a deletion, `vacuum`: PostgreSQL only marks
  old rows and keeps their text, and in a table this small its own cleaning may not come by for months.
- Answers are sorted by day, then by the random id. `POST` answers nothing, no id either.

Before adding anything that runs, writes or logs on the way of a report, ask what it leaves behind.

**Who answers** (`owner.ts`): the department of the element, of its parent or of its file; `null`, the Experts, for systems with their
parts and interfaces (a `local` one as well) and for the rest. `readable` is the one rule for reading, changing and deleting, part of
every statement; whatever it excludes is `not_found`, like an unknown id. A department without a KeyUser
(`departmentsWithKeyUser`) is answered as `null`; the row keeps the department, so a later KeyUser finds the report.

**Where it stands** (`places.ts`): `element_key`, `step`, `read_ref` and `commit` are what was read and never change. `Places` finds the element
of today through `RefHistory` (`DocumentApprovals.historyOf`), across the merge base when the version does not hold the
commit (an archived scenario). `standingAt` is enough for `open`; `at` adds the names. `gone` is `element` or `step`; `open` counts one of a
gone step at its process.

**When a version ends** `settle` moves its rows by the state of the proposal or scenario, before every read: nothing depends on
having heard of the end. `settledAudit` also settles when a branch is deleted, since a scenario of the same name may follow. Of a
scenario merged into `main` that lives on, only what was read up to the go-live (`source_head`) moves.

**The department** follows a rename (`followRenames`, `onKeysRenamedOnMain`); one that came in meanwhile with the next `upkeep`.

**What was made of it:** the client sends the proposal or commit (`answerReaderReport`) after it saved. `merged` offers to close
the report; nothing closes one by itself.

**Tests:** `reader-reports.test.ts`, `reader-report-privacy.test.ts`, their company in `reader-report-world.ts`; the public demo in
`public-demo.test.ts`.
