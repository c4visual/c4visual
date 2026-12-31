# Git-Zugriff, VS Code und die Push-Spiegelung

<p class="lead">Die zwei Wege, auf denen das Unternehmens-Repository die App verlässt: Experten klonen und pushen es mit Git, und die Push-Spiegelung hält eine Kopie auf Ihrem eigenen Git-Host.</p>

Das Unternehmens-Repository liegt in C4visual
([ADR-0004](../../adr/0004-app-managed-git-repository.md)). Installation und Upgrades stehen unter
[C4visual installieren](install.md), Sicherungen unter
[Sichern und wiederherstellen](backup.md); API-Tokens, Logs und das Protokoll unter
[C4visual betreiben](running.md).
Wie Experten mit Git, VS Code, der Kommandozeile und MCP-Clients arbeiten, steht im
[Leitfaden zu den Experten-Werkzeugen](../model/expert-tools.md).

Beschriftungen der Oberfläche stehen in `„…“`, so wie die deutsche Oberfläche sie zeigt.

## Git-Zugriff

Experten und Admins klonen, holen und pushen das Unternehmens-Repository mit Standard-Git über HTTPS
([ADR-0024](../../adr/0024-api-tokens-and-git-access.md)). Viewer und Key-User lesen stattdessen in
der App und über MCP.

### Einem Experten Git-Zugriff geben

1. Der Experte meldet sich in der App an und öffnet das Kontomenü (seine Initialen, oben rechts) →
   „API-Tokens“ → „Token anlegen“.
2. Ein Name, der sagt, wofür das Token ist (`Laptop git`), eine Gültigkeit („Gültig“: 30, 90 oder
   365 Tage, oder „Andere“ für 1 bis 365) und die Berechtigungen: „Lesen“ genügt zum Klonen und
   Holen; „Vorschlagen“ ergänzt Pushs von Vorschlägen; „Ändern“ ergänzt Pushs auf `main` und in
   Szenarien. Ein Token tut nie mehr, als die Rolle seines Eigentümers erlaubt.
3. „Token angelegt“ zeigt das Token einmal, mit dem Befehl zum Klonen und, für die gewählten
   Berechtigungen, den Zeilen zum Pushen. C4visual speichert nur einen Hash: Ein verlorenes Token
   wird widerrufen und ersetzt.
4. Klonen Sie ohne das Token in der URL:

   ```sh
   git clone https://c4visual.example.com/git/c4visual.git
   ```

   Git fragt nach einem Benutzernamen (beliebig) und einem Passwort (dem Token). Lassen Sie den
   Credential Helper von Git es aufbewahren: Git Credential Manager unter Windows, `osxkeychain`
   unter macOS, `libsecret` oder `store` unter Linux. Ein Token in der URL landete in der
   `.git/config` des Klons.

