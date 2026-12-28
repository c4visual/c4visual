# ADR-0052: Readers report mistakes without a name

- **Status:** Accepted (the owner merges it with #572)
- **Date:** 2026-12-27
- **Builds on:** [ADR-0049](0049-documents-belong-to-processes-and-steps.md) (§9, the five questions; the address of a
  step), [ADR-0044](0044-comments-on-processes-are-app-data.md) (app data anchored by key),
  [ADR-0051](0051-departments-approve-their-own-documents.md) (§4, whether a department has a KeyUser) and
  [ADR-0037](0037-public-read-only-demo.md) (the public demo refuses foreign app data)
- **Updated:** 2026-12-28, an AI client learns that reports are open
  ([below](#update-2026-12-28-an-ai-client-learns-that-reports-are-open))

## Context

New colleagues, testers and people on the shop floor find the mistakes in an instruction. They cannot write in it and do
not know whom to tell. Whoever asks them to sign a report gets none: a report about a wrong instruction is easily read
as a report about the person who wrote it, or about the one who worked by it.

The forces:

- **The name is stored nowhere.** A company with a works council relies on that, so no other place may hold it either: not the
  audit log, not a line of the server's log, not an error.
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

### 3. What keeps the name out, and what does not

- **No row names a person or a time,** also not who closed or passed on a report. The ids are random, the answers are sorted by
  day and then by id.
- **Sending is not audited** and starts no mail.
- **The server writes no request lines for the route.** A refusal or failure is logged with its route and status, without address,
  user id and element. A refusal by the limit names no time to wait, since that would tell when the hour's first report came.
- **The app asks the server for nothing else when somebody reports,** since that request would stand in the log. The help text comes with the page,
  the dialog is no file of its own, and after sending the page counts up by itself.
- **The limit** of 30 reports per person and hour is kept in memory only. It counts the person and not the session, or a second sign-in
  would bring a second limit.

**It goes no further, by the owner's decision of 2026-12-27:** the way a text is written gives its writer away anyway, so hiding the moment is
pointless, and it must not cost existing installs anything. So a report is visible at once, and the server log, the database and its
tables stay as they were. The dialog promises „Ihr Name wird nicht gespeichert.“ and no more. The security overview and the guides say the rest:

- People may guess who wrote a report: from its words, its day, or because few read a page, a scenario or a proposal.
- **The server log names who opened which page, and when,** as for every request. An admin who watches a page live and reads the log can work
  out who sent a report.
- Whoever administers the database can tell from its internals in which order and roughly when rows came, and the list of who opened a
  proposal holds the time.
- The commit says which version was read, so on a day with several commits it narrows the time.
- A reverse proxy in front of C4visual may keep its own access log with addresses.

### 4. Who reads what

- **Every reader** sees at the place that reports are open, how many and since which day, never their text. The line
  is not printed. It goes when they are done or dismissed.
- **KeyUsers** read the reports of their departments, **Experts and admins** all. They set the state, pass a report to
  another department or to the Experts, and delete it for good, because its text may hold a name. The audit log records the deletion
  without the text. To anyone else a report does not exist (`not_found`).
- An admin can enter a text and a link „Wo gibt es Hilfe?“, which the dialog shows. A link opens only `http`, `https` and `mailto`.
- **The public demo** neither shows nor takes reports and does not start on a database that holds some.
- Reports are never sent to an AI provider by C4visual and are not in the context pack. Over MCP a client reads what every reader sees at
  a document, how many are open and the day of the last one, never their text
  ([update 2026-12-28](#update-2026-12-28-an-ai-client-learns-that-reports-are-open)).

### 5. Reports outlive their version

- **The row keeps what was read:** key, step, version and commit are never rewritten. Which element that is today follows from the
  history of the version, as for approvals (ADR-0049 §7): through the renames the app recorded. So a report cannot miss a
  rename. When the element or step is gone, the report stays and says so.
- **When a version ends, its reports move:** those of a proposal to its target once it is merged, declined or withdrawn; those of a
  scenario to `main` once it is merged into `main` or archived. This follows from the state of the proposal and the scenario, checked before every
  read, so a crash loses none.
- The department is set when the report is made and by passing it on, by its name on `main`. It follows a rename there. When a version ends
  whose department `main` does not know, the element tells again who answers.

### 6. From a report to the correction

A report leads to the editor of its document, to a new document at that place, to the process editor or to the declaration of
the element in the editor (systems and interfaces have no guided form). The proposal or commit made from it is remembered beside the report. Once it is in, the app offers to close the
report. It never closes one by itself.

## Why reports are not comments

Comments (ADR-0044) belong to processes only, carry their author, are readable for everyone and over MCP, and have a thread. A report
belongs to any element, has no author, is readable for those who answer for it, and has no thread, because nobody can be asked. One table for both would need an
author that may be missing, and one forgotten join would show the text to everyone.

## Consequences

- There is no reply and no way to ask back. The dialog says so before sending.
- Abuse cannot be traced. The limits (30 per person and hour, 30 open ones per place, 500 per version) and the deletion are the
  answer to it.
- One migration that only adds: `reader_reports`, `reader_report_help` and two audit event types. The deletion for good does not
  reach backups.
- #573 builds the department's list on the same routes.

## Update 2026-12-28: an AI client learns that reports are open

Section 4 said that reports are not in MCP at all. Since #580 an AI client can read the text of a document
([ADR-0013](0013-mcp-server-and-ai-assistance.md#update-2026-12-28--the-documents-of-a-step)), and without a hint it would
pass on a text that readers have already called wrong. So `get_document` says how many reports are open for the document and the day of the last one: what
every reader sees on its page, and no more. No tool gives the text, the kind or the place of a report, and none takes one: a report still
needs a login session, so the client gives its user the address of the page.

## Alternatives considered

- **Reports with a name, shown to admins only:** the promise would then be a setting, and one look into the database would end it.
- **A pseudonym or a hash of the user:** whoever has the list of users can compute it.
- **A receipt to look up an answer:** a second secret on a shared device, for a dialog this is not meant to be.
- **Show new reports only at the next full hour,** so that nobody watching sees one arrive: the next reader would be warned later, and
  the words of a text still give their writer away.
- **A comment without an author:** see above.
- **Log every request without its address or user, and remove the traces inside the database** (row order, transaction numbers,
  marks in caches): built and taken out again. It changed the log that every install relies on for support, for a promise the words of a
  text break anyway.
