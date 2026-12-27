# ADR-0023: Change proposal workflow

- **Status:** Accepted; conflict resolution of `.bpmn` files narrowed by
  [ADR-0025](0025-bpmn-modeler-saves.md) (one side only, conflicted whenever both sides changed it), and
  that of the texts of documents by [ADR-0049](0049-documents-belong-to-processes-and-steps.md)
- **Date:** 2026-11-05
- **Extends:** [ADR-0004](0004-app-managed-git-repository.md) (proposal refs, merges, metadata),
  [ADR-0007](0007-editing-dsl-and-guided-forms.md) (review and merge),
  [ADR-0008](0008-roles-department-scope-oidc.md) (who proposes, reviews and merges),
  [ADR-0013](0013-mcp-server-and-ai-assistance.md) (`propose_change`, AI attribution) and
  [ADR-0017](0017-interview-assistant.md) (interview submit). Builds on [ADR-0021](0021-one-write-path.md) (write path,
  gate, `authorizeChange`, trailers, audit), [ADR-0022](0022-semantic-edit-operations.md) (stored
  operations) and [ADR-0024](0024-api-tokens-and-git-access.md) (token scopes, git push).
- **Updated:** 2026-11-07, the startup reconcile of closed rows without an archive ref (a
  clarification; see
  [Update 2026-11-07](#update-2026-11-07))
- **Updated:** 2026-11-08, the startup reconcile of open rows whose branch still exists (a
  clarification; see
  [Update 2026-11-08](#update-2026-11-08))
- **Updated:** 2026-11-12, a scenario as a proposal source and the refresh of a scenario from
  `main` (see [Update 2026-11-12](#update-2026-11-12))
- **Updated:** 2026-11-14, the refresh of a scenario from another scenario (following ADR-0021 and this ADR; see [Update 2026-11-14](#update-2026-11-14))
- **Updated:** 2026-11-14, the startup reconcile of a create that stopped after its first commit
  and the audit repair of a merge that stopped after the target moved (see [Update 2026-11-14](#update-2026-11-14-1))
- **Updated:** 2026-11-14, the edit of an open proposal's title and description (following this ADR's rule for added commits and the audit rule; a row and a note
  in [Permissions](#permissions))
- **Updated:** 2026-11-14, optional email notifications beside the in-app ones (recorded in [ADR-0036](0036-email-notifications.md); a note in
  [Closed proposals and notifications](#closed-proposals-and-notifications))
- **Updated:** 2026-11-15, a counter-change for a merged proposal ("Gegenänderung vorschlagen"; see [Update 2026-11-15](#update-2026-11-15) and a row
  in [Permissions](#permissions))
- **Updated:** 2026-11-16, edits of non-conflicted files of a refresh's merge result after the gate
  refused it for new errors (see [Update 2026-11-16](#update-2026-11-16))
- **Updated:** 2026-12-26, the texts of documents are taken whole (see
  [Update 2026-12-26](#update-2026-12-26))
- **Updated:** 2026-12-27, an import of Word files makes several proposals, and an Expert merges marked ones of
  one import in one go (see [Update 2026-12-27](#update-2026-12-27))
- **Amended:** 2026-12-27 by [ADR-0051](0051-departments-approve-their-own-documents.md): a KeyUser merges, declines
  and asks back on a proposal that changes nothing but documents of the own department (see
  [Update 2026-12-27 (documents of a department)](#update-2026-12-27-documents-of-a-department))
- **Updated:** 2026-12-02, writes a failure can leave halfway: the archive ref and the branch
  deletion in one ref transaction, each write's database records in one transaction, a write
  intent before an append, refresh or follow moves the branch, a push never moves a half-merged
  proposal, and a reconcile
  that repairs each row on its own (a clarification of the write order; see
  [Update 2026-12-02](#update-2026-12-02))

## Context

ADR-0004 fixes only `proposal/<id>` branches, `git merge-tree` and "proposal metadata in
PostgreSQL". Proposals come from seven channels (uploads, the editor, forms, the BPMN modeler,
review actions, MCP and git push), and the interview (ADR-0017). Before that work starts
we need one answer to: how proposals are numbered and stored, which states they have, how reviewers
and authors talk, what a merge and a refresh write into the history, how a KeyUser's scope survives
a refresh, what happens to closed branches, and who may do what with which token.

## Decision

### Numbers, refs and storage

- A proposal has a **number** `<n>` from a PostgreSQL identity column. A number is skipped when
  its branch `proposal/<n>` or its archive ref `refs/archive/proposal/<n>` already exists, or when
  the history of a target has a commit with the trailer `C4visual-Proposal: <n>` (for example after
  restoring an older database next to a newer git bundle). A reused number could otherwise not be
  archived (archive refs are create-only) and could be mistaken for an earlier merge.
- **App proposals** live on `proposal/<n>`. **Git-pushed proposals** keep their branch
  `proposal/<slug>`; the slug must contain a letter, so it never collides with a number. The server
  registers such a branch on its first push and gives it a number. The UI always says `#<n>`.
- **Targets** are `main` or `scenario/*`, chosen at creation and fixed. A proposal never targets a
  proposal, a snapshot tag or an unmanaged ref. A proposal created from a scenario
  ("Als Vorschlag für main") targets `main` only ([Update 2026-11-12](#update-2026-11-12)).
- **PostgreSQL holds the metadata** (number, title, description, status, review state, target, ref,
  base and cached head, origin and `originRef`, departments, `touchesCatalog`, creator, merge and
  close fields; `sourceRef` and `sourceHead` for a proposal from a scenario,
  [Update 2026-11-12](#update-2026-11-12)), the **events** (timeline), the **comments**, read
  markers and the **stored operations** with their summaries and generated files (ADR-0022).
  **Git holds the content and the heads.** When the cached head and the branch disagree, the
  branch wins.
- **Write order:** create writes the row, then the branch with CAS (on a conflict the row is
  deleted and the next number is tried), then the commit; if git fails, the row is deleted. Merge,
  decline and withdraw first record their **close intent** (status, actor, reason) as an event,
  then write git (for a merge the target first, then the archive ref, then the branch deletion),
  then set the status in the database.
- A **startup reconcile** repairs a crash in between. Every case below takes the row's **newest
  close intent**, also when later events follow it; that is enough, because a merge that
  reached the target always holds the newest intent (see
  [Update 2026-11-08](#update-2026-11-08)). For an open row without a branch:
  - (a) no archive ref `refs/archive/proposal/<n>` and no `created` event (it records the first
    commit): the create never happened, and the row is deleted;
  - (b) a close intent and the archive ref: the intent is applied (its status, actor and reason).
    An applied merge intent, here and in (d) and (f), also records the target's ref update in the
    audit log when the log misses it (a merge that stopped right after the target moved; see
    [Update 2026-11-14](#update-2026-11-14-1));
  - (c) otherwise the row becomes merged when the target history has a commit with its
    `C4visual-Proposal` trailer, else declined, with a `reconciled` event that names no reviewer.
    Without an archive ref, the newest head the repository still has is archived
    (`archiveSurvivingHead`: the merge commit's second parent, the stored head, the heads in the
    timeline from newest to oldest, never the base), since after a partial restore the stored
    head may be missing.
- For an **open row whose branch still exists** (see [Update 2026-11-08](#update-2026-11-08)):
  - (d) the archive ref at the branch head and a close intent (a close crashed between archiving
    and deleting): the branch is deleted with CAS and the intent applied as in (b); a branch that
    moved meanwhile is logged as an error for an admin, and the row stays open;
  - (e) no archive ref, no `created` event and the branch at the base (a create crashed before
    its first commit): the branch and the row are deleted. With the branch exactly one commit
    ahead of the base and no close intent (a create crashed after its first commit and before its
    database writes), the create is finished (`finishCrashedCreate`: the row's head from the
    branch, the `created` event) and the proposal stays open; any other such head is logged as an
    error for an admin, and an interview proposal is left to its submission recovery (see
    [Update 2026-11-14](#update-2026-11-14-1));
  - (f) no archive ref and a close intent (a close crashed before archiving): a merge whose commit
    reached the target (the commit the intent names, else the `C4visual-Proposal` trailer) with
    the branch head as its second parent is finished (`finishCrashedMerge`: the head archived,
    the branch deleted with CAS, the intent applied); any other such intent, also a decline or a
    withdraw, never reached git and is removed, and the proposal stays open. A merge commit on
    the target whose second parent is not the branch head, or an archive or branch deletion that
    fails, is logged as an error for an admin, and the row stays open.
  - An archive ref that matches none of these cases (not at the branch head, or without a close
    intent) is logged as an error for an admin, and the row is left as it is.
- (g) After the open rows, the startup reconcile repairs a **closed row without
  `refs/archive/proposal/<n>`** (see [Update 2026-11-07](#update-2026-11-07)): the ref comes back
  from the commits the repository still has, picked as `archiveSurvivingHead` picks them (a merged
  row's merge commit's second parent, the stored head, the heads in the timeline from newest to
  oldest, never the base), with the head of a branch left behind for the proposal last. The row's
  `head_commit` follows the archived commit; status, events and timestamps stay. A branch at that
  commit is deleted with CAS, as a close deletes it; a branch elsewhere is logged as an error for
  an admin. With no commit of the proposal in the repository nothing changes: every startup logs
  an error, and the review answers `proposal_head_missing` until a bundle with the commit is
  restored.

### States and review conversation

- **Status:** `open` → `merged` | `declined` | `withdrawn`. The three closed states are final; there
  is no reopen. A closed proposal is read-only: no commits, refreshes or new comments. A
  merged proposal's changes are taken back only by a new proposal, its counter-change
  ([Update 2026-11-15](#update-2026-11-15)).
- A proposal is **stale** when the target head is not an ancestor of its head. Stale does not block
  a merge as long as the merge is clean.
- **One comment thread per proposal**. Comments are plain text
  (1-4000 characters, never rendered as HTML); authors edit and delete their own, admins delete any
  (soft delete).
- A comment may **anchor** to a changed element by its `elementKey` (e.g. `element:erp.pps`). The
  anchor column is generic: comments on any element, outside proposals, can follow later without a
  migration. They stay in the backlog. (Update 2026-12-12: comments on processes and their steps
  outside proposals are [ADR-0044](0044-comments-on-processes-are-app-data.md), in a table of
  their own, `element_comments`, since they have no proposal number.)
- An Expert or admin, or whoever may merge the proposal under ADR-0051, may mark a comment as a **Rückfrage**
  (`requestsChanges`). It sets the review
  state `changes_requested`, which the author sees on the proposal and in "Meine Vorschläge" until
  they reply, add a commit or refresh the proposal; any of these resets it.

### Merge

- A merge is a **merge commit** whose first parent is the target head and whose second parent is
  the reviewed proposal head. The tree comes from `git merge-tree --write-tree`. The author is the
  person who merges, an Expert or under ADR-0051 a KeyUser; the proposal's commits keep their own authors in the history, including the
  interview's "C4visual AI on behalf of <user>" attribution. No squash, no rebase, no fast-forward.
- The message carries the trailers `C4visual-Proposal: <n>` and `C4visual-Origin: merge`
  (ADR-0021).
- **CAS on both heads:** the request names the reviewed proposal head and the reviewed target head.
  The merge is refused (`proposal_changed` or `ref_changed`) when either moved, and the target
  moves by `update-ref` against the reviewed target head. It is also refused on conflicts and when
  the merge result has new errors (the ADR-0021 gate against the target head). Nothing retries
  automatically.
- **The review shows** the semantic diff and the diagnostics delta from the target head to the
  merge result. When the merge conflicts, it shows the merge base to the head instead, and the
  merge is disabled.

### Refresh and scope

- A **refresh** merges the target into the proposal: a merge commit on the proposal branch with the
  proposal head as first parent and the target head as second, CAS on both heads, origin `merge`.
  The base commit becomes the target head. There is no rebase, so reviewed commits never change
  their ids. A scenario is refreshed from `main` the same way, by an Expert
  ([Update 2026-11-12](#update-2026-11-12)).
- **Scope checks** (`authorizeChange`, ADR-0021) always run on
  `changedPaths(mergeBase(target, head), head)`, never on the first-parent history or the diff to
  the target head. Changes that came in from the target by a refresh therefore never count as the
  author's: a KeyUser proposal stays limited to its department's paths after main changed the
  catalog.
- **"In scope" is `authorizeChange`'s answer** on those paths, including the exceptions that
  their own ADR records, not a bare path test. [ADR-0026](0026-keyuser-maintained-by.md)
  (maintainedBy) is one: an operation-sourced KeyUser proposal may change
  `catalog/masterdata.c4v` through `setMaintainedBy`, judged on the stored operations or the
  statement-level change rather than the path alone;
  [ADR-0041](0041-keyuser-fields-of-department-data.md) (the fields of a department's data) is another. Such an exception covers adding commits and
  refreshing as well as creating, so the author keeps those rights on their own proposal.
- **Conflicts** are resolved by Experts, per file: take the proposal side, take the target side, or
  an edited text (for a `.bpmn` see
  [ADR-0025](0025-bpmn-modeler-saves.md#what-a-save-keeps-and-what-it-does-not)). The
  resolutions must cover exactly the conflicting files, the result must pass
  the gate, and a text with conflict markers is refused: **markers are never committed.** KeyUsers
  and Management see a plain notice that an Expert has to update the proposal.
  *Update 2026-11-16: the resolutions may also hold an edited text for a file the merge
  does not conflict on, so an Expert fixes an error that only the merge result has
  ([Update 2026-11-16](#update-2026-11-16)).*
- **The gate of a refresh**, with or without resolutions, judges the result against both heads,
  as ADR-0021 records ([The "no new errors" gate](0021-one-write-path.md#the-no-new-errors-gate);
  clarification): the target's own findings come in with the refresh and never
  count as the author's.
- A **force push** (a non-fast-forward update by git) to an open proposal **restarts the review**:
  an event records the old and the new head, the review state resets, and reviewers see the
  proposal as new. A push that creates `proposal/<n>` is refused; numbers come from the app.

### Closed proposals and notifications

- On merge, decline and withdraw, the head is kept under **`refs/archive/proposal/<n>`**
  (create-only, with CAS), then the branch is deleted with CAS against the same head. Archive refs
  are never listed as refs or offered for clone; closed proposals render from them, and backups
  include them (`git bundle` with `refs/archive/*`).
- **Notifications are in-app only:** a review badge, unread markers and "Meine Vorschläge". No
  e-mail, chat or webhook.
  *Update 2026-11-14: the in-app notifications stay as they are. An install whose
  environment names an SMTP server also sends mails about proposals, off by default:
  [ADR-0036](0036-email-notifications.md) records who gets what, the 10-minute digest, the
  content and the opt-out. The mails read this ADR's timeline (`proposal_events`); no proposal
  action waits for or fails with a mail. Chat and webhooks stay out.*

### Permissions

Every action goes through `authorizeChange` (ADR-0021) and the route's token scope ([ADR-0024](0024-api-tokens-and-git-access.md)).
"Author" is the creator of the proposal; "in scope" means `authorizeChange` allows them the paths
of `changedPaths(mergeBase(target, head), head)` plus the new change, with the exceptions recorded
in their own ADR (see [Refresh and scope](#refresh-and-scope)).

| Action | viewer | keyuser | expert, admin | grant-only principal | Token scope |
|---|:-:|:-:|:-:|:-:|---|
| Read list, detail, review, comments | ✓ | ✓ | ✓ | own grant's proposals | read |
| Create (target `main` or `scenario/*`) | | own departments | ✓ | its department, interview transport | propose |
| Create from a scenario (target `main`; [Update 2026-11-12](#update-2026-11-12)) | | | ✓ | | propose |
| Add commits (API, upload, MCP, push) | | author, in scope | ✓ | author, interview transport | propose |
| Refresh without conflicts | | author, in scope | ✓ | | propose |
| Refresh with resolutions (resolve) | | | ✓ | | commit |
| Withdraw | | author | author | | propose |
| Edit title and description | | author | ✓ | | propose |
| Decline (with a reason) | | documents of the own department | ✓ | | commit |
| Merge | | documents of the own department | ✓ | | commit |
| Propose a counter-change of a merged proposal ([Update 2026-11-15](#update-2026-11-15)) | | | ✓ | | propose |
| Comment; edit or delete own comments | ✓ | ✓ | ✓ | own grant's proposals | propose |
| Mark a comment as Rückfrage | | documents of the own department | ✓ | | propose |
| Delete any comment | | | admin | | propose |

- **Documents of the own department** ([ADR-0051](0051-departments-approve-their-own-documents.md)): the proposal changes
  nothing else, decided by the server from the merge result; from a login session only.
- **Grant-based principals** have no role, only a transport-bound grant (ADR-0017 invitations: read
  and propose on one department over the interview transport). Such a principal sees only
  proposals whose `originRef` belongs to a grant of the transport it calls over. An invitee's
  grants are bound to `interview`, so it reads and comments on its proposal through the
  session-only interview routes (`/api/v1/interviews/:id/proposal`, its review and comments). The
  REST proposal routes are `grantAware` (ADR-0021) too, which admits only a grant bound to `rest`;
  no grant source issues one yet (clarified 2026-12-02).
- A **[read, propose] token never merges, declines or resolves**, also for an Expert. Viewer tokens
  carry only `read` (ADR-0024), so viewers comment through a session.
- A creator whose role or departments no longer cover the change can no longer add commits or
  refresh; the proposal stays open for review.
- **Interview proposals** (`origin: interview`) take commits and refreshes from experts and admins
  only: the "author" of the add-commits and refresh rows (keyuser and grant-only columns) does
  not apply to them, also when the creator is a self-started KeyUser, as
  [ADR-0017](0017-interview-assistant.md) decides (the
  participant reads and comments only, an Expert amends the files). A note, no new decision.

- **Nobody withdraws an interview proposal**: the "author" of the withdraw row does not apply to
  an `origin: interview` proposal either, also when its creator is a self-started KeyUser or an
  Expert. Only reviewers close it, an Expert or admin by declining it with a reason; a creator who
  wants it closed asks for that in a comment. Withdrawing ends the review the submit started, a
  change of the proposal's state rather than a comment, so [ADR-0017](0017-interview-assistant.md)
  (the participant reads and comments only) leaves it to the reviewers. A note, no new decision.

- **Editing the title and description**: the metadata of an open proposal changes
  under the rule of added commits without its paths: the author with a role, or an Expert or
  admin, with the `propose` scope over `rest`; an interview proposal's texts a reviewer only, as
  its commits (ADR-0017). Like a withdraw it asks `authorizeChange` `propose` with no paths,
  so an author whose departments changed still renames their own proposal. The edit writes no
  timeline event and leaves the review state; it sets `updatedAt` and records one audit event
  with the names of the texts that changed, never a text (the rule of the redaction, a
  later redaction would not reach a text kept in the audit log). Closed proposals keep their
  texts, so a redacted text never changes, and git is not rewritten: commit messages keep the
  earlier title, a merge takes the title of its moment. Later pushes still ignore `title=` and
  `description=`. A note, no new decision.
- **Add commits by push** follows the path rule alone, as [ADR-0026](0026-keyuser-maintained-by.md)
  says for git ("What stays path-limited"): the push rules authorize
  `changedPaths(mergeBase(target, head), head)` and replay no stored `setMaintainedBy`
  operations. So a principal below `expert` cannot push to a proposal that holds such a catalog
  change, even with a commit to their own department's files; a KeyUser adds to it through the
  forms. Today git is Expert and admin only anyway (ADR-0024). A note, no new decision.

### One writer

- **`ProposalService` in `apps/server/src/proposals/`** is the only writer of `proposal/*` branches
  and `refs/archive/proposal/*`. REST routes, uploads, the editor's "Als Vorschlag speichern",
  forms, review actions, MCP `propose_change`, the git push hooks (ADR-0024), the interview
  submit and the "Als Vorschlag für main" of a scenario all call it. It writes git through
  `GitWorkspace` and compiles through `ModelService`, and it serializes the writes of one proposal
  (one server per install, ADR-0001), so the head it checks is the head it merges. Every ref
  update calls the `recordAudit` port (ADR-0021). Logs hold ids only, never comment text.

## Consequences

- The history shows every proposal as one merge commit with its trailer, and keeps the commits and
  authors that were reviewed. `git log --first-parent main` reads as a list of accepted changes.
- KeyUser scope holds across refreshes, and a refresh never invalidates earlier review comments by
  rewriting commits.
- PostgreSQL and git can drift after a crash or a partial restore; the write order, the trailers and
  the startup reconcile cover it, and backups need both `pg_dump` and the bundle with archive refs.
- Conflicts need an Expert. Long-lived KeyUser proposals against a busy `main` can wait for one.
- New tables (`proposals`, `proposal_events`, `proposal_comments`, `proposal_reads`, stored
  operations) and the git ≥ 2.38 requirement, which the server checks at startup.
- No e-mail means people must open the app to notice reviews; a mail channel needs a new ADR (SMTP
  settings, personal data, works council).

## Alternatives considered

- **Squash or rebase merges:** a linear history, but the reviewed commits and their authors
  (including the AI attribution) disappear or change ids.
- **Refresh by rebase:** rewrites the reviewed commits, needs a conflict resolution per commit and
  breaks clones of git-pushed proposals.
- **Metadata in git** (notes, a meta branch, files on the proposal branch): versioned, but it mixes
  app data into the architecture content (ADR-0004), is hard to query and would need commits for
  every comment.
- **Slugs or branch-name scans instead of an identity:** no short stable number, and concurrent
  creates race.
- **Delete closed branches without an archive:** closed proposals could not be shown or audited.
  **Keep them as branches:** they clutter the ref list and every clone.
- **Scope on the first-parent history or the diff to the target head:** a refresh or a stale
  target would count `main`'s changes (e.g. in `catalog/`) as the KeyUser's own and refuse them.
- **Authors resolve conflicts:** KeyUsers do not read DSL conflicts, and a resolution can take
  content from outside their scope.
- **Flat comments only, or comments on any element:** the maintainer chose anchored proposal
  comments with Rückfrage; element comments everywhere stay in the backlog.
- **Required approvals (four-eyes):** more process than SMEs need now; a "protect main" switch is
  backlog (ADR-0021).
- **E-mail notifications:** needs SMTP configuration and more personal data; in-app first.
  (Built later as an optional addition: [ADR-0036](0036-email-notifications.md), 2026-11-14.)

## Update 2026-11-07

Update 2026-11-07: the startup reconcile above names
the case for closed rows. It records what the reconcile already does (step (g),
`archiveClosedHeads` in `apps/server/src/proposals/recovery.ts`, with the
unrecoverable and merged cases pinned by tests) and changes no decision, so it needs no superseding
ADR.

- Why: archive refs are what keep a closed proposal readable and auditable (above). A database
  dump newer than the git bundle can hold a proposal that was closed after the backup, while the
  bundle still had it open: the row is closed, but the archive ref is missing and the branch may
  still be there. The list of open-row cases did not cover it, so an ADR reader could not tell
  that the reconcile repairs such rows, nor how it picks the head.
- The head is picked as for an open row without a branch (`archiveSurvivingHead`), because the
  stored head may be one the bundle never had. The left-behind branch head comes last: it is the
  state of the backup, older than any head the database names. The base never stands in, since it
  is a commit of the target and would show the proposal as one without changes.
- The row keeps its status, events and timestamps and gets no `reconciled` event: its close
  happened and was recorded; only the git side is restored. The branch is deleted with CAS, as a
  close deletes it, so a closed proposal keeps no branch.
- Alternatives: recording the case only in `apps/server/CLAUDE.md` (the reconcile's owner is this
  ADR, and an ADR reader would not find it); reopening such rows (closed states are final, above).

## Update 2026-11-08

Update 2026-11-08: the startup reconcile above names
the cases for open rows whose branch still exists, (d) to (f), and letters all cases (a) to (g) as
the doc comment of `reconcile()` in `apps/server/src/proposals/recovery.ts` does ((g) is
the closed-row case of [Update 2026-11-07](#update-2026-11-07)). (a) now names the `created` event
the reconcile checks, which the text called the commit event. It records what the reconcile
already does and changes no decision, so it needs no superseding ADR.

- Why: the write order above leaves the branch in place when a crash comes before its deletion: a
  create that stopped before its first commit, or a close that stopped before or after archiving
  the head. The list named only open rows without a branch, so an ADR reader could not tell that
  the reconcile repairs these rows too, nor which crashes it leaves to an admin. The cases were
  only in `reconcile()` and in `apps/server/CLAUDE.md`.
- (d) applies the intent because the archive ref at the branch head shows that the close reached
  git; only the branch deletion and the status are missing. (f) finishes only a merge whose commit
  is on the target, since the target already shows it as merged. Any other intent of (f) never
  wrote git, so the proposal is still open there; removing the intent keeps it open, and its
  author or a reviewer can close it again.
- The newest close intent: a comment could follow a half-done close, so the
  intent is not always the last event. Taking the newest is enough, because `merge` and the closes
  write their intent only under the proposal's lock, after the open check finished, refused or
  removed a merge's intent; a stale decline or withdraw whose removal failed is only followed by
  newer intents.
- (c) archives the newest head the repository still has when the archive ref is missing: a
  database dump newer than the git bundle can name a stored head the bundle never had. With no
  commit of the proposal in the repository, the stored head stays unarchived and an error is
  logged.
- An archive ref that matches none of the cases, a branch that moved after (d)'s archive, or a
  merge commit on the target whose second parent is not the branch head, has no explanation in
  the write order; the reconcile never guesses there, because a guess could archive the wrong
  head or delete commits nobody reviewed.
- Alternatives: recording the cases only in `apps/server/CLAUDE.md` (the reconcile's owner is this
  ADR, and an ADR reader would not find them).

## Update 2026-11-12

Update 2026-11-12 ("Scenario refresh", "Scenario as a proposal", "Who syncs" and "After the
proposal"): a scenario is kept in step with `main` in both
directions. "Aus main aktualisieren" merges `main` into the scenario; "Als Vorschlag für main"
turns the scenario into one proposal for `main`. Both reuse the merge, refresh and reconcile rules
above; this update records what is new for a scenario. It changes no decision above, so it needs
no superseding ADR.

**A scenario as a proposal source.**

- **Who:** Experts and admins, over `rest` (a session or a token with scope `propose`). This is
  narrower than the create row of the table: a scenario bundles the commits of several authors and
  usually touches `catalog/`, which a KeyUser's department scope never covers. KeyUsers,
  grant-only principals (interview invitations), MCP and AI never create one (ADR-0013); they get
  403.
- **What it creates:** a new `proposal/<n>`, numbered and skipped as every create is, at the
  scenario head, with target `main` only, through `ProposalService` (`createFromScenario`). The
  scenario branch itself never becomes the proposal: `ProposalService` is the only writer of
  `proposal/*` ([One writer](#one-writer)), while Experts, uploads and pushes keep writing
  `scenario/<slug>`. The base is the merge base of `main` and the scenario head, as a pushed
  proposal is registered, so the review counts from the fork point.
- **Origin `scenario`:** a new server-set origin in `ORIGINS` (ADR-0021), not one of
  `CLIENT_ORIGINS`. It is written to the row, the `created` event and the audit event of the
  branch creation. The row also stores the source ref and the head it was proposed at, in two new
  columns (`sourceRef`, `sourceHead`); they are not `originRef`, which keeps scoping the reads of
  grant-only principals ([Permissions](#permissions)) and stays empty here. The create writes no
  commit, so no commit carries the origin; the merge commit carries `merge` and
  `C4visual-Proposal: <n>` as every merge does.
- **Proposals of the current scenario:** a slug can be archived and re-created (ADR-0004), so the source ref alone does not name one scenario. A proposal belongs to the current
  `scenario/<slug>` only when its row was created after the newest audit event that created that
  branch (origin `ref` from the API, `git` from a push;
  [ADR-0004 Update 2026-11-11](0004-app-managed-git-repository.md#update-2026-11-11)). A proposal
  from an archived instance of the slug stays a proposal for `main` as it is, but it neither
  blocks the 409 below nor shows in the scenario's note.
- **Refusals:** 409 while another proposal of the current scenario (its `sourceRef`, as above) is
  open, naming it; 422 when there is nothing to propose, that is
  `changedPaths(mergeBase(main, head), head)` is empty (for example right after its proposal was
  merged); 409 `ref_changed` (`{ expected, actual }`) when the scenario head is no longer the
  `expectedHead` the dialog showed (ADR-0021 "commit what you saw"); nothing is created.
  Open proposals that target the scenario neither block it nor become part of it; the dialog
  names them.
- **No gate at creation:** the create writes no content, and the scenario's commits passed the
  gate of their own saves or came by push. The review shows the diagnostics delta against `main`,
  and the merge gate (ADR-0021, against the target head) refuses new errors, as for a proposal a
  push registered.
- **Write order:** the number, then the row and its `created` event (its commit: the scenario
  head) in one transaction, then `proposal/<n>` at the scenario head with compare-and-swap from
  nothing; on a conflict the row is deleted and the next number is tried, and if git fails
  otherwise the row is deleted. There is no first commit to write, so the `created` event comes
  with the row, as `recordPush` writes it. A crash between the row and the branch leaves an open
  row without a branch but with a `created` event: the startup reconcile's case (c) declines it
  with a `reconciled` event and archives the stored head (the scenario head) under
  `refs/archive/proposal/<n>`. The scenario is untouched, so the Expert proposes it again.
- **Review:** as for every proposal ([Merge](#merge)). The renamed keys and the recorded moves
  (ADR-0021, `C4visual-Moved-Path`) come from the trailers of the app's own commits in
  `mergeBase..head`, which the audit log's content writes name (since 2026-11-14 the `app_commits` record,
  [ADR-0021 update](0021-one-write-path.md#update-2026-11-14-app-commits)), so a rename made inside the
  scenario with F2 or a form counts as one changed element. Commits pushed to the scenario carry
  none, whatever their message says (ADR-0024).
- **A copy at that moment:** the proposal is a copy of the scenario when it was created. Fixes
  for a Rückfrage go onto the proposal (add commits, as on every proposal); later work on the
  scenario stays in the scenario and does not reach the proposal unless "Vorschlag nachziehen"
  moves it (below). The merge is one merge commit
  on `main`; it neither moves, closes nor archives the scenario, and "Aus main aktualisieren"
  brings the merge back into it. The scenario stays until an Expert archives it
  ([ADR-0004](0004-app-managed-git-repository.md#update-2026-11-12)), which is possible at any
  time: the proposal lives on its own branch, and only proposals that *target* a scenario block
  its archive. "Vorschlag nachziehen" needed no migration, since the row already names
  the source ref and head.
- **"Vorschlag nachziehen" (following this ADR):** an Expert or admin over `rest` (scope `propose`) moves the
  open proposal made from the current scenario to the scenario head, **as a fast-forward only**:
  `proposal/<n>` moves with compare-and-swap on both heads the Expert saw, recorded as a
  fast-forward push records it (a `committed` event, origin `scenario`; the base becomes the
  merge base with `main`, `source_head` the new head; one audit event; no gate, as at creation).
  When the proposal has commits of its own (a fix after a Rückfrage, a refresh from `main`) and
  the scenario moved too, it is refused (409 `proposal_diverged`) and nothing moves: no merge
  commit is written onto a proposal under review, and its reviewers keep the head they saw. The
  ADR's one writer of `proposal/*` stays the `ProposalService`; the scenario branch never becomes
  the proposal.

**Refresh of a scenario from `main`.**

- A refresh is a **merge commit on `scenario/<slug>`**: first parent the scenario head, second
  parent `main`'s head, the tree from `git merge-tree --write-tree`, compare-and-swap on both heads
  (the request names both; 409 when either moved), origin `merge`, audited. No rebase and no
  fast-forward; no `C4visual-Proposal` trailer, since no proposal is merged. The source is `main`
  here; another scenario as the source came later ([Update 2026-11-14](#update-2026-11-14)). 422
  when `main`'s head is already an ancestor of the scenario head.
- **Who:** Experts and admins with scope `commit`, over `rest`: the refresh writes the scenario
  directly (ADR-0021 "Who writes where"). MCP, the interview and AI never refresh a scenario.
- **Conflicts** are resolved per file as for a proposal ([Refresh and scope](#refresh-and-scope)):
  the scenario's side, `main`'s side or an edited text; a `.bpmn`, the text of a document
  ([Update 2026-12-26](#update-2026-12-26)), a binary file, a symbolic link
  or a file above 1 MiB (`MAX_CONFLICT_TEXT_BYTES`, a side or git's marked merge) takes a side only; the resolutions cover exactly the conflicting files, and markers are never
  committed.
- **The gate** judges the result against both heads, as ADR-0021 records
  ([Update 2026-11-12 (scenario refresh)](0021-one-write-path.md#update-2026-11-12-scenario-refresh)).
- Open proposals that target the scenario become stale as after any commit on it.

Why:

- A new branch instead of the scenario branch: with the scenario as the proposal, every direct
  save, upload or push to the scenario would move the reviewed head, and `proposal/*` would gain a
  second writer. A copy keeps the review stable and leaves the scenario usable.
- Experts and admins only: a scenario's changes are not one person's, and KeyUsers propose only in
  their departments' paths; a KeyUser who wants a scenario in `main` asks an Expert.
- One open proposal per scenario: two copies of the same scenario would double the review and
  conflict with each other on merge.
- No gate at creation: a gate there would only repeat the merge gate, and it would keep a scenario
  with an error out of the review that is meant to show it.
- The refresh as a merge commit: rebasing the scenario would rewrite its commits, which
  comparisons, snapshots taken from it and clones refer to (ADR-0004).

Alternatives considered: the scenario branch as the proposal (two writers, a moving reviewed head);
merging a scenario into `main` directly without a proposal (no review; never); "Vorschlag nachziehen" now (later, without migration); KeyUsers proposing their
own scenarios (a scenario's paths are not a department's); refreshing a scenario by rebase or from
any ref (rewrites commits).

## Update 2026-11-14

Update 2026-11-14 ("refresh a scenario from a ref other than
`main`"): **a scenario is also refreshed from another scenario.** *Following
[ADR-0021](0021-one-write-path.md#update-2026-11-12-scenario-refresh) (the refresh gate: errors new
against both heads) and this ADR (refresh by merge,
[Update 2026-11-12](#update-2026-11-12)):* nothing new is decided; the refresh of a scenario from
`main` applies with the source scenario's head in place of `main`'s. It changes no decision above,
so it needs no superseding ADR.

- **The source** (`from` of the refresh, its preview and its conflicts) is `main` (the default,
  "Aus main aktualisieren" on the fork notice) or another `scenario/<slug>`. A snapshot, a proposal
  or a commit id is no source (400); the scenario itself holds itself already (422 `invalid_changes`
  `up-to-date`); a source that is gone is 404 `ref_not_found`.
- **The write** is the same merge commit on `scenario/<slug>`: first parent the scenario head,
  second parent the source's head, the message `Merge <source> into scenario/<slug>`, origin
  `merge`, audited, compare-and-swap on both heads in one ref transaction (409 `ref_changed` when
  either moved, for example when the source was archived meanwhile). The source does not move.
- **Who, conflicts and the gate** as for a refresh from `main`: Experts and admins with scope
  `commit` over `rest`; conflicts resolved per file (the scenario's side, the source's side or an
  edited text, markers never committed); an error blocks only when it is new against the
  scenario head and against the source's head, the scenario's renames mapped from the app's own
  commits.
- **Open proposals** that target the refreshed scenario see a moved target and become stale,
  exactly as after a refresh from `main`. Proposals that target the source are untouched.
- **The UI** picks the source in the ref switcher: "Aktualisieren aus …" on a scenario row opens
  a 520px dialog with "Quelle" (`main` and the other scenarios); without a conflict the refresh
  runs at once, a conflict opens the conflict dialog of the refresh from `main` with the source in
  place of `main` ([design reference](../design/README.md#szenario-abgleich)).

Why:

- Two scenarios that plan on each other (for example an ERP migration and a new plant that needs
  the new ERP) need the other's changes without waiting for them to reach `main`.
- The same rules as the refresh from `main`: a second set of gate or conflict rules for the same
  merge would be harder to explain and to test.

Alternatives:

- Snapshots as a source: a snapshot is a frozen state that `main` or the scenario it was taken from
  usually holds already; refreshing from that ref covers it.
- Proposing the source scenario to the target scenario instead: a proposal reviews each change,
  while a refresh brings a planning state in at once, as the refresh from `main` does.

## Update 2026-11-14

Update 2026-11-14 (the operations review's crash gaps): the startup reconcile above names
two more repairs, in (e) and in (b). *The fix:* it records
what the reconcile does (`reconcile()`, `finishCrashedCreate` and `recordCrashedMerge` in
`apps/server/src/proposals/recovery.ts`) and changes no decision, so it needs no
superseding ADR, as the updates of [2026-11-07](#update-2026-11-07) and
[2026-11-08](#update-2026-11-08).

- **(e), the branch ahead of the base.** The write order above is row, branch, commit, and then
  the database writes of the create (the row's head, the `created` event). A crash between the
  commit and those writes left an open row without a `created` event whose branch holds the
  commit. (e) covered only the branch at the base, so such a row stayed as it was: the review
  answered with the base as its head, and the author, who got a network error, created the
  proposal a second time.
  - The create wrote exactly one commit onto the base. So a branch head whose only parent is the
    row's base, with no archive ref and no close intent, finishes the create: the row's head
    becomes the branch head and the timeline gets its `created` event (the creator, the commit,
    the row's creation time), in one transaction. The proposal stays open and works as any other.
  - Any other head without a `created` event (more than one commit, another parent) has no
    explanation in the write order. It is logged as an error for an admin and left as it is; the
    reconcile never guesses, as in [Update 2026-11-08](#update-2026-11-08).
  - **Interview proposals are left out** (origin `interview`): their submit has its own
    durable recovery ([ADR-0022](0022-semantic-edit-operations.md), the 2026-11-08 amendment),
    which runs before this reconcile and checks far more than one commit on the base.
  - **Not restored:** the operations a guided form stored for the proposal, its change summary and
    the `app_commits` row of the commit. The review shows the changed files, as for an upload, and
    the commit's rename trailers stay unread, as a pushed commit's. The crash lost what these
    are written from; the commit and its files are complete.
  - The commit's audit event, which a create records right after the ref moved, is added when the
    audit log misses it: as the server's (no actor, the row's origin, none → head, the changed
    paths), since the transport of the create is not stored. The `created` event names the
    creator.
- **The audit repair of an applied merge intent.** A merge moves the target first and records the
  target's ref update (the audit event and the `app_commits` row) after it. A crash in between
  left the merge commit on the target with neither, so the audit log missed who moved `main`.
  Every applied merge intent ((b), (d), (f), and a close that a later read or write finishes) now
  checks the audit log for a ref update of the target to the merge commit and records both when
  it is missing: from the merge's first parent to the merge commit, the paths the merge changed,
  the proposal's number, and the intent's actor over its transport, else the server (an intent
  without actor). The check and the write run under the proposal's lock, so a merge in
  flight gets no second event.
  - The repaired event carries the time of the repair, not of the merge; the merge commit and the
    `merged` event keep the merge's time.
  - A service that cannot read the audit log repairs no audit event: it cannot tell a missing
    event from a recorded one, and a duplicate would be worse than a gap.
  - A failure of the repair is logged and never stops the close.
- Alternatives: recording the two repairs only in `reconcile()` and `apps/server/CLAUDE.md` (the
  reconcile's owner is this ADR, and an ADR reader would not find them);
  deleting the row and the branch of a create that reached its commit (the author's work would be
  lost although git holds it); restoring the stored operations and the `app_commits` row from
  the commit (the operations cannot be derived from the files, and a row written without the
  create's own facts would claim more than the server knows).

## Update 2026-11-15

Update 2026-11-15 (decided by the maintainer: "a merged proposal's review page
offers „Gegenänderung vorschlagen" (Experts and admins, Expert mode) that creates a NEW proposal
whose changes revert the merged proposal's changes on the current target head … refused with a
clear reason when later changes conflict. The original history is kept; the new proposal is
reviewed like any other (origin `review`, linked to the original)"): **a counter-change of a
merged proposal.** Until now a merge was final and its undo was an opposite change made by hand,
in the Editor or as a new proposal (the review guide). This update records how the app makes that
opposite change itself. It adds an action and changes no decision above: a merge stays final,
history is never rewritten, and the counter-change is a proposal like any other. The points the
decision left open are *following ADR-0021 (one write path, "commit what you
saw"), ADR-0025 (`.bpmn` whole) and this ADR's merge and scenario rules*.

- **What it is:** a new `proposal/<n>` whose one commit takes back what the merge of `#<m>`
  brought into its target. The change is the **revert of the merge commit's first-parent diff**
  (its first parent `M^1` → the merge commit `M`), laid onto the **current** target head `H`,
  never onto the head of the merge: later changes on the target stay.
  - Computed as `git revert -m 1` would, without a working tree: an unreachable commit `R` on top
    of `M` with the workspace files of `M^1` (no ref ever points to it), then `git merge-tree
    --write-tree H R`, whose merge base is `M`; `.bpmn` files and the texts of documents merge whole
    (ADR-0025, ADR-0049: one that a later change and the revert both change is a conflict). The workspace files that
    differ between `H` and the merged tree are the change set (`FileChanges` on `H`).
  - It then goes through the **one write path** as any create does (`ProposalService`'s create:
    the change set's limits, `authorizeChange` `propose` onto the target on its paths, the base on
    the target, the "no new errors" gate against `H`, one commit by the Expert, its audit event).
    A counter-change that would bring new errors (a later change uses an element the merge added)
    is refused with them (`compile_errors`, `introduced`), and nothing is created.
- **Refused, nothing created, with a clear reason:**
  - later changes on the target touched the same lines (or the same `.bpmn` or document): 409
    `merge_conflict` with the conflicting files (`MergeConflictDetails`). The app never resolves
    a counter-change's conflict; an Expert makes that opposite change by hand, as before;
  - the target head is no longer the `expectedTargetHead` the dialog showed: 409 `ref_changed`
    (`{ expected, actual }`, "commit what you saw");
  - the target already holds none of it (every file as before the merge, for example after an
    earlier counter-change was merged): 422 `invalid_changes` `no-changes`;
  - a counter-change of `#<m>` is still open: 409 `proposal_open` naming it (one open
    counter-change per merged proposal, as one open proposal per scenario);
  - `#<m>` is not merged: an open one is 409 `proposal_open`, a declined or withdrawn one 422
    `invalid_changes` `no-changes` (nothing of it reached the target);
  - its target is gone (an archived scenario): 404 `ref_not_found`; its merge commit is not on the
    target's history: 422 `invalid_changes` `base-not-on-target`.
- **The dialog shows the actual change before anything is written:** `GET
  /api/v1/proposals/:m/counter-change` answers the target, its head, the merge commit, the files
  the counter-change would change (added, changed, deleted) or the conflicting files, and an open
  counter-change. It moves no ref (the unreachable `R` and the merged tree are objects that git's
  maintenance prunes), so a token needs `read`; the gate runs on the create. The new proposal's
  review then shows the semantic diff and the diagnostics delta as for every proposal.
- **Who:** Experts and admins over `rest` with the token scope `propose` (it creates a proposal and
  writes no target; the merge of the counter-change needs `commit`, as every merge). KeyUsers,
  viewers, grant-only principals, MCP, the interview and AI never (403); in the UI only in Expert
  mode, a presentation preset (core invariant 8).
- **Origin `review` and the link:** the row's origin is `review` and its `originRef` is the
  number of the merged proposal (`"12"`), in the summary as `counters: 12`; the merged proposal's
  detail lists its counter-changes (`counterChanges`, any status, oldest first). An `originRef` of
  a `review` proposal names no grant, so it never widens a grant-only reader's view
  ([Permissions](#permissions)). The commit carries `C4visual-Origin: review`, its message the
  title and a line naming `#<m>` and the merge commit; no `C4visual-Proposal` trailer, which only
  a merge carries.
- **The original stays as it was:** merged, read-only, its archive ref and its merge commit kept;
  no event is added to its timeline (a closed proposal takes none). Merging the counter-change
  writes a second merge commit, so `git log --first-parent` shows both. A counter-change of a
  counter-change is again the revert of its own merge.
- **Not carried over:** renamed keys. A merge that renamed an element by F2 is taken back as a
  removal plus an addition in the counter-change's review; the files are right, only the review
  counts two changes.

Why:

- A new proposal instead of a direct revert on the target: the counter-change is reviewed, gated
  and merged like every change (ADR-0021), and the original history is never rewritten.
- The current target head, not the merge's: reverting onto the merge's head would also take back
  every later change, or need a rebase.
- Refusing conflicts instead of offering a resolution: a counter-change with a conflict mixes an
  undo with later work; the person who knows that later work makes the opposite change by hand,
  and the app never implies that a merge can always be reversed automatically.

Alternatives considered: a git revert pushed by an Expert (possible before and still, but nothing
checks it against the gate before the push); a reopen of the merged proposal (closed states are
final); a revert commit straight onto the target with the `commit` scope (no review); a
counter-change with conflict resolution (the refresh's resolution dialog; later, if needed).

## Update 2026-11-16

Update 2026-11-16: **a refresh may also edit files the merge does not
conflict on.** *Direction decided by the maintainer: when a refresh (a proposal's
"Aktualisieren", a scenario's "Aus main aktualisieren" or "Aktualisieren aus …") is refused only
because the merge result brings new errors, the refresh dialog lets an Expert open the files the
errors point to, also non-conflicted ones, in the existing compare editor and send them as
resolutions; the gate checks the edited result again; compare-and-swap on both heads, the payload
limits and the gate stay. The details below are following this ADR's rules for
conflict resolutions and [ADR-0021](0021-one-write-path.md) (one write path, the refresh gate).*
It widens what [Refresh and scope](#refresh-and-scope) allows a resolution to name and changes no
other decision, so it needs no superseding ADR.

Before, the resolutions had to cover exactly the conflicting files: a clean textual merge that
brought a reference error (the proposal references an element the target removed) could only be
fixed by changing the proposal first or by merging with git.

- **An edit of the merge result** is a resolution with an edited text (`content`) for a path the
  merge does not conflict on. The body stays the same (`resolutions` of the refresh, its preview
  and a scenario's refresh); a conflicted path still needs exactly one resolution, and `take`
  stays for conflicted paths only (`invalid_resolution` `not-conflicted`).
- **Which paths:** a workspace file (`c4visual.json`, `*.c4v`) that the merge result holds as a
  regular UTF-8 text file. Not a `.bpmn` (`whole-file`: [ADR-0025](0025-bpmn-modeler-saves.md)
  saves a diagram only whole) and not the text of a document (`whole-file` too, ADR-0049), not a path the merge result lacks (deleted on a side, or never
  there), and not a binary file, a symbolic link or a file outside the workspace layout
  (`invalid_resolution` `not-in-merge`). The rules of every edited text hold: no conflict markers
  (`conflict-markers`), well-formed Unicode (`not-unicode`), one resolution per path
  (`duplicate-path`). An edit never creates, deletes or moves a file.
- **Who:** the rights of a refresh with resolutions, unchanged: Experts and admins with the
  `commit` scope over `rest` (a proposal's resolve right, a scenario's refresh right). The edited
  paths also pass `authorizeChange` for the caller (the path rules; an Expert's role covers every
  workspace path), so a resolution never names a path the caller could not change.
- **Limits:** every edited text, of a conflict or of a non-conflicted file, counts towards the
  change set's `maxBytes`, and the edited non-conflicted files towards its `maxFiles`
  (`payload_too_large`).
- **Gate and write:** the gate judges the edited result against both heads exactly as before (an
  error blocks only when neither head has it; no override). The write is the same one merge
  commit on the refreshed branch with the edits in its tree (origin `merge`, compare-and-swap on
  both heads in one ref transaction, audited with the paths it changes). Nothing else writes.
- **The preview names what to edit:** when the gate refuses, the refresh preview also answers
  the merge result's text and the target's text of each file the blocking errors point to that is
  not conflicted (`editable`: workspace text files except `.bpmn`, up to 1 MiB each
  (`MAX_CONFLICT_TEXT_BYTES`), at most 20 files, sorted by path), so the dialog opens them without
  a second read. The texts come from the compiles the gate already read.
- **Scope after the edit:** an edited file differs from the target afterwards, so it counts as
  the proposal's own change (`changedPaths(mergeBase(target, head), head)`), as an edited
  conflict text does. A KeyUser author whose departments do not cover it can no longer add
  commits or refresh; the proposal stays open for review ([Permissions](#permissions)).
- **The UI** (docs/design/README.md, Prüfung and Szenario-Abgleich): the refresh dialog lists
  each non-conflicted file a blocking error points to in the conflict box, with the segmented
  control "Ergebnis der Zusammenführung | Im Vergleich bearbeiten" (the target's text on the
  left, the edited merge result on the right); a refresh that runs at once and is refused for new
  errors offers Experts in Expert mode the text button "Dateien im Vergleich bearbeiten" (Edit the
  files side by side), which opens the same dialog.

Why:

- The error exists only in the merge result: neither side can fix it alone without undoing what
  it changed, and the Expert who refreshes sees both sides in the dialog already.
- The same resolutions, rules and gate as a conflict's edited text: a second channel for the same
  merge would be harder to explain and to secure.

Alternatives:

- A follow-up commit after the refresh: the gate refuses the refresh, so there is nothing to
  follow up on.
- Any path of the repository, or creating files: an edit that adds, deletes or moves a file is a
  change of its own and belongs to a proposal or a commit, not to a merge.
- Edits without the gate (an override): ADR-0021 has none, and the refresh must not bring errors
  that neither head has.

## Update 2026-12-02

The write order above stays; this update closes the gaps a failure in the middle of a write left
(found in a code review; `test/proposal-recoverable-writes.test.ts`).

- **Archive and deletion together:** a close and a merge archive the head under
  `refs/archive/proposal/<n>` (create-only) and delete the branch with CAS in **one ref
  transaction** (`GitWorkspace.archiveBranch`, as a scenario's archive), so a failed close leaves
  no archive ref behind. An archive ref already at the head (left by a close of an earlier
  version) is kept and only the branch deleted; one at another commit, which no write can replace,
  refuses a close or a merge **before its intent** (409 `conflict` naming the archive ref, the
  commit it holds and the proposal head), so the target never moves for a proposal whose close
  could not finish; both commits stay for an admin to compare before removing anything (the
  owner's decision). Case (d) of the startup reconcile stays for such leftovers; for a
  merge's intent it finishes as (f) does, and an intent is never applied as merged without its
  merge commit on the target.
- **One transaction per set of records:** a close's status and closing event, an append's stored
  operations, row and `committed` event, a refresh's row and `refreshed` event, and a follow's
  row and event (its audit event right after the ref moved, before them). A failed close leaves
  the row open with its intent, which the existing repairs finish.
- **Write intents:** an append, a refresh and a follow record a **write intent** before the
  branch moves (`proposal_write_intents`: the head it starts from and the head it moves to, the
  actor, origin, token and transport, the review-state reset, an append's operations, a
  refresh's target head, a follow's base), as a close records its close intent; an append's and a
  refresh's once the commit object exists (`beforeRefUpdate`). Their records then delete it in
  the same transaction. One left behind is finished from it by the next read or write of the
  proposal, a push's `pre-receive` or the startup reconcile: the records exactly as the write would
  have stored them (who made it, the operations, the review-state reset, so the ADR-0026/0041
  replay and the reviewers' queue stay right), the commit's `app_commits` row (so its renames
  count in the review and the compare), and the audit when the log misses it. One whose head
  never reached the branch is removed. Every change of the proposal (a commit, refresh, follow,
  close, merge, comment, Rückfrage, text edit, push) finishes them first and is refused while that
  fails, so no newer state is recorded over a pending write and no proposal closes with a saved
  edit missing. Finishing never rewinds: the intent sets the head only while the branch is at its
  commit and the row still names its parent, and its review-state reset only while the row did not
  change after it; else it adds only its own event, operations and `app_commits` row. Nothing is guessed from a commit's shape or
  trailers.
- **Pushes:** a push onto a proposal whose newest close intent is a merge's finishes that close
  first, as an app write does, and is refused as onto a closed proposal when it finished or
  cannot finish now: moving the branch would make the close impossible.
- **Reconcile per row:** one proposal whose repair fails is logged for an admin and left as it
  is; the others are still repaired. A close reason with U+0000, which no text column holds, is
  stored without it, so an intent written before the contract refused it can still be applied.

Why: each of these was a state no later write or startup repaired (a proposal that could never
close, a merge on `main` that never closed, a commit without its event, a startup repair that
stopped at the first failure).

Alternatives:

- Replacing an archive ref left at another commit: archive refs are create-only, and which head
  a closed proposal keeps must not depend on a repair's guess; the leftover stays for an admin.
- Recording a lost head from its shape (one app commit on the stored head, a head on the
  scenario's history) after the fact: it cannot know who wrote it or the operations it was planned
  from, so a KeyUser's replay and the review state would be lost. The intent costs a table and
  a migration, as the close intent's guarantee did.

## Update 2026-12-26

Update 2026-12-26 ([ADR-0049](0049-documents-belong-to-processes-and-steps.md), #553): the text of a
document (a `.md` file below `departments/<id>/` or `catalog/`) is taken whole, as a `.bpmn` is.

- **Changed on both sides**, it is one conflict with two whole texts, also where git could merge the
  lines: in the review, the merge, the refresh of a proposal, the update of a scenario and a
  counter-change. An edited mix of both is refused (`invalid_resolution` `whole-file`).
- **Changed on one side only**, it is taken without a question.
- **What the dialog starts with:** when a **scenario** is updated from its source, the scenario's own text
  is preselected (`preselected` of a conflict): it was written for the state the scenario plans. When a
  **proposal** is refreshed, nothing is preselected and an Expert chooses. A `.bpmn` has no preselection in
  either. The refresh itself always needs the resolution.
- **Which texts had changed on both sides** when a scenario was updated is read from the merge commits
  that brought the source in: their merge base, the text on both sides and the merged one
  (`documentUpdates`). No table and no trailer, so it survives a restore and covers a merge that came by
  git push, where the merged text may equal neither side. The app shows the list from 0.6.1 on.
- **A text that cannot be read** (not UTF-8, from before spec 1.6) can be the side taken, and stays as it
  is. A counter-change cannot write such a text back, nor one whose name the app never writes: it leaves
  them out and names them (`omitted`).
- **Before:** every `.md` file merged by lines, as it still does outside those folders.

## Update 2026-12-27

Update 2026-12-27 ([ADR-0049](0049-documents-belong-to-processes-and-steps.md), #564): up to 50 Word files become
documents in one go, and nobody opens 30 review pages for them.

- **Several proposals, never a commit**, for an Expert too: one per process, one per department for its documents
  without a process, one per system (its modules included), one for the systems as a whole. Two proposals that write
  to the same place in a `.c4v` file would conflict, and a document goes directly behind what it describes. So the
  proposals of one import merge in any order. Where two of them would still touch, for example in declarations of one line
  each below each other, they are one proposal. Files sent later join the import's open proposal for the same document or place, or one
  that is up to date for the same process, department or system. When that proposal lacks something newer that a file needs,
  it is refreshed first.
- **Each is an operation proposal** (ADR-0022) with the texts as its extra files, its own gate and its own
  authorization. Its origin is `import`, and `originRef` is the id of the import; a spreadsheet's import has none. The
  API answers it as `import`, and the list of proposals can be filtered by it.
- **Ids and file names** are chosen by the server, unique on the target and among the documents of open operation
  proposals for it, by one request at a time. A proposal made of files (upload, editor, git push) is not looked into:
  a clash with one of those shows at the merge, as ever.
- **One that is refused stops no other.** Its files stay in the import with the reason. A request starts new steps for
  20 seconds and answers what is left, which the client sends again; so no proxy gives up on a long answer, and a
  closed browser loses nothing that was not sent.
- **Merging several in one go** (`mergeImportProposals`): an Expert or admin, from a login session, marks proposals in
  the list filtered by one import. The server merges them one after the other through the same `merge` as a review page:
  each at the head the Expert saw, onto the target as it is then, with the gate, a merge commit and the audit entries of
  its own. One that conflicts or is refused stays open and is named with its reason.
- **Only proposals that hold nothing but documents**, because nobody opens their review. This is decided from what is
  recorded: every commit of the proposal was planned from document operations alone and came with no file but texts, and
  the change of the model shows documents only. A later commit from the editor, a push or a resolved conflict takes a
  proposal out of this; it is merged from its review page.

Rejected: one proposal for the whole import (a single conflict or a question about one text would hold up fifty) and
merging as part of the import (nobody but the person who brings them in would have seen them).

## Update 2026-12-27 (documents of a department)

Update 2026-12-27 ([ADR-0051](0051-departments-approve-their-own-documents.md), #569): the rows Merge, Decline and Rückfrage
of the [permissions](#permissions) get their first right for a KeyUser.

- **When:** the proposal changes nothing but documents of a department of theirs. The server compares the target's head with the
  merge result each time; ADR-0051 has the conditions.
- **Not:** a proposal made from a scenario, one that conflicts with its target, or marked proposals of an import in one go.
  Refreshing with resolutions, adding commits to somebody else's proposal and the counter-change stay as they were.
- **What clients learn:** an open proposal says which department can approve it (`approval`), or why only Experts can, and whether
  the caller may. The answer is kept for the pair of heads (`proposal_document_checks`) and computed in the background; no list
  compiles.
- **Before:** Experts and admins only.