Läuft das Token ab, legt der Experte ein neues an, und Git fragt erneut. Tokens, ihre Lebensdauer
und wie Admins sie widerrufen: [API-Tokens](running.md#api-tokens).

### Was Git sieht und abweist

- **Wer:** Experten und Admins mit einem Token, das „Lesen“ hat. Viewer und Key-User erhalten 403,
  ebenso ein Token ohne „Lesen“. Ein fehlendes, abgelaufenes oder widerrufenes Token erhält 401 mit
  `WWW-Authenticate: Basic realm="C4visual"`, sodass Git seinen Credential Helper fragt.
  Sitzungs-Cookies und Bearer-Tokens werden auf `/git` ignoriert: Eine Browsersitzung kann nie
  holen oder pushen.
- **Was ein Klon sieht:** die Zweige `main`, `scenario/*` und `proposal/*` und die Tags
  `snapshot/*`. Archivierte Vorschläge (`refs/archive/*`), das schreibgeschützte Beispiel
  (`refs/demo/*`) und alle anderen Refs werden nicht angeboten. Das hält Klone übersichtlich; es
  ist keine Geheimhaltung, denn jeder Leser darf jeden Ref lesen. Die Texte der Dokumente sind Dateien (`.md`)
  im Klon; ihre Bilder und Freigaben liegen in der Datenbank und fehlen dort, ebenso die Wissensquellen.
- **Protokolle:** das Smart-HTTP-Protokoll von Git in den Versionen v0 und v2 (Header
  `Git-Protocol`; v2 ist seit Git 2.26 die Voreinstellung), sodass jeder aktuelle Git-Client
  funktioniert. Das Dumb-HTTP-Protokoll wird nicht angeboten.
- **Pushs** (Experten und Admins): auf `main` und in Szenarien mit einem Token, das „Ändern“ hat,
  als Vorschläge (`proposal/*`) mit „Vorschlagen“. C4visual prüft jeden Push, bevor Git einen Ref
  bewegt, und weist ihn als Ganzes ab, wenn ein Ref eine Regel verletzt: Nur `main`, `scenario/*`
  und `proposal/*` nehmen Pushs an (keine Tags, keine anderen Zweige), `main` und Szenarien nur als
  Fast-Forward, Dateien des Arbeitsbereichs nur innerhalb der Grenzen für Uploads
  (`C4V_UPLOAD_MAX_*`), und keine neuen Fehler auf `main` und in Szenarien. Ein abgewiesener Push
  schreibt nichts, und ein Push und ein Schreibvorgang der App auf denselben Ref gewinnen nie beide
  (Compare-and-Swap). Gepushte Commits behalten den Autor, den der Client geschrieben hat; das
  Protokoll hält den Eigentümer des Tokens fest. Der Push, der einen Vorschlag anlegt, nimmt die
  Push-Optionen `-o target=scenario/<name>`, `-o title=<text>` und `-o description=<text>`; spätere
  Pushs darauf ignorieren `title=` und `description=` (der Autor oder ein Experte ändert die Texte
  in der App, mit „Titel bearbeiten“ auf der Seite des Vorschlags) und weisen ein anderes Ziel ab.
  Die Regeln im Einzelnen, die Meldungen und Vorschläge per Push stehen im Leitfaden zu den
  Experten-Werkzeugen unter [Git: Klonen und Pushen](../model/expert-tools.md#2-git-klonen-und-pushen).

### Grenzen, der Ausschalter und der Reverse Proxy

- **Größen:** `C4V_GIT_MAX_PUSH_MB` (Voreinstellung 100) begrenzt die Größe eines Pushs, wie Git
  ihn komprimiert sendet. Die Dateien, die ein Push ändert, werden an ihren Größen gegen die
  Grenzen für Uploads (`C4V_UPLOAD_MAX_MB`, `C4V_UPLOAD_MAX_FILES`) geprüft, bevor eine davon
  gelesen wird; eine Datei, die sich gut komprimieren lässt, aber viel zu groß ist, wird also
  abgelehnt, ohne gelesen zu werden. Eine Anfrage zum Klonen oder Holen (die Wants und Haves des
  Clients) darf bis zu 64 MiB groß sein; eine größere wird mit 413 beantwortet.
- **Die Hooks:** Das Image liefert die Git-Hooks mit, die die Prüfungen beim Push ausführen
  (`/app/git-hooks`, `/app/git-hook.mjs`); sie brauchen nichts Beschreibbares außer dem Volume des
  Repositorys und `/tmp`, sodass der schreibgeschützte Container Pushs annimmt.
- **Das Volume des Repositorys:** Sein Wurzelverzeichnis darf einem anderen Benutzer gehören als
  dem des Servers (uid 1000), wie oft bei der Wurzel eines NFS-Volumes, solange der Server darin
  lesen und schreiben kann. Klonen und Pushen funktionieren dort wie die Lese- und
  Schreibzugriffe der App selbst.
- **Ausschalter:** `C4V_GIT_HTTP=false` in `.env`, dann `docker compose up -d`. Jeder Pfad unter
  `/git` antwortet dann mit 404, und „Token angelegt“ zeigt keine Git-Zeilen.
- **Reverse Proxy:** Leiten Sie `/git` ungepuffert und unkomprimiert durch, mit unverändertem
  Header `Authorization`: Der Server streamt die Ausgabe von Git und liest den Request-Body, während
  er ankommt. Lassen Sie mindestens `C4V_GIT_MAX_PUSH_MB` als Request-Body zu und 300 Sekunden
  zwischen zwei Lesevorgängen (ein großer erster Klon oder Push dauert Minuten). Ein Proxy, der
  eine eigene Basic-Authentifizierung ausführt, muss `/git` C4visual überlassen. Der
  Installationsleitfaden enthält für jeden Proxy eine vollständige Konfiguration, `/git`
  eingeschlossen: [Caddy](reverse-proxy.md#caddy) (streamt in der Voreinstellung; fügen Sie
  keine Direktive `encode` hinzu), [Traefik](reverse-proxy.md#traefik) (das `readTimeout`
  seines Entry Points für einen großen Push erhöht, keine Middleware `buffering` oder `compress`),
  [nginx](reverse-proxy.md#nginx) (eine eigene `location /git/` mit
  `proxy_http_version 1.1`, ohne die nginx einen Push nicht streamt) und
  [IIS](reverse-proxy.md#iis) (die Grenze des Antwortpuffers von ARR auf 0).
- **Logs** enthalten den Pfad und die Benutzer-ID jeder Git-Anfrage, nie den Header `Authorization`
  oder das Token. Das Widerrufen eines Tokens stoppt dessen Holen und Pushen ab der nächsten Anfrage.

## VS-Code-Erweiterung

Experten können einen Klon des Unternehmens-Repositorys in VS Code bearbeiten, mit denselben
Befunden wie auf dem Server. Die Erweiterung arbeitet nur mit den Dateien auf der Festplatte: Sie
verbindet sich nie mit dem C4visual-Server, braucht keine Einstellung auf dem Server und kein
eigenes Token (der Klon schon), und nichts erreicht das Unternehmens-Repository, bevor der Experte
mit Git pusht. Bezug, Installation und Nutzung stehen im Leitfaden zu den Experten-Werkzeugen unter
[VS Code](../model/expert-tools.md#3-vs-code).

Jedes stabile Release veröffentlicht sie im Visual Studio Marketplace (ID
`c4visual.c4visual-vscode`, [ADR-0047](../../adr/0047-vscode-extension-on-the-marketplace.md)),
sodass Experten sie aus der Ansicht Erweiterungen von VS Code installieren und VS Code sie aktuell
hält. Die Erweiterung selbst öffnet weiterhin keine Verbindung; VS Code fragt den Marketplace nach
Aktualisierungen, wie bei jeder dort installierten Erweiterung.

Dieselbe Erweiterung ist auch eine Datei, `c4visual-vscode-<version>.vsix`: ein Asset jedes
[Release](https://github.com/c4visual/c4visual/releases), abgedeckt von seiner signierten
`SHA256SUMS` ([Das Image prüfen](install.md#das-image-prüfen)), das CI-Artefakt eines Laufs auf
`main` oder aus dem Quellcode gebaut. Eine aus einer Datei installierte Erweiterung aktualisiert
VS Code nie. Um sie auf Rechner ohne Zugang zum Marketplace (oder in VSCodium und andere Editoren auf Basis von
VS Code) zu verteilen, verteilen Sie die Datei
so, wie Ihr Unternehmen andere VS-Code-Erweiterungen verteilt: Ihre Softwareverteilung führt
`code --install-extension c4visual-vscode-<version>.vsix` aus (ergänzen Sie `--force`, um einen
Build derselben Version zu ersetzen), oder eine private Erweiterungsgalerie, falls Sie eine
betreiben.

**Versionen.** Die Version der Erweiterung ist die des Release. Innerhalb einer Hauptversion kommt
in der `.c4v`-Sprache nur hinzu; eine neuere Erweiterung als Ihr Server liest deshalb jede Datei,
die der Server annimmt, und meldet für sie dieselben Befunde; ein Konstrukt einer neueren
Sprachversion, das der Server noch nicht kennt, lehnen die Prüfungen des Servers beim Push ab. Um
jeden Rechner auf der Version Ihres Servers zu halten, geben Sie die `.vsix` dieser Version aus und
schalten für sie die automatischen Aktualisierungen aus, oder verwalten Sie Erweiterungen zentral
mit den Richtlinien von VS Code (etwa `extensions.autoUpdate` und `extensions.allowed`, das auch
eine Version festlegen kann).

## Push-Spiegelung

C4visual kann eine Kopie des Unternehmens-Repositorys in Ihrem GitHub, GitLab oder Azure DevOps
halten, neben Ihren anderen Repositorys ([ADR-0031](../../adr/0031-push-mirror.md)). Sie ist aus,
bis Sie sowohl eine URL als auch ein Token setzen.

### Was sie pusht, und wann

- **Was:** `main`, die Szenarien (`scenario/*`) und die Snapshots (Tags `snapshot/*`). Nie die
  Vorschläge (`proposal/*`: ungeprüfte Inhalte, Interviewentwürfe), nie das Archiv
  (`refs/archive/*`) und nie das schreibgeschützte Beispiel (`refs/demo/*`). Jeder Push ist
  erzwungen und bereinigt nur innerhalb dieser Namensräume: `main` und die Szenarien der Spiegelung
  werden genau die der App, ein archiviertes Szenario verschwindet aus der Spiegelung, und jeder
  andere Zweig und Tag der Spiegelung bleibt, wie er ist. Eine neue Installation, deren Repository
  noch kein `main` hat, pusht nichts und bereinigt daher nie eine bestehende Spiegelung.
- **Nur Push:** Von der Spiegelung wird nie etwas geholt. Ein Commit, der direkt auf die Spiegelung
  gepusht wurde, wird beim nächsten Push überschrieben; Experten, die mit Git bearbeiten wollen,
  pushen auf C4visual ([Git-Zugriff](#git-zugriff)).
- **Wann:** nach jeder Änderung an `main`, einem Szenario oder einem Snapshot, gleich, wodurch (der
  Editor, Formulare, übernommene Vorschläge, Uploads, Git-Pushs, das Anlegen eines Szenarios oder
  Snapshots, das Archivieren eines Szenarios), beim Start des Servers und alle 10 Minuten. Es läuft
  jeweils ein Push; Änderungen während eines Pushs gehen mit einem Push direkt danach hinaus. Jeder
  Push sendet den aktuellen Stand aller drei Namensräume, sodass ein verpasster oder
  zusammengefasster Push nichts verliert.
- **Wenn sie fehlschlägt:** Die Änderung in C4visual bleibt bestehen; ein fehlgeschlagener Push macht
  sie nie rückgängig. Der Server protokolliert eine Warnung `mirror push failed` mit der Meldung von
  Git (URLs auf ihren Host gekürzt, nie das Token) und versucht es nach 30 Sekunden erneut, dann
  nach 1, 2, 4 und 8 Minuten und dann alle 10 Minuten, bis ein Push gelingt. Ein Push, der länger
  als 5 Minuten dauert, wird abgebrochen und gilt als fehlgeschlagen.

### Bevor Sie sie einschalten

- **Die Spiegelung ist keine Sicherung von PostgreSQL.** Sie enthält nur die Architekturdateien und
  die Historie der gespiegelten Refs: keine Benutzer, Rollen, Sitzungen, API-Tokens, Kommentare,
  Metadaten oder Zweige von Vorschlägen, kein Protokoll, keine Interviewdaten und kein Wissen über Ihre Systeme (Wissensquellen, Datenlexikon). Von den Arbeitsanweisungen enthält sie die Texte, nicht ihre Bilder und nicht,
  wer sie freigegeben hat. Sichern Sie mit
  `git bundle` und `pg_dump`, wie unter [Sichern und wiederherstellen](backup.md)
  beschrieben; die Spiegelung ersetzt das nicht.
- **Das externe Repository legt die Landkarte offen.** Wer es lesen kann, sieht jedes System, jede
  Schnittstelle und jede Verbindung zum Shopfloor des Unternehmens, ohne die Anmeldung, die Rollen
  oder das Protokoll von C4visual. Beschränken Sie es auf dem Git-Host auf Personen, die die ganze
  Landkarte sehen dürfen, und geben Sie dem Token Schreibzugriff nur auf dieses eine Repository
  (Force-Pushs auf den gespiegelten Refs erlaubt).
- **Niemand sonst pusht auf die Spiegelung.** Dessen Commits werden überschrieben. Ein Branch-Schutz
  auf der Spiegelung muss dem Token Force-Pushs auf `main` und `scenario/*` erlauben und darf
  Tag-Pushs für `snapshot/*` nicht abweisen.
- **Das Beispielunternehmen braucht eine Installation ohne Spiegelung.** Das Laden wird abgewiesen,
  sobald eine Spiegelung eingerichtet ist, sodass ein Beispiel nie Ihren Git-Host erreicht.

### Einschalten

1. Legen Sie das Repository für die Spiegelung auf Ihrem Git-Host an (ein bestehendes geht auch:
   Nur die gespiegelten Refs werden überschrieben) und ein Token dafür (siehe unten).
2. Setzen Sie die Variablen in `.env`; die Umgebung ist der einzige Ort, in der App gibt es keine
   Einstellung:

   | Variable | Bedeutung |
   |---|---|
   | `C4V_MIRROR_URL` | Die `https://`-URL des Repositorys für die Spiegelung, z. B. `https://github.com/acme/architektur.git`, `https://gitlab.example.com/it/architektur.git`, `https://dev.azure.com/acme/Architektur/_git/architektur`. Kein Benutzername und kein Passwort darin (ein Konfigurationsfehler). Nur `https` |
   | `C4V_MIRROR_TOKEN` | Das Zugriffstoken |
   | `C4V_MIRROR_TOKEN_FILE` | Statt `C4V_MIRROR_TOKEN`: der Pfad im Container einer Datei, die das Token enthält (ein Docker-Secret). Setzen Sie nur eine der beiden |
   | `C4V_MIRROR_USERNAME` | Optional: der Benutzername für HTTP Basic. Voreinstellung `x-access-token`, was GitHub, GitLab und Azure DevOps mit einem Zugriffstoken akzeptieren |
   | `C4V_MIRROR_CA_FILE` | Optional: der Pfad im Container einer PEM-Datei mit der CA, die das Zertifikat des Git-Hosts signiert hat (eine Unternehmens-CA; nehmen Sie ihre Zwischen-CAs mit auf). Ohne sie prüfen die öffentlichen CAs des Images (`ca-certificates`) den Host |
   | `C4V_MIRROR_PROXY` | Optional: der ausgehende HTTP-Proxy, über den der Server den Git-Host erreicht, `http://[user[:password]@]host[:port]`, z. B. `http://proxy.example.com:3128` ([unten](#über-einen-ausgehenden-proxy)) |

3. Starten Sie mit `docker compose up -d` neu. Der Server pusht beim Start; prüfen Sie das Ergebnis
   unter Administration → „Spiegelung“ ([unten](#prüfen-administration--spiegelung)).

Eine URL ohne Token oder ein Token ohne URL ist kein Fehler: Die Spiegelung bleibt aus, und der
Server protokolliert beim Start die fehlende Variable. Eine URL mit einem anderen Schema oder mit
Benutzerangaben, beide Token-Variablen gesetzt, eine unlesbare Token- oder CA-Datei, eine CA-Datei
ohne PEM-Zertifikat oder ein Proxy, der keine `http://`-URL ist, halten den Server mit einem
Konfigurationsfehler an, der die Variable nennt, nie ihren Wert. Die Token-Datei wird beim Start
gelesen: Starten Sie nach einer Änderung der URL, des Tokens, seiner Datei oder des Proxys mit
`docker compose up -d` neu. TLS wird immer geprüft; es gibt keine Einstellung, das abzuschalten.
Weiterleitungen werden nicht verfolgt. Um die Spiegelung auszuschalten, entfernen Sie die URL und
starten neu; das Repository der Spiegelung behält, was es hat.

#### Über einen ausgehenden Proxy

Erreicht der Server den Git-Host nur über den HTTP-Proxy Ihres Unternehmens, setzen Sie
`C4V_MIRROR_PROXY` ([ADR-0031](../../adr/0031-push-mirror.md#update-2026-11-14-outbound-http-proxy)):

- **Das Format** ist `http://host:port`, oder `http://user:password@host:port` für einen Proxy, der
  eine Anmeldung verlangt. Kodieren Sie Sonderzeichen in Benutzername und Passwort mit
  Prozentkodierung (`@` als `%40`, `:` als `%3A`, `/` als `%2F`). Kein Pfad, keine Query und kein
  Fragment; nur `http://`, kein Proxy, der über https oder SOCKS angesprochen wird.
- **Nur diese Variable zählt.** `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY` und `NO_PROXY` werden für
  die Spiegelung nie verwendet, auch wenn der Container sie hat (Docker setzt sie aus den
  Proxy-Einstellungen seines Clients, `~/.docker/config.json`). Ohne `C4V_MIRROR_PROXY` geht der
  Push direkt.
- **TLS bleibt Ende zu Ende.** Git bittet den Proxy um einen Tunnel zum Git-Host (`CONNECT`) und
  spricht https durch ihn hindurch: Der Proxy sieht den Hostnamen, nicht das Token oder das
  Repository. Ein Proxy, der TLS aufbricht (TLS-Inspektion), legt sein eigenes Zertifikat vor und
  sieht das Token und die Landkarte: Nehmen Sie den Git-Host von der Inspektion aus oder legen Sie,
  wenn Ihre Richtlinie es verlangt, die CA dieses Zertifikats in `C4V_MIRROR_CA_FILE`.
- **Die Proxy-URL ist ein Geheimnis**, wenn sie ein Passwort enthält: Sie wird nirgends in der App
  gezeigt (die Statusseite nennt weder den Proxy noch seine Anmeldung), nirgends protokolliert (die
  Startzeile `mirror on` sagt nur, ob ein Proxy gesetzt ist) und nirgends im Protokoll
  festgehalten, und die Fehlermeldungen von Git verlieren sie, bevor sie das Log oder die
  Statusseite erreichen. Bewahren Sie sie in `.env` auf, lesbar nur für die, die die Installation
  betreiben.
- **Wenn es fehlschlägt:** Ein Proxy, der die Anmeldung ablehnt, antwortet mit 407, und die
  Statusseite zeigt die Meldung von Git, z. B. `CONNECT tunnel failed, response 407`. Prüfen Sie
  Benutzernamen, Passwort und dessen Prozentkodierung.

**Das Token, je Host.** Geben Sie ihm nur Schreibzugriff auf das Repository der Spiegelung:

- **GitHub:** ein Fine-grained Personal Access Token für dieses eine Repository, mit der
  Berechtigung *Contents: Read and write*. (Ein Installationstoken einer GitHub App läuft nach
  einer Stunde ab, und das Token wird nur beim Start gelesen, es funktioniert hier also nicht.)
- **GitLab:** ein Project Access Token des Projekts der Spiegelung mit dem Scope
  `write_repository` und mindestens der Rolle Developer (Maintainer, wenn `main` geschützt ist).
- **Azure DevOps:** ein Personal Access Token mit *Code (Read & write)* für die Organisation; geben
  Sie seinem Benutzer Contribute und Force push nur auf dem Repository der Spiegelung.

Ein Token mit Ablaufdatum braucht vor seinem Ablauf ein neues Token und einen Neustart; sonst
schlägt die Spiegelung ab diesem Tag fehl.

**Das Token als Docker-Secret.** Halten Sie das Token aus `.env` heraus, mit `compose.override.yaml`
neben `compose.yaml`, der einen Override-Datei Ihrer Installation, die Compose automatisch liest
(gibt es sie schon, ergänzen Sie diese Zeilen darin; die Token-Datei muss für den Benutzer `node`
des Images lesbar sein):

```yaml
services:
  c4visual:
    secrets:
      - mirror_token
    volumes:
      - /etc/c4visual/company-ca.pem:/etc/c4visual/company-ca.pem:ro   # only for a company CA
secrets:
  mirror_token:
    file: /absolute/private/path/mirror-token
```

Setzen Sie `C4V_MIRROR_TOKEN_FILE=/run/secrets/mirror_token` (und, für eine Unternehmens-CA,
`C4V_MIRROR_CA_FILE=/etc/c4visual/company-ca.pem`) in `.env`, lassen Sie `C4V_MIRROR_TOKEN` leer und
starten Sie mit `docker compose up -d`. Die CA-Datei liegt außerhalb des Checkouts
([Hinter einem TLS-prüfenden Proxy](install.md#hinter-einem-tls-prüfenden-proxy); lassen Sie ihre
Zeile hier weg, wenn der Override sie schon einbindet). Starten Sie nicht stattdessen mit Optionen
`-f`: Sie schalten das Lesen von `compose.override.yaml` ab, und ein späteres
`docker compose up -d` (eine [Aktualisierung](upgrade.md)) startete ohne die
Token-Datei, sodass der Server den Start verweigert.

### Prüfen: Administration → „Spiegelung“

Die Seite Administration → „Spiegelung“ (`/admin/mirror`) ist für Admins, aus einer
Anmeldesitzung (API-Tokens erhalten 403). Sie zeigt:

- ob die Spiegelung eingerichtet ist, und wenn nicht, welche Variablen noch zu setzen sind („Die
  Spiegelung ist aus.“);
- „Ziel“ (die URL), „Token“ (gesetzt oder fehlend, nie das Token), „Zustand“ („Aus“, „Läuft …“,
  „Aktuell“, „Noch nichts zu spiegeln“ oder „Fehlgeschlagen“), „Letzter Versuch“ und „Letzter
  Erfolg“. „Noch nichts zu spiegeln“ heißt, dass das Repository noch leer ist: Das Ziel wurde noch
  nicht angesprochen, eine vertippte Adresse oder ein falsches Token zeigt sich also erst mit dem
  ersten Push;
- während sie fehlschlägt: seit wann, und den letzten Fehler mit der bereinigten Meldung von Git;
- „Gespiegelte Refs“: die Refs und Commits des letzten erfolgreichen Pushs.

„Jetzt spiegeln“ pusht sofort (es beendet auch eine Wartezeit nach Fehlschlägen) und wird im
Protokoll festgehalten (Art „Spiegelung“: wer und wann, keine URL, kein Token und kein Fehlertext).
Die Seite kann weder die URL noch das Token ändern. Der Zustand liegt im Speicher des Servers: Ein
Neustart vergisst ihn, die Seite zeigt „Läuft …“, bis der Push beim Start endet, und die Warnungen
im Log bewahren die Geschichte einer fehlschlagenden Spiegelung.
