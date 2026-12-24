# Sign-in hardening (the release review of 2026-11-14)

- **Local login throttle** (`auth/login-throttle.ts`, shared by `routes/auth.ts` and
  `routes/local-accounts.ts` through `auth/password-work.ts`): in memory, per
  app. `attempt(address, verify)` answers `ok`, `failed`, or without calling `verify`
  `limited` / `busy` with `retryAfterSeconds`; the route sends those as 429
  `too_many_attempts` (`TooManyAttemptsDetails`, `Retry-After`) and logs
  `local login throttled` (warn, `clientAddress`, `reason`). Both sign-in routes and the own
  current-password check share its failure map. New-password hashing (first sign-in, own
  change, create and reset) uses `run` on the same one-worker/eight-waiter gate without
  counting a failure. The app creates one instance and passes it to both route groups.
  - **One scrypt at a time.** A password check runs on libuv's thread pool (four threads, shared
    with file reads, compression, DNS). Unthrottled, 16 anonymous connections stalled the app
    shell from 2 ms to over a second. One check runs, `LOGIN_MAX_WAITING` (8) wait in order, the
    next is `busy` (`Retry-After: 1`). This is also the global bound on guessing. Never add a
    request-time scrypt call outside the gate. The stand-in hash completes before requests are
    served; plain bootstrap-password preparation keeps its existing startup promise,
    awaited by that admin's verification. `UV_THREADPOOL_SIZE` stays at its default.
  - **Failures per address:** `LOGIN_MAX_FAILURES` (10) in `LOGIN_FAILURE_WINDOW_SECONDS` (600,
    a fixed window from the first failure; both in the contract), then `limited` until the
    window ends. A success does not reset the window: it is the address's, not the
    matched account's, so a local account's own correct password (a sign-in or the
    current-password check, even one that then answers 422) must not clear the count of guesses
    at the admin or another account. Checked before the wait and again when the turn comes. The
    key is `request.ip` (`C4V_TRUST_PROXY`); without it the limit is per install. The map holds
    at most `LOGIN_MAX_ADDRESSES` (ended windows go first, then the oldest).
  - **The fix:** no growing delays, no per-username
    count and no lockout: a lockout of the local admin or of a local account (ADR-0038) would let
    anyone block another person or the break-glass login, and a map keyed by caller-supplied
    names grows without bound.
  - The clock is `deps.now`. `AppDependencies.localAdmin` replaces the credential check: the
    tests hold it to see the queue.
  - A public demo (ADR-0037) counts every attempt per address and minute first (429
    `rate_limited`, `auth/public-demo.ts`); what passes that goes through this throttle like on
    any install.
- **`Origin` check on cookie requests** (`sameOriginRequest` in `auth/access.ts`): a request
  with a session cookie and a method other than GET, HEAD or OPTIONS answers 403 `forbidden`
  ("Origin not allowed", logged as `cross-origin request refused`) unless its `Origin` header
  is absent, is the origin of `C4V_PUBLIC_URL`, or names the request's own host
  (`request.host`) with the public URL's scheme or on a loopback host. API tokens are not
  checked. Why the host rule, **following the dev setup**: the issue asked for
  the `/mcp` rule (the public URL's origin only), but `pnpm dev` serves the page from Vite
  (`http://localhost:5173`, proxying `/api` with the page's `Host`) while `C4V_PUBLIC_URL` is
  `http://localhost:3000`, and an evaluation install is opened at `127.0.0.1` or a LAN name; the
  strict rule would refuse every save there. A sibling origin never has the request's host, and
  a plain-http page of an https install's host does not pass. `/mcp` keeps its own strict check
  on top (it also covers API tokens).
  **Public writes** get the check too, cookie or not: login, the first sign-in with a new
  password, logout and the public demo's visitor session set or clear the session cookie, and
  without it a plain form of any site (`text/plain`, Fastify parses it) or a fetch of a sibling
  host signed a person out or replaced their cookie. There the request's own host passes over
  either scheme (`sameOriginRequest(…, { anyScheme: true })`), so a login from a plain-http page
  of the install's host still reaches the warning below. Routes whose descriptor says
  `crossOrigin` (`/oauth/register`, `/oauth/token`, `/oauth/revoke`, posted by MCP clients from
  anywhere) skip it. Logout clears the cookie only when the request carried one.
- **A sign-in checks the account again when it starts the session** (`signInLocalAccount`,
  ADR-0038): the password check takes one scrypt run, and a disable, a reset or the person's own
  change may land meanwhile; the session starts in one transaction that holds the account's row
  while it still has the verified hash and is enabled (see [sign-in-and-tokens.md](sign-in-and-tokens.md#local-accounts)).
  Credentials a live session mints (an API token, an MCP authorization code) are checked against
  the session again after their insert, and `endUserSessions` / `revokeUserApiTokens` delete the
  person's MCP codes that no connection is linked to (linked ones stay for the second-redemption
  rule), so an offboarding or a disable that overlaps them leaves nothing usable.
- **Sign-ins in the audit log:** `beginSession(request, reply, deps, userId, method, idToken?)`
  records `login` (local and OIDC) through `recordAuditSafely`; a failed record never fails
  the sign-in. `method` `null` is no sign-in and records nothing: the public demo's anonymous
  visitor session (ADR-0037 stores nothing about a visitor, and up to 240 start per minute). `auth/login-audit.ts` collapses failed local password sign-ins into one
  `login-failed` event per `LOGIN_FAILED_AUDIT_MS` (a minute; `AppDependencies.
  failedLoginAuditMs` for tests): the first failure starts an unref'd timer, the app's close
  flushes. A successful sign-in is independent of that window: its event can precede or follow
  the counted failure event. `AppDependencies.failedLoginAuditSchedule` is an internal test
  port, threaded to the audit collector only; it is not configuration. `test/login-audit-clock.ts`
  advances just this window, keeping native password and database work real. The tests cover
  both orders with complete events and exact counts, window boundaries, cancellation on close,
  a synchronous scheduler, and the native timer's unref/cancel behavior.
  Throttled attempts are not counted (no password was checked); the log has them.
- **A `Secure` cookie over plain http:** with https in `C4V_PUBLIC_URL`, a login whose `Origin`
  is plain http on a host other than loopback (`isLoopbackHost` in `src/loopback.ts`, the one list
  of this machine's names) logs `local login over plain http: …` (warn, `warnDroppedCookie`, called
  by the admin's sign-in, an account's and the one with a new password): the
  browser drops the cookie, and the web's form says so (apps/web, `SessionNotKeptError`). The
  cookie policy is unchanged.
- **Tests:** `test/login-throttle.test.ts` (the two modules alone), `test/auth.test.ts` (the
  routes: the 11th failure, the window on `deps.now`, another address, `C4V_TRUST_PROXY`, the
  held queue, the audit events, the plain-http warning), `test/access.test.ts` (the `Origin`
  cases), `test/loopback.test.ts`, `test/local-accounts.test.ts` (an account's two sign-ins: the
  warning, earlier sessions ended, a password change refused after a reset or a disable),
  `test/oidc.test.ts` (the OIDC `login` event). **`useTestServer` drops the sign-in
  events by default** (`TestServerOptions.signInAudit`): nearly every test logs in through the
  route, and the tests that count audit events look at what happened after it. A test about
  sign-ins passes `signInAudit: true`.
