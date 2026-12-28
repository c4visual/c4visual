# Audit log

What the audit log records, who reads it and how it is pruned.

## The audit log

**The audit log** (ADR-0021 "One audit port", `audit/store.ts`): the app's `recordAudit`
(`AppDependencies.recordAudit`, default `databaseAudit(db)`; tests pass their own to collect or
fail) inserts one `audit_events` row (migration `0007_audit_events`) per event, **one event per
action**. Events (`write/audit.ts`, types = the contract's `AUDIT_EVENT_TYPES`): `ref-update`
(every ref write: `commitFiles`, `ProposalService`'s branch creates and deletes, git
`post-receive`, `createScenario`, `archiveScenario` and `createSnapshot` with origin `ref` and
no paths, migration
`0023_ref_origin` widening the `audit_events` `origin` check; a proposal never carries `ref`, so
`proposals.origin` and its check use the contract's `PROPOSAL_ORIGINS`, typed `ProposalOrigin`;
`proposal?` names the proposal a merge brought in), `token-create` and
`token-revoke` (id, name, owner; scopes and expiry on create), `role-mapping-create` and
`role-mapping-delete` (the mapping as it was), `role-assignment-create` and
`role-assignment-delete` (migration `0010_role_assignment_audit`: the assignment as it
was; `details.ownerId` is the user it is for), `proposal-redact` (`proposal`, `fields`,
the proposal's `status`; never a text), `sessions-end` (migration
`0011_sessions_end_audit`: `details.ownerId` is the user whose sessions ended, `count` how many
were open; recorded also when none was), `comment-delete` (migration
`0012_comment_delete_audit`: an admin's delete of a comment on a merged, declined or withdrawn
proposal; `proposal`, `comment` (its API id) and the proposal's `status`, never the text;
deletes on open proposals are not recorded), `mirror-sync` (migration
`0024_mirror_sync_audit`: an admin's "Jetzt spiegeln"; actor and time, `details` `{}`, never the
URL, token or error; kind `mirror`), `proposal-edit` (migration
`0031_proposal_edit_audit`: the author's or a reviewer's edit of an open proposal's title or
description; `proposal` and `fields`, the names of the texts that changed, never a text; kind
`proposals`; recorded in the edit's transaction), `ai-connection-check` (migration
`0033_ai_connection_check_audit`: an admin's "Verbindung prüfen"; `details` `{ outcome }`, never
the key, the model or a provider text; kind `ai-settings`), `login` and `login-failed` (migration `0036_login_audit`: a sign-in, actor the user, `details` `{ method, count: 1 }` with
`method` `local` or `oidc`; failed local password sign-ins of one minute, `actor: null`,
`details` `{ method: "local", count }`; never a user name tried or an address; kind
`sessions`). An actor is `{ userId, tokenId, transport }`;
`actor: null` is the server itself (the startup revokes, one `token-revoke` each; the
branch deletion of a crashed close the startup reconcile finishes when its intent names no
actor and transport, one `ref-update`; the reconcile's deletion of a crashed create's
branch and of a closed proposal's branch a partial restore left, one `ref-update` each;
the startup repairs: the branch of a create that stopped after its first commit, none → head,
and the target's update of a crashed merge whose intent names no actor).
Columns: `at` (database clock), `type`, `actor_id`, `token_id`, `token_name` (the acting token's
name, copied by a subquery in the insert, so it survives a revoke), `transport`, `origin`, `ref`,
`old_commit`, `new_commit`, `details` (`jsonb`: a ref update's `paths`, at most `AUDIT_MAX_PATHS`
200, sorted, and `pathCount`; the token's or mapping's fields). No foreign keys: events outlive
users. **No IP addresses**, no file content. New call sites use `recordAuditSafely(recordAudit,
event, log, context)`, which logs a failure at error and never rejects, so the write stands.
A database write passes its transaction: `recordAudit(event, tx)` makes the app's port insert
in it under a savepoint, so the event commits only with the write and a failed insert rolls
back only itself (`ProposalService.deleteComment` on a closed proposal, through
`recordAuditSafely`; the `RecordAudit` fakes of tests ignore `tx`).
- **Route** `listAuditEvents` (`GET /api/v1/admin/audit`, admin, `tokenScope: none`,
  `routes/audit.ts`): filters `kind` (`model`: ref updates outside `proposal/*`; `proposals`:
  of `proposal/*` or naming a proposal, `proposal-redact`, `comment-delete` and
  `proposal-edit`; `role-mappings`;
  `api-tokens`; `role-assignments`;
  `sessions`: `sessions-end`, `login`, `login-failed`),
  `type`, `origin`,
  `transport`, `ref` (exact), `actor` (user id), `since` (inclusive), `until` (exclusive); AND
  between filters, OR within a list. Newest first by `id` (recording order); `cursor` = the
  last id of the page before, `limit` 1-200 (default 50), `nextCursor` `null` on the last
  page. Display names are joined in: the actor, a token event's owner and a role-assignment
  event's user (`details.ownerId`, `AuditUser { id,
  displayName, deleted }`; a missing user is `deleted: true`), the proposal of a
  `proposal/<n>` ref or of `details.proposal` (`{ number, title }`). The answer carries
  `retentionDays`.
- **Route** `listAuditUsers` (`GET /api/v1/admin/users`, admin, `tokenScope: none`,
  `routes/audit.ts`, `listAuditUsers` in `audit/store.ts`): the people of the audit
  page's PERSON filter, `{ users: AuditUser[] }`: every row of `users`, plus each distinct
  `actor_id` of `audit_events` with no user row (`deleted: true`, `displayName` `null`). Sorted
  in JS, the same on every host: named users by display name (`Intl.Collator("en")`, base
  sensitivity: case and accents ignored), then users without a name, then the deleted; ties by
  id. Token owners and assigned users of `details` are not listed: the filter is `actor` only.
- **Retention:** `C4V_AUDIT_RETENTION_DAYS` (0-3650, default `AUDIT_RETENTION_DEFAULT_DAYS`
  365, 0 = forever) → `config.auditRetentionDays`. `pruneAuditEvents(db, days)` deletes rows
  with `at < now() - days`; `scheduleAuditPrune` runs it in `onReady` (awaited, after the cache
  prune) and every `AUDIT_PRUNE_INTERVAL_MS` (24 h, `AppDependencies.auditPruneIntervalMs`;
  `unref`'d, stopped on close, never overlapping); `audit log pruned` (info, `deleted`) when it
  deleted rows, `audit log: prune failed` at error, and the server starts anyway.
  What has to outlive it is kept beside it: `app_commits` and `pushed_merges`
  ([document-approvals.md](document-approvals.md)) hold commit ids, no person and no time.
