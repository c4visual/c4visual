# ADR-0052: Readers report mistakes without a name

- **Status:** Accepted (the owner merges it with #572)
- **Date:** 2026-12-27
- **Builds on:** [ADR-0049](0049-documents-belong-to-processes-and-steps.md) (§9, the five questions; the address of a
  step), [ADR-0044](0044-comments-on-processes-are-app-data.md) (app data anchored by key),
  [ADR-0051](0051-departments-approve-their-own-documents.md) (§4, whether a department has a KeyUser) and
  [ADR-0037](0037-public-read-only-demo.md) (the public demo refuses foreign app data)
- **Amends:** the server's request log: a request is logged by its route, not by its address (section 3)

## Context

New colleagues, testers and people on the shop floor find the mistakes in an instruction. They cannot write in it and do
not know whom to tell. Whoever asks them to sign a report gets none: a report about a wrong instruction is easily read
as a report about the person who wrote it, or about the one who worked by it.

The forces:

- **Nobody can find out who reported.** A company with a works council relies on that promise. It is broken by one place
  that knows, not by the table alone.
- **The department must be able to work with a report:** what it is about, which version was read, roughly when.
- **The next reader must be warned**, also when nobody has answered yet.
- **C4visual is no ticket system.** Without a name there is no answer and no question back.

## Decision

### 1. A report is app data without an author

A report has a kind (*something is wrong*, *something is missing*), a text of up to 2,000 characters that is shown as plain
text, the key of the element, for a step its id, the version and commit that was read, and **the day** (UTC). It lives in PostgreSQL
(`reader_reports`), never in git. The person sees and edits everything that is sent. Nothing is reported automatically.

Every signed-in reader reports, viewers included, on `main`, on scenarios and on open proposals. A snapshot takes none:
nothing in it can be corrected. A login session only, never an API token, git or MCP, because a token has a name and
a time of last use. The route takes the key of any element, so a later page only adds the button.

### 2. The five questions of ADR-0049 §9

| Question | Reports |
|---|---|
| Where does it attach? | At any element by its key, or at a step by the address of ADR-0049 §2 |
| Which department or role answers for it? | The department that owns or declares the element. The Experts for systems, modules and interfaces, for what no department owns or declares, and for a department without a KeyUser |
| What makes it valid? | Nothing: it is a hint, no fact. It names the version that was read |
| When does it end? | When somebody sets it to done or dismissed; 90 days later it is deleted. It does not end with its version (section 5) |
| How is a mistake reported? | Whoever reads a report can dismiss it, pass it on or delete it for good |

### 3. What keeps the name out

Storing no name is not enough: every other trace with a person **and** a time or a place would give it back.

- **No row names a person,** also not who closed or passed on a report. The ids are random, the answers are sorted by day and
  then by id.
- **The place in the table is no clock.** PostgreSQL keeps rows in the order they came and marks each with the number of its
  transaction, which other tables tie to a time. Every hour all rows are written anew in random order in one transaction, and
  the old ones, like deleted ones, are removed from the table's file at once.
- **No other table is a clock.** Sending leaves no mark in the cache of the models, and who opened a proposal is kept without
  the time (until now with it, which nothing used).
- **Sending is not audited** and starts no mail.
- **The server writes no request lines for the route,** also none that says a request was slow or held a database
  connection. A refusal or failure is logged with its route and status, without address, user id and element.
- **The app loads nothing because somebody reports.** The help text comes with the page, the dialog is no file of its own, and after
  sending the page counts up by itself. A request at that moment would stand in the log with the user id.
- **Request lines do not say what was read.** They carry the user id and the time, and until now the address with the key of
  the document. Where one person opened an instruction that day, the log would have named the reporter. So a request is logged by its
  route (`/api/v1/refs/:ref/documents/:key`), the web app's pages without their path, and request ids are random.
- **The limit** of 30 reports per person and hour is kept in memory only. It counts the person and not the session, or a second sign-in would
  bring a second limit. Its hours are those of the clock: a wait that began with the first report would tell everyone its second.

**What remains.** The dialog promises „Ihr Name wird nicht gespeichert.“ and no more, and the security overview and the guides say the rest:

- People may guess who wrote a report: from its words, its day, or because few read a scenario or a proposal. The list of who opened a
  proposal stays, without times.
- **A report is visible at once.** The log says who used the app when, so an admin who watches the page live and reads the log can work out the
  person. The owner decided this (2026-12-27): the next reader is to be warned at once, and hiding the moment would not
  help against the words of a text.
- The commit says which version was read, so on a day with several commits it narrows the time.
- PostgreSQL's own write-ahead log keeps every write with its time until it is recycled, for whoever administers the database.
- A reverse proxy in front of C4visual may keep its own access log with addresses.

### 4. Who reads what

- **Every reader** sees at the place that reports are open, how many and since which day, never their text. The line
  is not printed. It goes when they are done or dismissed.
- **KeyUsers** read the reports of their departments, **Experts and admins** all. They set the state, pass a report to
  another department or to the Experts, and delete it for good, because its text may hold a name. The audit log records the deletion
  without the text. To anyone else a report does not exist (`not_found`).
- An admin can enter a text and a link „Wo gibt es Hilfe?“, which the dialog shows. A link opens only `http`, `https` and `mailto`.
- **The public demo** neither shows nor takes reports and does not start on a database that holds some.
- Reports are never sent to an AI provider and are not in the context pack or in MCP.

### 5. Reports outlive their version

- **The row keeps what was read:** key, step, version and commit are never rewritten. Which element that is today follows from the
  history of the version, as for approvals (ADR-0049 §7): through the renames the app recorded. So a report cannot miss a
  rename. When the element or step is gone, the report stays and says so.
- **When a version ends, its reports move:** those of a proposal to its target once it is merged, declined or withdrawn; those of a
  scenario to `main` once it is merged into `main` or archived. This follows from the state of the proposal and the scenario, checked before every
  read, so a crash loses none.
- The department is set when the report is made and by passing it on. It follows a rename of the department.

### 6. From a report to the correction

A report leads to the editor of its document, to a new document at that place, to the process editor or to the form of the
element. The proposal or commit made from it is remembered beside the report. Once it is in, the app offers to close the
report. It never closes one by itself.

## Why reports are not comments

Comments (ADR-0044) belong to processes only, carry their author, are readable for everyone and over MCP, and have a thread. A report
belongs to any element, has no author, is readable for those who answer for it, and has no thread, because nobody can be asked. One table for both would need an
author that may be missing, and one forgotten join would show the text to everyone.

## Consequences

- There is no reply and no way to ask back. The dialog says so before sending.
- Abuse cannot be traced. The limits (30 per person and hour, 30 open ones per place, 500 per version) and the deletion are the
  answer to it.
- The log is a little poorer for operators: a failing request is found by its route and the error, no longer by its address.
- One migration: `reader_reports`, `reader_report_help`, two audit event types, and `proposal_reads` without its time. The deletion
  for good does not reach backups.
- #573 builds the department's list on the same routes.

## Alternatives considered

- **Reports with a name, shown to admins only:** the promise would then be a setting, and one look into the database would end it.
- **A pseudonym or a hash of the user:** whoever has the list of users can compute it.
- **A receipt to look up an answer:** a second secret on a shared device, for a dialog this is not meant to be.
- **Show new reports only at the next full hour,** so that nobody watching sees one arrive: the next reader would be warned later, and
  the words of a text still give their writer away.
- **A comment without an author:** see above.
- **Keep the addresses in the log and only shorten its retention:** the log belongs to the operator's Docker or Kubernetes, not to C4visual.
