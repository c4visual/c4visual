# Interview project briefing and focus ([ADR-0017](../../../docs/adr/0017-interview-assistant.md), updates 2026-11-16 and 2026-11-17)

The briefing, the inviter's focus, the plain notice and the explicit consent are described below.

- **Briefing store (`ai/briefing.ts`).** `interview_briefing_versions` (migration
  `0038_interview_briefing_focus`): one row per version, identity `version`, `actor_id` without a
  foreign key (a version outlives its admin, as an audit event does), `action`
  (`save`/`restore`/`reset`), `restored_from`, `briefing` (checked `octet_length <= 20000`) and
  `department_notes` (jsonb, department id → note; the wire uses org keys, sorted). The newest row
  is current; an empty table or an empty newest row is "no briefing". `writeInterviewBriefing`
  takes `lock table … in share row exclusive mode`, compares with the current row (a write that
  changes nothing records nothing, also a restore of the current content and a reset of nothing),
  inserts, deletes all but the newest `INTERVIEW_BRIEFING_VERSIONS_KEPT` (50) and records the
  `interview-briefing-change` audit event (`{ action, version, restoredFrom }`, kind
  `ai-settings`, never a text or a department) in the same transaction.
- **Routes (`routes/interview-briefing.ts`).** `GET/PUT/DELETE /api/v1/admin/ai/briefing`,
  `GET …/versions/:version`, `POST …/versions/:version/restore`: admin, `tokenScope: none`. The
  limits are the contract's (`UpdateInterviewBriefingRequest`: 20,000 UTF-8 bytes, notes 2,000
  bytes, at most 100 notes, no NUL, plain department ids). A public demo visitor is refused by
  `visitorMayCall` like every admin route. No route logs a text.
- **Focus.** `interviews.focus_areas` (text[], checked against `INTERVIEW_FOCUS_AREAS`) and
  `focus_note` (null or 1–500 characters), written only by `createInvitation` from
  `CreateInterviewInvitationRequest.focus` (a KeyUser's own interview has none, and an existing
  open interview keeps its focus). `focusOf(row)` returns the areas in contract order or `null`;
  `invitationOut` sends it as `focus` and never the raw columns. The review
  (`ai/interview-review.ts`) sends it for a canonical interview proposal.
- **Prompt (`ai/interview-prompt.ts`).** The fixed `SYSTEM` text defines how to use the
  "INTERVIEW CONTEXT" and each focus area; `interviewContextBlock` renders one fixed lead line and
  one `JSON.stringify` line (`projectBriefing`, `departmentNote`, `focus`), so a quote, newline or
  instruction in a text stays inside its JSON string. `interviewPromptPrefix(tools, context)`
  appends it as a second system block with its own `cache_control`, after the unchanged fixed
  block; without context the prefix has the fixed block only. Breakpoints: fixed system, context,
  the request's automatic tail (three of four).
- **When it is read.** `InterviewAgent` builds the prefix once, at the interview's first answer
  (`readBriefingForInterview(db, department)`, `focusOf(initial.interview)`); the prefix is stored
  in the provider history (`startInterviewHistory`), so later turns send the same bytes and a
  changed briefing reaches new interviews only. Its bytes count in `bounded()` (2,000,000) and in
  each token count (`runBudgetedCall` counts the frozen body, system included).
- **Notice.** `AI_DATA_NOTICE_FIELDS` gains `project-briefing`, `INTERVIEW_NOTICE_VERSION` is "3":
  a session that accepted version 2 is refused a turn (`notice_changed`) until it accepts again.
  The web asks for an explicit consent tick before `begin`; the server's `begin` still takes the
  version only.
- **Tests:** `test/interview-briefing-routes.test.ts` (versions, sorted notes, unchanged saves,
  history, restore, reset, pruning, limits, audit without text, admin and session only, the
  interview's read), `test/interview-briefing-prompt.test.ts` (prefix shape, fixed block unchanged,
  JSON, injection stays data, sizes), `test/interview-agent-briefing.test.ts` (the real SDK path:
  second system block, counted body, frozen prefix), `test/interview-invitations.test.ts` (focus
  validation and round trip), `test/interview-review.test.ts` (focus on the review). E2E:
  `apps/web/e2e/interview/briefing.spec.ts` against the stand-in provider.

