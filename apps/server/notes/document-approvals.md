# Documents: versions, approvals and facts (ADR-0049 §7)

`documents/` and `routes/documents.ts`: the text of one document in any version, the versions of that text, who
stands behind each, and what it rests on.

**Where what is** (#628). The rules are pure modules with tests on rows and graphs written by hand, the rest reads and stores for them:

| File | What | Its tests |
|---|---|---|
| `history.ts` | `RefHistory`: what a version contains, the ref's own line, later and earlier names. Pure | `document-history` |
| `update-records.ts` | `recordsOfUpdate`: what one update records. Pure | `document-update-records` |
| `standing.ts` | `standingOf`: how a text stands. Pure | `document-standing-rules` |
| `whose-word.ts` | Whose word approves. Pure | `document-whose-word` |
| `histories.ts` | Reads a `RefHistory` from git and the database, and keeps the last ones | `document-versions` |
| `pushed-merges.ts` | Where a ref stood before merges made outside the app: writes and reads `pushed_merges` | `document-pushed-merges` |
| `document-walk.ts` | The commits that changed a document; its limits (`WalkLimits`) are options | `document-walk` |
| `text-records.ts` | `TextRecordStore`, the one writer of `document_approvals`, `document_facts` and `document_confirmations`; it says itself when something told before is old | `document-approvals` |
| `commit-records.ts`, `approval-sweep.ts` | What commits alone tell, and the sweep that stores it | `document-commit-records` |
| `other-branch.ts`, `printed-codes.ts` | The same document on another branch; what a printed code opens | `document-printed-codes`, `document-approvals-in-proposals` |
| `approvals.ts` | `DocumentApprovals`: takes the updates in and answers the pages | `document-approvals`, `document-standing-cases` |

**One tap for every channel.** `approvedAudit` wraps the audit port, as `mirroredAudit` does for the mirror: each
update of `main` or a scenario reaches it once, after its compare-and-swap, with the actor, the old and the new
commit. A new channel is covered as soon as it records its `ref-update`. It is awaited, so a read after a save
sees the record, and it never fails the write (`document approvals not recorded`). What failed is tried again after `RETRY_AFTER_MS`, and
at once when the server stops, since the commit alone does not say that a KeyUser approved the text; a version that cannot be read is not.

**What one update records** (`recordsOfUpdate`), by comparing the two compiled versions:

- a new document or a changed text: one approval with the facts of all its `describes` lines;
- the same text with a new `describes` line: that line's facts only (`added`), the approval stays;
- nothing for a rename or a move the app recorded, and nothing for what a merge or a second branch brings along:
  a record whose commit the new head contains and the old one did not. No write replaces another write's record.

**Whose word approves** (`whose-word.ts`, #627) is one function, `speaksForOwner`: the KeyUser role for the owning department at that
moment (`loadAuthContext`), or Expert for a document of the catalog. The callers differ only in `counts`: the record of a write takes a
login session or a git push (`givesWord`), never an API token over REST, and no merge repaired after a crash
(`RefUpdateEvent.recovered`); a confirmation takes a session. `approvesOf` tells clients the same beforehand (`approval.approves` of a
proposal), so the web shows it and works nothing out.

Each step's `changed` says whether the version before had it with other facts (`sameFacts`: elements by key, so a new
display name of a system is no change).

**The writer** (`writersOf`, ADR-0051): who wrote the text last before it was let in, beside who let it in. The author of the commit
that changed the file, followed through the merges that only brought it (a proposal's, a refresh's, a scenario's). One `git log`
when a single commit changed all new texts, else one each, at most `MAX_WRITER_LOOKUPS`, since the write waits. `null` for a text that was
there before, for older records and for those made from the commit alone.

**Keys are stored as they were** and never rewritten, since a scenario may still have the old key. Rows are found
by the content id, then checked: the version must contain their commit, and the key, taken through the renames
between that commit and the version, must be the document's (`RefHistory.laterKeys`). So a document that later takes
a renamed one's old key inherits nothing.

**`RefHistory`** (`history.ts`, read by `histories.ts`) holds a head's whole commit graph, read once (`git rev-list --parents`) and the renames
and moves of the app's own commits. `main`'s stays in memory, with those of the last eight other heads somebody opened (`at`). Background
work (the sweep, the list of what waits, the reports of readers) reads with `aside`, which keeps four of its own and pushes nothing out.
Every recorded update of `main` or a scenario with documents reads the history of its new head once, about 7 ms for each 1000 commits (#626). A rename that follows a commit is certain. A
name a later rename gives to another element ends for the one that bore it, unless it was still there (a mapped `local`). One on another
side of a merge is about the same element when the version both sides left from had that name (`Graph.existed`, read
on demand by `settle`); the old name stays possible, since a conflict may have been decided for it, and then the
text decides. After conflicting renames on both sides and a further one a name may stay unknown: the text then
counts as taken over, never as approved.

**The ref's own line** (`Graph.lineParent`) is the first parent, but at a merge made outside the app the side on which the
ref stood before the update that brought the merge in (`pushed_merges`), else the only side with commits of the app (by trailer) or a recorded write.
So a pushed `git pull` loses none of main's versions. Where nothing tells (an adopted repository), `otherSide` follows
the parent the text came from as it is, and `complete` is false when a side with a text of its own is left out.

**`pushed_merges`** (#650) holds the updates of `main` and the scenarios that brought a merge without the app's trailer, with a push or with a proposal
whose branch was pushed: the commit the ref moved to and the one it stood on. It outlives the audit log (`C4V_AUDIT_RETENTION_DAYS`), so
it says neither who nor when, and nothing else may be added to it. `refUpdated` writes it before a history of the new head is read, also
where there is no document yet. Of two rows that contain a merge the first counts. So `coverUnrecordedMerges` closes at every start what is there
without a row (an adopted repository, a crash): a row without `stood_on`, or a later push that brings such a merge to another
branch would be taken for the one that made it. Migration 0065 took over every update of the audit log, since SQL cannot see the merges.

**`documentChanges`** walks that line from two `git log`s, the text's file and the declaring file. `DocumentReader`
reads a page of versions with two git processes and compiles the declaring file alone; the last 1000 texts of such
files stay compiled. After a version that cannot be read (broken syntax, not UTF-8) the last readable one before it
is taken, never the document's beginning. `complete` is also false when the document was there before under a name
no recorded rename leads to (`cameFromElsewhere`), or the history is longer than what is read. A listed version is judged
at the newest version its text stood in, since a push's record lies on the pushed head.

**A version's key** (`DocumentVersion.document`) is the one it had then, so that its text can be read at its commit after a rename.

**From the commit alone.** A text without a record (a crash, an adopted or restored repository, a demo ref) is
`taken-over` by the commit's author, by name only when the email is one person's here. A read answers it at once;
the sweep stores it, at startup and hourly, for every head of `main`, the scenarios, the snapshots and the demo refs,
never for a commit only a proposal holds. The hourly one leaves out a head it has finished within the last day, as long as nothing was stored since about it or
about any text (`TextRecordStore.at`); what an update of another branch stored can count there too, hence the day. The one at startup looks at all. A sweep judges heads it saw 30 seconds ago, so it never overtakes the
record of a write; should both meet, the write's record replaces the other. A workspace without `.md` files costs
one `ls-tree` per head. One head or document that fails is logged and costs the others nothing.

**A printed code** (`locateDocument`, route `documentLink`) holds a key and maybe a scenario. A key of `main` is looked up there, else
what the app renamed it to since (`keysSince`). A key of a scenario means the scenario's document, and `main`'s is its
counterpart through the version both left from (`across`): while a scenario is open one key can stand for two
documents. An archived scenario opens nothing, but its renames still lead to `main`.

**How a text stands** (`standing.ts`, #571) is one pure function, `standingOf`, for the page (`approvalAt`) and for all texts of a
version (`statesAt`). It takes the stored records, the compiled version and the names (`VersionNames`: a `RefHistory`, or
`namesInProposal` for a proposal as it will be once merged). Of all words that count, approvals and confirmations, the
first in the order of their weight whose facts match the present ones wins; without one the weightiest, and
`documentChanges` (`@c4visual/model`) tells the difference. A line is compared with the facts of its attachment when that came
after the word; of two attachments beside each other the one that fits. Lines the document has no longer count only while nothing
recorded that it gave them up and only for a step that is gone. Rows of `document_facts` with a `line` say so and hold no facts:
`given-up`, which `recordsOfUpdate` writes at every update that leaves a former line without one, also when the text came with a merge, and
`kept`, which ends such a row when a merge brought it for a line the document names still. What was given up before that was recorded
(0.6.0, a push nobody saw, an adopted repository) `sweepGivenUp` looks up in the history after each sweep, only for a text that names a step as
gone it does not describe. `asPresent` leaves one name of several: the likeliest the version has.

**`statesAt` says what the page says** (`test/document-standing-cases.test.ts` compares them). It reads no older version but where
`settle` asks for the one two branches left from, and for at most `UNRECORDED_MAX` texts (`unrecordedMax` in tests) without a record. The states are kept in
memory by head, target and `revision`: every ref update and every stored record raises it (`TextRecordStore.changed`).

**What the list does not know yet it says** (`unsure`, #823). Right after a repository was adopted hundreds of texts have no record, and the list looks up `UNRECORDED_MAX` of them only. The others carry `unsure` until the sweep was there:
`ApprovalSweep.isAhead` asks whether it has gone through the head, for a version of its own through all shared ones, and puts it into the line when nobody has. After that nothing is a guess: a text without a record in a version only a proposal holds was let in by nobody.
All versions asked for until a sweep begins go into one, and none that waits or was looked at goes in twice. A head whose write is still being recorded (`recording`) is left alone: the sweep would store less than the write knows. A version that failed stays unsure and is tried again after 1, 5 and
15 minutes, then it counts as looked at, or its lists would wait for ever. The states are kept in memory, so an unsure answer that is kept asks `isAhead` again whenever somebody reads it (`askAgain`, #904), without looking anything up anew. `goesOn` spares the head of a save the way through the sweep. During a long sweep what is told is made anew every `TELL_AFTER_MS`, since each time costs up to 20 walks. An answer during which the sweep came to its end is unsure as
well: what it read is old. How long it takes was measured with 500 texts and 5,000 commits (#940): 34 s on Linux with four processors, 95 s on Windows, where each start of git takes 50 ms and more. Two searches of git for each text take half of it, one after the other text. Meanwhile
other requests wait a few milliseconds. The pages ask again every 10 s while something is unsure; an AI client reads `unknown`, and so do the next steps of a value stream.

**`textsAt`** is the same for the list of what waits (#573, [what-waits.md](what-waits.md)), with the standing itself. `recordsAt(head)` says whether something was stored since that
may count there: what an update records counts at its own head only (`changed(head)`), everything else everywhere.

**`DocumentConfirmations`** (`confirmations.ts`) takes „Gilt weiterhin“. No `authorizeChange`: no file changes, as
with process comments. `confirm` in the answer of `documentText` is a hash of the text, the present facts by key and
the steps shown as gone; the click sends it back, so a change nobody saw is refused.

**Since when** (`change-origins.ts`): back from the head over the commits of the ref's line that touched the files of the step, until the
version before one of them does not have what is there now. So a change that went away and came back is told by its last commit. A version that
cannot be read is passed over. At most `MAX_ORIGIN_VERSIONS` are looked at for a document, compiled through `ModelService.compileOld`, which
keeps nothing; what they say about processes and systems stays in memory for the next document of the same step. Kept in
`document_change_origins` (it may be emptied; the sweep of the search drops what no branch's text needs); a kept answer counts only for a version whose own line goes through its `head`, and
only for the way before it.

**The documents a change touches** (`affected.ts`, #574, route `affectedDocuments`): the versions of `comparedRefs` (`model/compare.ts`, as
the comparison), the reasons of `affectedDocuments` (`@c4visual/model`), and here the state: `statesAt`, `confirmedSince` (a
confirmation counts only when the older version does not have its commit) and the open proposals. Of those only the ones for this
version are looked at that change a file of a listed document's department, one after the other. What a proposal changed since it left its target
is kept in memory (`PROPOSALS`) and read with `compiledAside`, so many open proposals never push out the models of the open pages; only the comparison
with the target is done anew. A text or a declaration that differs counts, a new key or place alone does not. `documentUpdates`
(`model/document-updates.ts`) tells which texts `main` had changed as well before the last update.

**In a proposal** (`sideOf`: the branch it is for, that branch's head, the head of the scenario it was made from) a text word for word as in the
branch it is for has the approval from there; one the proposal did not touch has that of its own start; every other one has none, also a text of long
ago (`beforeProposal`). In a proposal made from a scenario a text word for word as at `source_head` was let in there and keeps that state; what the
scenario got since counts once the proposal follows. "Betroffene Dokumente" marks as waiting only what differs from the target and from `source_head`
in the same field (`differAlike`). Who may approve such a proposal is another question (ADR-0051). A text nothing is recorded for yet is looked up in
git where it was let in, for the page and for the list alike (#635 D6).
