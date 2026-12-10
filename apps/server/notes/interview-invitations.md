# Interview invitations

`ai/invitations.ts` persists the interview identity/owner/department and finite deadline in
`interviews`; it stores no architecture, transcript, draft or provider credential. An Expert/admin
invites a UUID from an account with a recorded login, not an email address. KeyUsers self-create
only inside their ordinary department scope (`authorizeChange`, interview transport); repeated
own starts return the same live invitation. These starts create the invitation identity only;
the interview sessions own actually beginning/resuming a session after the data notice, finite
started deadlines, leases/generation fences and session/transcript persistence; the interview agent
owns model calls.

The partial unique index covers every open status for one user/department. A user-row SQL lock
serializes admission across server processes. Current AI settings are read under FOR SHARE after
that lock and retained through commit; the clock is captured after waits. The other-person notice
count is in the same transaction, so its failure cannot leave a grant without reaching the audit.
Another person's same-department input stays allowed
and returns only a count-based notice. `invited` expires after configured invitationExpiryDays
(default 14). Grant reads enforce status, stored expiry and current started-session retention immediately.
Management listing/new admission uses the canonical expiry/fence helper too, so a logically
ended started session cannot retain the open-slot index until the daily sweep.

`buildApp` defaults to `invitationGrantSource`; dependency injection remains available for tests.
Only live `read`/`propose` grants over `interview`, scoped to the department and originating UUID,
are returned. API tokens are refused centrally before grants; ordinary roles remain independent.
No grant is returned for submitted/cancelled/expired/abandoned identities. Post-submit
proposal-only read/comment access is the submitted conversation's. Every future model/draft apply must recheck the live identity;
a grant snapshot is not a generation fence.

Shared session-only routes: Expert/admin create/list/pick-known-users under
`/api/v1/interview-invitations`; own start/list under `/api/v1/interviews`, cancellation at
`/:id/cancel`. Cancellation remains grant-aware; own list uses explicit authenticated identity
access and owner filtering, including empty/history reads without live grants. Cancellation
additionally permits Experts/admins, never merely a departmental KeyUser. `submitting` cannot be
blindly cancelled: the durable submission coordinates it. Cancellation locks only its own
identity, then the policy FOR SHARE, and materializes that identity's expiry with the canonical
helper (never a global update of other rows, which would lock them outside identity order); a
lapsed invitation or ended started session is refused with 409 after its expiry commits. Roleless own metadata confers no
workspace read/propose rights. Both lists page by UUID with
limit 1–200 and an explicit nextCursor. The picker returns known UUID/displayName plus `login`
(the sign-in email, else a local account's or the local admin's user name; never an OIDC `sub`), so namesakes read apart without showing the UUID.
AI availability gates new invitations/starts; listing/cancellation remain reachable while off.

`invitationOut` names the contract's fields one by one, never spreads the row: the
participant's mail consent (`mailNotifications`) and any later column stay off the wire.

Create/cancel audit events carry actor, interview UUID, person and department, never draft or
transcript. Existing audit presentation has DE/EN sentences. Route tests use actual disposable Git
and PGlite; concurrent route requests plus independent SQL uniqueness regressions are not described
as independent PostgreSQL lock-interleaving proof. An upgrade test preserves identities, policy,
usage and audit. No application/demo database is migrated by these tests.

**Pending invitations (ADR-0017, update 2026-12-10).** `ai/pending-invitations.ts` keeps
invitations for an address that has not signed in (`interview_pending_invitations`: address
trimmed and lower case, department, focus, inviter, expiry from `invitationExpiryDays`; unique per
address and department; never a row of `interviews`, so grants, sessions and the open-slot index
always name an account). Create refuses an address of an account with a recorded sign-in (409
`conflict`, `{ reason: "known_account", userId }`) and a second live one (`pending_exists`); an
expired one for the same pair is replaced. `routes/oidc.ts` calls `bindPendingInvitations` after
`upsertOidcUser`: an `email` claim marked `email_verified: false` binds nothing; each live match
goes through `createInvitation` (same locks, policy and index as an Expert's invitation), then its
pending row is deleted; an open interview for that department drops it (`conflict`), the assistant
off leaves it waiting (`service_unavailable`). A bind failure is logged and never fails the
sign-in. Local accounts and the bootstrap admin never bind (only the OIDC callback calls it). The
daily interview maintenance deletes expired rows. Audit `interview-pending` (create, revoke, bind;
pending id, department, on a bind `ownerId` and `interviewId`), never the address. Tests:
`test/interview-pending-invitations.test.ts` (real sign-ins against the mock IdP).
