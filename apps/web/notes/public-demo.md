# Public demo ([ADR-0037](../../../docs/adr/0037-public-read-only-demo.md))

In a public demo (`C4V_PUBLIC_DEMO`) nobody signs in. `sessionQuery` (`lib/api.ts`) turns a 401
of the identity read into a visitor session: it reads the login methods (`authMethodsQuery`, now
in `lib/api.ts`, re-exported by `lib/auth.ts`), and when they say `publicDemo` it calls
`POST /api/v1/auth/demo-session` and returns that session, so `requireSession`, the layouts and
`useSignInWhenSessionEnds` need no branch. A visitor session that ends while the page is open
goes the same way (any 401 resets the session query, `lib/query-client.ts`); the queries that
failed for it are invalidated. At most `VISITOR_SESSIONS_PER_WINDOW` (3) sessions a minute are
asked for, then the 401 stands (a browser that keeps no cookie would loop). A burst of 401s asks
once: `sessionEnded` resets the session only for a request sent with the session the cache holds
(notes/sign-in.md), and a page request sent before a renewal whose 401 arrives after it loads
again with the new session (`sessionConfirmed` moves when the visitor session starts); concurrent
callers of `visitorSession` share the request under way
(`pendingVisitorSession`), also session fetches that TanStack cancelled but that still finish
(`sessionQuery` takes no abort signal). In every other
install the only change is that the methods are read before the sign-in page opens, which reads
them anyway.

- **Banner** (`components/shell/public-demo.tsx`): `usePublicDemo()` is `Session.publicDemo` or
  the cached methods' `publicDemo` (observed, never fetched), so the sign-in page has it too.
  `ScreenFrame` is the outermost box of every page frame (`AppShell`, `StatusPanel`,
  `ParticipantShell`): `min-h-screen` as before, and in a public demo a column with
  `PublicDemoBanner` above the page, which then takes the rest, so the banner adds no scrolling.
  The banner is the read-only note's neutral look as a strip (`surface-subtle`, a 1px `border`
  below, `text-2`, 13px, the lead-in in semibold), an `<aside>` named `shell.publicDemo.label`,
  with the link to `REPOSITORY_URL`; never a severity colour.
- **The visitor** (`Session.visitor`): the avatar shows „Gast“ (`shell.publicDemo.visitor`) in
  the neutral look and
  opens a menu with „Über C4visual“ and the version footer alone (no API tokens, no
  sign-out, which would only start the next visitor session), the command palette leaves its
  "Konto" group out (the server refuses the token list for the visitor), and `AudienceProvider`
  treats it as no signed-in user: the mode lives in this browser (`audience.anonymous`), no
  preference route is called. Language and theme were browser-only already.
- **The visitor in the admin's lists**: the server stores the shared visitor's name in
  English; `AdminUser.visitor` and `AuditUser.visitor` mark it, and the app names it
  `admin.publicDemoVisitor` („Gast der öffentlichen Demo“) instead: `useRoleAssignments`
  (`features/admin/queries.ts`, `namedVisitor` as its `select`) for Direkte Rollen, Personen and
  their dialogs, the `visitor` kind of `auditPerson` for the audit log and its PERSON filter.
- Tests: `test/public-demo.test.tsx` (helpers: `PUBLIC_DEMO` methods, `VISITOR_SESSION`, the
  mocked `demo-session` route). E2E: `e2e/public-demo/public-demo.spec.ts`, the Playwright
  project `public-demo`, defined only with `C4V_E2E_PUBLIC_DEMO=1` (`pnpm e2e --public-demo`), on a
  stack of its own without the mock IdP: two serial tests (the admin's load, then the visitor),
  each on the suite's own test, expect and request budgets.

- **Legal links** (ADR-0037 amendment 2026-12-20): the banner adds „Impressum“ and „Datenschutz“
  from `publicDemoLinks` (the session, or before it the login methods, `usePublicDemoLinks`); a path
  opens in place, any other address in a new tab with `rel="noreferrer"`.