## The focus „Kennzahlen und Berichte“ (ADR-0017, update 2026-11-28)

- **Area.** `kpis-and-reports` is appended to `INTERVIEW_FOCUS_AREAS`; migration
  `0039_interview_kpi_focus` replaces `interviews_focus_areas_check` with the seven areas (each new
  area needs one). The fixed `SYSTEM` text defines the area and adds the rules for KPIs, reports
  and fields: the department's own `addMeasure`/`addReport`/`setMeasureField`/`setReportField`,
  never a data link (it goes into a description, a caveat or an open point), another
  department's KPI only listed in a report's `measures`, fields per ADR-0041 only for the data the catalog summary
  lists and never type, key, unit, references, the leading system or structure.
- **Vocabulary in every interview.** The KPI and report operations and the key-user field
  operations are offered whatever the focus: a focus steers questions and grants nothing (the
  2026-11-17 rule), and one tool schema keeps the cached fixed prefix the same for every interview
  of the install. Running interviews keep their frozen prefix; the tools still accept the new
  operations (`packages/mcp/notes/internal-interview-draft-tools.md`).
- **Server checks (`ai/interview-draft-plan.ts`).** `scopedOperation` (also on the participant's
  manual draft route) lets a catalog operation through only as `keyUserFieldOperation` whose
  target `interviewFieldTarget` finds among the department's data on `baseCompiled` (a group or
  object it maintains, catalog transaction data its own steps write, its own local data); the
  planned catalog path is then authorized by `maintainedByOfPlan`'s field lists.
  `measure` and `report` are target fields, `measures` may name another department's KPI and
  `recipients` another department's role (`foreignDepartmentElement`).
- **What reaches the provider (`compiledDraftPreview`).** The catalog summary's `field` entries
  only of the department's data (`fieldHolderDepartments`); other departments' measures as
  `{ key, kind, name, aliases? }` (never a definition, target, data link, caveat, question or
  report); a foreign role an own report names as a recipient by key, kind and name, like a
  performer. `AI_DATA_NOTICE_FIELDS` gains `other-department-kpi-names` and
  `department-data-fields`, and `INTERVIEW_NOTICE_VERSION` is "4".
- **Tests:** `test/interview-agent-kpi-focus.test.ts` (a scripted provider on the real SDK path:
  the focus block, one answer's KPI, report and field operations accepted, what the opening
  request carries, the refusals outside ADR-0041 by the tools and by the manual draft route).

## Report recipients as the person names them (ADR-0017 update 2026-11-29)

- **Why.** In the live evaluation of 2026-11-29 every run of Geschäftsführung and
  Produktion got the recipients wrong: the golden's reports go to a role and to another
  department as a whole, and `scopedOperation` refused another department's key, so the
  assistant dropped it (Geschäftsführung) or wrote a role of that department (Produktion).
- **Prompt.** The fixed `SYSTEM` text's KPI paragraph: a report's recipients are whom the
  participant names, every one named; a named department is that department (`org:<id>`, this
  one or another listed in `currentDepartment.catalog`, only as a recipient), a named role or a
  person's function is that role, an outside party is a catalog actor; it asks once when a
  department and a role share the name. The focus area says "for whom (every recipient named)".
  The fixed block changes, so the prompt hash of every new interview changes. The SHA-256 of
  `SYSTEM` (UTF-8) goes from
  `8b385491d23fb4735ba9039c4b65ee2a40eccd01f682d641eba8b0c48f22770f` to
  `66645d9ff1306bb258e4561812d4c8d53da33d53723a9f5e3c940a691d3eca33`; the tool descriptions
  change too (`packages/mcp`). Running interviews keep their frozen prefix.
