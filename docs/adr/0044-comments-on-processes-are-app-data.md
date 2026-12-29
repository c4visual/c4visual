# ADR-0044: Comments on processes and steps are app data

- **Status:** Accepted (comments on a process and its steps during reviews, with an analysis
  overview; #401)
- **Date:** 2026-12-12
- **Builds on:** root invariants 1 (git holds the architecture facts, PostgreSQL app data) and 3
  (keys are stable), [ADR-0008](0008-roles-department-scope-oidc.md) (roles and department
  scope), [ADR-0013](0013-mcp-server-and-ai-assistance.md) (MCP read tools),
  [ADR-0021](0021-one-write-path.md) (renamed-key trailers, the audit port),
  [ADR-0023](0023-change-proposal-workflow.md) (proposal comments, the generic `element_key`) and
  [ADR-0037](0037-public-read-only-demo.md) (the public demo reads only).
- **Amends:** [ADR-0023](0023-change-proposal-workflow.md): its note that comments on any element
  "can follow later" is answered here for processes and steps, in a table of their own.

## Context

A process is discussed with its KeyUsers on the process page, often presented in full screen
(#393). The meeting produces remarks: „Freigabe läuft hier eigentlich per Mail“, „Schritt 4 fällt
bei Rahmenverträgen weg“, „Lieferantenportal soll das ablösen“. A change proposal is too heavy for
that and needs edit rights; the people in the room are often viewers. The remarks must be quick to
write, survive a rename of the process, and be analysable later across processes and value
streams: what is open, where, of which kind.

## Decision

### App data in PostgreSQL, never in git

A comment is a remark about the model, not a fact of it. It lives in `element_comments` (the
anchor, kind, state, text, author, the head of `main` it was written on, a content fingerprint,
who set the state and when, the soft delete) with its replies in `element_comment_replies`; no
`.c4v` or `.bpmn` file changes, no commit, no proposal (invariant 1). Comments belong to `main`:
the process page shows them only on `main`, and scenarios, proposals, snapshots and demo refs
have none.

### Anchored by stable keys

The anchor is the process key (`element_key`, `process:<id>`, invariant 3) and optionally one
step: its BPMN element id or its DSL step id, checked on `main`'s head when written (a DSL step
of the process or a flow node of its BPMN file). The column is generic, so comments on systems,
Stammdaten or value streams can follow in the same table without a migration; this decision
covers processes and steps only.

### Kind, state and thread

Kind: „Änderungswunsch“, „Frage“, „Hinweis“ (the default), „Problem“. State: offen, erledigt,
verworfen, with who set it and when. Each comment has a short thread of replies. Texts are plain
text, 1-2000 characters, never rendered as HTML, never logged, never in the audit log. A process
holds at most 500 live comments and a comment 100 live replies (`PROCESS_COMMENT_LIMITS`; a write
past either is `conflict`, update 2026-12-12, #425), so no one account pushes a process past what
its page shows.

### Who may write, read, resolve and delete

Enforced on the server (REST and MCP, invariant 8):

- **Read and write:** every signed-in role with read access to `main`, viewers included: they are
  the people in the review. Reads take the token scope `read`, writes `propose`.
- **Resolve** (set the state): Experts, admins, and KeyUsers of the process's department (the
  department on `main`'s head; a removed process: Experts and admins only).
- **Delete:** the author while the comment has no reply, admins always; a reply its author or an
  admin. A delete is soft: the text is emptied at once and the row kept, an admin's delete of a
  comment empties its replies with it; a reply and its comment's delete lock the comment's row, so
  no reply lands under a deleted comment (#425); one
  `process-comment-delete` audit event names the comment, its process and the reply, never the
  text.
- **Public demo:** the visitor reads only; every write is refused (ADR-0037).
- The analysis page „Kommentare“ is shown to Experts and admins. The list itself is readable by
  every reading role, as the MCP tool is: comments are no secret of the Experts.

### Renames move comments in the same write; removals keep them

When a write onto `main` renames a process key, its comments move to the new key in the same
request, after the ref moved: an editor save with `renamedKeys` (the F2 rename) and a proposal
merged into `main` whose commits carry renamed keys (`proposalRenamedKeys`). `ModelService`
tells its rename listeners after `commitFiles` and `commitMerge` on `main`; the comment service
updates the rows in one transaction. A failed move is logged and the commit stands, as for the
audit. A git push's trailers are never trusted (ADR-0021), so a rename pushed over git leaves the
comments on the old key, shown as „Prozess entfernt“ until an Expert deals with them. A comment
written while its process is renamed is checked on the head under the same lock the move takes, so
it never stays on the old key; at startup, a comment whose key is no process on `main` follows the
renamed-key trailers of the app's own commits since it was written, for a process that stopped
before it moved them (update 2026-12-12, #425).
`renameProcess` (the interview's) changes the display name only, so the key and the comments stay.
Steps have no rename refactoring (their ids are BPMN ids); a step that is gone keeps its comments,
anchored to the old id. A removed process (`removeProcess`) or an archived one keeps its comments:
the overview shows „Prozess entfernt“ or „Prozess archiviert“.

### „Prozess seither geändert“

A comment records the commit of `main` it was written on and a fingerprint of the process then:
SHA-256 of the process's declaration without its source positions, key and id, and of its BPMN
file's text. The answer compares it with the process on `main`'s current head: a pure rename is no
change, a new name, a moved step or a changed drawing is. The review status (`review_status`,
ADR-0046) is left out of the fingerprint: setting it during a review changes no remark's subject
(update 2026-12-12, #425). Neither does who answers for the process (`business_owner`, update 2026-12-28, #727); a comment
written before that is compared in the earlier way as well, so that none reads as changed because of the upgrade.

### MCP and AI

The read tool `list_process_comments` lists them for every reading role, with the filters of the
overview (value stream, stage, department, process, kind, state, author, date, changed since) and
the counts per process and stage; there is no write tool. Comments do not reach the interview
assistant or any other AI provider call of the server; using them as context (#400, #397) needs
its own notice change.

### Export and retention

The overview downloads the shown rows as CSV (with `tableCsv`'s formula guard) or `.xlsx`. A
comment stays until it is deleted; there is no automatic expiry. BPMN exports never draw the
comment markers: an export shows the model. No mail is sent for comments (ADR-0036 unchanged).

## Consequences

- Reviews can note remarks without edit rights and without a proposal; the model stays clean.
- The comments of a renamed process follow it when the rename went through the app; a pushed
  rename needs an Expert's attention.
- Backups must include the database to keep the comments (as for proposals).
- A new kind of element to comment on is a feature on the same table, not a migration of it.

## Alternatives considered

- **Comments in git** (a `comments.c4v` or annotations in the DSL): would turn remarks into
  architecture facts, need edit rights and proposals for every remark, and put personal text into
  the history that is never rewritten.
- **Reusing `proposal_comments`**: those need a proposal number; a review remark has none.
- **Resolving changed-since by compiling the old commit**: exact, but a compile per distinct
  commit; the fingerprint answers the same question from the current head alone.
