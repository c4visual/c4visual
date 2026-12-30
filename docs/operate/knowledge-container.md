# The knowledge container

<p class="lead">An optional second container that reads files and wiki pages for the knowledge about your systems: whether you need it, how to switch it on, and how to keep it out of the company network.</p>

Labels in `„…“` are quoted as the English interface shows them, with the German one beside it.

## Do you need it?

**Not to run C4visual.** It is off after the install. Without it no second image is pulled, no second container runs, and an upgrade needs nothing from you.

| You want to | You need it |
|---|---|
| Bring in a vendor's wiki, manuals or a [list of tables](../model/knowledge-sources.md) | Yes |
| Read, look up and delete what was brought in before | No |
| Find an English page with a German question ([search by meaning](#search-by-meaning)) | Yes |
| Show the [demo company](demo.md) | No |

**Why a container of its own:** documentation from outside is the most dangerous input C4visual gets, and reading it needs memory. So this container holds no key to anything else: no database password, no
repository, no AI key, no data and no open port. It asks the server for work and hands back pages, which the server checks like any other foreign input ([ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)).

**What it costs:**

| | |
|---|---|
| Memory | 2 GB, or 1 GB for reading files and pages alone, without the [search by meaning](#search-by-meaning), on top of what the server and the database have |
| Processors | Up to 2, only while it works |
| Disk | About 620 MB for its image, 330 of it the search model, which stays the same when you upgrade. What it brings in lies in the database, so the database and each backup grow ([Knowledge sources](customization.md#knowledge-sources)) |
| Machine | The one C4visual runs on. The images are there for x86-64 (amd64) and arm64. The search by meaning was measured on amd64 only: how fast it is on arm64 nobody knows yet. |
| Work | One value to generate, a rule at the reverse proxy, a firewall rule. Later both containers are upgraded together |

**Which way is yours:**

| C4visual runs | Go to |
|---|---|
| With Docker Compose on a Linux server | [Switch it on](#switch-it-on) |
| On Kubernetes | [Kubernetes](#kubernetes) |
| With Docker Desktop on Windows or macOS | [Docker Desktop](#docker-desktop) |
| As single containers, for example on Unraid | [Two single containers, without Compose](#two-single-containers-without-compose) |
| With the [quick start](../getting-started/quick-start.md) (`compose.quickstart.yaml`) | [Quick start](#quick-start) |

## Switch it on

With Docker Compose on a Linux server. You need C4visual 0.6.3 or newer and the memory for it ([Sizing](#sizing)).

1. **Create its credential**, at least 32 characters, and put it into `.env` with the switch:

   ```sh
   openssl rand -hex 32
   ```

   ```ini
   COMPOSE_PROFILES=knowledge
   C4V_KNOWLEDGE_TOKEN=<the generated value>
   ```

   The credential is the only thing the two containers share. It opens the paths below `/internal/knowledge/`, where the container asks for work, and
   nothing else. **Guard it like a password:** with the [search by meaning](#search-by-meaning), whoever has it and reaches
   these paths can get texts of documents and knowledge sources and the questions people ask. No session and no API token opens the container's routes.

2. **Pull and start:**

   ```sh
   docker compose pull
   docker compose up -d
   ```

3. **Close its routes at the reverse proxy**, so that they answer inside the host only:
   [The knowledge container's routes](reverse-proxy.md#the-knowledge-containers-routes).

4. **Keep it out of the company network** with the firewall rule [below](#the-firewall-rule). Docker alone does not do that.

5. **Check it:** Administration · „Knowledge container“ („Wissens-Container“) shows the state „Connected“ („Verbunden“) with the version and
   the last contact. „Start self-test“ („Selbsttest starten“) sends a small job through the whole way.

An empty `C4V_KNOWLEDGE_TOKEN` counts as not set. When the container runs without a credential, both sides say what is missing: its log, and the
page in the administration.

**The credential from a file:** set `C4V_KNOWLEDGE_TOKEN_FILE` instead and mount the file read-only into both services in `compose.override.yaml`.
Set only one of the two variables; with both the server refuses to start.

```yaml
services:
  c4visual:
    volumes:
      - /etc/c4visual/knowledge-token:/run/secrets/knowledge-token:ro
  knowledge:
    volumes:
      - /etc/c4visual/knowledge-token:/run/secrets/knowledge-token:ro
```

with `C4V_KNOWLEDGE_TOKEN_FILE=/run/secrets/knowledge-token` in `.env`. The image's user `node` (uid 1000) has to be able to read it.

## Kubernetes

Steps 1, 3 and 5 of [Switch it on](#switch-it-on) count here as well: generate the credential, close the routes at your ingress, and start the self-test at the end. The [reference manifests](kubernetes.md) hold the container as an optional
kustomize component. In your overlay:

```yaml
resources:
  - https://github.com/c4visual/c4visual//deploy/kubernetes/base?ref=v<version>
components:
  - https://github.com/c4visual/c4visual//deploy/kubernetes/components/knowledge?ref=v<version>
images:
  - name: ghcr.io/c4visual/c4visual
    digest: sha256:<digest>       # the release's IMAGE-DIGEST
  - name: ghcr.io/c4visual/c4visual-knowledge
    digest: sha256:<digest>       # the release's KNOWLEDGE-IMAGE-DIGEST
```

Add the key `C4V_KNOWLEDGE_TOKEN` to the Secret `c4visual-secrets`. With the private `secrets.env` of the [install](kubernetes.md#install-on-kubernetes), these lines generate the value and add it, and it does not land in the
history of your shell. A warning about a missing annotation is harmless. If a secret manager creates the Secret, add the key there.

```sh
printf '\nC4V_KNOWLEDGE_TOKEN=%s\n' "$(openssl rand -hex 32)" >> secrets.env
kubectl create secret generic c4visual-secrets --namespace c4visual --from-env-file=secrets.env --dry-run=client -o yaml | kubectl apply -f -
```

Then apply the overlay and start the server again, because it reads the Secret only when it starts:

```sh
kubectl apply -k .
kubectl --namespace c4visual rollout restart deployment/c4visual
kubectl --namespace c4visual rollout status deployment/c4visual-knowledge
```

When the container had just asked the old server, it can take up to a minute until the page shows it as connected.

It is a Deployment `c4visual-knowledge` with one pod and no Service. The pod meets the Pod Security Standard `restricted`, has no service account token and
gets that one key of the Secret, and the proxy when you set one. Number of processes: the pod's own limit cannot be set here; it is `podPidsLimit` of the nodes' kubelet.

**To read a wiki on the internet**, set `C4V_KNOWLEDGE_HOSTS` (and `C4V_KNOWLEDGE_CONTACT`) in the ConfigMap `c4visual-config`, which both read. `C4V_KNOWLEDGE_PROXY` is a key of the Secret,
because it may hold a password. [What it does](#read-a-wiki-on-the-internet).

**Its NetworkPolicy** lets nothing in, and out only the cluster's DNS, the server and port 443 on public addresses (so also the cluster's API where that has a public address; the pod has no token for it). It works only where the network plugin of the cluster enforces
policies: check that with a connection that must fail, here to the cluster's API:

```sh
kubectl --namespace c4visual exec deployment/c4visual-knowledge -- node -e 'require("node:net").connect(443, "kubernetes.default").on("connect", () => { console.log("NOT enforced"); process.exit(); }).on("error", (e) => console.log("closed", e.code)).setTimeout(4000, () => { console.log("closed"); process.exit(); })'
```

`closed` is right. `NOT enforced` means that this policy is missing or that the network plugin ignores it. Where the cluster's API has a public address, take a machine of your company network instead, with a port that is open
there. PostgreSQL is no test for it, because a policy of its own closes it as well.

Policies add up, so what else it may reach goes into a policy of your own beside this one. For a proxy at `10.1.2.3`, port 3128:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: c4visual-knowledge-proxy
spec:
  podSelector:
    matchLabels:
      app.kubernetes.io/name: c4visual
      app.kubernetes.io/component: knowledge
  policyTypes:
    - Egress
  egress:
    - to:
        - ipBlock:
            cidr: 10.1.2.3/32
      ports:
        - port: 3128
          protocol: TCP
```

A cluster whose DNS does not run as pods with the label `k8s-app: kube-dns` (a DNS cache on each node, OpenShift) needs such a policy for port 53, too. The public addresses of your own company
are not known to the policy: close them at your firewall.

**Tested:** CI's job `kubernetes` switches the component on in its kind cluster and checks that the container runs under `restricted`, reaches the server and port 443
outside, and reaches neither PostgreSQL nor the cluster's API nor port 80.

## Docker Desktop

For trying it out on Windows or macOS, as [Docker Desktop in general](install.md#platforms), not for a whole company. You need the folder with `compose.yaml` and `.env` in which C4visual runs already.

1. **Give Docker Desktop enough memory:** what C4visual has now and 2 GB more ([Sizing](#sizing)). With WSL 2, Windows sets the limit; elsewhere it stands in Docker Desktop under *Settings* · *Resources*.
2. **Create the credential.** Windows has no `openssl` of its own; the image of C4visual can do it. In PowerShell or a terminal, in that folder:

   ```sh
   docker compose exec c4visual node -p "require('node:crypto').randomBytes(32).toString('hex')"
   ```

3. **Put it into `.env`** with the switch, and save the file:

   ```ini
   COMPOSE_PROFILES=knowledge
   C4V_KNOWLEDGE_TOKEN=<the generated value>
   ```

4. **Pull and start:**

   ```sh
   docker compose pull
   docker compose up -d
   ```

5. **Check it:** Administration · „Knowledge container“ („Wissens-Container“) shows „Connected“ („Verbunden“). „Start self-test“ („Selbsttest starten“) sends a small job through the whole way.
6. **Bring in the first file:** [Create a source](../model/knowledge-sources.md#create-a-source) says where, [Bring in files](../model/knowledge-sources.md#bring-in-files) what to clear before.

**The firewall rule does not fit here,** because it is made for a Linux host. Docker Desktop runs the containers in a virtual machine of its own, and what they send
[leaves as traffic of your computer](https://docs.docker.com/desktop/features/networking/), from the process `com.docker.backend`. So what protects your network is your company's own firewall for this computer: what this
program may not reach, the container does not reach either. Bring in only files you trust there.

## Quick start

For trying it out, like the [quick start](../getting-started/quick-start.md) itself. It has no `.env` to put a switch into. Instead a second file adds the container, and you generate nothing: the first start writes the
credential into a Docker volume of its own.

1. **Give Docker enough memory:** 2 GB more than now ([Sizing](#sizing)).
2. **Get both files,** in the folder of the quick start. They belong to one version, so get the first one again, too: this also upgrades C4visual to that version, and your data stays.

   ```sh
   curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/compose.quickstart.yaml
   curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/compose.quickstart.knowledge.yaml
   ```

   In Windows PowerShell 5, write `curl.exe` instead of `curl`.

3. **Start with both:**

   ```sh
   docker compose -f compose.quickstart.yaml -f compose.quickstart.knowledge.yaml up -d
   ```

4. **Check it:** Administration · „Knowledge container“ („Wissens-Container“) shows „Connected“ („Verbunden“). When it shows „Different versions“ („Verschiedene Versionen“), the two files are not of the same version: repeat steps 2 and 3.

**From now on every command names both files,** also `logs`, `ps` and `down`. Started with the first file alone, the server is without the container again: the page says „Not set up“ („Nicht eingerichtet“), and what was brought in
stays and can be read. The container itself keeps running without work until you remove it as below. If you set another port, set `C4V_HTTP_PORT` before this command as well.

**To read a wiki on the internet,** name its host each time before you start, for example `C4V_KNOWLEDGE_HOSTS=wiki.example.com` (PowerShell: `$env:C4V_KNOWLEDGE_HOSTS = "wiki.example.com"`);
[Read a wiki on the internet](#read-a-wiki-on-the-internet) says what to consider before. The firewall rule fits here only on a Linux host. With Docker Desktop the same holds as [above](#docker-desktop).

**Switch it off** and remove the container; what was brought in stays:

```sh
docker compose -f compose.quickstart.yaml up -d --remove-orphans
```

**Remove everything,** the data and the credential, too:

```sh
docker compose -f compose.quickstart.yaml -f compose.quickstart.knowledge.yaml down -v
```

## Sizing

| Setting in `.env` | Default | What it limits |
|---|---|---|
| `C4V_KNOWLEDGE_MEMORY` | `2g` | Memory, the 64 MB of its `/tmp` included. The search model takes 0.8 GB while it works. One large file is read at a time: a PDF with 2,000 pages took 400 MB and ten seconds in our measurement |
| `C4V_KNOWLEDGE_CPUS` | `2` | Processors. Not more than the host has, or Docker does not start the container |

- **Too little memory** ends the reading of one file, not the container. An uploaded file ends with its reason, and you send it again with a higher limit, because C4visual does not keep it. The reading of a
  site is tried again, and ends with its reason after three failures without progress.
- It may use as many as 256 processes. Its root file system is read-only and it keeps nothing between jobs, so it needs no disk but its image.
- Add its memory to the host's: with a [minimum install](install.md#sizing) of 2 GB, plan 4 GB.
- **For reading alone 1 GB is enough** (`C4V_KNOWLEDGE_MEMORY=1g`). Below 1.5 GB the container does not start the search model, and the search goes by words.

## Search by meaning

The search in the knowledge base always works by words. With the container it also works by meaning, so that a German question finds an English page. A small model
does that, which is part of the image: it compares texts, writes nothing, and **no question and no text leaves the install** for it. The main switch for AI has nothing to do with it.

- **It begins by itself.** New texts are worked through in the background, about 12 passages a second on our machine with 2 processors: 200 pages in two minutes, 20,000 pages in 3 to 4
  hours. Until then the search finds the rest by words. While the container reads a file, the search goes by words, too. A line above the results says so when an answer went by words for this reason.
- **What the container gets for it:** the texts of all published documents and knowledge sources and every question, a few at a time. It keeps none of them ([What it sees](security.md#the-knowledge-container)).
- **How far it is** stands under Administration · „Knowledge container“, in the part „Search“ („Suche“).
- **What it needs:** the model starts with the first text and ends after ten minutes without work. From the first search on the server keeps the numbers in its memory: about 50 MB for 200,000 passages.
- **Switch it off** with `C4V_KNOWLEDGE_MEANING=false` in `.env` and `docker compose up -d`. What was computed stays in the database and is used again when you switch it on.

## Read a wiki on the internet

Off after the install: without a host in `.env` the container makes no connection to the internet. With one, Experts can fill a knowledge source of the kind
wiki from its pages ([how they do it](../model/knowledge-sources.md#read-a-wiki-on-the-internet)).

1. **Clear the rights first.** That everybody can read a page does not mean that the company may keep a copy. Read the site's terms or ask its operator. C4visual
   gives no legal advice.
2. **Name the hosts** in `.env`, exactly as they stand in the address, and start both containers again. When the pictures of the pages lie on another host, name that one, too:

   ```ini
   C4V_KNOWLEDGE_HOSTS=wiki.example.com, images.example.com
   C4V_KNOWLEDGE_CONTACT=it@example.com
   ```

   ```sh
   docker compose up -d
   ```

   There is no `*` and no setting in the app: only who has `.env` decides what is read. `C4V_KNOWLEDGE_CONTACT` is optional. It goes out with every request, so that the
   operator of the site can write to you instead of shutting you out.
3. **Behind a proxy** set `C4V_KNOWLEDGE_PROXY=http://proxy.example.com:3128`. The proxy has to refuse private addresses itself, because the container then no longer sees the address behind
   a name. In [the firewall rule](#the-firewall-rule) the proxy goes into `ALLOWED`; so does a host with another port than 443. A proxy that opens TLS with a certificate of its
   own needs your company's CA in this container: mount the PEM file read-only and name it in `NODE_EXTRA_CA_CERTS`, for the service `knowledge` as shown for the server under
   [Behind a TLS-inspecting proxy](install.md#behind-a-tls-inspecting-proxy). The certificate is always checked; no setting turns that off.

**How it reads:** one site at a time in the whole install, one page after the other with at least a second in between, longer when the site asks for it; one that asks for more than two minutes is not read. 10,000 pages take three hours or more.
It goes on in the background, survives restarts, and an Expert can stop it and let it go on. A MediaWiki is asked over its interface (`api.php`) when its `robots.txt` allows that: first for the list of its articles, then for one after the other. Many large wikis forbid it; they are read page by page. A reservation of rights is looked for on the page you name, at the begin of each run; one that stands on a single article only is seen page by page, but not over the interface. It has no login and sends no cookies. **What goes out** are the addresses of the pages, the name `C4visual` with its version and your
contact address. The site's operator sees your address on the internet and what is read.

**Reading it again:** once a site is in use, an Expert finds „Update now“ on the source, and „Update by itself“: never, weekly or monthly. It is „Never“ until somebody chooses something else. Each time the hosts allowed now and the site's `robots.txt` count.
An update that is due waits when the container is off, another site is being read or a prepared state is open, and runs once afterwards. When finished it is used by itself. An Expert decides when it is incomplete, has fewer than half as many pages as before,
names another licence, or when there may be a page among them that was removed for good before. What waits stands under „To do“. While knowledge about systems is [switched off](customization.md#features-on-or-off), nobody sees it there; the updates go on.

**What stops it, and nobody can override:** a ban in the site's `robots.txt`; a reservation of rights that machines can read (`tdmrep.json`, the header or meta tag `tdm-reservation`, and
marks that forbid use by an AI or a copy); and a check whether a person is reading. Then, and for a wiki behind a login or in your own network, a zip file with the pages is the way.

## The firewall rule

**What Docker does and does not do.** The container shares one internal network with the server and has a second one, `knowledge-out`, as its way to the internet. It does not reach
PostgreSQL, neither by name nor by address. It does reach everything else the host reaches: the internet, and also the machines of your company network and services on the host itself.
C4visual refuses private addresses, but that binds only code that still obeys. A harmful file that took over the container would not. The rule below holds
for the container itself.

With it the container reaches only:

- the server, over their common network;
- the DNS servers you name, and those that Docker asks on its behalf;
- port 443 on public addresses;
- a proxy or another port that you name.

The rest of the company network, the host and the cloud's metadata address stay closed. **What the rule cannot stop:** a container that was taken over can still send
what it works on to a server on the internet, over port 443 or in the names it asks for.

**Tried on** Ubuntu 26.04 with Docker Engine 29 and its default firewall backend (iptables), on a host with a machine in a private network beside it: before
the rule the container reached that machine and the host, after it neither; server, names and port 443 kept working, also after a restart of
Docker, a new start of the host and a network that was created again. The rule changes nothing for the server: it still reaches your identity provider or mail server in the
company network. Not tried: rootless Docker, Docker Desktop, `firewalld`, and Docker's experimental nftables backend, which has no `DOCKER-USER` chain.

1. **Give the bridges of both networks fixed names**, which the rule can use. In `compose.override.yaml`:

   ```yaml
   networks:
     knowledge:
       driver_opts:
         com.docker.network.bridge.name: c4v-knowledge
     knowledge-out:
       driver_opts:
         com.docker.network.bridge.name: c4v-know-out
   ```

   When the networks exist already, they have to be created again. The app is away for a moment, and no data is touched:

   ```sh
   docker compose down
   docker compose up -d
   ```

2. **Save the rule** as `/usr/local/sbin/c4visual-knowledge-firewall`, with your DNS servers in it. Which ones Docker asks, the container itself
   says, in the line `ExtServers`:

   ```sh
   docker compose exec knowledge cat /etc/resolv.conf
   ```

   One in the form `host(127.0.0.53)` needs no entry, because Docker asks it from the host. When public addresses belong to your company, add them to `CLOSED`.

   ```sh
   #!/bin/sh
   # What the knowledge container of C4visual may reach. Run it again after a change: it replaces its own rules.
   set -eu

   # Your DNS servers, separated by spaces.
   DNS="192.0.2.53"
   # Only when needed: a proxy or another port, for example "10.1.2.3:3128".
   ALLOWED=""
   # Never reachable. Add the public addresses that belong to your company.
   CLOSED="0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12
     192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4"

   # The network with the server, and the container's own way out.
   BRIDGES="c4v-knowledge c4v-know-out"
   CHAIN=C4V-KNOWLEDGE

   # The chain is replaced in one step, so there is no moment without rules.
   {
     echo "*filter"
     echo ":$CHAIN - [0:0]"
     echo "-A $CHAIN -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN"
     for bridge in $BRIDGES; do
       echo "-A $CHAIN -i $bridge -o $bridge -j RETURN"
     done
     for server in $DNS; do
       echo "-A $CHAIN -d $server -p udp --dport 53 -j RETURN"
       echo "-A $CHAIN -d $server -p tcp --dport 53 -j RETURN"
     done
     for target in $ALLOWED; do
       echo "-A $CHAIN -d ${target%:*} -p tcp --dport ${target##*:} -j RETURN"
     done
     echo "-A $CHAIN -m addrtype --dst-type LOCAL -j REJECT"
     for range in $CLOSED; do
       echo "-A $CHAIN -d $range -j REJECT"
     done
     echo "-A $CHAIN -p tcp --dport 443 -j RETURN"
     echo "-A $CHAIN -j REJECT"
     echo "COMMIT"
   } | iptables-restore --wait --noflush

   # To other machines (Docker's chain for your rules) and to this host itself.
   iptables --wait -N DOCKER-USER 2>/dev/null || true
   for bridge in $BRIDGES; do
     for chain in DOCKER-USER INPUT; do
       iptables --wait -C "$chain" -i "$bridge" -j "$CHAIN" 2>/dev/null ||
         iptables --wait -I "$chain" -i "$bridge" -j "$CHAIN"
     done
   done

   # The networks have no IPv6. Should somebody switch it on, nothing leaves over it.
   ip6tables --wait -N DOCKER-USER 2>/dev/null || true
   for bridge in $BRIDGES; do
     ip6tables --wait -C DOCKER-USER -i "$bridge" ! -o "$bridge" -j REJECT 2>/dev/null ||
       ip6tables --wait -I DOCKER-USER -i "$bridge" ! -o "$bridge" -j REJECT
     ip6tables --wait -C INPUT -i "$bridge" -j REJECT 2>/dev/null ||
       ip6tables --wait -I INPUT -i "$bridge" -j REJECT
   done
   ```

3. **Let it run before Docker** at every start of the host. Save this as `/etc/systemd/system/c4visual-knowledge-firewall.service`:

   ```ini
   [Unit]
   Description=What the knowledge container of C4visual may reach
   After=network-pre.target
   Before=docker.service

   [Service]
   Type=oneshot
   RemainAfterExit=yes
   ExecStart=/usr/local/sbin/c4visual-knowledge-firewall

   [Install]
   WantedBy=docker.service
   ```

   ```sh
   sudo chmod 755 /usr/local/sbin/c4visual-knowledge-firewall
   sudo systemctl daemon-reload
   sudo systemctl enable --now c4visual-knowledge-firewall.service
   ```

   After you change the script, and after another tool has loaded its own firewall rules anew (`ufw reload`, for example), run
   `sudo systemctl restart c4visual-knowledge-firewall.service`.

4. **Check it from inside the container.** The first line must say `closed` for a machine of your company network that the host itself reaches, here
   an intranet server at `10.1.2.3`; the others must say `open`:

   ```sh
   reach() { docker compose exec -T knowledge node -e 'const s = require("node:net").connect({ host: process.argv[1], port: Number(process.argv[2]) });
     const end = (text) => { console.log(process.argv[1], text); process.exit(); };
     s.on("connect", () => end("open")); s.on("error", () => end("closed")); setTimeout(() => end("closed"), 4000)' "$1" "$2"; }
   reach 10.1.2.3 443
   reach c4visual 3000
   reach github.com 443
   ```

With [two single containers](#two-single-containers-without-compose) there is no Compose: write `docker exec c4visual-knowledge` in place of `docker compose exec -T knowledge`.

The self-test of step 5 above has to end well afterwards, too.

## Change the credential

Put a new value into `.env` (or into the file) and start both again:

```sh
docker compose up -d --force-recreate c4visual knowledge
```

The old value stops working at once. A job that was running goes on from its last stored part; one that reads an uploaded file asks for the file
again, because C4visual does not keep it.

## Switch it off

Remove `COMPOSE_PROFILES=knowledge` from `.env`, **then** stop its container, because Compose leaves a container of a profile that is off as it is:

```sh
docker compose --profile knowledge rm --stop --force knowledge
docker compose up -d
```

Leave the credential in `.env` when it is only for a while: for up to 50 seconds the page still says „Connected“ („Verbunden“), then „No contact right now“ („Gerade kein Kontakt“), and after 90 seconds that the container is not reachable. After a restart of the server it says „Waiting for the container“ („Wartet auf den Container“) for up to half a minute first. Without the credential it says that
it is not set up. What was brought in stays in both cases. The empty Docker networks `c4visual_knowledge` and `c4visual_knowledge-out` remain and do nothing.

## Upgrade both together

Both images carry the same version, and the server gives a container of another version no work: the page in the administration names both versions.
`docker compose pull` and `docker compose up -d` of the [upgrade](upgrade.md) take both.

When `.env` names the server's image (`C4V_IMAGE`), for example with a digest, name this one as well and change both lines at every upgrade:

```ini
C4V_IMAGE=ghcr.io/c4visual/c4visual:<version>@sha256:<IMAGE-DIGEST of the release>
C4V_KNOWLEDGE_IMAGE=ghcr.io/c4visual/c4visual-knowledge:<version>@sha256:<KNOWLEDGE-IMAGE-DIGEST of the release>
```

It is signed like the server's image; [Verify the image](install.md#verify-the-image) works with its name in place of the server's. Its npm packages and their
licences are in `/app` of the image and among the release's files (`c4visual-knowledge-image-…`).

## Your own compose file or networks

An upgrade does not need the new parts of `compose.yaml`. If you keep a compose file of your own, everything works as before without them. To use the container, copy
from the release's `compose.yaml`: the service `knowledge`; the networks `knowledge` (with `internal: true`) and `knowledge-out`; and, for the service `c4visual`, the variables
`C4V_KNOWLEDGE_TOKEN`, `C4V_KNOWLEDGE_TOKEN_FILE` and `C4V_KNOWLEDGE_HOSTS` and the lines `networks: [default, knowledge]`.

If a `compose.override.yaml` names networks for `c4visual`, Compose adds the server's own two, `default` and `knowledge`, to yours. The server still reaches everything it reached. But where it
is in more than one ordinary network, Docker chooses the one its published port comes in through. So check `remoteAddress` in the log after the upgrade and, with
`C4V_TRUST_PROXY` set, name the gateway that really shows there, or make your other network `internal` when nothing needs to get out through it.

Whatever you change: `C4V_TRUST_PROXY` names your reverse proxy only, never a wide range that holds one of the container's networks. Otherwise the container could invent client
addresses.

## Hosts without internet

The container needs no internet for uploaded files. Bring the images to the host as you do with the others:

```sh
docker pull ghcr.io/c4visual/c4visual:<version>
docker pull ghcr.io/c4visual/c4visual-knowledge:<version>
docker pull postgres:17@sha256:<digest of compose.yaml>
docker tag postgres:17@sha256:<digest of compose.yaml> postgres:17-c4visual
docker save --output c4visual-<version>.tar ghcr.io/c4visual/c4visual:<version> \
  ghcr.io/c4visual/c4visual-knowledge:<version> postgres:17-c4visual
# on the host without internet:
docker load --input c4visual-<version>.tar
```

A digest does not always survive the way through a file, so PostgreSQL gets a tag of its own. Name it in `compose.override.yaml` of that host:

```yaml
services:
  postgres:
    image: postgres:17-c4visual
```

A registry of your own works, too: name its images with `C4V_IMAGE` and `C4V_KNOWLEDGE_IMAGE` in `.env`.

## Build both from source

As in [Build the image from source](install.md#build-the-image-from-source), with one more file. In `.env`:

```ini
C4V_IMAGE=c4visual:local
C4V_KNOWLEDGE_IMAGE=c4visual-knowledge:local
```

```sh
docker compose -f compose.yaml -f compose.build.yaml -f compose.build.knowledge.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
```

Always build both from the same checkout: a different commit counts as a different version.

## Two single containers, without Compose

For platforms that start single containers instead of a compose file, Unraid for example. Steps 1, 3, 4 and 5 of [Switch it on](#switch-it-on) count here as well: the credential, the routes at the reverse proxy, the firewall rule and the self-test. This container needs two plain variables: the server's address and the credential. The server needs
the credential as well.

| Variable | On which container | Value |
|---|---|---|
| `C4V_KNOWLEDGE_TOKEN` | both | the same generated value |
| `C4V_KNOWLEDGE_SERVER_URL` | the knowledge container | the server as this container sees it, for example `http://c4visual:3000` |

Put both containers into one Docker network that you create, so that the name `c4visual` works, and leave PostgreSQL out of it: the server is in two networks then. Make it
`--internal`: otherwise the published port of the server may come in through it, and `C4V_TRUST_PROXY` no longer fits. The knowledge container
gets a second network for its way to the internet. Nobody sets the limits of `compose.yaml` for you there, so set them by hand:

```sh
docker network create --internal --opt com.docker.network.bridge.name=c4v-knowledge c4visual_knowledge
docker network create --opt com.docker.network.bridge.name=c4v-know-out c4visual_knowledge-out
docker network connect c4visual_knowledge c4visual
docker create --name c4visual-knowledge --restart unless-stopped --init \
  --network c4visual_knowledge \
  --read-only --tmpfs /tmp:size=64m --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 2g --memory-swap 2g --cpus 2 --pids-limit 256 \
  --env C4V_KNOWLEDGE_SERVER_URL=http://c4visual:3000 \
  --env C4V_KNOWLEDGE_TOKEN=<the generated value> \
  ghcr.io/c4visual/c4visual-knowledge:<version>
docker network connect c4visual_knowledge-out c4visual-knowledge
docker start c4visual-knowledge
```

On Unraid the options from `--init` on belong into *Extra Parameters* of the template (without `--network`, `--env` and the image, which have fields of their own). No port and no path
is mapped. The two networks carry the names that [the firewall rule](#the-firewall-rule) looks for. On a platform without systemd, such as Unraid, step 3 there does not
fit: let the script run at the platform's own start, before its containers. These steps have not been tried on a real Unraid.

**Update both together,** also where a tool offers the updates one by one. In between, the page in the administration shows „Different versions“ („Verschiedene Versionen“) with
both numbers. That is normal and nothing is lost: the jobs wait until both are the same, then they go on.

## When it does not work

| The page says | What to do |
|---|---|
| Not set up | The server has no credential: set `C4V_KNOWLEDGE_TOKEN` and start it again; with the quick start, start it [with both files](#quick-start). A container that asks without the right credential is named there, too |
| Not in touch yet, not reachable | `docker compose ps` and `docker compose logs knowledge`. Is `COMPOSE_PROFILES=knowledge` still in `.env`? With the quick start: was the last command given with both files? A firewall rule between the two shows here as well |
| Different versions | Upgrade both to the same version ([above](#upgrade-both-together)) |
| Connected, but nothing is read from the internet | The dialog of the source names the reason. A host the container does not know: `C4V_KNOWLEDGE_HOSTS` differs between the two, start both again. A host that is not found: the DNS server, or [the firewall rule](#the-firewall-rule) |

The server does not depend on the container: `/api/v1/health` stays `ok` without it. The container's own health check fails when its work stands still or it has no credential, not when the
server is away.
