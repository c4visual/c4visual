# Submitted interview conversation

`ai/proposal-access.ts` defines `InterviewProposalAccess`, a separately typed proposal-only
capability context, **not** a workspace `Grant`. `Acting.proposalAccess` is constructed only by
session-only routes; ordinary proposal URLs and `authorizeChange` remain unchanged. The explicit
`authenticated` route floor admits a valid login with `role:null` without inventing a user role,
viewer or department grant. Existing viewer/keyuser/expert/admin routes still require those roles.
Invalid Authorization headers retain precedence over cookies; API tokens are refused before any
capability lookup. Login hashes remain internal and never enter DTOs or logs.

- Routes: `GET /api/v1/interview-proposals` lists only the caller's canonical open submitted
  proposals (SQL filters before pagination); `/api/v1/interviews/:id/proposal`, `/review` and
  `/comments` reuse `ProposalService` detail/review/thread projection. POST `/comments` accepts
  only comment text; it exposes no file append, merge, withdrawal, edit/delete or Rückfrage power.
  All use interview transport, session-only auth and `Cache-Control:no-store`. Reply author
  semantics are unchanged: the creator's reply clears an existing Rückfrage; Experts amend files.
- **No append right from authorship:** `isAuthorOrReviewer({ createdBy, origin },
  principal)` (`proposal-service.ts`) lets only reviewers (expert, admin) add commits to an
  `origin: "interview"` proposal, also when its creator is a self-started KeyUser of the
  department. Every channel goes through it: `append`, `authorizeAppend` and `refresh` (REST
  commits and operations, the editor, uploads onto `proposal/<n>`, MCP `propose_change` with a
  proposal) and the push rules (`pushedProposal` carries `origin`; git is Expert/admin-only at
  the route anyway). Pinned in `test/proposal-append-rights.test.ts`,
  `test/interview-proposal-access.test.ts` and `test/mcp-proposals.test.ts`.
- **No withdrawal of an interview proposal:** only reviewers close an `origin:
  "interview"` proposal. `withdraw` refuses it with `forbidden` `role` for every caller and
  transport, also for its self-started KeyUser or Expert creator; an Expert or admin closes it by
  `decline` (with its reason), and a creator who wants it closed asks for that in a comment.
  Withdrawing ends the review the submit started, a change of state, not a comment (ADR-0017).
  Pinned in `test/interview-proposal-access.test.ts`; the web hides "Zurückziehen"
  (`proposalActions`).
- Authority requires the interview's owner and `submitted` status, the durable session's exact
  `proposalNumber`, matching interview origin/UUID/creator/main target, open proposal status, no
  pending close intent, an unrevoked marker and the exact still-live login. `originRef`, a Git
  trailer or client origin alone never creates rights. Draft invitation expiry and AI enablement
  do not end already-submitted proposal conversation rights; close/revoke/login loss do.
- Final disclosure follows all detail/thread/review/Git waits, including a matching-ETag/304 path.
  Comment insertion locks identity -> interview session -> exact login -> proposal, rechecking
  canonical authority and the clock at the SQL write boundary. Scoped reply timestamps
  are captured after those waits so a newer update cannot be replaced with a pre-wait time. Close-intent insertion on every
  existing close/merge path takes the same proposal row lock in a short transaction, never held
  over Git/compiler I/O. Local `KeyedLock` is not the cross-process guarantee. Revocation uses the
  same lock prefix. A comment committed before a later revocation/close remains committed even
  when final disclosure is then forbidden; a final 403 is not proof of rollback.
- POST `/api/v1/interviews/:id/proposal-access/revoke` permits its owner or an Expert/admin to
  revoke separately and idempotently. `proposalAccessRevokedAt` (migration 0017) preserves the
  submitted status, durable proposal number and retained content; no propose grant is restored.
  One identity/person/department-only `interview-proposal-revoke` audit event is presented in DE/EN.
- **Completion seam, not a substitute submit:** the durable submission verifies successful Git content,
  atomically persist `submitted` plus the canonical proposal association and end draft generations,
  leases/turns. Its retries/recovery preserve an already-set revocation marker. The tests here
  use trusted seeded completed associations; there is no public attach endpoint.
