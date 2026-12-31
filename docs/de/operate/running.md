# C4visual betreiben

<p class="lead">C4visual im Alltag betreiben: Logs, Zustand, Kompilieren und Härtung, API-Tokens, MCP-Clients, das Protokoll und Anfragen zu personenbezogenen Daten.</p>

Installation und Upgrades stehen unter [C4visual installieren](install.md),
Sicherungen unter [Sichern und wiederherstellen](backup.md), der Git-Zugriff und die
Push-Spiegelung unter [Git-Zugriff, VS Code und die Push-Spiegelung](git-and-mirror.md),
Anmeldung, Rollen und ausscheidende Personen unter [Anmeldung und Rollen](sign-in.md).

Beschriftungen der Oberfläche stehen in `„…“`, so wie die deutsche Oberfläche sie zeigt.

## Betrieb

### Logs

- `docker compose logs -f c4visual` zeigt das Log des Servers, ein JSON-Objekt je Zeile (pino). Die
  Stufe kommt aus `C4V_LOG_LEVEL` (`fatal`, `error`, `warn`, `info` (die Voreinstellung), `debug`,
  `trace` oder `silent`).
- Die Logs enthalten Benutzer-IDs, nie Namen, Passwörter, Tokens oder Modellinhalte. Die
  `remoteAddress` jeder Anfrage ist die verbindende Adresse: hinter dem Reverse Proxy die des
  Proxys, es sei denn, `C4V_TRUST_PROXY` nennt ihn ([Reverse Proxy](reverse-proxy.md)).
