# Audit log (`src/audit.ts`, ADR-0021, ADR-0024)

`listAuditEvents` is admin only and session only (a token never reads it; 403
`session_required`). Who changed which ref or access setting, when and through which origin; no
IP addresses.

- **Types** `AUDIT_EVENT_TYPES`: `ref-update`, `token-create`, `token-revoke`,
  `role-mapping-create`, `role-mapping-delete`, `proposal-redact` (an admin redacted a closed
  proposal's texts), `role-assignment-create`, `role-assignment-delete`,
  `sessions-end` (an admin ended every login session of one person), `comment-delete` (an
  admin deleted a comment on a closed proposal), `proposal-edit` (the author or a reviewer
  changed an open proposal's title or description), `login` (a sign-in: who, and how)
  and `login-failed` (failed local password sign-ins of one minute), and
  `interview-briefing-change` (an admin saved, restored or reset the interview's project briefing,
  ADR-0017 2026-11-16; kind `ai-settings`, the entry's optional `briefing` (`AuditBriefing
  { action, version, restoredFrom }`), never a text), and `interview-pending` (an invitation that
  waits for a first sign-in was created, revoked or bound, ADR-0017 2026-12-10; kind `interviews`,
  the entry's optional `pendingInvitation` (`AuditPendingInvitation { id, action, department,
  user, interviewId }`, `user` and `interviewId` on a bind only), never the address), and
  `interview-mail` (an invitation mail was queued, ADR-0036 2026-12-11; kind `interviews`, the
  entry's optional `invitationMail` (`AuditInvitationMail { interviewId, pendingId, department,
  user }`, exactly one id, `user` `null` for an address), never the address or the text), and
  `value-stream-report` (the AI made a value stream's review report, ADR-0045; kind `ai-settings`,
  the entry's optional `valueStreamReport` (`AuditValueStreamReport { id, valueStream, commit }`),
  never the report's text; a stored report returned again records nothing; actor `null` for a
  scheduled one), and `value-stream-report-schedule` (an admin set or turned off a value stream's
  weekly report, #398; kind `ai-settings`, the entry's optional `valueStreamReportSchedule`
  (`AuditValueStreamReportSchedule { valueStream, weekday }`, `weekday` `null` when off)), and
  `value-stream-idea-draft` (an Expert asked the AI for a draft proposal from an idea of a review, #690; kind `ai-settings`, the
  entry's optional `valueStreamIdeaDraft` (`AuditValueStreamIdeaDraft { valueStream, commit }`), never the idea or the draft).
  **Kinds**
  `AUDIT_KINDS` (the page's "Art" filter): `model` (ref updates outside `proposal/*`),
  `proposals` (ref updates of `proposal/*`, a merge naming its proposal, `proposal-redact`,
  `comment-delete` and `proposal-edit` events), `role-mappings`, `api-tokens`, `role-assignments`, `sessions` (`sessions-end`, `login`, `login-failed`).
  `AUDIT_TRANSPORTS` =
  the server's transports (`rest`, `mcp`, `git`, `interview`).
- **`AuditQuery`** (strict; all optional): `kind`, `type`, `origin`, `transport` (`queryList`s),
  `ref` (exact short ref name), `actor` (a user id, UUID), `since` (inclusive) and `until`
  (exclusive) as `IsoDateTime`, `cursor` (`AuditEventId`, the `nextCursor` before), `limit`
  1-`AUDIT_PAGE_MAX` (200), `AUDIT_PAGE_DEFAULT` (50) when left out. Filters combine with AND,
  a list's values with OR.
- **`AuditUsersResponse { users }`** (`listAuditUsers`, admin and session only like the
  log): the people of the page's PERSON filter as `AuditUser`s, every user and every actor of a
  stored event who no longer exists (`deleted: true`, `displayName` `null`); by display name
  (case and accents ignored), the nameless after them, the deleted last, ties by id.
- **`AuditEventsResponse { events, nextCursor, retentionDays }`**: newest first (by recording
  order); `nextCursor` `null` on the last page; `retentionDays` is `C4V_AUDIT_RETENTION_DAYS`
  (`AUDIT_RETENTION_DEFAULT_DAYS` 365; 0 = never deleted), the page's subtitle.
- **`AuditEntry`** `{ id, at, type, actor, token, transport, origin, ref, old, new, paths,
  pathCount, proposal, apiToken, roleMapping, roleAssignment, redaction, sessions, comment, edit? }`: `actor` an `AuditUser { id, displayName,
  deleted }` or `null` (the server itself, e.g. startup token revokes); `token` the API token the
  actor used (`AuditToken { id, name }`); a ref update has `origin`, `ref`, `old` → `new` (`null`:
  created / deleted), up to `AUDIT_MAX_PATHS` (200) sorted `paths` with the full `pathCount`, and
  `proposal` (`AuditProposal { number, title }`) for a `proposal/*` ref or a merge; token events
  have `apiToken` (`AuditApiToken { id, name, owner, scopes, expiresAt }`, the last two on
  create), role-mapping events `roleMapping` (`AuditRoleMapping { id, group, role, department }`),
  role-assignment events `roleAssignment` (`AuditRoleAssignment { id, user, role, department }`,
  `user` an `AuditUser`),
  a `proposal-redact` event `proposal` and `redaction` (`AuditRedaction { fields }`: the redacted
  `ProposalRedactableField`s in `PROPOSAL_REDACTABLE_FIELDS` order, never their text), a
  `sessions-end` event `sessions` (`AuditSessions { user, count }`: whose, how many were open), a
  `comment-delete` event `proposal` and `comment` (`AuditComment { id, status }`: the comment's
  `CommentId` and the proposal's `ProposalStatus` at the delete, never the text), a
  `proposal-edit` event `proposal` and the optional `edit` (`AuditProposalEdit { fields }`: the
  changed `ProposalEditableField`s in `PROPOSAL_EDITABLE_FIELDS` order, never a text; `edit` is
  left out on every other event, as `interview` is), a `login` or `login-failed` event the
  optional `login` (`AuditLogin { method, count }`: `AUDIT_LOGIN_METHODS` `local` | `oidc`;
  `count` 1 on `login`, the failed attempts of the minute on `login-failed`, whose `actor` is
  `null`; never a user name tried or an address).
  `AuditProposal.title` is the current title, `null` when the proposal is not stored or its title
  was redacted. Fields of other types are `null` (`paths` empty).

## `process-comment-delete` (ADR-0044)

A deleted process comment or reply: `processComment { id, process, reply }`, never the text; kind
filter `process-comments`.
