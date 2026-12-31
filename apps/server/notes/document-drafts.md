# Drafts of documents by the AI (#577, ADR-0013 update 2026-12-28)

Read before changing `ai/document-draft*.ts`, `ai/draft-runs.ts`, `ai/draft-files.ts`, `routes/document-drafts.ts` or the tables `document_drafts`,
`document_draft_files`, `document_draft_pictures` and `document_ai_texts`.

- **A draft is one person's.** `find` checks the author in every method; for everyone else, admins included, it does not exist. Login sessions
  only (`tokenScope: "none"`). Logs hold ids, sizes and reasons, never a file's name, the note or a text.
- **States:** `open` (files come and go) → `running` → `ready` or `failed`. One that failed can be started again; one that is ready is refused (`conflict`, #1041): whoever starts it does not know that it is there, since the page opens a ready draft, and it was paid for. That page then loads it. `start` checks everything that can be checked
  without the provider (switches and key, rights, `blockedBudget`), sets `running` and answers; the call runs on in the background, since it may
  take five minutes and a proxy would cut the request. `app.draftRuns.settled()` waits for it in tests. The server's close aborts it, and
  `endInterrupted` at startup marks what a former process left. One process per install.
- **`DraftRuns`** (`draft-runs.ts`) makes the call for a row and stores its end, also for the test cases of #578 (`use`): `begin` holds the limits (one running
  draft per person, three per install), `run` directly after it counts, calls and parses, `stop` ends the call of a draft that is gone. The provider tells the output only at the
  end, so `endedUsage` counts the whole input and more output than a model writes in that time; the rest of the reservation goes back.
- **Switched off** (the main or the drafts' switch, `ai-settings.ts`): `switchedOff` ends every running call, counted like a discarded one, and the drafts read as `disabled`. Reading and
  discarding the own drafts works without the switch; the page of the test cases does not show them then (`basis` needs the switch).
- **No row stays `running` without a call.** The end of a call is stored again a few times (`RETRIES_MS`). What reads as running without a call in this process (`isMade`) is
  interrupted by `begin`, by whoever reads it (`endLost`) and by the prune, always under `DRAFTS_LOCK`. So `run` has to follow `begin` at once, and
  `begin` refuses a draft whose former call is still storing its end.
- **Rights** are `authorizeChange` with `propose` on a path in the document's folder, at the opening, again at the start, and for each text that is marked.
- **Files** (`draft-files.ts`) are told by their content. A ZIP or an old Office file goes to the Word reader of the imports (`ImportReader.readWord`) and is
  kept as text and pictures only. A PDF is kept and sent as it is: here only a marker for encryption in its trailer and a missing end are found. Everything else
  the provider finds, at the count request: `files_refused`, which is no failure for the admin's page. Pages are never counted, so „too long“ is the token
  limit after the count (`budget`).
- **What is confirmed is what is sent:** the start names the commit whose text and process the notice was about, and the files and pictures it showed; another commit is refused, and `begin` compares the files in its transaction (`requireConfirmed`), after the row is
  `running`, since from there on nothing joins the draft or leaves it. Anything else is `conflict`: the page loads the draft again and asks anew.
- **What of the pictures is sent:** only those the person chose. Of another one neither the content nor the description goes out, nor the name of its picture file; the
  choice is stored with the start (`chosen`), so a second try begins with it. `draftPicturesSent` (`packages/api-contract`, the page asks it too) picks of the chosen ones: in
  their order, at most 50, within the provider's bytes and sides, smaller ones only when the request has more than 20 pictures and PDFs, and all files together
  within `sentBytes`. A chosen one beyond that can still be shown in the text.
- **The request** (`document-draft-request.ts`, pure): one text block per file with its name and text as JSON, its PDF or pictures behind it, the request
  itself last. Pictures have short names, `p1` for those of the files and `k1` for those of the present text, whose content is not sent. The facts come from
  `documentDraftContext` (`packages/context-pack`), the changes from `DocumentApprovals.approvalAt`.
- **The answer** (`documentDraftResult`): only chosen pictures and those of the present text keep an address, every other picture is taken out, also one with
  an address elsewhere. A file can make the AI write anything, so whatever reads the answer is linear in its length (`document-draft-answer.test.ts`). `OPEN_POINT` begins an open point; the web finds them by it.
  `addressedToAi` quotes what in the files speaks to an AI (#695), cut and counted, and is shown as text only. The AI finds it, because a PDF and a picture have no text here; its absence
  says nothing about a file, and no page may say so.
- **Each start is a draft of its own for the ledger** (a new accounting id), so a second try is not refused for what the first one used.
- **Saving is the normal save.** Before it the web sends `keepDraftPictures` (pictures into the store) and `markAiTexts` (key and text). The mark is
  the text's git content id with the document's key, so nothing in the write path knows of it. `aiTextsAmong` answers for `documentText` and
  `documentVersions`; a mark under a key that the version no longer has belongs to a renamed document of the same department. #578 uses the same route.
- **Gone after 24 hours at the latest:** a draft lives 23 hours, the prune runs every half hour and at startup.
- **Measurement:** `pnpm eval-drafts` (`ai/eval/draft-*.ts`) runs fictional cases once each. It costs money and needs the maintainer's approval; `--estimate`
  sends nothing. A changed instruction, schema or context is measured again. A revision fails for each sentence with a number it changes (`changedFigures`, as the page shows them) and for what it does not ask about (`asks`): both cases of #837 are kept so, with
  the two answers of the AI in `packages/markdown/test/revisions.ts`.

## Test cases (#578)

Read before changing `ai/test-case-draft*.ts` or `routes/test-case-drafts.ts`.

- **A row with `use: "test_cases"`:** `subject` is the process, `result` the version that was read (commit, steps, coverage, documents) with the cases. It is made by
  `DraftRuns`. One per person, process and version: one that failed gives way to a new start, proposals that wait do not (`conflict`), since they have cost tokens. Each use counts its own five open drafts, because a
  person can only discard what the page shows (`others` of `basis`). `DocumentDraftService` never sees these rows, nor the other way round.
- **`basis`** answers without sending: the rule's coverage, the documents with those left out, the limit that refuses, and the person's draft. `start` reads everything anew and refuses with
  `ref_changed` when the commit is not the one the notice was made of or `named` is not exactly what would be sent, and a process without steps with `invalid_edit`.
- **An upgrade can change what is sent of the same commit.** So the start carries `named`, the documents of the notice. A page from before leaves it out and gets the draft without the called processes (`ownOnly`): send
  nothing new without a field that says the page named it.
- **What is sent** is `testCaseContext` (`packages/context-pack`, [its note](../../../packages/context-pack/notes/test-cases.md)); the branches come from `ModelService.diagramBranches`, parsed in the
  compile pool. `<` is escaped in the JSON, so no text closes the tags around it.
- **The answer** (`checkTestCases`): a case without a step of the process or without a row is dropped, unknown steps and branches go. An expected result counts only with a document whose text was sent;
  with any other source its text is dropped and the row is open. Cases of which none can be used are `invalid_response`; an empty list is an answer.

Tests: `test-case-draft` (request and check), `test-case-drafts` (over HTTP with the scripted provider).

Tests: `document-drafts` (the whole way with the scripted provider), `document-draft-answer`, `draft-files`, `draft-measurement`, `ai-budget-draft`,
`packages/context-pack/test/document-draft`.