- **Server checks.** `foreignDepartmentElement(element, "department")` (a department declared in
  its own folder, its key its provenance's department) is admitted by `scopedOperation` only in
  `recipients`, on the agent's tools and the manual draft route alike.
- **What reaches the provider.** `compiledDraftPreview`'s catalog adds every other department as
  `{ key, kind, name }` (never its description, parent, sites, usages or properties), as it adds
  other departments' KPIs. `AI_DATA_NOTICE_FIELDS` gains `other-department-names`, and
  `INTERVIEW_NOTICE_VERSION` is "5".
- **Tests:** `test/interview-agent-kpi-focus.test.ts` (a report answer naming an own role and
  another department drafts both; the department reaches the provider by key, kind and name; the
  manual route refuses it as a performer), `test/interview-persona-runner.test.ts` (the scripted
  KPI-focus runs for Geschäftsführung and Produktion on a golden shaped like the muster company's
  score their report, recipients included, as the golden's),
  `test/interview-persona-literals.test.ts` (`muster-persona/6` names each recipient as the
  department or the role it is).

## KPI caveats only from what the person said

- **Why.** In the live evaluation rerun of 2026-11-29 Logistik run 1 drafted the KPI
  „Lagerbestand“ with the caveat „Woraus die Zahl berechnet wird, legt die IT fest.“: the
  persona's remark about who links the figure (data links stay Expert work, ADR-0017 update of
  2026-11-28) written into the model as a pitfall. The quality gates count it as an invented claim
  (`claims.measures.falsePositives`). The prompt invited it: what the participant says about how
  a figure is computed went "into its description or a caveat", without saying that only pitfalls are caveats.
- **Prompt.** The fixed `SYSTEM` text's KPI paragraph: caveats are the pitfalls of reading the
  KPI; a KPI's or a field's description, aliases, caveats and questions hold only what the
  participant said about it, never a note about the interview's own rules; that IT or an Expert
  decides what a figure is computed from or links it to data is no caveat and no description
  and is left out. How a figure is computed goes into its description, a caveat when it is a
  pitfall of reading it (a time window, an exclusion), or an open point. The draft tools' descriptions (`packages/mcp`) do not invite such notes
  and stay as they are. The SHA-256 of `SYSTEM` (UTF-8) goes from
  `66645d9ff1306bb258e4561812d4c8d53da33d53723a9f5e3c940a691d3eca33` to
  `b3cc2ce613717117b57c619262e1f606d738e3a0e42a0bb5e1f244cf08daa76e`. Running interviews keep
  their frozen prefix.
- **Tests:** `test/interview-agent-kpi-focus.test.ts` (Logistik's KPI answer, which names no
  pitfall and leaves the computation to IT, reaches a provider whose fixed block carries the rule;
  the drafted KPI has no caveat).

## A department's own KPI beside a similar one (ADR-0017 update 2026-11-29)

- **Why.** In the fourth live evaluation of 2026-11-29 (20 of 21 runs passed every
  automated gate) Vertrieb's second run did not record its KPI „Umsatz“ at all (runs 1 and 3
  did; `fidelity.measures.recall` 0). The catalog summary showed the Geschäftsführung's
  „Nettoumsatz“ with the alias „Umsatz“, and the prompt said to list another department's KPI
  "instead of drafting a duplicate" whenever the participant "means one of them": the assistant
  held back. Two departments' KPIs for the same thing are what the review should show
  (C4V-KPI-008, a warning), not hide. The maintainer's decision.
- **Prompt.** The fixed `SYSTEM` text's KPI paragraph: a KPI the participant names as this
  department's own is drafted in this department with the name the participant uses, also when
  another department's KPI has a similar name or alias; it is never left out and the other KPI
  never put in its place; the review flags similar KPIs afterwards. Only when the participant
  says they mean another department's KPI does the assistant list it in an own report's
  `measures`, never changing or copying it. Nothing new is sent, so the data notice stays at
  version 5. The SHA-256 of `SYSTEM` (UTF-8) goes from
  `b3cc2ce613717117b57c619262e1f606d738e3a0e42a0bb5e1f244cf08daa76e` to
  `8b0d273f93feaf4d0537110601bf09a86aaf16d7d7d2f2baf013de16e1756f18`. Running interviews keep
  their frozen prefix.
- **Tests:** `test/interview-agent-kpi-own.test.ts` (Vertrieb's persona answer „Wir führen die
  Kennzahl „Umsatz““ reaches a provider whose fixed block carries the rule while another
  department's `nettoumsatz`, also called „Umsatz“, is in the catalog summary as key, name and
  aliases; the drafted `umsatz` is the department's own, the other KPI stays a catalog entry, and
  the preview carries C4V-KPI-008 on `measure:umsatz`).

