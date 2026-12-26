# Documents: versions, approvals and facts (ADR-0049 §7)

`documents/` and `routes/documents.ts`: the text of one document in any version, the versions of that text, who
stands behind each, and what it rests on. `DocumentApprovals` (`approvals.ts`) is the one writer of
`document_approvals` and `document_facts`.

**One tap for every channel.** `approvedAudit` wraps the audit port, as `mirroredAudit` does for the mirror: each
update of `main` or a scenario reaches it once, after its compare-and-swap, with the actor, the old and the new
commit. A new channel is covered as soon as it records its `ref-update`. It is awaited, so a read after a save
sees the record, and it never fails the write (`document approvals not recorded`).

**What one update records** (`recordUpdate`), by comparing the two compiled versions:

- a new document or a changed text: one approval with the facts of all its `describes` lines;
- the same text with a new `describes` line: that line's facts only (`added`), the approval stays;
- nothing for a rename or a move the app recorded, and nothing for what a merge or a second branch brings along:
  a record whose commit the new head contains and the old one did not. No write replaces another write's record.

`approved` needs the KeyUser role for the owning department at that moment (`loadAuthContext`), or Expert for a
document of the catalog. A merge repaired after a crash (`RefUpdateEvent.recovered`) is never `approved`. Each step's
`changed` says whether the version before had it with other facts (`sameFacts`: elements by key, so a new
display name of a system is no change).

**Keys are stored as they were** and never rewritten, since a scenario may still have the old key. Rows are found
by the content id, then checked: the version must contain their commit, and the key, taken through the renames
between that commit and the version, must be the document's (`RefHistory.laterKeys`). So a document that later takes
a renamed one's old key inherits nothing.

**`RefHistory`** (`history.ts`) reads a head's whole commit graph once (`git rev-list --parents`) and the renames
and moves of the app's own commits; the last eight heads stay in memory. A rename applies only to a name its own
past knows, so two sides of a merge may have renamed one key differently: `laterKeys` and `earlierKeys` answer every
possible name, and the version tells which one it has.

**`documentChanges`** walks from two `git log`s, the text's file and the declaring file, along the ref's
first-parent line. Where a merge that is not the app's took the text from another parent (a `git pull` that was
pushed), it goes on there, else main's own versions would be missing. `DocumentReader` reads a page of versions
with two git processes and compiles the declaring file alone, each text of it once. A version that cannot be
read (broken syntax, not UTF-8) is passed over, never taken for the document's beginning. `complete` is false when
the beginning is not known or the document was there before under a name no recorded rename leads to
(`cameFromElsewhere`). A listed version is judged at the newest version its text stood in, since a push's record lies
on the pushed head.

**From the commit alone.** A text without a record (a crash, an adopted or restored repository, a demo ref) is
`taken-over` by the commit's author, by name only when the email is one person's here. A read answers it at once;
the sweep stores it, at startup and hourly, for every head of `main`, the scenarios, the snapshots and the demo refs,
never for a commit only a proposal holds. A sweep judges heads it saw 30 seconds ago, so it never overtakes the
record of a write; should both meet, the write's record replaces the other. A workspace without `.md` files costs
one `ls-tree` per head. One head or document that fails is logged and costs the others nothing.
