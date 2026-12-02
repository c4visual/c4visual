# Submitted interview conversation

`RouteRole` additionally permits `authenticated`, an identity-only route floor; this is not a
`UserRole`, and `roleAllows("viewer", null)` stays false. The six explicit scoped conversation
routes use it also uses it for identity bootstrap and owner-only interview reads. They are session-only, with server-bound interview transport and canonical durable
association/owner checks; no fake viewer or broad read/propose grant exists.

| Descriptor | Method and path | Response |
|---|---|---|
| `myInterviewProposals` | `GET /api/v1/interview-proposals` | `ProposalsResponse` (own canonical open associations, bounded SQL pagination) |
| `interviewProposal` | `GET /api/v1/interviews/:id/proposal` | `ProposalDetail` |
| `interviewProposalReview` | `GET /api/v1/interviews/:id/proposal/review` | `ProposalReview` |
| `interviewProposalComments` | `GET /api/v1/interviews/:id/proposal/comments` | `ProposalCommentsResponse` |
| `createInterviewProposalComment` | `POST /api/v1/interviews/:id/proposal/comments` | `ProposalComment` |
| `revokeInterviewProposalAccess` | `POST /api/v1/interviews/:id/proposal-access/revoke` | `RevokedInterviewProposalAccess` |

`interview-proposals.ts` exports strict `CreateInterviewProposalCommentRequest` (`body` text only)
and the revocation receipt (`id`, `proposalNumber`, `revokedAt`). No client can supply an origin,
association, operation/file or review power. The separate revocation marker leaves submitted status
and receipt intact. The identity-only `interview-proposal-revoke` audit event reuses the optional
interview carrier and interviews filter kind. Login/session hashes are never public fields.

The durable submission owns successful submission/recovery and atomically records the verified
canonical proposal association; withdrawing draft rights supplies the scoped capability
foundation, not an attach endpoint. The web supplies the participant presentation. Existing ordinary proposal and
workspace route contracts/role permissions are unchanged.
