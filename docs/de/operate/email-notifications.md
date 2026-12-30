# E-Mail-Benachrichtigungen

<p class="lead">Teilen Sie Menschen per E-Mail mit, dass ein Änderungsvorschlag auf sie wartet: was an wen geht, die SMTP-Einrichtung, die Testmail und die Statusseite.</p>

Wer prüft, erfährt von einem neuen Vorschlag, wer ihn verfasst hat, von einer Rückfrage, einem
Kommentar, der Übernahme oder der Ablehnung ([ADR-0036](../../adr/0036-email-notifications.md)).
Die Funktion ist **aus**, bis Sie Ihren SMTP-Server in der Umgebung angeben. Logs, Protokoll und
personenbezogene Daten stehen unter [C4visual betreiben](running.md).

Bezeichnungen in `„…“` stehen so, wie die deutsche Oberfläche sie zeigt.

## Was an wen geht

Eine E-Mail geht an die Adresse, die die Anmeldung einer Person mitgebracht hat (der `email`-Claim
Ihres Identity Providers), oder, bei einem [lokalen Konto](sign-in.md#ohne-firmen-login),
an die Adresse, die ein Administrator beim Anlegen eingetragen hat (ein Konto ohne Adresse bekommt
keine E-Mail). Eine Interview-Einladung für jemanden, der sich noch nicht angemeldet hat, geht an
die Adresse, für die sie angelegt wurde. Der lokale Administrator hat keine Adresse und bekommt keine
E-Mail.

| Was geschehen ist | Wer eine E-Mail bekommt |
|---|---|
| Ein neuer Vorschlag (aus der App, von einem MCP-Client, über git-Push oder aus einem Interview) | jeder Experte und Administrator, nicht der Verfasser. Ein Vorschlag, der nur Dokumente einer Abteilung ändert, geht stattdessen an die **Key-User dieser Abteilung**. Ist der Verfasser ihr einziger Key-User oder hat sie keinen, bekommen ihn die Experten und Administratoren |
| Über einen offenen Vorschlag entscheidet jetzt jemand anderes, weil etwas dazukam oder sich sein Ziel bewegt hat | wer jetzt entscheidet, einmal je Vorschlag |
| Ein Vorschlag, den die Abteilung freigeben könnte, steht im Konflikt mit seinem Ziel | jeder Experte und Administrator, einmal je Vorschlag |
| In der letzten Woche ist etwas unter „Zu erledigen“ dazugekommen (Wissensquellen ausgenommen) | die Key-User der Abteilung; bei Dokumenten über Systeme und bei Abteilungen ohne Key-User die Experten und Administratoren. **Eine Zusammenfassung am Montag**, nur mit Zahlen |
| Jemand, der über den Vorschlag entscheiden darf, hat einen Kommentar als Rückfrage markiert („Als Rückfrage markieren“): ein Experte, ein Administrator oder, bei Dokumenten der eigenen Abteilung, ein Key-User | der Verfasser des Vorschlags |
| Jemand anderes hat kommentiert | der Verfasser |
| Der Verfasser hat geantwortet | alle, die zu diesem Vorschlag eine Rückfrage gestellt haben |
| Der Vorschlag wurde übernommen oder abgelehnt | der Verfasser |
| Jemand hat Word-Dateien eingebracht | die Key-User der betroffenen Abteilungen, sonst jeder Experte und Administrator, nicht die Person, die sie eingebracht hat: **eine E-Mail für den ganzen Import**, mit der Zahl der Vorschläge und einem Link dorthin |
| Vorschläge eines Word-Imports wurden übernommen oder abgelehnt | ihr Verfasser, auf dieselbe Weise gesammelt |
| Ein Experte hat den Vorschlag auf den aktuellen Stand gebracht (eine Aktualisierung) | der Verfasser |
| Ein Experte oder Administrator hat jemanden zu einem Interview eingeladen | die eingeladene Person: die Adresse ihres Kontos oder die Adresse, auf die eine Einladung für jemanden wartet, der sich noch nicht angemeldet hat |
| Der Wochenplan eines Wertstroms hat eine KI-Bewertung erstellt (Betreff *Wertstrom-Bericht verfügbar*) | jeder Experte und Administrator, der „Aktivität zu meinen Vorschlägen“ eingeschaltet lässt |
| Der Wochenplan eines Wertstroms hat eine Bewertung übersprungen, weil eine Token-Grenze sie ablehnt (Betreff *Bericht übersprungen: Budget erschöpft*) | jeder Administrator, der „Aktivität zu meinen Vorschlägen“ eingeschaltet lässt, höchstens einmal pro Woche |

- **Nie über die eigene Aktion**, und nur an Personen, die den Vorschlag öffnen dürfen: Ihre Rolle
  wird geprüft, wenn die E-Mail in die Warteschlange kommt, und noch einmal beim Versand. Eine
  Prüfanfrage geht außerdem nur hinaus, solange der Vorschlag noch offen ist und die Person noch darüber entscheidet. C4visual braucht einen Moment, um
  das festzustellen; gelingt es in zehn Minuten nicht, fragt es die Experten.
- **Eine E-Mail pro Person und Vorschlag in 10 Minuten.** Alles, was innerhalb von 10 Minuten an
  einem Vorschlag geschieht, kommt als eine E-Mail an, 10 Minuten nach dem ersten Ereignis. Eine
  Rückfrage mit drei Kommentaren ist eine E-Mail, nicht drei. Die Vorschläge eines Word-Imports zählen hier als einer:
  höchstens eine E-Mail pro Person und Import in 10 Minuten. Ein Kommentar zu einem davon ist eine eigene E-Mail.
- **Eine E-Mail enthält**, wer was getan hat, Nummer und Titel des Vorschlags, die ersten 200
  Zeichen des betreffenden Kommentars, einen Link zum Vorschlag und eine Fußzeile, die sagt, warum
  die Person sie bekommt und wo sie sie abschaltet. Sie enthält keine Architekturinhalte, keinen
  Diff und keine Ablehnungsbegründung. Reiner Text mit einem einfachen HTML-Teil, in der Sprache der
  Person (ihre Wahl in der App, sonst das `defaultLocale` des Arbeitsbereichs, sonst Deutsch).
- **Interviewteilnehmer** bekommen keine E-Mail, außer sie kreuzen beim Start des Interviews „Per
  E-Mail Bescheid geben, wenn es zu meinem Vorschlag eine Rückfrage gibt“ an. Das ist standardmäßig
  aus und gilt nur für die Rückfrage.
- **Jede Person schaltet E-Mails ab** im Kontomenü (ihre Initialen, oben rechts) →
  „Benachrichtigungen“: ein Schalter für Prüfanfragen und die wöchentliche Zusammenfassung (Key-User, Experten und Administratoren), einer für
  Aktivität zu den eigenen Vorschlägen. Beide sind standardmäßig an. Ein Interviewteilnehmer ohne
  weitere Rolle, der das Kästchen nicht angekreuzt hat, sieht dort keinen Schalter, nur den Hinweis,
  dass keine E-Mail vereinbart wurde.

- **Die wöchentliche Zusammenfassung** kommt montags ab 05:00 UTC, und nur, wenn seit dem Montag davor etwas dazugekommen ist: ein Dokument zur Freigabe, eine
  Rückfrage, ein Hinweis von Lesern, ein geänderter Schritt. Sie nennt, wie viel davon wartet, auf `main` und in Szenarien zusammen, und hat einen Link. Sie enthält nie einen
  Titel, einen Text, einen Hinweis oder einen Namen. Hinweise und geänderte Schritte lösen keine eigene E-Mail aus. **Wissensquellen lösen nie eine E-Mail aus:** Eine
  Aktualisierung, die gescheitert ist oder auf eine Entscheidung wartet, steht nur unter „Zu erledigen“ in der „Prüfung“. Experten sehen also dort nach. Der erste Montag nach dem Upgrade, nach dem
  Einschalten der E-Mail oder nachdem eine Person ihre Rolle bekommen hat, merkt sich nur, was wartet.
  Solange C4visual noch ermittelt, was wartet, zum Beispiel gleich nach dem Anbinden eines vorhandenen Repositorys, wartet auch die Zusammenfassung. Nach sechs Stunden steht `summary mails are late` im Log, und
  die Zusammenfassung geht hinaus, sobald alles bekannt ist, bis Freitag 05:00 UTC. Danach fällt sie aus, das steht im Log, und die vom nächsten Montag nennt, was dazugekommen ist.

- **Eine Interview-Einladung** geht einmal hinaus, kurz nach der Einladung, solange sie noch
  wartet: nicht für das eigene Interview eines Key-Users, nicht mehr, wenn die Person begonnen hat,
  nach einem Widerruf oder dem Ablauf, und nicht an ein pausiertes Konto. Sie nennt, wer eingeladen
  hat, für welche Abteilung, den Schwerpunkt und die ersten 200 Zeichen des Hinweises, bis wann die
  Einladung gilt und den Link zu „Meine Interviews“. Sie ist in der Sprache der Person, für eine
  Adresse, die sich noch nicht angemeldet hat, in der des Arbeitsbereichs. Sie hat keinen Schalter:
  Sie ist die Einladung selbst. Ohne E-Mail gibt der Einladungsdialog stattdessen einen Text zum
  Weitergeben.

- **Eine geplante Wertstrom-Bewertung** ([Wöchentliche Bewertungen](ai-assistant.md#wöchentliche-bewertungen))
  schickt den Experten und Administratoren, die „Aktivität zu meinen Vorschlägen“ eingeschaltet
  lassen, eine E-Mail: den Namen des Wertstroms, seinen Reifegrad und die Änderung seit der vorigen
  Bewertung und einen Link, der die Bewertung auf der Prozesslandkarte öffnet. Sie enthält nie den Text der
  Bewertung. Eine Bewertung, die der Zeitplan wegen des Budgets übersprungen hat, schickt denen von ihnen, die
  Administratoren sind, eine E-Mail, jedem höchstens einmal pro Woche, mit dem Wertstrom, der Grenze, die
  sie abgelehnt hat, und einem Link zu „KI-Assistent“. Eine von Hand gestartete Bewertung schickt
  keine E-Mail, ebenso wenig eine ruhige Woche (`main` unverändert) oder ein Zeitplan, der ruht,
  solange der Assistent oder die Wertströme aus sind. Beide sind in der Sprache der Person, sonst in der des
  Arbeitsbereichs.

Die Benachrichtigungen in der App (die Zahlen an „Prüfung“ und „Mein Bereich“, „Zu erledigen“, die Ungelesen-Markierungen, „Meine
Vorschläge“) funktionieren mit und ohne E-Mail.

## Was sich mit Version 0.6.1 ändert

Verschickt Ihre Installation schon E-Mails? Dann bekommen ab 0.6.1 mehr Menschen welche, vor allem Ihre **Key-User**. Eine Installation ohne
E-Mail verschickt keine davon; die übrigen Änderungen von 0.6.1 gelten auch dort.

| Neu oder anders | Wer sie bekommt | Die erste kommt |
|---|---|---|
| **Ein Dokument wartet auf Freigabe.** Jemand hat eine Änderung vorgeschlagen, die nur Dokumente einer Abteilung betrifft | Die Key-User dieser Abteilung. Bisher bekamen sie keine E-Mail zu Vorschlägen anderer. Experten und Administratoren bekommen diese nur noch, wenn die Abteilung außer dem Verfasser keinen Key-User hat | Beim ersten solchen Vorschlag nach dem Upgrade, etwa zehn Minuten nach dem Senden. Wer ihn verfasst hat, bekommt keine |
| **Ein solcher Vorschlag braucht doch einen Experten**: Er steht im Konflikt, oder jemand hat mehr als Dokumente darin geändert | Experten und Administratoren, einmal je Grund | Wenn das zum ersten Mal geschieht |
| **Die wöchentliche Zusammenfassung**: wie viel unter „Zu erledigen“ wartet | Key-User, Experten und Administratoren, jeweils nur, wenn für sie seit dem letzten Montag etwas dazugekommen ist | Frühestens am **zweiten** Montag nach dem Upgrade, ab 05:00 UTC (in Deutschland im Winter 6 Uhr, im Sommer 7 Uhr). Der erste Montag merkt sich nur, was wartet |

**Das Upgrade selbst verschickt keine E-Mail** zu dem, was an diesem Tag schon offen ist. Sie finden es unter „Zu erledigen“ und in „Prüfung“. Eine E-Mail, die
gerade auf den Versand wartet, geht noch hinaus, an die Person, die jetzt entscheidet.

**Prüfen Sie, ob Ihre Key-User erreichbar sind.** Hat kein Key-User einer Abteilung eine E-Mail-Adresse, oder haben alle die E-Mails
abgeschaltet, bekommt niemand eine E-Mail zu einem solchen Vorschlag. Bis 0.6.0 bekamen sie alle Experten und Administratoren. Der Vorschlag wartet dann unter
„Zu erledigen“ und in der Liste bei „Prüfung“, bis jemand dort nachsieht.

*Vor dem Upgrade:* Stellen Sie sicher, dass die Key-User eine E-Mail-Adresse haben. Sagen Sie Ihren Key-Usern, dass diese E-Mails kommen und wofür. Ergänzen Sie Ihr Verzeichnis der
Verarbeitungstätigkeiten, und informieren Sie den Betriebsrat, falls es einen gibt
([was er außerdem wissen sollte](documents.md#wer-einen-text-freigegeben-hat-sehen-alle)).

**Wer sie abschaltet, und wo:**

- *Jede Person für sich:* Kontomenü (die Initialen, oben rechts) → „Benachrichtigungen“ → „Prüfanfragen“. Dieser eine Schalter gilt für die
  Freigaben und für die wöchentliche Zusammenfassung. Er ist an, bis die Person ihn ausschaltet.
- *Ein Administrator für alle:* nur sämtliche E-Mails zusammen, [wie unten beschrieben](#abschalten). Einen Schalter für eine einzelne Art gibt es nicht, und
  den Schalter einer anderen Person kann ein Administrator nicht stellen.
- *Wer keine Texte freigeben soll*, darf die Rolle Key-User für die Abteilung nicht haben. Dann kommen auch deren E-Mails nicht.

## Bevor Sie sie einschalten

- **Datenschutz.** E-Mail fügt eine Verarbeitung von Namen und Adressen hinzu und schickt Titel von
  Vorschlägen und den Anfang von Kommentaren durch Ihr Mailsystem. Informieren Sie die betroffenen
  Personen, nehmen Sie die Verarbeitung ins Verzeichnis der Verarbeitungstätigkeiten auf und
  beziehen Sie den Betriebsrat ein, falls es einen gibt, wie beim
  [Protokoll](running.md#protokoll). Dieser Hinweis ist keine Rechtsberatung.
- **Adressen kommen aus der Anmeldung, mit zwei Ausnahmen.** Sollen E-Mails Menschen erreichen,
  muss Ihr Identity Provider den `email`-Claim senden ([Anmeldung](sign-in.md)); der Claim wird bei
  jeder Anmeldung gelesen. Die erste Ausnahme ist eine Interview-Einladung für jemanden, der sich
  noch nicht angemeldet hat: Der Experte oder Administrator, der einlädt, trägt die Adresse ein, und
  nur die Einladung geht dorthin. Die zweite ist ein [lokales Konto](sign-in.md#ohne-firmen-login)
  in einer Installation ohne Firmen-Login: Seine optionale Adresse ist die, die der Administrator
  unter „Konto anlegen“ eingetragen hat.
- **Ausgeschiedene.** Eine Person bekommt E-Mails, solange ihr Konto eine Rolle hat, und eine Rolle
  aus einer Gruppenzuordnung des IdP bleibt am Konto, nachdem Sie die Person im IdP entfernt haben:
  C4visual erfährt die Gruppen nur bei der Anmeldung. Führen Sie deshalb für jemanden, der gegangen
  ist, die [Schritte für Ausgeschiedene](sign-in.md#austritte-offboarding) aus: Eine
  direkte Rolle zu entfernen beendet seine E-Mails, und „Sitzungen beenden“ (Schritt 1) beendet sie
  für jedes Konto, zugeordnete Rollen eingeschlossen, bis sich die Person wieder anmeldet. Dasselbe
  gilt für ein Gastkonto mit einer externen Adresse. Bei einem lokalen Konto beenden
  „Deaktivieren“ und „Passwort zurücksetzen“ dessen Sitzungen und stoppen so seine E-Mails auf
  dieselbe Weise.
- **Der Server verbindet sich zu Ihrem SMTP-Server**, und für E-Mail zu nichts anderem. Erlauben
  Sie diese Verbindung in Ihrer Firewall.

## Einrichten

1. Legen Sie auf Ihrem Mailserver ein Postfach oder eine Relay-Berechtigung für C4visual an, mit
   einer Absenderadresse, die es verwenden darf (zum Beispiel `c4visual@example.com`).
2. Setzen Sie in der `.env` neben `compose.yaml`:

   | Variable | Wert |
   |---|---|
   | `C4V_SMTP_URL` | `smtp://[user:password@]host[:port]` (STARTTLS, Port 587, wenn Sie keinen angeben) oder `smtps://[user:password@]host[:port]` (TLS von Anfang an, Port 465). Kodieren Sie Sonderzeichen in Benutzername und Passwort mit Prozentkodierung (`@` ist `%40`, `:` ist `%3A`, `/` ist `%2F`) |
   | `C4V_SMTP_URL_FILE` | Statt `C4V_SMTP_URL`: der Pfad im Container zu einer Datei, die die URL enthält (ein Docker-Secret, eingehängt mit einer Compose-Override-Datei). Setzen Sie nur eine der beiden |
   | `C4V_MAIL_FROM` | Der Absender: `c4visual@example.com` oder `C4visual <c4visual@example.com>` |
   | `C4V_PUBLIC_URL` | Für die Installation bereits gesetzt: Die Links in den E-Mails beginnen damit |

3. Neu starten: `docker compose up -d`. Ein Wert, den der Server nicht verwenden kann, bricht den
   Start ab und nennt die Variable, nie den Wert.
4. Melden Sie sich als Administrator mit einem Firmenkonto an (einem mit E-Mail-Adresse), öffnen
   Sie „Administration“ → „E-Mail“ und wählen Sie „Testmail an mich senden“. Die Seite sagt, ob
   Ihr SMTP-Server die E-Mail angenommen hat; falls nicht, zeigt sie die Antwort des Servers.

E-Mail läuft nur mit beidem, `C4V_SMTP_URL` (oder seiner Datei) und `C4V_MAIL_FROM`. Mit nur
einer der beiden nennt die Seite die fehlende Variable, und nichts wird gesendet.

### Verschlüsselung und die Anmeldedaten

- `smtps://` verschlüsselt ab dem ersten Byte. `smtp://` beginnt unverschlüsselt und wechselt mit
  STARTTLS, wenn der Server es anbietet.
- Mit einem Passwort in einer `smtp://`-URL sendet C4visual **nur** nach STARTTLS, damit die
  Anmeldedaten nie im Klartext über das Netz gehen. Ein Server ohne STARTTLS scheitert dann mit
  einem TLS-Fehler: Verwenden Sie `smtps://` oder ein Relay, das keine Anmeldung braucht. Die
  Ausnahme ist ein Server auf derselben Maschine (`localhost`, `127.0.0.1`).
- Ein Mailserver, dessen Zertifikat eine Unternehmens-CA signiert hat, braucht diese CA im
  Container: Hängen Sie die PEM-Datei ein und setzen Sie `NODE_EXTRA_CA_CERTS` in
  `compose.override.yaml` auf ihren Pfad, wie
  [Hinter einem TLS-prüfenden Proxy](install.md#hinter-einem-tls-prüfenden-proxy) zeigt.
- Die Anmeldedaten werden beim Start gelesen und im Speicher gehalten. Sie stehen auf keiner Seite,
  in keiner API-Antwort, keiner Log-Zeile und keinem Protokolleintrag; ein SMTP-Fehler wird ohne
  sie und ohne jede E-Mail-Adresse angezeigt.

## Die Statusseite

„Administration“ → „E-Mail“, für Administratoren:

| Feld | Zeigt |
|---|---|
| „Zustand“ | „Aus“: nicht eingerichtet. „Bereit“: eingerichtet, seit dem Start des Servers nichts gesendet. „Zugestellt“: Die letzte E-Mail ist hinausgegangen. „Fehlgeschlagen“: Die letzte Zustellung ist fehlgeschlagen |
| „SMTP-Server“ | Host und Port, nie die Anmeldedaten |
| „Absender“ | `C4V_MAIL_FROM` |
| „Links beginnen mit“ | `C4V_PUBLIC_URL` |
| „Wartend“ | Benachrichtigungen im Postausgang: Sie warten auf ihre 10 Minuten oder auf einen neuen Versuch |
| „Letzter Erfolg“ | Wann die letzte E-Mail an Ihren SMTP-Server übergeben wurde (seit dem Start des Servers) |

Schlägt eine Zustellung fehl, versucht C4visual diese E-Mail von selbst erneut: nach einer Minute,
dann nach zwei, vier und so weiter bis zu einer Stunde, 24 Stunden lang. Eine fehlgeschlagene
Zustellung beendet außerdem die Runde; die nächste wartende E-Mail wird in der nächsten Runde
versucht, 30 Sekunden später. Danach wird die Benachrichtigung verworfen, und das Log hat eine Zeile
`mail notification dropped after 24 hours` mit dem Vorschlag und der Benutzer-ID der Person. Ein
fehlerhafter Mailserver hält niemandes Arbeit in der App an und verlangsamt sie nicht.

Die Log-Zeilen sind `mail sent`, `mail delivery failed` (mit der bereinigten Antwort des Servers)
und `mail round failed`; keine enthält eine Adresse.

## Personenbezogene Daten und das Protokoll

- Das **Protokoll** („Administration“ → „Protokoll“, Typ „E-Mail“) hält fest, dass eine E-Mail in
  die Warteschlange kam, mit ihrer Art, dem Vorschlag und dem Empfänger, und jede Testmail mit dem
  Administrator, der sie gesendet hat. Es hält nie eine Adresse oder den Text einer E-Mail fest.
- Der **Postausgang** in der Datenbank hält je wartender Benachrichtigung die Benutzer-ID der
  Person, die Nummer des Vorschlags, die Art und wer an der Reihe ist; keine Adresse und keinen Text. Zu jedem offenen Vorschlag steht dort, wem Bescheid
  gesagt wurde, für die wöchentliche Zusammenfassung je Person der Montag und kurze Prüfsummen dessen, was damals wartete. Ein gesendeter
  Eintrag wird nach einem Tag gelöscht, ein wartender zusammen mit seiner Person oder seinem
  Vorschlag. Eine wartende Einladungs-E-Mail hält nur fest, zu welcher Einladung sie gehört, und
  den Namen der Abteilung; sie wird nach dem Versand oder mit ihrer Einladung gelöscht, und dass
  sie in die Warteschlange kam, steht im Protokoll (Typ „Interviews“), ohne die Adresse. Eine
  wartende E-Mail zu einer geplanten Wertstrom-Bewertung hält die Benutzer-ID der Person, Schlüssel
  und Name des Wertstroms und die Reifegrade (oder die Grenze, die sie übersprungen hat); eine
  gesendete bleibt acht Tage als Marke der wöchentlichen Mail über das Überspringen. Die Bewertung
  selbst steht im Protokoll (Typ „Interview-KI-Einstellungen“) ohne Person.
- Die E-Mails selbst liegen in Ihrem Mailsystem und in den Postfächern der Empfänger, unter Ihrer
  Aufbewahrung für E-Mails. Den Titel eines Vorschlags in C4visual zu schwärzen oder einen Kommentar
  zu löschen ([Personenbezogene Daten](running.md#personenbezogene-daten)) erreicht bereits
  gesendete E-Mails nicht.

## Mit einem lokalen Mail-Catcher ausprobieren

Um die E-Mails ohne echten Mailserver zu sehen, starten Sie [Mailpit](https://mailpit.axllent.org/)
(MIT-Lizenz), das jede E-Mail annimmt und auf einer Webseite zeigt.

Für eine Installation aus `compose.yaml` (das Netz ist nach dem Compose-Projekt benannt;
`docker network ls` zeigt es):

```sh
docker run -d --rm --name mailpit --network c4visual_default \
  -p 127.0.0.1:8025:8025 axllent/mailpit
```

```sh
# .env
C4V_SMTP_URL=smtp://mailpit:1025
C4V_MAIL_FROM=C4visual <c4visual@example.com>
```

Dann `docker compose up -d`, „Testmail an mich senden“ wählen und `http://localhost:8025` öffnen.
Für die lokale Entwicklung (`pnpm dev`) veröffentlichen Sie zusätzlich den SMTP-Port
(`-p 127.0.0.1:1025:1025`, ohne `--network`) und setzen `C4V_SMTP_URL=smtp://localhost:1025` und
`C4V_PUBLIC_URL` in `apps/server/.env`. Den Catcher stoppen Sie mit `docker stop mailpit`.

## Abschalten

Entfernen Sie `C4V_SMTP_URL` (oder `C4V_SMTP_URL_FILE`) und `C4V_MAIL_FROM` aus der `.env` und
starten Sie neu. Solange die Funktion aus ist, wird nichts gesendet. Wird E-Mail wieder
eingeschaltet, wird verschickt, was in den letzten 24 Stunden geschehen ist; Älteres wird
übersprungen, ebenso, was sich inzwischen daran geändert hat, wer über offene Vorschläge entscheidet.
