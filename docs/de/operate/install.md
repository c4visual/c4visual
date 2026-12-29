# Installieren und aktualisieren

<p class="lead">C4visual für Ihr Unternehmen mit Docker Compose oder auf Kubernetes betreiben: die Voraussetzungen, die Installation, der Reverse Proxy, die MCP-Anmeldung, ein Netz hinter einem TLS-prüfenden Proxy und Aktualisierungen.</p>

C4visual läuft auf Ihrer eigenen Infrastruktur, eine Installation je Unternehmen. Die
Referenzinstallation ist [`compose.yaml`](../../../compose.yaml) im Wurzelverzeichnis des Repositorys;
ein Cluster betreibt dasselbe mit den Referenz-Manifesten für [Kubernetes](#kubernetes).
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
| Reverse Proxy (Ihrer) | TLS-Terminierung (Caddy, nginx, IIS mit ARR, Traefik), leitet an `127.0.0.1:3000` weiter; siehe [Reverse Proxy](#reverse-proxy) |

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
| Windows Server | Seine eigene Container-Laufzeit führt nur Windows-Container aus, nicht das Linux-Image: Betreiben Sie C4visual in einer Linux-VM (Hyper-V, VMware) und, wenn Sie möchten, IIS unter Windows als [Reverse Proxy](#iis) davor |
| Docker Desktop (Windows, macOS) | Zum Ausprobieren von C4visual und für die Entwicklung, nicht für den Produktivbetrieb. Docker Desktop braucht in Unternehmen oberhalb seiner Größe für die kostenlose Nutzung ein bezahltes Abonnement |
| Instanzen | Genau ein Container `c4visual` je Installation (vorbereitete Uploads und der Status des Spiegels liegen in seinem Arbeitsspeicher), mit dem Dienst `postgres` aus `compose.yaml`, oder auf [Kubernetes](#kubernetes) genau ein Pod des Deployments `c4visual` mit dem StatefulSet `c4visual-postgres`; die CI wendet diese Manifeste auf einen kind-Cluster (Kubernetes 1.37) an und prüft Health, eine Anmeldung, einen Upload, einen git clone über `/git` und einen Neustart, aber keinen Ingress-Controller und keine andere Distribution. Podman, Swarm und ein externes PostgreSQL gehören nicht zur Referenzinstallation und sind ungetestet |
| Reverse Proxy | Jeder Proxy, der TLS terminiert und HTTP/1.1 an Port 3000 weiterleitet, dabei Anfrage- und Antwortinhalte auf `/git` streamt und Antworten vom Typ `text/event-stream` ungepuffert durchreicht: [Caddy, Traefik, nginx und IIS](#reverse-proxy) weiter unten |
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
  standardmäßig bis zu 3000 MB Bilder und 250 MB Texte, dazu ein Suchindex, etwa viermal so groß wie die Texte, und etwa 120 MB für eine Liste mit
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
   [Reverse Proxy](#reverse-proxy) weiter unten ein und öffnen Sie dann `C4V_PUBLIC_URL` in einem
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
     `snapshot/ist-2026-q3` und dem Szenario `scenario/soll-2027`. Nur Administratoren sehen die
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
jedem Update die Release Notes und machen Sie ein Backup ([Aktualisieren](#aktualisieren)), und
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
[Aktualisieren](#aktualisieren)), bauen Sie das Image mit `compose.build.yaml` über `compose.yaml`.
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

Der Proxy terminiert TLS und leitet alles an `http://127.0.0.1:3000` (`C4V_HTTP_PORT`) weiter. Der
Server braucht keine besonderen Anfrage-Header; er bildet seine eigenen Links (die
OIDC-Redirect-URLs, die Links in MCP- und Git-Antworten, den Code auf einem gedruckten Dokument)
aus `C4V_PUBLIC_URL`, und `https` dort macht das Sitzungscookie `Secure`. Was der Proxy tun muss:

- **Header:** Der Server sendet mit jeder Antwort seine eigenen Header `Content-Security-Policy`,
  `X-Content-Type-Options` und `Referrer-Policy`: Überschreiben Sie sie nicht, und ergänzen Sie am
  Proxy keine zweite CSP und kein `X-Frame-Options` (Browser setzen jede Richtlinie durch, die sie
  erhalten, sodass eine zweite die App beschädigen kann). HSTS (`Strict-Transport-Security`)
  gehört an den Proxy, weil TLS dort endet. Einzelheiten:
  [Sicherheits-Header](#sicherheits-header).
- **Größe des Anfrageinhalts:** Erlauben Sie Anfrageinhalte von mindestens dem Doppelten von
  `C4V_UPLOAD_MAX_MB` plus 1 MB für Uploads (41 MB beim Standard von 20; die Beispiele nutzen
  64 MB als Reserve), vom 1,4-Fachen von `C4V_PICTURE_MAX_MB` plus 1 MB für Bilder (15 MB beim Standard
  von 10) und mindestens `C4V_GIT_MAX_PUSH_MB` (Standard 100) auf `/git`. Mit dem Wissens-Container außerdem mindestens
  `C4V_KNOWLEDGE_FILE_MAX_MB` und `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` (Standard je 100); dafür brauchen die Beispiele eine Änderung
  ([Große Dateien für den Container](#die-routen-des-wissens-containers)).
- **`/git`** ([Git-Zugriff](git-and-mirror.md#git-zugriff)): in beide Richtungen
  gestreamt, ungepuffert und unkomprimiert, mit unverändert durchgereichtem Header
  `Authorization`; ein großer erster Clone oder Push dauert Minuten, erlauben Sie deshalb
  300 Sekunden zwischen zwei Lesevorgängen. Ein Proxy, der eine eigene Basic-Authentifizierung
  betreibt, muss `/git` C4visual überlassen.
- **Gestreamte Antworten:** Eine Interviewantwort kommt als `text/event-stream`; der Proxy muss sie
  weitergeben, sobald sie eintrifft, ohne sie zu puffern oder zu komprimieren.
- **Lese-Zeitlimit:** „KI-Bewertung erstellen“ und „Als Vorschlag entwerfen“ an einem Wertstrom
  ([KI-Assistent](ai-assistant.md)) sind je eine Anfrage, die bis zu zwei Minuten dauert. Erlauben
  Sie überall mindestens 180 Sekunden zwischen zwei Lesevorgängen; mit der Vorgabe eines Proxys von
  60 Sekunden antwortet er stattdessen mit `504`. Caddy, das Traefik-Beispiel und das IIS-Beispiel
  brauchen nichts; das nginx-Beispiel setzt es.
- **MCP-Anmeldung** ([unten](#mcp-anmeldung)): `/.well-known/oauth-protected-resource`,
  `/.well-known/oauth-authorization-server` und `/oauth/` gehen wie alles andere an C4visual. Ein
  Proxy, der `/.well-known/` selbst beantwortet (über seine eigenen ACME-Challenges hinaus), muss
  diese Pfade durchreichen.
- **Komprimierung:** Der Server komprimiert seine API-Antworten ab 1 KB (Brotli oder gzip, wenn
  der Browser es annimmt), sodass ein großes Modell (Megabytes JSON) ohne Komprimierung am Proxy
  schnell lädt. `/git`, die gestreamten Antworten und die Dateien der Web-App gehen unkomprimiert
  hinaus. Ein Proxy, der komprimiert, muss `/git` und `text/event-stream` auslassen.
- **Client-Adressen im Log:** Hinter dem Proxy zeigt das Anfrage-Log des Servers die Adresse des
  Proxys (`remoteAddress`). Um dort die Adresse des Browsers zu sehen, sendet der Proxy
  `X-Forwarded-For` (Caddy und Traefik tun das standardmäßig, das nginx-Beispiel unten setzt ihn;
  prüfen Sie es bei einem anderen Proxy), und `C4V_TRUST_PROXY` nennt die Adresse oder den
  Adressbereich des Proxys, wie der Server ihn sieht, zum Beispiel
  `C4V_TRUST_PROXY=172.18.0.1`. Mit `compose.yaml` und dem Proxy auf demselben Host ist das das
  Gateway des Compose-Netzes `c4visual_default`:
  `docker network inspect c4visual_default --format '{{(index .IPAM.Config 0).Gateway}}'`. Der
  Header jedes anderen wird ignoriert, sodass ein Client, der Port 3000 direkt erreicht, seine
  Adresse nicht fälschen kann. Zwei Dinge nutzen ihn: das Log und die Anmeldegrenze jeder Anmeldung
  mit Passwort, des lokalen Administrators und der lokalen Konten (10 Fehlversuche in 10 Minuten je
  Client-Adresse, ein IPv6-Client zählt nach seinem /64,
  [Der lokale Administrator](sign-in.md#der-lokale-administrator)). Ohne `C4V_TRUST_PROXY`
  hat jeder Browser die Adresse des Proxys, und diese Grenze zählt für die ganze Installation.
  Nichts anderes wird nach Adresse erlaubt oder abgelehnt, und das Audit-Log speichert keine.
- **Anmeldegrenze am Proxy (optional):** C4visual begrenzt die lokale Anmeldung selbst; eine Grenze
  auf `/api/v1/auth/login` am Proxy hält eine Flut auf, bevor sie den Server erreicht. In nginx
  zum Beispiel mit diesen Zeilen im Block `http`, die einen IPv6-Client wie der Server nach seinem
  /64 zählen, dem Netz eines Anschlusses:

  ```nginx
  map $binary_remote_addr $client_key {
      default                         $binary_remote_addr;
      "~(?s)^(?<client_net>.{8}).{8}$" $client_net;
  }
  limit_req_zone $client_key zone=c4vlogin:1m rate=30r/m;
  ```

  und `limit_req zone=c4vlogin burst=10 nodelay;` in einer `location = /api/v1/auth/login`, die
  wie der Rest weiterleitet.
- **Eine Adresse.** Die Seiten der App senden ihre Änderungen mit dem Header `Origin` des
  Browsers, und der Server nimmt eine Änderung aus einer Anmeldesitzung nur an, wenn diese Origin
  die von `C4V_PUBLIC_URL` ist oder der Host, an den die Anfrage ging. Andere Origins, auch andere
  Namen und Ports derselben Domain, erhalten 403 `Origin not allowed`, und der Server protokolliert
  `cross-origin request refused` mit der Origin. Schlägt nach einer Änderung am Proxy jedes
  Speichern so fehl, passt `C4V_PUBLIC_URL` nicht zu der Adresse, die die Benutzer öffnen.

Jedes Beispiel unten ist für `c4visual.example.com` vollständig; ersetzen Sie den Namen und die
Pfade der Zertifikate.

**Getestet:** Die Beispiele für Caddy, Traefik und nginx laufen wie geschrieben, jeweils vor einem
Stack aus `compose.yaml`, und bestehen die Prüfungen aus [Die Header prüfen](#die-header-prüfen),
die Umleitung von http auf https, beide Anmeldungen, die MCP-Anmeldung, einen Upload, Git-Clone und
-Push auf `/git` und eine ungepuffert gestreamte Interviewantwort. Das IIS-Beispiel ist auf einem
echten IIS-Server ungetestet.


### Sicherheits-Header

Der Server setzt diese Header bei jeder Antwort (die App-Hülle, ihre Dateien, die API, `/mcp` und
`/git`), sodass der Proxy sie unverändert durchreicht:

| Header | Wert |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; …` (das Firmenlogo erhält eine strengere) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |

Der Proxy ergänzt nur `Strict-Transport-Security` (HSTS): Der Server sieht hinter dem Proxy
einfaches HTTP, deshalb weiß nur der Proxy, dass der Browser über HTTPS kam. Jedes Beispiel unten
setzt `max-age=31536000` (ein Jahr), ohne `includeSubDomains` oder `preload`, die auch jeden
anderen Namen der Unternehmensdomain an HTTPS binden würden; ergänzen Sie sie nur, wenn die
HSTS-Richtlinie Ihres Unternehmens es so vorsieht.

Lassen Sie jeden anderen Sicherheits-Header aus dem Proxy heraus. Härtungs-Snippets und
Anleitungen ergänzen sie in großer Zahl, und jeder davon schadet hier:

- **Eine zweite `Content-Security-Policy`.** Ein Browser setzt jede Richtlinie durch, die er
  erhält, also darf eine Antwort nur, was alle zusammen erlauben: Ein allgemeines
  `default-src 'self'` ohne `style-src 'unsafe-inline'` beschädigt die Dialoge und Menüs, eines
  ohne `img-src data:` die Brotkrumen der Unterprozesse in der Prozessansicht. Ersetzt man
  stattdessen die Richtlinie des Servers, gehen `frame-ancestors 'none'` und die strengere
  Richtlinie des Logos verloren.
- **`X-Frame-Options`.** Das `frame-ancestors 'none'` des Servers verbietet das Einbetten in Frames
  bereits, und Browser ignorieren `X-Frame-Options`, wenn eine CSP `frame-ancestors` enthält; ein
  zweiter Header schafft nur eine zweite Stelle, die stimmen muss.
- **Eine weitere `Referrer-Policy`.** `no-referrer` lässt den Browser bei einem `POST` an dieselbe
  Origin `Origin: null` senden, was der MCP-Endpunkt ablehnt (`403`).
- **`X-Content-Type-Options` noch einmal.** Harmlos, aber der Server sendet ihn bereits; eine Kopie
  am Proxy ist eine Stelle mehr, die im Gleichschritt bleiben muss.

Woher diese kommen, je Proxy:

- **Caddy:** ein gemeinsames Snippet wie `(security_headers)` mit `header { … }`, eingebunden mit
  `import`. Je nach `defer` sendet Caddy einen solchen Header neben dem des Servers oder an seiner
  Stelle; so oder so behalten Sie nur die HSTS-Zeile.
- **Traefik:** eine `headers`-Middleware mit `contentSecurityPolicy`, `frameDeny`,
  `customFrameOptionsValue`, `contentTypeNosniff`, `browserXssFilter` oder `referrerPolicy`, oft
  am Entry Point für jeden Router angehängt. Geben Sie dem Router von C4visual eine Middleware mit
  nur den `sts*`-Optionen, wie unten.
- **nginx:** ein `include` einer Härtungsdatei (die `snippets/security-headers.conf` vieler
  Anleitungen, `h5bp/security/*.conf` von H5BP) mit `add_header X-Frame-Options`,
  `add_header Content-Security-Policy` und Ähnlichem, oft im Block `http` der `nginx.conf`, den
  jeder `server` erbt. nginx verwirft außerdem die geerbten `add_header`-Zeilen in jedem Block, der
  ein eigenes `add_header` hat: Ergänzen Sie eines in einer `location`, wiederholen Sie dort die
  HSTS-Zeile.
- **IIS:** Antwort-Header, die im IIS-Manager für den ganzen Server gesetzt sind (*HTTP Response
  Headers* am Serverknoten, im deutschen IIS-Manager *HTTP-Antwortheader*), erbt die Site. Entfernen
  Sie sie in der `web.config` der Site mit `<remove name="X-Frame-Options" />` (und ebenso für
  eine CSP), wie es das Beispiel für `X-Powered-By` tut.

Nach der Einrichtung [prüfen Sie die Header](#die-header-prüfen) über den Proxy.

### Caddy

Caddy holt und erneuert ein Zertifikat selbst (oder nutzt Ihres, unten), streamt Anfrage- und
Antwortinhalte und hat standardmäßig keine Größengrenze, braucht also für `/git` und die
gestreamten Antworten nichts Besonderes. Ergänzen Sie keine `encode`-Direktive (sie würde `/git`
komprimieren). `Caddyfile`:

```caddy
c4visual.example.com {
	# With the company's own certificate instead of an automatic one:
	# tls /etc/caddy/tls/c4visual.example.com.crt /etc/caddy/tls/c4visual.example.com.key
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:3000
}
```

### Traefik

Das Beispiel gilt für Traefik 3.6.4 oder neuer. Traefik 3 streamt Anfrage- und Antwortinhalte,
gibt Antworten vom Typ `text/event-stream` weiter, sobald sie eintreffen, und setzt keine
Größengrenze, solange keine `buffering`- oder `compress`-Middleware am Router hängt; ergänzen Sie
keine von beiden. Zwei Einstellungen des Entry Points müssen geändert werden: Traefik liest eine
ganze Anfrage samt Inhalt standardmäßig innerhalb von 60 Sekunden (`readTimeout`), zu kurz für
einen großen Push, und 3.6.4 bis 3.6.6 lehnen standardmäßig einen kodierten Schrägstrich im Pfad
ab, den die URLs der App enthalten (`/api/v1/refs/scenario%2Fsoll-2027/model`). 3.6.7 und neuer
erlauben ihn standardmäßig wieder; die `encodedCharacters`-Zeilen bleiben, damit das Beispiel auch
auf 3.6.4 bis 3.6.6 läuft. Auf einem 3.x-Release vor 3.6.4 entfernen Sie die beiden
`encodedCharacters`-Zeilen: Diese Releases kennen die Einstellung nicht, verweigern mit ihr den
Start und lassen kodierte Schrägstriche standardmäßig durch. Das Beispiel nimmt an, dass Traefik
auf dem Host läuft (`127.0.0.1:3000` ist dort der Port von C4visual) und seine Routen aus einer
Datei liest. Die statische Konfiguration, `/etc/traefik/traefik.yml`:

```yaml
entryPoints:
  web:
    address: ":80"
    http:
      redirections:
        entryPoint:
          to: websecure
          scheme: https
  websecure:
    address: ":443"
    http:
      encodedCharacters:
        allowEncodedSlash: true   # /api/v1/refs/scenario%2Fsoll-2027/...
    transport:
      respondingTimeouts:
        readTimeout: 600s         # a whole request, body included: a large push takes minutes

providers:
  file:
    filename: /etc/traefik/c4visual.yml
```

Die Routen, `/etc/traefik/c4visual.yml`:

```yaml
http:
  routers:
    c4visual:
      rule: Host(`c4visual.example.com`)
      entryPoints: [websecure]
      middlewares: [c4visual-hsts]
      service: c4visual
      tls: {}
  middlewares:
    c4visual-hsts:
      headers:
        # Strict-Transport-Security only: the server sends its other headers itself.
        stsSeconds: 31536000
  services:
    c4visual:
      loadBalancer:
        servers:
          - url: http://127.0.0.1:3000

tls:
  certificates:
    - certFile: /etc/traefik/tls/c4visual.example.com.crt
      keyFile: /etc/traefik/tls/c4visual.example.com.key
```

Mit Let's Encrypt oder dem ACME-Server des Unternehmens statt einer Zertifikatsdatei ersetzen Sie
`tls: {}` durch `tls: { certResolver: <name> }` und entfernen den Block `tls` am Ende. Traefik lädt
die Routendatei von selbst neu; eine Änderung an `traefik.yml` braucht einen Neustart.

### nginx

Der Server kennzeichnet seine gestreamten Antworten mit `X-Accel-Buffering: no`, sodass nginx sie
ungepuffert weitergibt; `/git` erhält eine eigene `location`, in der Pufferung, Komprimierung und
Größengrenze auf Git abgestimmt sind. `proxy_http_version 1.1` lässt nginx einen Push streamen, den
Git in Teilen sendet (mit HTTP/1.0 zum Server puffert nginx einen solchen Inhalt, was auch immer
`proxy_request_buffering` sagt). Eine Datei in `/etc/nginx/conf.d/` (oder eine Site in
`sites-available/`):

```nginx
server {
  listen 80;
  server_name c4visual.example.com;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  server_name c4visual.example.com;
  ssl_certificate     /etc/nginx/tls/c4visual.example.com.crt;
  ssl_certificate_key /etc/nginx/tls/c4visual.example.com.key;
  add_header Strict-Transport-Security "max-age=31536000" always;

  client_max_body_size 64m;    # at least 2 x C4V_UPLOAD_MAX_MB + 1 MB and 1.4 x C4V_PICTURE_MAX_MB + 1 MB

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 180s;   # an AI value stream review takes up to two minutes
  }

  location /git/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 300s;   # a large first clone takes a while
    client_max_body_size 100m; # at least C4V_GIT_MAX_PUSH_MB
    gzip off;
  }
}
```

Prüfen und laden Sie sie mit `nginx -t && systemctl reload nginx`.

### IIS

IIS 10 unter Windows Server leitet mit zwei Erweiterungen von Microsoft weiter: **URL Rewrite** 2.1
und **Application Request Routing (ARR)** 3.0. Installieren Sie beide, dann:

1. **Den Proxy einschalten** (auf Serverebene, in einer Eingabeaufforderung mit
   Administratorrechten). `responseBufferLimit` 0 gibt `/git` und die gestreamten Antworten weiter,
   sobald sie eintreffen; `timeout` erlaubt einen großen Clone oder Push; der Host-Header bleibt
   der, den der Browser gesendet hat. Diese Einstellungen gelten für jede Site dieses IIS-Servers.
   Lassen Sie im IIS-Manager (Serverknoten, *Application Request Routing Cache* → *Server Proxy
   Settings*) die Option **Include TCP port from client IP** ausgeschaltet: `X-Forwarded-For`
   nennt dann nur die Adresse des Clients.

   ```bat
   %windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/proxy /enabled:"True" /preserveHostHeader:"True" /responseBufferLimit:"0" /timeout:"00:05:00" /commit:apphost
   ```

2. **Eine Site anlegen**, `c4visual`, mit einem leeren Ordner (zum Beispiel
   `C:\inetpub\c4visual`), einer `https`-Bindung für `c4visual.example.com` mit dem Zertifikat und
   nur **Anonyme Authentifizierung** eingeschaltet: Standard- oder Windows-Authentifizierung an der
   Site würde den Header `Authorization` an sich nehmen, den Git und die API-Tokens brauchen.

3. **Diese `web.config` in den Ordner der Site legen.** Die Regel leitet `{UNENCODED_URL}` weiter
   (Pfad und Query genau wie gesendet) statt des dekodierten Pfads, weil die URLs der App kodierte
   Schrägstriche enthalten (`/api/v1/refs/scenario%2Fsoll-2027/model`); `allowDoubleEscaping` lässt
   solche Pfade und ein `+` durch die Anforderungsfilterung. `maxAllowedContentLength` ist in
   Bytes angegeben: 128 MB decken einen Upload (2 x `C4V_UPLOAD_MAX_MB` + 1 MB) und einen Push
   (`C4V_GIT_MAX_PUSH_MB`) ab. Die Komprimierung ist aus, sodass `/git` und die gestreamten
   Antworten nicht komprimiert werden.

   ```xml
   <?xml version="1.0" encoding="UTF-8"?>
   <configuration>
     <system.webServer>
       <rewrite>
         <rules>
           <rule name="C4visual" stopProcessing="true">
             <match url=".*" />
             <action type="Rewrite" url="http://127.0.0.1:3000{UNENCODED_URL}" appendQueryString="false" />
           </rule>
         </rules>
       </rewrite>
       <security>
         <requestFiltering allowDoubleEscaping="true">
           <requestLimits maxAllowedContentLength="134217728" />
         </requestFiltering>
       </security>
       <urlCompression doStaticCompression="false" doDynamicCompression="false" />
       <httpProtocol>
         <customHeaders>
           <remove name="X-Powered-By" />
           <add name="Strict-Transport-Security" value="max-age=31536000" />
         </customHeaders>
       </httpProtocol>
     </system.webServer>
   </configuration>
   ```

4. **Prüfen:** `https://c4visual.example.com/api/v1/health` antwortet `{"status":"ok", …}`, und
   das `git clone https://c4visual.example.com/git/c4visual.git` eines Experten fragt nach dem
   API-Token ([Git-Zugriff](git-and-mirror.md#git-zugriff)).

Läuft C4visual in einer Linux-VM, verwenden Sie in der Rewrite-Regel die Adresse der VM statt
`127.0.0.1`, setzen Sie `C4V_BIND_ADDRESS=<Docker-host-internal-LAN-IP>` und erlauben Sie Port 3000
nur vom IIS-Server aus.

### Die Header prüfen

Fragen Sie von einem beliebigen Rechner, der den Proxy erreicht, die Header der App-Hülle ab:

```sh
curl -sI https://c4visual.example.com/
```

Die Antwort sollte jede dieser Zeilen genau einmal enthalten (die CSP ist länger als gezeigt) und
kein `x-frame-options`:

```text
strict-transport-security: max-age=31536000
content-security-policy: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; ...
x-content-type-options: nosniff
referrer-policy: same-origin
```

Fehlt `strict-transport-security`, setzt der Proxy den Header nicht (nginx: ein `add_header` in
einer `location`, siehe oben); eine zweite `content-security-policy` oder ein `x-frame-options`
stammt aus einem Härtungs-Snippet am Proxy. In PowerShell rufen Sie `curl.exe -sI ...` auf (ein
einfaches `curl` ist in Windows PowerShell 5.1 ein Alias von `Invoke-WebRequest`).

### Die Routen des Wissens-Containers

Nur mit dem optionalen [Wissens-Container](knowledge-container.md). Er fragt den Server unter `/internal/knowledge/` nach Aufträgen, innerhalb des Hosts und nie
über den Proxy. Diese Routen öffnen nur seine Zugangsdaten; am Proxy geschlossen, kann es sonst niemand auch nur versuchen. Ergänzen Sie in dem Beispiel, das Sie
verwenden:

**Caddy**, vor `reverse_proxy`:

```caddy
	respond /internal/* 404
```

**Traefik**, die Regel des Routers in `c4visual.yml`:

```yaml
      rule: Host(`c4visual.example.com`) && !PathPrefix(`/internal/`)
```

**nginx**, neben den anderen `location`-Blöcken:

```nginx
  location /internal/ {
    return 404;
  }
```

**IIS**, als erste Regel in `web.config` (auf einem echten IIS-Server ungetestet, wie das Beispiel):

```xml
           <rule name="Knowledge container" stopProcessing="true">
             <match url="^internal/" />
             <action type="CustomResponse" statusCode="404" statusReason="Not Found" statusDescription="Not Found" />
           </rule>
```

Prüfen Sie es von einem anderen Rechner aus. Die Antwort muss 404 sein, und `docker compose logs c4visual` zeigt keine Anfrage:

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://c4visual.example.com/internal/knowledge/jobs/wait
```

**Große Dateien für den Container.** Dateien für Wissensquellen gehen durch den Proxy und den Server zum Container, bis zu 100 MB je Datei. C4visual
speichert eine solche Datei nirgends, ein Proxy aber vielleicht:

- **nginx** weist sie mit der Grenze des Beispiels ab (413), und mit einer höheren Grenze allein sammelt es zuerst die ganze Datei auf der eigenen Festplatte. Setzen Sie
  `client_max_body_size 110m;` für den Server, und ergänzen Sie `proxy_request_buffering off;` in `location /`, wie es in `location /git/` steht.
- **Caddy und Traefik** reichen sie mit den Beispielen oben durch, während sie ankommt.
- **IIS:** Die Grenze des Beispiels von 128 MB reicht. Ob IIS die Datei für einen Moment auf seine Festplatte legt, haben wir nicht geprüft.

Ausprobiert mit einer Datei von 100 MB durch nginx, Caddy und Traefik.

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
Ermessen, ebenso eine auf `/api/v1/auth/login` ([Reverse Proxy](#reverse-proxy)), die C4visual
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
sie automatisch, sodass die Befehle aus [Installieren](#installieren) und [Aktualisieren](#aktualisieren)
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

Neben `compose.yaml` enthält jedes Release Referenz-Manifeste für Kubernetes: eine
[kustomize](https://kustomize.io/)-Basis in
[`deploy/kubernetes/base`](../../../deploy/kubernetes/base/kustomization.yaml). Sie betreibt
dasselbe Image mit denselben Einstellungen wie die Compose-Installation und ebenfalls genau eine
Instanz. Ihre Installation hält nur ein eigenes Overlay (Namespace, Hostname, das Secret,
Storage Class, Ingress, CA-Bundle, Ressourcen), das die Basis des Release nennt, das sie
betreibt. Ein Helm-Chart gibt es nicht.

| Teil | Was es ist |
|---|---|
| Deployment `c4visual` | Der Server, **genau ein Replica** mit der Strategie `Recreate`: Der alte Pod endet, bevor der neue startet. Läuft als uid und gid 1000 mit schreibgeschütztem Root-Dateisystem, ohne jede Capability, ohne Rechteausweitung und mit dem Seccomp-Profil `RuntimeDefault`; `/tmp` ist ein `emptyDir`, und der Pause-Prozess des Pods ist PID 1 (`shareProcessNamespace`, das `init: true` aus `compose.yaml`), der die Prozesse von git einsammelt. Startup- und Readiness-Probe auf `/api/v1/health`, die Liveness-Probe nur auf den Port: Ein Ausfall der Datenbank nimmt den Pod aus dem Dienst und startet ihn nie neu. Fordert 500m CPU und 512 MiB an, begrenzt auf 2 GiB |
| PersistentVolumeClaim `c4visual-repo` | `ReadWriteOnce`, 5 GiB, eingehängt unter `/data`: Der Server legt das Unternehmens-Repository beim ersten Start in `/data/repo` an |
| Service `c4visual` | Port 3000 (`http`) innerhalb des Clusters |
| StatefulSet `c4visual-postgres` | PostgreSQL 17, das Image aus `compose.yaml` mit demselben Digest, als Benutzer `postgres` des Images (uid 999) unter denselben Einschränkungen, seine Daten im Volume Claim `data` (10 GiB, `ReadWriteOnce`), beendet mit einem schnellen Shutdown. Eine Startup-Probe gibt einem ersten Start oder einer Wiederherstellung nach einem Absturz bis zu 30 Minuten, bevor die Liveness-Probe zählt. Fordert 250m CPU und 256 MiB an, begrenzt auf 1 GiB |
| Service `c4visual-postgres` | Headless: Der Server erreicht die Datenbank als `c4visual-postgres:5432` |
| NetworkPolicy `c4visual-postgres` | Nur der Pod des Servers erreicht PostgreSQL (wo das Netzwerk-Plugin des Clusters Policies durchsetzt) |
| ConfigMap `c4visual-config` | Jede nicht geheime Variable aus `compose.yaml`, leer ([`config.env`](../../../deploy/kubernetes/base/config.env)); leer gilt als nicht gesetzt, wie in `.env` |
| Komponente `knowledge` | **Optional, nicht in der Basis:** der Wissens-Container als Deployment ohne Service, mit einer eigenen NetworkPolicy ([Der Wissens-Container](knowledge-container.md#kubernetes)) |
| Secret `c4visual-secrets` | **Nicht in der Basis.** Sie legen es an; [`secret.example.yaml`](../../../deploy/kubernetes/base/secret.example.yaml) nennt seine Schlüssel: `POSTGRES_PASSWORD`, `C4V_SESSION_SECRET`, Passwort oder Hash des lokalen Admins und die Geheimnisse von OIDC, Spiegel, Mail und KI-Anbieter. Die Komponente `knowledge` braucht außerdem `C4V_KNOWLEDGE_TOKEN` |

Die Basis hat keinen Namespace, keinen Ingress (Installationen unterscheiden sich; ein Beispiel
folgt) und keinen `HorizontalPodAutoscaler`. Jeder Schlüssel der ConfigMap und des Secrets ist
eine Variable aus [Konfiguration](../../reference/configuration.md) und `.env.example`, die sie
erklären; der Server liest beide als Umgebungsvariablen, und das Deployment bildet
`DATABASE_URL` aus `POSTGRES_PASSWORD`.

**Genau eine Instanz.** Vorbereitete Uploads und der Status des Push-Spiegels liegen im
Arbeitsspeicher des Servers, und das Repository-Volume ist `ReadWriteOnce`: Skalieren Sie das
Deployment nie über ein Replica, ergänzen Sie keinen Autoscaler und behalten Sie `Recreate`.
Während einer Aktualisierung oder eines Neustarts ist die App für die Sekunden weg, die der neue
Pod braucht. Hochverfügbarkeit, mehr als ein Replica und ein externes PostgreSQL gehören nicht
zur Referenzinstallation.

**Getestet:** Der CI-Job `kubernetes` rendert die Basis mit kustomize, prüft sie mit kubeconform
gegen die Schemas von Kubernetes 1.37 (streng: ein unbekanntes Feld scheitert) und wendet sie auf
einen [kind](https://kind.sigs.k8s.io/)-Cluster mit einem Knoten (Kubernetes 1.37) an, in einem
Namespace unter dem Pod Security Standard `restricted`, mit dem Image aus demselben Commit und
einem Overlay wie dem unten, mit einem NodePort statt des Ingress. Er wartet, bis
`/api/v1/health` ok meldet, prüft den Benutzer und das schreibgeschützte Root-Dateisystem des
Pods, meldet sich als lokaler Admin an, committet einen Upload, klont das Repository über `/git`
mit einem API-Token, startet den Server neu und klont erneut (`pnpm k8s-smoke` macht dasselbe auf
einem Rechner mit Docker). Nicht abgedeckt: ein Ingress-Controller und das Ingress-Beispiel, eine
andere Storage Class als kinds Local Path, andere Kubernetes-Versionen und -Distributionen,
Sicherung und Wiederherstellung unten, OIDC und der Push-Spiegel auf Kubernetes.

### Was der Cluster braucht

- Kubernetes mit einer Standard-StorageClass, die `ReadWriteOnce`-Volumes bereitstellt (oder
  einer im Overlay genannten), und `kubectl` 1.27 oder neuer, dessen eingebautes kustomize
  (`kubectl apply -k`) die Basis liest. Die Basis nutzt nur die stabilen APIs `v1`, `apps/v1` und
  `networking.k8s.io/v1`.
- Einen Ingress-Controller oder ein Gateway, das TLS terminiert und die Regeln aus
  [Reverse Proxy](#reverse-proxy) erfüllt: `/git` in beide Richtungen gestreamt,
  `text/event-stream` ungepuffert und unkomprimiert weitergereicht, Anfrageinhalte von 64 MB
  (100 MB auf `/git`), 300 Sekunden zwischen zwei Lesevorgängen, nur HSTS.
- Die Knoten laden `ghcr.io/c4visual/c4visual` und `postgres` (Docker Hub) wie unter
  [Plattformen](#plattformen). Die [Dimensionierung](#dimensionierung) gilt für die beiden Pods.
- **Platz für die Datenbank.** Ihr Volume hat 10 GiB. Das ist wenig, wenn Sie die
  [Wissensquellen](customization.md#wissensquellen) bis an ihre Grenzen füllen, und ein volles Volume hält die Datenbank an. Ein größeres, etwa
  20 GiB, tragen Sie **vor der ersten Installation** im Overlay ein: mit einem Patch wie dem für die Storage Class unten und dem Pfad
  `/spec/volumeClaimTemplates/0/spec/resources/requests/storage`. In einem bestehenden StatefulSet lässt Kubernetes diese Zeile nicht ändern:
  Vergrößern Sie dort den Claim `data-c4visual-postgres-0` selbst, wenn die Storage Class es erlaubt, und lassen Sie das Overlay, wie es ist.

### Auf Kubernetes installieren

1. **Ein Namespace** unter dem Pod Security Standard `restricted`, den beide Pods erfüllen:

   ```sh
   kubectl create namespace c4visual
   kubectl label namespace c4visual pod-security.kubernetes.io/enforce=restricted
   ```

2. **Das Secret.** Schreiben Sie die Werte in eine private Env-Datei, `secrets.env`, außerhalb
   jedes git-Repositorys: `POSTGRES_PASSWORD` (Buchstaben, Ziffern, `-` und `_`),
   `C4V_SESSION_SECRET` (mindestens 32 Zeichen; erzeugen Sie beide wie unter
   [Installieren](#installieren), Schritt 2) und den `C4V_ADMIN_PASSWORD_HASH` des lokalen Admins.
   Den Hash erzeugt das Image, das nach dem Passwort fragt:

   ```sh
   docker run --rm -it ghcr.io/c4visual/c4visual:<version> node hash-password.mjs
   kubectl create secret generic c4visual-secrets --namespace c4visual --from-env-file=secrets.env
   ```

   Ein Secret-Manager (Sealed Secrets, External Secrets, SOPS) kann es stattdessen anlegen, unter
   demselben Namen und mit denselben Schlüsseln. Ein Schlüssel, der im Secret fehlt, bleibt
   ungesetzt.

3. **Ihr Overlay**, in einem eigenen Ordner (einem git-Repository der Installation, ohne das
   Secret). `kustomization.yaml` nennt die Basis des Release, das Sie installieren, über sein Tag
   (ein Release-Tag wird nie verschoben), und pinnt den Digest des Images aus
   [Das Image prüfen](#das-image-prüfen):

   ```yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   namespace: c4visual
   resources:
     - https://github.com/c4visual/c4visual//deploy/kubernetes/base?ref=v<version>
     - ingress.yaml
   images:
     - name: ghcr.io/c4visual/c4visual
       digest: sha256:<digest>       # das IMAGE-DIGEST des Release
   configMapGenerator:
     - name: c4visual-config
       behavior: merge               # die ConfigMap der Basis mit diesen Werten
       literals:
         - C4V_PUBLIC_URL=https://c4visual.example.com
         - C4V_ADMIN_USERNAME=admin
     - name: company-ca              # nur mit einer Unternehmens-CA, siehe c4visual-patch.yaml
       files:
         - company-ca.pem
   patches:
     - path: c4visual-patch.yaml
     # Die Storage Class beider Volumes (weglassen für die des Clusters).
     - target:
         kind: PersistentVolumeClaim
         name: c4visual-repo
       patch: |-
         - op: add
           path: /spec/storageClassName
           value: fast-ssd
     - target:
         kind: StatefulSet
         name: c4visual-postgres
       patch: |-
         - op: add
           path: /spec/volumeClaimTemplates/0/spec/storageClassName
           value: fast-ssd
   ```

   Ohne Netzzugang zu GitHub kopieren Sie `deploy/kubernetes/base` aus dem Checkout des
   Release-Tags neben das Overlay und nennen es stattdessen `../base`. Jede weitere Variable kommt
   auf dieselbe Weise in die `literals` (OIDC: [Anmeldung und Rollen](sign-in.md);
   `C4V_TRUST_PROXY`: der Pod-Bereich des Ingress-Controllers). `c4visual-patch.yaml` gibt den
   Node-Verbindungen des Servers (Identity Provider, KI-Anbieter, Mailserver) die
   Unternehmens-CA, die deren Zertifikate signiert hat, und andere Ressourcen; lassen Sie weg, was
   Sie nicht brauchen. Der Push-Spiegel führt git aus, das `NODE_EXTRA_CA_CERTS` nicht liest: Für
   einen Git-Host hinter der Unternehmens-CA kommt zusätzlich
   `C4V_MIRROR_CA_FILE=/etc/c4visual/ca/company-ca.pem` (dieselbe eingehängte Datei) in die
   `literals`:

   ```yaml
   apiVersion: apps/v1
   kind: Deployment
   metadata:
     name: c4visual
   spec:
     template:
       spec:
         containers:
           - name: c4visual
             env:
               - name: NODE_EXTRA_CA_CERTS
                 value: /etc/c4visual/ca/company-ca.pem
             volumeMounts:
               - name: company-ca
                 mountPath: /etc/c4visual/ca
                 readOnly: true
             resources:
               requests:
                 cpu: "1"
                 memory: 1Gi
               limits:
                 memory: 3Gi
         volumes:
           - name: company-ca
             configMap:
               name: company-ca
   ```

   Eine Datei, die eine Variable im Container nennt, etwa `C4V_BRAND_LOGO_FILE` oder
   `C4V_MIRROR_TOKEN_FILE`, wird genauso eingehängt: aus einer ConfigMap, oder für ein Token aus
   einem eigenen Secret, mit dem Pfad in den `literals`.

4. **Der Ingress**, `ingress.yaml`. Ein Beispiel für [Traefik](#traefik) 3 als Ingress-Controller
   (k3s bringt ihn mit), dessen Entry Point `websecure` die Einstellungen `readTimeout` und
   `encodedCharacters` aus dem Abschnitt Traefik oben trägt, mit einer HSTS-Middleware und dem
   Zertifikat im TLS-Secret `c4visual-tls`. Die Einstellungen des Entry Points gehören nicht zum
   Ingress, sondern zur Installation von Traefik selbst.

   Auf k3s kommt die statische Konfiguration von Traefik aus einer `HelmChartConfig` in
   `kube-system` (vor Traefik 3.6.4 ohne die zweite Zeile, wie oben); mit dem Helm-Chart von
   Traefik anderswo gehören dieselben zwei Zeilen in seine Werte:

   ```yaml
   apiVersion: helm.cattle.io/v1
   kind: HelmChartConfig
   metadata:
     name: traefik
     namespace: kube-system
   spec:
     valuesContent: |-
       additionalArguments:
         - "--entryPoints.websecure.transport.respondingTimeouts.readTimeout=600s"
         - "--entryPoints.websecure.http.encodedCharacters.allowEncodedSlash=true"
   ```

   Der Ingress:

   ```yaml
   apiVersion: networking.k8s.io/v1
   kind: Ingress
   metadata:
     name: c4visual
     annotations:
       traefik.ingress.kubernetes.io/router.entrypoints: websecure
       traefik.ingress.kubernetes.io/router.middlewares: c4visual-hsts@kubernetescrd
   spec:
     ingressClassName: traefik
     tls:
       - hosts:
           - c4visual.example.com
         secretName: c4visual-tls
     rules:
       - host: c4visual.example.com
         http:
           paths:
             - path: /
               pathType: Prefix
               backend:
                 service:
                   name: c4visual
                   port:
                     name: http
   ---
   # Nur Strict-Transport-Security: Die anderen Header sendet der Server selbst.
   apiVersion: traefik.io/v1alpha1
   kind: Middleware
   metadata:
     name: hsts
   spec:
     headers:
       stsSeconds: 31536000
   ```

   Traefik streamt `/git` und die gestreamten Antworten von sich aus; ergänzen Sie keine
   Middleware `buffering` oder `compress`. Ein anderer Controller oder eine Route der Gateway API
   braucht eigene Einstellungen für dieselben Regeln ([Reverse Proxy](#reverse-proxy)); bei einem
   auf NGINX beruhenden Anfrage- und Antwortpufferung aus auf `/git`, eine Grenze für
   Anfrageinhalte von mindestens 100 MB und Lese- und Sende-Timeouts von 300 Sekunden. Das
   Beispiel gehört nicht zum Smoke-Test.

5. **Anwenden und prüfen:**

   ```sh
   kubectl apply -k .
   kubectl --namespace c4visual rollout status statefulset/c4visual-postgres
   kubectl --namespace c4visual rollout status deployment/c4visual
   kubectl --namespace c4visual port-forward service/c4visual 3000:3000   # in einem zweiten Terminal:
   curl http://127.0.0.1:3000/api/v1/health                                # {"status":"ok", ...}
   ```

   Danach weiter mit [Installieren](#installieren), Schritt 7: die erste Anmeldung unter
   `C4V_PUBLIC_URL`.

### Auf Kubernetes betreiben

- **Logs:** `kubectl --namespace c4visual logs deployment/c4visual` (und
  `statefulset/c4visual-postgres`).
- **Ein geändertes Secret** erreicht den Server bei seinem nächsten Start: `kubectl --namespace
  c4visual rollout restart deployment/c4visual`. Ein geänderter Wert der ConfigMap startet ihn von
  selbst neu (der Name der ConfigMap ändert sich mit ihrem Inhalt).
- **Ein Passwort hashen oder einen Befehl ausführen** im laufenden Server:
  `kubectl --namespace c4visual exec -it deployment/c4visual -- node hash-password.mjs`.
- **Sicherung:** dasselbe zusammengehörige Paar wie unter
  [Sichern und wiederherstellen](backup.md): Mit dem Server auf null skaliert schreibt ein
  einmaliger Pod des C4visual-Images, der `c4visual-repo` schreibgeschützt unter `/data`
  einhängt, das Bundle, und der PostgreSQL-Pod den Dump; danach wieder auf eins skalieren. Der Pod
  unten, `backup-pod.yaml`, erfüllt wie die Basis den Pod Security Standard `restricted`:

  ```yaml
  apiVersion: v1
  kind: Pod
  metadata:
    name: c4visual-backup
    namespace: c4visual
  spec:
    restartPolicy: Never
    securityContext:
      runAsNonRoot: true
      runAsUser: 1000
      runAsGroup: 1000
      seccompProfile:
        type: RuntimeDefault
    containers:
      - name: backup
        image: ghcr.io/c4visual/c4visual:<version>   # das Image des Servers, mit seinem Digest
        command: ["sleep", "3600"]
        securityContext:
          allowPrivilegeEscalation: false
          readOnlyRootFilesystem: true
          capabilities:
            drop: ["ALL"]
        volumeMounts:
          - name: repo
            mountPath: /data
            readOnly: true
    volumes:
      - name: repo
        persistentVolumeClaim:
          claimName: c4visual-repo
          readOnly: true
  ```

  ```sh
  kubectl --namespace c4visual scale deployment/c4visual --replicas 0
  kubectl apply -f backup-pod.yaml
  kubectl --namespace c4visual wait --for=condition=Ready pod/c4visual-backup
  kubectl --namespace c4visual exec c4visual-backup -- git -C /data/repo bundle create - --all > c4visual-repo.bundle
  kubectl --namespace c4visual exec statefulset/c4visual-postgres -- pg_dump -U c4visual -d c4visual -Fc > c4visual-db.dump
  kubectl --namespace c4visual delete pod c4visual-backup
  kubectl --namespace c4visual scale deployment/c4visual --replicas 1
  ```

  Die Wiederherstellung der Anleitung geht genauso. Beides ist auf Kubernetes ungetestet;
  probieren Sie eine Wiederherstellung einmal aus, bevor Sie sich darauf verlassen.

### Auf Kubernetes aktualisieren

Eine Aktualisierung ist die Basis des neuen Release. Lesen Sie seine Release Notes und erstellen
Sie eine Sicherung wie unter [Aktualisieren](#aktualisieren), ändern Sie dann `?ref=v<version>`
(oder Ihre Kopie der Basis) und den Digest des Images im Overlay, vergleichen Sie `config.env` und
`secret.example.yaml` der neuen Basis mit Ihrem Overlay und Secret auf neue Variablen, und wenden
Sie es an. Mit dem [Wissens-Container](knowledge-container.md#kubernetes) ändern Sie im selben Schritt auch `?ref=` seiner Komponente
und den Digest seines Images: Eine andere Version als die des Servers bekommt keine Aufträge.

```sh
kubectl apply -k .
kubectl --namespace c4visual rollout status deployment/c4visual
```

Der alte Pod endet, bevor der neue startet (`Recreate`); der Server migriert die Datenbank beim
Start. Die Release Notes nennen jede Änderung an der Basis in ihrem Changelog-Eintrag. Eine neue
Hauptversion von PostgreSQL ändert das Image des StatefulSets und braucht Dump und
Wiederherstellung wie unter [Aktualisieren](#aktualisieren), in ein neues Volume.

## Aktualisieren

Auf Kubernetes gelten die Schritte aus [Auf Kubernetes aktualisieren](#auf-kubernetes-aktualisieren);
die Release Notes lesen Sie genauso. Ist der [Wissens-Container](knowledge-container.md#beide-zusammen-aktualisieren) eingeschaltet, nehmen die Schritte
unten beide Images mit; ohne ihn ist für ihn nichts zu tun.

Lesen Sie vor dem Aktualisieren den Eintrag des neuen Release in den [Änderungen](changelog.md):
Er nennt die Schritte, die ein Update braucht, etwa eine Einstellung, die vor dem Start der neuen
Version zu ändern ist. Ab dem Release nach 0.3.4 beginnt jeder Eintrag mit `Upgrade notes`, vier
Zeilen dazu, ob das Datenbankschema migriert, ob sich das PostgreSQL-Image ändert, welche
Konfiguration sich ändert und welche Handgriffe nötig sind (`unchanged` und `none` stehen
ausdrücklich da). Lesen Sie sie auch für jedes Release, das Sie überspringen.

**Sie dürfen Releases überspringen.** Der Server wendet alle ausstehenden Datenbankmigrationen der Reihe
nach an, von welcher Version Sie auch kommen. Eine Aktualisierung in einem Schritt ist ab Version 0.4.0
getestet: Jedes Release startet auf den Daten des letzten Release jeder Nebenversion seither. Von einer
älteren Version geht es genauso, ist aber nicht getestet: Erstellen Sie die Sicherung aus Schritt 1 und
probieren Sie die Aktualisierung nach Möglichkeit zuerst an einer wiederhergestellten Kopie.

1. Lesen Sie die Release Notes und **erstellen Sie eine Sicherung**
   ([Sichern und wiederherstellen](backup.md#eine-sicherung-erstellen)). Datenbankmigrationen
   gehen nur vorwärts; ein Zurückgehen heißt, zuerst das alte Release wieder zu nehmen (seinen Tag auschecken, das alte `C4V_IMAGE` eintragen und
   das alte `C4V_KNOWLEDGE_IMAGE`, falls es in `.env` steht; aus dem Quellcode gebaut: das alte `C4V_VERSION` eintragen und neu bauen) und dann diese Sicherung wiederherzustellen. Eine ältere
   Version verweigert den Start auf einer Datenbank, die eine neuere Version migriert hat: Mit
   `restart: unless-stopped` startet ihr Container dann in einer Schleife neu, und
   `docker compose logs c4visual` zeigt `startup failed` mit
   `The database was migrated by a newer C4visual than this build`. Starten Sie wieder die neuere
   Version, oder stellen Sie die Sicherung wieder her.
2. Holen Sie das neue Release, setzen Sie `C4V_IMAGE` in `.env` auf seine Version
   (`ghcr.io/c4visual/c4visual:<new version>`), ebenso `C4V_KNOWLEDGE_IMAGE`, falls es dort steht, laden Sie sein Image,
   [prüfen](#das-image-prüfen) Sie es und starten Sie es:

   ```sh
   git fetch --tags
   git checkout <new release tag>
   docker compose pull
   docker compose up -d
   ```

   [Aus dem Quellcode](#das-image-aus-dem-quellcode-bauen) gebaut: Setzen Sie `C4V_VERSION` in
   `.env` auf die neue Version (oder ihren Tag) und bauen Sie neu, statt zu laden; der Build-Befehl
   stempelt den neuen Commit ein. Eine Zeile `C4V_COMMIT` in `.env` wirkt nicht; Sie können sie
   löschen. Mit dem Wissens-Container bauen Sie [beide Images](knowledge-container.md#beide-aus-dem-quellcode-bauen).

   ```sh
   docker compose -f compose.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
   docker compose up -d
   ```

   Der Server wendet ausstehende Datenbankmigrationen beim Start an und kompiliert zwischengespeicherte
   Modelle beim ersten Zugriff mit der neuen Engine neu. Vergleichen Sie `.env.example` mit Ihrer
   `.env` auf neue Variablen.

   Ihre eigenen Compose-Einstellungen (Ressourcengrenzen, die Unternehmens-CA, die Schlüsseldatei
   der KI, das Token der Spiegelung) gehören in die eine `compose.override.yaml` neben
   `compose.yaml`, die `docker compose up -d` von selbst liest. Eine Installation, die mit
   zusätzlichen Dateien gestartet wurde (`-f compose.ai.yaml`, `-f compose.mirror.yaml`), verliert
   mit dem einfachen Befehl deren Einbindungen, und der Server verweigert dann den Start: Übernehmen
   Sie ihre Zeilen vor der Aktualisierung in `compose.override.yaml`.
3. Prüfen Sie `docker compose ps` und `docker compose logs c4visual`. Die Zeile `server ready`, das
   öffentliche `/api/v1/health` und der Dialog „Über C4visual“ im Kontomenü nennen dieselbe laufende
   Version und den vollständigen Commit; die MCP-Initialisierung meldet diese Version. Ein
   Entwicklungs-Image lautet `<root version>-dev+<12 commit digits>`; ein Build ohne Stempel lautet
   ausdrücklich `dev+unknown` und meldet einen leeren Commit (null). Alte Images (und der Cache
   eines Builds aus dem Quellcode) bleiben auf der Festplatte, bis `docker image prune` (und
   `docker builder prune`) sie entfernen.
4. Aktualisieren Sie danach die Kommandozeile `c4visual` und die VS-Code-Erweiterung auf dasselbe
   Release ([Werkzeuge für Experten](../model/expert-tools.md)). Der Server kommt zuerst: Neuere Werkzeuge können Dateien
   annehmen, die ein älterer Server noch ablehnt.

**Ihre Architekturdateien.** Eine Aktualisierung schreibt die `.c4v`-, `.bpmn`- und `.md`-Dateien im
Git-Repository nie um. Ein Arbeitsbereich, der kompiliert, kompiliert auch mit späteren Releases;
ein Release, das die Sprache ändert, sagt das in seinen Release Notes, und eine inkompatible
Änderung kommt mit einer neuen Hauptversion der Sprache und einem Migrationshinweis für bestehende
Dateien (das [Kompatibilitätsversprechen](../../reference/language-specification.md) der
Sprachreferenz).

**Wie oft.** Aktualisieren Sie auf jedes Release, mindestens einmal im Monat und innerhalb einer
Woche nach einem Release, das eine Sicherheitskorrektur nennt
([Sicherheitsrichtlinie](../../../SECURITY.md): nur das neueste Release bekommt Korrekturen). Die
Basis-Images sind
per Digest festgelegt: das Node-24-Image des Dockerfiles (`node:24-trixie-slim@sha256:…`) und das
PostgreSQL-17-Image aus `compose.yaml` (`postgres:17@sha256:…`). Zwischen zwei Aktualisierungen
ändert sich nichts an Ihrer Installation. Wenn Debian, Node oder PostgreSQL Korrekturen
veröffentlichen, schlägt Dependabot dem Projekt innerhalb einer Woche die neuen Digests vor, und ein
wöchentlicher Neubau prüft das Image auf bekannte Schwachstellen (Trivy); das nächste Release
bringt die Korrekturen. Ein aus dem Quellcode gebautes Image kann die Debian-Sicherheitsupdates
zwischen zwei Releases übernehmen: Bauen Sie es einmal im Monat ohne den Schicht-Cache neu, damit
das Image sie auf die Basispakete der Laufzeit anwendet und git und seine Zertifikate neu
installiert. Das schließt Korrekturen ein, die veröffentlicht werden, bevor das Node-Image der
Herausgeber neu gebaut ist:

```sh
docker compose -f compose.yaml -f compose.build.yaml build --no-cache --build-arg C4V_COMMIT=$(git rev-parse HEAD) c4visual
docker compose up -d
```

Eine neue Node-Hauptversion kommt mit C4visual selbst: Ein neueres Release ändert das Dockerfile,
und die Aktualisierung oben wendet es an.

**PostgreSQL-Hauptversionen** (z. B. 17 → 18) brauchen einen Dump und ein Wiederherstellen:
Sichern Sie, ändern Sie das Image in `compose.yaml` (Tag und Digest;
`docker buildx imagetools inspect postgres:18` gibt den Digest aus) und
[stellen Sie](backup.md#wiederherstellen) dann in das neue, leere Volume wieder her.
