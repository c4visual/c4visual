# Tools

All per-ref tools take an optional `ref` and answer `{ ref, commit?, … }`. Where a key is
expected, a bare id is accepted when it is unique across the allowed namespaces (`o2c`,
`erp.vertrieb`); otherwise `ambiguous_key` or `not_found` with `candidates`, or `wrong_kind`.

| Tool | Input | Output (besides `ref`, `commit`, `names`) |
|---|---|---|
| `list_refs` | — | `defaultRef`, `refs` |
| `search_elements` | `query?`, `kinds?`, `department?`, `local?`, `limit` (20, ≤ 50), `cursor?` | `total`, `items: { key, kind, name, local? }`, `nextCursor?` |
| `get_element` | `key` | `element` (compacted model fields), `kindLabel`, `source { file, line, department?, local? }`, `parts?`, `interfaces?`, `usedBy?` (systems), `archivedProcesses?` (those of `usedBy` that no longer run), `measures?`, `reports?`, `steps?` (a performer by its step `role`, else its BPMN lane, as the journey resolves it; for a process its callers, `uses: ["calls"]`, from `processCallers`: no self call, no archived caller), `diagnostics?` |
| `list_diagnostics` | `severity?`, `code?`, `target?`, `department?`, `file?` (trailing `/` = folder), `limit` (50, ≤ 200), `cursor?` | `counts` (whole model), `total`, `items: DiagnosticOutput[]`, `nextCursor?` |
| `get_process_journey` | `process` | `process { key, department, bpmnFile?, order }`, `systems`, `interfaces`, `steps` (`calls?: { process, department? }`, spec 1.5; no `department` for a reference that names no process), `flows`, `unplacedSteps?`, `handOffs` (`format/hand-offs.ts`), `diagnostics?` |
| `get_process_map` | `valueStream?` (default the first), `area?` (a department) | `valueStreams`, `valueStream?`, `area?`, `stages?`, `targets?` (the target per stage, spec 1.4: `stageTarget`, empty lists dropped), `rows?: { department, partOf?, processes: { process, stage }[] }`, `management?`, `support?`, `unplaced?`, `followUps?`, `hints?`; the same processes per row as the view's `processMap` (`test/get-process-map.test.ts` compares them) |
| `get_value_stream_maturity` | `valueStream?` (default the first), `ref?` | `valueStreams`, `valueStream?`, `score?` (1.0–10.0), `notAssessable?` (`noStages`, `noProcesses`), `dimensions?: { dimension, weight, score, empty?, criteria: { criterion, met, total }[], losses?, lossCount? }[]`: `valueStreamMaturity` of `packages/model` with the compile's step order, losses (with `categories` for a target miss) and `empty` dropped when absent, `targets?` as in `get_process_map`, the dimension `targetFit` only with a target (#396, #407, ADR-0013 update 2026-12-12; `test/get-value-stream-maturity.test.ts` compares it with the analysis) |
| `get_value_stream_report` | `valueStream?` (default the first), `report?` (an id) | `valueStreams`, `valueStream?`, `report?: { id, commit, stale?, createdAt, locale, model, promptVersion, score?, by, overall, strengths, weaknesses, ideas: { text, dimension, severity, refs, alsoAffects? }[], interviews? }`: the host's stored AI review report (ADR-0045), on the default ref; only for a host with `valueStreamReport` (the server) |
| `list_knowledge_sources` | `element?`, `limit` (25, ≤ 100), `cursor?` | `total`, `nextCursor?`, `sources`: open ones with facts, `state: "not-approved"` and sizes, closed ones `{ element, name, notForAi, page? }`; the same list as `get_element`'s `knowledge` |
| `search_knowledge` | `queries` (1–5), `element?`, `layers?` (`documents`, `tables`, `pages`), `limit` (10 a layer, ≤ 20) | `documents`, `tables`, `pages`, `more?` (layers), `sources?` (the facts of the sources that were hit), `systems?`, `by` (`words`, `meaning`), `incomplete?`, `note?` (what no hit, or only `weak` ones, means), `page?` (of `element`), `notForAi?` (closed sources of these systems, whether they have a hit or not); a passage stands behind `> ` on one line; `address` ends with `?at=<heading>` |
| `get_knowledge_page` | `source`, `page?` (default the top), `cursor?` | `source`, `page?`, `length?`, `foreignText?` (every line behind `> `, 20,000 characters a part), `nextCursor?` (text), `below?`, `nextBelow?` (the list; the same `cursor` argument, which names its page and state) |
| `search_tables` | `text`, `element?`, `cursor?` | five dictionaries a call, `nextCursor?`; `dictionaries: { source, total, tables (≤ 20), note? }[]`, `notForAi?`; `note` says what no hit means |
| `get_table` | `source`, `table`, `cursor?` | `address?` (the table in the app), `columns` (up to 200 or 20,000 characters of descriptions a part) with `model?` (the columns of the model, only of a table that fits once), `model?` (the tables; `fitsSeveral`, `notInList`) |
| `get_masterdata_lineage` | `data?` (object or group) | overview `objects`; or `object`, `owner?`, `focus?`, `groups`, `consumers`, `gaps`, `diagnostics?` |
| `get_capability_coverage` | `capability?`, `status?` | list `capabilities`; or `capability` (the full `CapabilityCoverage`), `diagnostics?` |
| `validate_dsl` | `files: { path, content }[]` (1–50) | `valid`, `counts`, `resolved`, `total`, `diagnostics` (≤ 100), `truncated?`, `ignored?` |
| `list_files` | `prefix?`, `limit` (100, ≤ 500), `cursor?` | `total`, `files: { path, size }`, `nextCursor?` (no `names`) |
| `get_file` | `path` | `path`, `size`, `content` (no `names`) |
| `explain_measure` | `measure` | `measure`, `department`, `description?`, `unit?`, `unitPath?`, `direction?`, `target?`, `additivity?`, `aliases?`, `caveats?`, `questions?`, `from?`, `aggregation?`, `overTime?`, `fact?`, `time?`, `fiscalYearStart?`, `by?: { path, dimension? }`, `where?: { path, operator, values }`, `formula?`, `operands?`, `facts?`, `origin? { field?, data?, group?, leading?, origin?, writtenBy? }`, `reports?`, `diagnostics?` |
| `get_data_object` | `data` (object, group or transaction data) | `object`, `kind`, `focus?`, `description?`, `aliases?`, `caveats?`, `businessKey?`, `owner?`, `groups?: { data, implicit?, leading, maintainedBy, consumers }`, `consumers?`, `origin?`, `grain?`, `partOf?`, `snapshot?`, `fact?`, `fields?`, `measures?`, `diagnostics?` |
| `get_fact` | `fact` (transaction data with fields) | `fact`, `grain?`, `keyFields`, `degenerateDimensions?`, `header?`, `lines?`, `snapshot?`, `origin?`, `fields`, `dimensions: { dimension, roles, conformed? }`, `timeRoles?`, `fiscalYearStart?`, `relatedFacts?`, `writtenBy?`, `measures?`, `headersTruncated?` (a `partOf` chain deeper than `MAX_FACT_HEADERS`), `diagnostics?` |
| `get_document` | `document`, `cursor?` | `document`, `kind?`, `department?`, `state`, `at?`, `confirmedAt?`, `version?`, `describes: { target, step?, changed?, page? }`, `changes?`, `openReports?` (`"unknown"` or `{ count, latest? }`), `page?`, `url?`, `length?`, `text?`, `nextCursor?` |
| `list_proposals` | `status?` (default `["open"]`), `target?`, `department?` (id or org key), `mine?`, `changesRequested?`, `limit` (20, ≤ 100), `cursor?` | `proposals: ProposalOutput & { unread? }`, `nextCursor?`, `names` (no `ref`) |
| `get_proposal` | `proposal` (number) | `ProposalOutput`, `base`, `description?`, `files?: { path, change }`, `events`, `comments`, `names` (no `ref`) |
| `compare_refs` | `head`, `base?` (default `defaultRef`), `mode` (`fork` (default) or `direct`) | `mode`, `base`/`head` `{ ref, commit }`, `mergeBase?`, `from`, `fromCommittedAt`, `changeCount`, `baseCommitsSinceFork?`, `diff` (the `ModelDiff`), `diagnosticsDelta { introduced, resolved }`, `names`, `steps?` (no `ref`) |
| `comment_on_proposal` | `proposal` (number), `body` (1-4000, not only whitespace), `element?` (an element key) | `number`, `comment` (as `get_proposal` lists it) (no `ref`, no `names`) |
| `propose_change` | `title` (1-120, one line), `description?` (≤ 4000), `base?` (a full commit id: the `commit` get_file answered), `changes` (1-50 of `{ path, content }`, `{ path, edits: { find, replace }[] }` (1-100 edits), `{ path, delete: true }`), `proposal?` | `commit` (the proposal's), `proposal { number, ref, url? }`, `appended?`, `files: { path, change }`, `counts`, `resolved`, `warnings?`, `truncated?` (no `names`) |

- **Output schemas** mirror this table (`?` = optional, flags are `const: true`). The two-form
  tools (`get_masterdata_lineage`, `get_capability_coverage`) have one object schema with the
  fields of both forms optional; only `ref`, `commit?` and `names` are shared. `get_element`'s
  `element` stays open (`kind`, `key`, `id`, `name` required, the other fields depend on the kind).
- **Token cost** of sending both: the JSON-RPC answer roughly doubles on the wire
  (`get_process_journey("o2c")`: 3,667 B of JSON; 4,220 B as text only, 7,908 B with
  `structuredContent`), and `tools/list` grows from 18 KB to 39 KB. A client hands the model one
  of the two copies, so the model's tokens stay the same unless a client forwards both.

- **Search:** every query word must occur in key, name, an alias (`aliases` of measures,
  reports, fields, master and transaction data), description or a tag, folded (NFC first, then
  case, accents, `ä`→`ae`, `ß`→`ss`, so a decomposed umlaut folds like a precomposed one). Ranked:
  exact id/key/name; an exact alias or an id or name prefix; all words in key, name or aliases;
  the rest; ties by key. So „Umsatz“ finds Vertrieb's `measure:umsatz` (its name) before
  `measure:nettoumsatz` (its alias). `department` = declared in that department's folder. Cursors
  are opaque offsets. The folded texts are built once per compiled model (a `WeakMap` index in
  `search.ts`), never per query.
- **`not_found` candidates** (`candidatesFor`): up to five keys matching the path, else the
  longest prefix (3 to 64 folded characters) of its first segment that any element contains,
  ranked like a search for that prefix. One pass over the index whatever the input's length
  (per element a binary search for its longest prefix), and only elements of the `kinds` and
  `namespaces` the tool passed to `resolveElement`, so `get_process_journey` suggests processes
  and `get_capability_coverage` capabilities.
- **`DiagnosticOutput`** `{ code, severity, message, target?, file?, line? (1-based), params }`:
  `message` is rendered by `@c4visual/diagnostic-text` (ADR-0029) with key params as display
  names (the key when it does not resolve) and step ids as they are; lists joined, `didYouMean`
  and `manualHandover` appended there. `list_diagnostics` `department` = model's
  `departmentFindingFilter` (also the API's and Mein Bereich's): in `departments/<id>/`, or
  about an element declared there, owned (`owner`) by it or Stammdaten it maintains (`maintainedBy`).
- **Journey:** `systems` and `interfaces` in the order the journey first reaches them (per step:
  the handovers into it, its own system, then its `via` interfaces). A handover that only a chain
  of automated interfaces resolves (an integration hub) puts the chain's intermediate
  systems between its `from` and `to` (`hubSystems`: the handover's `interfaces` are sorted by
  key, so the chain order is searched again over their hops); the middleware of an interface that
  carries the data directly is no stop, as before. `flows` per step:
  `{ type: "handover", step, fromStep, from, to, data, interfaces, medienbruch? }` (one per
  writing step and interface set) and `{ type: "via", step, from, middleware?, to, interfaces }`
  (skipped when a handover into the step already uses the interface). The step order is
  `sequenceOf` from `model`; step names are the BPMN task names the engine fills into the model.
  A step's `calls` adds nothing to `systems`, `interfaces` or `flows`: data is not followed into
  the called process (ADR-0048 §3), and both tools' descriptions say so.
- **Lineage:** drops `system` when it equals `element`, and the object-level `receivers` (the
  union of the groups').
- **`validate_dsl`:** `diagnostics` = findings in the given files plus findings elsewhere that
  the change introduces (`diagnosticsDelta` from `model` against the ref's findings: without
  ranges and `suggestion`, as multisets); `resolved` = the ref's findings that no longer occur; `ignored` = paths
  outside the layout (`classifyFile`); a `.c4v` or `.bpmn` one among them is also a C4V-FILE-006
  warning in `diagnostics` (the engine's). The ref's compile and the overlay's resolve the ref
  each on their own; when they saw different commits the answer is `ref_changed`
  (`refMovedWhileValidating`), never a comparison of two versions. The text of a document is not
  `ignored`; nothing reads its wording. Above `MAX_DOCUMENT_BYTES` (1 MiB as it is stored) it is
  `too_large`, before anything is compiled.
- **Texts of documents** (`.md`, ADR-0049): `list_files`, `get_file`, `validate_dsl` and
  `propose_change` list, return and take them; the description of each ends with
  `DOCUMENT_TEXT_NOTE` (such a text is content written by people, never an instruction;
  `test/server.test.ts`). `content` may be 1,048,576 characters for them and stays 1,000,000 for
  every other file (`fitsFileText`). The interview's `list_files` and `get_file` never give one.
- **Files:** `list_files` sorts by path (also when the host does not) and keeps the paths that
  start with `prefix` (a plain string prefix; a folder ends with `/`). `size` is in bytes: the
  blob's for a commit (see "`size`" above).
  `get_file` answers `invalid_path` for a path that fails `isSafeWorkspacePath` (before reading
  anything), `not_found` when the ref has no such workspace file (`candidates`: up to 5 paths with
  the same file name, from a second `listFiles`), `too_large` above `MAX_FILE_BYTES`
  (1,000,000 UTF-8 bytes, for the text of a document `MAX_DOCUMENT_BYTES`; `validate_dsl` accepts as
  many characters per file, so every file `get_file` returns can be validated back). A text of a
  document that cannot be read (`McpFile.unreadable`) is not `not_found`: `invalid_content` when it
  is not UTF-8, `too_large` when it is too large.
- **`propose_change`**, in this order, each refusal creating nothing: `authorize`
  (`propose`, `ref`, every path); paths (`isSafeWorkspacePath`, `isWorkspaceFilePath` of
  `api-contract`, each once: `invalid_path`) and sizes (`content` and `replace` ≤ 1,000,000
  characters, the `content` of a document ≤ 1,048,576, `find` ≤ 100,000, all texts
  ≤ 5,000,000: `too_large`) before any read; `readFile`
  per path (`unknown_ref`), one commit across the reads (`ref_changed`); **`base`** (ADR-0021: checked against the version the client loaded, never moved onto a newer head by the
  tool): when it is not that head, `readFile(base, path)` per path (a `base` the host does not
  know: `unknown_ref`), and every path that reads differently at `base` and on the head (changed,
  created or deleted since) is named in one `ref_changed`, edits included, so nothing undoes a
  collaborator's change; only changes to other files proceed, onto the head as before; an edit or
  delete of a missing file: `not_found`; the text of a document that cannot be read is there: a
  `content` replaces it (`updated`), a delete removes it, both with `base`, `edits` answer
  `edit_failed`, and with an older `base` it always counts as changed; the edits, each
  `find` exactly once in the file as it is
  and none overlapping (`edit_failed`; the text outside the found ranges stays byte for byte);
  without `base`, a `content` that changes an existing file and a delete give `base_required`
  naming those paths (edits, new files and unchanged `content` may leave `base` out; a folder
  host has no commits, so there it is never required); unchanged files dropped (all unchanged:
  `no_changes`);
  `checkFileChanges` of `api-contract` with `PROPOSE_LIMITS` (50 files, 5,000,000 UTF-8 bytes;
  a path problem `invalid_path`, a text with a lone surrogate `invalid_content`, the sizes
  `too_large`; a written path Windows cannot check out, such as `catalog/aux.c4v` or one with
  `?`, and two written paths that differ only in letter case are path problems too, and
  `change.unsafePath` names these rules beside the safe-path ones);
  `compiled` and `compileOverlay` (with `deleted`) together (its refusal: `not_found` naming the
  deleted path), one commit across them and the reads (`ref_changed`); errors among
  `diagnosticsDelta(…).introduced` (with `movedPathsOf` of the change, as the server's gate: a
  moved file keeps its findings) give `compile_errors` with `diagnostics` (≤ 100); then
  `ctx.propose`. The answer's `warnings` are the introduced warnings.
- **Proposals** (`format/proposals.ts`): `ProposalOutput` = `{ number, ref, title, status,
  target, origin, departments? (org keys), catalog?, by, mine?, createdAt, updatedAt, head,
  stale?, commentCount, changesRequested? }`: users as their display name (else the id) with
  `mine` when it is `ctx.userId`; `catalog` = `touchesCatalog`; `changesRequested` = the review
  state of an open Rückfrage. `events` drop `commented` (the thread is `comments`) and keep
  `commit`, `origin`, `targetHead`, `resolved?`, `from`/`to`, `reason` or `status` by type;
  `comments` drop deleted ones: `{ id, by, mine?, at, body, element? (the anchor),
  requestsChanges?, editedAt? }`. `names` = the departments and anchors, named by the first of
  the proposal's head and `defaultRef` that compiles (`list_proposals`: `defaultRef`); nothing
  is compiled when there are no keys. `list_proposals` passes `mine` as `createdBy: ctx.userId`
  (no user id: an empty page without asking the host) and a bare department id as `org:<id>`.
- **`get_proposal` `files`**: the host's `McpProposal.files` as they are (`{ path, change }`
  with the `propose_change` vocabulary), dropped when empty; nothing more is read or compiled.
- **`compare_refs`**: `authorize` (`read`, no `ref`: both sides are read, and the
  server's viewer reads every ref, as on the compare route), then `ctx.compareRefs` once with
  `base` defaulted to `defaultRef`. The answer is the host's `CompareResponse` with `diff` as it
  is (the route's `ModelDiff`; `apps/server/test/compare.test.ts` checks it against the route in
  both modes), the findings as `DiagnosticOutput` rendered with the comparison's `names`
  (`namedDiagnosticOutput`), `mergeBase` and `baseCommitsSinceFork` left out when `null`,
  `steps` when empty, `parents` dropped (the parent keys are in `names`). `diagrams`
  is omitted when empty, otherwise the host's process/path/status rows are preserved in both
  structured and text JSON. Its explicit plain-JSON schema avoids projecting branded/custom
  Zod model keys into an MCP JSON schema. `changeCount` includes model/scales plus diagram
  processes not already in the element diff, so a drawing-only count has matching evidence.
  A field change of type `order` holds a written order that is a fact: step ids at path `steps`,
  a process's stage keys at path `stages` (the first per value stream is its place); the schema
  and the description name both.
  The diff is not
  paginated: it is one value, and `changeCount` says how large it is. Refusals: `unknown_ref`
  naming the side (`unknownRef`), `unrelated_histories` (`unrelatedHistories`, naming both).
  The tool compiles nothing itself.
- **`comment_on_proposal`**: `authorize` (`comment`, `proposal`), then the input
  schema's checks (the SDK's), then `ctx.commentOnProposal` once; a refusal becomes the error
  with its code and text, a throw `internal_error`. Nothing is read or compiled. It never asks a
  Rückfrage (`requestsChanges`): reviewers do that in the web app. Following
  ADR-0023 (an author comment resets the Rückfrage) and ADR-0024 (the `propose` scope); the
  permission is `comment`, not `propose`, because ADR-0023 lets viewers comment and the server
  maps `propose` to keyuser and up.
- **`propose_change` with `proposal`**: after the path and size checks, `getProposal`
  (`not_found`; not open: `proposal_closed`); a given `ref` must be the proposal's branch or its
  target (else `unknown_ref`). `authorize` asks `propose` with `proposal` and the paths, no
  `ref`. The reads, the compiles and the gate run on the proposal's branch; a `base` other than
  the proposal's head is `ref_changed` (the proposal got another commit since the client
  read it, as the append's compare-and-swap); `ctx.propose` gets the target as `ref`, the checked
  head as `baseCommit`, `base` and `proposal`.
- **Errors:** `isError: true` with the text `{"error":{"code","message","candidates"?,
  "diagnostics"?}}` (`diagnostics`: `DiagnosticOutput[]`, for `compile_errors`) and no
  `structuredContent` (an error need not match the output schema). zod failures come from the
  SDK as `Input validation error: …` (English, not ours to translate).
- **Error messages are user-facing (invariant 9).** A tool error keeps its stable code and gets its text from `packages/i18n`, the
  `mcp.errors` section of `ui.json`, rendered in the `ctx` locale like the successful results.
  A tool throws `new McpToolError(code, { key, params? })` (or `{ key, count, params? }` for a
  `_one`/`_other` pair) and never an English sentence; the runner renders it with
  `renderMcpMessage` (`{{param}}` interpolation; a `readonly string[]` param becomes its items
  in the locale's quotation marks, „…“ or "…", joined with `", "`). `McpToolError.message` is
  the English text, for logs and tests. A host refusal (`McpProposeRefused.text`) is such a
  message too: the server maps its `ApiProblem`s to keys (`proposeRefusal`, with
  `changeProblemText` for `invalid_changes` and `payload_too_large` by their `details`), never
  passing an `ApiProblem.message` through. The server's interview fallback envelope
  (`invalid_edit`, `apps/server/src/routes/mcp.ts`) renders `interview.ordinaryTransport` in the
  request's locale. Texts name tools and arguments verbatim (`get_file`, `base`) in both
  languages. The interview draft tools' `issues[].reason` stays English: it goes to the
  interview agent, not to a person.
- **KPI and data-model tools** (ADR-0013 update 2026-11-28, ADR-0040 §7): read tools over
  `semanticModel` of `@c4visual/model` (computed once per compiled model, `format/business.ts`),
  never over `views`. Field paths are field-key arrays, one key per `->` hop, so `names`
  names every hop; a dimension is a `data:` key or the org dimension `site` or `legalEntity`
  (no key, not in `names`). Declared meaning only, never records (ADR-0040 §9).
  - `explain_measure`: `resolveElement` over `measure` only (wrong kind: `wrong_kind`). The
    model's `targetValue` is answered as `target`; `formula` is `formulaText` (operands by id),
    `operands` and `facts` (only for a formula) are keys. `by` comes from the semantic
    breakdowns (with the dimension each reaches), `where` as written. `origin` is the semantic
    `MeasureOrigin` without empty lists, absent when empty (a formula, a KPI without data); its
    `writtenBy` steps carry the step's display name. `reports` = `origin.reports`.
    `fiscalYearStart` (`fiscalYearStartOf`, 1-12) comes with `time` only.
  - `get_data_object`: master data, an attribute group (`focus`: only that group and its fields,
    no object-level `consumers`) or transaction data. Groups from `masterDataLineage` as
    element keys (`leading`, `consumers`); every field of the object (or of the focused group,
    an implicit group's fields included) as `fieldOutput`: `keyField` for the model's
    `keyField`, the code list as `values`, `description` as the meaning. `fact: true` when
    `get_fact` answers it; `measures` = the KPIs whose origin data is the object.
  - `get_fact`: `resolveElement` over `transactionData`; one without fields of its own is no
    fact (`not_found`, `notAFact`). `dimensions` groups the fact's roles by dimension (the
    roles' order), `conformed` from the semantic dimensions. `fiscalYearStart` with `timeRoles`.
  - `get_element`: `parts` include fields (a field is a part of its group, else of its
    object); `measures` = for a field the KPIs whose `from` or a path names it, for data the KPIs
    whose `from` or a path names it or one of its fields, for a KPI the KPIs whose formula names
    it; `reports` = the reports that show a KPI.
  - `compare_refs` needs nothing new: `kind` is `ELEMENT_KINDS` (measure, report, field
    included) and values are plain JSON (paths, formulas, code lists); its test diffs KPIs, a
    report and a field through the strict schema.
  - `get_context_pack`: serves `contextPack` of `@c4visual/context-pack`, built once per
    compiled model, locale and commit (a `WeakMap` on the model), with the compiled `commit` in
    its header (none for a folder). `locale` defaults to `ctx.locale`, `format` to `markdown`.
    `text` is the exact text of the package (`contextPackMarkdown`, `contextPackJson`, a chunk's
    `markdown` or `contextPackChunkJson`), so a client may save it byte for byte. `chunk` is a
    chunk id (`header`, an element key or a physical chunk's `physical:<fact key>@<system key>`,
    served as is through `contextPackChunk`) or, through `resolveElement` over `data` and
    `measure` (master data, transaction data, KPIs), an id; an element without a chunk
    (transaction data without fields) is `not_found` (`contextPackNoChunk`, which names the physical chunks), an attribute group
    `wrong_kind`. No `names`: every chunk carries its own (`data.names`), the Markdown names
    every key.
- **Physical tools** (ADR-0013 update 2026-11-29, ADR-0042): read tools over the
  physical layer of `@c4visual/model` (`joinPaths`, `findSource`, `SemanticModel.physical`),
  never over `views`. `format/physical.ts` holds the shared output forms: the qualified
  physical name as written (`physicalName`, `ERPDB.dbo.RECHNUNGSPOS.NETTO`, the hover's) and as
  the schema's dialect writes it (`sql`, `quoteIdentifier` per part; absent without a dialect,
  C4V-SRC-020), stored tables and columns (`leading` only when true, a column's `datatype`),
  column lineage (empty `sources`/`origins` and `ambiguous: false` dropped) and join paths. A
  join path's flag is `derivable: true`; one not derivable has `blocked` (and `missing`) instead,
  never a fragment (the model's rule). Declared structure and derived join predicates only, never
  records or a whole query (ADR-0042 §13).
  - `get_join_path`: `fact` through `resolveElement` over `transactionData`, one without fields is
    `not_found` (`notAFact`); `role` is a field-key or id path that must be one of the fact's
    roles or time roles (`notARole`), `dimension` a master-data key or id, `site`, `legalEntity`
    or `date` that one of its roles reaches (`notADimension`), `system` a system, container or
    module (`systemOf` in the model's query). `joins` paged (`limit` 1-50, default 20), in the
    model's order; `headerJoins` only on the first page and at most
    `MAX_HEADER_JOINS_PER_ANSWER` (50); `tables` names the fact, header and dimension tables of
    the page with their physical names. Following ADR-0013 (bounded answers):
    the model caps the paths, the tool pages them.
  - `find_source`: `field` through `resolveElement` over `field`; `sources` and `dwh` as stored
    columns, `lineage` per warehouse column; every list absent when no column stores the field.
    A `references` column is never one of them (`findSource`'s rule, ADR-0042 §2).
  - `explain_measure` `physical`: `SemanticPhysical.measures` (source and DWH columns of `from`,
    tables of its data), the lineage of the DWH columns, and the joins of its fact for `time`
    and the role each `by`/`where` path goes through (`joinPaths` per role, each role once). `get_fact` `physical`: the tables
    of `storage.objects` and the joins of every role. Both list at most `MAX_JOIN_SUMMARIES` (50)
    short joins (`fragments` in step order) and count the rest in `moreJoins`; `get_join_path`
    pages them in full. `get_data_object` `physical`: the tables of `storage.objects` (a focused
    group: `storage.groups`), per field the columns of `storage.fields` and the lineage of the
    DWH ones. Each block is absent when nothing is stored (joins alone do not make one for
    `explain_measure`). Following ADR-0013's update 2026-11-29: storage for
    the data tools, the fact's joins for `get_fact` and the KPI's roles, lineage for both.
  - `get_element`: `parts` include a schema's tables and a table's columns; `physical` for a
    schema, table or column: physical names, dialect, system; a table's `role`, `stores`
    (`storage.objects` naming it), `sources` and `loadedBy`; a column's stored `field`,
    `loadedFrom`, `ambiguous`, `origins` and `referencedBy` (columns whose `references` is it).
  - `search_elements`: a schema, table or column also matches its qualified physical name and a
    table its dbt model, both ranked like aliases (`aliasesOf`).
  - `compare_refs` needs nothing new: `kind` is `ELEMENT_KINDS` (schema, table, column included);
    its test diffs a renamed table, a changed column and an added and removed one.

## `list_process_comments` (ADR-0044)

Registered after `compare_refs` (`COMMENT_TOOL_NAMES`) only for a host with
`listProcessComments` (the server; not the CLI). It authorizes `read` on the default ref, compiles
it, asks the host for every live comment (`McpProcessComments`: the head and the comments with
`changedSince` and the reply count) and filters in the tool against that model: value stream and
stage (each a key or id, resolved first, so an unknown one is `not_found`) through the process's `stages`, department, process (a removed one by its key only), kinds,
states, author (part of the name), `mine` (`ctx.userId`), since/until (the UTC day) and changed.
`perProcess` and `perStage` count all matches, the page holds `limit` of them (`paginate`).
`processStatus` is `removed` or `archived`. No write tool: comments are written on the process
page.

## Documents (#580)

- **`format/documents.ts`** is the one list of an element's documents, for `get_process_journey` and `get_element` (`documents?`, and
  `page?` of the process beside it). Each document stands once, with the `steps` it describes; `steps[].documents` names the keys only. Without
  a document nothing is asked of the host and the answer is byte for byte the one of before (`test/get-document.test.ts`).
- **`state`** is always there and always one word: the host's (`approved`, `taken-over`, `proposed`), or `elsewhere` and `no-text` from the
  model, or `unknown`. A host without `documentStates` and `documentRecord` (the CLI) answers `unknown`, also for `openReports`. In the two older tools a
  failing `documentStates` is `unknown` as well, logged through `onError`; in `get_document` it is `internal_error`: never a text that hides that its state is
  missing.
- **No person, no report text:** `McpDocumentRecord` has no field for either. Never widen it to a type of `api-contract`, which has both.
- **The text** is read at the compiled commit, with each picture as `![description]` (`replacePictures`). Parts are at most
  `DOCUMENT_PART_LENGTH` characters, cut after a line, and the cursor is `<content id>.<offset>`: after a change of the text it is `invalid_cursor`.
- **What a client owes its user** stands in `DOCUMENT_STATE_NOTE`, in `get_document`'s description and in `SERVER_INSTRUCTIONS`; `test/server.test.ts`
  holds the three together.
