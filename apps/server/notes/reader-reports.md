# Reports of readers (ADR-0052)

`reader-reports/service.ts` (`ReaderReportService`) is the one writer of `reader_reports` and `reader_report_help`;
`routes/reader-reports.ts` serves the contract routes. Not to be confused with the model's `report` elements and the
AI reports of value streams.

**No name, no time.** No column, audit event or line of the route names a person or more than the day; each has its test in
`test/reader-report-privacy.test.ts`. The owner decided that it goes no further (ADR-0052 §3): the general request log, the caches and the other
tables stay as they are, and the guides say that people may guess.

- **The route is `anonymous`** (`ContractRouteOptions`): `request.log` is silent, `anonymous-routes.ts` logs a refusal by route and
  status alone, and the error handler writes to `app.log`. The handler logs nothing itself.
- **The limit** counts the user id, in memory only, so a second sign-in brings no second limit. Its refusal has no `Retry-After`: the window starts
  with somebody's first report.
- Answers are sorted by day, then by the random id. `POST` answers nothing, no id either.

`upkeep`, daily, deletes what was closed 90 days ago, before anything that can fail.

**Who answers** (`owner.ts`): the department of the element, of its parent or of its file; `null`, the Experts, for systems with their
parts and interfaces (a `local` one as well) and for the rest. `readable` is the one rule for reading, changing and deleting, part of
every statement; whatever it excludes is `not_found`, like an unknown id. A department without a KeyUser
(`departmentsWithKeyUser`) is answered as `null`; the row keeps the department, so a later KeyUser finds the report.

**Where it stands** (`places.ts`): `element_key`, `step`, `read_ref` and `commit` are what was read and never change. `Places` finds the element
of today through `RefHistory` (`DocumentApprovals.historyOf`), across the merge base when the version does not hold the
commit (an archived scenario). Its answers stay in memory until the next recorded ref update (`forget`): before that nobody knows the
commit's renames. `standingAt` is enough for `open`; `at` adds the names. `gone` is `element` or `step`; `open` counts one of a
gone step at its process. Only a commit that is not there or can never be read counts as gone; when git fails for the moment the read fails, too,
and nothing of it is kept. The same holds for `settle`: a read that cannot move the reports fails and shows none at an ended version.

**When a version ends** `settle` moves its rows by the state of the proposal or scenario, before every read: nothing depends on
having heard of the end. `settledAudit` also settles when a branch is deleted, since a scenario of the same name may follow. Of a
scenario merged into `main` that lives on, only what was read up to the go-live (`source_head`) moves. A proposal of an earlier scenario of the same name does not count: its
`source_head` is not on the line of the living branch (`RefHistory.indexOf`).

**The department** is stored as an org key (`org:lager`), not as the id every other table holds, and follows a rename (`followRenames`, `onKeysRenamedOnMain`); one that came in meanwhile with the next `upkeep`.

**What was made of it:** the client sends the proposal or commit (`answerReaderReport`) after it saved. `merged` offers to close
the report; nothing closes one by itself. A commit or a merged proposal is an answer only while the head of the version the report belongs to
contains it (`answersOf`): what was corrected in a scenario that was given up is not in `main`.

**Tests:** `reader-reports.test.ts`, `reader-report-privacy.test.ts`, their company in `reader-report-world.ts`; the public demo in
`public-demo.test.ts`.
