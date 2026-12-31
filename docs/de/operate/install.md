# C4visual installieren

<p class="lead">C4visual für Ihr Unternehmen mit Docker Compose oder auf Kubernetes betreiben: die Voraussetzungen, die Dimensionierung, die Installation in sieben Schritten, die MCP-Anmeldung und ein Netz hinter einem TLS-prüfenden Proxy.</p>

C4visual läuft auf Ihrer eigenen Infrastruktur, eine Installation je Unternehmen. Die
Referenzinstallation ist [`compose.yaml`](../../../compose.yaml) im Wurzelverzeichnis des Repositorys;
ein Cluster betreibt dasselbe mit den Referenz-Manifesten für [Kubernetes](kubernetes.md).
Um sich zuerst umzusehen, auf einem Rechner und ohne etwas einzurichten, nehmen Sie den
[Schnellstart](../getting-started/quick-start.md).

## Was Sie installieren

| Teil | Was es ist |
|---|---|
| Dienst `c4visual` | Ein Image: der API-Server, die Web-App, der MCP-Endpunkt (`/mcp`) und der Git-Endpunkt (`/git/c4visual.git`), dazu `git` (2.38 oder neuer; mit einer älteren Version verweigert der Server den Start). Node 24 auf Debian, läuft als der Benutzer ohne Sonderrechte `node` (uid 1000) mit schreibgeschütztem Root-Dateisystem. Lauscht auf Port 3000; Health-Check unter `/api/v1/health` |
| Dienst `postgres` | PostgreSQL 17: Benutzer, Rollenzuweisungen und Zuordnungen, Sitzungen, API-Tokens, Vorschläge, das Audit-Log, Caches |
| Dienst `knowledge` | Optional, standardmäßig aus: ein zweites Image, das Dokumentation über Ihre Systeme für die Wissensbasis liest ([Der Wissens-Container](knowledge-container.md)). Eine Installation, die ihn nicht einschaltet, lädt und startet ihn nicht |
| Volume `repo` | `/data/repo`, das Unternehmens-Repository (bare git): **die maßgebliche Quelle** für alle Architekturinhalte |
| Volume `postgres` | Die Datenbankdateien |
| Reverse Proxy (Ihrer) | TLS-Terminierung (Caddy, nginx, IIS mit ARR, Traefik), leitet an `127.0.0.1:3000` weiter; siehe [Reverse Proxy](reverse-proxy.md) |

Das Image enthält außerdem in `/app` die Dateien `THIRD-PARTY-NOTICES.txt` (die Lizenzen aller
mitgelieferten npm-Pakete), `LICENSE` und `c4visual.cdx.json` (das CycloneDX-Verzeichnis der
mitgelieferten npm-Pakete, für Image-Scanner). Der Browser liest die Hinweise unter
`/THIRD-PARTY-NOTICES.txt` und die MIT-Lizenz unter `/LICENSE.txt`; „Über C4visual“ im Kontomenü
verlinkt beide.

