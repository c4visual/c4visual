# Public demo ([ADR-0037](../../../docs/adr/0037-public-read-only-demo.md))

`C4V_PUBLIC_DEMO=true` (`Config.publicDemo`: `{ adminLogin, noindex }`, `null` when off): anonymous
visitors read the demo company as one shared viewer. Decided by the maintainer; the
details *following invariant 8*.

- **Config (`config.ts`).** The mode refuses every `C4V_OIDC_*` and `C4V_MIRROR_*` variable,
  the mail variables (`C4V_SMTP_*`, `C4V_MAIL_FROM`: ADR-0036) and
  an AI key (`ANTHROPIC_API_KEY*`), each named in the `ConfigError`. `C4V_GIT_HTTP` and
  `C4V_MCP_OAUTH` have no schema default any more: unset they are `true`, and `false` in the mode,
  where an explicit `true` is refused. Without `C4V_PUBLIC_DEMO_ADMIN_LOGIN=true` the config's
  `localAdmin` is `null` whatever `C4V_ADMIN_*` says, so the admin's sessions and API tokens end
  at startup like those of any unconfigured provider (`revokeStaleSessions`,
  `revokeStaleApiTokens`); the flag without `C4V_ADMIN_USERNAME` is refused.
  `C4V_PUBLIC_DEMO_NOINDEX` defaults to `true`.
- **The visitor (`auth/public-demo.ts`).** One user (`users.provider` `public-demo`, subject
  `visitor`) with a real unscoped `viewer` row in `role_assignments`, upserted in `onReady`
  (`upsertPublicDemoVisitor`, which also deletes any higher role someone gave it). Without the
  mode, `retirePublicDemoVisitor` deletes such a user's sessions and roles at every start.
  `POST /api/v1/auth/demo-session` (`routes/auth.ts`, public, 404 without the mode) starts a
  real session of that user through `beginSession` with a lifetime of one hour
  (`PUBLIC_DEMO_SESSION_TTL_HOURS`); a caller whose cookie holds a live session gets that one
  described and no new row. The row stores a token hash, the shared user and the expiry: nothing
  about the visitor.
- **Access (`auth/access.ts`).** No bypass: a visitor request authenticates by its session cookie
  like any other and passes the same role and scope checks. Before them the hook narrows it
  (`auth.userId === publicDemo.visitorId()`): the request limit, then `visitorMayCall` (403
  `forbidden` "The public demo is read-only"), then `AuthContext.visitor = true` and
  `scopes = ["read"]` (`VISITOR_SCOPES`). `visitorMayCall` is a rule, not a list: transport
  `rest`, method `GET` or `HEAD`, and token scope `read` or the one session read
  `identitySession`. A new route is refused unless it is such a read; never add a flag per
  route. Git takes no cookie at all (401), and is off in the mode anyway.
- **Limits.** `RateLimit` (fixed window of a minute per key, bounded in keys, in memory):
  visitor requests 600 per address (the hook), new visitor sessions 10 per address and 240 in
  all (the route), and the local admin's sign-in attempts 5 per address and 30 in all, counted
  in `login` before the password is checked (only in the mode: an ordinary install does not
  limit the sign-in); each answers 429 `rate_limited` with `Retry-After`. The key is `request.ip`,
  so `C4V_TRUST_PROXY` decides whose address counts. `AppDependencies.publicDemoLimits` replaces
  the limits and `deps.now` is their clock: for tests only.
