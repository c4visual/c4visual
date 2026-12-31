# ADR-0037: A public read-only demo (`C4V_PUBLIC_DEMO`)

- **Status:** Accepted (the details below following
  [ADR-0008](0008-roles-department-scope-oidc.md), [ADR-0021](0021-one-write-path.md),
  [ADR-0024](0024-api-tokens-and-git-access.md) and core invariant 8)
- **Date:** 2026-11-14
- **Touches:** [ADR-0001](0001-self-hosted-single-tenant.md) (still one install per company; the
  public demo is an install of its own that holds no company),
  [ADR-0008](0008-roles-department-scope-oidc.md) (a fifth way to a session, for one shared
  viewer), [ADR-0024](0024-api-tokens-and-git-access.md) and [ADR-0034](0034-mcp-oauth.md) (both
  off in the mode), without changing their decisions.

## Context

Someone who hears of C4visual wants to look at it before installing anything. The demo company
("Beispielunternehmen laden") shows the product well, but only behind a sign-in, and
[ADR-0001](0001-self-hosted-single-tenant.md) has no hosted service. The competitor analysis
before the first public release ranked a public demo as needed: an install the project hosts,
where anonymous visitors look around and change nothing.

An install that lets anyone in without a password must never be an install that holds a company's
architecture, and it must give a visitor no way to write, to stay, or to reach anything beside
the views. Authorization is server-side (invariant 8): the mode may not be a branch that skips
the checks.

## Decision

- **A mode, off by default.** `C4V_PUBLIC_DEMO=true` turns an install into a public demo. Nothing
  else about the product changes: the same image, the same routes, the same checks.
- **The visitor is a real viewer.** Anonymous visitors are one shared user (`users.provider`
  `public-demo`, subject `visitor`) with a real, unscoped `viewer` role assignment, created when
  the mode starts. The app, finding no session, asks `POST /api/v1/auth/demo-session` (public, no
  input) for one: a real row in `sessions` (a token hash, the shared user, the expiry) and the
  usual signed, HttpOnly cookie. Every later request goes through the one access hook
  (`auth/access.ts`) like any session: role floor, token scope, `authorizeChange` in the
  handlers. There is no code path that answers a visitor without it.
- **Narrowed further, in the same hook.** A visitor session carries the scope `read` alone (every
  other session carries all scopes), and the hook admits it only to routes of one rule
  (`visitorMayCall`): `GET` routes over REST with the token scope `read`, and its own identity.
  The rule is positive, so a new route is refused unless it is such a read; the searches in documents and in the
  knowledge base are the two `POST` routes it names (updates of 2026-12-27 and 2026-12-28). Refused by it: every write (`POST`, `PUT`, `PATCH`, `DELETE`, also the previews), every session-only route (API
  tokens, preferences, interviews, the MCP consent, every admin page), the MCP endpoint and git.
  What stays is the reads of the views: refs, model, diagnostics, elements, files, the workspace,
  the comparison and the proposal reads. `apps/server/test/public-demo.test.ts` walks every
  route of the contract and of the server's own table with a visitor's cookie.
- **Short-lived, nothing personal stored.** A visitor session lasts one hour; the app gets the
  next one by itself. A session row names no person: no address, no user agent, no name; every
  visitor is the same user. Nothing a visitor chooses is stored on the server (the audience mode,
  language and theme stay in the browser).
