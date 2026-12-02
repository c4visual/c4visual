# Try it in 5 minutes

<p class="lead">Run C4visual with a fictional demo company on your own machine. Three commands, nothing to configure.</p>

This is for looking around. To install C4visual for your company, follow
[Install and upgrade](../operate/install.md).

## What you need

- Docker with the Compose plugin v2: Docker Engine 23 or newer on Linux, or Docker Desktop on
  Windows or macOS.
- About 2 GB of free memory.

Nothing else: no Node, no database, no account.

## Start C4visual

*1. Get the code.*

```sh
git clone https://github.com/c4visual/c4visual.git c4visual && cd c4visual
```

*2. Start it.*

```sh
docker compose -f compose.quickstart.yaml up -d --build
```

The first start builds the image from the source code. That takes a few minutes, depending on your
machine and network (about one minute on a fast workstation); later starts take seconds. It also
writes its secrets (the session secret, the database password, the administrator's password and
one password per [login](#sign-in-as-someone-else)) into a Docker volume and keeps them. There is
no `.env` file to edit.

::: info Until an image is published
The quick start builds the image from the repository, which is why the first command fetches it.
Once a release publishes the image, the first command only downloads `compose.quickstart.yaml`, and
`--build` drops out of the second.
:::

*3. Ask for the address and the passwords.*

```sh
docker compose -f compose.quickstart.yaml logs quickstart
```

```text
quickstart-1  | C4visual quick start
quickstart-1  |   open:     http://127.0.0.1:3000
quickstart-1  |   user:     admin
quickstart-1  |   password: 3f9c…
quickstart-1  |   The logins below sign in once the demo company is loaded (Beispielunternehmen laden):
quickstart-1  |   login:    expert      5d1e-…  Thomas Wagner, Expert
quickstart-1  |   login:    vertrieb    8a0b-…  Julia Schneider, Key user of Vertrieb
quickstart-1  |   login:    einkauf     c41f-…  Markus Becker, Key user of Einkauf
quickstart-1  |   login:    management  07d2-…  Dr. Klaus Richter, Viewer (read only)
```

Every start prints the same lines: the address, the administrator `admin` and its password, then
one login per role with its user name, password, person and role.

The app answers on this machine only (`127.0.0.1`).

::: tip Port 3000 taken?
Set another port for both commands, for example `C4V_HTTP_PORT=3100` (PowerShell:
`$env:C4V_HTTP_PORT = "3100"`).
:::

::: tip Name the commit you built
The account menu's **About C4visual** names the version and says the commit is unknown. To have it
name the commit, set it in the same shell before the second command:
`export C4V_COMMIT=$(git rev-parse HEAD)` (PowerShell: `$env:C4V_COMMIT = git rev-parse HEAD`).
:::

## Load the demo company

1. Open <http://127.0.0.1:3000>. If the page does not load yet, the server is still starting:
   `docker compose -f compose.quickstart.yaml ps` shows `healthy` after a few seconds.
2. Sign in as `admin` with the password from the log.
3. The landscape is empty. Press **Load the demo company** under its text and confirm.

A few seconds later the landscape shows Muster Antriebstechnik, a fictional maker of gearboxes,
geared motors and servo drives with about 600 employees: 20 departments along lead-to-cash, 79
processes, 39 systems and 9 local tools, their interfaces and the shop floor of its two plants.

## Sign in as someone else

The quick start has no company login, so people sign in with local accounts
([Sign-in](../operate/sign-in.md#without-a-company-login)). With the demo company come its people,
one ready login per role:

| User name | Person | Role |
|---|---|---|
| `expert` | Thomas Wagner | Expert: models the architecture and reviews proposals |
| `vertrieb` | Julia Schneider | Key user of Vertrieb: proposes changes for her department |
| `einkauf` | Markus Becker | Key user of Einkauf: proposes changes for his department |
| `management` | Dr. Klaus Richter | Viewer: reads everything, changes nothing |

Open a private window, or another browser, and sign in with a user name and its password from
`docker compose -f compose.quickstart.yaml logs quickstart`. As `vertrieb`, **My area** shows
Vertrieb, and a change Julia proposes there waits for `expert` or `admin` under **Review**. As
`management`, Dr. Klaus Richter reads every view but proposes nothing.

- The logins come with the demo company: loading it creates them as its last step, ready to use.
  Until then none of them signs in. If you set up your own company instead (with **Set up your own
  company**, an import, an upload or a first save), they never come, and `admin` stays the only
  account.
- The passwords stay across `down` and `up`, and so do the accounts as `admin` left them. After
  `down -v` the next start makes new ones.
- `admin` manages the accounts like any other: your initials at the top right, **Administration**,
  then **Local accounts** (**Lokale Konten** in German). **Reset password** gives a login a one-time
  password, which the person replaces at the next sign-in; **Create account** adds another person.

## Look around for two minutes

- *The landscape.* The figures **At a glance** count what stands out: manual interfaces, shadow IT
  to review, manual handovers. Double-click a system to see its context.
- *Three audiences.* Switch the **View mode** between **Management**, **Key user** and **Expert**:
  the same model, drawn for another reader. DE / EN and the theme sit beside it.
- *As-is and to-be.* Click `main` at the top left, choose `scenario/soll-2027`, then turn on **Show
  changes** on the landscape: what the scenario adds, changes and removes.
- *A process.* **Processes**, then Order-to-Cash: the BPMN diagram with the systems and data of each
  step, across six departments.
- *Search.* <kbd>Ctrl K</kbd> (<kbd>⌘ K</kbd> on a Mac) finds every system, process and master data
  object.

[A tour with the demo company](tour.md) ([Rundgang mit dem Beispielunternehmen](../de/getting-started/tour.md)
in German) takes about 30 minutes and also covers proposals, the review, the editor and the import.
[Read the company architecture](../use/read-the-architecture.md) explains every view.

## Trying the AI assistant

The interview assistant needs an API key of your own from Anthropic (`sk-ant-…`; its use is billed
to that account). The quick start passes no key to the server, and a key set in the shell does not
reach it: **Administration**, **AI assistant** then asks you to put the key on the server. Give it
one with an override file:

1. Save the key in a file of its own outside the repository, the key as its only line, for example
   `C:/Users/you/.c4visual/anthropic-api-key` (on Linux readable by uid 1000, the image's user).
2. Write `compose.ai.local.yaml` next to `compose.quickstart.yaml`, with that file's absolute path
   as `source` (git ignores `compose.*.local.yaml`, so it is never committed):

   ```yaml
   services:
     c4visual:
       environment:
         ANTHROPIC_API_KEY_FILE: /run/secrets/anthropic_api_key
       volumes:
         - type: bind
           source: C:/Users/you/.c4visual/anthropic-api-key
           target: /run/secrets/anthropic_api_key
           read_only: true
   ```

3. Start with both files. Every later `up` needs both; `logs`, `ps` and `down` work with the first
   alone.

   ```sh
   docker compose -f compose.quickstart.yaml -f compose.ai.local.yaml up -d --build
   ```

4. As `admin`, open **Administration**, **AI assistant** and press **Check connection**: it answers
   **Connection works**. Then tick **Enable AI assistant** and press **Save settings**. Now `admin`
   or `expert` invites someone under **Review**, **Interviews**, and `vertrieb` or `einkauf` starts
   one in **My area** ([The department interview](../use/interview.md)).

The key stays in its file: it is not in a compose file, the shell's history or the log. An interview
sends the department's part of the demo company and the answers to Anthropic
([what is sent](../operate/ai-assistant.md#what-is-sent-to-anthropic)). Behind a proxy that inspects
TLS, the build and the server need your company's CA as well: add the lines of
[Behind a TLS-inspecting proxy](../operate/install.md#behind-a-tls-inspecting-proxy) to the same
override file.

## Stop and remove it

```sh
docker compose -f compose.quickstart.yaml down       # stop; the data and the passwords stay
docker compose -f compose.quickstart.yaml up -d      # start again
docker compose -f compose.quickstart.yaml down -v    # stop and remove the data and the secrets
```

After `down -v` the next start is a new, empty install with new passwords.

## What the quick start is not

- *Not an install for a company.* It answers on `127.0.0.1` over plain http, the passwords sit in a
  Docker volume and in the log, and nothing is backed up. For your company, follow [Install and
  upgrade](../operate/install.md): your own host name and TLS, sign-in through your company login,
  backups. An install from `compose.yaml` creates no logins of the demo's people.
- *Not the prepared demo.* `pnpm demo` in the repository adds open proposals and a finished
  interview of the same people, and needs Node and pnpm ([A demo for your
  team](../operate/demo.md#a-dedicated-seeded-demo-from-a-checkout)).
- *Not a public demo.* A demo that anonymous visitors may open from the internet is the [public
  demo mode](../operate/public-demo.md).
