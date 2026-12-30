# Sicherung und Wiederherstellung

<p class="lead">Sichern Sie das git-Repository und die Datenbank gemeinsam, jeden Tag, und stellen Sie beide als zusammengehöriges Paar wieder her.</p>

C4visual hält seine Daten an zwei Stellen: die Architektur des Unternehmens im git-Repository (das
Volume `repo`) und alles andere in PostgreSQL. Sichern Sie beide im selben Wartungsfenster und
stellen Sie beide wieder her. Diese Seite verwendet die Referenzinstallation aus
[C4visual installieren](install.md); auf Kubernetes nehmen Sie dasselbe Paar, wie
[Auf Kubernetes betreiben](kubernetes.md#auf-kubernetes-betreiben) zeigt.

## Was gesichert wird

| Was | Enthält | Ohne die Sicherung |
|---|---|---|
| Volume `repo`, als `git bundle` | Den gesamten Architekturinhalt mit seiner vollständigen Historie, jede Ref unter `refs/`: `main`, die Szenarien (`refs/heads/scenario/*`), die offenen Vorschläge (`refs/heads/proposal/<n>`), die Snapshot-Tags (`refs/tags/snapshot/*`), die Heads abgeschlossener Vorschläge (`refs/archive/proposal/<n>`) und die schreibgeschützte Demo neben echten Daten (`refs/demo/*`) | Nichts kann es ersetzen |
| Datenbank, als `pg_dump` | Benutzer, Rollen, Sitzungen und API-Tokens; lokale Konten; MCP-Verbindungen; Ansichtsmodus, Sprache, Farbschema und Farbprofil jeder Person; die Farbprofile der Administratoren; welche Bereiche ausgeschaltet sind; das Protokoll (Audit-Log); die Commits, die die App geschrieben hat; Vorschläge mit ihren Ereignissen, Kommentaren und Änderungsübersichten; Kommentare zu Prozessen und ihre Antworten; die Hinweise von Lesern, ohne wer sie gegeben hat; die KI-Einstellungen und der KI-Verbrauch; Interviews mit Einwilligung, Projektbriefing (mit seinen Notizen zur Organisation), Gesprächsschritten und Nachweisen der Übermittlung; Interview-Einladungen, die auf eine erste Anmeldung warten; KI-Bewertungen von Wertströmen, ihre Vorschlagsentwürfe und wöchentlichen Zeitpläne; die Bilder von Dokumenten; die Wissensquellen mit ihren Seiten, Bildern und Listen der Tabellen und Spalten; wer welchen Text eines Dokuments freigegeben, übernommen oder bestätigt hat und die Fakten seines Schritts damals; Word-Dateien, die gerade jemand einbringt; Dateien und Entwürfe von Personen, die gerade ein Dokument mit KI entwerfen lassen; welche Texte aus einem solchen Entwurf kamen; der Postausgang der E-Mails; die Compile- und Such-Caches (werden automatisch neu aufgebaut) | Die git-Historie bleibt, aber Personen, Konten, Berechtigungen, Vorschläge, Kommentare, Hinweise von Lesern, Interviews, KI-Bewertungen, die Bilder von Dokumenten, die Wissensquellen und das Protokoll lassen sich daraus nicht wiederherstellen: Die Dokumente kommen als Texte ohne ihre Bilder zurück, und jeder Text gilt dann als übernommen, nicht als freigegeben, und ohne Namen, da auch die Konten fehlen. Auch die Bestätigungen mit „Gilt weiterhin“ sind verloren; ein Text kann also wieder sagen, dass sich sein Schritt geändert hat. Auch die Marke „Mit KI entworfen“ ist verloren. Git allein wiederherzustellen stellt ein Interview nicht sicher wieder her. |
| `.env` und jede Secret-Datei, die eine `_FILE`-Variable nennt | Die Secrets und Einstellungen der Installation. Ein `_FILE`-Pfad sichert das Secret, auf das er zeigt, nicht mit | Bewahren Sie Kopien im Passwortmanager oder Secret-Speicher des Unternehmens auf, getrennt von den Daten der App |

## Einmal vorbereiten

Ein git-Bundle und ein Datenbank-Dump sind jeweils für sich konsistent, aber getrennte Befehle
ergeben keinen atomaren Snapshot über beide Speicher hinweg. Deshalb hält die Sicherung die
Anwendung an, solange sie läuft (je mehr Bilder und Wissensquellen die Datenbank enthält, desto länger: [wie lange](#wie-lange-die-app-weg-ist)), lässt PostgreSQL weiterlaufen und liest das Repository über einen einmaligen
Hilfscontainer, der das Volume `repo` schreibgeschützt einhängt, ohne den Server zu starten.

Legen Sie das Verzeichnis `/var/backups/c4visual` mit Modus 700 an, lesbar nur für die Person, die
die Sicherung betreibt, und schreiben Sie die Override-Datei des Hilfscontainers als
`compose.backup.yaml` hinein:

```yaml
services:
  c4visual:
    volumes:
      - type: volume
        source: repo
        target: /data/repo
        read_only: true
```

Bewahren Sie beides **außerhalb des Checkouts und des Docker-Build-Kontexts** auf. Die
Override-Datei ersetzt den Mount unter `/data/repo` desselben Compose-Projekts; sie wählt kein
anderes Volume aus. Verwenden Sie dasselbe Projekt und dieselbe `.env` wie die Installation.

## Eine Sicherung erstellen

Führen Sie dies im Ordner der Installation aus, während eines Wartungsfensters. Betreiben Sie mehr
als eine Anwendungsinstanz, halten Sie alle an.

```sh
(
set -eu
umask 077
BACKUP_DIR=${BACKUP_DIR:-/var/backups/c4visual}
chmod 700 "$BACKUP_DIR"
DAY=$(date +%F)
PAIR=$(mktemp -d "$BACKUP_DIR/$DAY.XXXXXX")
docker compose stop c4visual
trap 'status=$?; trap - 0; docker compose up -d --wait c4visual || exit 1; exit "$status"' 0
docker compose -f compose.yaml -f "$BACKUP_DIR/compose.backup.yaml" run --rm --no-deps -T c4visual git -C /data/repo bundle create - --all > "$PAIR/c4visual-repo-$DAY.bundle"
docker compose exec -T postgres pg_dump -U c4visual -d c4visual -Fc --compress=zstd:1 > "$PAIR/c4visual-db-$DAY.dump"
(
cd "$PAIR"
git bundle list-heads "c4visual-repo-$DAY.bundle" > /dev/null
test -s "c4visual-db-$DAY.dump"
sha256sum "c4visual-repo-$DAY.bundle" "c4visual-db-$DAY.dump" > SHA256SUMS.partial
mv SHA256SUMS.partial SHA256SUMS
)
printf '%s\n' "$PAIR"
)
```

- **Täglich.** Starten Sie es per cron oder systemd-Timer und kopieren Sie das vollständige
  Verzeichnis samt `SHA256SUMS` vom Host weg. Jeder Lauf erhält ein eigenes Verzeichnis.
- **Jede Ref.** `--all` packt jede Ref ins Bundle, die archivierten Heads abgeschlossener
  Vorschläge eingeschlossen; `git bundle list-heads` listet sie. Ein Bundle nur einiger Branches
  verliert die Vorschläge.
- **Ein fehlgeschlagener Lauf ist keine Sicherung.** Kopieren Sie nur Verzeichnisse mit fertiger
  `SHA256SUMS`. Die Shell versucht auch nach einem Fehler, die Anwendung wieder zu starten.
  Prüfen Sie nach einem Fehler oder Abbruch den Rückgabewert und den Zustand der Anwendung.
- **Ein leeres Repository** lässt sich noch nicht bündeln: git lehnt ein Bundle ohne Commit ab.
- **Der Dump enthält die Bilder von Dokumenten** und wächst mit ihnen, bis zu
  [`C4V_DOCUMENT_PICTURES_MAX_MB`](customization.md#bilder-von-dokumenten). Die Dokumente eines Standes in
  lesbarer Form lädt ein Experte mit ihren Bildern herunter: Architektur, „Katalog exportieren“, „Dokumente mit
  Bildern (.zip)“. Das ist eine Kopie zum Lesen, keine Sicherung: Sie enthält keine Historie und lässt sich
  nicht wieder einspielen.
- **Der Dump enthält auch die Wissensquellen** mit Seiten, Bildern und den Listen der Tabellen und Spalten, bis zu den
  [Grenzen, die dafür gelten](customization.md#wissensquellen). Was ein Experte löscht, bleibt in den Dumps von vorher.
  Eine Wiederherstellung bringt sie ohne den Wissens-Container zurück; aus dem Repository allein lassen sie sich nicht wiederherstellen. Zur
  Orientierung: Eine Liste mit 1.000.000 Spalten belegt in der Datenbank etwa 120 MB.
  Auch der Index ihrer Suche steht darin. In der Datenbank belegt er ein Mehrfaches der Texte, in einem Dump viel weniger, denn ein Dump ist komprimiert. Wer das sparen will, ergänzt `pg_dump` um
  `--exclude-table-data='public.search_*'`: Nach einer Wiederherstellung baut der Server den Index selbst neu auf, bei 20.000 Seiten in etwa zwei Minuten. Auch was die [Suche nach Sinn](knowledge-container.md#suche-nach-sinn) berechnet hat, wird dann neu berechnet; das dauert bei so vielen Seiten Stunden.
- **Ein Dump, der entsteht, während jemand Word-Dateien einbringt, enthält diese Dateien**, wie sie sind, mit
  Autoren und Kommentaren. Die App löscht sie innerhalb von 24 Stunden, eine wiederhergestellte beim Start; der
  Dump behält sie, bis er aus der Rotation fällt ([Sicherungen im Sicherheitsüberblick](security.md#sicherung-und-wiederherstellung)). Dasselbe gilt für
  Dateien, die jemand für den [KI-Entwurf eines Dokuments](ai-assistant.md#entwürfe-von-dokumenten) hochgeladen hat.

### Wie lange die App weg ist

Fast die ganze Zeit braucht die Komprimierung des Dumps. Gemessen mit 3.000 MB Bildern:

| Befehl | App weg | Dump |
|---|---|---|
| Mit `--compress=zstd:1`, wie oben | etwa eine halbe Minute | 3,0 GB |
| Ohne, wie es bis Version 0.6.3 in dieser Anleitung stand | etwa 3 Minuten | 3,4 GB |

Mit wenigen Bildern dauert beides Sekunden. Haben Sie ein eigenes Skript, ergänzen Sie die Option bei seinem `pg_dump`.

- **Sicherungen, die Sie schon haben,** lassen sich wie bisher wiederherstellen. Die Befehle unter [Wiederherstellen](#wiederherstellen) lesen beide Arten
  von Dumps. Wir haben beide mit diesen 3.000 MB ausprobiert: Jede Tabelle, jedes Bild und jede Ref kam zurück.
- **PostgreSQL-Version:** Die Option braucht PostgreSQL 16 oder neuer mit zstd, und ein Dump geht in dieselbe Hauptversion zurück, aus der er kommt, oder in eine neuere. Das
  Image von `compose.yaml`, PostgreSQL 17, kann beides. Lehnt Ihr PostgreSQL die Option ab, lassen Sie sie weg: Die Sicherung ist genauso gut, sie dauert nur länger.
- **Auf Kubernetes** steht die Option in [den Befehlen dort](kubernetes.md#auf-kubernetes-betreiben).
- **Mit einzelnen Containern,** ohne Compose, gehört sie an dieselbe Stelle. Schreiben Sie kein `-t` dazu, es würde die Datei beschädigen:
  `docker exec <PostgreSQL-Container> pg_dump -U c4visual -d c4visual -Fc --compress=zstd:1 > c4visual-db.dump`

::: warning Schützen Sie die Sicherung wie die Installation
`umask 077` macht die Dateien nur für Sie lesbar. Das Bundle enthält die Architektur des
Unternehmens und ihre Historie; der Dump enthält Interviewtexte und die Antworten des KI-Anbieters,
die noch nicht bereinigt sind. Verschlüsseln, rotieren und beschränken Sie beide nach der
Aufbewahrungsrichtlinie des Unternehmens: Aufräumen in der App ändert ältere Kopien nicht. Halten
Sie auch `.env` auf Modus 600 und den KI-Schlüssel im Secret-Speicher, niemals im Dump.
:::

## Wiederherstellen

Wiederherstellen auf einem neuen Host oder um die aktuellen Daten zu ersetzen:

1. Installieren Sie wie unter [C4visual installieren](install.md#installieren) mit
   derselben `.env` (dasselbe `C4V_SESSION_SECRET` hält bestehende Sitzungen gültig), starten Sie
   den Stack aber noch nicht.
2. Setzen Sie `PAIR` auf den absoluten Pfad zum fertigen Sicherungsverzeichnis. Sperren Sie bei
   einer bestehenden Installation den Benutzerzugang für das Wartungsfenster und notieren Sie
   den bisherigen Compose-Projektnamen.
   **Nur wenn auf diesem Host die [Firewall-Regel](knowledge-container.md#die-firewall-regel) des Wissens-Containers gilt:**
   Führen Sie zuerst `docker compose down` aus, ohne `-v`, damit die Volumes bleiben. Die Regel gibt zwei Netzen feste Namen, die nur ein
   Projekt haben kann; sonst bricht die Wiederherstellung mit `networks have same bridge name` ab. Die App ist dann weg, bis die
   Wiederherstellung fertig ist.
3. Führen Sie aus:

```sh
(
set -eu
PAIR=${PAIR:-/var/backups/c4visual/2026-11-08.ABC123}
while [ "$PAIR" != "${PAIR%/}" ]; do PAIR=${PAIR%/}; done
NAME=${PAIR##*/}
DAY=${NAME%.*}
BUNDLE="$PAIR/c4visual-repo-$DAY.bundle"
DUMP="$PAIR/c4visual-db-$DAY.dump"
if ! test -s "$BUNDLE" || ! test -s "$DUMP"; then
  printf 'No complete backup. Missing or empty: %s or %s\n' "$BUNDLE" "$DUMP" >&2
  exit 1
fi
(cd "$PAIR" && sha256sum --check SHA256SUMS)
RESTORE_PROJECT="c4visual-restore-$(date -u +%Y%m%d%H%M%S)-$$"
printf 'Restore project: %s\n' "$RESTORE_PROJECT"
volumes=$(docker volume ls --format '{{.Name}}')
if printf '%s\n' "$volumes" | grep -Fx -e "${RESTORE_PROJECT}_repo" -e "${RESTORE_PROJECT}_postgres"; then exit 1; fi
restore() { docker compose -p "$RESTORE_PROJECT" "$@"; }
restore up -d --wait postgres
restore exec -T postgres pg_restore --exit-on-error --single-transaction -U c4visual -d c4visual < "$DUMP"
restore run --rm --no-deps -T c4visual sh -c \
  'cat > /tmp/repo.bundle && git init --bare -q -b main /data/repo && git -C /data/repo fetch -q /tmp/repo.bundle "+refs/*:refs/*"' \
  < "$BUNDLE"
docker compose stop c4visual
restore up -d --wait c4visual
)
```

Die Befehle prüfen beide Dateien und stellen sie in einem neuen Compose-Projekt wieder her.
Die bisherigen Volumes bleiben erhalten, der Host braucht also Platz für beide Paare. Notieren Sie den ausgegebenen Projektnamen. Das neue
Projekt hat ein eigenes Netz (`<neues-projekt>_default`): Läuft der Reverse Proxy auf demselben
Host, setzen Sie `C4V_TRUST_PROXY` auf dessen Gateway ([Reverse Proxy](reverse-proxy.md)).
Prüfen
Sie Zustand, Vorschlagshistorie und Anmeldung. Setzen Sie anschließend `COMPOSE_PROJECT_NAME`
in der `.env` für künftige Befehle und Sicherungen auf den neuen Namen. Schlägt der Start bei
der Umschaltung fehl, stoppen Sie die neue Anwendung mit
`docker compose -p <neues-projekt> stop c4visual`. Starten Sie dann die ursprüngliche mit
`docker compose -p <bisheriges-projekt> up -d --wait c4visual`. Haben Sie in Schritt 2 `docker compose down`
ausgeführt, entfernen Sie vorher Container und Netze des neuen Projekts (`docker compose -p <neues-projekt> down`, ohne `-v`). Danach startet `docker compose -p <bisheriges-projekt> up -d` auch den
bisherigen Wissens-Container wieder.
Behalten Sie beide Volume-Paare bis zur Abnahme der Wiederherstellung.

**Mit dem [Wissens-Container](knowledge-container.md):** Die Befehle oben starten ihn im neuen Projekt nicht. Ist
`COMPOSE_PROJECT_NAME` gesetzt, halten Sie den alten an, falls er noch läuft, und starten Sie den neuen:

```sh
docker compose -p <bisheriges-projekt> --profile knowledge stop knowledge
docker compose up -d
```

Für ältere Sicherungen kopieren Sie das zusammengehörige Bundle und den Dump mit ihren
datierten Namen in ein neues Verzeichnis `YYYY-MM-DD.legacy`. Prüfen Sie beide anhand Ihrer
Sicherungsunterlagen und führen Sie dort `sha256sum c4visual-repo-*.bundle c4visual-db-*.dump > SHA256SUMS`
aus. Verwenden Sie den absoluten Pfad als `PAIR`. Die neue Prüfsumme schützt ab diesem Zeitpunkt.

- `--wait` wartet auf den Health-Check der Datenbank, damit `pg_restore` gegen den echten Server
  läuft, nicht gegen den vorübergehenden, der das neue Volume einrichtet.
- `+refs/*:refs/*` holt jede Ref des Bundles zurück, die archivierten eingeschlossen.
- Das Bundle läuft durch das `/tmp`-tmpfs des Dienstes, eine Größenbegrenzung dort muss also das
  ganze Bundle fassen ([Betrieb](running.md#betrieb), Härtung).

**Eine neue PostgreSQL-Hauptversion** (etwa von 17 auf 18) braucht ebenfalls eine
Wiederherstellung: Erstellen Sie eine Sicherung, ändern Sie das Image in `compose.yaml` und stellen
Sie dann in das neue, leere Volume wieder her ([Upgrade](upgrade.md)).

## Wenn nur eine Hälfte wiederhergestellt wurde

Enthält PostgreSQL Vorschläge oder von der Anwendung geschriebene Commits und verweist keine
Git-Referenz auf einen Commit, stoppt der Server vor der automatischen Wiederherstellung.
Prüfen Sie, welches Volume eingebunden ist. Binden Sie das ursprüngliche Repository ein oder
stellen Sie das zusammengehörige Git-Bundle und den Datenbank-Dump wieder her. Starten Sie dann
den Server erneut. Auch zwei gefüllte Datenspeicher können aus verschiedenen Sicherungen stammen.

Wurde nur ein Speicher wiederhergestellt, stoppen Sie Schreibzugriffe und bewahren Sie Kopien
beider aktuellen Speicher auf, bevor Sie versuchen, etwas zu retten. Stellen Sie vorzugsweise das
zusammengehörige Bundle und den Dump gemeinsam wieder her. Nur git wiederherzustellen holt die
Modelldateien zurück, aber nicht die Metadaten der Vorschläge, Kommentare, Personen, Einwilligungen
oder das Protokoll; eine leere Datenbank kann sie nicht aus Branch-Namen oder Commit-Nachrichten
wieder aufbauen. Entfernen Sie nicht die Prüfung auf beide Dateien oben, um eine unvollständige
Sicherung vollständig aussehen zu lassen.

Stammen Dump und Bundle aus verschiedenen Zeitpunkten, repariert der Server die Vorschläge beim
Start:

- Ein Vorschlag, dessen Branch im Repository fehlt, wird abgeschlossen: als übernommen, wenn `main`
  oder sein Szenario den Merge-Commit enthält, sonst als abgelehnt, mit dem Eintrag „Beim Start als
  übernommen abgeschlossen“ oder „Beim Start als abgelehnt abgeschlossen“ in seinem Verlauf. Sein
  Head wird unter `refs/archive/proposal/<n>` archiviert.
- Nennt ein Dump, der neuer ist als das Bundle, einen Head, der dem Repository fehlt, tritt der
  neueste Commit des Vorschlags an seine Stelle, den das Repository noch hat (als Warnung
  protokolliert). Dasselbe gilt für einen Vorschlag, den der Dump abgeschlossen hat, der im Bundle
  aber noch offen war; der Branch, den das Bundle dafür hinterlassen hat, wird entfernt.
- Ein neuer Vorschlag bekommt nie eine Nummer, die das Repository schon verwendet.
- Ein Vorschlag, von dem das Bundle überhaupt keinen Commit hat (seine Basis auf `main` zählt
  nicht), behält Verlauf und Kommentare und wird abgeschlossen, falls er offen war. Sein Head bleibt
  unarchiviert, jeder Start protokolliert dafür einen Fehler, und seine Prüfung antwortet mit 404
  `proposal_head_missing`, bis ein Bundle mit diesem Commit wiederhergestellt ist.

### Diagnosen nach teilweiser Wiederherstellung und Wiederherstellung durch die Administration

Der Start meldet beide Richtungen einer Abweichung in seinem Log, ohne Datenbank-Historie zu
erfinden:

| Log-Zeile | Bedeutet | Tun |
|---|---|---|
| `reconcile: a merged proposal's merge commit is missing from the repository; restore a matching backup pair` | Ein neuerer Dump beschreibt einen Merge, den das ältere Bundle nie enthalten hat. Der Vorschlag bleibt übernommen; der Start öffnet ihn weder wieder noch erfindet er einen Merge. Die Zeile nennt den Vorschlag und den Merge-Commit. | Stellen Sie das zusammengehörige Paar wieder her und prüfen Sie dann die Prüfung des Vorschlags und das Modell des Ziels. |
| `reconcile: a numeric proposal branch has no database row; restore a matching backup pair or recover its content into a new scenario` | Einer älteren oder leeren Datenbank fehlt ein Vorschlag eines neueren Repositorys. Die Zeile nennt die Ref und ihren Head. Interviews, die noch auf ihre Übermittlung warten, gelten als erfasst. | Stellen Sie zuerst das zusammengehörige Paar wieder her. Sind die Metadaten endgültig verloren, behalten Sie den Branch und kopieren Sie seinen Commit in ein neues Szenario (unten); ein Experte schlägt diese Änderungen dann wie gewohnt vor. |

Diese Zeilen sind keine vollständige Konsistenzprüfung: Ein bestandener Health-Check beweist nicht,
dass git und PostgreSQL aus derselben Sicherung stammen. Ohne zusammengehöriges Paar bewahren Sie
Logs und Sicherungen für eine manuelle Untersuchung auf. Fügen Sie niemals eine erfundene Zeile
ein, benennen Sie keinen numerischen Branch um, schreiben Sie keine Status um und löschen Sie keine
Interview-Belege, um einen Fehler zum Schweigen zu bringen.

### Ein archiviertes Szenario oder den Inhalt eines abgeschlossenen Vorschlags zurückholen

Archivierte Szenarien und abgeschlossene Vorschläge bleiben als Archiv-Refs im Repository; die App
hat keine Seite für sie, und ein gewöhnlicher Clone lässt sie unter Umständen weg. Um eines als
neues Szenario zurückzuholen, arbeiten Sie auf dem Docker-Host mit demselben Projekt und derselben
`.env` wie die Installation:

1. Erstellen Sie eine Sicherung, halten Sie dann die App an und listen Sie die Archiv-Refs mit
   ihren Commits (ein zweimal archiviertes Szenario erscheint als `refs/archive/scenario/erp-next.2`):

   ```sh
   docker compose stop c4visual
   docker compose run --rm --no-deps -T c4visual git -C /data/repo for-each-ref --format='%(refname) %(objectname)' refs/archive/scenario/ refs/archive/proposal/
   ```

2. Kopieren Sie die gewählte Ref unter einen **unbenutzten** Szenarionamen. Setzen Sie
   `C4V_RECOVER_ARCHIVE` auf das Archiv (`refs/archive/proposal/42` für einen abgelehnten Vorschlag,
   `refs/heads/proposal/42` für einen Branch, zu dem die Datenbank keine Zeile hat):

   ```sh
   docker compose run --rm --no-deps -T -e C4V_RECOVER_ARCHIVE=refs/archive/scenario/erp-next.2 c4visual sh -c '
     head=$(git -C /data/repo rev-parse --verify --end-of-options "$C4V_RECOVER_ARCHIVE^{commit}") &&
     git -C /data/repo merge-base refs/heads/main "$head" > /dev/null &&
     git -C /data/repo update-ref --no-deref refs/heads/scenario/recovered-erp "$head" ""
   '
   docker compose up -d --wait c4visual
   ```

3. Ein Experte öffnet `scenario/recovered-erp`, prüft dessen Befunde und Änderungen gegenüber
   `main` und schlägt es für `main` vor, wenn die Änderungen zurückkommen sollen.

- Die `merge-base`-Prüfung lehnt Inhalt ohne gemeinsame Historie mit `main` ab.
- Der leere alte Wert macht `update-ref` zu einem **reinen Anlegen**: Es schlägt fehl, wenn der
  Name schon existiert ([das Compare-and-Swap von git](https://git-scm.com/docs/git-update-ref)).
  Wählen Sie einen anderen Namen; ersetzen Sie niemals ein bestehendes Szenario oder Archiv.
- Den Inhalt eines abgelehnten Vorschlags zurückzuholen ist neue Arbeit: Es öffnet den Vorschlag
  nicht wieder und bringt weder seine Nummer noch seine Kommentare zurück.
- Das läuft an der App vorbei, das Protokoll hält es also nicht fest: Notieren Sie es in Ihrem
  eigenen Änderungsprotokoll.
- Lassen Sie das ursprüngliche Archiv, wie es ist. Behalten Sie auch einen Branch ohne
  Datenbankzeile, bis nach der zusammengehörigen Sicherung gesucht und der zurückgeholte Inhalt
  geprüft ist. Ihn später zu entfernen ist eine bewusste Entscheidung der Administration mit einer
  Sicherung, nie etwas, das der Start tut. Snapshots bleiben unverändert.

### Interviews nach einer Wiederherstellung

Stellen Sie das zusammengehörige Repository und die Datenbank mit denselben Secrets wieder her.
Beim Start und danach einmal pro Minute schließt C4visual Interview-Übermittlungen ab, die im Gange
waren: Es prüft die ursprüngliche Einwilligung, die Operationen, den Inhalt und den Vorschlag, bevor
es sie verknüpft. Dafür braucht es keinen KI-Schlüssel und ruft kein Modell auf.

Eine Zuordnung, die es nicht belegen kann, bleibt ausstehend oder wird als ungeklärt markiert. Ein
übereinstimmender Titel, ein leerer Branch, eine Commit-Nachricht oder eine reservierte
Vorschlagsnummer zählt nicht als Beleg; ein leerer Teilentwurf braucht unter Umständen eine neue
Prüfung und Bestätigung. Löschen Sie keine Übermittlungsversuche, Gesprächsschritte oder
Verbrauchszeilen, um einen neuen Versuch zu erzwingen, und markieren Sie eine Übermittlung nicht per
SQL als abgeschlossen: Das unterbricht die Kette aus Einwilligung und Nachweisen. Eine
Wiederherstellung kann keinen Text zurückbringen, der vor dem Dump bereinigt wurde, und die
Aufbewahrungsbereinigung beim Start kann Inhalte bereinigen, die inzwischen abgelaufen sind. Was zu
tun ist, wenn der Ausgang einer Übermittlung unbekannt ist:
[Wiederherstellung von Interview-Übermittlungen](interview-submission-recovery.md).

## Eine Datei, die die App nicht lesen kann

Ein wiederhergestelltes oder übernommenes Repository kann eine `.c4v`-, `.bpmn`- oder
`c4visual.json`-Datei enthalten, die die App nicht lesen kann: Ihr Name enthält ein Steuerzeichen
oder einen Backslash oder ist kein gültiges UTF-8, oder ihr Inhalt ist kein UTF-8. Die App und
git-Pushes schreiben eine solche Datei nie. Solange ein Branch eine enthält, lädt nichts von
diesem Branch, und ein git-Push darauf wird abgelehnt, auch der Push, der die Datei entfernen
würde: Repariert wird mit git auf dem Repository-Volume.

Bei einer Markdown-Datei (`.md`) unter `departments/<id>/` oder `catalog/` ist es anders: Was immer sie
enthält, der Branch lädt und nimmt Pushes an. Eine solche Datei lässt sich mit einem Speichern, einem
Upload oder einem Push löschen oder ersetzen. Nur eine, deren Name einen Doppelpunkt, einen Backslash
oder ein Steuerzeichen enthält, wird mit git auf dem Repository-Volume entfernt.

So zeigt es sich:

- Jede Ansicht des Branches lädt nicht. Die API antwortet mit 500 `internal_error`, mit
  `details.reason` (`unsupported-name` oder `invalid-encoding`) und `details.path`.
- Das Server-Log hat je Lesezugriff eine Zeile `request failed` mit `err.code` (`invalid-path`
  oder `invalid-encoding`) und `err.details.path`.
- Ein Name, der kein gültiges UTF-8 ist, erscheint in der Antwort und im Log mit `�` an der
  Stelle jedes ungültigen Bytes.

Zur Reparatur arbeiten Sie auf dem Docker-Host mit demselben Projekt und derselben `.env` wie die
Installation:

1. Erstellen Sie eine Sicherung, halten Sie dann die App an und listen Sie die betroffenen Namen
   auf `main`. `cat -v` zeigt ein Steuerzeichen als `^A` und ein ungültiges Byte als `M-|`; keine
   Ausgabe heißt, dass kein Name eines von beiden hat (ein Name mit Backslash wird nicht
   gelistet: Entnehmen Sie ihn der Antwort oder dem Log):

   ```sh
   docker compose stop c4visual
   docker compose run --rm --no-deps -T c4visual sh -c '
     git -C /data/repo ls-tree -r -z --name-only main | tr "\0" "\n" |
       LC_ALL=C.UTF-8 grep -axv "[^[:cntrl:]]*" | cat -v
   '
   ```

2. Benennen Sie die Datei in einem temporären Arbeitsverzeichnis um und committen Sie. Schreiben
   Sie den alten Namen mit `*` an der Stelle der Zeichen, die sich nicht tippen lassen (hier
   `catalog/sch*ler.c4v`); `git mv` schlägt fehl, ohne etwas zu ändern, wenn das Muster auf mehr
   als eine Datei passt:

   ```sh
   docker compose run --rm --no-deps -T c4visual sh -c '
     set -e
     git -C /data/repo worktree add -q /tmp/repair main
     cd /tmp/repair
     git mv -- catalog/sch*ler.c4v catalog/schueler.c4v
     git -c user.name="Admin" -c user.email="admin@example.com" commit -q -m "Rename a file the app cannot read"
     cd /
     git -C /data/repo worktree remove /tmp/repair
   '
   ```

3. Führen Sie den Befehl aus Schritt 1 noch einmal aus: Er gibt nichts aus. Starten Sie die App
   und öffnen Sie den Branch:

   ```sh
   docker compose up -d --wait c4visual
   ```

- Bei Inhalt, der kein UTF-8 ist (`invalid-encoding`), wandeln Sie die Datei anstelle der
  `git mv`-Zeile um, aus der Kodierung, in der sie geschrieben wurde:
  `iconv -f ISO-8859-1 -t UTF-8 catalog/systems.c4v > /tmp/converted && cat /tmp/converted > catalog/systems.c4v && git add -- catalog/systems.c4v`.
- Ein Szenario, das die Datei enthält, braucht dieselben Schritte mit seinem Branch
  (`scenario/erp-2027`) anstelle von `main`, in Schritt 1 und bei `worktree add`.
- Ein Snapshot behält den Commit, von dem er erstellt wurde: Einer, der mit der Datei erstellt
  wurde, bleibt unlesbar. Offene Vorschläge aus einem solchen Stand decken diese Schritte nicht ab.
- Das läuft an der App vorbei, das Protokoll hält es also nicht fest: Notieren Sie es in Ihrem
  eigenen Änderungsprotokoll.