Der Server sendet keine Telemetrie. Er verbindet sich nur mit PostgreSQL, dem eingerichteten
Anmeldedienst und, wenn Sie sie einrichten, mit dem KI-Anbieter, dem Git-Host des
[Push-Spiegels](git-and-mirror.md#push-spiegelung) und Ihrem SMTP-Server
([E-Mail-Benachrichtigungen](email-notifications.md)). Der optionale [Wissens-Container](knowledge-container.md) liest
die Websites, die Sie in `C4V_KNOWLEDGE_HOSTS` nennen, über https; ohne einen Namen dort baut er keine Verbindung ins Internet auf. Die vollständige Aufstellung für
eine Sicherheitsprüfung: [Sicherheit](security.md).

Jede Einstellung ist eine Umgebungsvariable: [Konfiguration](../../reference/configuration.md).
Sicherungen haben eine eigene Seite: [Sichern und wiederherstellen](backup.md).

## Voraussetzungen

### Plattformen

| Was | Unterstützt |
|---|---|
| Host | Ein Linux-Server oder eine Linux-VM auf x86-64 (amd64), etwa Ubuntu 24.04 LTS, Debian 12 oder 13 oder RHEL 9, mit Docker Engine 23 oder neuer (ein Build aus dem Quellcode braucht ihr BuildKit) und dem Docker-Compose-Plugin v2. Das veröffentlichte Image gibt es für linux/amd64 und linux/arm64. Die CI testet jede Änderung auf x86-64-Linux; auf einem nativen arm64-Host baut und startet sie das Image wöchentlich und vor jedem Release, ohne die End-to-End-Tests |
| Windows Server | Seine eigene Container-Laufzeit führt nur Windows-Container aus, nicht das Linux-Image: Betreiben Sie C4visual in einer Linux-VM (Hyper-V, VMware) und, wenn Sie möchten, IIS unter Windows als [Reverse Proxy](reverse-proxy.md#iis) davor |
| Docker Desktop (Windows, macOS) | Zum Ausprobieren von C4visual und für die Entwicklung, nicht für den Produktivbetrieb. Docker Desktop braucht in Unternehmen oberhalb seiner Größe für die kostenlose Nutzung ein bezahltes Abonnement |
| Instanzen | Genau ein Container `c4visual` je Installation (vorbereitete Uploads und der Status des Spiegels liegen in seinem Arbeitsspeicher), mit dem Dienst `postgres` aus `compose.yaml`, oder auf [Kubernetes](kubernetes.md) genau ein Pod des Deployments `c4visual` mit dem StatefulSet `c4visual-postgres`; die CI wendet diese Manifeste auf einen kind-Cluster (Kubernetes 1.37) an und prüft Health, eine Anmeldung, einen Upload, einen git clone über `/git` und einen Neustart, aber keinen Ingress-Controller und keine andere Distribution. Podman, Swarm und ein externes PostgreSQL gehören nicht zur Referenzinstallation und sind ungetestet |
| Reverse Proxy | Jeder Proxy, der TLS terminiert und HTTP/1.1 an Port 3000 weiterleitet, dabei Anfrage- und Antwortinhalte auf `/git` streamt und Antworten vom Typ `text/event-stream` ungepuffert durchreicht: [Caddy, Traefik, nginx und IIS](reverse-proxy.md) |
| Browser | Aktuelle Versionen von Edge, Chrome, Firefox und Safari. Die End-to-End-Tests laufen in Chromium |
| Netz, Installation | Der Host lädt das veröffentlichte Image von `ghcr.io` (mit dem [Wissens-Container](knowledge-container.md) zwei) und das Image `postgres` von Docker Hub über HTTPS. Ein [Build aus dem Quellcode](#das-image-aus-dem-quellcode-bauen) braucht zusätzlich Docker Hub (das Image `node`), `registry.npmjs.org` (pnpm und die npm-Pakete) und `deb.debian.org` (git und die CA-Zertifikate), für das Image des Wissens-Containers auch `github.com` (sein Suchmodell). Hinter einem Unternehmensproxy richten Sie ihn in den Proxy-Einstellungen von Docker für den Daemon (Image-Downloads) und für einen Build ein; ein Proxy, der TLS prüft, braucht zusätzlich seine CA in einem Build ([Hinter einem TLS-prüfenden Proxy](#hinter-einem-tls-prüfenden-proxy)) |
| Netz, Betrieb | Die Benutzer erreichen den Reverse Proxy über HTTPS. Der Server verbindet sich nach außen nur mit dem OIDC-Anbieter und, wenn eingerichtet, mit dem KI-Anbieter, dem Git-Host des Push-Spiegels und Ihrem SMTP-Server ([E-Mail-Benachrichtigungen](email-notifications.md)). Der Spiegel kann seinen Git-Host über einen ausgehenden HTTP-Proxy erreichen: `C4V_MIRROR_PROXY` ([Über einen ausgehenden Proxy](git-and-mirror.md#über-einen-ausgehenden-proxy)). Der optionale [Wissens-Container](knowledge-container.md#ein-wiki-im-internet-lesen) liest die Websites, die Sie in `C4V_KNOWLEDGE_HOSTS` nennen, über https; ohne einen Namen dort baut er keine Verbindung ins Internet auf |

### Dimensionierung

Eine Installation bedient das ganze Unternehmen: einige hundert Betrachter, einige Dutzend Key-User
und eine Handvoll Experten.

| | Minimum | Empfohlen |
|---|---|---|
| CPU | 2 vCPU | 4 vCPU |
| RAM | 2 GB | 4 GB |
| Festplatte | 20 GB | 40 GB |

- **CPU** bestimmt, wie viele Arbeitsbereiche gleichzeitig kompiliert werden: ein Compile-Worker je
  CPU des Containers minus eins, höchstens 4 (`C4V_COMPILE_WORKERS`,
  [Betrieb](running.md#betrieb)). Ein Kompilieren läuft einmal je Commit; alles
  andere ist leicht.
- **RAM:** Gemessen am Referenz-Arbeitsbereich (Muster Fertigung, 117 Elemente) brauchte der Server
  im Leerlauf etwa 100 MB und nach seinem ersten Kompilieren etwa 160 MB, PostgreSQL etwa 60 MB.
  Jeder Compile-Worker hält einen Compiler im Speicher, und ein Unternehmensmodell ist größer als
  das Beispiel, deshalb lässt die Empfehlung Raum für vier Worker und das Betriebssystem. Auf einem
  Host mit knappem Speicher senken Sie `C4V_COMPILE_WORKERS`. `C4V_COMPILE_WORKER_MEMORY_MB` (64
  bis 65536, Standard: keine Grenze) begrenzt den Heap jedes Workers: Ein Kompilieren, das mehr
  braucht, schlägt fehl und sein Worker wird ersetzt, statt dass ein sehr großer Arbeitsbereich dem
  ganzen Server den Speicher nimmt. Halten Sie die Zahl der Worker mal die Grenze unter dem
  Speicher des Containers ([Kompilieren](running.md#kompilieren)). Der Import von
  Tabellen und Word-Dateien liest eine Datei nach der anderen in einem eigenen Worker mit bis zu 512 MB Heap, oder 16 MB je MB von
  `C4V_UPLOAD_MAX_MB`, wenn das mehr ist (über 32): Rechnen Sie ihn neben den Compile-Workern ein.
- **Festplatte:** Das Image hat etwa 360 MB, aber der Bau aus dem Quellcode braucht die
  Basis-Images, den pnpm-Speicher und den Build-Cache: Halten Sie 10 GB für Docker frei
  (`docker image prune` und `docker builder prune` geben nach Aktualisierungen Platz frei). Viel
  Platz können die Bilder von Dokumenten brauchen: bis zu
  [`C4V_DOCUMENT_PICTURES_MAX_MB`](customization.md#bilder-von-dokumenten) (Standard 2000 MB) in PostgreSQL und
  etwa noch einmal so viel in jedem Dump, den Sie aufbewahren. Mehr können die [Wissensquellen](customization.md#wissensquellen) brauchen:
  standardmäßig bis zu 3000 MB Bilder und 250 MB Texte, dazu ein Suchindex, der ein Mehrfaches der Texte belegt, und etwa 120 MB für eine Liste mit
  1.000.000 Spalten. Während Personen Word-Dateien einbringen, brauchen
  die Dateien und was daraus gelesen wurde für höchstens 24 Stunden bis zu 2000 MB mehr. Der Rest ist klein: Das Unternehmens-Repository umfasst Megabytes; PostgreSQL hält den
  Compile-Cache (eine Zeile je kompiliertem Commit, Megabytes bei einem großen Modell, standardmäßig
  100 aufbewahrt), das Audit-Log und die Interviewtexte. API-Tokens werden 90 Tage nach ihrem
  Ablauf gelöscht, beim Start und täglich (`expired API tokens pruned` im Log mit der Anzahl); die
  Frist ist fest ([Lebensdauer](running.md#lebensdauer)). Eine abgelaufene
  MCP-Verbindung verschwindet spätestens dann, meist früher: Die nächste Freigabe oder
  Registrierung einer MCP-Anmeldung entfernt abgelaufene Verbindungen.
- **Mit dem optionalen [Wissens-Container](knowledge-container.md#dimensionierung)** rechnen Sie 2 GB Arbeitsspeicher dazu, oder 1 GB ohne die
  Suche nach Sinn, und etwa 620 MB Festplatte für sein Image. Im Beispiel für einen Host mit 4 GB unten ist dafür kein Platz.
- **Sicherungen** brauchen Platz außerhalb des Hosts für ein Bundle und einen Dump je Tag, nach
  Ihren Aufbewahrungsregeln ([Sichern und wiederherstellen](backup.md)).

Optionale Ressourcengrenzen gehören in `compose.override.yaml` neben `compose.yaml` (Compose lädt
die Datei automatisch). Für einen **Host mit 4 GB** ist dies ein Ausgangsbudget, kein gemessenes
Maximum:

```yaml
services:
  c4visual:
    mem_limit: 2g
    pids_limit: 256
  postgres:
    mem_limit: 1g
    pids_limit: 128
```

Lassen Sie den übrigen Arbeitsspeicher dem Host, Docker und dem Dateisystem-Cache. Beginnen Sie mit
zwei Compile-Workern und `C4V_COMPILE_WORKER_MEMORY_MB=512` innerhalb des Budgets von 2 GB für die
App; die Heaps der Worker umfassen nicht den gesamten Prozess- und nativen Speicher. Messen Sie Ihr
Modell und gleichzeitige Importe, bevor Sie einen der beiden Werte erhöhen. Eine Speichergrenze des
Containers kann seinen Prozess beenden; eine PID-Grenze zählt auch Node-Threads und
Git-Kindprozesse. Erhöhen Sie diese optionalen Werte, wenn berechtigte Arbeit sie erreicht, und
überwachen Sie Ausfälle durch Speicher- (OOM) und PID-Grenzen. Ein Host mit dem Minimum von 2 GB
braucht kleinere, gemessene Budgets, nicht diese Beispiele für 4 GB.

## Installieren

Sie brauchen einen Host wie oben und einen DNS-Namen mit einem TLS-Zertifikat an Ihrem Reverse
Proxy. Die Installation führt das veröffentlichte, signierte Image
`ghcr.io/c4visual/c4visual:<version>` aus der GitHub Container Registry aus; es stattdessen
[aus dem Quellcode zu bauen](#das-image-aus-dem-quellcode-bauen), ist möglich.

1. **Das Release holen.** Der Checkout eines Release-Tags enthält `compose.yaml`, `.env.example` und
   die Dateien, die die [Sicherung](backup.md) verwendet. Die
   [Releases](https://github.com/c4visual/c4visual/releases) listen die Tags mit ihren Notizen;
   `<version>` unten ist der Tag ohne sein `v`.

   ```sh
   git clone https://github.com/c4visual/c4visual.git c4visual
   cd c4visual
   git checkout <release tag>
   ```

2. **Einrichten.** Kopieren Sie das Beispiel und füllen Sie die drei Pflichtwerte aus; jede Variable
   ist in [`.env.example`](../../../.env.example) erklärt. Halten Sie `.env` vertraulich.

   ```sh
   cp .env.example .env
   openssl rand -base64 48 | tr -d '/+='    # run twice: POSTGRES_PASSWORD and C4V_SESSION_SECRET
   ```

   - `C4V_PUBLIC_URL`: die Adresse, die die Benutzer öffnen, z. B. `https://c4visual.example.com`.
   - `POSTGRES_PASSWORD`: nur Buchstaben, Ziffern, `-` und `_` (es wird Teil einer
     Verbindungs-URL). Es wird festgelegt, wenn das Datenbank-Volume angelegt wird; eine spätere
     Änderung braucht `ALTER USER` in der Datenbank.
   - `C4V_SESSION_SECRET`: signiert das Sitzungscookie; eine Änderung meldet alle ab.

   Compose verweigert den Start, solange einer dieser Werte leer ist.

   Setzen Sie außerdem `C4V_IMAGE` auf das Release, das Sie installieren,
   `ghcr.io/c4visual/c4visual:<version>`: `.env` nennt dann die Version, die Sie betreiben, und
   eine Aktualisierung ändert sie dort.

3. **Das Image laden** und seine Signatur prüfen wie unter [Das Image prüfen](#das-image-prüfen)
   unten. Das Image trägt seine Version und seinen Commit, sodass der Dialog „Über C4visual“,
   `/api/v1/health` und die Logzeile `server ready` genau dieses Release nennen.

   ```sh
   docker compose pull
   ```

4. **Den lokalen Administrator einrichten** (Ersteinrichtung und Notfallzugang,
   [ADR-0008](../../adr/0008-roles-department-scope-oidc.md)). Erzeugen Sie einen Passwort-Hash
   (der Befehl fragt nach dem Passwort, mindestens 12 Zeichen) und tragen Sie ihn in `.env` als
   `C4V_ADMIN_PASSWORD_HASH` ein; behalten Sie `C4V_ADMIN_USERNAME=admin` oder wählen Sie einen
   anderen Namen:

   ```sh
   docker compose run --rm --no-deps c4visual node hash-password.mjs
   ```

   **Die interaktive Abfrage zeigt das Passwort an.** Nutzen Sie sie nur in einem privaten Terminal
   ohne Aufzeichnung oder Bildschirmfreigabe. Damit das Passwort weder im Terminal erscheint noch in
   der Shell-Historie landet, nutzen Sie stattdessen die verdeckte Abfrage von Bash und die
   Eingabe über eine Pipe an die CLI (kein Passwort in Befehlsargumenten):

   ```bash
   read -r -s -p 'Admin password: ' C4V_SETUP_PASSWORD; printf '\n'
   printf '%s' "$C4V_SETUP_PASSWORD" | docker compose run --rm --no-deps -T c4visual node hash-password.mjs
   unset C4V_SETUP_PASSWORD
   chmod 600 .env
   ```

   Der Hash enthält kein `$` und braucht deshalb keine Anführungszeichen. (`C4V_ADMIN_PASSWORD` mit
   dem Klartextpasswort funktioniert auch, lässt das Passwort aber in `.env` stehen. Compose ersetzt
   `$NAME` in einem Wert ohne Anführungszeichen, deshalb steht ein Passwort mit `$` in einfachen
   Anführungszeichen, die Compose wörtlich nimmt: `C4V_ADMIN_PASSWORD='…'`. Das gilt auch für ein
   Passwort in `C4V_SMTP_URL` oder `C4V_MIRROR_PROXY`.) Alle anderen
   erhalten ihre Anmeldung später, unter [Anmeldung und Rollen](sign-in.md): über
   Ihren Identitätsanbieter oder, in einem Unternehmen ohne einen solchen, mit
   [lokalen Konten](sign-in.md#ohne-firmen-login), die Sie in der App anlegen
   (`C4V_LOCAL_ACCOUNTS`, standardmäßig an, solange kein Identitätsanbieter eingerichtet ist).

5. **Starten**

   ```sh
   docker compose up -d
   docker compose ps                         # both services "healthy" after a few seconds
   curl http://127.0.0.1:3000/api/v1/health  # {"status":"ok", "version":..., "commit":...}
   ```

   Der erste Start legt das leere Unternehmens-Repository im Volume `repo` und die
   Datenbanktabellen an. Auf einem neuen Volume `postgres` initialisiert PostgreSQL sein
   Datenverzeichnis zunächst mit einem vorübergehenden Server, der nur über seinen Unix-Socket
   antwortet; der Healthcheck fragt über TCP (`pg_isready -h 127.0.0.1`), sodass `c4visual` erst
   startet, wenn der eigentliche Server läuft. Antwortet die Datenbank trotzdem noch nicht,
   wiederholt der Server seine erste Verbindung etwa 30 Sekunden lang, bevor er aufgibt (Logzeile
   `database not reachable yet, retrying`, mit der Ursache als `err.code`, z. B. `ECONNREFUSED`,
   oder `ETIMEDOUT` bei einem Host, der gar nicht antwortet; jeder Versuch wartet dann 5 Sekunden,
   insgesamt etwa anderthalb Minuten). Ein Start, der an der Datenbank scheitert, nennt den Grund in
   seiner Zeile `startup failed`, z. B. `PostgreSQL refused the password of user
   "c4visual"`, wenn sich `POSTGRES_PASSWORD` nach dem Anlegen des Volumes geändert hat, oder
   `PostgreSQL at postgres:5432 did not answer within 5 s`, wenn eine Firewall die Verbindung
   verwirft.

6. **Reverse Proxy.** Richten Sie TLS und die Weiterleitung wie unter
   [Reverse Proxy](reverse-proxy.md) ein und öffnen Sie dann `C4V_PUBLIC_URL` in einem
   Browser: Die Anmeldeseite erscheint. Läuft der Proxy auf einem anderen Host, binden Sie in
   `.env` die **interne LAN-Adresse** des Docker-Hosts (zum Beispiel
   `C4V_BIND_ADDRESS=10.20.0.10`) und führen Sie `docker compose up -d` erneut aus. Erlauben Sie
   Port 3000 nur vom Proxy aus. Von Docker veröffentlichte Ports können die normalen
   Eingangsregeln von ufw umgehen; die Docker-Zone von firewalld erlaubt die Weiterleitung
   ebenfalls. Mit dem iptables-Backend von Docker setzen Sie die Einschränkung in `DOCKER-USER`,
   vor den eigenen Ketten von Docker; ein nftables-Backend braucht seine dokumentierte
   Entsprechung. Schalten Sie die Firewall-Verwaltung von Docker nicht ab. Prüfen Sie von einem
   anderen Host als dem Proxy, dass der Zugriff abgewiesen wird
   ([Firewall-Verhalten von Docker](https://docs.docker.com/engine/network/packet-filtering-firewalls/),
   [iptables und DOCKER-USER](https://docs.docker.com/engine/network/firewall-iptables/)).

   Öffnen Sie die App unter `C4V_PUBLIC_URL`, nicht am eigenen Port des Servers. Mit `https` in
   `C4V_PUBLIC_URL` ist das Sitzungscookie `Secure`, und ein Browser über einfaches http verwirft
   es: Eine Anmeldung unter `http://<server>:3000` gelingt auf dem Server und kehrt zum
   Anmeldeformular zurück mit „Die Anmeldung war erfolgreich, aber der Browser hat die Sitzung
   nicht behalten.“ Der Server protokolliert `local login over plain http`. Nur
   `http://localhost:3000` und `http://127.0.0.1:3000` auf dem Server selbst funktionieren neben
   einer https-Adresse, weil Browser sie als sicher behandeln.

7. **Erste Anmeldung.** Öffnen Sie `C4V_PUBLIC_URL` und melden Sie sich als lokaler Administrator
   an. Ist OIDC bereits eingerichtet, führt die Anmeldeseite direkt zum IdP: Öffnen Sie dann
   stattdessen `<C4V_PUBLIC_URL>/login?method=local`. Die Landschaft ist leer („Für diesen Stand
   gibt es noch kein Modell. Ein Experte kann die Architekturdateien hochladen.“). Beginnen Sie mit
   Ihrem eigenen Arbeitsbereich oder mit dem Beispielunternehmen:

   Für die Reihenfolge vom Bestand über die Eingaben der Abteilungen und die Prüfung bis zum ersten
   Snapshot nutzen Sie die [Prüfpunkte der Einführung](../getting-started/rollout.md); die
   [Anleitung für eine Demo](demo.md) ist für Übungen im Team gedacht.

   - **Ihr Arbeitsbereich, in einem Schritt:** „Eigenes Unternehmen anlegen“ neben der
     Demo-Schaltfläche fragt nach dem Namen des Unternehmens und committet die Dateien von
     `c4visual init` als ersten Stand von `main`: `c4visual.json`, das Unternehmen in
     `catalog/organization.c4v`, eine kommentierte `catalog/systems.c4v` und die Abteilung IT,
     standardmäßig mit dem Wertstrom Order-to-Cash als Vorlage.
     Experten und Administratoren sehen die Schaltfläche, solange `main` keinen Commit hat. Danach
     ergänzen Sie Systeme mit dem Import unten, dem Editor oder den Formularen.
   - **Ihr Arbeitsbereich aus Dateien:** Schalten Sie den Modus in der oberen Leiste von
     „Management“ (der Standard des Administrators, der keinen Upload anbietet) auf „Expert“. Die
     leere Landschaft nennt dann die drei Wege zu beginnen:
     - **Aus einer Tabelle:** „Aus Tabelle übernehmen“ übernimmt Ihre Systemliste aus Excel oder CSV
       als ersten Commit und ergänzt `c4visual.json`, das Unternehmen (benannt nach
       `C4V_BRAND_NAME`) sowie die Abteilungen und Standorte, die die Liste nennt. Ihre Vorlage und
       eine Start-Fähigkeitslandkarte stehen im Dialog zum Herunterladen bereit
       ([Import-Leitfaden](../model/import.md#mit-einer-leeren-installation-beginnen)).
     - **Upload:** „Hochladen“ nimmt ein Zip mit `c4visual.json`, `catalog/` und `departments/`
       an, oder einzelne `.c4v`-, `.bpmn`- und `.md`-Dateien, die in einen Ordner gelegt werden, den
       Sie eingeben. `c4visual.json` selbst kommt nur in einem Zip an. Wie man einen Arbeitsbereich
       schreibt: [das Tutorial](../model/tutorial.md).
     - **Der Editor:** „Architektur“ → „Editor“, „Neue Datei“: Legen Sie `c4visual.json` mit
       `{ "dslVersion": "0" }` an, dann `catalog/organization.c4v` mit
       `company <id> "<Name>" { }`, und speichern Sie.
   - **Das Beispielunternehmen, für eine Testinstallation:** „Beispielunternehmen laden“ unter dem
     Text der leeren Landschaft lädt Muster Antriebstechnik auf `main`, mit dem Snapshot
     `snapshot/ist-2026-q3` und dem Szenario `scenario/soll-2027`, auf Deutsch oder auf Englisch ([welches](demo.md#deutsch-oder-englisch)). Nur Administratoren sehen die
     Schaltfläche, und nur solange das Repository keinen Branch und keinen Tag hat; sie wird
     abgelehnt, solange ein [Push-Spiegel](git-and-mirror.md#push-spiegelung)
     eingerichtet ist, weil der Spiegel die Demo auf Ihrem Git-Host veröffentlichen würde. Die
     Demo-Commits bleiben dauerhaft in der Historie: Es gibt kein Entfernen der Demo, weil Git die
     maßgebliche Quelle ist. Eine Testinstallation, die zur Produktivinstallation werden soll,
     beginnt neu (unten).
   - **Das Beispielunternehmen neben Ihren Daten, für eine genutzte Installation:** Sobald das
     Repository Refs hat, finden Administratoren „Beispielunternehmen daneben laden“ am Fuß des
     Stand-Umschalters. Es lädt dieselbe Demo schreibgeschützt als `demo/main`,
     `demo/ist-2026-q3` und `demo/soll-2027`, aufgeführt unter „Demo“: Ihre eigenen Refs bleiben,
     wie sie sind, niemand kann die Demo bearbeiten, pushen oder klonen, und der Push-Spiegel
     sendet sie nie an Ihren Git-Host. Ihre Bilder brauchen etwa ein halbes Megabyte Ihres Bildspeichers. Sie wird einmal geladen und bleibt im Repository
     ([ADR-0035](../../adr/0035-read-only-demo-refs.md)).

   **Neu beginnen** (eine Testinstallation oder nach der Demo): Das löscht das
   Unternehmens-Repository und die Datenbank, mit allen Benutzern, Rollen, API-Tokens, Vorschlägen
   und dem Audit-Log. Behalten Sie `.env`; erstellen Sie vorher eine
   [Sicherung](backup.md), wenn darin etwas aufbewahrenswert ist.

   ```sh
   docker compose down -v      # stops the stack and deletes the repo and postgres volumes
   docker compose up -d        # new, empty volumes: the landscape is empty again
   ```

   Fahren Sie dann mit Schritt 7 fort. Als Nächstes: [Anmeldung und Rollen](sign-in.md)
   bindet Ihren Identitätsanbieter an und ordnet Gruppen Rollen und Abteilungen zu.

### Das Image prüfen

Der Release-Workflow signiert jedes Image und die Prüfsummendatei des Release mit der schlüssellosen
Signatur von Sigstore: Die Signatur nennt den Workflow und den Tag, der veröffentlicht hat. Prüfen
Sie das Image mit [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) 3 (cosign 2
kann das Bundle-Format nicht lesen), bevor Sie es starten:

```sh
cosign verify \
  --certificate-identity "https://github.com/c4visual/c4visual/.github/workflows/release.yml@refs/tags/v<version>" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" \
  ghcr.io/c4visual/c4visual:<version>
```

Es gibt die geprüfte Signatur mit dem Digest des Images aus, demselben wie im Release-Asset
`IMAGE-DIGEST`. Um genau diesen Digest zu betreiben, nennen Sie ihn in `.env`:
`C4V_IMAGE=ghcr.io/c4visual/c4visual:<version>@sha256:<digest>`. Ein Release-Tag wird nie
verschoben oder wiederverwendet. Das Image des [Wissens-Containers](knowledge-container.md) prüfen Sie genauso unter seinem Namen,
`ghcr.io/c4visual/c4visual-knowledge`; sein Digest ist das Asset `KNOWLEDGE-IMAGE-DIGEST`.

Nur der Tag `latest` wandert: Er nennt das neueste stabile Release, nie einen Release Candidate. Er
ist für Container-Plattformen gedacht, die ein Update an einem gleichbleibenden Tag erkennen, zum
Beispiel Unraid. Für die Installation eines Unternehmens nennen Sie die Version: `.env` sagt dann,
was Sie betreiben, und aktualisiert wird, wenn Sie es entscheiden. Lesen Sie auch mit `latest` vor
jedem Update die Release Notes und machen Sie ein Backup ([Aktualisieren](upgrade.md)), und
lassen Sie kein Werkzeug unbeaufsichtigt aktualisieren: Datenbankmigrationen gehen nur vorwärts.

Die Kommandozeile `c4visual.mjs` und die VS-Code-Erweiterung `c4visual-vscode-<version>.vsix` sind
Assets desselben Release, mit ihren Hinweisen und Inventaren
([Experten-Werkzeuge](../model/expert-tools.md#die-erweiterung-beschaffen)). `SHA256SUMS` listet
jedes Asset; prüfen Sie seine Signatur und dann die Dateien, die Sie daneben heruntergeladen haben:

```sh
gh release download v<version> --repo c4visual/c4visual   # or from the releases page
cosign verify-blob --bundle SHA256SUMS.sigstore.json \
  --certificate-identity "https://github.com/c4visual/c4visual/.github/workflows/release.yml@refs/tags/v<version>" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
```

### Das Image aus dem Quellcode bauen

Um den Code eines Checkouts statt des veröffentlichten Images zu betreiben (eine eigene Korrektur,
oder Debians neueste Sicherheitsupdates zwischen zwei Releases, siehe
[Aktualisieren](upgrade.md)), bauen Sie das Image mit `compose.build.yaml` über `compose.yaml`.
Setzen Sie `C4V_IMAGE=c4visual:local` in `.env`, damit jeder andere Befehl das gebaute Image
ausführt. Für den Checkout eines Release-Tags setzen Sie `C4V_VERSION` auf die passende Version aus
der `package.json` im Wurzelverzeichnis (oder ihren `v`-Tag); sonst lassen Sie `dev` stehen. Der
Server lehnt eine widersprüchliche Release-Version ab und nennt sie in seiner Liste der
Konfigurationsfehler.

Der Build-Befehl stempelt den ausgecheckten Commit ein (`C4V_COMMIT`), sodass der Dialog „Über
C4visual“, `/api/v1/health` und die Logzeile `server ready` genau diesen Build nennen. Docker
schließt `.git` aus, deshalb ist der Commit ein Build-Argument und nichts, was das Image selbst
herausfindet; er steht nicht in `.env`, wo er nach einer Aktualisierung noch den vorherigen
Checkout nennen würde. Derselbe Befehl funktioniert in PowerShell. Führen Sie ihn anstelle von
Schritt 3 aus:

```sh
docker compose -f compose.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
```

Der Build dauert einige Minuten und braucht das Netz aus [Plattformen](#plattformen). Im Checkout
von `v0.1.1` enthält `compose.yaml` den Build noch selbst, und es gibt keine `compose.build.yaml`:
Lassen Sie dort beide Optionen `-f` weg.

## Reverse Proxy

Was der Proxy leisten muss, mit vollständigen Beispielen, steht auf einer eigenen Seite: [Reverse Proxy](reverse-proxy.md).

<a id="sicherheits-header"></a>[Sicherheits-Header](reverse-proxy.md#sicherheits-header) ·
<a id="caddy"></a>[Caddy](reverse-proxy.md#caddy) ·
<a id="traefik"></a>[Traefik](reverse-proxy.md#traefik) ·
<a id="nginx"></a>[nginx](reverse-proxy.md#nginx) ·
<a id="iis"></a>[IIS](reverse-proxy.md#iis) ·
<a id="die-header-prüfen"></a>[Die Header prüfen](reverse-proxy.md#die-header-prüfen) ·
<a id="die-routen-des-wissens-containers"></a>[Die Routen des Wissens-Containers](reverse-proxy.md#die-routen-des-wissens-containers)

## MCP-Anmeldung

MCP-Clients wie Claude, Claude Code und VS Code verbinden sich mit `<C4V_PUBLIC_URL>/mcp` über die
Unternehmensanmeldung: kein API-Token, das man anlegen, kopieren oder einfügen müsste
([ADR-0034](../../adr/0034-mcp-oauth.md)). C4visual ist der OAuth-2.1-Autorisierungsserver vor
Ihrer Anmeldung (OIDC, der lokale Administrator oder lokale Konten); der Identitätsanbieter braucht keine neue
App-Registrierung. Die MCP-Anmeldung ist standardmäßig an.

So funktioniert eine Verbindung:

- Der Client findet C4visual in der Antwort von `/mcp`, registriert sich und öffnet im Browser die
  Zustimmungsseite „MCP-Client verbinden“ von C4visual. Ohne Sitzung kommt zuerst die übliche
  Anmeldung.
- Die Seite nennt den Client (so, wie er sich selbst nennt), die angemeldete Person, was die
  Verbindung darf, und den Host, zu dem der Browser als Nächstes geht. „Erlauben“ verbindet ihn,
  „Ablehnen“ nicht. Die Seite erscheint bei jeder Verbindung, auch für einen früher freigegebenen
  Client.
- **Was er darf**, ist das, was die Rolle der Person erlaubt, nie mehr: Betrachter „Lesen“,
  Key-User, Experten und Administratoren zusätzlich „Vorschlagen“. MCP ändert `main` oder ein
  Szenario nie direkt.
- **Wie lange:** Der Client erneuert seinen Zugang selbst jede Stunde; die Verbindung endet 90 Tage
  nach der Freigabe, und die Person gibt sie mit einem Klick wieder frei. Sie endet früher, wenn eine
  Erneuerung mit einem schon ersetzten Token wiederholt wird, zum Beispiel weil zwei Prozesse sich
  ein gespeichertes Token teilen oder die Antwort auf eine Erneuerung verloren ging: Dann gibt die
  Person den Client erneut frei. Im Log steht
  `oauth connection ended: a replaced refresh token was used again`.
- **Widerrufen:** Jede Verbindung steht unter „API-Tokens“ der Person als
  `<client name> (OAuth)`, zum Beispiel `Claude (OAuth)`, und unter „Administration“ →
  „API-Tokens“ (Seite „API-Tokens (alle)“); ein Widerruf dort trennt den Client sofort. Die
  Schritte für ausscheidende Mitarbeitende ([C4visual betreiben](running.md#ausscheidende-personen-offboarding))
  behandeln Verbindungen wie Tokens.

### Claude Desktop oder claude.ai verbinden

1. Öffnen Sie in Claude die Einstellungen, *Connectors*, und wählen Sie *Add custom connector*.
2. Name: `C4visual`. URL des entfernten MCP-Servers: `<C4V_PUBLIC_URL>/mcp`, zum Beispiel
   `https://c4visual.example.com/mcp`. Lassen Sie OAuth-Client-ID und -Secret leer: Claude
   registriert sich selbst.
3. Wählen Sie *Add*, dann *Connect* neben dem neuen Connector. Der Browser öffnet die
   Zustimmungsseite von C4visual; melden Sie sich mit der Unternehmensanmeldung an, falls danach
   gefragt wird.
4. Prüfen Sie, dass der Client `Claude` und das Ziel `claude.ai` ist, und wählen Sie dann
   „Erlauben“. Der Browser kehrt zu Claude zurück, und der Connector erscheint als verbunden.
5. Schalten Sie den Connector in einem Chat im Werkzeugmenü ein und fragen Sie zum Beispiel:
   *Welche Systeme nutzt der Vertrieb?*

Claude Desktop und claude.ai erreichen eigene Connectors aus der Cloud von Anthropic, nicht vom
Rechner der Person: Der Server muss dann aus dem Internet unter `C4V_PUBLIC_URL` erreichbar sein.
Für eine Installation, die nur das Unternehmensnetz erreicht, nutzen Sie einen Client, der auf dem
Rechner läuft (Claude Code, VS Code), oder eine lokale Brücke (`mcp-remote`, siehe
[MCP-Clients](../model/expert-tools.md#5-mcp-clients)).

### Claude Code oder VS Code verbinden

- **Claude Code:** `claude mcp add --transport http c4visual https://c4visual.example.com/mcp`,
  dann in einer Claude-Code-Sitzung `/mcp`, `c4visual` wählen und *Authenticate*: Der Browser
  öffnet die Zustimmungsseite wie oben, und die Weiterleitung führt auf `localhost` zurück zu
  Claude Code.
- **VS Code:** Fügen Sie den Server nur mit seiner URL hinzu (`"type": "http"`, `"url": "…/mcp"`,
  keine `headers`); VS Code bittet um die Anmeldung, wenn es den Server zum ersten Mal startet.

Clients, die sich nicht mit OAuth anmelden können, nutzen weiter ein API-Token
([C4visual betreiben](running.md#mcp-clients)).

### Abschalten

`C4V_MCP_OAUTH=false` in `.env`, dann `docker compose up -d`: Die Metadaten und die
`/oauth/`-Endpunkte antworten mit 404, bestehende Verbindungen funktionieren nicht mehr, und
API-Tokens funktionieren wie bisher. `C4V_MCP_OAUTH=true` (oder leer) schaltet sie wieder ein;
Verbindungen, die noch nicht geendet haben, funktionieren wieder.

Der Registrierungsendpunkt (`POST /oauth/register`) steht jedem offen, der den Server erreicht, wie
es die MCP-Spezifikation erwartet; nichts, was er speichert, gewährt Zugriff ohne das „Erlauben“
einer Person. Nie freigegebene Registrierungen werden nach 24 Stunden gelöscht, und es werden
höchstens 1000 aufbewahrt. Eine Anfragegrenze auf `/oauth/register` am Proxy liegt in Ihrem
Ermessen, ebenso eine auf `/api/v1/auth/login` ([Reverse Proxy](reverse-proxy.md)), die C4visual
auch selbst begrenzt.

Die Adresse eines registrierten Clients ist das Ziel, zu dem der Browser nach „Erlauben“ oder
„Ablehnen“ geht, nie vorher: Eine unvollständige oder falsche Verbindungsanfrage zeigt auf der
eigenen Seite von C4visual „Diese Verbindungsanfrage ist ungültig. Starten Sie die Verbindung im
MCP-Client neu.“, statt den Browser zum Client zu schicken. Ein Link auf Ihr C4visual leitet also
niemanden ohne die Entscheidung einer angemeldeten Person auf eine fremde Seite weiter.

## Hinter einem TLS-prüfenden Proxy

Manche Unternehmensnetze öffnen HTTPS an einem Proxy und signieren es mit einer
Zertifizierungsstelle (CA) des Unternehmens neu. Node, und damit pnpm und der C4visual-Server,
vertraut nur den öffentlichen CAs, die es mitbringt, deshalb schlagen drei Dinge fehl, bis sie die
CA des Unternehmens kennen:

| Was | Wie es fehlschlägt |
|---|---|
| Das Image [aus dem Quellcode](#das-image-aus-dem-quellcode-bauen) bauen | `pnpm fetch` bricht mit `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` (oder `SELF_SIGNED_CERT_IN_CHAIN`) ab |
| Ein lokales `pnpm install`, um die Kommandozeile oder die VS-Code-Erweiterung aus dem Quellcode zu bauen | Derselbe Fehler auf Ihrem Rechner |
| Die ausgehenden Verbindungen des Servers | „Verbindung prüfen“ unter „Administration“ · „KI-Assistent“ antwortet „Keine Verbindung“; die OIDC-Anmeldung, eine Testmail oder ein Push des Spiegels scheitert mit einem Zertifikatsfehler in `docker compose logs c4visual` |

Wo Ihre Richtlinien es erlauben, ist es einfacher, diese Hosts von der Prüfung auszunehmen
(`registry.npmjs.org`, `api.anthropic.com`, Ihren Identitätsanbieter, Mailserver und Git-Host).
Andernfalls bitten Sie Ihr Netzwerkteam um das CA-Zertifikat des Proxys im PEM-Format: eine
Textdatei, die mit `-----BEGIN CERTIFICATE-----` beginnt, mit der Root-CA und allen
Zwischen-CAs nacheinander. Sie enthält keinen geheimen Schlüssel, aber legen Sie sie außerhalb des
Checkouts ab, zum Beispiel unter `/etc/c4visual/company-ca.pem`. Image-Downloads von `ghcr.io`
und Docker Hub erledigt der Docker-Daemon: Docker Desktop nutzt den Zertifikatspeicher von Windows
oder macOS; unter Linux fügen Sie die CA dem Speicher des Hosts hinzu (`update-ca-certificates`
unter Debian und Ubuntu) und starten Docker neu. Die Debian-Pakete eines Builds kommen über
einfaches http, das die Prüfung nicht berührt.

**Mit der CA betreiben und bauen.** Eine `compose.override.yaml` neben `compose.yaml` (Compose liest
sie automatisch, sodass die Befehle aus [Installieren](#installieren) und [Aktualisieren](upgrade.md)
bleiben, wie sie sind) gibt die CA an den Server und, für einen Build aus dem Quellcode, an den
Build. Mit dem veröffentlichten Image lassen Sie die Teile `build` und `secrets` weg:

```yaml
services:
  c4visual:
    build:
      secrets:
        - company_ca          # the build: pnpm fetch trusts the CA
    environment:
      NODE_EXTRA_CA_CERTS: /etc/c4visual/company-ca.pem   # the server's own connections
    volumes:
      - type: bind
        source: /etc/c4visual/company-ca.pem
        target: /etc/c4visual/company-ca.pem
        read_only: true
secrets:
  company_ca:
    file: /etc/c4visual/company-ca.pem
```

- **Der Build aus dem Quellcode** erhält die CA als optionales Build-Secret `company_ca`. Ein Build
  nennt die Override-Datei selbst, denn Optionen `-f` schalten ihr Lesen ab:
  `docker compose -f compose.yaml -f compose.build.yaml -f compose.override.yaml build`, mit dem
  Commit wie unter [Das Image aus dem Quellcode bauen](#das-image-aus-dem-quellcode-bauen). Das
  `Dockerfile` setzt
  `NODE_EXTRA_CA_CERTS` für seinen einen Download-Schritt darauf (`pnpm fetch`, der auch pnpm
  holt), nur in der Build-Stufe. Ein Build-Secret wird für diesen Schritt eingehängt und nirgends
  gespeichert: Weder eine Schicht noch der Build-Cache noch das Image tragen die CA, und ein Build
  ohne das Secret läuft genau wie zuvor. Ohne Compose:
  `docker build --secret id=company_ca,src=/etc/c4visual/company-ca.pem
  --build-arg C4V_COMMIT=$(git rev-parse HEAD) -t c4visual:local .`
- **Der Server** vertraut der CA für die Verbindungen von Node, zum KI-Anbieter, zu Ihrem
  Identitätsanbieter und zum Mailserver, über `NODE_EXTRA_CA_CERTS` und das schreibgeschützte
  Einhängen. Node fügt die Datei seinen öffentlichen CAs hinzu und liest sie einmal beim Start:
  Starten Sie den Dienst nach einer Änderung neu
  (`docker compose up -d --force-recreate c4visual`). Die Datei muss für den Benutzer `node` des
  Images (uid 1000) lesbar sein; eine fehlende oder nicht lesbare Datei lässt nur die öffentlichen
  CAs übrig, und die Verbindungen schlagen weiter fehl.
- **Der Push-Spiegel** führt Git aus, das `NODE_EXTRA_CA_CERTS` nicht liest: Prüft der Proxy auch
  die Verbindung zu Ihrem Git-Host, setzen Sie `C4V_MIRROR_CA_FILE=/etc/c4visual/company-ca.pem`
  in `.env`. Diese Datei ersetzt dann für die Pushes des Spiegels die öffentlichen CAs
  ([Einschalten](git-and-mirror.md#einschalten)).

Der [Schnellstart](../getting-started/quick-start.md) läuft genauso: Legen Sie die Zeilen
`environment` und `volumes` in eine eigene Override-Datei und starten Sie ihn mit beiden Dateien,
wie es sein
[Hinweis zum KI-Assistenten](../getting-started/quick-start.md#den-ki-assistenten-ausprobieren) zeigt.

**Ein lokales `pnpm install`.** Wer die Kommandozeile oder die VS-Code-Erweiterung aus einem
Checkout baut ([Expertenwerkzeuge](../model/expert-tools.md#die-kommandozeile-beschaffen)), installiert
die Pakete auf dem eigenen Rechner. Richten Sie in dieser Shell zuerst `NODE_EXTRA_CA_CERTS` auf
die PEM-Datei:

```sh
export NODE_EXTRA_CA_CERTS=/etc/c4visual/company-ca.pem
pnpm install
```

In PowerShell: `$env:NODE_EXTRA_CA_CERTS = "C:\certs\company-ca.pem"`. Unter Windows liegt die CA
meist schon im Windows-Zertifikatspeicher, den Node nicht liest: Exportieren Sie sie aus
`certmgr.msc` (Vertrauenswürdige Stammzertifizierungsstellen, die CA, Alle Aufgaben → Exportieren,
*Base-64-codiert X.509*) und richten Sie die Variable auf diese Datei.

Was das Vertrauen in eine Unternehmens-CA für die Verbindungen der Installation bedeutet:
[Sicherheit und Datenflüsse im Überblick](security.md#ausgehende-verbindungen).

## Kubernetes

Die Referenz-Manifeste und wie Sie damit installieren, betreiben und aktualisieren, stehen auf einer eigenen Seite: [Kubernetes](kubernetes.md).

<a id="was-der-cluster-braucht"></a>[Was der Cluster braucht](kubernetes.md#was-der-cluster-braucht) ·
<a id="auf-kubernetes-installieren"></a>[Auf Kubernetes installieren](kubernetes.md#auf-kubernetes-installieren) ·
<a id="auf-kubernetes-betreiben"></a>[Auf Kubernetes betreiben](kubernetes.md#auf-kubernetes-betreiben) ·
<a id="auf-kubernetes-aktualisieren"></a>[Auf Kubernetes aktualisieren](kubernetes.md#auf-kubernetes-aktualisieren)

## Aktualisieren

Die Schritte von einem Release zum nächsten stehen auf einer eigenen Seite: [Aktualisieren](upgrade.md).