- **Content (`demo/public-demo-content.ts`).** `requirePublicDemoContent` runs first in
  `onReady` and throws `PublicDemoRefusal` (main.ts logs "startup failed" and exits 1):
  `publicDemoContent` compares the repository with `demoRefsOf(readDemoLayer(C4V_DEMO_DIR))`:
  every ref of `GitWorkspace.listAllRefs()` is one the load creates, each tree has exactly the
  layer's paths (`changedPaths(null, head)`, so a file that is no workspace file counts) with
  their contents (the documents' texts by content id, `readDocuments`), each history has the load's number of commits (`commitCount`), and each
  commit of it, followed from the head, has one parent (the root none) and exactly the files the
  load wrote at that step (`DemoRef.history`; else "the history of <ref> differs"), and a step
  that refs share (a snapshot or scenario from another ref) is the same commit in each. The
  answer names the verified commits, their roots and the language (`kind: "demo"`, `commits`, `roots`, `language`).
  **One language each (#1027):** `defaultLocale` of `c4visual.json` on `main` says which of the image's demo companies to compare with (`languageOf`), and
  pictures, knowledge sources and texts are then those of the same one. That word comes from the repository that is checked, so it proves nothing: a foreign repository can only
  choose between two companies that are both the image's own, and both sides of the comparison come from the image. The pictures of every language of the image are admitted: a load stores them before its first commit, so one that was cut off leaves them, and the next one may be in another language. An approval counts only with the word of the repository's own language. Pinned in `test/demo-language.test.ts`. An empty
  repository passes only with `adminLogin`. A demo of an older image whose layer differs is
  refused: a public demo is upgraded by loading it again into empty volumes. Then
  `requireNoForeignAppData(db)`: any row in `proposals`, `element_comments`,
  `element_comment_replies`, `value_stream_reports`, `value_stream_report_drafts`, `reader_reports`, `document_confirmations` (a
  confirmation changes nothing in git and names a person) or `pictures` refuses the
  start too (#420, #557, #572), but for the pictures of the image's own demo layer, told by their hashes (#565), and the approvals that came with a demo company (`holdsOnlyDemoApprovals`, #853). The visitor reads them and their authors from PostgreSQL, the load creates
  no other, and the reconcile
  that follows keeps closed rows of another install's database (only the repository replaced).
- **Reads by commit id.** `ModelService` runs with `verifiedCommits` in the mode (app.ts, a
  `PublicDemoCommits` set in `onReady` from the content check and again after a demo load by
  `routes/demo.ts`): `resolve` answers a full commit id only when it is one of the verified
  commits, or a ref reaches it and it descends from a verified root (what the app wrote on the
  demo since, such as the local admin's saves), before the compile cache is asked. While none are verified (the repository was empty
  at startup), only a commit a ref reaches resolves (`listAllRefs`, then `isAncestor` per head),
  so the local admin's load works. A commit left in git without a ref (a reused volume), an
  ancestor the check did not verify, or a commit on a root of its own is `ref_not_found` on
  every read route, the compare and MCP; reads by ref name are unchanged.
- **What the app is told.** `AuthMethods.publicDemo` and `Session.publicDemo` (every session of
  the install), `Session.visitor` (the visitor's). The branding answer has no field for it.
  With `noindex`, `registerSpa` reads `index.html` once and answers the app shell from memory
  with `NOINDEX_META` first in its `<head>` (`withNoindex`); the security headers are unchanged.
- **Tests:** `test/public-demo.test.ts` (the content rule on seeded repositories; the start-up
  refusals, also of a database with a proposal; a higher role taken from the visitor at the next
  start; the session, its lifetime and its limits; `visitorMayCall` over every descriptor of
  the contract and of `routes/descriptors.ts`, then the same routes on a running demo with a
  visitor's cookie: `VISITOR_READS` names the reads, everything else must answer 403, git 401,
  and the public routes are named, so a new route fails the test until it is classified; reads
  by commit id of unverified commits, a same-length history with other trees, the reads after
  the local admin's load; the
  admin's flag; the robots meta), `test/config.test.ts` (the refusals). E2E:
  `apps/web/e2e/public-demo/` on a stack of its own (`pnpm e2e --public-demo`).

- **Legal links** (ADR-0037 amendment 2026-12-20): `C4V_PUBLIC_DEMO_IMPRINT_URL` and
  `C4V_PUBLIC_DEMO_PRIVACY_URL` (`isLegalPageUrl`: http(s) URL or a `/path`, never `//host`; refused
  without the mode) become `publicDemoLinks` on `Session` and `AuthMethods` (`publicDemoLinksOf` in
  `app.ts`), only the ones set.
- **The demo in the other language** (ADR-0037 update 2026-12-31): `C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL`, a whole http(s) address, becomes `publicDemoLinks.other` with the language it leads to, which is the one
  this demo does not have (`PublicDemoCommits.language`; none while no demo company is loaded). The content check does not know of it.
