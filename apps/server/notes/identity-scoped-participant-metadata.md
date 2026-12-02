# Identity-scoped participant metadata

`identitySession` is an explicit authenticated, session-only bootstrap returning the existing
Session DTO (role may be null). It revalidates the exact login after settings/name awaits; the
viewer `/session` route and ordinary workspace guards are unchanged. `myInterviews` and
`interviewParticipation` are authenticated owner-checked metadata routes, available without a
role/live grant and while AI is off. The session GET similarly admits only its actual owner;
its final authenticated participant read still enforces lifetime/content masking. Mutation
contracts retain their interview grant/role checks. No API token gains interview access.

`ai/participation.ts` enriches at most one bounded page (or one owned id) with department names,
actual participant activity and a minimal canonical completed proposal receipt. SQL projections
never select transcript/providerHistory for metadata, and no company model is returned. Proposal
receipts require submitted identity, durable session number and matching origin/author/main;
canRead additionally uses the open/unrevoked/no-close-intent condition. It is navigation
metadata, not a capability replacing the final read/write checks. Closed/revoked receipts
preserve minimal outcomes without title, thread or diff. Exact-login validation follows awaited
name/metadata work. No new migration/provider calls/submit association are introduced here.

Metadata sequencing is deliberate: a bounded, nonlocking department-name preflight uses the same
owner/id/cursor predicate as listing, then compilation finishes before `listInvitations` performs
its canonical identity→policy expiry transaction. No SQL lock is held over compiler work and no
second lifecycle algorithm exists. The following metadata SQL projects the latest identity,
activity and canonical receipt. Expert roster output also reloads the actual current login/role
after these awaits; withdrawing the role withholds the whole roster. Regression controls cover
role withdrawal, concurrent cancellation and interview-only clock expiry during the name await.
