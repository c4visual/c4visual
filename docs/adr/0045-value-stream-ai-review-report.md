# ADR-0045: AI review report for a value stream

- **Status:** Accepted
- **Date:** 2026-12-12
- **Updated:** 2026-12-12: an idea of a report as a draft change proposal (#399, see
  [Update 2026-12-12](#update-2026-12-12--from-an-idea-to-a-draft-proposal)); 2026-12-12:
  [the weekly schedule](#update-2026-12-12--the-weekly-schedule) (#398)
- **Updated:** 2026-12-23: a draft's `linkStep` never carries a step's called process (`calls`); one
  that does refuses the draft
  ([ADR-0022, Update 2026-12-23](0022-semantic-edit-operations.md#update-2026-12-23-a-steps-called-process), #488);
  2026-12-23: the context names a step's linked process, see
  [Update 2026-12-23](#update-2026-12-23--linked-processes) (#497)
- **Amends:** [ADR-0013](0013-mcp-server-and-ai-assistance.md) (a second AI use beside the
  interview, a read tool) and [ADR-0043](0043-value-streams-and-process-hand-offs.md) (what a
  value stream offers its readers); reuses the budget of
  [ADR-0017](0017-interview-assistant.md) and keeps invariants 1 (git is the source of truth),
  2 (a pure, deterministic pipeline) and 10 (AI never commits)

## Context

The maturity score of a value stream (#396, ADR-0013 update 2026-12-12) says *how* completely and
consistently a value stream is described, by fixed rules. It cannot say what is good about its
process design, what is weak and what to try: that needs judgement over the whole flow, its
hand-offs, systems, data and KPIs. An AI model can give such a review, but its text is an opinion,
not a fact of the architecture, and it may be wrong. So the score must stay the rules', the
review must stay app data apart from the model, and an install decides whether company data goes
to a provider for it, as for the interview assistant.

## Decision

### A second AI use, on demand

- **„KI-Bewertung erstellen“** in the maturity panel of the process map asks the AI for a review
  report of one value stream on `main`'s head, in the reader's language.
- **Who starts one:** Experts and admins, over REST from a login session only
  (`POST /api/v1/value-stream-reports`, `tokenScope: none`): an API token never spends the AI
  budget. No MCP tool starts a report. An admin's weekly schedule starts one as author `schedule`
  ([update 2026-12-12](#update-2026-12-12--the-weekly-schedule)); the stored author is a user or
  `schedule`.
- **When it may run:** only while an admin has the AI enabled and a key is configured (the
  interview's switch and key, ADR-0017); otherwise `ai_unavailable` and nothing is sent.

### What it sends

One provider request (and the token count before it, ADR-0017) carries:

- C4visual's fixed system prompt for the review, versioned (`promptVersion`; a new version judges
  anew), and the answer's JSON schema;
- the value stream's **model context**, built by `valueStreamReviewContext` in
  `packages/context-pack` (which now depends on `packages/diagnostic-text` too): its stages; its
  active core processes placed on a stage (the processes the score counts) with their steps in
  the drawn order, lanes, performers, systems, data read and written, follow-ups, predecessors,
  declines, the open hand-off hints on this stream, the Medienbrüche and the other value streams
  each process stands on; the systems, interfaces, data (with leading systems or origin) and KPIs
  (with their owning department) those use; the departments' names; the findings whose target is
  the stream, a stage or one of its processes, as messages in the locale; the whole maturity
  breakdown of #396; and a `names` map of every key. Caps: 60 processes, 80 steps per process,
  200 findings, 80 KPIs, the cut counted; a stage whose processes were cut says how many
  (`processesCut`), findings over the cap keep errors before warnings before infos, and a report
  keeps what its context left out (`cut`), shown in the panel and by MCP (#423).
- The context is **pure and byte-identical per commit and locale** (invariant 2): no ref name,
  time, user or install address; **never records** (ADR-0040 §9): declared names, descriptions,
  properties, keys and finding messages only.

Nothing else: no files, no interview conversation, no project briefing, no comments on
processes ([ADR-0044](0044-comments-on-processes-are-app-data.md): sending them needs a notice
change of their own), no other value stream's
processes beyond the names its processes hand over to, no user account, no key.

### What comes back

- **Structured output:** `output_config.format` with a JSON schema: `overall` (a short comment)
  and `strengths[]`, `weaknesses[]`, `ideas[]`, each `{ text, dimension, severity, refs[],
  alsoAffects[]? }`: `dimension` one of the six maturity dimensions, `severity` `low`, `medium` or
  `high`, `refs` element keys. Adaptive thinking, the effort and output allowance of the AI
  settings, no tools.
- **Validated on the server:** a `ref` that is not a key of the context is dropped, and a point
  left without a valid ref is dropped; a report with no valid point fails as a whole
  (`ai_report_failed`, nothing stored, its tokens counted). A refusal, a cut-off answer or an
  answer that is not the schema's JSON fails the same way. The text is shown as plain text,
  never as HTML.
- **Shared processes:** a process may stand on several value streams (one stage on each), while
  `triggers`, `notTriggers` and step links are global: a change suggested for one stream changes
  every other stream the process stands on. The context lists each process's other value streams;
  the prompt says so and asks the model not to suggest follow-up, decline or step changes that fit
  only this stream without naming the others; `alsoAffects` names them and is kept only for value
  streams that a process among the point's refs stands on (dropped otherwise, like a ref). The web
  shows them as „betrifft auch: …“.
- **The score stays rule-based:** the AI never sets or changes it. The report stores the score
  `valueStreamMaturity` gives at its commit beside it.

### Storage, reuse and readers

- **App data in PostgreSQL** (`value_stream_reports`, a new migration), never in git: the value
  stream key, the commit, the locale, the prompt version, the model, the score at that commit,
  the report JSON, the author (a user, or `schedule`), the creation time and the input and output
  token counts. Invariant 1 holds: the report is no architecture fact.
- **One report per value stream, commit, locale, prompt version and model** (a unique index): a
  second request for the same returns the stored report without a provider call (`cached`), also
  while the AI is off. Concurrent requests for the same key in one server share one call.
- **„veraltet“** when `main` has moved since the report's commit; a new report can be made then.
- **Readers:** everyone who can read the value stream (`viewer` up, REST with token scope `read`):
  the latest report, the list of earlier reports with their scores, and one by id. MCP gets the
  read tool **`get_value_stream_report(valueStream?, report?)`** (latest or by id), registered for
  a host that holds reports (the server); the CLI's stdio host has none.
- **From a point to an interview:** a weakness or idea whose refs name a process offers „Interview
  zu diesem Prozess“ to Experts and admins, the process interview's deep link of ADR-0017's update
  of 2026-12-12 with the process and its department filled in; the report lists the interviews
  about a named process started after it (process and the time the invitation was made: the
  Expert starts a process interview by inviting).
- **Audit:** one `value-stream-report` event per report made (kind `ai-settings`: the report's
  id, value stream and commit, never its text); a stored report returned again records nothing.
- No retention period yet: reports stay until deleted with the database.

### Budget

- The interview's ledger (ADR-0017): count the request's tokens, reserve the count plus 10 % and
  256 tokens plus the full output allowance, settle the provider's actual usage (cache reads at
  full weight), a 10-minute expiry that charges unknown usage in full. A report's accounting row
  is keyed by the report's id.
- **Two new settings:** `reportTokenLimit` (tokens one report may reserve, default **200,000**)
  and `reportMonthlyTokenLimit` (all reports of a UTC month together, default **5,000,000**),
  both inside the install's `monthlyTokenLimit`, which interviews and reports share. A settings
  row saved before reads them as the defaults.
- **Refused before anything is sent:** when the smallest possible report (its output allowance and
  margin) no longer fits a limit, the request is refused from the database alone
  (`ai_budget_exhausted`, the button disabled with the reason); the locked reservation after the
  count stays the authoritative check. The count request itself sends the context, as for
  interviews: a refusal after it says so (`ai_budget_exhausted`'s `sent`), the panel then never
  says „Nichts wurde gesendet“ (#423).
- **Admins see the month's report spend** on the KI-Assistent page beside the month's usage.
- Each call has 120 seconds (an interview call 60), the same retry policy on a rate limit or an
  overload.

**Sizing.** Measured on 2026-12-12 with one live run the owner approved: one report per value
stream of the demo company through the real route (`claude-opus-5-5`, effort `medium`, the
16,000-token reply allowance, no prompt caching):

| Value stream | Context | Input tokens | Output tokens | Reserved | Charged | Cost (list price) |
|---|---|---|---|---|---|---|
| Maschinenauftrag, 23 processes | 82 KB | 40,549 | 5,409 | 60,860 | 45,958 | about USD 0.27 |
| Aftermarket-Auftrag, 9 processes | 33 KB | 17,288 | 5,143 | 35,273 | 22,431 | about USD 0.17 |

Each report held 4 strengths, 6 weaknesses and 6 ideas and took about 45 seconds. The context
counts about one token per 2.1 bytes of JSON (keys and short names), so the guard test in
`packages/context-pack` now assumes 2.0 bytes per token. The defaults stay:

- **200,000 tokens per report:** 3.3 times the larger stream's reservation. A value stream at the
  context's caps (60 processes, about 2.6 times the demo's larger one) would count about 105,000
  input tokens and reserve about 133,000, still inside with room for a longer answer. The reply
  used about a third of its allowance.
- **5,000,000 tokens a month for all reports:** about 108 reports of the larger stream at its
  measured charge, about USD 29 at list prices, and inside the install's default monthly limit
  shared with the interviews.

### Targets of a value stream (#407)

The prompt already tells the model to judge a stream against the targets it or a stage declares
(expected or avoided system categories or systems, guidelines) and to point ideas towards them.
When #407 adds them to the model, the context gains them as one more section (`targets` on the
value stream and its stages) and the prompt version rises; the other sections keep their bytes,
and a new maturity dimension joins the point's `dimension` values through `MATURITY_DIMENSIONS`.

### Not in this decision

Turning ideas into change proposals (#399) and scheduling reports (#398) are the updates
below ([from an idea to a draft proposal](#update-2026-12-12--from-an-idea-to-a-draft-proposal),
[the weekly schedule](#update-2026-12-12--the-weekly-schedule)). The report never changes the
model: invariant 10 holds without a proposal at all.

## Update 2026-12-12 — from an idea to a draft proposal

A third AI use (#399; settled with the owner on 2026-12-12): an Expert or admin turns one idea of a
report into a **draft change proposal**. The AI drafts edit operations for the idea; the one write
path plans and checks them; an Expert's click makes an ordinary proposal of them. AI never commits
(invariant 10); no extra KeyUser approval: the proposal goes through the normal review by Experts
and admins, and the affected departments' KeyUsers read and comment on it as on any proposal.

- **Who and when:** „Als Vorschlag entwerfen“ on an idea, Experts and admins, over REST from a
  login session only (`POST /api/v1/value-stream-reports/:id/drafts`, `tokenScope: none`); only
  while AI is on and a key is configured; refused before anything is sent by the same `blocked()`
  check as a report. No MCP tool starts one.
- **What it sends:** one provider request (and the token count before it): the report's value
  stream context built anew by `valueStreamReviewContext` on `main`'s head in the reader's
  language (the same builder and caps as a report), the idea as JSON (its text, dimension,
  severity, `refs` and `alsoAffects`), fixed instructions (`VALUE_STREAM_DRAFT_PROMPT_VERSION`) and
  the answer's JSON schema. Nothing else: no records, files, conversation, briefing, comments on
  processes or user account.
- **What may come back:** structured output `{ operations[], explanation }`, the operations
  limited to the agreed subset of [ADR-0022](0022-semantic-edit-operations.md)
  (`VALUE_STREAM_DRAFT_OPERATIONS`): `setProcessStage`, `addStage`, `addFollowUp`,
  `removeFollowUp`, `declineHandOff` and the step-link operations of the BPMN panel (`linkStep`,
  `setLanePerformer`, `removeStep`; not `setProcessBpmn`). Any other operation, an operation that
  is not the vocabulary's shape, a `process` or a value stream it changes that is none of the
  context's keys, no operation or more than 40 refuses the **whole** draft. No new, removed or
  renamed processes, no free text, no catalog or physical operations.
- **`removeStep` only on a drawn process** (owner's decision of 2026-12-12, after #414): on a
  process with a BPMN diagram it removes the step's links and the drawn task stays; on a process
  without one it would delete the step itself, so the whole draft is refused with the reason
  `step_without_bpmn` (the process named), stored like every refused draft. Whether the process has
  a diagram is read on the commit the draft is planned on; the instructions say so too
  (`VALUE_STREAM_DRAFT_PROMPT_VERSION` 3).
- **The write path:** the operations are planned on `main`'s head with `planEdits`
  ([ADR-0021](0021-one-write-path.md)): a planner's refusal, a plan that changes nothing and a plan
  the "no new errors" gate refuses are refused drafts that show why; nothing is written.
- **The impact on every value stream:** processes are shared across value streams (`stage` is per
  stream; `triggers`, `notTriggers` and step links are global). For every value stream a changed
  process stands on before or after, or an operation names, the draft holds the maturity score of
  #396 before and after (on the head's and the plan's compile) and the follow-ups and hand-off
  hints that appear or disappear there; every stream but the report's is „betrifft auch“.
- **Stored as app data:** `value_stream_report_drafts` (migration `0054`): the report and the
  idea's position, the value stream, the commit planned on, locale, prompt version, model, ready or
  refused, the operations (a `json` column, so their key order and the `planHash` survive), the
  explanation, the refusal, the preview, the impact, the author, the time, the token counts and the
  proposal's number. A ready draft of the same idea, commit, locale, prompt version and model is
  answered again without a call (`cached`); a refused one is not, so asking again calls anew.
- **The proposal:** „Vorschlag erstellen“ (`POST /api/v1/value-stream-report-drafts/:id/proposal`,
  Experts and admins, session only) calls `proposeOperations` with origin **`ai`** (a new entry of
  `ORIGINS`), transport `rest`, the Expert as principal and „C4visual AI on behalf of“ the Expert
  as author: authorization, gate and `ProposalService.create` as for every operation proposal
  ([ADR-0023](0023-change-proposal-workflow.md)). The title is the idea („KI-Idee: …“, at most 120
  characters); the description quotes the idea, links the report
  (`/r/main/process?stream=…&report=…`) and lists the impact. Before it, the draft is re-planned
  when `main` moved: another `planHash` or impact stores the new plan and answers 409
  `ref_changed` with it, so the Expert sees the impact the proposal is made from. A draft makes
  one proposal; the report lists each idea's newest draft and its proposal with the state.
- **Cost:** one call per draft, of about a report's size (the same context plus the idea's few
  hundred bytes, a short answer), charged to the report budget above (`purpose: "report"`, the
  per-report and the reports' monthly limit, the draft's id as the accounting id); admins see it in
  the month's report spend. Its input is the measured report input above plus the idea (about
  41,000 tokens for the demo's larger stream) and its output a short list of operations, so at the
  list prices of `claude-opus-5-5` a draft costs at most about what the review cost (about USD
  0.27 there) and reserves no more than it. No live provider run was made for drafts; the tests use
  the scripted provider.
- **Audit:** no event of its own for the draft; the proposal it makes is audited as every
  proposal's ref writes are, with origin `ai`.

## Update 2026-12-12 — the weekly schedule

Interviews add processes to the value streams week by week. An admin lets the review run weekly
per value stream, so Experts get a fresh report and the score's trend without anyone starting it
(story #398).

- **The setting:** per value stream off or weekly on an ISO weekday (1 Monday … 7 Sunday), app data
  in PostgreSQL (`value_stream_report_schedules`, no row: off), never in git. Admins only, from a
  login session (`GET`/`PUT /api/v1/admin/value-stream-report-schedules`, `tokenScope: none`); the
  maturity panel's „Automatisch bewerten“. Turning one on needs the value stream on `main`. One
  `value-stream-report-schedule` audit event per change (kind `ai-settings`): the value stream
  and the weekday, nothing else.
- **The job:** an in-process timer beside the maintenance jobs, checked hourly and once at startup.
  A schedule is due from its weekday's 00:00 UTC after its last used run or its last save (saved
  on its weekday, it runs the next week). A due check takes a database lease on its row (owner and
  expiry, 15 minutes, beyond a report call): a second server process leaves it alone and finds it
  no longer due once the first released it. One report runs at a time.
- **The decision, in order, nothing sent before the last:** no `main` or no such value stream uses
  the week's run (`skipped`); the stream's last report (any author, any locale) on `main`'s head:
  `unchanged`, nothing sent, also while the AI is off, so a quiet week costs nothing; the AI off or
  without a key: `skipped` (`disabled`, `missing_key`), the week's run not used, tried again next
  hour; otherwise the report of this decision as author `schedule` (no actor) in the workspace's
  `defaultLocale`, with the same budget, refusals and ledger. A refused budget is `skipped` with
  its scope and is tried again next hour (nothing is sent: the database alone refuses it); one
  the locked reservation refuses after the token count (the context went out to be counted, the
  answer's `sent`) uses the week's run, so the context is never counted hourly (#423); a
  check a server shutdown cuts short records nothing and stays due; a
  failed report (`ai_report_failed`) uses the week's run, its tokens charged, so a failing
  provider is not asked hourly. The schedule row keeps the last check (time, outcome, reason,
  report) for the admins.
- **Mail** ([ADR-0036, update 2026-12-12](0036-email-notifications.md#update-2026-12-12--the-scheduled-value-stream-review-by-mail)):
  a report made mails the Experts and admins with the activity mails on (the name, the score and
  its change, the link; never the text); a budget skip mails the admins at most once a week each.
  Nothing while mail is off.
- **Trend:** the report list draws the score per report as a small line chart over time (date,
  commit and score per point), from the summaries the list already has; no new data.
- **Cost:** at most one report per value stream and week, only in a week in which `main` changed;
  the sizing above holds per report. Other intervals than weekly and reports of scenarios are not
  part of it.

## Update 2026-12-23 — linked processes

A step can name the process that describes it in full (`calls`, spec 1.5,
[ADR-0048](0048-a-step-calls-a-process.md)). Such a call ends the hand-off hint between the two
processes and makes neither the other's follow-up. Without the link the AI would see one process
write what the other reads, with neither a follow-up nor a hint, and report a missing hand-off.
Decided with the owner on 2026-12-23 (#497):

- **What it sends:** the model context names the called process per step, by key, with its name in
  `names`. The called process itself is not added: one that is not on the value stream goes out
  with its key and name only, as a follow-up elsewhere does, and its own calls are not followed. The
  text of a finding may name more processes, by key: C4V-PR-010 about a process of the value stream
  prints its whole loop of calls, also the processes on it that no process of the stream links to.
  The context stays byte-identical per commit and locale and holds no records; for a
  value stream without a call it keeps its bytes.
- **What the prompt says:** a linked process runs inside the step, is neither a missing hand-off nor
  a follow-up to suggest, and data is not checked across the link.
- **References:** no new rule. The called process is a key of the context, so a point may name it.
  A process that only *it* calls or hands over to does not become a key through the link, nor
  through a finding's text; it is one only when the context names it for another reason, for example
  as an unplaced core process of an involved department in the maturity breakdown. A reference to a
  process that is no key is dropped.
- **Versions:** `VALUE_STREAM_REPORT_PROMPT_VERSION` 4: an earlier report stays and is shown as
  before, a new one judges anew. `VALUE_STREAM_DRAFT_PROMPT_VERSION` 4, because a draft reads the
  same context: its instructions say the same and that `linkStep` cannot set, change or remove the
  link. A `linkStep` that carries `calls` still refuses the whole draft (#488). Only `removeStep`, on
  a process with a BPMN diagram, drops the link, together with the step's other links
  ([ADR-0022](0022-semantic-edit-operations.md)); the instructions say so and that it is not to be
  used only to remove the link.
- No live provider run was made; the tests use the scripted provider. A link adds one key per step
  and at most one name, so the sizing above holds.

## Consequences

- Experts get a reviewer's reading of a value stream that names the elements it is about, beside a
  score that stays reproducible.
- A second kind of company data leaves the install when an Expert or admin asks: the admin guide
  and the security overview name it; the switch and the key are the interview's.
- `packages/context-pack` depends on `packages/diagnostic-text` (both isomorphic).
- Reports can go stale; the „veraltet“ marker and the score at their commit keep that visible.
- The ledger's accounting rows are no longer only interviews'; the budget code takes the kind of
  call and its limits.

## Alternatives considered

- **The AI sets or adjusts the score:** rejected by the owner (score by rules, report by AI); a
  number that moves with a model's opinion cannot be compared over time.
- **Reports in git beside the model:** they are opinions, not architecture facts, and would
  clutter the history and the diff; app data keeps invariant 1.
- **Regenerate on every view:** costs tokens for the same answer; storing by commit, locale,
  prompt version and model gives the same answer for free.
- **Free text instead of structured output:** refs could not be checked, so a point could name an
  element the model does not have.
- **An MCP tool that starts reports:** an API token would spend the AI budget without an Expert's
  click; deferred, reading is enough for clients now.
- **The AI context pack as input:** it holds the data model, not processes, hand-offs or findings,
  and is far larger than one value stream needs.
