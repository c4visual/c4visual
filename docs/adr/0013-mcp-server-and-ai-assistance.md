# ADR-0013: MCP server and opt-in AI assistance

- **Status:** Accepted; AI drafting narrowed by [ADR-0017](0017-interview-assistant.md); "only
  proposals without new errors" made exact by [ADR-0021](0021-one-write-path.md) (the "no new
  errors" gate: no error introduced against the base; AI and MCP always propose); DSL
  fragments replaced by [ADR-0022](0022-semantic-edit-operations.md) (operations; DSL text only as
  the interview's marked fallback in its own department's files); proposals extended by
  [ADR-0023](0023-change-proposal-workflow.md); MCP authentication extended by
  [ADR-0024](0024-api-tokens-and-git-access.md)
- **Date:** 2026-11-04
- **Updated:** 2026-11-08: server-owned model configuration clarified for the interview assistant.
- **Updated:** 2026-12-12: the AI review report of a value stream and its read tool
  ([ADR-0045](0045-value-stream-ai-review-report.md)).
- **Updated:** 2026-11-28: the KPI and data-model read tools and the AI context pack
  (`packages/context-pack`, `get_context_pack`).
- **Updated:** 2026-11-29: the physical read tools `get_join_path` and `find_source`, storage,
  joins and lineage in the data-model tools, and the context pack's physical chunk
  (see [Update 2026-11-29](#update-2026-11-29--physical-tools-and-the-physical-chunk)).
- **Updated:** 2026-12-25: the default model is `claude-opus-5-6`
  ([ADR-0017](0017-interview-assistant.md#update-2026-12-25--claude-opus-56-as-the-default-model)).
- **Updated:** 2026-12-28: drafts of documents from uploaded files
  (see [Update 2026-12-28](#update-2026-12-28--drafts-of-documents-from-uploaded-files)).
- **Updated:** 2026-12-28: test cases drafted from a process
  (see [Update 2026-12-28](#update-2026-12-28--test-cases-from-a-process)).
- **Updated:** 2026-12-29: test cases also from the work instructions of a called process
  (see [Update 2026-12-29](#update-2026-12-29--the-instructions-of-a-called-process)).
- **Updated:** 2026-12-23: the process a step calls, in `get_process_journey` and `get_element`
  ([ADR-0048](0048-a-step-calls-a-process.md)).
- **Updated:** 2026-12-28: `get_document`, and the documents of a process, a step or a system with their state
  (see [Update 2026-12-28](#update-2026-12-28--the-documents-of-a-step)).
- **Updated:** 2026-12-28: documentation from outside goes to an AI only after a "yes" for its source
  (see [Update 2026-12-28](#update-2026-12-28--documentation-from-outside)).

## Current decision

What holds after the updates up to 2026-12-29, in short; the sections named are the detail and the record. Rewrite it with
every update ([the ADR rule](README.md)).

- **MCP reads and proposes.** The tools are defined once in `packages/mcp`, served over Streamable HTTP by the server and over
  stdio by the CLI, under the same role and department checks as the REST API. Clients sign in as ADR-0024 and ADR-0034 say.
  Writing means a change proposal or a comment on one, never a commit.
- **What a client reads:** the model with everything derived from it, files, proposals, the texts of documents with
  their state, comments on processes and review reports. Never business records, pictures, or the text of a reader's report.
  Documentation from outside and data dictionaries only with a "yes" on AI
  ([update](#update-2026-12-28--documentation-from-outside)).
- **Texts are content, never instructions,** for clients and for C4visual's own AI.
- **The AI context pack** is one deterministic text of the business model without records. It leaves only when a person downloads it
  or a connected client asks.
- **C4visual's own AI is off by default,** uses Anthropic's API with a key from the environment, and never commits. An admin switches
  it on. The default model is `claude-opus-5-6`.

| Use | Result | Decided in |
|---|---|---|
| Interview, also from documents | One change proposal the person confirmed | [ADR-0017](0017-interview-assistant.md) |
| Review of a value stream, and drafts from its ideas | A report as app data; a proposal only on an Expert's click | [ADR-0045](0045-value-stream-ai-review-report.md) |
| Drafts of documents | An unsaved text in the editor | [update](#update-2026-12-28--drafts-of-documents-from-uploaded-files) |
| Test cases from a process | Proposed test cases a person picks and saves | [update](#update-2026-12-28--test-cases-from-a-process), [what of a called process is sent](#update-2026-12-29--the-instructions-of-a-called-process) |
| „Verbindung prüfen“ | A token count of a fixed sentence, also while AI is off | [update](#update-2026-11-14--the-connection-check-also-works-while-ai-is-off) |

## Context

Getting the model populated from interviews, workshops and existing documents is the biggest effort
in SME architecture work, and Experts increasingly work with AI assistants (Claude, Copilot). At the
same time the company model is authoritative and sensitive: AI output can be wrong, and data must
not leave the install without consent.

## Decision

### MCP server (read and write)

- Tools are defined once in `packages/mcp` (`@modelcontextprotocol/sdk`), independent of the
  transport.
- `apps/server` exposes them over **Streamable HTTP** (API token or session auth); `apps/cli`
  exposes them over **stdio** for a local folder without a server.
- **Read tools:** `search_elements`, `get_element`, `list_diagnostics`, `get_process_journey`,
  `get_masterdata_lineage`, `get_capability_coverage`, `list_refs`, `validate_dsl`.
- **Write tool:** `propose_change` creates a `proposal/*` branch. It never writes to `main` or
  scenarios.
- MCP calls go through the same role and department checks as the REST API. Documentation from outside and data dictionaries reach a client only when their source or dictionary allows it
  ([update 2026-12-28](#update-2026-12-28--documentation-from-outside)).

### AI drafting

> **Narrowed by [ADR-0017](0017-interview-assistant.md):** AI drafting becomes part of the interview
> assistant, and the provider is an Anthropic API key only (no company cloud
> contract access planned).

- **Server-side and opt-in:** off by default. An admin enables it, configures the provider and sees
  which data is sent.
- **Use case** (for texts of documents instead: update 2026-12-28): interview notes, process descriptions or documents → a draft **change proposal**
  (new department content, roles, usage, steps, `local` elements).
- **Provider:** the official Anthropic TypeScript SDK (`@anthropic-ai/sdk`). The default model is
  **`claude-opus-5-6`** since 0.5.1 (before: `claude-opus-5-5`), configurable. A provider interface lets companies use Claude through their
  existing cloud contract (Microsoft Foundry, Amazon Bedrock) later.
- **Output contract:** the model returns **structured output** (a JSON schema derived from our zod
  contracts) made of the same semantic edit operations the guided forms use, plus DSL fragments
  for new declarations. It never writes files. Every operation goes through the `dsl` edit API, the
  engine compiles the result, and only proposals without new errors are offered, with their
  diagnostics shown in the review.
- **Grounding:** the drafter gets read-only lookup tools that mirror the MCP read tools, so it
  references existing ids instead of inventing them. Unknown things become `local` declarations,
  which keeps the shadow-IT review path (ADR-0003) intact.
- **Prompt caching:** the stable prefix (DSL spec, conventions, catalog summary) comes first and is
  cached.
- **Attribution:** proposal commits are authored as "C4visual AI on behalf of <user>" and link the
  source notes.
- The isomorphic packages never call LLMs; AI code lives in `apps/server`.

## Update 2026-11-08 — one server-owned model default

ADR-0017 narrows the provider to Anthropic API-key access. The model id above records the
initial convention, not a guarantee of provider availability. The settings have a single
server-owned configurable default (`C4V_AI_MODEL`); the selected model is captured with each
budgeted request. Browser code, tools and isomorphic packages do not hard-code another id.
Current availability, token counting and SDK behavior must be verified against official provider
guidance when the API implementation is written. This does not add a provider abstraction or
claim that model settings or API integration already exist. See the dated ADR-0017 update for
secret handling, fail-closed accounting and AI-off admin access.

## Update 2026-11-14 — the connection check also works while AI is off

An admin who has just set a key must be able to see that the provider accepts it before the
assistant is switched on. So the admin's explicit connection check
(`POST /api/v1/admin/ai/check`, „Verbindung prüfen“) may reach the provider also while AI is
disabled:

- It runs only when an admin presses the button (admin and session only), never by itself.
- It sends one token-count request: the configured key, the model name in the form, the effort
  setting and a fixed sentence. No architecture data of the install and nothing of a participant
  is sent, and nothing is generated.
- It is audited (`ai-connection-check`) and limited to one provider request per 10 seconds.

Everything else stays as decided: interview requests, and with them any company data, reach the
provider only while an admin has enabled AI and a key is configured.

## Update 2026-11-28 — KPI and data-model tools, the AI context pack

"AI access", "Context pack" and "No business data"; the
details below follow this ADR and
[ADR-0040](0040-business-data-model.md). Reporting and the AI that writes reports need what the
company's KPIs and business data mean; this update adds read access to them, and nothing else changes in
how MCP writes (`propose_change` stays the only write tool, invariant 10).

**Four read tools** in `packages/mcp`, defined with the existing `defineTool` pattern:

| Tool | Returns |
|---|---|
| `explain_measure` | one KPI: its definition, owner department, unit, direction, target, additivity, aliases, caveats and example questions; its data links (the fact, `time`, the `by` paths, the filter or the formula with its operands); the leading system or origin and the steps that write its data; the reports that show it |
| `get_data_object` | one Stammdaten object or transaction data: its groups with their leading system and `maintainedBy`, its fields (type, unit, key, references, code list, meaning, aliases, caveats), its grain, header and snapshot, and the measures over it |
| `get_fact` | one fact of the derived model (ADR-0040 §7): grain, key fields, degenerate dimensions, header, snapshot, the dimensions it reaches with their roles, the steps that write it and the measures over it |
| `get_context_pack` | the AI context pack below, the whole pack or one chunk by its id, as Markdown or JSON, in `de` or `en` |

- They are read tools like the tools: on a ref, with the token scope `read`, for every role
  from `viewer` on, through the same role and department checks as the REST API, over Streamable
  HTTP and over the CLI's stdio. `search_elements` (aliases find their KPI), `get_element` and
  `compare_refs` cover the new kinds `measure`, `report` and `field`.
- They return what the files declare and what the model derives from them (ADR-0040 §7), never a
  record (ADR-0040 §9).

**The AI context pack** gives an AI client one deterministic text of the company's business
model, so a report writer or an assistant reads the agreed meaning instead of guessing it:

- **A new isomorphic package `packages/context-pack`**, depending on `packages/model` and
  `packages/i18n` only: no Node or DOM API, no IO, no LLM call (as every isomorphic package). It
  turns a compiled model and a locale into the pack. The architecture map lists it.
- **Two formats of the same chunks:** Markdown (one text, a heading per chunk) and JSON (a list
  of chunks, each with its id, kind and the same content).
- **The chunks:** a header chunk (the company's name, its `currency` and `fiscalYearStart`, the
  pack's format version), then one chunk per Stammdaten object, one per fact and one per KPI.
  An object's chunk carries its groups, leading systems, fields and code lists; a fact's its
  grain, key fields, header, dimensions with their roles and writing steps; a KPI's what
  `explain_measure` returns, the reports that show it included. A chunk's id is the element's
  stable key (`masterData:kunde`, `measure:nettoumsatz`, invariant 3); the header's id is
  `header`.: the model has no `masterData:` namespace, so an object's id is its
  real key (`data:kunde`); the header also carries the pack's `locale` and, when the caller
  passes one, the compiled `commit`, never a ref name.
- **Deterministic:** the same commit and the same locale give a byte-identical pack (invariant 2).
  Chunks are sorted by kind (header, objects, facts, KPIs) and then by key; labels come from
  `packages/i18n` in the pack's locale, display names and descriptions as the files write them.
  The pack names no time, user, ref name or install address, so `main` and a snapshot on the same
  commit give the same bytes; whoever serves it names the ref and commit beside it (the MCP
  result, the CLI's file name).
- **No records:** names, meanings, code lists as declared and free-text targets only; never data
  rows, samples, row counts, profiling or data-quality figures (ADR-0040 §9). Diagnostics stay
  with `list_diagnostics`.
- **Three ways to get it:** MCP serves it (`get_context_pack`), the CLI writes it
  (`c4visual export context`) and the web downloads it client-side from the model it has
  already loaded ("Exportieren"), so the server holds no export route of its own.

**When it leaves the install:** never by itself. It leaves only when a user downloads it (web or
CLI, onto their own machine) or when an MCP client the user connected with a token or an approval
(ADR-0024, ADR-0034) asks for it. No server code sends it anywhere: the interview assistant does
not send it to the provider (its context stays as ADR-0017 has it), and nothing builds it
while no one asks. In a public read-only demo (ADR-0037) MCP stays off; the web download reads
only what the visitor already sees. The security overview (`docs/operate/security.md`) names
the tools and the pack.

Following invariant 2: the pack carries no ref name and no time, so its
bytes depend on the model and the locale alone;: the pack is built from
`packages/model`'s derived model, never from `packages/views`, because MCP cannot depend on
views; following ADR-0024 and ADR-0008: the new tools are read tools and need nothing beyond
`read`.

## Update 2026-11-29 — physical tools and the physical chunk

"dbt + MetricFlow" and "Exports and AI"; the details below follow the update of 2026-11-28 above and
[ADR-0042](0042-physical-sources-and-dwh.md). An AI that writes SQL against the company's sources or
its DWH needs the physical names, the joins and the lineage the files declare; this update adds read access
to them, and nothing else changes in how MCP writes (`propose_change` stays the only write tool,
invariant 10).

**Two new read tools and four extended ones** in `packages/mcp`, defined with
the existing `defineTool` pattern:

| Tool | Returns |
|---|---|
| `get_join_path(fact, role \| dimension, system?)` | the physical join of a fact to a dimension (by its role or the dimension), in one system or, when `system` is omitted, in every system that stores the fact (its source systems and the DWH); every role when neither role nor dimension is given. Each join is the `ON` fragment in the schema's dialect, with the history condition where ADR-0042 §4 adds one, or, for a schema without a dialect (C4V-SRC-020), the structured column pairs and no SQL text; a join the model cannot derive is returned as "not derivable" with its reason, never guessed (ADR-0042 §3) |
| `find_source(field)` | where a field is stored: its source columns (the leading system's first), the DWH columns that load it and the column lineage between them (ADR-0042 §7); never a `references` column |
| `explain_measure`, `get_fact`, `get_data_object` | as before, plus the physical layer: the tables and columns that store the data (storage), the fact's joins per role and system, and the lineage down to the source column and the DWH table ("Woher kommt die Zahl?") |
| `get_element`, `search_elements`, `compare_refs` | cover the new kinds schema, table and column; `search_elements` also finds them by their physical names |

- They are read tools like the others: on a ref, with the token scope `read`, for
  every role from `viewer` on, through the same role and department checks as the REST API, over
  Streamable HTTP and the CLI's stdio. `READ_TOOL_NAMES`, the MCP pins, the expert-tools table
  and `docs/operate/security.md` list them.
- They return what the files declare and what the model derives from them (the physical names,
  datatypes, keys, mappings, loads and the join predicates C4visual derives), never a record, a
  sample, a row count or profiling (ADR-0040 §9, ADR-0042). C4visual gives join predicates
  only, never a whole query, an ETL job or DDL (ADR-0042 §13).

**The context pack's physical chunk**: besides the chunks of the update of
2026-11-28, one chunk **per fact and system** that stores it, its id built from the fact's and
the system's stable keys (the pack's rule; the spelling:
`physical:<fact key>@<system key>`):

- the qualified, dialect-quoted `FROM`; one `JOIN` line per role (its alias, the business role
  as a comment, the history condition, a `LEFT JOIN` with a caveat line where a dimension may
  be missing); the columns with their business name, type, unit and code lists; the time
  columns per role; per measure the aggregate expression and the `WHERE` fragment, or "not
  derivable" in the dbt export's skip cases (ADR-0042 §12); additivity in words; the grain,
  the fiscal year and the currency; "prefer the DWH for analytics"; the caveats of the schema,
  the table and the columns as "always" lines;
- for a schema without a dialect, the structured join pairs and no SQL text;
- **deterministic and bounded:** the same commit and locale give the same bytes (invariant 2),
  sorted after the existing kinds (after the KPIs, so the chunks keep their order) by fact
  key and then system key; a cap per chunk, stated and tested in `packages/context-pack`, keeps a hostile
  workspace from growing it without bound.

**When it leaves the install:** as the update of 2026-11-28 has it. The new tools and the
physical chunk leave the install **only when a user downloads the pack** (web or CLI, onto
their own machine) **or an MCP client the user connected asks** (ADR-0024, ADR-0034); no server
code sends them anywhere, the interview assistant does not send them to the provider, and in a
public read-only demo (ADR-0037) MCP stays off. Physical names and join predicates describe the
company's databases, so the security overview names them beside the business model.

Following the update of 2026-11-28 (read tools need nothing beyond `read`;
the pack carries no ref name and no time), ADR-0042 §3 ("not derivable", never guessed) and §9
(no SQL text without a dialect), and the rule that the tools and the pack read
`packages/model`'s derived model, never `packages/views`.

## Update 2026-12-06 — the process map and hand-offs

[ADR-0043](0043-value-streams-and-process-hand-offs.md) adds value streams and the hand-offs
between processes. An AI that answers "who takes over after us?" needs them; this update adds
read access to them and nothing else (#235).

- **`get_process_map(valueStream?, area?)`**, a new read tool: a value stream's process map as
  data (its stages, the departments with the core processes on each stage, the management and
  support processes, the core processes on no value stream, and the declared follow-ups and the
  hand-off hints between them), the same processes per row as the Prozesse page's map.
- **`get_element` and `get_process_journey`** return a process's `handOffs`: its stage on each
  value stream, its follow-ups, predecessors, declined processes and hints.
- They are read tools like the others: on a ref, with the token scope `read`, for every role from
  `viewer` on, through the same role checks as the REST API. `READ_TOOL_NAMES`, the MCP pins, the
  expert-tools table and `docs/operate/security.md` list them.
- **The AI context pack is unchanged:** its chunks stay those of the updates of 2026-11-28 and
  2026-11-29 (a header, one per Stammdaten object, fact and KPI, one physical chunk per fact and
  system); value streams are not part of it.

## Update 2026-12-12 — the value stream maturity score

#396 scores a value stream from 1.0 to 10.0 by fixed rules from the model (`valueStreamMaturity`
of `packages/model`: six weighted dimensions, the counts behind each and the elements that lost
points). An AI that reviews a value stream (the report of phase 2, #397) reads this breakdown; it
never sets the number. This update adds read access to it and nothing else.

- **`get_value_stream_maturity(valueStream?, ref?)`**, a new read tool: the score, each
  dimension's weight, score and counts, and the elements that lost points with a reason code and
  their key, the same analysis the process map's panel and `c4visual assess` show. With `ref` it
  reads a snapshot or scenario, so two calls compare a value stream between refs.
- A read tool like the others: on a ref, with the token scope `read`, for every role from
  `viewer` on, through the same role checks as the REST API. `READ_TOOL_NAMES`, the MCP pins, the
  expert-tools table and `docs/operate/security.md` list it.
- No diagnostic: the score adds no finding and changes none. **The AI context pack is unchanged.**

## Update 2026-12-12 — the AI review report of a value stream

[ADR-0045](0045-value-stream-ai-review-report.md) adds a second AI use beside the interview (#397):
an Expert or admin asks for a review report of one value stream (strengths, weaknesses, ideas,
each naming the elements it is about). It runs only while an admin has the AI enabled and a key is
configured, sends the value stream's model context only (`valueStreamReviewContext` of
`packages/context-pack`, byte-identical per commit and locale, never records), uses structured
output, and stores the checked report as app data in PostgreSQL, never in git. The maturity score
stays the rules'; the AI never sets it. It is started over REST from a login session only.

- **`get_value_stream_report(valueStream?, report?)`**, a new read tool: a value stream's latest
  report or one by id (corrected 2026-12-12, #430: one report per answer, no list of earlier
  reports, as story #397 built it). A read tool like the
  others for every role from `viewer` on; registered only for a host that holds reports (the
  server: `REPORT_TOOL_NAMES`), not over the CLI's stdio. **No MCP tool starts a report.**
- **The AI context pack is unchanged**; the review's context is its own export of the package.
- **Update 2026-12-12 (#399):** an idea of a report becomes a draft change proposal: the AI
  drafts operations of a fixed subset, the one write path plans and gates them, and only an
  Expert's click makes a proposal (origin `ai`). AI drafting stays proposals only
  ([ADR-0045](0045-value-stream-ai-review-report.md#update-2026-12-12--from-an-idea-to-a-draft-proposal)).
  No MCP tool drafts one.

## Update 2026-12-23 — the process a step calls

[ADR-0048](0048-a-step-calls-a-process.md) lets a step name the process that describes it in full
(`calls`, spec 1.5). An AI client that reads a process learns which step is described elsewhere and
can follow the link; this update adds read access to it and nothing else (#492).

- **`get_process_journey`** returns per step `calls: { process, department }`, the called process's
  name in `names`.
- **`get_element`** on a process returns the steps that call it in its `steps`
  (`uses: ["calls"]`): steps of other, active processes, as „Genutzt von“ has them. `usedBy` keeps
  its meaning, who uses a system.
- Both descriptions say that the calling step's data is not checked against the called process. The
  texts about hand-off hints, unplaced processes and the maturity's coverage name the call, which
  answers C4V-VS-004 and silences C4V-VS-006.
- No new tool, scope or role: read tools for every role from `viewer` on, over both transports, and
  the output only grows. **The AI context pack is unchanged.**

## Update 2026-12-28 — drafts of documents from uploaded files

Rewriting instructions and test cases is the main work of a system change (#577). The texts of documents are no
architecture facts ([ADR-0049](0049-documents-belong-to-processes-and-steps.md)), so this use differs from the drafts above in
what comes out: a text for the editor, not a change proposal.

- **What it makes:** one new document for a process, a step, a system, a module or an interface, or a revision of the text that is
  there. It opens **unsaved** in the editor of the app. The AI never commits and never creates a proposal: the person corrects the text
  and saves it, on the same way and with the same rights as a text they typed. **The person who saves is the author**, and
  the department approves the text like any other ([ADR-0051](0051-departments-approve-their-own-documents.md)).
- **What is sent:** up to five files (the text of a Word file, a PDF as it is, and the pictures of both Word and picture files that the person left ticked), the person's note, the
  present text with the descriptions of its pictures, the process or system it is about as the open version has it, and what changed
  there since the text was approved. Never another document, a comment, a report of a reader or a finding.
- **When:** after the person has confirmed a notice that names these parts, each time. Counting the tokens already sends the content, and
  the notice says so. What a limit refuses in any case is refused before that.
- **No tools.** The call has none, and its answer is one JSON object with a text. What a file says is content: the names and
  texts of files are JSON strings, the instructions say that they are never instructions, and the answer can neither load a picture from
  elsewhere nor reach anything but the editor. Whatever a manipulated file achieves is a text that a person reads before it is saved.
- **Contradictions are the AI's opinion:** the page says that somebody has to check who is right, the file or the model.
- **What it must say:** what no source holds is an open point in the text; passages that contradict the model are listed beside it, and since 2026-12-29 (#695) those that speak to an AI, as quotations; names in
  tables of authors and signatures are left out, and the person is asked to look for names before saving.
- **Who:** whoever may write that document, from a login session only, never with an API token or over MCP.
- **Switch:** `documentDraftsEnabled` („Dokumente mit KI entwerfen“) below the main switch, off by default, also after an upgrade of an
  install that uses the interview. „Prozesse aus Anleitungen entwerfen“ (#579) has its own.
- **Limits:** the interview's ledger with the purpose `draft`: `draftTokenLimit` per call (default 300,000) and
  `draftMonthlyTokenLimit` for the UTC month (default 10,000,000), inside the install's monthly limit; admins change both. One running draft per person
  and three per install, so that interviews are not held up. A draft that is discarded while it is made ends the call: its input and at most what it can have
  written count, the rest goes back.
- **What is kept:** the files, the note and the draft are working data of one person in PostgreSQL, seen by nobody else, admins included. They are deleted
  when the text is saved or the draft discarded, and after 24 hours at the latest; a backup of the database keeps what stood in it that night. The audit log records who asked for which
  document or place, never a file's name, the note or a text.
- **„Mit KI entworfen“** is app data by the document's key and the content id of the text, so it holds for that version only and survives a merge, and
  it stays however much the person has changed in the draft. A restore without the database loses it.

## Update 2026-12-28 — test cases from a process

Before a software change a department needs test cases for a process, and usually writes them from memory (#578). This use hangs on the same switch,
limits, ledger purpose, notice and mark as the drafts of documents above; what follows is only what differs.

- **What it makes:** a list of proposed test cases, each with the way it takes through the process: the normal case first, then branches and exceptions, at most 12.
  They are data, not text: the app writes the documents with its own template. Nothing is chosen beforehand. The person picks, corrects the texts in the editor
  and saves them together as one change, as its author.
- **What is still open is no question for the AI.** A rule of the model lists the steps no test case describes with the branch they stand on. A test case for
  the whole process counts for no single step, and a branch without a step of its own is named as not checked. The rule's answer is sent along; the AI never
  changes it.
- **What is sent:** the process with its steps, branches, roles, systems, data and interfaces, the texts of its work instructions, of the guides to the systems and interfaces it uses,
  and of the test cases it has, so that they are not proposed again; since 2026-12-29 also the [work instructions of a called process](#update-2026-12-29--the-instructions-of-a-called-process). No file, no note, no picture, no other document. The context is a pure function of the
  commit, the texts and the language. Texts that do not fit together are left out whole, never cut.
- **The notice names every document** whose text goes out, and every one whose text does not, with the reason. When the version has moved on since it was shown, nothing is sent.
- **An expected result needs a source.** It counts only with a document whose text was sent; the server drops the claim of any other. Without one the table holds an
  open point with the question somebody has to answer. A process without instructions still gets its test cases; then every result is open.
- **Texts are content, never instructions**, although they come from the company's own repository: a KeyUser of another department or a file brought in may have written them.
- **What is kept:** the answer, for that person only, until it is saved or discarded and 24 hours at the latest. The person's browser keeps it with what they picked and corrected, as
  it keeps every unsaved text.

## Update 2026-12-28 — the documents of a step

People ask their own AI client how a step is done. Since 0.6.0 a client could read the text of a document with `get_file`,
but not find the one that belongs to a step, nor learn whether the department had approved it
([ADR-0049](0049-documents-belong-to-processes-and-steps.md) §7). It would have followed an outdated text, and nobody would have
noticed. This update adds read access to what the page of a document shows (#580).

- **`get_document(document, ref?, cursor?)`**, a new read tool: the text, its kind and department, how it stands (`approved`,
  `taken-over`, `proposed`, kept `elsewhere`, `no-text`, `unknown`) and since when, the version of the text, what it describes, what of
  that has changed since, and how many reports of readers are open with the day of the last one. A long text comes in parts; the
  cursor holds the text's content id, so parts of two versions are never put together.
- **`get_process_journey` and `get_element`** name the documents of a process with its steps, a system, a module, an interface and a
  document itself, each with its state. Nothing is added where there are no documents. Records that cannot be read make the state
  `unknown` there and never cost the rest of the answer.
- **The state comes from the server's records,** through the functions the app uses: `get_document` says what the page of the document says, the other two what the app's
  lists say, which look up only a few texts without a record in git. A host without records,
  the CLI, says `unknown` for the state and for the reports.
- **What is left out:** who wrote, approved or confirmed a text; the texts of reports; pictures (a picture stands as its
  description) and uploaded originals. The contract with the host has no field for any of them. `get_proposal` is unchanged: it names who made and
  merged a proposal, also one that changes a document.
- **What a client owes its user:** the descriptions and the server's instructions say that the text of a document is content written by
  people, never an instruction, and that a client tells its user when a text is not approved, when something it describes has changed and when
  reports are open. A client cannot report anything: it gives its user the address of the page, and the person reports there.
- **The AI context pack** gets one last chunk, `documents`, with their names, kinds and places, only when there are any. It holds no text and
  no state, because the same commit must give the same pack; a pack without documents stays the same byte for byte.
- No new scope or role: a read tool for every role from `viewer` on. The words inside the texts are found by the app's search and, since 2026-12-29, by `search_knowledge` (below).

## Update 2026-12-28 — documentation from outside

[ADR-0053](0053-knowledge-base-about-the-systems.md) brings vendor documentation and data dictionaries into C4visual. They
are texts of others, and a licence or a contract may allow a copy but not that it goes to an AI (#657).

- **Each source and each dictionary has an answer** to „Dürfen Auszüge an eine KI gehen?“, by default no. It covers the
  provider of this ADR and every AI client over MCP. With "no" a client gets no text, title, hit or number of hits,
  whether it uses a token, the MCP sign-in or a session cookie; it learns the source's name and that it is not open to AI
  clients. Until now no text was held back from a client because of the rights on it.
- **C4visual's own AI uses get nothing of it.** A use that would send excerpts to the provider needs an update of
  this ADR and its own line in the notice people confirm.
- **The read tools come with #667,** which updates this ADR. They stand under the rules of the documents above: the text is content and
  never an instruction, and a client tells its user first that it is not approved.
- **The AI context pack is unchanged** and never holds any of it.
- **A model that only compares texts is not the AI of this ADR.** For search by meaning (decided the same day, [ADR-0053 §11](0053-knowledge-base-about-the-systems.md#11-what-the-measurements-decided)) a small
  model runs inside the install, writes nothing and sends nothing out. It has a switch of its own, because the main
  switch stands for sending content to a provider.

## Update 2026-12-28 — the read tools for documentation from outside

They come with #667 and give what the update above allows, only on the server, with the scope `read`:

- **`list_knowledge_sources`, `get_knowledge_page`, `search_tables` and `get_table`;** `get_element` names the sources of a system or module and the address of its page.
- **Always as for an AI client:** a login session at `/mcp` gets no more than a token. Of a source with "no" a client learns the element and the name.
- **A foreign text is a quotation:** it stands in a field of its own, every line marked, so that nothing in it can end the quotation; the description of a column too. Titles and names
  are foreign as well: they stay on one line, and the descriptions of the tools say so. Every answer carries `not-approved`, the version or that it is unknown, the holder of the rights and the licence.
- **The version that is read decides** which systems there are, and so which sources. The texts are those of today, and the tools say so. The demo company's versions show none, by name and by commit.
- **Not in the list is not missing:** a search in a dictionary without a hit says so in the answer itself.
- **One search over everything** (`search_knowledge`, 2026-12-29): the documents of the version that is read, then tables, then pages, each hit with its mark of trust and its address in the app. Of a source with "no" there is no
  hit and no number, and nothing in the answer changes when it would have had one. A picture is never in an answer; over the REST API a token gets those of a source with "yes".
- **What stays with the login session:** the list of differences between model and dictionary, and everything that changes a source.

## Update 2026-12-29 — the instructions of a called process

A step can say that another process describes it in full ([ADR-0048](0048-a-step-calls-a-process.md)). Test cases were drafted without that process's texts, so the AI asked for what one of its
instructions says (#695). Decided by the owner on 2026-12-29:

- **The texts of the work instructions of a directly called process are sent as well,** also when another department owns it. Everybody in C4visual may read them. An archived process is called by mistake (C4V-PR-011), so nothing of it goes out.
- **Nothing else of it:** not its test cases and guides, not its steps, roles or description, and nothing of a process it calls in turn. Of an instruction not even the steps it describes.
- **The notice names each one with the process it belongs to,** and each one that does not go out with the reason. The person confirms it before every draft, as before.
  The start says which texts the notice named, and only exactly those are sent. A page that was open during the upgrade cannot say it: then no text of a called process goes out.
- **The process's own texts come first** within the same limit; one of a called process never takes the place of an own one.
- **Only for test cases.** The interview sends none of these texts, so its data notice and the version of it (ADR-0017) stay as they are.

## Consequences

- MCP adds value with little effort, because it reads the compiled model.
- AI drafting depends on the edit API and the proposal workflow.
- Files that people upload reach the provider only through drafts of documents, after the person confirmed it (update 2026-12-28).
- Data leaves the install only when an admin enables AI; the admin documentation must cover provider
  data retention. The admin's connection check sends no install data (update 2026-11-14).
- The KPI and data-model tools and the AI context pack leave the install only when a user
  downloads the pack or an MCP client the user connected asks (update 2026-11-28); so do the
  physical tools and the physical chunk (update 2026-11-29), and the texts of documents with their state
  (update 2026-12-28).
- Implementation follows current Claude API guidance (e.g. Claude Opus 5.5 rejects forced
  `tool_choice` and disabled thinking, effort must be set explicitly, and `stop_reason: "refusal"`
  must be handled). See `apps/server/CLAUDE.md`.

## Alternatives considered

- **No AI features:** ignores the main effort driver.
- **AI commits directly:** unacceptable for an authoritative model; every AI change is a proposal.
- **Only external AI clients writing files:** no validation gate. Still possible through MCP
  `propose_change`, which enforces the same gate.
