# Public demo mode

<p class="lead">An install that anyone can look around without signing in: the demo company, read-only.</p>

`C4V_PUBLIC_DEMO=true` turns an install into a public demo: anyone who opens its address looks
around the demo company Muster Antriebstechnik without signing in, and can change nothing
([ADR-0037](../adr/0037-public-read-only-demo.md)). Use it to show C4visual to colleagues without
giving out accounts.

A public demo is an install of its own. It never sits beside company data: the server refuses to
start in this mode on anything but the demo company. To try C4visual on your own machine, the
[quick start](../getting-started/quick-start.md) is the shorter way.

## What visitors get

- **A banner on every page:** „Öffentliche Demo:“ „Beispielunternehmen, nur lesen“ („Public demo:“
  „sample company, read-only“) with a link to the C4visual repository.
- **Every view of the demo company:** the landscape, the processes, the Stammdaten map and
  matrix, the capabilities, the instructions with their pictures, what others wrote about its systems, the diagnostics, `main`, the scenario `scenario/soll-2027` and the
  snapshot `snapshot/ist-2026-q3`, with the comparison between them. The view mode (Management,
  Key-User, Expert), the language and the theme work; the choice stays in the visitor's browser.
- **The search**, also in the texts of the instructions, the pages of the knowledge sources and the lists of tables. What a visitor searches for is neither stored nor logged.
- **Nothing to write with.** No upload, no editor save, no proposal, no comment, no report without a name („Wrong or missing?“), no API token, no
  MCP, no git, no interview, no administration. The server refuses each of these for a visitor,
  whatever the page offers.
- **No account.** Every visitor is the same viewer, shown as „Gast“ („Guest“). The server stores
  nothing about a visitor: a session is a random token, valid for one hour; the app gets the next
  one by itself. The avatar's menu has „Über C4visual“ („About C4visual“) alone: the version, the
  commit, the licence and the third-party notices.

## What the server refuses

With `C4V_PUBLIC_DEMO=true` the server does not start, and says why, when:

