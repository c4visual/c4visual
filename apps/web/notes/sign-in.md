# Sign-in

- **Guard:** `/r/$ref` awaits the session in `beforeLoad` (`requireSession`). 401 →
  `/login?returnTo=<href>` (replace); identity `role:null` (or a legacy 403) is expected, not an error: the guard
  returns `access: "forbidden"` (`SessionAccess`) into the route context, and the layout renders
  the no-access page with sign-out instead of the shell (no error boundary, so nothing on the
  console); other failures throw → the route's error page. A 401 from any later call resets
  the session query (`createQueryClient`), and the layout then opens the sign-in with the current
  href. `callApi` stamps every request (`requestStamp`, `ApiRequestError.sentAt`), and
  `sessionQuery` notes when its newest read started and when the session it holds was confirmed
  (`sessionStamps`). A 401 resets the session only for a request sent with that session: while a
  read sent after the request is under way the 401 waits for it and then asks its query once
  more (a burst of 401s asks once); a read sent before it is cancelled by the reset, so its late
  answer cannot leave the old user cached; a request sent before the session was confirmed or
  renewed is asked once more instead. A session already failed with a 401 is left alone
  (`test/session-ended.test.tsx`). New pages that need a session go under `/r/$ref`; pages that show no model data (account,
  administration) go under their own layout with the same guard and `RefFreeLayout`
  (`routes/account.tsx`).
- **`/login`** reads `GET /api/v1/auth/methods` (contract `authMethods`: `AuthMethods`,
  `{ local, oidc: { provider, loginUrl } | null }`); `routes/login.tsx` reads its search with the
  contract's `readLoginPageSearch` (`LOGIN_PAGE_PARAMS`, `LOGIN_PAGE_PATH`, `OIDC_LOGIN_ERRORS`).
  OIDC configured → the browser goes straight to `<loginUrl>?returnTo=<href>`; the server comes
  back to `returnTo` or, on failure, to `/login?error=oidc_*&returnTo=<href>` (no `returnTo`
  without a valid login state), so the OIDC button and the local form of the error page still lead
  to the deep link. After an error or a sign-out the page waits for a click instead (no redirect
  loop, no silent re-login). The local admin form shows when it is the only method, on
  `?method=local` (first setup with OIDC on, break-glass bookmark) and after an OIDC error. A local
  login caches the new session and navigates to `returnTo`.
- **The local form's errors** (`loginFailure` in `components/auth/sign-in-page.tsx`, the
  existing error slot): 401 `invalid_credentials`; 429 `too_many_attempts` (the server's
  throttle) as "Zu viele Anmeldeversuche. Versuchen Sie es in N Minuten erneut." with the
  `retryAfterSeconds` of `TooManyAttemptsDetails` rounded up to minutes; 429 `rate_limited` (the
  public demo's limit of attempts per minute, ADR-0037) as the same sentence with one minute;
  `SessionNotKeptError`; anything else `shell.signIn.errors.failed`.
- **A session the browser did not keep:** `useLocalLogin` and `useLoginWithNewPassword` read the session once after
  the login answered 200 (`identitySession`, which also brings the workspace language, so no
  second read follows). A 401 there means the browser dropped the cookie: with https in
  `C4V_PUBLIC_URL` the cookie is `Secure`, and a page on plain http (not localhost) loses it.
  The mutation fails with `SessionNotKeptError` and the form says "Die Anmeldung war erfolgreich,
  aber der Browser hat die Sitzung nicht behalten.", plus the https hint only when
  `window.isSecureContext` is false. Before, the form came back empty without a word. Any other
  failure of that read keeps the login (the session query is invalidated instead).
- **`returnTo`** is always passed through the contract's `safeReturnTo` (app-relative, no `//`,
  backslashes or control characters, never `/login`; else `/`), the one the server uses.
- **A page somebody was signed in on never shows the form** (`isUsedPage`, `loadSignIn` in `lib/auth.ts`, #1063). A request carries the session of now, so whatever goes on in a page
  after its person has left (a loop of requests, files kept outside React, an answer that is still to come and opens a page) would go on for the next one. A company login leaves the page anyway; for the local form
  `/login` is loaded really before the form shows, after a sign-out and after a session that ended, whoever signs in then. So nothing else in the app has to think of it. The two guards mark the page as used, and the
  sign-in page asks once, as it is entered: else the person's own sign-in would count. The load waits for the drafts that are being written, at most a second (a sign-out for their removal, at most five). A page
  the browser brings back out of its memory („Zurück“) after that loads itself anew. The process editor, which holds an ended session (`held-session.ts`), does not go to `/login` by itself; the other pages do, as
  before, and rely on their drafts. What this does not see: somebody else who signs in in a second tab of the same browser, until the page reads the session again. jsdom does not navigate: tests look at
  `browserNavigation.replace` and render the next page themselves (`loadedPage`); `e2e/demo-case/two-people.spec.ts` has two people on one page of a real browser.
  Where the form would stand after a sign-out there is a button that loads the page, for a browser that never got to the provider's page.
- **Sign-out** (avatar menu, no-access page): a page with unsaved work (the editor's and the
  process editor's `SignOutGuard`, the interview answer's) asks first, before the session ends; staying changes nothing. Then
  `POST /api/v1/auth/logout`; after success the guard is released (no draft write or second
  question) and **both** local and OIDC sign-out await replacement of the guarded route with
  `/login?signedOut=true`. Only then are this user's editor drafts removed, cached
  user answers dropped and the session query reset. An OIDC `200 { endSessionUrl }` then leaves
  for the IdP's end-session page, which returns to the same signed-out URL; after a local `204` that
  URL is loaded anew. Clearing/refetching before unmount could send a `401` through a guarded shell and start a
  new sign-in that cancelled the end-session navigation. The signed-out page never auto-signs
  in, including while the IdP is slow/unreachable. `sign-in.test.tsx` pins route/cache ordering
  at the actual assign callback for both shells; `e2e/oidc-sign-out.spec.ts` delays the real IdP
  response by 300 ms and requires its `302` plus the returned login document, no competing sign-in,
  the signed-out note and an invalidated server session. It waits for the real OIDC sign-in
  link after auth methods load, then targets the signed-out status by its text: the
  loading message is a second legitimate status, so a global status locator can fail before
  loading ends. Readiness is a real visible control, not an elapsed wait; the exact notice,
  one IdP request, no automatic sign-in and server 401 assertions stay. Physical navigation is CI
  evidence.
- The auth routes are contract routes: `ROUTES.authMethods`, `ROUTES.logout`
  (`LogoutResponse`: `undefined` for 204 or `{ endSessionUrl }`), `ROUTES.oidcLogin` (a
  navigation, never fetched).
- `sessionQuery` takes no abort signal: `beforeLoad` awaits it while components observe it, and a
  consumed signal lets TanStack Query cancel the request when StrictMode unmounts the observer.
- Leaving the SPA goes through `browserNavigation.replace/assign`, so tests can stub it.
- **Language and theme before sign-in:** `StatusPanel` (`/login` and the status pages: not
  found, error, no access) puts `LanguageToggle` and `ThemeToggle` at the top right in the top
  bar's order, in a plain row (no bar, no `banner` landmark: the page stays without the shell), as
  the interview participant's header does; the panel keeps its place 15vh from the top.
