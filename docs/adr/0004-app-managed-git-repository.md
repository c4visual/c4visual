# ADR-0004: App-managed git repository as source of truth

- **Status:** Accepted; extended by [ADR-0021](0021-one-write-path.md) (one commit per save,
  trailers, the write gate), [ADR-0023](0023-change-proposal-workflow.md) (proposal refs, merges
  and metadata), [ADR-0024](0024-api-tokens-and-git-access.md) (git clone and push over
  smart HTTP; pushed commits keep the author the client wrote) and
  [ADR-0031](0031-push-mirror.md) (the push mirror: refs, configuration, triggers); amended by
  [ADR-0035](0035-read-only-demo-refs.md) (the read-only demo refs `refs/demo/*` beside real
  data)
- **Date:** 2026-11-04
- **Updated:** 2026-11-11, archived scenarios and the audit origin of ref creations (a
  clarification following ADR-0008 and ADR-0021; see [Update 2026-11-11](#update-2026-11-11));
  2026-11-12, the archive name of a slug archived again (a clarification; in the same section);
  2026-11-12, a scenario refreshed from `main` and kept after its proposal is merged (see
  [Update 2026-11-12](#update-2026-11-12)); 2026-11-15, private archive discovery and
  original-name restore (see [Update 2026-11-15](#update-2026-11-15)); 2026-12-26, Markdown files in
  the repository, pictures and approvals in PostgreSQL ([ADR-0049](0049-documents-belong-to-processes-and-steps.md);
  see [Update 2026-12-26](#update-2026-12-26)) and the section [Current decision](#current-decision)

## Current decision

What holds after the update of 2026-12-26, in short; the sections and ADRs named are the detail and the
record. Rewrite it with every update ([the ADR rule](README.md)).

- **One bare git repository per install** is the source of truth. Every save is one commit, written with
  plumbing and compare-and-swap, without a working tree ([ADR-0021](0021-one-write-path.md)).
- **Refs:** `main` (Ist), `scenario/<slug>` (Soll), `proposal/<n>` ([ADR-0023](0023-change-proposal-workflow.md)),
  frozen `snapshot/<slug>` tags, hidden `refs/archive/*` and read-only `refs/demo/*`
  ([ADR-0035](0035-read-only-demo-refs.md)).
- **Scenarios** are refreshed from `main` by a merge commit, kept after their proposal is merged, and
  archived and restored by Experts and admins without losing a commit.
- **Workspace files** are small texts: `c4visual.json`, `.c4v`, `.bpmn` and, from spec 1.6, the `.md` files
  of documents ([ADR-0049](0049-documents-belong-to-processes-and-steps.md)). No binaries.
- **PostgreSQL** holds app data and derived caches: people, sessions, comments, proposal metadata, and the
  pictures and approvals of documents. A restore from the repository alone brings the files back, not
  these.
- **Access from outside:** git over smart HTTP ([ADR-0024](0024-api-tokens-and-git-access.md)) and an
  optional push mirror ([ADR-0031](0031-push-mirror.md)).

## Context

DSL and BPMN files need history, named versions, as-is/to-be scenarios (e.g. ERP migration
planning) and reviewable change proposals. KeyUsers must not need git knowledge; Experts want
standard tooling.

## Decision

- The server owns **one bare git repository** per install. Every upload, edit or merge is a commit
  authored by the authenticated user.
- **Refs:** `main` = current state (Ist); `scenario/<slug>` = to-be scenarios (Soll);
  `proposal/<id>` = change proposals; tags `snapshot/<slug>` = frozen named versions.
- **No working tree.** Writes use git plumbing (`hash-object`, `mktree`, `commit-tree`) and
  `update-ref <ref> <new> <old>` as compare-and-swap for safe concurrency. Merges use
  `git merge-tree --write-tree` (requires git ≥ 2.38). Git runs as a CLI subprocess.
- **Semantic diff** between refs is computed on compiled models, not on text.
- **PostgreSQL** holds only app data (users, roles, sessions, comments, proposal metadata; from spec 1.6
  the pictures of documents and who approved a text, [Update 2026-12-26](#update-2026-12-26)) and derived
  caches (compiled model per commit SHA; the search index first planned here was never built).
- Optional **push mirror** to an external remote (GitHub, GitLab, Azure DevOps). Expert clone/push
  over smart HTTP is part of the write paths (ADR-0024).

## Consequences

- Full history, blame and standard backups (`git bundle`); architecture content can be restored from
  the repo alone, except the pictures of documents ([Update 2026-12-26](#update-2026-12-26)).
- The Docker image must include git. Concurrency conflicts surface as CAS failures and are retried.
- Large binaries don't belong in the repo (BPMN, DSL and Markdown are small text files).

## Alternatives considered

- **External git as the source:** the app pulls via webhook. Good for git-savvy IT, but needs
  existing git hosting and is harder for KeyUsers.
- **Database revisions:** no git knowledge needed, but no standard tooling (clone, blame, pull
  requests) for Experts.

## Update 2026-11-11

Update 2026-11-11 (following [ADR-0008](0008-roles-department-scope-oidc.md)
and [ADR-0021](0021-one-write-path.md)): scenario and snapshot management. Two details the
decision above leaves open are recorded here.
They change no decision, so they need no superseding ADR.

- **Archived scenarios.** Experts and admins manage scenarios (ADR-0008), which includes retiring
  one. Archiving creates `refs/archive/scenario/<slug>` (create-only) at the scenario's head and
  deletes `scenario/<slug>`, both with compare-and-swap (in one `update-ref` transaction,
  `GitWorkspace.archiveBranch`), as closing a proposal moves its head to
  `refs/archive/proposal/<n>` ([ADR-0023](0023-change-proposal-workflow.md)).
  It is refused while an open proposal targets the scenario. Archive refs are excluded from the ordinary ref list and never
  cloned (the private archive index is the narrow 2026-11-15 amendment below); the commits stay in the repository. A slug can be re-created after its archive (by the
  API or a push) and archived again (clarified 2026-11-12): the first archive of a slug is
  `refs/archive/scenario/<slug>`, each later one `refs/archive/scenario/<slug>.<n>` with n one
  above the highest the slug has (`erp-2027.2`, `erp-2027.3`). A slug never contains a dot, so
  the names never collide, and every archived head is kept. Snapshots stay frozen: no route moves
  or deletes a `snapshot/<slug>` tag, and tag pushes stay refused
  ([ADR-0024](0024-api-tokens-and-git-access.md)).
- **Audit origin `ref`.** ADR-0021 audits every ref update. Creating a scenario or a snapshot and
  archiving a scenario are audited through the same `recordAudit` port with the origin `ref`,
  which the server sets; it is not one of the origins a client may send (`CLIENT_ORIGINS`).
  These ref changes write no file content, so the "no new errors" gate does not run on them.
- Why: deleting a scenario branch alone would leave its commits unreachable, so git could prune
  them; the archive ref keeps them, as it does for closed proposals. And a ref creation writes no
  commit with a `C4visual-Origin` trailer, so the audit row needs an origin of its own.

## Update 2026-11-12

Update 2026-11-12 ("Scenario refresh" and "After the proposal"): a scenario is kept in step with
`main`. The rules live in
[ADR-0023](0023-change-proposal-workflow.md#update-2026-11-12); two consequences for the refs
above are noted here. They change no decision, so they need no superseding ADR.

- **Refresh from `main`.** "Aus main aktualisieren" is a merge commit on `scenario/<slug>` (first
  parent the scenario head, second `main`'s head), written with `git merge-tree --write-tree` and
  compare-and-swap on both heads, never a rebase: the scenario's commits keep their ids.
- **The scenario is kept after its proposal is merged.** "Als Vorschlag für main" copies the
  scenario head to a new `proposal/<n>`; the merge into `main` neither moves nor archives
  `scenario/<slug>`. An Expert archives it as above whenever it is done, also while its proposal
  for `main` is open (that proposal targets `main`, not the scenario). When the slug is re-created
  later, a proposal from the archived scenario does not belong to the new one: it neither blocks
  the new scenario's "Als Vorschlag für main" nor shows in its note (ADR-0023 counts only the
  proposals created after the newest audit event that created `scenario/<slug>`).
- Why: the scenario may keep serving as the to-be plan after a first part of it reached `main`,
  and archiving it automatically would take that choice from the Expert.

## Update 2026-11-15

An Expert/admin-only, initially collapsed **Archived**
section in the scenario switcher, read-only opening and restoration under the original name.
This narrowly amends the earlier rule that archives are never listed; ordinary `/refs`, git
advertisements, clones and push mirrors still exclude `refs/archive/*`.

- New scenario archives keep the same hidden namespace and atomic archive-and-delete
  transaction. The archive ref now points to an annotated tag object at the original commit,
  recording the trusted user's signature and the archive date. These are customer workspace
  objects, not project release tags. Legacy direct-commit archive refs remain valid and their
  archive date is explicitly unknown; the commit date is not substituted. Each generation,
  including repeated archives of the same head, keeps its own immutable ref and metadata.
- A private Expert/admin index (scope `read`) lists those generations. Opening one uses the
  existing immutable commit URL and its read-only behavior, without exposing a new normal ref
  kind or a writable archive ref.
- Restoration (Expert/admin, scope `commit`) creates only the original `scenario/<slug>` when
  absent and keeps the archive. Under the existing target lock, one ref transaction verifies the
  exact raw archive object and creates the branch. An occupied name, changed source or unrelated
  history is refused without overwriting anything. Restoration writes no architecture content,
  compiles nothing, and is audited with origin `ref`, as a normal scenario creation.
- Archive dates survive a process stop and PostgreSQL recovery because their metadata is in
  Git. Audit remains the existing best-effort post-ref write: a process stop after Git changes
  can leave a missing audit event. No SQL migration or fictional date backfill is introduced.
  Restoration records a new branch creation under the existing proposal-association rule.
  That rule depends on the retained creation audit: when it is missing or pruned, the existing
  fallback can include historical proposals. This change introduces no cross-store audit recovery.

This follows ADR-0008's management role and the existing ADR-0021 ref-update audit policy. This amendment does not change snapshot or release policy.

## Update 2026-12-26

Update 2026-12-26 ([ADR-0049](0049-documents-belong-to-processes-and-steps.md), spec 1.6, #552): work
instructions, test cases and guides about systems are kept beside the processes and systems they belong
to.

- **In git:** their texts, as Markdown files below `departments/<id>/` and `catalog/`: a third kind of
  workspace file beside `.c4v` and `.bpmn`. The texts are small, need versions per scenario and proposals,
  and are architecture content like the processes.
- **In PostgreSQL, as app data:** their pictures, and who approved a text for which facts of its step.
  Before, PostgreSQL held remarks about the architecture (comments, proposals, AI reviews), but no part of
  its content. A picture is a binary, and one that shows personal
  data must be deletable for good, which git cannot do. An approval is a statement about a version, like a
  comment, not a fact of the model.
- **The cost:** a restore from the repository alone brings the texts back without their pictures and
  without who approved them. A backup needs both halves, as it already does for proposals and comments.