| What it finds | Why |
|---|---|
| A repository that is not the demo company in one of its languages: another branch, tag or other ref, a changed or added file, a commit beyond the demo's or a history that differs from it | Nothing but the demo may be public. The repository is compared with the demo company of the running version, ref by ref, commit by commit and file by file |
| An empty repository, without `C4V_PUBLIC_DEMO_ADMIN_LOGIN=true` | Nobody could load the demo company |
| A database that holds change proposals, comments on processes, reports of readers, AI value stream reports, or knowledge sources, pictures or confirmations of documents other than the demo company's own | None of this comes from the demo company, so it belongs to another install, and visitors could read it. [Start over](#upgrades) with both volumes empty: with an empty database alone the documents would have no pictures |
| Any `C4V_OIDC_*` variable | Nobody signs in through an identity provider in a public demo |
| Any `C4V_MIRROR_*` variable | A demo is not mirrored to a git host |
| `ANTHROPIC_API_KEY` or `ANTHROPIC_API_KEY_FILE` | The interview AI costs money per call |
| `C4V_SMTP_URL`, `C4V_SMTP_URL_FILE` or `C4V_MAIL_FROM` | A demo sends no [email notifications](email-notifications.md): nobody in it has an address |
| `C4V_GIT_HTTP=true` or `C4V_MCP_OAUTH=true` | Git over HTTPS and MCP sign-in are off in a public demo; leave both variables empty |
| `C4V_KNOWLEDGE_TOKEN` or `C4V_KNOWLEDGE_TOKEN_FILE` | Nobody may bring anything in there. The demo company has its knowledge sources without the [knowledge container](knowledge-container.md), too |
| `C4V_LOCAL_ACCOUNTS=true` | A public demo has no [local accounts](sign-in.md#without-a-company-login); leave the variable empty |

## Set it up

You need what every install needs ([requirements](install.md#requirements)): a host with
Docker, a DNS name and a reverse proxy with TLS.

1. **Install** as in [Install](install.md#install), steps 1 to 6, with these values in `.env`
   beside the three required ones:

   ```sh
   C4V_PUBLIC_DEMO=true
   C4V_PUBLIC_DEMO_ADMIN_LOGIN=true     # only until the demo company is loaded (step 3)
   C4V_ADMIN_USERNAME=admin
   C4V_ADMIN_PASSWORD_HASH=...          # as in the install guide, step 4
   C4V_TRUST_PROXY=...                  # your reverse proxy, see "Limits" below
   ```

      Leave `C4V_OIDC_*`, `C4V_MIRROR_*`, `ANTHROPIC_API_KEY*`, `C4V_SMTP_URL*`, `C4V_MAIL_FROM`, `C4V_KNOWLEDGE_TOKEN*`,
   `C4V_GIT_HTTP`, `C4V_MCP_OAUTH` and `C4V_LOCAL_ACCOUNTS` empty.

2. **Load the demo company.** Open `<C4V_PUBLIC_URL>/login?method=local`, sign in as the local
   admin and press „Beispielunternehmen laden“ („Load the demo company“) on the empty landscape. Choose there whether it is English or
   German: a public demo holds one language, and visitors cannot switch it ([the other one as well](#the-demo-in-the-other-language)).
   The address without `/login` shows the demo to visitors from this moment on.

3. **Close the admin's door.** Empty `C4V_PUBLIC_DEMO_ADMIN_LOGIN` in `.env` and run
   `docker compose up -d`. The server checks the repository again and starts; the local admin's
   sessions and API tokens end, and the sign-in page offers no method. From now on nobody can
   change the install without access to the host.

4. **Check it as a visitor.** Open `C4V_PUBLIC_URL` in a private browser window: the landscape of
   Muster Antriebstechnik with the banner, no sign-in page. The log line
   `public demo: anonymous visitors read this install` names what the server found
   (`"content":"demo"`) and whether the admin may sign in.

While `C4V_PUBLIC_DEMO_ADMIN_LOGIN=true`, what the admin changes is public at once, and anything
beyond loading the demo company stops the next start. Do not create API tokens, snapshots or
scenarios, and do not load the demo company a second time beside itself.

## Limits

The server limits what visitors can ask of it, per client address (an IPv6 client counts by its
/64, the network one connection has to itself):

| Limit | Value | Beyond it |
|---|---|---|
| New visitor sessions per address | 10 a minute | 429 `rate_limited` with `Retry-After` |
| New visitor sessions in all | 240 a minute | the same, for everyone, until the minute ends |
| Requests of visitor sessions per address | 600 a minute | the same |
| Sign-in attempts of the local admin, while its flag is on | 5 a minute per address, 30 in all | the same; the right password is refused too until the minute ends |
| A visitor session | 1 hour | the app asks for a new one |

- **Set `C4V_TRUST_PROXY`** to your reverse proxy's address as the container sees it (the comment
  in `.env.example` shows how to find it). Without it every visitor seems to come from the proxy,
  and all of them share one address's limits.
- **Limit requests at the reverse proxy too.** The server's limits are a floor: they live in its
  memory, and a flood from many addresses passes them. Give the proxy a request limit per client
  address in front of the server (nginx: `limit_req_zone` and `limit_req`; Traefik: the
  `rateLimit` middleware; IIS: Dynamic IP Restrictions), or put a CDN with DDoS protection in
  front. The proxy setup itself is the one of the [install guide](reverse-proxy.md).
- **Reading by commit ID.** Visitors can read the commits verified at startup or when the demo
  was loaded. They can also read a later admin save while a current ref reaches it and it
  descends from a verified demo root. The server caches compiled models for reuse.
- **Sizing:** the minimum of the [install guide](install.md#sizing) is enough; a public demo
  does little besides serving cached models.

## Search engines

The pages carry `<meta name="robots" content="noindex">`, so search engines leave the demo out.
`C4V_PUBLIC_DEMO_NOINDEX=false` removes the tag, for a demo you want to be found. The security
headers of the [install guide](reverse-proxy.md#security-headers) are the same as in every install.

## Legal pages

A public site run from Germany usually needs an Impressum (legal notice) and a privacy notice
that every page links. The demo serves neither; point the banner at yours:

```sh
C4V_PUBLIC_DEMO_IMPRINT_URL=https://example.com/impressum
C4V_PUBLIC_DEMO_PRIVACY_URL=https://example.com/datenschutz
```

The banner then shows „Impressum“ and „Datenschutz“ (Legal notice, Privacy in English) beside the
repository link, on every page and on the sign-in page. Each value is an `http(s)` URL, which
opens in a new tab, or a path on the demo's own address such as `/impressum`, which opens in place:
serve that path at your reverse proxy, in front of the app. Set one, both or neither; the server
refuses other schemes, `//host` addresses and either variable outside a public demo. What the
pages say is your responsibility as the demo's operator.

## The demo in the other language

A public demo holds one language, and a visitor has no switch for it. If you run the other one as well, as an
install of its own at its own address, link the two:

```sh
C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL=https://demo.example.com/
```

The banner then shows „Demo in English“ or „Demo auf Deutsch“, whichever is the other one. The value is a whole
`http(s)` address; the server refuses anything else, and the variable outside a public demo. It loads nothing
until a visitor clicks, and the check at the start does not look at it.

## Logs and personal data

The database holds nothing about a visitor. The request log carries each request's client
address (the one your proxy names), as in every install; how long you keep those logs is your
decision as the demo's operator, and a public page usually has to say so in its privacy notice.
The app loads nothing from other hosts (no fonts, no scripts, no tracker), so a visit reaches
only your server. The link in the banner leads to the repository's host when a visitor clicks it.

## Upgrades

The demo company belongs to the image. After an upgrade whose demo company differs from the
loaded one, the server refuses to start (`differs from the demo company of this version`). A
public demo holds nothing worth keeping, so upgrade it by starting over:

```sh
docker compose down -v      # removes the repository and the database
docker compose up -d        # with C4V_PUBLIC_DEMO_ADMIN_LOGIN=true, then steps 2 and 3 above
```

Going back needs the same: a demo loaded with 0.6.4 or later does not start with 0.6.3, because the demo company has brought four
approvals since then. A demo loaded in English does not start with 0.6.6 or earlier, which know the German one only.

A restart ends the visitors' sessions; their open pages get new ones by themselves.

## Turn it off

Empty `C4V_PUBLIC_DEMO` and restart. The install is then an ordinary one that holds the demo
company: visitors see the sign-in page, and the shared visitor account loses its sessions and its
role. To use the install for your company, [start over](install.md#install) with empty
volumes.
