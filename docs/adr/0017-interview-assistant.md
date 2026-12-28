# ADR-0017: Interview assistant for non-technical users

- **Status:** Accepted; invitations made transport-bound grants by
  [ADR-0021](0021-one-write-path.md) (`read` and `propose` on one department over the `interview`
  transport, admitted by `grantAware` routes; the submit passes the "no new errors" gate); amended
  by [ADR-0022](0022-semantic-edit-operations.md) (AI may write DSL text in its own department's
  files as a marked fallback); the submitted proposal extended by
  [ADR-0023](0023-change-proposal-workflow.md)
- **Date:** 2026-11-04
- **Updated:** 2026-11-08: the layout, post-submit access and configuration policy.
- **Updated:** 2026-11-09: the evaluation rules of the drafts' quality.
- **Updated:** 2026-11-11: other departments' existing roles may be referenced read-only as performers and lanes.
- **Updated:** 2026-11-11: merge and decline are an interview proposal's closures; withdrawal is legacy only, per ADR-0023.
- **Updated:** 2026-11-14: generated drafts also draw loops and parallel split/join.
- **Updated:** 2026-11-14: beside the data notice a participant may agree to a mail about a
  Rückfrage on their proposal, default off and offered only while mail is configured
  ([ADR-0036](0036-email-notifications.md)); the notice itself and its version are unchanged.
- **Updated:** 2026-11-17: token limits sized from the measured cost of a live interview, catalog
  and department excerpt repeated only when changed, admission before anything is sent, budget
  warnings and the assistant's opening reply (the earlier defaults were too small).
- **Updated:** 2026-11-17 (second): one draft step per answer and change sets of the excerpt, the
  last call without tools, diagrams kept consistent (a drawn one never redrawn), the assistant's own
  open points and process names, shorter replies.
- **Updated:** 2026-11-28: the focus `kpis-and-reports` „Kennzahlen und Berichte“, its KPI,
  report and field operations, what other departments' KPIs send, and live runs only with
  the maintainer's cost approval.
- **Updated:** 2026-11-29: another department may be named read-only as a report's recipient,
  and other departments' names reach the provider (notice version 5); the sentence on
  Begin names everything the opening sends.
- **Updated:** 2026-12-06: value streams and follow-up processes: the interview places its
  department's processes on the stages and names their follow-ups, the value streams and other
  departments' processes (key, name, stage) reach the provider (notice version 6), and the
  focus `value-stream` „Prozesskette und Übergaben“.
