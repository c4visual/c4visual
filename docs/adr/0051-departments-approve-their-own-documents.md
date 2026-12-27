# ADR-0051: A department approves its own documents

- **Status:** Accepted (the owner merges it with #569)
- **Date:** 2026-12-27
- **Amends:** [ADR-0007](0007-editing-dsl-and-guided-forms.md) (an Expert merges a KeyUser's proposal: for
  documents a KeyUser may too), [ADR-0008](0008-roles-department-scope-oidc.md) (Experts merge),
  [ADR-0021](0021-one-write-path.md) (`authorizeChange` allows that one `merge` below the role `expert`) and
  [ADR-0023](0023-change-proposal-workflow.md) (who merges, declines and asks back)
- **Builds on:** [ADR-0049](0049-documents-belong-to-processes-and-steps.md) (§7, what approved means) and stands beside
  [ADR-0046](0046-keyusers-commit-process-review-status.md) (KeyUsers commit the review status)

## Context

A work instruction is right when the people who do the work say so. Until now only Experts and admins merge a
proposal. So every corrected sentence waits for IT, IT approves texts it cannot judge, and nearly every text of a
department reads „Übernommen von …“ (taken over by) instead of „Freigegeben von …“ (approved by).

The forces:

- **The department answers for its texts**, not for the model. A process, a system or a drawing changes what others see
  and what findings say, so an Expert keeps looking at those.
- **A proposal is a set of files**, written by anyone through any channel. What it says about itself (its operations, its
  origin, its title) is no proof of what it changes.
- **Existing installs.** Nobody may gain a right by an upgrade other than the one described here.

## Decision

### 1. The rule

A KeyUser may approve a proposal that changes **nothing but documents of one of their departments**, whoever wrote it and
through whichever channel it came.

The server decides it from the target's head and the merge result, every time somebody merges. It never reads what a
client says or which operations are stored. All of these must hold:

1. **The proposal was not made from a scenario** (origin `scenario`), also when it changes documents only. Bringing a
   scenario to `main` is a decision about the plan, not about a text.
2. **It merges without a conflict.** With one there is no merge result to judge.
3. **Every changed file lies in the folder of that one department** and is either a `.c4v` file that exists on both sides, or
   the text of a document (`.md`). All files of the repository count, also those C4visual does not read, and so
   does a changed file mode. A new, moved or deleted `.c4v` file, a `.bpmn`, `c4visual.json`, a README or anything
   in `catalog/` needs an Expert.
4. **The comparison of the two models names only documents of that department.**
5. **Every changed `.c4v` file is the same on both sides once its `document` blocks are taken out**, comments included. A
   block goes with its indentation, its line break and at most one blank line beside it; the braces of a department that had nothing between them may open for the
   first one. A block of another department in the same file stays in the comparison. So a comment or a blank line changed
   elsewhere needs an Expert. A file with a syntax error on either side does too, because nobody can say for sure where
   its blocks end. The texts are compared as C4visual reads them: line endings and a byte order mark do not count.
6. **Every added, changed or deleted text is named by a document of that department**, before or after, and by no other
   document. A text no document names, or one that cannot be read, needs an Expert.

Two of the conditions look alike and are not. The model comparison does not see a comment or a changed drawing; the
comparison of the files does not see what a statement means. Each closes what the other leaves open.

Documents about systems, modules and interfaces stand in the catalog, so only Experts and admins approve them.

### 2. What an approver may do

- **Merge, decline and ask back** (Rückfrage), on `main` and on a scenario. Resolving a conflict, bringing a scenario to
  `main` and changing somebody else's proposal stay with Experts. An approver who wants another wording asks back.
- **Their own proposal too.** In a small department the writer is often the only one who knows. The record of the approval
  holds who wrote the text beside who approved it, and the versions of the document say when that is one person.
  Nobody asks back on their own proposal, as before.
- **Saving and approving in one step** (#570). „Speichern und freigeben“ makes a proposal and merges it in one request
  (`createAndMergeProposal`). It is the create and the merge one after the other, each with all its checks, its gate and its audit
  entries; the merge is onto the version the person wrote on and at the commit this request made. When it is refused the proposal
  stays open. So there is no second way into `main`, and history shows a proposal like every other.
- **From a login session only.** A KeyUser's API token, MCP and a git push approve nothing, also a token that kept the
  scope `commit` from an earlier Expert role. AI never approves (invariant 10).
- **Everything else of a merge stays:** the "no new errors" gate, the compare-and-swap on both heads, the merge commit with
  its trailers, the audit log. A merge names the two heads the person saw; when one has moved it is refused.
- **Decline and Rückfrage name no heads**, as before. The rule is checked on the proposal as it is at that moment.
- **Experts and admins keep every right they have.** A text they merge for a department reads „Übernommen von …“, unless
  they are also a KeyUser of that department (ADR-0049 §7).
- **Marked proposals of one Word import** are still merged in one go by Experts and admins only (ADR-0023, update
  2026-12-27). A KeyUser approves them one by one.

### 3. One place decides

- `proposals/document-approval.ts` decides which department may approve a proposal, or why none may.
  `authorizeChange` then decides whether this person may: `ChangeRequest.documentsOf` names the department. Only the
  server sets it, as `reviewStatus` for ADR-0046; no request can send it.
- The same two functions answer the clients. A proposal says which department can approve it, or why only Experts can, and
  whether the caller may, else with the reason `authorizeChange` gives.
- **The answer is kept for the pair of heads** (the proposal's and its target's) in PostgreSQL and computed in the background.
  Lists and pages read the kept answer and never compile. Without one for the present pair the proposal reads
  „wird geprüft“ (being checked). The numbers and „Zu erledigen“ keep the last answer meanwhile, and a proposal without any
  counts for the Experts. A moved branch asks for new answers by itself, whether or not somebody looks (#573).
  With a conflict the server keeps which department could approve the proposal without it: the same rule, judged against the version the
  proposal left its target at. It gives no right. It is a copy that can be made again at any time: merging,
  declining and asking back always decide anew.
- Most proposals need no compile: a changed file outside one department's folder settles it.

### 4. Whether a department has a KeyUser

Later stories let Experts step in for a department that has nobody (#571, #572, #573). One function answers it for all of
them: at least one account holds the role for that department, assigned directly or through a mapped group, and no
admin has ended its sessions since its last sign-in. Ending the sessions is the step an admin takes when somebody leaves; the groups
of a company login are only those of the last sign-in, so the role alone does not say that a person left. A
mapped group nobody has signed in from gives a department no KeyUser. A disabled local account does not count.

## Why this is safe

- **It fails closed.** Whatever the function does not recognise needs an Expert.
- **The department scope does not grow:** the changed paths go to `authorizeChange` as well and must lie in the department's
  folder.
- **It is one kind of change:** a document changes no view, no finding about a process and no score. The gate still
  refuses one that brings an error.
- **It can be undone:** an Expert proposes the counter-change of a merged proposal, and every version of a text stays.

## Consequences

- A text a KeyUser merges reads „Freigegeben von …“ with no further code: ADR-0049 records whoever merges.
- The upgrade gives KeyUsers a right they did not have. The release notes say so. There is no switch: a company that wants
  Experts to approve texts gives nobody the KeyUser role for that department, or keeps its texts in the catalog.
- A comment next to a document in the `.c4v` file sends a proposal to an Expert, also when removing the document in a form takes its
  comment along. That is rare, and the reason is named.
- So does the first document of a department whose other declarations all stand on one line (`{ role r "R" }`), because the form has to break
  that line. Written by the app, a department is either empty or has lines of its own.
- Merging waits a moment longer while the writer of each new text is looked up, for Experts too: one look into the history as a
  rule, never more than 20.
- One migration: the kept answers, and who wrote the text in the record of an approval.
- **A pushed proposal can carry the history of a scenario** while its files differ from `main` in documents only. Merging it
  marks that history as merged. Only Experts and admins push (ADR-0024), so the KeyUser accepts nothing an Expert has not
  prepared; the origin alone tells a scenario's own proposal.
- The mails about a new proposal go to whoever decides on it ([ADR-0036, update 2026-12-27](0036-email-notifications.md#update-2026-12-27--whoever-decides-hears-of-it-and-a-weekly-summary)),
  and the Experts' number at „Prüfung“ leaves out what a department approves (#573). A proposal by a department's only KeyUser goes to the Experts for a
  second look and counts for them; who may approve it does not change.

## Alternatives considered

- **Decide by the stored operations** (`addDocument`, `setDocumentField` …): cheap, but an upload, the editor and a push have
  none, and a later commit can add anything.
- **Decide by the paths:** a `.c4v` file holds processes and documents side by side, so either every document or none would
  qualify.
- **Decide by the model comparison alone:** it does not see a comment, a drawing or a file the compiler ignores.
- **Files of their own for documents:** then the paths would do. But a document stands beside the process it
  describes (ADR-0049), and existing files would have to move.
- **KeyUsers commit texts directly**, as they do the review status: no comparison, no Rückfrage and no second person when
  somebody wants one.
- **Always a second person:** right for a controlled document system, which C4visual does not replace (ADR-0049). In a
  department with one KeyUser it would send every text back to IT. The record names both, so a company can set its own rule.
- **An answer computed inside the request:** a list of 50 proposals would compile 50 merge results after every merge.