- **Only the demo company.** The server refuses to start in the mode unless the repository holds
  the demo company and nothing else: every ref below `refs/` must be one the demo's load
  creates, each must hold exactly the files of the image's demo layer, and each history must
  have exactly the load's commits (`demo/public-demo-content.ts`). The load leaves no marker to
  trust, and a marker would say only that the demo was loaded, not that nothing followed, so the
  content itself is compared. An empty repository starts only while the local admin may sign in
  to load the demo. The database is checked beside the repository: the server also refuses to
  start when PostgreSQL holds any change proposal, comment on a process or its reply (ADR-0044)
  or AI value stream report or draft (ADR-0045) (`requireNoForeignAppData`, #420), and since 0.6.0 any
  picture of a document (ADR-0049, #557) that is not one of the image's demo layer, told by its hash (#565), and since 0.6.1 any
  report of a reader (ADR-0052, #572) and any confirmation of a document (ADR-0049, #571), which names a person, but the demo
  company's own four ([update](#update-2026-12-30--the-demo-companys-own-approvals)). A
  visitor reads them and their authors from there (ADR-0023), the demo's load creates no other, a public
  demo has no AI key, and a database of an earlier install under a fresh repository would
  otherwise show them.
- **No other way in or out.** The mode refuses to start together with OIDC (`C4V_OIDC_*`), a
  push mirror (`C4V_MIRROR_*`) or an AI key (`ANTHROPIC_API_KEY*`). Git over HTTP and MCP sign-in
  default to off in it, and `C4V_GIT_HTTP=true` or `C4V_MCP_OAUTH=true` is refused. So are
  email notifications (`C4V_SMTP_URL`, `C4V_SMTP_URL_FILE`, `C4V_MAIL_FROM`), which
  [ADR-0036](0036-email-notifications.md) added after this decision (following this rule: mail is one more way out, and nobody in a public demo has an
  address from sign-in).
- **The local admin only by a flag.** Without `C4V_PUBLIC_DEMO_ADMIN_LOGIN=true` nobody signs in:
  the local admin counts as not configured, whatever `C4V_ADMIN_*` says, so its sessions and API
  tokens end at the next start. With the flag the admin signs in at `/login?method=local` to
  load the demo company; the flag is meant to be turned off again.
- **A banner on every page.** „Öffentliche Demo: Beispielunternehmen, nur lesen“ / "Public demo:
  sample company, read-only" with a link to the repository, in the read-only note's neutral look
  (never a severity colour), above the page. The app learns the mode from the login methods and
  from every session of the install.
- **`noindex` by default.** The app shell carries `<meta name="robots" content="noindex">`;
  `C4V_PUBLIC_DEMO_NOINDEX=false` lets search engines index the demo. The security headers stay
  as they are.

## Threat considerations

- **Writing or staying.** A visitor has no write route, no token route and no session-only
  route; the scope `read` refuses a write even where a route were opened by mistake, and
  `authorizeChange` refuses a viewer besides. A visitor cannot create an API token, approve an
  MCP client, start an interview or store a preference, so nothing of a visit outlasts its
  session.
- **Company data.** The start-up check is the guard against turning the mode on in the wrong
  install: it compares content, not a flag. What the local admin changes while the flag is on is
  public at once and stops the next start, which is why the flag is off by default.
- **Abuse and denial of service.** New visitor sessions are limited to 10 a minute per client
  address and 240 a minute in all, so the `sessions` table grows by at most 14,400 rows an hour,
  each gone an hour later. The requests of visitor sessions are limited to 600 a minute per
  address, and while the admin's flag is on, the sign-in attempts to 5 a minute per address and
  30 in all, counted before the password is checked. Each answers 429 `rate_limited` with
  `Retry-After`. The limits live in the server
  process (a restart forgets them) and count the address Fastify sees, so `C4V_TRUST_PROXY` must
  name the reverse proxy, and the proxy should limit requests itself: the limits here are a
  floor, not a shield against a distributed flood.
- **Compile cost.** A visitor reads refs and commits of the demo only. Their number is fixed by
  the demo layer, so the compile cache (bounded by `C4V_COMPILE_CACHE_KEEP` anyway) holds a
  handful of rows and no visitor request can make the server compile something new.
- **Scraping.** Everything a visitor reads is the fictional example company that ships in the
  repository; there is nothing to protect from being copied. `noindex` keeps the demo
  out of search results, which is a courtesy and no control.
- **Personal data.** The server stores nothing about a visitor. Request logs carry the address
  the proxy names, as in every install; the operator of a public demo is the one who decides how
  long those are kept.

## Consequences

- The project can host a demo, and so can anyone else, with one variable. The same install
  cannot become a company's: turning the mode off leaves an ordinary install with the demo
  company in it, whose visitor loses its sessions and its role at the next start.
- The demo is the image's: after an upgrade whose demo layer differs from the loaded one, the
  server refuses to start until the demo is loaded again into empty volumes. A public demo holds
  nothing worth keeping, so this is how it is upgraded.
- A restart ends the visitor sessions (the visitor's provider is no sign-in method); the app
  gets new ones by itself.
- `rate_limited` (429) joins the API's error codes; `Session` gains `visitor` and `publicDemo`,
  `AuthMethods` gains `publicDemo`.

## Amendment 2026-12-20 — the operator's legal pages

A public demo is a public website, and one run from Germany needs an Impressum and a privacy
notice reachable from every page. The banner is the one element on every page, so it links them:
`C4V_PUBLIC_DEMO_IMPRINT_URL` and `C4V_PUBLIC_DEMO_PRIVACY_URL`, both optional, each an `http(s)`
URL or a path on the demo's own address. The server refuses other schemes, protocol-relative
`//host` addresses and either variable outside a public demo. `Session` and `AuthMethods` gain
`publicDemoLinks`, which carries only what the operator set, so the sign-in page shows the links
before there is a session. The app stays without pages of its own for them: what an Impressum says
is the operator's, and it lives at their address or reverse proxy. Nothing about the visitor
changes: the links load nothing until clicked, and the content security policy stays as it was.

## Update 2026-12-27 — the visitor searches in documents

Since 0.6.0 the page „Anleitungen“ and the command palette find words in the texts of documents (#566). What somebody
searches for must stand in no address, because a server and a reverse proxy log addresses, so the words travel in a
request body and the route `searchDocuments` is a `POST`. **It is the one named exception to the rule that a visitor
calls `GET` routes only** (`visitorMayCall`, by method and path). It changes nothing the rule protects:

- It only reads, with the token scope `read`, what the visitor may read anyway: the texts of the demo company.
- It keeps nothing of a visit: the words are neither stored nor logged. The index it may fill holds the texts of the
  demo and is derived from git.
- It counts toward the visitor's requests per minute, and one search runs at a time.
- Another `POST` that only reads needs an update of its own here; the test that walks every route fails until then.

## Update 2026-12-28 — and in the knowledge base

`searchKnowledge` (#665, [ADR-0053](0053-knowledge-base-about-the-systems.md) §10) is the second `POST` a visitor may call, for the same reason
and under the same conditions: it only reads what the visitor may read anyway, keeps and logs nothing of what was asked for, counts
toward the visitor's requests, and runs one at a time, with a queue for each address. The first update called its route the one named
exception; there are two now.

## Update 2026-12-30 — the demo company's own approvals

Since 0.6.4 the demo company brings four approvals that no person gave
([ADR-0049](0049-documents-belong-to-processes-and-steps.md#update-2026-12-30-the-demo-company-brings-approvals-of-its-own), #853). The
start check tells them by what they carry: no person, the name with „(Beispielunternehmen)“, for a text of the demo company and on one
of its commits. It does not compare them with the list of the running image, so a later release may approve other texts and an upgraded
demo still starts. Whatever a person confirmed still stops the start, also once their account is gone, because their name stays. A
database without any, from a demo company loaded before, starts as it did. A release that changes a text of the demo company needs a
new start with empty volumes as before, because the repository then differs.

**The cost:** a release before 0.6.4 refuses every confirmation. A public demo loaded with 0.6.4 therefore does not start with 0.6.3; it
has to be started over with empty volumes. Every other install can go back.

## Update 2026-12-31 — one language each

The demo company exists in German and in English (#1027). A public demo holds one of the two. Whoever wants both online runs two installs at
two addresses. A visitor has no switch for it. The operator can set the address of the demo in the other language; the banner links it, as
the legal pages.

**Why:** the start check admits the demo company and nothing else. It compares with exactly one of the two, the one the install holds, and
stays as strict as it is. Two demo companies in one install would weaken it.

## Alternatives considered

- **Answer anonymous requests as a viewer, without a session.** No rows, no cookie, but a branch
  in access control that invents a principal for requests without credentials: the bypass the
  issue rules out, and a second meaning of "no cookie". A session keeps one path.
- **A flag on each route (`publicDemo: true`).** An allowlist in the descriptors is as strict, but
  every new read route would need the flag and nobody would notice a missing one; the rule by
  method, transport and scope needs nothing per route and refuses what does not fit.
- **A marker written by the demo load.** Simple to check, but it proves the wrong thing (see
  above) and would have to be invented for installs that loaded the demo before.
- **Static screenshots or a recorded tour.** No server to run, but nothing to click; the
  audience switcher, the drill-down and the comparison are the product.
