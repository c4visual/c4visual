# Scoped participant identity and metadata

`identitySession` (GET `/api/v1/identity`) is authenticated/session-only and reuses Session without
fabricating a workspace role. The existing viewer/session descriptor is unchanged.
`myInterviews` and `interviewSession` GET are explicitly authenticated, not grantAware: their
server implementations check the actual owner and mask terminal content. Mutation floors remain
unchanged. `interviewParticipation` is a session-only owner metadata deep link.
InterviewInvitation optionally carries departmentName, lastParticipantActivityAt and a minimal
canonical proposal receipt (number/status/changesRequested/canRead). Older/create responses may
omit these fields; omitted activity is unknown and never means updatedAt. No transcript, provider blocks,
operations, session hashes or file rights enter this metadata contract.
