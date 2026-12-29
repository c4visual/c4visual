# Sign-in and roles

<p class="lead">Decide who signs in to C4visual and who may do what: local accounts, the company login through OpenID Connect, roles and departments, and leavers.</p>

There are two ways to give people a sign-in:

- **Without a company login:** you create [local accounts](#without-a-company-login) in the app.
  People sign in with a user name and a password. This is how a small company starts, and how a
  pilot gets its second person.
- **With the company login:** everyone signs in through the company's identity provider (IdP)
  with OpenID Connect (Authorization Code + PKCE). Use it where the company has one (Microsoft
  Entra ID, Keycloak, AD FS): people keep one password, the second factor and the leaver process
  of the IdP apply, and nobody manages accounts in C4visual.

Either way, what a person may do comes from their **role**, and for a Key-User also from their
**departments** ([ADR-0008](../adr/0008-roles-department-scope-oidc.md)). With the company login,
roles come from IdP groups that you map in the app, or are given to one person directly; a local
account gets its roles directly.

## Without a company login

An install without an identity provider has local accounts
([ADR-0038](../adr/0038-local-accounts.md)): an admin creates them, gives them a role, and each
person signs in with a user name and a password. Nothing needs to be set: `C4V_LOCAL_ACCOUNTS` is
`auto`, which means on while no `C4V_OIDC_*` variable configures a company login.

**Create an account**

1. Sign in as [the local admin](#the-local-admin) and open **Administration · Local accounts**
   („Lokale Konten“, `<C4V_PUBLIC_URL>/admin/local-accounts`, also in the command palette).
2. „Create account“ („Konto anlegen“): the user name the person signs in with (2 to 64 characters
   of lower-case letters, digits and `. _ - @`, for example `anna.weber`), their name, optionally
   their email, and their role (for a Key-User also the department; see
   [the four roles](#the-four-roles)).
3. The dialog shows a **one-time password** once. C4visual stores only its hash and cannot show
   it again. Pass the user name and the one-time password on in a safe way, best in person or by
   phone, together with the address of the sign-in page.
4. At the first sign-in the person is asked for a new password before anything else („Neues
   Passwort festlegen“). After that they are in.

Give the first person besides you the **Administrator** role if they are to manage accounts too;
then nobody depends on the admin of the `.env` file for everyday work.

**Password rules.** At least 12 characters, not the user name, not one of the most common
passwords. No composition rules (a sentence of several words is fine, special characters are not
needed) and no forced rotation. The person changes their password under the account menu,
„Change password“ („Passwort ändern“, `/account/password`); their other browsers are signed out.

**What you do on the page**

| Action | What it does |
|---|---|
| „Reset password“ („Passwort zurücksetzen“) | A new one-time password, shown once; the person is signed out in every browser and sets a new password at the next sign-in. API tokens stay. Use it when someone forgot their password: there is no reset by email. |
| „Disable“ („Deaktivieren“) | The account cannot sign in. Its sessions end, and its API tokens and MCP connections are revoked. Roles, proposals and audit entries stay, and [notification mails](email-notifications.md) to the account stop. This is the leaver step. |
| „Enable“ („Aktivieren“) | The account signs in again with the password it had. Revoked tokens do not come back. |
| „Delete“ („Löschen“) | Only for an account that never signed in (a typo, a person who never came). An account that signed in once is disabled instead, so the audit log and its changes keep their person. |

Your own row has no button: an admin neither resets, disables nor deletes their own account
(a reset would sign you out before you read the one-time password). Change your own password
under the account menu, „Change password“; another admin, or the admin of the `.env` file, does
the rest. The account menu also offers „Change password“ after the person loses their last
company role, even without an interview invitation. This changes only their own local password;
it does not grant company access.

More roles for an account, or another department, are given under
[Direct roles](#direct-roles) like for any person. Every action on this page is recorded in the
audit log (kind „Local accounts“), never with a password.

**Limits you should know**

- **No self-registration:** only an admin creates accounts.
- **No second factor (MFA)** and no reset by email. A password is all that protects a local
  account, so an install that is reachable from the internet is better served by the company
  login.
- **The sign-in tells nothing about accounts:** a wrong password, an unknown user name and a
  disabled account get the same answer.
- **The admin of the `.env` file stays** as break-glass access. It is not an account of the list,
  and no account can take its user name.

**With a company login as well.** Once `C4V_OIDC_*` is set, `auto` turns local accounts off: the
accounts stay stored, but nobody signs in with them, their sessions end and their API tokens are
revoked at the next start. If you need both, for example for an external consultant without a
company account, set `C4V_LOCAL_ACCOUNTS=true`: the sign-in page then shows the company sign-in
button and, below it, the user name and password form. `C4V_LOCAL_ACCOUNTS=false` turns local
accounts off also without a company login (then only the local admin signs in). A
[public demo](public-demo.md) never has local accounts.

The routes for scripts, admins from a login session only: `GET` and `POST
/api/v1/admin/local-accounts` (`{"username": "anna.weber", "displayName": "Anna Weber", "role":
"keyuser", "department": "einkauf"}` answers the account and its one-time `password`), `POST
/api/v1/admin/local-accounts/<id>/password` (reset), `…/disable`, `…/enable` and `DELETE
/api/v1/admin/local-accounts/<id>`.

Local password sign-in and checking the current password share a limit of 10 failures in
10 minutes per client address (an IPv6 client counts by its /64). All password checks and new-password hashing share one queue:
one operation runs, up to eight wait, and overflow answers 429 with `Retry-After`. Behind a
proxy, set `C4V_TRUST_PROXY` so different people do not share its address and failure limit.

## With the company login

The order of the work:

1. [Sign in as the local admin](#the-local-admin) (it exists from the install on).
2. [Plan the roles and departments](#plan-roles-and-departments): which group gets which role.
3. Set up the IdP: [Microsoft Entra ID](#microsoft-entra-id), [Keycloak](#keycloak) or
   [AD FS](#ad-fs), then [check the first sign-in](#check-the-first-sign-in).
4. [Map the groups to roles](#map-groups-to-roles) and give [direct roles](#direct-roles) to the
   few people outside the groups.
5. Add C4visual to the [leaver checklist](#leavers-offboarding).

## The local admin

The local admin is meant for the first setup and as break-glass access: it is set in `.env`
(`C4V_ADMIN_USERNAME` with `C4V_ADMIN_PASSWORD` or, better, `C4V_ADMIN_PASSWORD_HASH`, see
[`.env.example`](../../.env.example)) and needs no IdP. Everyone else signs in through the IdP,
or with a [local account](#without-a-company-login). The local admin is not one of the local
accounts: its password is the one in `.env`, and it keeps working when local accounts are off.

- **Its sign-in page with OIDC on:** `<C4V_PUBLIC_URL>/login?method=local`. The normal sign-in
  page sends everyone to the IdP; the local admin form shows there only after a failed OIDC login
  (e.g. while the IdP is down). Bookmark the URL for break-glass access.
- **Disabling it:** once OIDC works and at least one IdP group is mapped to `admin`, you can
  disable the local admin: leave `C4V_ADMIN_USERNAME`, `C4V_ADMIN_PASSWORD_HASH` and
  `C4V_ADMIN_PASSWORD` empty (with a password or hash still set, the server refuses to start),
  then `docker compose up -d`. Keeping it, with a long random password from the company's
  password safe (not one a person chose), lets you in while the IdP is down.
- **Sign-in attempts are limited.** After 10 failed attempts within 10 minutes from one client
  address, further attempts from that address are refused until the 10 minutes are over
  (HTTP 429 with `Retry-After`; the form says how long to wait). A successful sign-in does not
  reset it: the count belongs to the address, so a person's own correct password does not open
  more guesses at another account. The server checks one password at a time; when more than
  eight sign-ins wait, the next one is refused at once. Nothing locks an account itself, neither
  the local admin nor a local account: a lockout would let anyone block another person's sign-in
  or your break-glass access.
- **The client address** is the browser's only when `C4V_TRUST_PROXY` names your reverse proxy
  ([Reverse proxy](install.md#reverse-proxy)). Without it every browser arrives with the
  proxy's address, so the limit counts for the whole install: ten failures by anyone refuse
  everyone's local sign-in for up to ten minutes. Set `C4V_TRUST_PROXY`, and name your
  proxy only: a wide range that covers the network of the [knowledge container](knowledge-container.md#your-own-compose-file-or-networks) would let that container invent client addresses.
- **In the audit log:** every sign-in (who, with the local admin's password or single sign-on)
  and the failed local admin attempts, as one entry per minute with their number
  ([What it records](running.md#what-it-records)). The server log's `local login failed` and
  `local login throttled` lines name the client address.

## Plan roles and departments

Plan the groups before you set up the IdP: the IdP setup creates them, and the mappings in the
app refer to them by name.

### The four roles

| Role | May | Typical people |
|---|---|---|
| `viewer` | Read every view, diagnostic and proposal, on every branch and snapshot, and the knowledge sources of the systems; comment on proposals and processes; report a mistake without a name | Management, everyone who only reads |
| `keyuser` | Read everything; propose changes to the files of **their own departments** (`departments/<id>/`) by form, process editor, upload or interview, and add and describe the fields of their departments' data ([ADR-0041](../adr/0041-keyuser-fields-of-department-data.md)); set the review status of their departments' processes directly and the state of the comments on them; approve proposals that change nothing but **their departments' documents** ([ADR-0051](../adr/0051-departments-approve-their-own-documents.md)); read and settle the reports of readers about their departments | One or two people per department who know its processes |
| `expert` | Change the whole model: the editor, uploads, commits, merging proposals, scenarios and snapshots; approve guides to systems; bring in, update and delete [knowledge sources](../model/knowledge-sources.md) and decide whether an AI may read them; read and settle every report of readers | IT architects, the people who keep the catalog |
| `admin` | Everything an Expert may, plus Administration: role mapping, direct roles, local accounts, everyone's API tokens, the audit log, the AI assistant and its weekly reviews, email, colour profiles, who gets warnings about missing work instructions, the pictures of documents and knowledge sources (deleting one for good), the knowledge container, where readers get help, which areas are on, the mirror | Two or three IT admins |

Every signed-in person with a role reads the whole company model; C4visual has no per-department
read restriction. The audience modes (Management, KeyUser, Expert) in the top bar are presentation
presets, not permissions.

How a person's role is worked out, on every request:

- **The highest role wins.** A person in a KeyUser group and in the Expert group is an Expert.
  The effective role is the highest of the mapped roles (from the groups of the last sign-in) and
  the direct roles.
- **Key-User departments add up.** In the KeyUser groups of two departments, a person is a
  Key-User of both.
- **No role, no company access.** A person whose groups match no mapping and who has no direct
  role can sign in and lands on „My Interviews“ („Meine Interviews“), with only their own
  invitations and history. With no entries it explains: „You are signed in, but your account
  has no role yet. Contact your IT team.“ A workspace link instead shows the „No access“
  („Kein Zugriff“) page. So map a group for everyone who should read the company model.
- **A department head without a role** can still take part in an interview: an Expert or admin
  invites them by name, and the invitation alone lets them propose for that one department until
  the interview ends ([ADR-0017](../adr/0017-interview-assistant.md)). Someone who has signed in
  is invited as a known account; someone who has not is invited by email address, and the
  invitation waits for their first sign-in.
- **Invitations by email address rely on the `email` claim.** At a person's first sign-in,
  C4visual compares the `email` claim with the addresses that invitations wait for, exactly and
  ignoring case, and turns a match into their invitation. When the IdP also sends
  `email_verified`, only an address it marks `true` matches. C4visual reads that claim from the ID
  token; it asks the userinfo endpoint only when the ID token carries no groups, so with the groups
  in the ID token, `email_verified` must be there too. The IdP must issue `email` from a directory
  attribute people cannot change themselves: with AD FS the AD mail attribute (the claim rule
  [below](#ad-fs)), with Entra ID only for member accounts of verified domains, with Keycloak only verified
  addresses. C4visual cannot check this; if people can edit their own address in your directory,
  invite known accounts only.

### Naming the groups

One IdP group per role, and one KeyUser group per department:

| Group | Role | Department |
|---|---|---|
| `C4visual.Viewer` | `viewer` | — |
| `C4visual.KeyUser.<Department>` | `keyuser` | the department's id |
| `C4visual.Expert` | `expert` | — |
| `C4visual.Admin` | `admin` | — |

- **Name the KeyUser group after the department**, and write the department's id beside it in
  the plan. The id is the name of the department's folder `departments/<id>/` in the workspace:
  lower-case ASCII letters, digits and `_`, umlauts written out (`Qualität` → `qualitaet`). Ids
  are case-sensitive: `Einkauf` and `einkauf` would be two departments.
- **Nest, do not list.** Put existing company groups into the C4visual groups (in Entra ID:
  assign them to the app role) instead of mapping many company groups one by one. The plan then
  has one row per role and department, and the IdP stays the place where membership is managed.
- **Keep the names exact.** C4visual compares the values from the IdP with the mappings exactly,
  case included. With Entra ID app roles (recommended below) the value is the app role's value,
  so you choose it; with Entra ID security groups it is the group's object ID (a GUID).
- **A department that does not exist yet** can have its KeyUser group already: its Key-Users then
  propose the department's first files.

### Worked example: Muster Fertigung

The reference workspace ([Muster Fertigung](../../examples/muster-fertigung/README.md)) has
the departments `einkauf`, `geschaeftsfuehrung`, `it`, `konstruktion`, `logistik`, `produktion`
and `vertrieb`. Quality management (`qualitaet`) is to be modelled next. The plan:

| Group | Role | Department | Members |
|---|---|---|---|
| `C4visual.Viewer` | `viewer` | — | The company group *All employees* (nested), so every employee can read |
| `C4visual.KeyUser.Einkauf` | `keyuser` | `einkauf` | Markus Becker |
| `C4visual.KeyUser.Vertrieb` | `keyuser` | `vertrieb` | Julia Schneider |
| `C4visual.KeyUser.Konstruktion` | `keyuser` | `konstruktion` | A design engineer |
| `C4visual.KeyUser.Produktion` | `keyuser` | `produktion` | The production planner, the shift lead |
| `C4visual.KeyUser.Logistik` | `keyuser` | `logistik` | The warehouse lead, the shift lead |
| `C4visual.KeyUser.Qualitaet` | `keyuser` | `qualitaet` | The quality engineer (the department is not in `main` yet) |
| `C4visual.Expert` | `expert` | — | The two IT architects |
| `C4visual.Admin` | `admin` | — | Two IT admins |

What follows from it:

- **Geschäftsführung** only reads: the managing directors are in *All employees* and so in
  `C4visual.Viewer`. Their department gets no KeyUser group; the Experts keep its files.
- **IT** keeps the catalog, which needs the Expert role (a Key-User may only propose files under
  their own `departments/<id>/`), so the IT architects are in `C4visual.Expert` and the department
  `it` needs no KeyUser group.
- **The shift lead** is in the KeyUser groups of Produktion and Logistik: a Key-User of both.
- **An IT architect** who is also in `C4visual.KeyUser.Produktion` is an Expert: the highest role
  wins, and an Expert may change every file anyway.
- **The head of quality management** has no role and no group: an Expert invites them to an
  interview for `qualitaet`.
- **An external consultant** who is in no company group gets a [direct role](#direct-roles)
  (`expert`, for the length of the project) and loses it in the
  [leaver steps](#leavers-offboarding).

In the app this is nine mappings, one per row. Created by a script with the local admin (the
routes are described under [Map groups to roles](#map-groups-to-roles)):

```sh
URL=https://c4visual.example.com
curl -c cookies.txt -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<password>"}' $URL/api/v1/auth/login
for role in Viewer Expert Admin; do
  curl -b cookies.txt -H 'content-type: application/json' \
    -d "{\"group\":\"C4visual.$role\",\"role\":\"$(echo $role | tr A-Z a-z)\"}" \
    $URL/api/v1/admin/role-mappings
done
for department in Einkauf Vertrieb Konstruktion Produktion Logistik Qualitaet; do
  curl -b cookies.txt -H 'content-type: application/json' \
    -d "{\"group\":\"C4visual.KeyUser.$department\",\"role\":\"keyuser\",\"department\":\"$(echo $department | tr A-Z a-z)\"}" \
    $URL/api/v1/admin/role-mappings
done
curl -b cookies.txt $URL/api/v1/admin/role-mappings      # the nine mappings
rm cookies.txt
```

With Entra ID app roles, the app roles carry these names as their values, so the mappings are the
same. With Entra ID security groups, the group column holds each group's object ID instead.

## Connect the identity provider

Whatever the IdP, C4visual needs the same things:

| What | Value |
|---|---|
| Application type | A web application using the Authorization Code flow: a confidential client with a secret (a public client with PKCE only also works). C4visual always sends PKCE (S256) and a nonce |
| Redirect URL | `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback` |
| Post-logout redirect URL | `<C4V_PUBLIC_URL>/login?signedOut=true`, exactly as written (query included): after a sign-out the IdP sends the browser there, and the page says „You are signed out.“ instead of starting the next login. `C4V_OIDC_POST_LOGOUT_REDIRECT_URL` sets another one; a page that needs a session (such as `<C4V_PUBLIC_URL>/`) sends the browser straight back to the IdP |
| Scopes | `openid profile email` by default (`C4V_OIDC_SCOPES`) |
| Claims | `sub`; `name` (or `preferred_username`) and `email` for display, `email` also as the address of [notification mails](email-notifications.md) when configured; the groups or roles in the claim that `C4V_OIDC_GROUPS_CLAIM` names (default `groups`), as a list of strings or one string. If the ID token lacks that claim, C4visual asks the userinfo endpoint |

`C4V_PUBLIC_URL` is the address users open, e.g. `https://c4visual.example.com`. The settings go
into `.env` beside `compose.yaml`; `docker compose up -d` applies them. Every variable is explained
in [`.env.example`](../../.env.example), the caveats in detail in
[`apps/server/.env.example`](../../apps/server/.env.example).

### Microsoft Entra ID

Recommended with app roles: you choose their values, there is no limit on the number of groups,
and only the people assigned to the app can sign in. In the Microsoft Entra admin center
(<https://entra.microsoft.com>):

1. **Register the app.** Identity → Applications → App registrations → *New registration*:
   - Name: `C4visual`.
   - Supported account types: *Accounts in this organizational directory only* (single tenant).
   - Redirect URI: platform *Web*, `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback`.

   *Register*. On the app's Overview page, note the *Application (client) ID* and the *Directory
   (tenant) ID*.
2. **Add the post-logout URL.** Authentication → under *Web*, *Add URI*:
   `<C4V_PUBLIC_URL>/login?signedOut=true`. Entra ID accepts a post-logout URL only when it is
   also a Web redirect URI of the app; query strings are allowed for single-tenant apps. Leave
   *Access tokens* and *ID tokens* under implicit grant unticked. *Save*.
3. **Create a client secret.** Certificates & secrets → Client secrets → *New client secret*,
   with an expiry (at most 24 months). Copy its **Value** (not the Secret ID): it is shown once.
   Put the expiry date in the IT calendar; an expired secret stops every sign-in.
4. **Allow the sign-in scopes.** API permissions: keep `User.Read`, add Microsoft Graph,
   delegated, `openid`, `profile` and `email`, then *Grant admin consent for <tenant>*, so that
   users are not asked to consent.
5. **Create the app roles.** App roles → *Create app role*, once per row of the
   [plan](#worked-example-muster-fertigung): a display name (e.g. *C4visual Key-User
   Einkauf*), allowed member types *Users/Groups*, the value exactly as in the plan
   (`C4visual.KeyUser.Einkauf`), a description, enabled.
6. **Assign people.** Enterprise applications → `C4visual`:
   - Properties: *Assignment required?* **Yes**, so only assigned people can sign in. *Save*.
   - Users and groups → *Add user/group*: choose the group (or the users), choose the app role,
     *Assign*. Assigning groups needs Entra ID P1 or P2; without it, assign users.
7. **Configure C4visual** in `.env`, then `docker compose up -d`:

   ```sh
   C4V_OIDC_PROVIDER=entra-id
   C4V_OIDC_ENTRA_TENANT_ID=<Directory (tenant) ID>
   C4V_OIDC_CLIENT_ID=<Application (client) ID>
   C4V_OIDC_CLIENT_SECRET=<secret value>
   C4V_OIDC_GROUPS_CLAIM=roles
   ```

   The tenant ID is the GUID, not the domain name and not `common`: only users of your own tenant
   may sign in. For a national cloud, set `C4V_OIDC_ISSUER` (e.g.
   `https://login.microsoftonline.us/<tenant>/v2.0`) instead of the tenant ID.
8. **Map the app role values** to roles: [Map groups to roles](#map-groups-to-roles). Entra ID
   puts the values of the person's assigned app roles into the `roles` claim of the ID token.

**With security groups instead of app roles.** Token configuration → *Add groups claim* →
*Security groups*, for the ID token *Group ID*; leave `C4V_OIDC_GROUPS_CLAIM` empty (it defaults
to `groups`) and map each group's **object ID** (a GUID, shown on the group's Overview page), not
its name. A user in more than 200 groups gets no groups claim at all (the *overage*): C4visual then
grants no mapped role and logs `oidc groups overage`. Avoid it with *Groups assigned to the
application* (needs P1), or use app roles.

### Keycloak

In the Keycloak admin console, in the company's realm (here `werk`):

1. **Create the client.** Clients → *Create client*:
   - Client type *OpenID Connect*, Client ID `c4visual`. *Next*.
   - Capability config: *Client authentication* **On** (a confidential client), *Standard flow*
     on, *Direct access grants* off. *Next*.
   - Login settings: Root URL `<C4V_PUBLIC_URL>`, *Valid redirect URIs*
     `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback`, *Valid post logout redirect URIs*
     `<C4V_PUBLIC_URL>/login?signedOut=true`. *Save*.
2. **Require PKCE** (optional; C4visual always sends it): the client's Advanced tab → *Proof Key
   for Code Exchange Code Challenge Method* `S256`. *Save*.
3. **Copy the secret.** The client's Credentials tab → *Client secret*.
4. **Create the groups** of the [plan](#worked-example-muster-fertigung) under Groups and add
   their members (or let an LDAP user federation with a group mapper bring them from Active
   Directory). Keep the names unique within the realm.
5. **Put the groups into the token.** The client's *Client scopes* tab → `c4visual-dedicated` →
   *Configure a new mapper* (or *Add mapper* → *By configuration*) → *Group Membership*:
   - Name and *Token Claim Name*: `groups`.
   - *Full group path* **off**, so that the claim carries `C4visual.Admin`, not
     `/C4visual.Admin` (with it on, map the full paths).
   - *Add to ID token* on, *Add to userinfo* on. *Save*.
6. **Configure C4visual** in `.env`, then `docker compose up -d`:

   ```sh
   C4V_OIDC_PROVIDER=generic
   C4V_OIDC_ISSUER=https://keycloak.example.com/realms/werk
   C4V_OIDC_CLIENT_ID=c4visual
   C4V_OIDC_CLIENT_SECRET=<client secret>
   ```

   The issuer is exactly the `issuer` of
   `https://keycloak.example.com/realms/werk/.well-known/openid-configuration` (Keycloak before
   version 17: `/auth/realms/werk`); https only. `C4V_OIDC_GROUPS_CLAIM` stays empty (`groups`).
7. **Map the group names** to roles: [Map groups to roles](#map-groups-to-roles).

**With realm roles instead of groups.** Create realm roles named as in the plan, set
`C4V_OIDC_GROUPS_CLAIM=realm_access.roles` and turn on *Add to ID token* for the *realm roles*
mapper (Client scopes → `roles` → Mappers): by default Keycloak puts realm roles only into the
access token.

### AD FS

For an on-premises Active Directory. Needs **AD FS 2019** (Windows Server 2019) or later, because
C4visual always uses PKCE. The AD FS userinfo endpoint returns only `sub`, so the name, the email
and the groups have to come in the ID token: the Web API below issues them, and the scope
`allatclaims` copies them into the ID token. The steps follow Microsoft's AD FS documentation and
have not been tried on an AD FS farm yet:
check the first sign-in as
[below](#check-the-first-sign-in). In AD FS Management:

1. **Create the application group.** Application Groups → *Add Application Group*: name
   `C4visual`, template *Server application accessing a web API*. *Next*.
2. **Server application.** Note the *Client Identifier* (a GUID). Add both redirect URIs:
   `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback` and `<C4V_PUBLIC_URL>/login?signedOut=true`
   (AD FS sends the browser back after a sign-out only to a registered redirect URI, and matches
   them exactly). *Next*.
3. **Application credentials.** *Generate a shared secret* and copy it: it is shown once. *Next*.
4. **Web API.** Identifier: the **Client Identifier** of step 2, the same value; *Add*. *Next*.
5. **Access control policy.** *Permit everyone*, or *Permit specific group* with a group of the
   people who may sign in at all. *Next*.
6. **Application permissions.** For the server application, the permitted scopes `openid` and
   `allatclaims`. *Next*, *Close*.
7. **Issue the claims.** Open the application group → the Web API → Issuance Transform Rules →
   *Add Rule* → *Send LDAP Attributes as Claims*: rule name `C4visual`, attribute store *Active
   Directory*, and these rows (type the outgoing claim types by hand; the list is editable):

   | LDAP attribute | Outgoing claim type |
   |---|---|
   | Display-Name | `name` |
   | E-Mail-Addresses | `email` |
   | Token-Groups - Unqualified Names | `groups` |

   *Finish*, *OK*. The last row sends every security group of the user, nested ones included, by
   name. To send only the C4visual groups, leave that row out and add a second rule, *Send Claims
   Using a Custom Rule*:

   ```text
   c:[Type == "http://schemas.microsoft.com/ws/2008/06/identity/claims/windowsaccountname", Issuer == "AD AUTHORITY"]
     => add(store = "Active Directory", types = ("http://schemas.xmlsoap.org/claims/Group"), query = ";tokenGroups;{0}", param = c.Value);
   c:[Type == "http://schemas.xmlsoap.org/claims/Group", Value =~ "^C4visual\."]
     => issue(Type = "groups", Value = c.Value);
   ```
8. **Create the groups** of the [plan](#worked-example-muster-fertigung) in Active Directory as
   security groups and add their members (or nest the existing department groups).
9. **Configure C4visual** in `.env`, then `docker compose up -d`:

   ```sh
   C4V_OIDC_PROVIDER=generic
   C4V_OIDC_ISSUER=https://adfs.example.com/adfs
   C4V_OIDC_CLIENT_ID=<Client Identifier>
   C4V_OIDC_CLIENT_SECRET=<shared secret>
   C4V_OIDC_SCOPES=openid allatclaims
   ```

   The issuer is exactly the `issuer` of
   `https://adfs.example.com/adfs/.well-known/openid-configuration`. `C4V_OIDC_GROUPS_CLAIM` stays
   empty (`groups`).
10. **Map the group names** (without the domain, e.g. `C4visual.Admin`) to roles:
    [Map groups to roles](#map-groups-to-roles).

### IdP with an internal CA

Node.js trusts only the public CAs it ships with. If the IdP's certificate comes from a company CA
(common with AD FS and Keycloak), mount the CA certificate (PEM) and point `NODE_EXTRA_CA_CERTS`
at it with a `compose.override.yaml` next to `compose.yaml` (Compose reads it automatically):

```yaml
services:
  c4visual:
    environment:
      NODE_EXTRA_CA_CERTS: /etc/c4visual/company-ca.pem
    volumes:
      - /etc/c4visual/company-ca.pem:/etc/c4visual/company-ca.pem:ro
```

Keep the PEM file outside the checkout, as
[Behind a TLS-inspecting proxy](install.md#behind-a-tls-inspecting-proxy) describes; that
section's override already holds these lines.

### Check the first sign-in

Before the first OIDC sign-in, sign in as the local admin and map at least your own admin group
([Map groups to roles](#map-groups-to-roles)). Then open `C4V_PUBLIC_URL` in a private browser
window and sign in through the IdP:

- **The app opens** with your name in the account menu: done. Sign in once as a member of a
  KeyUser group too, and check that „My area“ („Mein Bereich“) shows its department.
- **„My Interviews“ shows the no-role explanation**, or a workspace link shows **„No access“**:
  the sign-in worked, but no mapping matched the groups. The landing page keeps any own
  invitations/history; with none it explains the missing role instead of reporting an unavailable
  AI assistant. See which groups the
  server received at that sign-in: in the window where you are still signed in as the local
  admin, open **Administration · People** („Personen“, `<C4V_PUBLIC_URL>/admin/people`, a tab of
  Administration and in the command palette) and choose the person. Under their name stands the
  time of their last sign-in („Last sign-in“, „Letzte Anmeldung“); the panel „IdP groups“
  („IdP-Gruppen“) lists every group of that sign-in exactly as the claim carried it, also those
  that no mapping names, and the panel „Roles“ („Rollen“) the person's direct roles and the roles
  that matching mappings give.
  Only admins see the page; with an admin's login session, `GET /api/v1/admin/users/<user
  id>/access` answers the same groups and mappings, and every other role gets 403.

  Compare the groups with the mappings, character by character: a mapping matches exactly and
  case-sensitively, so an Entra ID object ID where the mapping names the group, a Keycloak full
  group path (`/C4visual.Admin`) where it names `C4visual.Admin`, or another case does not match.
  „The last sign-in sent no groups.“ („Bei der letzten Anmeldung kamen keine Gruppen.“) means the
  IdP sent none: check the claim setup above and `C4V_OIDC_GROUPS_CLAIM`.
- **An error page, or back at the sign-in page**: `docker compose logs c4visual` says why.
  `oidc discovery failed`: the issuer is wrong, or the IdP's certificate is not trusted (see
  [IdP with an internal CA](#idp-with-an-internal-ca)). `oidc login failed`, with its `code` and
  `detail`: e.g. a wrong client secret or redirect URL. The IdP's own log names a refused redirect
  URL (AD FS: event 364 in the AD FS Admin log).
- **This sign-in is no longer valid** (*Diese Anmeldung ist nicht mehr gültig*, `oidc login
  failed` with `code` `oidc_state`): the browser came back from an IdP page of an older sign-in,
  one that took more than 10 minutes, was started again in another tab or was reopened with the
  back button. Sign in again. A browser that is already signed in opens the app instead (logged
  as `oidc callback with a stale login state in a signed-in browser`).
- **Group changes in the IdP** reach C4visual at the person's next sign-in, not before: an open
  session keeps the groups of the last sign-in until it ends (`C4V_SESSION_TTL_HOURS`, 12 hours by
  default) or is [ended by an admin](#leavers-offboarding).

## Map groups to roles

Sign in as an admin (at first the local admin, `<C4V_PUBLIC_URL>/login?method=local`) and open
**Administration · Role mapping** („Rollen-Zuordnung“, `<C4V_PUBLIC_URL>/admin/role-mappings`,
also from the account menu and the command palette). For each row of the plan:

1. „Add mapping“ („Zuordnung hinzufügen“).
2. „Group“: the value exactly as the claim carries it (Entra ID: the app role's value or the
   group's object ID; Keycloak and AD FS: the group's name).
3. „Role“, and for a Key-User the „Department“: one of `main`'s departments or, under „Other
   department“ („Andere Abteilung“), the id of one that `main` does not declare yet
   (`lower_snake_case`, the name of its future `departments/<id>/` folder, and not the id of a
   system, actor, zone or asset of `main`), so that its Key-Users can propose its first files. The
   list marks such a department „not in main“.
4. „Add“. A mapping that exists already is refused with „This mapping exists already.“

„Remove“ asks first and says who loses the role; it warns when the mapping is the last one that
gives anyone the admin role. Mappings apply at the user's next request, also to open sessions and
API tokens; the groups are those of the user's last OIDC sign-in.

Scripts use the same routes (admins, from a login session only, not with an API token): `GET` and
`POST /api/v1/admin/role-mappings` (`{"group": "C4visual.KeyUser.Einkauf", "role": "keyuser",
"department": "einkauf"}`) and `DELETE /api/v1/admin/role-mappings/<id>`; the
[worked example](#worked-example-muster-fertigung) creates its plan this way. The routes take
any DSL identifier as department (letters, digits and `_`, not starting with a digit, at most 64
characters), also one off the `lower_snake_case` convention such as `Einkauf`, and they let
reserved DSL keywords such as `department` through, which no workspace can declare; only the
dialog insists on the convention and rejects the keywords.

## Direct roles

**Administration · Direct roles** („Direkte Rollen“, `<C4V_PUBLIC_URL>/admin/role-assignments`,
also a tab of Administration and in the command palette) gives one person a role whatever their
groups: a consultant who is in no IdP group, or a stand-in for a few weeks.

1. „Assign role“ („Rolle zuweisen“).
2. „Person“: everyone who has signed in at least once is listed, so ask the person to sign in
   first.
3. „Role“ and, for a Key-User, the department, as for a mapping. „Assign“.

„Remove“ asks first. A person's effective role is the highest of their direct roles and their
mapped roles, so a direct role can raise a role but never lower one: to take a mapped role away,
take the person out of the IdP group. The local admin's own admin role is a direct role too;
removed, it comes back at its next sign-in.

Keep direct roles for exceptions, and note why and until when: unlike groups, they do not end when
the person leaves the company (see [Leavers](#leavers-offboarding)).

The routes for scripts: `GET` and `POST /api/v1/admin/role-assignments` (`{"userId": "<id>",
"role": "keyuser", "department": "einkauf"}`; the user ids are in the list's `users`) and `DELETE
/api/v1/admin/role-assignments/<id>`, admins from a login session only.

## Changing or removing a sign-in method

At every start the server signs out the users who can no longer sign in with the current settings
and **revokes their API tokens**: local users other than `C4V_ADMIN_USERNAME` (after a rename; all
of them when the local admin is disabled), local accounts while they are off
(`C4V_LOCAL_ACCOUNTS=false`, or `auto` once a company login is configured) and OIDC users of an
issuer that is no longer configured (after `C4V_OIDC_ISSUER` or `C4V_OIDC_ENTRA_TENANT_ID`
changed; all of them when OIDC is disabled). The log has one warning per revoked token, `api token revoked: sign-in provider no
longer configured`, with the token's name (which usually names the client), the owner's user id
and the provider. The `users` table in PostgreSQL maps the user id to the owner's display name and
`subject` (local username or OIDC `sub`).

Revoked tokens stay revoked when the old setting comes back; their owners create new ones. So try
another IdP on a test install, not by switching the production one back and forth. A new client
secret does not change the issuer and revokes nothing.

## Leavers (offboarding)

Add C4visual to the company's leaver checklist
([ADR-0024](../adr/0024-api-tokens-and-git-access.md)). Disable or remove the person in the IdP,
so that they cannot sign in again; then take the steps below in C4visual. Administration ·
People („Personen“, `/admin/people`) shows one person's access in one place: their direct roles
and the roles their IdP groups give them, the groups of their last sign-in, their open sessions and
their API tokens, and it offers each step for that person (`GET
/api/v1/admin/users/<user id>/access` answers the groups, the matching role mappings and the
number of open sessions). The steps one by one, in this order: a person who is still signed in can
create a new API token, so end the sessions before you revoke the tokens.

1. **End their login sessions:** Administration · Direct roles (`/admin/role-assignments`), „End
   sessions“ („Sitzungen beenden“), choose the person, „End sessions“. Every browser of
   the person is signed out from its next request on. Without this step, an open session keeps the IdP groups of the person's last sign-in until it
   expires (`C4V_SESSION_TTL_HOURS`, 12 hours by default). This is one `sessions-end` event in the
   audit log, with the number of sessions ended. MCP approvals not yet turned into a connection
   end with the sessions; API tokens are not touched (step 2). It does not
   sign the person out at the IdP: once the IdP no longer lets them in, they cannot sign in
   again. It also stops the person's [notification mails](email-notifications.md) until they
   sign in again: a role that an IdP group gives stays with the account, and a mail needs no
   session. With an admin's login session (API tokens get 403 `session_required`): `DELETE
   /api/v1/admin/users/<user id>/sessions` answers `{"ended": <count>}`.
2. **Revoke all their tokens:** Administration · API tokens („API-Tokens“, `/admin/api-tokens`),
   search for the person, „Revoke all tokens“ („Alle Tokens widerrufen“) under their name (one
   token: its „Revoke“). This deletes every token of the person, expired ones too, and the MCP
   approvals they have not yet turned into a connection; each revoke is one `token-revoke` event
   in the audit log. With an admin's login session (API tokens get 403
   `session_required`): `DELETE /api/v1/admin/users/<user id>/api-tokens` answers
   `{"revoked": <count>}`.
3. **Remove their direct roles:** on the page of step 1 (Administration · Direct roles),
   „Remove“ on each of the person's rows; each removal is one `role-assignment-delete` event.

Removing the person in the IdP alone is not enough: OIDC groups refresh only at sign-in, so
their open sessions and their tokens keep the groups (and the roles mapped to them) of their
last sign-in until each session ends or expires and each token expires or is revoked, and
direct roles do not depend on the IdP at all. With mail configured, the account would also keep
getting notification mails for as long as it has a role; step 1 stops them.

**Someone moves to another department:** change their groups in the IdP and end their sessions
(step 1). The new groups apply from their next sign-in, for their sessions and their API tokens
alike; until then, both keep the groups of the last sign-in, and the person gets no notification
mails.

Removing a whole sign-in method revokes its users' tokens at the next start (see
[Changing or removing a sign-in method](#changing-or-removing-a-sign-in-method)).

**A leaver with a local account:** Administration · Local accounts, „Disable“ on their row. That
one step refuses their sign-in, ends their sessions and revokes their API tokens and MCP
connections; remove their direct roles as well if the account will never be used again.
