# ADR-0046: KeyUsers commit the review status of their own department's processes directly

- **Status:** Accepted
- **Date:** 2026-12-12
- **Amends:** [ADR-0007](0007-editing-dsl-and-guided-forms.md) (KeyUser changes are change
  proposals: one operation is now committed directly) and
  [ADR-0021](0021-one-write-path.md) (`authorizeChange` allows that one `commit` below the role
  `expert`).
  **Builds on:** [ADR-0009](0009-first-class-domain-concepts.md#update-2026-12-12-review-status-of-a-process)
  (the well-known property `review_status`), [ADR-0022](0022-semantic-edit-operations.md#update-2026-12-12-the-review-status-of-a-process)
  (the operation `setProcessReviewStatus`), [ADR-0026](0026-keyuser-maintained-by.md) and
  [ADR-0041](0041-keyuser-fields-of-department-data.md) (the two proposal exceptions this one
  sits beside).
  **Beside it:** [ADR-0051](0051-departments-approve-their-own-documents.md) (2026-12-27: a KeyUser merges a proposal
  that changes nothing but documents of the own department)

## Context

A process has a name and a `lifecycle`, which says whether it runs in the company. Nothing said
how far its **modelling** has got. In the review sessions of the first companies the teams
therefore renamed processes („Angebot erstellen (Entwurf)“ → „Angebot erstellen“) to mark them as
ready. Story #402 adds the well-known property `review_status` (`draft` Entwurf, `in_review` In
Abstimmung, `approved` Abgestimmt, `rework` Überarbeitung nötig) and a status chip on the process
page.

The status is set *in* the discussion: the department and IT walk through a process, agree, and
mark it „Abgestimmt“. Under ADR-0007 every KeyUser change is a change proposal an Expert reviews
and merges. For this one fact that turns a two-second click into a review round trip for the very
people who just agreed in the room, and a proposal per process would flood the review queue
during a review session. The owner decided on 2026-12-12: Experts, admins **and the KeyUsers of
the process's own department** commit the status directly, every change is logged, and the
process page shows its history.

## Decision

- **One operation, committed directly.** A dedicated route (`setProcessReviewStatus`, `POST
  /api/v1/refs/:ref/elements/:key/review-status`, `main` or a scenario) takes only a process
  and a status (`null` removes it). The server plans exactly one `setProcessReviewStatus` itself
  (never a batch the client sends) and asks `authorizeChange` for a `commit` with the request's
  `reviewStatus` exception: the caller vouches that the change is that one operation the server
  planned. `authorizeChange` then allows a KeyUser's `commit` when every planned path lies in
  `departments/<id>/**` of the KeyUser's departments (the planned path is the process's
  department file), over `rest` only. Experts and admins commit as always. A KeyUser of another
  department is refused (`department`).
- **Nothing else rides along.** A batch that holds anything besides the one status operation is
  no exception: a KeyUser's form save that combines the status with another edit stays a
  proposal, and so do the interview and MCP, which always propose (invariant 10).
- **The one write path otherwise unchanged** ([ADR-0021](0021-one-write-path.md)): the "no new
  errors" gate, compare-and-swap with re-planning, the commit's author (the person), the origin
  trailer (`form`), the `ref-update` audit event. The same status as before writes nothing.
- **Logged.** Every change of a status through an operation writes one audit event
  `process-review-status`: the actor and their role then, the process key (never its name), the
  old and new status, the ref and the commit, and the channel (the transport: the web app's
  `rest`, `mcp`, `interview`). Besides this route, an Expert's form commit that holds the
  operation and the merge of a proposal record it (the merge with the proposal's channel: every
  status the merge changes, whether operations, the editor, an upload or MCP wrote it, under the
  keys after the proposal's renames; #424). Administration · Protokoll shows it as „hat den Status
  von <Prozess> von Entwurf auf Abgestimmt gesetzt“ (kind „Prozessstatus“).
- **„Statusverlauf“.** The process page shows every change of the status, newest first, to
  everyone who can read the process: from these events, and for a commit without one (a plain git
  push, the editor) from the git history with the commit's author. It follows the process's
  renames and moves the app recorded, names a change a merge brought in by that change's event,
  and says when it could not read the whole history (#424). The model holds no "approved
  by" or "approved on": the log and git answer that.
- **Token scope `commit`.** KeyUsers' API tokens carry no `commit` scope (ADR-0024), so a KeyUser
  sets the status from a session; Experts and admins also with a token that has it. The exception
  holds for a session only: a KeyUser's token is refused (`token-scope`) even when it kept
  `commit` from an earlier Expert role (#424).
- **Never on an archived process** (`archived_process`), and never in the public demo (its
  visitors are viewers and only read, ADR-0037).
- **Not with an own scale.** A workspace that declares `propertyScale review_status` gets no
  built-in value from the route (`invalid_edit` `own_review_scale`, #424): the value would be
  outside its scale (C4V-VAL-003). The chip reads it only; the editor sets it.
- **A status text** longer than 200 characters is cut to 200 in the answer, the „Statusverlauf“
  and the audit event (#424).
- **The interview** sets `draft` on every process it creates and may propose `draft` or
  `in_review` for its own department's processes, never `approved` or `rework`
  ([ADR-0017](0017-interview-assistant.md#update-2026-12-12--review-status)).

## Why this is safe

- **One closed-list property:** the operation writes one `properties` entry of four values or
  removes it, with one targeted text edit; no other text of the file changes, and the gate still
  refuses a change that introduces errors.
- **Own department only:** the planned path decides, as for every KeyUser proposal; the
  exception widens the *action* (commit instead of propose), never the department scope.
- **Logged and visible:** the audit event, the commit's author and the „Statusverlauf“ say who
  changed what when.
- **Reversible:** a wrong status is set back with a second commit; the process page offers
  „Rückgängig“ for 10 seconds after a change.
- **No meaning beyond the review:** the status changes no view's content, no finding and no
  permission; „Abgestimmt“ is a statement of the people involved, not a gate.

## Consequences

- ADR-0007's sentence "KeyUser changes are saved as change proposals" has its first exception for
  a commit; ADR-0026 and ADR-0041 remain exceptions for *proposals* only.
- `authorizeChange` gets one more field on `ChangeRequest`, set only by the server's own plan of
  this route; no client can send it.
- One migration: the audit type `process-review-status` joins the table's type check.
- A KeyUser's status change lands on `main` without an Expert's look. A company that wants the
  four-eyes principle for „Abgestimmt“ reads it in the log and the history; an approval workflow
  with several approvers is not part of this decision.

## Alternatives considered

- **A proposal per status change:** consistent with ADR-0007, but too slow for a review session
  and it floods the review queue with one-line proposals; this is the reason for the exception.
- **The status in PostgreSQL** (an app setting like the colour profiles): fast and without a
  commit, but the status is a fact about the model that scenarios, snapshots and the diff must
  carry; app data would break invariant 1 and ADR-0004.
- **Experts and admins only:** the owner decided on 2026-12-12 that the department's KeyUsers
  set it too; they are the ones who agree in the session.
- **A general "KeyUsers commit small changes" rule:** harder to bound and to explain; one closed
  property is easy to audit.
