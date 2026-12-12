# ADR-0045: AI review report for a value stream

- **Status:** Accepted
- **Date:** 2026-12-12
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
  budget. No MCP tool starts a report. Scheduled reports are a later story (#398); the stored
  author is a user or `schedule` already.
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
  200 findings, 80 KPIs, the cut counted.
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
  interviews.
- **Admins see the month's report spend** on the KI-Assistent page beside the month's usage.
- Each call has 120 seconds (an interview call 60), the same retry policy on a rate limit or an
  overload.

**Sizing.** No live provider run was made for this decision (a live run needs the maintainer's
explicit cost approval); the defaults come from the size of the request. The builder's context of
the demo company's two value streams, measured on 2026-12-12, is 82 KB (Maschinenauftrag, 23
processes) and 33 KB (Aftermarket, 9 processes) of compact JSON. At a conservative 2.5 bytes per
token that is about 33,000 and 13,000 input tokens, plus about 2,000 for the instructions and the
schema. With the margin and the 16,000-token output allowance the larger reserves about 55,000
tokens, so 200,000 per report covers a value stream about 3.5 times the demo's largest (the caps
bound the context besides). 5,000,000 a month holds about 90 reports of the larger stream, about
USD 0.30 each at the list prices of `claude-opus-5-5`, well inside the default monthly limit. A
test in `packages/context-pack` keeps the demo's reservation below half the per-report default.
A live measurement on the demo company follows with the owner's approval; the defaults move with
it.

### Targets of a value stream (#407)

The prompt already tells the model to judge a stream against the targets it or a stage declares
(expected or avoided system categories or systems, guidelines) and to point ideas towards them.
When #407 adds them to the model, the context gains them as one more section (`targets` on the
value stream and its stages) and the prompt version rises; the other sections keep their bytes,
and a new maturity dimension joins the point's `dimension` values through `MATURITY_DIMENSIONS`.

### Not in this decision

Scheduling reports (#398) and turning ideas into change proposals (#399). The report never
changes the model: invariant 10 holds without a proposal at all.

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
