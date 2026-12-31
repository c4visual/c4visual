# Account: API tokens

`/account/api-tokens` (`features/account/api-tokens-page.tsx`; docs/design/README.md "Access and
administration", words only, no design; ADR-0024):

- **Pages without a ref.** `/account` has the guard of `/r/$ref` and renders the usual shell at the
  last ref opened in this tab (`LastRefProvider` above the router, recorded by the `/r/$ref`
  layout; `main` after a reload or a direct link). The navigation leads there, no entry is active,
  and the ref switcher opens the chosen ref's landscape (`useRefNavigation` without a `ref`
  param). The Administration pages (`/admin`) reuse `RefFreeLayout`.
- **Entries:** the account menu's "API-Tokens" (key icon, every role) and the palette's
  "API-Tokens verwalten" (group "Konto").
- **Role, not mode.** The session role decides the scopes the create dialog offers
  (`allowedTokenScopes(role)`: viewer Lesen; keyuser Lesen, Vorschlagen; expert and admin all
  three, with the git hints); the audience mode changes nothing here. The server refuses a scope
  above the role anyway.
- **Table:** name, scope chips, created, expires (neutral chips "läuft bald ab" within
  `EXPIRES_SOON_DAYS` = 14, "abgelaufen"), last used (`relativeTime` of `lib/relative-time.ts`,
  as in the proposal list; the exact time in `<time datetime>` and `title`), and "Widerrufen", or "Entfernen" for an expired token (no
  confirmation: it cuts off no client). Dates in the browser's time zone, `de-DE` / `en-GB`
  (`formatDateTime`). A polite status line above the table reports revocations and removals; the
  focus goes there when the row that opened the revoke dialog is gone.
- **Create** (520px): name (1-100 characters), validity `Segmented` 30/90/365/Andere (1-365 days,
  default 90) with the expiry date, scopes (Lesen checked, at least one stays checked), a note
  when "Ändern" is checked. Name and days are checked before sending.
- **Shown once:** the same dialog shows the token, the Claude Code line, the URL and header for
  other MCP clients, and for experts and admins the git lines (clone; push to `proposal/<name>`
  with Vorschlagen; to main or `scenario/<name>` with Ändern), each with "Kopieren" ("Kopiert" for
  two seconds, announced). The token goes into a header or the git password, never into a URL.
  `origin` is `window.location.origin` (the SPA is served from `C4V_PUBLIC_URL`). Esc and a click
  outside do not close it; closing resets the mutation (`gcTime: 0`), so nothing keeps the secret.
  While the create request runs, nothing closes the form either (Esc, a click outside, a disabled
  "Abbrechen"): its answer holds the only copy of the secret, so it always reaches this view.
  The git block and the git scope hints (`…Git` keys) show only while the session's `gitHttp`
  (`C4V_GIT_HTTP`) is on and the role is expert or admin (`gitSetup`). The note under the
  MCP lines follows the session's `mcpOAuth` (the install's `C4V_MCP_OAUTH`, ADR-0034):
  true says OAuth clients need no token (`account.created.oauth`); false or missing (an older
  server) keeps the local-bridge hint (`account.created.bridge`). It is presentation only and
  grants nothing.
- **Errors** (`tokenProblem`): a 400 marks its field (name, days; a scope above the role names the
  allowed scopes from `details.allowed`); `forbidden` with `details.scope` and
  `session_required` have their own sentences (`account.errors.*`); a 404 on revoke means it was
  already gone (the row leaves, "war schon widerrufen"); an answer that got lost says to look in the list first and to revoke what is there, since nobody has seen its value
  (`account.create.unknown`, #1020), and the list loads again; anything else is "Das hat nicht
  geklappt" in the open dialog, which stays open.
- Texts live in the `account` section of `ui.json`, the scope words in the shared `scope` section,
  the menu and palette entries under `shell.account.apiTokens` and `shell.palette.*`.
