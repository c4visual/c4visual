# Participant finding comparison compatibility

`InterviewDraftPreview.findings` is optional for existing saved previews. Its actual scoped
`current`, `introduced` and `resolved` records carry code/severity, optional safe domain params and
an optional permitted target; referenced display names and process step names provide plain labels.
Technical/unsafe details stay absent, not fabricated messages. A missing comparison means unknown,
not empty. New `InterviewProposalEvidence` records retain this same optional field after raw
interview cleanup. The server conditionally includes it in result hashes; legacy absence preserves
legacy hashes and exact replay. This adds no route or client-supplied proof/capability field.

The local-account password routes (`loginWithNewPassword`, `changePassword`,
`createLocalAccount`, `resetLocalAccountPassword`) also declare `too_many_attempts` (429).
Both sign-ins and the own current-password check share the local login failure window;
all new-password hashing shares its bounded queue. The problem details and `Retry-After`
are the same as `login` (ADR-0038).