## Value streams and follow-up processes (ADR-0017 update 2026-12-06)

- **The focus `value-stream`** „Prozesskette und Übergaben“ is appended to
  `INTERVIEW_FOCUS_AREAS` (migration `0047_interview_value_stream_focus` widens
  `interviews_focus_areas_check`). The fixed block defines it: walk the department's processes
  along the value stream in its order, each one's stage, what starts it and what follows it, and
  every hand-off to or from another department.
- **The fixed block's rules** ("Value streams and hand-offs"): ask once per clear core process
  where it sits (naming the stages) and what starts and follows it; `setProcessStage` one stage per
  stream, never for a management or support process; `addFollowUp` an existing process of this
  department or another's from the catalog; never invent or change another department's process,
  a missing follow-up becomes an open point; what starts a process is drafted on that process when
  it is the department's own, else an open point; `declineHandOff` for "not a follow-up";
  without a value stream no stage question; outside the focus brief, one per process.
- **What is sent:** the value streams and stages in the catalog summary (catalog data), and other
  departments' processes as key, kind, name and `stages` (`compiledDraftPreview`), so the notice
  goes to version 6 (`value-streams`, `other-department-processes`). The SHA-256 of `SYSTEM`
  (UTF-8) goes from `8b0d273f93feaf4d0537110601bf09a86aaf16d7d7d2f2baf013de16e1756f18` to
  `8c4e80c6d69c083931272eb8175c366f335894c29f31a1e3503c275e53291800`. Running interviews keep
  their frozen prefix.