- Ein [Hinweis eines Lesers](#in-einem-hinweis-eines-lesers) hinterlässt keine Zeile für seine Anfrage. Ein abgelehnter oder
  fehlgeschlagener steht als `refused` mit Route und Status im Log, ohne Person und Adresse.
- Eine Warnung wert sind: `audit record failed` (error: ein Protokolleintrag konnte nicht
  gespeichert werden, die Änderung, die er festhält, bleibt bestehen), `mirror push failed` (warn:
  siehe [Push-Spiegelung](git-and-mirror.md#push-spiegelung)),
  `health check: database unavailable` und `database unavailable` (error: die Datenbank hat nicht
  geantwortet, siehe [Zustand](#zustand); ein Client, der seine Verbindung mitten in einer Anfrage
  schließt, löst diesen Eintrag nicht aus), `git failed` (error: ein Git-Befehl ist
  fehlgeschlagen; die Meldung nennt die Ursache, z. B. eine volle Festplatte oder eine
  Sperrdatei), `repository maintenance failed` (warn, siehe
  [Pflege des Repositorys](#pflege-des-repositorys)) und `compile cache: prune failed` (warn).
- Einen Blick wert, wenn sie sich wiederholen (alle error; kein Text geht verloren): `document approvals not recorded` (wird bis zu viermal erneut versucht), `document
  approvals: some documents not recorded` und `document approvals: sweep failed` (ein von der Abteilung freigegebener Text kann als
  „Übernommen“ erscheinen, bis ein Key-User „Gilt weiterhin“ wählt); `pushed merges not recorded` (bei den Fassungen eines Dokuments
  kann stehen, dass die Liste unvollständig sein kann); `document search: sweep failed` und `document search: texts not
  indexed` (die nächste Suche dauert länger); `document search: text not searchable` (diesen einen Text findet die Suche nur an seinem
  Namen); `reader reports: upkeep failed` (geschlossene Hinweise bleiben länger als 90 Tage); `reader reports not moved` (Hinweise eines
  beendeten Szenarios oder Vorschlags ziehen beim nächsten Ansehen um); `word imports: prune failed` (Word-Dateien bleiben länger als einen Tag).
- Zu den [Wissensquellen](../model/knowledge-sources.md): `knowledge search: index not brought up to date` (error: neue Seiten können in der
  Suche fehlen); `knowledge: update not begun` und `knowledge: looking for updates failed` (error: ein Wiki wird nicht erneut gelesen);
  `knowledge: tidying up failed` (error: Gelöschtes bleibt länger in der Datenbank); `knowledge job failed` (warn, mit dem `reason`);
  `the knowledge container is of another version …` (warn: beide aktualisieren); `somebody asks for jobs of the knowledge container with a
  wrong credential …` (warn). Der Container hat ein eigenes Log: `docker compose logs knowledge`
  ([Wenn es nicht klappt](knowledge-container.md#wenn-es-nicht-klappt)).
- Ein Start, der fehlschlägt, schreibt `startup failed` (fatal), und der Container startet neu.
  Für die üblichen Ursachen bei der Datenbank sagt die Zeile in einfachen Worten, was nicht
  stimmt: ein abgelehntes Passwort (in `.env` geändert, nachdem das Datenbank-Volume angelegt
  wurde), eine Datenbank, die es nicht gibt, ein Host, der nicht erreichbar ist, nicht innerhalb
  von 5 Sekunden antwortet (eine Firewall, die die Verbindung verwirft) oder sich nicht auflösen
  lässt. Ein Datenbankfehler im Log trägt seinen Code als `err.code` (einen PostgreSQL-SQLSTATE oder
  den Fehler der Verbindung wie `ECONNREFUSED`; `ETIMEDOUT` steht auch für die eigene
  Verbindungs-Zeitgrenze des Servers von 5 Sekunden).
- Anmeldeversuche beim lokalen Admin: `local login failed` (warn, ein falscher Benutzername oder ein
  falsches Passwort) und `local login throttled` (warn: ein Versuch, den die Begrenzung abgelehnt
  hat, `reason` `limited` für die Fehlversuche der Adresse oder `busy` für zu viele gleichzeitig),
  beide mit der `clientAddress`. Viele davon von einer Adresse bedeuten, dass jemand rät
  ([Der lokale Admin](sign-in.md#der-lokale-administrator)). `cross-origin request refused`
  (warn) ist eine Änderung, die von einer Seite eines anderen Ursprungs gesendet wurde, mit diesem
  Ursprung ([Reverse Proxy](reverse-proxy.md)).
- Eine Antwort, die länger als eine Sekunde gedauert hat, wird auf der Stufe info als
  `slow request` protokolliert, mit dem, worauf sie gewartet hat: `eventLoopLagMs` (der Server war
  beschäftigt), `poolWaitMs` (alle 10 Datenbankverbindungen waren belegt; `poolUsedUp` nennt dann
  die Routen, die sie hielten), `poolHeldMs` (die Zeit, die sie Datenbankverbindungen hielt: ihre
  Abfragen, das Warten auf eine Sperre oder Arbeit innerhalb einer offenen Transaktion) und
  `childProcesses` (Git). Eine Anfrage, deren Client aufgegeben hat (die Verbindung vor der Antwort
  geschlossen hat), wird mit `aborted: true` und `statusCode: null` protokolliert, sobald sie eine
  Sekunde gelaufen ist, mit den bis dahin gesammelten Werten. Protokolliert wird nur das Muster der
  Route, nie die IDs im Pfad oder der Inhalt der Anfrage. Ereignisströme (das Interview) bleiben
  außen vor.

Compose gibt **jedem Dienst** Dockers Logging-Treiber `local`: automatische Rotation und
Kompression, in der Voreinstellung fünf Dateien zu 20 MB je Container. Verwenden Sie
`docker compose logs`, nicht die internen Logdateien des Daemons
([Docker local driver](https://docs.docker.com/engine/logging/drivers/local/)). Legen Sie
bestehende Container neu an, nachdem Sie die Logging-Einstellungen geändert haben. Optionale
Budgets für Speicher und PIDs je Dienst sind neben [Dimensionierung](install.md#dimensionierung)
beschrieben; sie müssen zu Ihrem Modell und Ihren Workern passen.

### Support-Datei

Wer Ihnen von außen bei einem Fehler hilft, braucht die Version, was geht und was nicht, und die letzten Fehler. Das Log ist dafür nicht gemacht: Es enthält Benutzer-IDs, Adressen und was jemand
geöffnet hat. Die **Support-Datei** enthält nichts davon. Sie besteht aus Zahlen, Zeiten und festen Wörtern: Versionen, der Zustand von Datenbank und Repository, was eingerichtet ist (die Namen der
Variablen, nie ein Wert), der Zustand der Teile und jede Warnung und jeder Fehler einmal, mit Anzahl und Zeit.

**Was nicht darin steht:** Namen, Adressen, Texte und Dateien des Unternehmens, Passwörter und Schlüssel, Elemente und Szenarien und der Wortlaut von Fehlern, die nicht von C4visual selbst
stammen. **Was sie verrät:** welche Teile von C4visual Sie nutzen, wie groß Festplatte und Speicher sind, wie viele E-Mails und Lesevorgänge für Wissensquellen warten und wann etwas fehlgeschlagen ist. Lesen Sie sie, bevor Sie sie weitergeben. Von selbst wird sie nirgendwohin gesendet.

**In der App:** „Administration“ · „Support-Datei“ stellt sie zusammen, zeigt sie ganz und lässt Sie sie herunterladen oder kopieren. Die Seite sehen nur Admins. Die Warnungen und Fehler reichen bis zum letzten Start des Servers zurück.
Eine Zeile im Log des Servers sagt, wer eine zusammengestellt hat, außer `C4V_LOG_LEVEL` lässt die Stufe `info` weg.

**Auf dem Server**, auch wenn C4visual nicht startet: Dieser Befehl schreibt sie und ändert nichts. Ohne seine Datenbank kann sich niemand anmelden, dann hilft also nur der Befehl.

```sh
docker compose logs --no-log-prefix --no-color c4visual | docker compose run --rm --no-deps -T c4visual node support.mjs --log > support.txt
```

- **Das Log** ist das, das Docker für diesen Container aufbewahrt, über Neustarts hinweg. Ein neu angelegter Container, etwa nach einer Änderung in `.env`, beginnt mit einem leeren.
- **Datenbank und Repository** werden in diesem Moment geprüft, von einem zweiten Container mit denselben Einstellungen. Sind die Einstellungen falsch, nennt die Datei die Variablen.
- **`support.txt` bleibt leer,** wenn ein Wert fehlt, ohne den Compose gar nichts startet: ein Passwort, das Sitzungsgeheimnis oder die Adresse. Seine eigene Meldung nennt dann die Variable. Setzen Sie sie in `.env` und führen Sie den Befehl noch einmal aus.
- **Was nur der laufende Server weiß,** fehlt: der Zustand von Wissens-Container, E-Mail, Spiegelung und KI-Assistent.
- **`not listed`** steht für eine Meldung oder einen Code, den die Datei nicht kennt. Die Zeile des Logs mit derselben Zeit hat ihn.
- **Auf einem [Schnellstart](../getting-started/quick-start.md)** schreiben Sie an beiden Stellen `docker compose -f compose.quickstart.yaml`. Eine `compose.quickstart.yaml` von 0.6.6 oder älter ersetzen Sie vorher durch die neue.
- **In PowerShell** gilt dieselbe Zeile. Unter [Kubernetes](kubernetes.md#auf-kubernetes-betreiben) sieht sie anders aus.
- Ohne `--log` liest er kein Log, und der erste Befehl und das `|` können entfallen.

### Zustand

- `GET /api/v1/health` braucht keine Anmeldung. Es antwortet 200 mit `{"status":"ok", …}`, wenn
  der Server, die Datenbank und das beschreibbare Repository antworten, sonst 503. Sein Feld
  `repository` ist bei Erfolg `{ "status": "ok", "writable": true }`; Pfade oder Modellinhalte
  werden nicht öffentlich. Richten Sie Ihr Monitoring darauf aus:

  ```sh
  curl -fsS https://c4visual.example.com/api/v1/health
  ```

- Der Healthcheck des Images ruft es alle 30 Sekunden auf, sodass `docker compose ps` den
  Container als `healthy` oder `unhealthy` zeigt.
- Eine Datenbank, die hängt (eine volle Festplatte auf ihrem Volume, eine Sperre, eine
  eingefrorene VM), lässt keine Anfragen hängen: Der Health-Check wartet 4 Sekunden auf sie, eine
  neue Datenbankverbindung 5 Sekunden, eine Anweisung 30 Sekunden. Eine Anfrage, die auf eine
  Datenbank trifft, die nicht antwortet oder nicht läuft, erhält 503 `service_unavailable` mit
  `dependency: database` (erneut versuchen), und im Log steht `database unavailable`.
- Die Prüfungen von Datenbank und Repository laufen gleichzeitig, mit je 4 Sekunden Frist
  (innerhalb des Prüfbudgets von 5 Sekunden, das Docker gibt). Git muss für das vorhandene
  Bare-Repository antworten, und das Dienstkonto braucht Lese-, Schreib- und Suchrechte auf dessen
  Wurzel und die Verzeichnisse `objects` und `refs`. Ein schreibgeschützter Mount oder ein
  verlorenes Verzeichnis ergibt 503 `Repository unavailable`, mit
  `health check: repository unavailable` im Log. Die Prüfung legt keine Dateien, Sperren oder Refs
  an; gleichzeitige Aufrufer teilen sich eine laufende Git-Prüfung, auch eine, die nach der
  HTTP-Frist noch nicht abgeschlossen ist. Die Rechteprüfungen laufen bei jedem Aufruf; Git läuft
  erst 15 Sekunden nach seiner letzten bestandenen Prüfung wieder, sodass Aufrufe in Folge, die
  keine Anmeldung brauchen, nicht jeweils einen Git-Prozess starten. Geprüft werden Bereitschaft
  und Zugriff, nicht freier Speicher, die Rechte jedes verschachtelten Objekts, die Konsistenz von
  Sicherungen oder eine Garantie, dass ein späteres Speichern gelingt.
- Sein Teil `compilePool` zählt die Compile-Worker und ihre Warteschlange (beschäftigte Worker,
  wartende Arbeit, Fehler, Zeitüberschreitungen, `crashes`, Warte- und Laufzeiten seit dem Start);
  er enthält keine Modellinhalte, Pfade oder Namen. Beschäftigte Worker machen den Server nie
  ungesund.
- Über den optionalen [Wissens-Container](knowledge-container.md) sagt er nichts; ohne ihn arbeitet der Server weiter. Der Container hat eine eigene
  Zustandsprüfung (`docker compose ps`), und Administration · „Wissens-Container“ zeigt, ob er verbunden ist.
- Sind die Compile-Worker überlastet, antwortet eine Anfrage 503 `service_unavailable` mit
  `dependency: compile_pool`, einem Grund und der Angabe, ob ein neuer Versuch gefahrlos ist. Ein
  Kompiliervorgang wartet höchstens 30 Sekunden auf einen Worker und läuft höchstens 60. Ansichten
  und Speichervorgänge haben Vorrang vor den wartenden Entwürfen des Interview-Assistenten; bei
  mehr als einem Worker nehmen Interviews nie den letzten, und ebenso wenig die Kompiliervorgänge
  einer einzelnen Person: Deren weitere warten, bis einer ihrer eigenen fertig ist, sodass große
  oder fehlerhafte Uploads einer Person nicht alle anderen aufhalten.

### Pflege des Repositorys

- Der Server packt das Unternehmens-Repository selbst: etwa eine Minute nach jedem Start und dann
  stündlich führt er `git gc --auto` aus, das nichts tut, bis sich genug lose Objekte angesammelt
  haben (etwa 6700; jedes Speichern fügt einige hinzu), und sie dann packt. Ein Lauf, der gepackt
  hat, schreibt `repository packed` (info) mit seiner Dauer. Nichts, was jünger ist als die zwei
  Wochen von Git, wird gelöscht, und Speichervorgänge laufen währenddessen weiter. Ohne diese
  Pflege würde nur ein `git push` das Repository packen, und eine Installation, die nur über die
  Web-App genutzt wird, würde auf ein Vielfaches der gepackten Größe wachsen und langsamer werden.
- Um es von Hand vollständig zu packen, z. B. vor einer Sicherung: Stoppen Sie die App, führen Sie
  `docker compose run --rm --no-deps -T c4visual git -C /data/repo gc` aus und starten Sie sie
  wieder (das [Sicherungsfenster](backup.md#eine-sicherung-erstellen) enthält das Stoppen und das
  Starten).
- Beim Start löscht der Server Sperrdateien, die ein abgebrochener Git-Prozess im Repository
  hinterlassen hat (`refs/…/*.lock`, `packed-refs.lock`: ein Stromausfall oder ein Abbruch wegen
  Speichermangels mitten in einem Speichervorgang), und protokolliert jede auf der Stufe warn
  (`removed a git lock file …`). Solange eine solche Datei besteht, antworten Speichervorgänge auf
  diesen Zweig mit 503 `Repository unavailable`, und das Log nennt die Datei (`git failed`); ein
  Neustart der App beseitigt sie.

### Kompilieren

Der Server kompiliert einen Arbeitsbereich einmal je Commit (das Ergebnis wird zwischengespeichert)
in Worker-Threads, sodass ein langer Kompiliervorgang nie andere Anfragen aufhält, auch nicht den
Health-Check.

- `C4V_COMPILE_WORKERS` (1-32) legt fest, wie viele Kompiliervorgänge gleichzeitig laufen; in der
  Voreinstellung einer je CPU des Containers minus eins (eine `cpus:`-Begrenzung zählt), höchstens 4.
  Jeder Worker startet mit dem ersten Kompiliervorgang, der ihn braucht, und hält einen Compiler im
  Speicher; senken Sie die Zahl also auf einem Host mit knappem Speicher.
- `C4V_COMPILE_WORKER_MEMORY_MB` (64-65536, Voreinstellung keine) begrenzt den Heap jedes Workers.
  Ein Kompiliervorgang, der mehr braucht, schlägt fehl (die Anfrage antwortet mit einem Fehler),
  sein Worker hält an, und der nächste Kompiliervorgang startet einen neuen; der Server selbst
  läuft weiter. Halten Sie die Zahl der Worker mal die Grenze unter dem Speicher des Containers.
  Image und `compose.yaml` setzen keine `NODE_OPTIONS`; setzen Sie dort selbst
  `--max-old-space-size`, wendet Node diese Größe auch auf die Worker an, anstelle dieser Grenze.
- Ein Worker, der von selbst anhält (er hat sich beendet, außerhalb eines Kompiliervorgangs einen
  Fehler geworfen oder keinen Speicher mehr gehabt), lässt nur den Kompiliervorgang fehlschlagen,
  den er ausführte, und wird ersetzt. Das Log zeigt ihn auf der Stufe `warn`, als
  `compile worker ran out of memory` oder `compile worker stopped unexpectedly`, mit `exitCode`,
  `errorCode` (`ERR_WORKER_OUT_OF_MEMORY`), `task` (`interactive` oder `interview`) und
  `memoryLimitMb`; `compilePool.crashes` im Health-Check zählt sie seit dem Start. Mehrere
  Speichermangel-Warnungen in Folge bedeuten, dass ein Arbeitsbereich mehr Speicher je Worker
  braucht: Erhöhen Sie die Grenze oder senken Sie `C4V_COMPILE_WORKERS`.
- Die zwischengespeicherten Ergebnisse (eine Zeile je kompiliertem Commit in PostgreSQL, Megabytes
  für ein großes Modell) werden beim Start und stündlich bereinigt: Die `C4V_COMPILE_CACHE_KEEP`
  (Voreinstellung 100) neuesten Zeilen und die Zeilen, die innerhalb von
  `C4V_COMPILE_CACHE_MAX_AGE_DAYS` (Voreinstellung 7; 0 = keine Altersregel) geöffnet wurden,
  bleiben, sodass ein alter Commit, der noch geöffnet wird, etwa über einen Link, seine Zeile
  behält; ebenso die Ergebnisse der Commits, auf die Zweige und Tags zeigen. Ein bereinigter Commit
  wird erneut kompiliert, wenn ihn jemand öffnet.

### Härtung

- **In `compose.yaml`:** Benutzer ohne Root-Rechte, schreibgeschütztes Root-Dateisystem (nur
  `/data/repo` und ein `/tmp`-tmpfs sind beschreibbar), alle Capabilities entzogen,
  `no-new-privileges`, der Port an `127.0.0.1` gebunden, PostgreSQL gar nicht veröffentlicht.
- **Das `/tmp`-tmpfs:** `/tmp` hält die Dateien eines Commits, während Git sie schreibt (ein Upload
  committet bis zu `C4V_UPLOAD_MAX_MB`), und den Hook-Socket jedes Pushs: Behalten Sie das tmpfs,
  und eine Größenbegrenzung darauf (`/tmp:size=…`) muss mindestens `C4V_UPLOAD_MAX_MB` betragen,
  sonst schlagen Commits fehl. Eine Wiederherstellung schreibt das ganze Repository-Bundle nach
  `/tmp` (`cat > /tmp/repo.bundle` unter
  [Wiederherstellen](backup.md#wiederherstellen)), daher muss die Grenze auch das Bundle
  fassen, das `BUNDLE` nennt (`c4visual-repo-<date>.bundle`), oder Sie heben sie für die
  Wiederherstellung in `compose.yaml` auf.

## API-Tokens

MCP-Clients und Git melden sich mit einem API-Token statt mit einer Anmeldesitzung an
([ADR-0024](../../adr/0024-api-tokens-and-git-access.md)). Jede Person mit einer Rolle legt ihre
eigenen Tokens in der App an; Admins sehen jedes Token und widerrufen jedes davon.

### Ein Token anlegen

1. Öffnen Sie das Kontomenü (Ihre Initialen, oben rechts) → „API-Tokens“. Die Seite listet Ihre
   Tokens mit „Name“, „Berechtigungen“, „Angelegt“, „Läuft ab“ und „Zuletzt genutzt“.
2. „Token anlegen“ fragt nach:
   - **„Name“:** wofür das Token ist, z. B. `Claude Code laptop` oder `CI pipeline`;
   - **„Gültig“:** 30, 90 (die Voreinstellung) oder 365 Tage, oder „Andere“ für 1 bis 365 Tage;
   - **„Berechtigungen“**, soweit Ihre Rolle es erlaubt: „Lesen“ (die Voreinstellung) liest das
     Modell, die Diagnosen und die Vorschläge, über die Lese-Werkzeuge von MCP und, für Experten
     und Admins, `git clone`; „Vorschlagen“ (ab Key-User) legt Änderungsvorschläge an, ergänzt sie,
     zieht sie zurück und kommentiert sie, über MCP und, für Experten und Admins, durch einen Push
     auf `proposal/*`; „Ändern“ (Experten und Admins) speichert direkt auf `main` und in Szenarien,
     legt Szenarien und Snapshots an, übernimmt oder lehnt Vorschläge ab und pusht `main` und
     `scenario/*` mit Git. Der Dialog warnt, dass ein Token mit „Ändern“ `main` ohne Prüfung
     ändert; legen Sie eines nur dort an, wo das nötig ist. Über dem Text eines Dokuments, den jemand
     mit einem Token über die API speichert oder übernimmt, steht „Übernommen von …“, nie „Freigegeben
     von …“, gleich wem das Token gehört. Ein Git-Push zählt als Wort der Person, die pusht.
3. „Token angelegt“ zeigt das Token **einmal**, mit dem, was einzufügen ist: dem Befehl für Claude
   Code, der URL und dem Header für andere MCP-Clients und, für Experten und Admins, den
   Git-Zeilen. C4visual speichert nur einen Hash des Tokens und kann es nicht erneut zeigen: Ein
   verlorenes Token wird widerrufen und ersetzt.

Ein Token tut nie mehr, als seine Berechtigungen und die aktuelle Rolle seines Eigentümers
erlauben: Das Entfernen einer Rolle oder einer Rollen-Zuordnung wirkt ab der nächsten Anfrage des
Tokens. Tokens aus der Zeit vor den Berechtigungen (von Experten und Admins angelegt) behalten nach
dem Upgrade alle drei Berechtigungen; ersetzen Sie sie durch engere, wo ein Client nur liest.

Auf derselben Seite fragt „Widerrufen“ zuerst nach; Clients, die das Token verwenden, werden ab
ihrer nächsten Anfrage abgewiesen. Ein Token, das innerhalb von 14 Tagen abläuft, trägt „läuft
bald ab“; ein abgelaufenes steht als „abgelaufen“ mit „Entfernen“ in der Liste, bis Sie es
entfernen oder der Server es 90 Tage nach seinem Ablauf löscht ([Lebensdauer](#lebensdauer)).

### Alle Tokens: Administration → „API-Tokens“

Der Reiter Administration → „API-Tokens“ (Seite „API-Tokens (alle)“, `/admin/api-tokens`) listet
die Tokens aller Benutzer, Ihre eigenen eingeschlossen: „Person“ mit der letzten Anmeldung des
Eigentümers, dann Name, Berechtigungen, Anlage, Ablauf und letzte Nutzung. „Nach Person oder Name
filtern“ grenzt die Liste ein.

- „Widerrufen“ an einem Token fragt zuerst nach und wird im Protokoll festgehalten.
- „Alle Tokens widerrufen“ unter einer Person mit zwei oder mehr Tokens widerruft sie alle auf
  einmal, auch die abgelaufenen, jeden Widerruf im Protokoll. Verwenden Sie es, wenn jemand
  ausscheidet ([Ausscheidende Personen](sign-in.md#austritte-offboarding)).
- „Entfernen“ löscht ein abgelaufenes Token ohne Rückfrage: Es schneidet keinen Client ab.

### Lebensdauer

- Ein Token behält den Ablauf, den sein Eigentümer gewählt hat (1 bis 365 Tage, Voreinstellung 90),
  und antwortet danach mit 401.
- 90 Tage nach seinem Ablauf löscht der Server das Token, beim Start und täglich (`expired API
  tokens pruned` im Log mit der Anzahl). Bis dahin sehen der Eigentümer und die Admins es als
  „abgelaufen“. Eine abgelaufene MCP-Verbindung verschwindet meist früher: Die nächste Freigabe
  einer MCP-Anmeldung oder die nächste Registrierung entfernt abgelaufene Verbindungen
  ([ADR-0034](../../adr/0034-mcp-oauth.md)); die 90 Tage sind ihr spätester Termin.
- Es gibt **keine Pause bei Inaktivität**: Ein Token funktioniert weiter, auch wenn sich sein
  Eigentümer nicht anmeldet.
- **Gruppen gelten bis zum Widerruf.** Wer aus dem Identity Provider entfernt wurde, behält auf
  seinen Tokens die Gruppen seiner letzten Anmeldung, bis ein Token abläuft oder Sie es
  widerrufen. Widerrufen Sie die Tokens von Personen, die ausscheiden.
- Kann sich eine Person mit der aktuellen Konfiguration nicht mehr anmelden (der lokale Admin
  entfernt oder umbenannt, der OIDC-Aussteller geändert), widerruft der Server beim Start ihre
  Tokens, jeden Widerruf im Protokoll. Eine Anmeldemethode, die zurückkommt, stellt keines davon
  wieder her.

## MCP-Clients

MCP-Clients (Claude Code, andere KI-Assistenten) lesen die Architektur und schlagen Änderungen vor,
über `<C4V_PUBLIC_URL>/mcp`, mit MCPs Streamable HTTP, mit einem API-Token im Header
`Authorization: Bearer <token>`. Die Einrichtung eines Clients (Claude Code, VS Code, eine Brücke
für andere Clients), die Werkzeuge und ihre Fehler stehen im Leitfaden zu den
Experten-Werkzeugen unter [MCP-Clients](../model/expert-tools.md#5-mcp-clients). „Token angelegt“
zeigt die URL, den Header und den Befehl für Claude Code:

```sh
claude mcp add --transport http c4visual https://c4visual.example.com/mcp --header "Authorization: Bearer c4v_…"
```

- **Berechtigungen:** Jeder MCP-Aufruf braucht „Lesen“, ein Token für `propose_change` oder
  `comment_on_proposal` hat also „Lesen“ und „Vorschlagen“.
- **OAuth:** Clients, die sich mit OAuth anmelden (Claude Desktop, claude.ai, Claude Code, VS Code),
  brauchen kein Token: Die [MCP-Anmeldung](install.md#mcp-anmeldung) verbindet sie über
  die Unternehmensanmeldung. Ihre Verbindungen stehen in den Token-Listen als
  `<client name> (OAuth)` und werden dort widerrufen.
- **Sprache:** Die Antworten sind deutsch, es sei denn, der Client fragt nach Englisch (`?lang=en`
  an der URL oder `Accept-Language`).
- **`C4V_PUBLIC_URL`** muss die Adresse sein, unter der die Leute die App öffnen: `propose_change`
  antwortet mit dem Prüflink des Vorschlags unter dieser Adresse, und eine Anfrage, deren
  `Origin`-Header eine andere Adresse nennt, wird abgewiesen (403). Clients außerhalb eines Browsers
  senden kein `Origin`.
- Ein 401 auf `/mcp` trägt `WWW-Authenticate: Bearer realm="C4visual"` und, bei eingeschalteter
  MCP-Anmeldung, `resource_metadata="<C4V_PUBLIC_URL>/.well-known/oauth-protected-resource/mcp"`.

Was die Werkzeuge ändern dürfen: `propose_change` ändert nie `main` oder ein Szenario. Es legt einen
Änderungsvorschlag an (Herkunft „MCP“) innerhalb der Abteilungen des Aufrufers (Experten und Admins:
jede Datei), wird abgewiesen, wenn er Fehler hinzufügt, und antwortet mit der Prüf-URL des
Vorschlags. Clients übergeben `base`, den Commit, mit dem `get_file` geantwortet hat: Eine Datei, die
seitdem jemand geändert hat, wird abgewiesen (`ref_changed`), statt überschrieben zu werden, und das
Ersetzen oder Löschen einer ganzen Datei ohne `base` wird abgewiesen (`base_required`).
`list_proposals` und `get_proposal` (Berechtigung „Lesen“) zeigen Vorschläge mit ihren
Prüfkommentaren und den Dateien, die sie ändern, und `propose_change` mit `proposal` fügt dem
eigenen offenen Vorschlag des Aufrufers einen Commit hinzu, statt einen neuen zu eröffnen
(Experten und Admins: jedem offenen Vorschlag). `comment_on_proposal` (Berechtigung „Vorschlagen“)
fügt einem offenen Vorschlag den Kommentar des Aufrufers hinzu; der Kommentar des Autors
beantwortet eine Rückfrage, wie in der App. `compare_refs` (Berechtigung „Lesen“) vergleicht zwei
Refs so, wie es die Vergleichsansicht der Szenarien tut, und legt nichts an.

## Protokoll

C4visual hält fest, wer was wann über welchen Kanal geändert hat
([ADR-0021](../../adr/0021-one-write-path.md), [ADR-0024](../../adr/0024-api-tokens-and-git-access.md)),
ein Ereignis je Aktion. Der Modellinhalt selbst bleibt in Git; das Protokoll ergänzt, wer ihn über
welchen Kanal geschrieben hat. **Es werden keine IP-Adressen** gespeichert, und das Protokoll
enthält keine Dateiinhalte.

### Lesen: Administration → „Protokoll“

Der Reiter Administration → „Protokoll“ (`/admin/audit`) zeigt die Ereignisse, die neuesten zuerst,
50 auf einmal („Weitere laden“). Filtern Sie nach „Art“, „Herkunft“, „Person“, „Ref“ und
„Zeitraum“ (24 Stunden, 7 Tage, 30 Tage oder alle); „Filter zurücksetzen“ hebt die Filter auf. Der
Kopf der Seite sagt, wie lange Ereignisse aufbewahrt werden. Nur Admins lesen das Protokoll, und
nur aus einer Anmeldesitzung: API-Tokens können es nicht lesen.

### Was es festhält

Nach den Arten des Filters „Art“:

- **„Modell“ und „Vorschläge“:** jede Änderung eines Refs, gleich, wodurch: ein Commit aus dem
  Editor, dem Prozess-Editor, einem Formular, einem Upload, der Prüfung, über MCP oder einen
  Git-Push; ein Vorschlag angelegt, ergänzt, übernommen, abgelehnt oder zurückgezogen; ein
  Szenario angelegt, von `main` aktualisiert oder archiviert; ein Snapshot angelegt. Das Ereignis
  enthält den Benutzer, das API-Token, falls eines verwendet wurde, den Transportweg (REST, MCP,
  Git, Interview), die Herkunft, den Ref, die Commits davor und danach und bis zu 200 geänderte
  Pfade (mit ihrer Anzahl). Außerdem jedes Schwärzen von Titel, Beschreibung oder
  Ablehnungsbegründung eines geschlossenen Vorschlags (der Admin, der Vorschlag, die Felder und
  sein Status, nie der Text) und jeder Kommentar, den ein Admin an einem übernommenen, abgelehnten
  oder zurückgezogenen Vorschlag löscht (der Admin, der Vorschlag, die ID des Kommentars und sein
  Status, nie der Text; das Löschen von Kommentaren an offenen Vorschlägen wird nicht
  festgehalten). Außerdem jede Änderung von Titel oder Beschreibung eines offenen Vorschlags mit
  „Titel bearbeiten“ (wer, der Vorschlag und welcher der beiden Texte, nie ein früherer oder der
  neue Text).
- **„API-Tokens“:** jedes angelegte oder widerrufene Token, auch durch einen Admin (ein Ereignis je
  Token, wenn alle Tokens einer Person auf einmal widerrufen werden), auch durch den Server beim
  Start, wenn die Anmeldemethode des Eigentümers nicht mehr besteht.
- **„Rollen-Zuordnung“ und „Direkte Rollen“:** jede angelegte oder gelöschte Rollen-Zuordnung, jede
  vergebene oder entfernte direkte Rolle.
- **„Sitzungen“:** jede Anmeldung, mit der Person und der Angabe, ob es das Passwort des lokalen
  Admins oder Single Sign-on war; fehlgeschlagene Anmeldungen des lokalen Admins, als ein Ereignis
  je Minute mit ihrer Anzahl (der Server selbst ist der Handelnde: niemand war angemeldet; kein
  versuchter Benutzername und keine Adresse); jedes Beenden der Anmeldesitzungen einer Person durch
  einen Admin (ein Ereignis mit der Anzahl). Fehlgeschlagene Single-Sign-on-Versuche geschehen bei
  Ihrem IdP und stehen in dessen Log.
- **„Interviews“ und „Interview-KI-Einstellungen“:** ein Interview eingeladen oder abgesagt, sein
  Zugriff auf den Vorschlag widerrufen; eine Änderung der KI-Einstellungen für Interviews und jedes
  „Verbindung prüfen“ mit seiner Antwort, eine Änderung des Projektbriefings, jede KI-Bewertung
  eines Wertstroms (durch eine Person oder den Wochenplan) und jede Änderung des Bewertungsplans
  eines Wertstroms ([KI-Assistent](ai-assistant.md)).
  Außerdem jeder Entwurf eines Dokuments oder von Testfällen, den jemand von der KI angefordert hat (die Person, das Dokument oder der
  Prozess mit Schritt und der Stand; nie der Name einer Datei, der Hinweis oder ein Text), und jeder Vorschlagsentwurf, den jemand
  aus einer Idee einer Bewertung angefordert hat (die Person, der Wertstrom und der Stand; nie die Idee oder der Entwurf).
- **„Spiegelung“:** jedes „Jetzt spiegeln“ ([Push-Spiegelung](git-and-mirror.md#push-spiegelung)).
- **„E-Mail“:** jede Benachrichtigungs-Mail, die für eine Person in die Warteschlange gestellt
  wurde (ihre Art, der Vorschlag und der Empfänger, nie die Adresse oder der Text), und jede
  Testmail, die ein Admin gesendet hat
  ([E-Mail-Benachrichtigungen](email-notifications.md)).
- **„Farbprofile“:** jedes angelegte, geänderte oder gelöschte Farbprofil und jede Änderung des
  Unternehmensstandards, mit dem Namen des Profils, nie seinen Farben
  ([Farben](customization.md#farben)).
- **„Funktionen“:** jeder Bereich, den ein Admin aus- oder eingeschaltet hat, mit seinem Namen
  ([Funktionen ein oder aus](customization.md#funktionen-ein-oder-aus)).
- **„Prozessstatus“:** jede Änderung des Status eines Prozesses über die App (der Status auf der
  Prozessseite, ein Formular-Commit, ein übernommener Vorschlag): die Person und ihre Rolle, der
  Schlüssel des Prozesses (nie sein Name), alter und neuer Status, die Referenz, der Commit und
  der Kanal. Der „Statusverlauf“ auf der Prozessseite zeigt diese Änderungen allen, die den
  Prozess lesen dürfen ([ADR-0046](../../adr/0046-keyusers-commit-process-review-status.md)).
- **„Bilder“:** jedes Bild eines Dokuments oder einer Wissensquelle, das ein Admin endgültig gelöscht, aufgeräumt oder wieder erlaubt
  hat, mit dem Hash des Bildes, nie dem Bild ([In einem Bild eines Dokuments](#in-einem-bild-eines-dokuments)).
- **„Dokumente“:** jedes Mal, wenn jemand mit „Gilt weiterhin“ gesagt hat, dass der Text eines Dokuments noch stimmt, mit
  dem Schlüssel des Dokuments und der Version, nie dem Text.
- **„Lokale Konten“:** jedes lokale Konto, das ein Admin anlegt, zurücksetzt, sperrt, entsperrt
  oder löscht, mit dem Benutzernamen des Kontos
  ([Anmeldung](sign-in.md#ohne-firmen-login)).
- **„Prozesskommentare“:** jeder gelöschte Kommentar an einem Prozess oder jede gelöschte
  Antwort: die Person, die ID des Kommentars, die der Antwort und der Prozess, nie der Text
  ([Kommentare an Prozessen](../../adr/0044-comments-on-processes-are-app-data.md)).
- **„Wissensquellen“:** jede Quelle, die ein Experte angelegt, geändert, zu einem anderen System verschoben oder gelöscht hat, jede Antwort auf ihre beiden Fragen, jedes
  gestartete oder fortgesetzte Lesen einer Website, jeder neue Stand, der verwendet oder verworfen wurde, und jede endgültig entfernte Seite, mit dem Namen der Quelle und ihrem System, nie welche Seite.
- **„Hinweise von Lesern“:** jeder endgültig gelöschte Hinweis, mit der Person, die ihn gelöscht hat, und der Stelle, um die es
  ging, nie der Text; und jede Änderung von „Wo gibt es Hilfe?“. Dass jemand einen Hinweis gesendet hat, wird nicht
  festgehalten.

Ein Eintrag, der fehlschlägt, wird auf der Stufe error protokolliert (`audit record failed`), und die
Änderung, die er festhält, bleibt bestehen.

### Aufbewahrung

`C4V_AUDIT_RETENTION_DAYS` (0-3650, Voreinstellung 365; `0` bewahrt Ereignisse unbegrenzt auf).
Ältere Ereignisse werden beim Start und täglich gelöscht (`audit log pruned` im Log mit der Anzahl).
Die Ereignisse gehören zur Sicherung der Datenbank, ein wiederhergestellter Dump bringt also
Ereignisse bis zur Aufbewahrungsfrist des nächsten Starts zurück. Die Aufbewahrung berührt nicht die
Liste der Commits, die C4visual selbst geschrieben hat (`app_commits`: nur Commit-IDs, keine
Person), sodass der Vergleich von Szenarien und Snapshots ein in C4visual umbenanntes Element auch
dann noch als eine Änderung erkennt, wenn das Protokollereignis dieses Commits gelöscht ist. Ebenso
bleibt, wo ein Branch stand, bevor jemand einen mit einem Git-Programm gemachten Merge gepusht hat
(`pushed_merges`: zwei Commit-IDs, keine Person und keine Zeit); so bleibt der Verlauf eines Dokuments gleich.

### Betriebsrat

Das Protokoll hält die Aktionen namentlich bekannter Beschäftigter fest und lässt sich je Person
auswerten. In Deutschland ist es damit eine technische Einrichtung, die dazu geeignet ist, das
Verhalten oder die Leistung zu überwachen, im Sinne von **BetrVG §87 Abs. 1 Nr. 6**; sie braucht vor
ihrem Einsatz die Mitbestimmung des Betriebsrats, üblicherweise als Betriebsvereinbarung.
Vereinbaren Sie ihren Zweck (Nachvollziehbarkeit von Architekturänderungen und
Zugriffseinstellungen, keine Leistungskontrolle), wer es liest (nur Admins), die Aufbewahrung
(`C4V_AUDIT_RETENTION_DAYS`) und wie die Beschäftigten informiert werden. Die DSGVO gilt ebenfalls
(Zweck, Aufbewahrung, Information der betroffenen Personen); nehmen Sie das Protokoll in das
Verzeichnis von Verarbeitungstätigkeiten auf.

Die KI-Funktionen sind ein zweiter Punkt für den Betriebsrat: [KI in C4visual](ai-assistant.md#ki-in-c4visual) nennt jede mit dem, was gesendet und was
aufbewahrt wird und wer sie nutzen darf. Einen Punkt sollten Sie nennen: Das Gespräch eines gesendeten Interviews wird nach
seiner Frist gelöscht, aber nicht alles. Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag. Die Namen unter den Anweisungen und die Hinweise der Leser sind ein dritter
([Vor dem ersten Import](documents.md#vor-dem-ersten-import)).

Dieser Hinweis ist keine Rechtsberatung; fragen Sie
Ihre Datenschutzbeauftragte oder Ihren Datenschutzbeauftragten.

## Personenbezogene Daten

Anfragen, personenbezogene Daten zu entfernen (eine Datenschutzanfrage), betreffen Texte, die
Menschen in der App geschrieben haben. Die Architekturdateien und die Historie von Git sind eine
andere Sache (siehe unten).

### In einem Kommentar zu einem Vorschlag

- **Ein offener Vorschlag:** Auf seiner Prüfseite „Löschen“ am Kommentar, dann bestätigen
  („Kommentar löschen?“). Admins dürfen dort jeden Kommentar löschen; solche Löschungen werden nicht
  im Protokoll festgehalten.
- **Ein übernommener, abgelehnter oder zurückgezogener Vorschlag:** als Admin dasselbe „Löschen“ am
  Kommentar, dann bestätigen. Das Feld für neue Kommentare und „Bearbeiten“ bleiben dort
  ausgeblendet. Alternativ, ohne die Seite: Legen Sie ein Token mit „Lesen“ und „Vorschlagen“ an
  ([Ein Token anlegen](#ein-token-anlegen)), suchen Sie die `id` des Kommentars heraus und löschen Sie
  ihn:

  ```sh
  curl -fsS -H "Authorization: Bearer $TOKEN" \
    https://c4visual.example.com/api/v1/proposals/42/comments
  curl -fsS -X DELETE -H "Authorization: Bearer $TOKEN" \
    https://c4visual.example.com/api/v1/proposals/42/comments/<comment id>
  ```

  Andere Benutzer können Kommentare an geschlossenen Vorschlägen nicht löschen. Jede solche
  Löschung ist ein Ereignis im Protokoll (wer, welcher Vorschlag, welcher Kommentar, der Status des
  Vorschlags, nie der Text), gespeichert zusammen mit der Löschung. Kann das Ereignis nicht
  gespeichert werden, geschieht die Löschung trotzdem, und der Server protokolliert
  `audit record failed`, wie bei jedem Ereignis. Widerrufen Sie das Token, wenn Sie fertig sind.

In beiden Fällen behält der Kommentar seinen Platz im Verlauf („Dieser Kommentar wurde
gelöscht.“), sein Text wird in der Datenbank geleert, und wer ihn wann gelöscht hat, bleibt
erhalten. Datenbanksicherungen von vorher enthalten den Text noch, bis sie ausrotiert sind.

### In Titel, Beschreibung oder Ablehnungsbegründung eines Vorschlags

Öffnen Sie die Prüfseite des übernommenen, abgelehnten oder zurückgezogenen Vorschlags. Sein
abschließender Hinweis bietet „Personenbezogene Daten schwärzen:“ mit „Titel schwärzen“,
„Beschreibung schwärzen“ und „Begründung schwärzen“; jedes fragt zuerst nach und dann
„Schwärzen“. Das können nur Admins, aus einer Anmeldesitzung.

- Der Text wird in der Datenbank durch den festen Text `[redacted]` ersetzt, die Begründung auch im
  Verlauf des Vorschlags; die App zeigt stattdessen „Titel geschwärzt“ und Ähnliches. Das lässt
  sich nicht rückgängig machen.
- Offene Vorschläge werden nicht geschwärzt: Ziehen Sie sie zuerst zurück oder lehnen Sie sie ab.
- Jedes Schwärzen ist ein Ereignis im Protokoll (wer, welcher Vorschlag, welche Felder, nie der
  Text), und das Protokoll zeigt einen geschwärzten Titel nicht mehr.
- Datenbanksicherungen von vorher enthalten den Text noch, bis sie ausrotiert sind.

### In einem Bild eines Dokuments

Ein Screenshot oder ein Foto kann Namen, Adressen oder Personen zeigen. Öffnen Sie als Admin
**Administration → Bilder**, wählen Sie die Liste „Alle“ und beim Bild „Endgültig löschen“. Die Seite zeigt jedes
Bild mit den Dateien, die es nennen.

- Der Inhalt wird sofort aus der Datenbank gelöscht, überall wo das Bild genannt wird, auch in älteren
  Ständen, Szenarien und Snapshots. Ein Dokument sagt dann, dass das Bild entfernt wurde.
- Derselbe Inhalt wird danach abgewiesen, auch von einer anderen Person, bis ein Admin „Wieder erlauben“
  wählt. Das holt ihn nicht zurück.
- Jede Löschung ist ein Eintrag im Audit-Log (wer und der Hash des Bildes, nie das Bild).
- Ältere Datenbanksicherungen enthalten das Bild, bis sie aus der Rotation fallen, und ebenso jedes
  Archiv von Dokumenten, das jemand heruntergeladen hat.
- Ein Name im *Text* eines Dokuments ist etwas anderes: Git behält ihn ([unten](#git-behält-seine-historie)).

„Ungenutzt“ auf derselben Seite dient dem Aufräumen: Bilder, die seit 30 Tagen niemand hochgeladen hat und
die heute kein Dokument nennt. Sie zu löschen gibt Platz frei und sperrt nichts.

Die Bilder der [Wissensquellen](customization.md#wissensquellen) haben dort eigene Listen: Wählen Sie oben „Wissensquellen“. Ein endgültig gelöschtes
Bild wird bei beiden abgewiesen.

### In der Freigabe eines Dokuments

Jeder Text eines Dokuments nennt, wer ihn freigegeben oder übernommen und wer ihn zuletzt bestätigt hat, für alle, die das Modell lesen, und
auf seinem Ausdruck. Diese Einträge laufen nicht ab, die Fassungen nennen auch, wer jeden Text geschrieben hat, und die App hat keine Aktion, die einen Namen daraus
entfernt: Eine Anweisung in der Fertigung muss noch sagen, wer hinter ihr steht. Sprechen Sie vor den ersten
Dokumenten mit dem Betriebsrat darüber ([ADR-0049](../../adr/0049-documents-belong-to-processes-and-steps.md)).

### In einem Kommentar zu einem Prozess

Auf der Prozessseite „Löschen“ am Kommentar, oder „Antwort löschen“ an einer Antwort. Ein Admin
löscht jeden Kommentar und jede Antwort, auch einen Kommentar mit Antworten; wer einen Kommentar
schrieb, nur, solange niemand geantwortet hat, wer eine Antwort schrieb, jederzeit. Die Texte des Kommentars und seiner Antworten
werden in der Datenbank geleert, und jedes Löschen ist ein Ereignis im Protokoll (wer und welcher
Prozess, nie der Text). Diese Kommentare erreichen nie eine E-Mail oder den KI-Anbieter
([ADR-0044](../../adr/0044-comments-on-processes-are-app-data.md)). Datenbanksicherungen von vorher
enthalten den Text noch, bis sie ausrotiert sind.

### In einem Hinweis eines Lesers

Mit „Stimmt nicht oder fehlt?“ meldet jeder Leser einen Fehler oder eine Lücke ohne seinen Namen
([ADR-0052](../../adr/0052-readers-report-mistakes-without-a-name.md)). Weder Name noch Adresse noch Uhrzeit werden gespeichert, nur der
Tag. Im Text selbst kann ein Name stehen: Ein Key-User der Abteilung, ein Experte oder ein Admin löscht einen solchen Hinweis mit
„Endgültig löschen …“ im Menü des Hinweises. Das Protokoll hält das Löschen ohne den Text fest. Datenbanksicherungen von vorher
enthalten ihn noch, bis sie ausrotiert sind.

Wer einen Hinweis geschrieben hat, lässt sich trotzdem erraten, an seinen Worten oder am Zeitpunkt. Das Server-Log nennt, wer wann welche Seite
geöffnet hat: Auch ein Admin, der eine Seite live beobachtet und das Log liest, könnte darauf kommen. Sagen Sie das bei der Einführung, auch dem Betriebsrat. Steht ein Reverse
Proxy davor, prüfen Sie, was dessen Zugriffslog aufbewahrt.

### In einer Seite einer Wissensquelle

Auch ein Handbuch oder ein Wiki kann Personen nennen. Ein Experte oder Admin öffnet die Seite und wählt „Seite endgültig entfernen“
([Wissen über Ihre Systeme](../model/knowledge-sources.md#ordnung-halten)). Sie verschwindet sofort aus allen Quellen des Systems und seiner Module, mit jeder Seite, die
denselben Text hat. Kommt eine neue Ausgabe der Datei herein, sehen Sie noch einmal nach: Mit einem anderen Text gilt die Seite als neu.
Datenbanksicherungen von vorher enthalten sie noch, bis sie ausrotiert sind.

### Git behält seine Historie

Die oben genannten Texte liegen in PostgreSQL, aber Commit-Nachrichten in Git lassen sich nicht
schwärzen, ohne die Historie umzuschreiben. Sofern der Autor nicht seine eigene Nachricht
geschrieben hat, tragen die Commits eines Vorschlags dessen Titel (Vorschläge aus MCP tragen auch
die Beschreibung), und der Betreff eines Merge-Commits ist der Titel, sofern der Experte die
Merge-Nachricht nicht geändert hat; das Schwärzen in der App ändert keinen davon. Das Umschreiben
der Historie ändert jede spätere Commit-ID, macht jeden Klon, jeden Snapshot-Tag und jeden
archivierten Stand eines Vorschlags unbrauchbar und wird von C4visual nicht unterstützt. Enthält
eine Commit-Nachricht personenbezogene Daten, fragen Sie Ihre Datenschutzbeauftragte oder Ihren
Datenschutzbeauftragten; halten Sie solche Daten von vornherein aus Titeln und Commit-Nachrichten
heraus.

### E-Mail-Benachrichtigungen

Ist Mail eingerichtet, verwendet C4visual die E-Mail-Adresse aus der Anmeldung einer Person für
vier Arten von Mails: zu Vorschlägen, eine wöchentliche Zusammenfassung dessen, was wartet, die Einladung zu einem Interview (auch an eine Adresse, deren
Person sich noch nicht angemeldet hat, wie der Experte oder Admin sie eingegeben hat) und die
wöchentlichen Wertstrom-Bewertungen. Was eine Mail enthält, wer eine erhält und
was die Datenbank aufbewahrt, steht unter
[E-Mail-Benachrichtigungen](email-notifications.md#personenbezogene-daten-und-das-protokoll).
Ein Schwärzen oder ein gelöschter Kommentar erreicht eine bereits gesendete Mail nicht.

### Ausscheidende Personen (Offboarding)

Die Schritte stehen unter [Anmeldung und Rollen](sign-in.md#austritte-offboarding):
Dazu gehört, die Tokens der Person unter „API-Tokens (alle)“ zu widerrufen, da Tokens nicht
aufhören, wenn sich jemand nicht mehr anmeldet. Die MCP-Verbindungen der Person
(`<client name> (OAuth)`, [MCP-Anmeldung](install.md#mcp-anmeldung)) stehen in derselben
Liste und gehen mit „Alle Tokens widerrufen“.