- **Updated:** 2026-12-12: review status: a process the interview creates is `draft`, and it may
  propose `in_review` for its own department's processes, never `approved` (see
  [Update 2026-12-12](#update-2026-12-12--review-status)).
- **Updated:** 2026-12-10: an invitation by email address before the person's first sign-in;
  2026-12-12: a process interview (notice version 7) and the briefing's notes along `main`'s org
  structure; 2026-12-24: the section [Current decision](#current-decision); 2026-12-25: the default
  model `claude-opus-5-6` and how an install hears of a new default.
- **Updated:** 2026-12-28: an interview may start from documents of the department without a process, drafts the process they
  describe and puts them at its steps; a switch of its own, notice version 8 (see
  [Update 2026-12-28](#update-2026-12-28--a-process-from-instructions)).
- **Updated:** 2026-12-28 (second): one rule and one wording for what stays of a sent interview and of one that was not sent (see
  [below](#update-2026-12-28--what-stays-of-an-interview)).
- **Narrows:** [ADR-0013](0013-mcp-server-and-ai-assistance.md) (AI drafting: provider, milestone).
  **Extends:** [ADR-0008](0008-roles-department-scope-oidc.md) (interview invitations).

## Current decision

What holds after the update of 2026-12-28, in short; the sections named are the detail and the record.
Rewrite it with every update ([the ADR rule](README.md)).

- **One interview, one department, one proposal.** The assistant asks one person about one department
  and submits a confirmed change proposal; it never commits. Off until an admin enables it with an
  Anthropic API key from the server's environment.
- **Who:** an Expert or admin invites a known account, or an email address that binds at the first
  single sign-on whose `email` claim equals it, never an unverified one
  ([2026-12-10](#update-2026-12-10--inviting-a-person-before-their-first-sign-in)); a KeyUser starts one
  for the own department. Only departments on `main`. An invitation may name one process of the department
  ([process interview](#update-2026-12-12--a-process-interview-validate-and-enrich-one-process)): the
  assistant validates it, then enriches it, with a soft focus.
- **What guides the questions, never as facts:** the admins' versioned project briefing with notes on org
  elements, inherited along the org structure, at most 8,000 bytes per interview
  ([notes](#update-2026-12-12--notes-along-the-org-structure-of-main)), and the inviter's focus: one or
  more of eight areas, among them `kpis-and-reports` and `value-stream`, and a short note. They are a
  second, delimited system block after the fixed instructions.
- **What the provider receives:** the answers, the own department's model excerpt, the catalog summary
  with value streams, the briefing and focus, and of other departments only key and display name of
  departments, roles, KPIs (with aliases) and processes (with stages); in a process interview that
  process in full; in an interview from documents their complete texts, pictures as their descriptions,
  again with every call. The **data notice** names every part, its version is **8**, consent is an explicit
  checkbox, and a new part raises the version.
- **What it drafts:** the operations of [ADR-0022](0022-semantic-edit-operations.md) for the own
  department, up to 25 in one step per answer (`draft_operations`), 1–200 in the confirmed submit; the
  catalog only through [ADR-0026](0026-keyuser-maintained-by.md) and
  [ADR-0041](0041-keyuser-fields-of-department-data.md). An interview from documents also adds
  `describes` lines to them, for processes of the own department, and nothing else about any document
  ([2026-12-28](#update-2026-12-28--a-process-from-instructions)). No KPI data links, no delete, no archive, no
  called process of a step. A process it creates is `draft`; it proposes `in_review` at most, never
  `approved`. Department text without an operation is marked free text.
- **Diagrams:** it generates plain BPMN from a structured description with our own layout and
  regenerates only a diagram it generated itself; a change to a drawn one becomes an open point.
- **Limits:** 18,000,000 tokens per interview and 200,000,000 per month by default, cache reads at full
  weight, a turn refused before anything is sent. After "Interview beginnen" the assistant opens.
- **After submit:** the invitee reads and comments on that one proposal until it closes; merge and
  decline are its closures. Every session has a finite expiry, and transcripts are deleted after the
  configured time; the summary and the open points the person confirmed stay with the proposal.
- **Model:** the default of a new install is `claude-opus-5-6`, set with `C4V_AI_MODEL` or by an admin.
  An upgrade never changes a stored model; an install on an earlier default is told of the new one
  ([2026-12-25](#update-2026-12-25--claude-opus-56-as-the-default-model)).
- **Evidence:** scripted tests are the acceptance of a focus; a live run needs the maintainer's explicit
  cost approval each time and never runs in CI.

## Context

Filling the department areas is the biggest effort in getting a company model. The guided forms
(ADR-0007) still assume people who know the model's concepts (systems, Stammdaten groups, `local`
elements, BPMN). Department heads and many KeyUsers are not technical, but they can explain their
work well in a conversation. ADR-0013 planned AI drafting from interview notes, which still needs
an Expert to run the interview and type the notes.

We want the app to interview these people itself and turn their answers into a reviewable change,
without them learning the DSL, the editor or the BPMN modeler.

## Decision

### Interviews

- An **interview** is a chat in the web app. The assistant asks one person about one department and
  turns the answers into **one change proposal** for that department (`proposal/*`, ADR-0004).
- **Who can run one:**
  - An Expert or Admin **invites** a named person (any account known through OIDC, no role
    needed, e.g. a department head) to an interview for one department.
  - A **KeyUser** starts an interview for a department in their scope.
- **An invitation grants** proposal rights for `departments/<id>/**` of that one department, only
  through the interview, until it is submitted, cancelled or expired (default 14 days). The server
  enforces this like the KeyUser scope in ADR-0008; invitations are app data in PostgreSQL.
- **Gap-driven agenda:** the assistant starts from what is missing for the department: empty areas
  and its diagnostics (no leading system, Medienbruch, unlinked BPMN steps, unreviewed `local`
  elements). It asks one question at a time, in the user's UI language (DE/EN), in plain words
  without DSL terms.
- **Topics:** roles and org units; systems used and what for; local tools (Excel, Access, paper),
  which become `local` elements (ADR-0003); Stammdaten the department maintains; processes.
- **Live preview:** next to the chat the person sees their department filling in (Key-User view:
  roles, systems, local tools, process drafts) plus the open points. They correct things by saying
  so or by editing the draft entries.
- **Submit:** the person confirms a plain-language summary. The result is a proposal authored
  "C4visual AI on behalf of <user>" that links the transcript. Experts review it like any proposal
  (semantic diff, diagnostics). AI never commits (invariant 10).
- Interviews can be paused and resumed. At most one open interview per person and department.
- **Notes become a starting point:** pasted notes or documents (the ADR-0013 drafting use case)
  seed the draft, and the assistant asks only about what remains unclear.

### BPMN drafts

- For each process the assistant collects "who does what, in which order, in which system, with
  which data". It returns a **structured process description** (lanes = roles, ordered tasks,
  simple exclusive gateways, start/end events, per task: system and data read/written), never XML.
- `packages/bpmn` turns that description into **plain BPMN 2.0** with diagram interchange and a
  deterministic layout. No extension attributes (invariant 7); readable, stable element IDs.
- The system and data links go into the department's DSL file by BPMN element ID through the `dsl`
  edit API (ADR-0006). Experts refine the drawing later in the modeler.
- A layout library for `packages/bpmn` (isomorphic) is chosen in its story and needs the maintainer's
  approval (root `CLAUDE.md`).

### Agent

- Runs in `apps/server`; the isomorphic packages never call an LLM (ADR-0013).
- Claude Messages API via `@anthropic-ai/sdk`, a server-side tool-use loop, responses streamed to
  the web app. Default model and settings follow ADR-0013 and `apps/server/CLAUDE.md`.
- **Tools:** the read tools of `packages/mcp` (same definitions and permission checks as the MCP
  endpoint) plus **draft tools** whose inputs are the semantic edit operations of the guided forms
  (add role, record system usage, add local tool, set process steps, …), validated with zod.
- The draft is a list of these operations, applied to a working copy through the `dsl` edit API and
  compiled by the engine after every change, so preview and diagnostics are always real. The model
  never writes files directly, and DSL text only through the free-text fallback of
  [ADR-0022](0022-semantic-edit-operations.md): for what no operation covers, in new or existing
  `.c4v` files of its own department (`departments/<id>/**`), never the catalog or other
  departments, marked "Freitext" / "free text" in the proposal's summaries.
- Stable prompt prefix (instructions, concepts, catalog summary) is cached; refusals and API errors
  end the turn with a clear message and leave the interview resumable.

### Provider, settings and data

- **Anthropic API key only.** The admin provides the key and enables AI; it is off by default.
  Access through a company cloud contract (Microsoft Foundry, Amazon Bedrock), mentioned as "later"
  in ADR-0013, is not planned; adding it needs a new ADR.
- Admin settings: model, per-interview and monthly token limits, current usage, and a notice of
  which data is sent (answers, the department's current model excerpt, catalog summary).
- Interview sessions, drafts and transcripts are app data in PostgreSQL, not architecture facts
  (invariant 1). Transcripts are kept while the proposal is open and deleted a configurable time
  after merge or close (default 90 days).

### Channels and timing

- **Web app only** in the first release. External assistants keep the MCP tools of ADR-0013; an
  MCP interview prompt may follow later.
- **AI drafting is the interview assistant's**; MCP keeps `propose_change` as its one write tool.

## Update 2026-11-08 — the implementation policy

The layout of generated drafts, the access after submit and the configuration policy.

- **Layout:** use our own deterministic lane-and-column layout in the isomorphic
  `packages/bpmn`, with no new runtime dependency. This resolves the layout choice above;
  `bpmn-auto-layout` and `elkjs` are not added for generation. Generate one pool with role
  lanes, plain tasks, one none start, none ends and structured XOR branches/joins. Unsupported
  constructs become open points, not silently flattened diagrams. The supported subset still
  has ADR-0030's multi-writer approximation after joins; surface and evaluate it.
- **After submit (reference read-only):** only successful, recoverably linked submission ends the interview's
  propose grant. The invitee then has separately revocable, session-only REST read/comment
  access to that one proposal until it closes. This grants no department-wide browse or file
  edit permission. A Rückfrage is answered in its comment thread; it does not reopen the draft
  or restore propose rights. An Expert amends the files. Another departmental KeyUser uses a
  separate form proposal; department membership alone grants no append permission. Closure
  (merge or decline) or revocation ends this scoped access. Independent ordinary role
  permissions continue to follow ADR-0008. Nobody withdraws an interview proposal
  ([ADR-0023](0023-change-proposal-workflow.md#permissions), note "Nobody withdraws an
  interview proposal"): a withdrawn one exists only from, and its closure
  ends the access the same way. A clarification, no new decision.
- **Secrets and settings:** the Anthropic API key comes only from the server environment or
  its `_FILE` secret-file variant. It is never stored in PostgreSQL, sent to the browser or
  returned by tools/logs. Persist only nonsecret AI configuration and usage. The admin's
  authenticated configuration page/API remains reachable while AI is disabled or no key is
  present; interview controls require both enablement and a key. Model selection has one
  configurable server default, following the ADR-0013 update below and server guidance;
  tools and browser code do not copy a model id. The API implementation must verify current
  provider guidance before making calls.
- **Fail-closed budgets:** count each frozen model request and reserve input plus the full
  configured output/thinking allowance atomically against the interview and monthly token
  limits before generation. A failed counter makes no generation call; the session remains
  resumable. The counter is an estimate, so use a documented conservative margin, not a
  claimed UTF-8-byte upper bound. Reserve without speculative cache discounts and settle
  idempotently from actual usage in the reservation's month. Missing usage, aborted streams
  and expired/crashed reservations are charged conservatively, never silently released.
- **Sessions that never submit:** starting an invitation does not create an indefinite grant
  or retention exemption. Started/paused sessions require finite inactivity and absolute
  expiry; expired/cancelled/abandoned drafts and transcripts require finite cleanup deadlines
  independent of proposal closure. The settings/session stories must choose,
  validate, document and test their exact finite defaults before they are done. The existing
  unstarted invitation default remains 14 days; submitted transcripts remain deletable at
  the configurable default of 90 days after proposal closure. A daily cleanup job covers
  every lifecycle, with deadlines listed in the deployment guide. Revocation/expiry prevents
  further tool application and grants, including stale in-flight session generations.
- **Screens and quality:** the interview's screens follow
  [docs/design/interview.md](../design/interview.md); the drafts' quality is measured against the
  quality gates of the update below.

## Update 2026-11-09 — the quality gates

The measurement and gate rules of the drafts' quality (`apps/server/notes/offline-interview-workflow-scoring.md`)
are authoritative; this update records them without changing the scorer's formulas or inference limits.

The rules decide no run by themselves: a live persona outcome is `not_run` until a paid run
measures it, and the rules authorize no paid run, model, key or allowance. Version-1 reports
still emit raw metrics without an automated quality-gate pass.

Passing automated gates are no acceptance of the interview: the Freitext padding review stays
manual.

## Update 2026-11-11 — other departments' roles as read-only performers

The maintainer decided **“Reference read-only”**. The live baseline eval of
that day (21 runs, interview-d4/2) and an offline diagnosis with the real `applyOperations` found
that a department's process often has a step another department performs: in Vertrieb's
Order-to-Cash, Kommissionieren and Versand are performed by `logistik.versand`. The interview's
read scope (own department plus catalog) could not draw such a lane faithfully.

- The interview agent may read other departments' **roles**, key and display name only. Its
  search returns them as key/kind/name summaries; no description, tag, count, usage or property of
  such a role, and no other element, file or finding of another department, is offered.
- Such an existing role may be referenced as a step performer (`linkStep`) or a lane performer
  (`setLanePerformer`, a `draft_process` lane), as the DSL already allows (`role logistik.versand`,
  spec §13). A role that does not exist is refused; another department's role is never a target,
  so it cannot be added, renamed, described, removed or given usages.
- Nothing in another department's files changes. The write scope stays the own department
  ([ADR-0022](0022-semantic-edit-operations.md)): the planned paths, the "no new errors" gate and
  the submit are unchanged.
- These role names become part of the context sent to the provider when the agent searches. The
  participant's data notice names them (notice version 2); an interview that accepted
  the older notice accepts the current one before its next turn.

## Update 2026-11-14 — loops and parallel branches in generated drafts

Following ADR-0030 (loops and parallel gateways were left for later). The generated subset of
the layout grows; the
layout choice, the open-point rule and the approximation rule do not change.

- **Parallel split/join:** a `parallelSplit` with 2–3 unlabelled branches that all run, always
  paired with its `parallelJoin` (BPMN parallel gateways). Branches never end separately.
- **Loops:** a `loopJoin` where the repeated part begins and, after that part, a `loopSplit` whose
  labelled `repeat` flow goes back to the loop join and whose labelled `exit` flow continues (BPMN
  exclusive gateways). The repeat flow is the only cycle a description may have; the repeated part
  has at least one step and no end. Other loop shapes, inclusive and event-based gateways stay open
  points (`loop`, `unsupported_gateway`).
- **Nesting:** XOR, parallel and loop blocks together nest at most one level, as XOR alone did.
- **Handovers stay under ADR-0030:** the analysis is unchanged. Generated drafts carry two more
  typed approximation points: `parallel_branch_writers` (parallel branches that write the same data
  race before the join) and `loop_writers` (a write in the repeated part that an earlier step of
  that part reads in the next pass). Full multi-writer handovers and message flows
  stay separate.
- **Eval:** the quality gates are unchanged. The scorer still records cyclic BPMN as `not_run/unsupported_cycle`,
  so an expected or drafted loop blocks `structure.measurable`; measuring loops would be a
  versioned change of the quality gates. The golden fixture has no loop.

## Update 2026-11-16 — no approximation points in new drafts

Follows [ADR-0030's update of 2026-11-16](0030-handovers-follow-sequence-flow-reachability.md#update-2026-11-16):
the analysis counts every writer whose write reaches a
step, after joins, in parallel branches and over loop flows, so the three typed approximation
points (`multiple_branch_writers`, `parallel_branch_writers`, `loop_writers`) describe no case any
more and new drafts carry none (`approximate: false`). The types, their reasons and the review's
texts for them stay, so a session or proposal stored before shows its points as recorded.

## Update 2026-11-16 — a project briefing for the interviewers

The interviews are also an onboarding tool (for
example a new owner's first weeks, in which the department leads are interviewed), so admins give
the interviewer guidance from a project briefing. Until then the interviewer knew only the
department excerpt, the catalog names and the answers.

- **What:** Administration → KI-Assistent → „Projektbriefing“ holds one Markdown or plain-text
  briefing (pasted or loaded from one `.md`/`.txt` file, at most 20,000 UTF-8 bytes, no new parser)
  about the company, products, sites, the project's goal, vocabulary, focus areas, known systems
  and what to watch for, and an optional short note per department (at most 2,000 bytes each).
- **How the interviewer uses it:** as background and focus only. It steers which gaps the
  interviewer asks about first and which words it uses. It never overrides the fixed instructions
  or the safety rules and never counts as a fact about the department: nothing from it is drafted
  unless the participant confirms it in an answer. It is untrusted business data like the answers
  (it cannot change instructions, authorize, enable tools or reveal secrets), and the interviewer
  neither quotes nor summarizes it to the participant.
- **Where it goes in the request:** a second system block after the fixed instructions, as one
  JSON object behind a fixed lead line, with its own cache marker. The fixed block (instructions
  and tools) stays byte-identical, so every interview of the install shares its cache; every later
  call of one interview reads the briefing from the cache too. The block is part of the
  interview's stored history prefix from its first answer, so a running interview keeps the
  briefing it began with and a change reaches new interviews only. It is sent once per request,
  not once per answer, and its bytes count in the 2,000,000-byte history and in every token count
  that admission reserves from. The alternative, the participant's message, would have repeated it
  with every answer (up to 80 times) and moved the rules about it away from the fixed instructions.
- **Who sees it:** admins only, from a login session (no API token). The interview reads it on the
  server; no participant, KeyUser or Expert route returns it, and a public demo visitor cannot
  write it. Participants are told in the data notice that a project briefing of the administration
  guides the questions, but are not shown its text: it is the project's working text (the goals of
  an acquisition, what to watch for), and what they consent to is how their own answers are used.
- **Control:** stored in PostgreSQL as app data, one row per version (the newest 50 are kept): a
  history with date and admin, viewing an old version, restoring it as a new version, and reset to
  empty. Each new version records one `interview-briefing-change` audit event with the action and
  the version, never the text. A save that changes nothing records nothing.
- **Data notice:** version 3 names the project briefing; a session that accepted version 2
  accepts the current notice before its next answer.

## Update 2026-11-17 — token limits sized from measured cost; the assistant opens

A live interview (`claude-opus-5-5`, the
demo company's Einkauf) used 177,590 tokens for its first two replies, about 89,000 per reply,
so the default of 200,000 per interview allowed two replies. One reply is 4 to 5 provider calls
(look up, draft, reply), and every call sends the whole conversation again: the fixed
instructions and tool schemas (about 10,000 tokens) and, until this update, the catalog summary
and the department excerpt with every answer, so each answer added both to every later call.

- **What a call repeats.** A later answer's message repeats the catalog and the department's
  elements only when they changed since their last copy in the conversation (`"unchanged"`
  otherwise; the instructions say so). The history stays append-only; a session stored before
  keeps its copies. A 40-answer interview of a mid-size department is then estimated at about
  12 million tokens (about 15,000 for the first call, about 3,000 more per answer, 4 calls per
  answer).
- **Defaults.** 18,000,000 tokens per interview (about 1.5 times that estimate), 200,000,000 per
  month (about 15 such interviews) and a reply allowance of 16,000 (the one the 2026-11-11
  quality evidence was measured with). The schema maxima stay. Defaults fill only a settings row
  that does not exist yet: an install whose settings were saved keeps its values.
- **Cache reads keep full weight.** Settlement still counts every input category alike, cache
  reads included, as the budget bullet above requires ("without speculative cache discounts").
  The pre-call count cannot know cache hits, so a reservation is full weight anyway; a discount
  is a per-model price ratio that changes; and the counts stay comparable with the provider's
  usage report. Token admission stays an application limit, not an invoice; the admin guide
  gives a dated cost estimate instead.
- **Admission before anything is sent.** A turn is refused from the database alone, before the
  turn-start draft check, before its answer is published and before any provider request, when
  the lower bound of its first call (the largest input counted so far, its margin and the reply
  allowance) no longer fits a limit. The participant's text stays in the field. The locked
  reservation of every call stays the authoritative check.
- **Warnings.** The participant's session and the admin page carry the interview's use: from
  80 % of the per-interview limit the participant reads "Budget fast aufgebraucht", a refused
  next answer shows before sending, and the admin page lists the open interviews at 80 % or more.
- **Opening reply.** After "Interview beginnen" (the accepted data notice) the assistant opens an
  empty conversation with one budgeted turn: a short greeting, what the department excerpt
  holds and its first question. It sends the department excerpt, the catalog summary and other
  departments' role names, data the notice already names, so the notice version is unchanged;
  its text now says that Begin sends them. The server accepts an opening only while the
  conversation and the provider history are empty.

## Update 2026-11-17 — the inviter's focus, a plainer data notice, explicit consent

The opening reply of the token update above carries the same interview context: it is the interview's first call, so its prefix is the one the conversation keeps.

- **Focus:** whoever invites (an Expert or admin) may set a focus for that one interview: any of
  Prozesse prüfen, Stammdaten, Systeme, Werkzeuge und Excel-Dateien, Rollen und Personen,
  Fähigkeiten (none: the general interview as before) and an optional note of at most 500
  characters. It is stored with the invitation and shown in the interview list, on the
  participant's start screen („Heute geht es vor allem um …“) and in the proposal's review. The
  interviewer gets it in the same delimited block as the briefing, under the same rules:
  background guidance, data, never facts. It asks about the gaps in the focus areas first and goes
  deeper there, then checks other big gaps only briefly while turns and budget allow, and says so.
  The fixed instructions define each area (process review walks the existing processes step by
  step for confirmation or correction; tools and spreadsheets finds local tools, who feeds them and
  which system data they copy; and so on). A KeyUser's own interview has no focus.
- **People and skills:** the model holds roles with headcounts and capabilities, not people's
  skills. „Rollen und Personen“ covers roles, headcounts, responsibilities and who performs which
  step; skills or competences the model cannot hold are recorded as open points, never as a new
  DSL concept.
- **Data notice and consent:** the participant's notice is written in plain language and keeps
  every fact it carried (what is sent to Anthropic and when, including that a sent answer has
  reached the provider even if no reply follows, the limits, what is kept and for how long). It
  adds that a project briefing and the inviter's focus guide the questions and that nothing
  reaches the model without the participant's confirmation and a reviewer. Consent is an explicit
  checkbox („Ich habe die Hinweise gelesen und möchte das Interview beginnen“) that enables
  „Interview beginnen“; the button alone no longer counts as consent. The notice stays version 3:
  it names no data beyond the briefing's update.

## Update 2026-11-17 — one draft step per answer, consistent diagrams, own open points

A live run (demo company, Einkauf, briefing and focus, 13 answers, 8.95 million tokens; answer 6
ended after about 4.5 minutes as incomplete) showed what follows. Within the bounds above; the
token update's estimate is replaced.

- **Why it cost so much.** Every provider call sends the whole conversation, and the assistant
  drafted one operation per call (parallel tool use was off), so an answer with eight changes took
  nine calls. Every answer also repeated the department's elements in full: their source line
  ranges moved with every edit and the stored draft came back from JSONB with reordered keys, so
  the excerpt never read as unchanged. A scripted replay of 16 such answers on the demo company sent
  12.0 MB of requests (556 KB in its last call); with the changes below 3.4 MB (129 KB).
- **One draft step per answer.** A new tool `draft_operations` applies up to 25 operations of one
  answer in order, accepted together or not at all, with one plan instead of one per operation; a
  refusal names the operation (`operations.<n>`). Parallel tool use is allowed. A new interview's
  prefix no longer advertises `draft_operation` (the operation schema is sent once); it stays
  runnable for interviews whose frozen prefix names it.
- **Change sets.** A later answer carries each part of the department context (elements, step
  sequences, open points, catalog) as `"unchanged"`, as a change set `{changed, removed}` against
  what the conversation holds, or in full when that is not clearly smaller. Parts are compared with
  sorted keys and the elements sent without line ranges, which the model never needed. The history
  stays append-only, as the provider's cache and preserved thinking require.
- **The last call has no tools.** The failed answer hit the bound of 8 calls with one tool per
  call: a role reassignment across eight processes needed more, and the turn stopped with
  `turn_limit` and no log line. The last call an answer may make, and any call after its 16th tool
  step, is sent with `tool_choice: none`; a use past the 16th is answered „limit reached“, not run.
  The assistant then replies with what it drafted and what is missing. Every stopped turn logs its
  reason and counts, never text. The bounds themselves are unchanged.
- **Diagrams (with [ADR-0025](0025-bpmn-modeler-saves.md#update-2026-11-17)).** A diagram the
  interview generated is held as its structured description: `linkStep` (name, performer, links),
  `setLanePerformer`, `removeStep` (a step with one flow in and one out) and a process rename on it
  change the description and the diagram is generated again, so labels follow renamed steps, lanes
  follow performers and lane labels follow a renamed role. Adding, reordering or branching steps
  stays `draft_process` with the whole description. A diagram drawn before the interview is never
  rewritten: links and performers of its existing steps and lanes stay DSL edits, while a renamed,
  new or removed step is refused with its reason and recorded as an open point (`drawn_diagram`)
  for the Expert who maintains the drawing, instead of a DSL step name the drawing does not show.
- **Roles still referred to.** Removing a role that steps or lanes still name is refused with what
  names it: its own steps and lanes, to reassign first, and how many steps or lanes of other
  departments' processes name it (the live run's blocker: four departments perform with the old
  role). Those are outside the interview, so the role stays (a head count of 0 is allowed) with an
  open point. Of the other departments only that count is told.
- **Own open points and names.** `note_open_point` records an open point of the draft (the reasons
  `clarification` and `drawn_diagram` join the open-point reasons), `resolve_open_point` removes
  one by its exact statement (a generated process's point from its description), and
  `rename_process` sets a process's name through the new edit operation `renameProcess` (added to
  ADR-0022's vocabulary, additively). The assistant no longer asks the participant to strike points.
- **Replies.** The fixed instructions ask for short replies (what changed in one or two sentences,
  then one question), never to mention tools, refusals or limits to the participant, and never to
  put notes or conditions into names. They change once with this release; the cached prefix stays
  stable within it.
- **Estimate.** About 25,000 tokens for the first call, about 4,000 more per answer and about 2
  calls per answer: a 40-answer interview is about 8 million tokens, so the default of 18 million
  leaves about twice that.

## Update 2026-11-28 — the focus „Kennzahlen und Berichte“

Key users describe and add fields, KPIs and reports live only in department folders; the details
below follow this ADR's earlier updates, [ADR-0040](0040-business-data-model.md) and
[ADR-0041](0041-keyuser-fields-of-department-data.md).

- **A seventh focus area:** `kpis-and-reports`, „Kennzahlen und Berichte“ (en "KPIs and
  reports"), appended to the focus areas of the
  [update of 2026-11-17](#update-2026-11-17--the-inviters-focus-a-plainer-data-notice-explicit-consent)
  under the same rules (set by the inviter, shown in the list, on the start screen and in the
  review; background guidance, never facts). Existing invitations keep their focus. The fixed
  instructions define the area: which KPIs the department owns and reads, what each means (its
  definition), its unit, which way is better, its target, the other names people use for it, its
  pitfalls and the questions it answers; which reports show them, on which tool, for whom and how
  often; and for the data the department maintains or creates, what its fields mean and which
  codes they take.
- **Its operations, in the own department's files**
  ([ADR-0022](0022-semantic-edit-operations.md)): `addMeasure`, `addReport`,
  `setMeasureField` and `setReportField` for the business statements of a KPI (`description`,
  `unit`, `direction`, `target`, `aliases`, `caveat`, `question`) and of a report (`system`,
  `measures`, `recipients`, `trigger schedule`, `description`, `aliases`). The planned paths, the
  "no new errors" gate, the 1–200 confirmed submit and the review are unchanged. A KPI's data
  links (`from`, `aggregation`, `time`, `overTime`, `by`, `where`, `formula`) are not drafted by
  the interview: they are modelling work, the Expert's; what the participant says about how a
  figure is computed goes into `description`
  or `caveat`, or becomes an open point.
- **Fields per ADR-0041:** the interview may add fields with name and meaning and describe existing
  ones exactly where a KeyUser of the department may, through the key-user field exception of
  ADR-0041 (with its server authorization): master-data groups the department
  `maintainedBy` and transaction data that the department's own process steps `writes`. It sets
  only what ADR-0041 allows key users (name, meaning, code list, aliases, caveat), never `type`, `key`,
  `references`, the leading system or structure (`grain`, `partOf`, `snapshot`), and no other
  catalog element. Beside [ADR-0026](0026-keyuser-maintained-by.md)'s `setMaintainedBy`, these
  are the only catalog changes an interview plans.
- **What other departments' KPIs send** (the roles precedent of the
  [update of 2026-11-11](#update-2026-11-11--other-departments-roles-as-read-only-performers)):
  the agent may read other departments' measures as key, display name and aliases only, so it can
  name an existing KPI instead of drafting a duplicate (C4V-KPI-008) and list it in its own
  report's `measures`. No definition, target, data link, report, file or finding of another
  department is offered, and another department's KPI is never a target. The catalog summary
  carries fields only of the groups and transaction data the ADR-0041 exception opens to the
  department.
- **The data notice** names the new data (other departments' KPI names and aliases, the fields
  of the department's data) and its version goes from 3 to 4; an interview that accepted an older
  notice accepts the current one before its next turn, as in the update of 2026-11-11. The token
  limits and budgets are unchanged.
- **Acceptance on scripted tests:** scripted server tests prove the focus (a scripted
  provider, no provider contact): the focus drafts a KPI and a report and describes a field of a
  group the department maintains, while a field of another group, another department's KPI and a
  data link are refused. These tests are the focus' acceptance.
- **Live runs only with the maintainer's cost approval:** the live quality-gate evidence for the
  new focus (five runs) runs only after the maintainer explicitly approves its cost at that time,
  never in CI (`pnpm eval-interview` refuses CI) and never on a standing approval. Without that
  approval the evidence names the runs as not run.

Following ADR-0041 (type, key, references and the leading system stay with IT) and
leaving data links to Experts; following
the update of 2026-11-11 for reading other departments' KPIs as key, name and aliases and for the
notice version; following invariant 10 and ADR-0013: the interview's output stays one department
proposal.

## Update 2026-11-29 — another department as a report's recipient

The live evaluation of 2026-11-29 found the recipients of the focus' reports
wrong in every run of Geschäftsführung and Produktion: a report that goes to another department
as a whole (`recipients gf, vertrieb`, the golden's `recipients fertigungsplaner,
geschaeftsfuehrung`) could not be drafted. The interview's references reached another
department's roles and KPIs, never the department itself, so the server refused `org:vertrieb`;
the assistant then dropped that recipient or wrote a role of that department instead.

- **Read-only recipient.** Another department, declared in its own folder, may be named as a
  report's recipient (`addReport`, `setReportField` `recipients`), as the DSL allows (spec §12,
  Reports). It is never a target and no other reference: not a step or lane performer, not a
  parent, not a usage. Nothing in another department's files changes; the write scope, the planned paths, the
  "no new errors" gate and the submit are unchanged.
- **What it sends.** The agent reads other departments as key, kind and display name only (no
  description, parent, sites, usages or properties), in its search and in the catalog summary of
  every message, as it reads other departments' KPIs (update of 2026-11-28).
- **The data notice** names other departments' names (`other-department-names`), and its
  version goes from 4 to 5; an interview that accepted an older notice accepts the current one
  before its next turn, as in the update of 2026-11-11.
- **The fixed instructions** say that a report's recipients are whom the participant names,
  every one named: a named department is that department, a named role or a person's function
  is that role, an outside party is a catalog actor, and the assistant asks once when a
  department and a role share the name.

A named department is the department; following the
spec's report recipients (departments, roles, actors) and the golden example; following the
updates of 2026-11-11 and 2026-11-28 for read-only key-and-name references to another department
and for the notice version.

## Update 2026-11-29 — a department's own KPI beside a similar one

The fourth live evaluation of 2026-11-29 found one run of Vertrieb without its
KPI „Umsatz“: the catalog summary showed the Geschäftsführung's „Nettoumsatz“, also called
„Umsatz“, and the fixed instructions said to name an existing KPI instead of drafting a
duplicate. The update of 2026-11-28 sends other departments' KPIs so that a report can list the
one the participant means, not so that a department's own KPI is held back.

- **The fixed instructions** say that a KPI the participant names as this department's own is
  drafted in this department with the name the participant uses, also when another department's
  KPI has a similar name or alias, never left out and never replaced by the other one. Only when
  the participant says they mean another department's KPI is that KPI listed in an own report's
  `measures`; it is never changed or copied. Two departments' KPIs with the same name are a review
  item (C4V-KPI-008, a warning), as the spec intends: agree on one definition, or tell the names
  apart.
- Nothing else changes: what is sent, the data notice (version 5), the write scope and the gate.

Decided by the maintainer; the wording follows the spec's C4V-KPI-008.

## Update 2026-11-29 — the sentence on Begin names what the opening sends

The participant's notice listed everything an interview sends (version 5), but its sentence on
„Interview beginnen“ still named only the version-4 items of the opening call. The opening call
sends every field of the notice except the answers and the pasted notes: the department excerpt,
the catalog entries with the fields of the department's data, other departments' names, role
names and KPI names with their aliases, and the project briefing with the department's note and
the inviter's focus when they are set.

- **The sentence on Begin** (`interview.dataNotice.counting`) names exactly these. A server test
  sorts every part of the opening request and its token count into a field of the notice and pins
  the sentence to each of them, so a new part of the request needs a field and a sentence.
- **The notice version stays 5:** the notice names no data it did not name before, as for the
  opening reply of the token update of 2026-11-17.
- The unused participant texts of the notice (`interview.dataNotice.provider` and three more) are
  removed.

Following the notice-version rule of the update of
2026-11-17 (a version names new data; a sentence that says when named data is sent keeps it).

## Update 2026-12-06 — value streams and follow-up processes

The process map ([ADR-0043](0043-value-streams-and-process-hand-offs.md)) is only as good as the
places and hand-offs the departments enter, and many departments describe their processes in an
interview. The interview fills them in as it goes.

- **What the provider receives in addition:** the install's value streams and their stages (key,
  display name, the written order: catalog data, in the catalog summary), and other departments'
  existing processes as key, display name and the stages they sit on only: no step, lane, BPMN,
  data, follow-up, description or finding. This is the rule of other departments' roles
  (update of 2026-11-11), KPIs (2026-11-28) and names (2026-11-29). Nothing else of another
  department is offered.
- **Operations** ([ADR-0022](0022-semantic-edit-operations.md)): `setProcessStage`, `addFollowUp`,
  `removeFollowUp` and `declineHandOff` join the interview's draft vocabulary (`draft_operations`)
  for the own department's processes only. A stage and its value stream must exist in the catalog;
  a follow-up must be an existing process, the own department's or another's, which is only ever
  named read-only (never placed, changed or copied). A follow-up the participant names that does
  not exist becomes an open point for the reviewer; the assistant never invents a process in
  another department. An operation outside that scope is refused as that operation (the existing
  scope refusal), on the tools and on the server's manual draft route alike. The planned paths,
  the "no new errors" gate and the confirmed submit are unchanged.
- **Agent behaviour (the fixed instructions):** once a core process is clear, the assistant asks
  once where it sits along each value stream (naming the stages) and what starts it and what
  follows it, and drafts `stage` and `triggers`. What starts a process is drafted as the follow-up
  of that process when it is the department's own, else recorded as an open point. A hint the
  participant answers with "not a follow-up" becomes `notTriggers`. Without any value stream in
  the catalog it skips the stage question and still asks what follows. Outside the focus these
  questions stay brief, one per process.
- **An eighth focus area:** `value-stream` „Prozesskette und Übergaben“ (en "Process chain and
  hand-offs"), appended under the rules of the update of 2026-11-17: it walks the department's
  processes along the value stream in its order and checks every hand-off to or from another
  department. Existing invitations keep their focus; the database check gains the value.
- **The data notice** names the new data (`value-streams`, `other-department-processes`) and its
  version goes from 5 to 6; an interview that accepted an older notice accepts the current one
  before its next turn, as in the update of 2026-11-11. The sentence on Begin names both.
- **Review:** the proposal's review shows the drafted stages and follow-ups as the other
  operations, with the follow-up's name from the preview's catalog.
- **Evaluation:** the scorer measures two further populations, `stages` (process and stage) and
  `followUps` (process and follow-up) (interview-score/8); their completeness gates bind only
  with the focus `value-stream` (interview-d4/11), never in the general interview. The findings
  parity keeps leaving out the value-stream findings (C4V-VS-*), now because these populations
  measure them, so the workflow version (/6) is unchanged. Scripted server tests are the focus'
  acceptance: placing a process on a stage, naming an existing follow-up in another department,
  the refusal of a follow-up that does not exist and the scope refusal.
- **Live baseline run** (the maintainer approved its cost on 2026-12-06; never in CI):
  `claude-opus-5-5`, effort `medium`, focus `value-stream`, the seven example departments three
  times each, caps 1.5 M tokens per interview and 25 M in all.
  - The first run (persona answers `muster-persona/6`) stopped with a native crash of Node
    (0xC0000005) after 15 of 21 interviews, 3.3 M tokens. All gates of its five measured
    departments passed except Einkauf's stages and follow-ups (recall 0): those persona answers
    predate value streams and never stated a stage or a follow-up. `muster-persona/7` states them
    for Einkauf, Produktion and Vertrieb.
  - The second run (`muster-persona/7`, `interview-score/8`, `interview-d4/11`) measured 20 of
    21 interviews before V8 aborted in Langium's optimized code („Invalid jump table index“,
    a native crash, not C4visual's code), 7.0 M tokens, 95 % cache reads. Every interview placed
    each process on the golden's stage and named exactly its follow-ups, another department's
    process included (Einkauf 1 stage and 1 follow-up, Produktion 1 stage, Vertrieb 1 stage and
    2 follow-ups, in every run), and drafted none where the golden has none. Six departments
    passed every automated gate (awaiting the manual Freitext review); Vertrieb's second
    interview failed `claims.processes` by one sentence the assistant added to the process
    description, and its third interview was not measured, so the batch is not accepted.
  - The two crashes of Node on the maintainer's machine are tracked in #262; a
    complete batch is still due.

Following ADR-0043 (a department sets its own processes' places and follow-ups, another
department's process is named read-only); following the updates of 2026-11-11, 2026-11-28 and
2026-11-29 for read-only key-and-name references to another department and for the notice
version; following invariant 10: the interview's output stays one department proposal.

## Update 2026-12-10 — inviting a person before their first sign-in

A company that has just installed C4visual with single sign-on wants to begin with interviews of
people who have never opened the app; an invitation named an account that had signed in once, and
an OIDC account exists only from its first sign-in. An invitation may now name an **email
address** instead (story #385).

- **A pending invitation** (`interview_pending_invitations`, app data, apart from `interviews`):
  the address (trimmed, lower case), one department, the inviter's focus, the inviter, and the
  expiry of an unstarted invitation (`invitationExpiryDays`, default 14 days). At most one per
  address and department. Experts and admins create, list and revoke them under the rules of an
  invitation: session only, the assistant on with a key, the department on `main`. An address
  that already belongs to an account with a recorded sign-in is refused (`known_account`, with
  that account's id): that account is invited instead.
- **Bound at the first single sign-on:** when a person signs in over OIDC and the IdP's `email`
  claim equals a pending address (case-insensitive, exact), each live pending invitation for that
  address becomes an ordinary invitation for that account, through the same admission as an
  Expert's invitation (`createInvitation`: locks, policy, open-slot index), and the pending row is
  deleted. From then on nothing differs from an invitation of a known account: the grant, the
  data notice, consent and the proposal. A claim with `email_verified: false` never binds; an
  expired pending invitation never binds; local accounts and the bootstrap admin never bind. A
  pending invitation for a department in which the person already has an open interview is
  dropped; while the assistant is off it waits for a later sign-in. A failure to bind never fails
  the sign-in.
- **Trust:** the match is only as good as the claim. It is an operator prerequisite, documented in
  the sign-in guide, that the IdP issues `email` from a directory attribute people cannot change
  themselves (AD FS from the AD mail attribute; Entra ID for member accounts of verified domains;
  Keycloak with verified email). C4visual does not check it. The bound invitation grants no more
  than any invitation: proposal rights through the interview for one department.
- **Personal data:** the address of a person who has not used C4visual is stored until their
  first sign-in, a revoke or the expiry; the daily interview maintenance deletes expired rows. The
  audit event `interview-pending` (create, revoke, bind) carries the pending id, the department
  and, on a bind, the person and interview; never the address. The address reaches no provider.
- **No mail:** C4visual sends no invitation mail here; the Expert gets a text with the link to My
  Interviews to send. A mail for invitations is story #386 (an update of ADR-0036).

Following ADR-0008 (identities come from the IdP; an address is never an identity key beyond this
one match) and the original decision (an invitation grants one department, through the interview
only, for a bounded time).

## Update 2026-12-12 — a process interview: validate and enrich one process

Once a value stream has its processes, the next need is to check one process with the people who
run it: walk through what is modelled, confirm or correct each step and fill the gaps. An
invitation may now name **one process** of the invited department (story #400).

- **The invitation:** an optional process key (`process:<id>`) beside the department, for a known
  account and for a pending address alike. The server checks it when the invitation is made: a
  process of that department on `main` that is not archived; another department's process, an
  unknown one and an archived one are refused (404 `not_found`, reasons
  `process_not_in_department`, `process_archived`). A later change on `main` does not touch the
  invitation; an interview whose process has gone says so and continues as a department
  interview. The one-open-interview-per-person-and-department rule stays: a process interview is
  a department interview with a process, never a second slot. A KeyUser's own start names none.
- **Entry points:** the invite dialog's optional „Prozess“ select; „Interview zu diesem Prozess“
  in the process page's „…“ menu (Experts and admins, the assistant on, at `main`, not archived),
  which opens the dialog filled in through a stable deep link
  (`/r/main/review/interviews?inviteDepartment=org:<id>&inviteProcess=process:<id>`; the process
  alone fills its department) that other pages, such as the AI review report, use too.
- **What the provider receives in addition:** the process in full as `main` held it when the
  interview began (the session's accepted base): its steps in the diagram's order with lane,
  performer, system, data read and written and interfaces; its lanes; its unlinked steps, unmapped
  BPMN tasks and Medienbrüche; its stages, follow-ups, predecessors, declined follow-ups and open
  hand-off hints; its findings (the compile's diagnostics about it, worded in the participant's
  locale); the points the value stream maturity score takes off it once that score exists; the
  names of every key named. Of other departments it holds only what the notice already names
  (names of roles, processes, departments). It is built once at the first call and frozen in the
  prompt prefix, beside the briefing and the focus, as its own part of the context block; the
  department excerpt is sent as before.
- **Agent behaviour (the fixed instructions):** with a process, two passes. First validate: the
  steps in order, one or two at a time, „Stimmt das so noch?“, corrections drafted at once as
  operations. Then enrich: the gaps, most important first (unlinked steps and tasks, missing data,
  Medienbrüche, follow-ups, predecessors and hints, KPIs, the owner). The opening names the process
  and the two passes. The focus is soft: what the participant says about another process of the
  department is drafted as usual, and the review marks those operations „außerhalb des
  Interviewprozesses“.
- **Operations:** unchanged, those of this ADR and ADR-0022 for the own department. A diagram
  drawn before the interview stays untouched (ADR-0025, update of 2026-11-17): its step links
  change in the DSL only, and a change to the drawing (a missing step, another order) becomes an
  open point for the Expert, listed in the review as „Im Prozesseditor nachzeichnen“. A diagram
  the interview generated itself may be regenerated as before.
- **The data notice** names the new data (`process-context`) and its version goes from 6 to 7;
  the sentence on Begin names it, and the start screen of a process interview names the process
  and the two passes.
- **Tests** are the acceptance, with a scripted provider (no live run): the invitation with and
  without a process and its refusals, the deep link, the context builder (order, findings, score
  points), the opening's process part and the fixed block's process mode, the soft focus, a drawn
  diagram never rewritten, the review's marks and the notice version.

Following the original decision (an invitation grants one department, through the interview only,
for a bounded time); following ADR-0025 for drawn diagrams; following the updates of 2026-11-16
and 2026-11-17 for the prompt's frozen context block and the notice version.

## Update 2026-12-12 — review status

A process has a review status since story #402 (`review_status`,
[ADR-0009](0009-first-class-domain-concepts.md#update-2026-12-12-review-status-of-a-process)), and
the department's KeyUsers set it directly on the process page
([ADR-0046](0046-keyusers-commit-process-review-status.md)). The interview's part:

- **A process it creates is a draft:** the server gives every `addProcess` of the interview
  `reviewStatus: "draft"`, whatever the draft step sent; the provider decides nothing here.
- **It may propose „In Abstimmung“:** `setProcessReviewStatus` with `draft` or `in_review` for its
  own department's processes, in the same proposal as everything else. `approved` and `rework`
  are a review's verdict and a removal undoes one: the draft step refuses them (as it refuses
  another department's processes), so an interview never marks a process „Abgestimmt“.
- **Nothing more reaches the provider:** the status of the own department's processes is part
  of the model excerpt it already reads; the notice version is unchanged.

Following ADR-0046 (the status of a reviewed process is the department's and IT's statement, not
the AI's) and invariant 10 (the interview's output stays one department proposal).

## Update 2026-12-12 — notes along the org structure of `main`

The briefing's notes were one per department of `main`, a flat list, and an interview got only
its own department's note. A company that briefs along its org structure could not: a note on an
area („Produktion“) never reached its sub-departments, and sites, legal entities and the company
carried none. Nothing said that the list came from `main`, so on an install whose `main` still
held the demo company the admin took the demo's departments for a fixed list (story #395).

- **Notes on any org element:** a note's key is any org key (`org:<id>`): a department, a site, a
  legal entity or the company (ADR-0009's org structure). The stored notes stay valid unchanged
  (they were plain ids already); the limits stay (2,000 bytes a note, at most 100 notes). The
  server does not compare the keys with `main`: a note whose element `main` no longer declares is
  kept and listed apart, so the admin can copy or remove it.
- **Inheritance:** an interview for a department receives, in this order, the notes of its
  `partOf` ancestors from the top down, of the sites it names (`sites`) and their legal entities
  (each once), of the company, then its own note, read on the compile of the session's accepted
  base (`main` when the interview began, as the process of a process interview) and frozen in the
  prompt prefix like the rest of the context. Each note carries its origin (parent department,
  site, legal entity, company, this department) and the element's name. Together they are at most
  8,000 bytes; over it the farthest ancestors go first, then the company's note, the legal
  entities' and the sites' (the last named first); the department's own note always stays. Another
  department's note never reaches the interview. Without a compile (or when it fails) the
  interview receives its own note only and still runs.
- **The prompt:** the context block's `departmentNote` becomes `orgNotes`, a list of
  `{ origin, name, note }`; the fixed instructions' sentence about it says the order and that a
  note on a unit above was written for every department below it, with the same rules as before
  (background and focus, untrusted data, never a fact, never quoted or summarized). The fixed
  block changes, so its hash changes for new interviews; running interviews keep their prefix.
- **The data notice** needs no change: it names the administration's project briefing, and the
  org notes are part of it, written by the same admins and sent in the same block. Its version
  stays 7.
- **The rule, visible:** only departments that exist on `main` can be given a note or be
  invited (no notes or invitations for departments not on `main` yet, decided against). The
  briefing panel says so above the tree, with how a department gets onto `main` (the role
  mapping's new department, the spreadsheet import, the editor or git) and a link to the guide;
  the invite dialog says it, short, below its department select. An empty `main` is said, not
  shown as an empty tree.
- **The page:** „Hinweise zur Organisation“ shows `main`'s organization as nested lists with a
  heading per entry: the company, its legal entities and sites, then the departments by `partOf`
  (a department without a parent, or in a `partOf` cycle, at the top), each with its kind, its id
  in Expert mode, „Hinweis hinzufügen“ or its open note with the byte counter and „Entfernen“; a
  filter by name or id keeps the path to a match. The version view names each note's element and
  kind. The audit event stays as it was (action and version, never a text or an element).

Following the update of 2026-11-16 (the briefing: background only, admins only, versions) and of
2026-12-12 (the session's accepted base as the model the context is read on).

## Update 2026-12-25 — Claude Opus 5.6 as the default model

The maintainer decided to make `claude-opus-5-6` the default and approved the cost of measuring it.

- **Measured first:** the general interview (`interview-d4/11`, `muster-persona/8`), effort `medium`,
  the seven example departments three times each. All 21 interviews were measured, every automated
  gate passed, no run needed a recovery. The manual Freitext padding review passes: no draft holds a
  free-text operation, so there is no share that padding could hide. 279 calls, 8.8 M tokens, 95.9 %
  of them cache reads, USD 4.75 at list prices, 15 minutes.
- **What changes for a company:** the list prices are those of `claude-opus-5-5`, but the provider keeps
  the requests for 30 days, and an organization with zero data retention needs its approval. So:
- **An upgrade never changes a stored model.** An install on an earlier default shows its admins a notice
  on the AI page: the new model, what its terms change, and one button that checks the connection and
  saves the model only when the provider accepts it. A model the company chose, in the app or with
  `C4V_AI_MODEL`, brings no notice. Decided against: following the default automatically, because a
  provider's terms can change with the model and nobody would have agreed to them.
- **The next default** goes the same way: measure, then change `DEFAULT_AI_MODEL`, add the old one to
  `EARLIER_DEFAULT_AI_MODELS`, and name what the provider's terms change.

Following the update of 2026-11-08 to [ADR-0013](0013-mcp-server-and-ai-assistance.md) (one
server-owned default).

## Update 2026-12-28 — a process from instructions

A company that starts with C4visual has Word files and no processes. Without a step, an instruction cannot be found
at the work, marked as outdated or listed. For story #579 the interview may start from documents the department has
already brought in. It stays the one interview: one person, one department, one confirmed proposal.

- **The documents:** up to ten of the invited department, work instructions and test cases, with their text on `main` (never
  one with a `url`) and without a `describes` line; 100,000 bytes of text together. More is refused, nothing is cut. A
  KeyUser starts from them; an Expert's or admin's invitation carries them, also one that waits for a first sign-in.
  The person may leave some out on the start page, before anything is sent; texts that grew over the limit since the
  invitation wait there for that. An interview is about one process or about documents, never both. One open interview per person and department stays:
  an open one about something else is named instead of a second one.
- **A switch of its own,** `processDraftsEnabled`, off in every install, also after an upgrade. While it is off, no interview
  starts from documents and a running one gets no further call, as with the main switch; its review and submit go on.
- **What the provider receives in addition:** key, name, kind and the complete text of each chosen document, a picture as its
  description, from the session's accepted base at the first call; then where each document is in the draft. Never who
  approved a text, a reader's report or another document. The texts stand in the frozen context block after a fixed block of
  their own that says how to use them, so every other interview keeps its instructions, its tools and its shared cache as they
  were. They are sent, counted and charged with every call.
- **Content, not background and not an instruction:** unlike the briefing, what a text says may go into the draft like an
  answer. Like an answer, it can neither give an order nor widen a right. A test runs a text with a hidden instruction.
- **The conversation:** the opening names the documents and the process they seem to describe and drafts nothing. The first
  draft follows the first answer. The process comes from the work instructions; a test case only fills gaps, and its expected
  results are no steps. Then the assistant asks only about what the texts leave open or say differently.
- **The places** (`link_document`, a tool only these interviews have): the operations are ADR-0022's `setDocumentField` with
  `describes` alone. The server keeps them last in the intent, so a place follows its step when the diagram is drawn again;
  one whose step or process is gone is dropped and stays as a point until the document gets another place. Everything else
  about a document is refused, by the tools and by the planner.
- **`main` moves on:** the session remembers which texts were read (their content ids). A changed text becomes a point of the
  summary, so an earlier consent is asked for again; a document that is gone loses its place when the draft is planned anew. A
  place somebody else gave the document stays.
- **Kept and deleted:** the texts are part of the conversation and are deleted with it. The keys of the documents stay with the
  invitation, like its process.
- **After the merge** a text stands as it did: its approval is about the text, and its first line starts with the step of that
  day (ADR-0049, update of 2026-12-27), so no mark appears until the step changes.
- **The data notice** names the new data (`chosen-documents`) and its version goes from 7 to 8, so every running interview
  shows it before its next answer. The start page lists the documents by name.
- **Tests** are the acceptance, with a scripted provider and an E2E run with the stand-in AI. A live measurement needs the
  maintainer's cost approval.

Decided against: a second assistant that turns a text into a process in one step (nobody would be asked about what the text
leaves out); sending the texts once and dropping them later (the provider keeps no memory between calls, and changing earlier
messages breaks its replay); cutting long texts (the person would not know what the draft rests on).

Following the update of 2026-12-12 (a process interview) for the frozen context and the invitation;
following [ADR-0049](0049-documents-belong-to-processes-and-steps.md) for what a document is and who owns it.

## Update 2026-12-28 — what stays of an interview

The data notice said that conversation and draft are deleted once the proposal is closed. The summary of the changes and the open
points were kept with the proposal all the same. The owner decided to keep them and to say so, the same everywhere:

- **An interview that was sent:** the conversation and the working draft are deleted a configurable time after the proposal is
  merged, declined or withdrawn (default 90 days). The summary of the changes and the open points stay with the proposal without a
  time limit.
- **An interview that was not sent** (cancelled, expired, not continued): everything is deleted a configurable time after its end
  (default 30 days), summary and open points included.
- **Why they stay:** the person has read and confirmed them before sending, and they belong to the proposal like its reason. Who
  asks later why a process looks as it does finds the answer there.
- **Nothing changes in the data, the periods or the clean-up,** also not for interviews sent before. The new sentence comes with
  notice version 8, so nobody is asked twice.
- **The words are the same everywhere:** "The summary of the changes and the open points stay with the proposal without a time
  limit." („Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag.“) What is deleted is called the
  conversation („Gespräch“).

## Consequences

- Department heads and KeyUsers contribute by talking; Experts review instead of typing.
- One interview yields one proposal for one department, which keeps reviews small. Review load
  still grows, so the review queue must show interview proposals clearly.
- New server work: invitations (an extension of the ADR-0008 permission model), interview sessions,
  a streaming chat endpoint, AI settings with limits and usage.
- `packages/bpmn` gains BPMN generation with layout, which later import features can reuse.
- Interview quality depends on prompts and tools. An **interview eval** replays the Muster Fertigung
  departments as personas; the resulting proposals must come close to the golden
  fixture.
- The admin documentation must cover data sent to Anthropic, retention, and cost limits; companies
  may need to inform their works council.
- Without an API key the feature is hidden; guided forms and the editor remain the non-AI path.

## Alternatives considered

- **KeyUsers only:** no permission change, but every department head would need a role first.
- **Any logged-in user:** widest reach, but unclear ownership and a flooded review queue.
- **Processes as step lists only, or structure only:** leaves the hardest part to Experts.
- **Claude through a company cloud contract, or any provider including local models:** more data
  sovereignty, but more integration and testing; the agentic interview is tuned for one model line.
- **MCP interview prompt in the first release:** lets people use their own Claude subscription, but
  splits the UX before the in-app flow is proven.
- **Inside the editing work / after scenarios:** the editing work would become too large; after
  the scenarios delays the main effort driver.