- **Tests:** `test/interview-agent-value-stream.test.ts` (the focus places a process and names
  another department's process as its follow-up; what the provider reads; a missing follow-up and
  another department's process refused, on the tools and the manual route),
  `test/interview-opening-notice.test.ts` (the opening sends the two new fields, the sentence on
  Begin names them).

## The process interview (ADR-0017 update 2026-12-12)

- **Context (`ai/interview-process-context.ts`).** `interviewProcessContext(compiled, process,
  department, locale)` builds the process in full from a compile: steps in the journey's order
  (`processJourney`, `sequenceOf`) with `lane` (the BPMN lane id), performer, system (the step's
  element as written), reads, writes, via and `manual`; the process's lanes; `unlinkedSteps` (no
  system, not manual), `unmappedTasks` (`bpmnCoverage`), `medienbrueche` (the journey's manual
  handovers); `stages`, `followUps`, `predecessors`, `declined`, `hints` (`processHandOffs`);
  `findings` (diagnostics targeting the process, and C4V-VS-004 naming it as the follow-up, worded
  by `renderDiagnostic` in the locale with names); `scorePoints` (#396's maturity score through
  `processScorePoints`, every loss of the process, also beyond the panel's `MAX_MATURITY_LOSSES`
  (#426)); `names` for every key in it. A process the compile lacks, one now declared by another
  department than the interview's, or an archived one is `{ key, found: false }` (#426): nothing
  of another department's process reaches the provider. Pure: the
  model functions on the main thread, no compiler runtime.
- **When it is read.** `InterviewAgent.processContext` at the first call, beside the briefing and
  the focus, from `compiledCommit(session.acceptedBaseCommit)` (`InterviewAgentOptions.compiledCommit`,
  `ModelService.compiledCommit` in `app.ts`), frozen in the prefix like them.
- **Prompt.** `interviewContextBlock` writes up to two parts into the one context block, each a
  lead line and one JSON line: `INTERVIEW CONTEXT` (people's texts) and `INTERVIEW PROCESS`
  (`PROCESS_LEAD`), so one cache marker covers both (still three of four breakpoints). The fixed
  `SYSTEM` text's "Process interview" paragraph: two passes, validate (steps in order, „Stimmt das
  so noch?“, corrections as operations; a drawn diagram's step change an open point `drawn_diagram`)
  then enrich (gaps most important first), the opening names the process and the passes, the focus
  is soft. The SHA-256 of `SYSTEM` (UTF-8) goes from
  `8c4e80c6d69c083931272eb8175c366f335894c29f31a1e3503c275e53291800` to
  `00a50eb4f446e9da20fbb0828b805c2a6500920e7b13976394121b9e86c05d88`. Running interviews keep
  their frozen prefix.
- **Notice.** `AI_DATA_NOTICE_FIELDS` gains `process-context`, `INTERVIEW_NOTICE_VERSION` is "7".
- **Review.** `ai/interview-review.ts` sends the interview's `process` (canonical proposals only)
  and adds it to the names of the initial commit; the web marks operations on other processes.
- **Tests:** `test/interview-process-context.test.ts` (order, lanes, gaps, hand-offs, findings,
  score points, a missing process), `test/interview-agent-process.test.ts` (scripted provider: the
  opening's process part and the fixed block's mode, a frozen prefix, no part for a department
  interview, the soft focus and a drawn diagram never rewritten), `test/interview-opening-notice.test.ts`
  (the process part counts as `process-context`), `test/interview-review.test.ts`.

## Notes along the org structure of `main` (ADR-0017 update 2026-12-12, #395)

- **Keys.** A note's key is any org key (`BriefingOrgKey`, `BriefingDepartmentKey` its alias):
  department, site, legal entity or company. The wire field stays `department`, the column
  `department_notes` (org id → text); stored notes stay valid. The server does not compare keys
  with `main` (a note on an element `main` dropped stays, the web lists it apart). No migration.
- **Inheritance (`inheritedOrgNotes` in `ai/briefing.ts`).** Pure, on a `CompanyModel`: the
  department's `partOf` ancestors from the top down (a cycle ends the walk), its `sites` in their
  written order, their legal entities (each once, in the sites' order), the company, its own note;
  each `{ origin, name, note }` with origin `parentDepartment`, `site`, `legalEntity`, `company`,
  `thisDepartment`, the text trimmed, blanks left out. Over `INTERVIEW_ORG_NOTES_MAX_BYTES`
  (8,000, UTF-8 of the texts) the farthest ancestors go first, then the company, the legal
  entities and the sites (the last first); the own note (at most 2,000 bytes) always stays.
  Without a model or when it lacks the department: the own note only, named by its id.
- **When it is read.** `readBriefingForInterview(db, department, model)`; `InterviewAgent` passes
  `orgModel(base)`: the compile of the session's `acceptedBaseCommit` (`compiledCommit`), shared
  with the process context in one promise; a failed compile gives `null` (own note only), so the
  briefing never fails an interview. Frozen in the prefix like before.
- **Prompt.** The context JSON's `departmentNote` becomes `orgNotes`. The fixed `SYSTEM` text's
  "Interview context" sentence names the list, its order and origins, and that a note on a unit
  above was written for every department below it; "a note" → "any note" in the no-quote rule.
  The SHA-256 of `SYSTEM` (UTF-8) goes from
  `00a50eb4f446e9da20fbb0828b805c2a6500920e7b13976394121b9e86c05d88` to
  `ffee2f6bf513477077cfbf2079066099f3dd55a7131084c07832e3faf2531b8b`. Running interviews keep
  their frozen prefix. The data notice names the project briefing already: its version stays 7.
- **Audit.** Unchanged: `interview-briefing-change` holds the action and the version, never a
  text or an org element.
- **Tests:** `test/interview-org-notes.test.ts` (order and origins over nested departments, three
  sites and two legal entities, blanks, no model, the cap's drop order, a cycle),
  `test/interview-agent-briefing.test.ts` (the company's and the own note reach the provider in
  order, another department's never), `test/interview-briefing-routes.test.ts` (site, legal
  entity and company keys accepted, other namespaces refused), `test/interview-briefing-prompt.test.ts`.
- **Concurrent saves (#428):** `updateInterviewBriefing` takes an optional `baseVersion`; inside
  the locked transaction a save that changes texts and was edited from another version than the
  current one is refused (409 `conflict`, reason `briefing_changed`), so a stale page never drops
  another admin's notes. Restoring and resetting name the version they replace in the same way (`?replaces=`, #1047). A site a department names twice is sent and counted once.

## Linked processes (#523)

- **Why.** The department excerpt carries a step's `calls` (spec 1.5, ADR-0048) and the catalog
  summary the called process, but the fixed block did not say what the link means, while it asks
  what follows each process.
- **Prompt.** The fixed `SYSTEM` text's "Linked processes" line: the called process runs inside the
  step, no follow-up is added or declined because of the link, the interview cannot set or remove
  it (`refuseCalledProcess`; `removeStep` is never used only to drop it), and the step is still
  asked for its system, performer and data, since a link hides no gap. The SHA-256 of `SYSTEM`
  (UTF-8) goes from `0d15878bae9823a159364eb18e336caafd74ecb27b959516841d855585d90f14` to
  `a3094b522052adaaed757de746ee30978fb8f4d3a1aef4584fb7fea84333bd48`. Running interviews keep their
  frozen prefix.
- **What is sent stays the same**, so the notice stays at version 7. `InterviewProcessStep` has no
  `calls`: the excerpt of the same request carries it, and the line says so. The line is 459
  characters in the cached fixed block, so the token limits stay.
- **Tests:** `test/interview-agent-value-stream.test.ts` (the opening request carries the link in the
  excerpt and the line in the fixed block).

## An interview from documents (#579, ADR-0017 update 2026-12-28)

- **What is stored where.** `interviews.documents` and `interview_pending_invitations.documents` (migration
  `0068_interview_documents`): the chosen `document:` keys, sorted, at most ten. `content.documents`
  (`InterviewReadDocument`): key, name and content id of each text the conversation reads, written with the first
  publication and never changed; also part of the frozen intent, so a recovery replays the same. The texts stand only in
  the provider history's prefix and go with it when the content is pruned.
- **`ai/interview-documents.ts`** says which documents may be chosen (`requireInterviewDocuments`, the reasons of
  `INTERVIEW_DOCUMENT_REFUSALS`; `interviewDocumentChoices` for the route `interviewDocumentChoices`) and reads the texts at
  the first call from the session's accepted base (`readInterviewDocuments`, through `ModelService.readBlobs` by content id).
  Sizes are those of the text as it is sent (`documentTextForInterview`: a picture as its description). A document that is
  gone, linked or without a text since the invitation is `found: false`, one that no longer fits `tooLong`: both are told.
  Before the interview begins `interviewParticipation` adds the `bytes` of each (`interviewDocumentSizes`), and the first
  `begin` may name fewer documents, never others: `interviews.documents` then holds those.
- **The switch.** `processDraftsEnabled` is checked in `createInvitation`, `createPendingInvitation` and in the session
  store's `available` (begin, resume, claim, every turn check); `assertLive` reads it with every event. The review path does not
  use `available`, so checking and sending work without it.
- **Prompt.** Only with documents: a second fixed block (`DOCUMENTS_SYSTEM`), the part `INTERVIEW DOCUMENTS` in the context
  block and `currentDepartment.documents` in the user message. Without them the request is what it was; the last test of
  `interview-agent-documents.test.ts` holds that.
- **The places (`ai/interview-document-links.ts`).** `setDocumentField` with `describes`, one per document, always the last
  operations of the intent. The interview's own places are kept apart in `content.documentPlaces`; the operation is made anew
  with every plan from them and the lines `main` has at that moment (`placesOperation`), so a line somebody else writes or
  removes meanwhile stays theirs, also a dead one (C4V-DOC-004). Only own places are dropped with their step or process. It
  plans once when all fit; a lost one costs two more. A confirmed intent (`singleTask`) is never rearranged: `addsOnly` refuses
  one that would take away a line of `main` or bring one back, and the replan of a resume settles it. `placeOf` maps an operation's place in the plan back to the one the caller counts.
- **Points of the kind `document`** (`INTERVIEW_DOCUMENT_POINTS`) are part of `openPoints` and so of the result hash: that is what
  asks for a new consent when a text changed on `main`. `step_gone` and `process_gone` stay until the document gets another
  place, the other two are made anew by each plan. Within a turn the tools answer `droppedLinks`.
- **Tests:** `interview-agent-documents.test.ts` (three texts to one proposal in both languages, the places, the refusals, a changed
  and a removed document, the marks after the merge, the switch), `interview-invitation-documents.test.ts` (the choice, its limits,
  an open interview, invitations), `interview-opening-notice.test.ts`; E2E `apps/web/e2e/interview/documents.spec.ts`.
