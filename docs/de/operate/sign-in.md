# Anmeldung und Rollen

<p class="lead">Legen Sie fest, wer sich bei C4visual anmeldet und wer was darf: lokale Konten, der Firmen-Login über OpenID Connect, Rollen und Abteilungen sowie ausscheidende Mitarbeitende.</p>

Es gibt zwei Wege, Menschen eine Anmeldung zu geben:

- **Ohne Firmen-Login:** Sie legen [lokale Konten](#ohne-firmen-login) in der App an.
  Die Menschen melden sich mit Benutzername und Passwort an. So beginnt ein kleines Unternehmen,
  und so bekommt ein Pilot seine zweite Person.
- **Mit dem Firmen-Login:** Alle melden sich über den Identity Provider (IdP) des Unternehmens
  mit OpenID Connect an (Authorization Code + PKCE). Nutzen Sie diesen Weg, wo das Unternehmen
  einen IdP hat (Microsoft Entra ID, Keycloak, AD FS): Die Menschen behalten ein einziges Passwort,
  der zweite Faktor und der Austrittsprozess des IdP gelten, und niemand verwaltet Konten in
  C4visual.

In beiden Fällen ergibt sich, was eine Person darf, aus ihrer **Rolle** und bei einem Key-User
zusätzlich aus seinen **Abteilungen** ([ADR-0008](../../adr/0008-roles-department-scope-oidc.md)).
Mit dem Firmen-Login kommen die Rollen aus IdP-Gruppen, die Sie in der App zuordnen, oder werden
einer Person direkt gegeben; ein lokales Konto bekommt seine Rollen direkt.

## Ohne Firmen-Login

Eine Installation ohne Identity Provider hat lokale Konten
([ADR-0038](../../adr/0038-local-accounts.md)): Ein Admin legt sie an und gibt ihnen eine Rolle,
und jede Person meldet sich mit Benutzername und Passwort an. Sie müssen nichts einstellen:
`C4V_LOCAL_ACCOUNTS` ist `auto`, also eingeschaltet, solange keine `C4V_OIDC_*`-Variable einen
Firmen-Login einrichtet.

**Ein Konto anlegen**

1. Melden Sie sich als [lokaler Administrator](#der-lokale-administrator) an und öffnen Sie
   **Administration · Lokale Konten** (`<C4V_PUBLIC_URL>/admin/local-accounts`,
   auch in der Befehlspalette).
2. „Konto anlegen“: der Benutzername, mit dem sich die Person anmeldet (2 bis 64 Zeichen aus
   Kleinbuchstaben, Ziffern und `. _ - @`, zum Beispiel `anna.weber`), ihr Name, optional ihre
   E-Mail-Adresse und ihre Rolle (bei einem Key-User auch die Abteilung; siehe
   [die vier Rollen](#die-vier-rollen)).
3. Der Dialog zeigt ein **Einmalpasswort** ein einziges Mal. C4visual speichert nur seinen Hash
   und kann es nicht noch einmal zeigen. Geben Sie Benutzername und Einmalpasswort auf sicherem Weg
   weiter, am besten persönlich oder am Telefon, zusammen mit der Adresse der Anmeldeseite.
4. Bei der ersten Anmeldung wird die Person vor allem anderen nach einem neuen Passwort gefragt
   („Neues Passwort festlegen“). Danach ist sie angemeldet.

Geben Sie der ersten Person neben Ihnen die Rolle **Administrator**, wenn sie ebenfalls Konten
verwalten soll; dann hängt niemand bei der täglichen Arbeit vom Administrator aus der `.env`-Datei
ab.

**Passwortregeln.** Mindestens 12 Zeichen, nicht der Benutzername, keines der häufigsten
Passwörter. Keine Zusammensetzungsregeln (ein Satz aus mehreren Wörtern ist in Ordnung,
Sonderzeichen sind nicht nötig) und kein erzwungener Wechsel. Die Person ändert ihr Passwort im
Kontomenü unter „Passwort ändern“ (`/account/password`); ihre anderen Browser werden abgemeldet.

**Was Sie auf der Seite tun**

| Aktion | Was sie bewirkt |
|---|---|
| „Passwort zurücksetzen“ | Ein neues Einmalpasswort, einmal angezeigt; die Person wird in jedem Browser abgemeldet und legt bei der nächsten Anmeldung ein neues Passwort fest. API-Tokens bleiben. Nutzen Sie es, wenn jemand sein Passwort vergessen hat: Ein Zurücksetzen per E-Mail gibt es nicht. |
| „Deaktivieren“ | Das Konto kann sich nicht mehr anmelden. Seine Sitzungen enden, seine API-Tokens und MCP-Verbindungen werden widerrufen. Rollen, Vorschläge und Protokolleinträge bleiben, und [Benachrichtigungs-Mails](email-notifications.md) an das Konto hören auf. Das ist der Schritt beim Austritt. |
| „Aktivieren“ | Das Konto meldet sich wieder mit dem Passwort an, das es hatte. Widerrufene Tokens kommen nicht zurück. |
| „Löschen“ | Nur für ein Konto, das sich nie angemeldet hat (ein Tippfehler, eine Person, die nie kam). Ein Konto, das sich einmal angemeldet hat, wird stattdessen deaktiviert, damit das Protokoll und seine Änderungen ihre Person behalten. |

Ihre eigene Zeile hat keine Schaltfläche: Ein Admin setzt sein eigenes Konto weder zurück, noch
deaktiviert oder löscht er es (ein Zurücksetzen würde Sie abmelden, bevor Sie das Einmalpasswort
gelesen haben). Ihr eigenes Passwort ändern Sie im Kontomenü unter „Passwort ändern“; den Rest
übernimmt ein anderer Admin oder der Administrator aus der `.env`-Datei. Das Kontomenü bietet
„Passwort ändern“ auch an, nachdem die Person ihre letzte Rolle im Unternehmen verloren hat, selbst
ohne Interview-Einladung. Das ändert nur ihr eigenes lokales Passwort; Zugriff auf das
Unternehmensmodell gibt es ihr nicht.

Weitere Rollen für ein Konto oder eine andere Abteilung vergeben Sie unter
[Direkte Rollen](#direkte-rollen) wie für jede Person. Jede Aktion auf dieser Seite steht im
Protokoll (Art „Lokale Konten“), nie mit einem Passwort.

**Grenzen, die Sie kennen sollten**

- **Keine Selbstregistrierung:** Nur ein Admin legt Konten an.
- **Kein zweiter Faktor (MFA)** und kein Zurücksetzen per E-Mail. Ein lokales Konto schützt nur
  sein Passwort; eine Installation, die aus dem Internet erreichbar ist, ist deshalb mit dem
  Firmen-Login besser bedient.
- **Die Anmeldung verrät nichts über Konten:** Ein falsches Passwort, ein unbekannter Benutzername
  und ein deaktiviertes Konto bekommen dieselbe Antwort.
- **Der Administrator aus der `.env`-Datei bleibt** als Notzugang. Er ist kein Konto der Liste,
  und kein Konto kann seinen Benutzernamen bekommen.

**Zusätzlich mit einem Firmen-Login.** Sobald `C4V_OIDC_*` gesetzt ist, schaltet `auto` die
lokalen Konten aus: Die Konten bleiben gespeichert, aber niemand meldet sich mehr mit ihnen an,
ihre Sitzungen enden und ihre API-Tokens werden beim nächsten Start widerrufen. Brauchen Sie
beides, etwa für einen externen Berater ohne Firmenkonto, setzen Sie `C4V_LOCAL_ACCOUNTS=true`:
Die Anmeldeseite zeigt dann die Schaltfläche für die Firmen-Anmeldung und darunter das Formular
für Benutzername und Passwort. `C4V_LOCAL_ACCOUNTS=false` schaltet lokale Konten auch ohne
Firmen-Login aus (dann meldet sich nur der lokale Administrator an). Eine
[öffentliche Demo](public-demo.md) hat nie lokale Konten.

Die Routen für Skripte, für Admins nur aus einer Anmeldesitzung: `GET` und `POST
/api/v1/admin/local-accounts` (`{"username": "anna.weber", "displayName": "Anna Weber", "role":
"keyuser", "department": "einkauf"}` antwortet mit dem Konto und seinem einmaligen `password`),
`POST /api/v1/admin/local-accounts/<id>/password` (Zurücksetzen), `…/disable`, `…/enable` und
`DELETE /api/v1/admin/local-accounts/<id>`.

Die lokale Passwort-Anmeldung und die Prüfung des aktuellen Passworts teilen sich eine Grenze von
10 Fehlversuchen in 10 Minuten je Client-Adresse (ein IPv6-Client zählt nach seinem /64). Alle Passwortprüfungen und das Hashen neuer
Passwörter teilen sich eine Warteschlange: Ein Vorgang läuft, bis zu acht warten, und darüber
hinaus kommt 429 mit `Retry-After` zurück. Hinter einem Proxy setzen Sie `C4V_TRUST_PROXY`, damit
sich verschiedene Menschen nicht seine Adresse und deren Fehlergrenze teilen.

## Mit dem Firmen-Login

Die Reihenfolge der Arbeit:

1. [Melden Sie sich als lokaler Administrator an](#der-lokale-administrator) (er besteht ab der
   Installation).
2. [Planen Sie Rollen und Abteilungen](#rollen-und-abteilungen-planen): welche Gruppe welche Rolle
   bekommt.
3. Richten Sie den IdP ein: [Microsoft Entra ID](#microsoft-entra-id), [Keycloak](#keycloak) oder
   [AD FS](#ad-fs), dann [prüfen Sie die erste Anmeldung](#die-erste-anmeldung-prüfen).
4. [Ordnen Sie die Gruppen Rollen zu](#gruppen-rollen-zuordnen) und geben Sie den wenigen Menschen
   außerhalb der Gruppen [direkte Rollen](#direkte-rollen).
5. Nehmen Sie C4visual in die [Checkliste für Austritte](#austritte-offboarding) auf.

## Der lokale Administrator

Der lokale Administrator ist für die Ersteinrichtung und als Notzugang gedacht: Er wird in `.env`
festgelegt (`C4V_ADMIN_USERNAME` mit `C4V_ADMIN_PASSWORD` oder, besser, `C4V_ADMIN_PASSWORD_HASH`,
siehe [`.env.example`](../../../.env.example)) und braucht keinen IdP. Alle anderen melden sich über
den IdP an oder mit einem [lokalen Konto](#ohne-firmen-login). Der lokale Administrator ist
keines der lokalen Konten: Sein Passwort ist das aus `.env`, und er funktioniert weiter, wenn
lokale Konten ausgeschaltet sind.

- **Seine Anmeldeseite bei eingeschaltetem OIDC:** `<C4V_PUBLIC_URL>/login?method=local`. Die
  normale Anmeldeseite schickt alle zum IdP; das Formular des lokalen Administrators erscheint dort
  nur nach einer fehlgeschlagenen OIDC-Anmeldung (etwa während der IdP ausgefallen ist). Legen Sie
  ein Lesezeichen auf die URL für den Notzugang an.
- **Ihn abschalten:** Sobald OIDC funktioniert und mindestens eine IdP-Gruppe `admin` zugeordnet
  ist, können Sie den lokalen Administrator abschalten: Lassen Sie `C4V_ADMIN_USERNAME`,
  `C4V_ADMIN_PASSWORD_HASH` und `C4V_ADMIN_PASSWORD` leer (ist noch ein Passwort oder Hash gesetzt,
  verweigert der Server den Start), dann `docker compose up -d`. Behalten Sie ihn mit einem langen
  Zufallspasswort aus dem Passwortsafe des Unternehmens (nicht einem, das sich ein Mensch
  ausgedacht hat), kommen Sie hinein, während der IdP ausgefallen ist.
- **Anmeldeversuche sind begrenzt.** Nach 10 Fehlversuchen innerhalb von 10 Minuten von einer
  Client-Adresse werden weitere Versuche von dieser Adresse abgewiesen, bis die 10 Minuten vorbei
  sind (HTTP 429 mit `Retry-After`; das Formular sagt, wie lange zu warten ist). Eine erfolgreiche
  Anmeldung setzt die Zählung nicht zurück: Sie gehört zur Adresse, sodass das eigene richtige
  Passwort einer Person keine weiteren Rateversuche an einem anderen Konto eröffnet. Der Server
  prüft ein Passwort nach dem anderen; warten mehr als acht Anmeldungen, wird die nächste sofort
  abgewiesen. Nichts sperrt ein Konto selbst, weder den lokalen Administrator noch ein lokales
  Konto: Eine Sperre ließe jeden die Anmeldung einer anderen Person oder Ihren Notzugang blockieren.
- **Die Client-Adresse** ist nur dann die des Browsers, wenn `C4V_TRUST_PROXY` Ihren Reverse Proxy
  nennt ([Reverse Proxy](install.md#reverse-proxy)). Ohne diese Einstellung kommt
  jeder Browser mit der Adresse des Proxys an, und die Grenze zählt für die ganze Installation:
  Zehn Fehlversuche irgendeiner Person sperren die lokale Anmeldung aller für bis zu zehn Minuten.
  Setzen Sie `C4V_TRUST_PROXY`, und nennen Sie nur Ihren Proxy: Ein weiter Bereich, der das Netz des
  [Wissens-Containers](knowledge-container.md#eigene-compose-datei-oder-eigene-netze) einschließt, ließe diesen Container Client-Adressen erfinden.
- **Im Protokoll:** jede Anmeldung (wer, mit dem Passwort des lokalen Administrators oder per
  Single Sign-on) und die fehlgeschlagenen Versuche beim lokalen Administrator, als ein Eintrag je
  Minute mit ihrer Anzahl ([Was es aufzeichnet](running.md#was-es-festhält)). Die
  Zeilen `local login failed` und `local login throttled` im Server-Log nennen die Client-Adresse.

## Rollen und Abteilungen planen

Planen Sie die Gruppen, bevor Sie den IdP einrichten: Bei der Einrichtung des IdP legen Sie sie
an, und die Zuordnungen in der App beziehen sich über den Namen auf sie.

### Die vier Rollen

| Rolle | Darf | Typische Personen |
|---|---|---|
| `viewer` | Jede Ansicht, jede Diagnose und jeden Vorschlag lesen, auf jedem Zweig und jedem Snapshot, und die Wissensquellen der Systeme; Vorschläge und Prozesse kommentieren; einen Fehler ohne Namen melden | Geschäftsführung, alle, die nur lesen |
| `keyuser` | Alles lesen; Änderungen an den Dateien **ihrer eigenen Abteilungen** (`departments/<id>/`) vorschlagen, per Formular, Prozess-Editor, Upload oder Interview, und die Felder der Daten ihrer Abteilungen hinzufügen und beschreiben ([ADR-0041](../../adr/0041-keyuser-fields-of-department-data.md)); den Status der Prozesse ihrer Abteilungen direkt setzen und den Status der Kommentare dazu; Vorschläge freigeben, die nichts als **Dokumente ihrer Abteilungen** ändern ([ADR-0051](../../adr/0051-departments-approve-their-own-documents.md)); die Hinweise der Leser zu ihren Abteilungen lesen und erledigen | Ein oder zwei Personen je Abteilung, die deren Abläufe kennen |
| `expert` | Das ganze Modell ändern: Editor, Uploads, Commits, Vorschläge übernehmen, Szenarien und Snapshots; Systemanleitungen freigeben; [Wissensquellen](../model/knowledge-sources.md) einbringen, aktualisieren und löschen und entscheiden, ob eine KI sie lesen darf; alle Hinweise der Leser lesen und erledigen | IT-Architekten, die Menschen, die den Katalog pflegen |
| `admin` | Alles, was ein Experte darf, dazu die Administration: Rollen-Zuordnung, direkte Rollen, lokale Konten, die API-Tokens aller, das Protokoll, der KI-Assistent und seine wöchentlichen Bewertungen, E-Mail, Farbprofile, wer bei fehlenden Arbeitsanweisungen gewarnt wird, die Bilder von Dokumenten und Wissensquellen (eines endgültig löschen), der Wissens-Container, wo es für Leser Hilfe gibt, welche Bereiche an sind, der Spiegel | Zwei oder drei IT-Admins |

Jede angemeldete Person mit einer Rolle liest das ganze Unternehmensmodell; C4visual hat keine
Leseeinschränkung je Abteilung. Die Ansichtsmodi (Management, KeyUser, Expert) in der oberen
Leiste sind Voreinstellungen der Darstellung, keine Berechtigungen.

Wie sich die Rolle einer Person ergibt, bei jeder Anfrage:

- **Die höchste Rolle gewinnt.** Eine Person in einer KeyUser-Gruppe und in der Expert-Gruppe ist
  Experte. Die wirksame Rolle ist die höchste der zugeordneten Rollen (aus den Gruppen der letzten
  Anmeldung) und der direkten Rollen.
- **Key-User-Abteilungen addieren sich.** Wer in den KeyUser-Gruppen zweier Abteilungen ist, ist
  Key-User beider.
- **Keine Rolle, kein Zugriff auf das Unternehmen.** Eine Person, deren Gruppen keine Zuordnung
  treffen und die keine direkte Rolle hat, kann sich anmelden und landet auf „Meine Interviews“,
  nur mit ihren eigenen Einladungen und ihrem Verlauf. Ohne Einträge erklärt die Seite: „Sie sind
  angemeldet, aber Ihrem Konto ist noch keine Rolle zugewiesen. Wenden Sie sich an Ihre IT.“ Ein
  Link in den Arbeitsbereich zeigt stattdessen die Seite „Kein Zugriff“. Ordnen Sie also eine
  Gruppe für alle zu, die das Unternehmensmodell lesen sollen.
- **Eine Abteilungsleitung ohne Rolle** kann trotzdem an einem Interview teilnehmen: Ein Experte
  oder Admin lädt sie namentlich ein, und die Einladung allein erlaubt ihr, für diese eine
  Abteilung vorzuschlagen, bis das Interview endet
  ([ADR-0017](../../adr/0017-interview-assistant.md)). Wer sich schon angemeldet hat, wird als
  bekanntes Konto eingeladen; wer noch nicht, über die E-Mail-Adresse, und die Einladung wartet auf
  die erste Anmeldung.
- **Einladungen über die E-Mail-Adresse verlassen sich auf den Claim `email`.** Bei der ersten
  Anmeldung einer Person vergleicht C4visual den Claim `email` mit den Adressen, auf die
  Einladungen warten, genau und ohne Groß- und Kleinschreibung, und macht aus einem Treffer ihre
  Einladung. Sendet der IdP auch `email_verified`, passt nur eine Adresse, die er mit
  `true` markiert. C4visual liest diesen Claim aus dem ID-Token; den Userinfo-Endpunkt fragt es nur
  ab, wenn das ID-Token keine Gruppen enthält. Stehen die Gruppen im ID-Token, muss also auch
  `email_verified` dort stehen. Der IdP muss `email` aus einem
  Verzeichnisattribut ausgeben, das Personen nicht selbst ändern können: bei AD FS das
  AD-Attribut E-Mail (die Regel [unten](#ad-fs)), bei Entra ID nur für Mitgliedskonten verifizierter
  Domänen, bei Keycloak nur bestätigte Adressen. C4visual kann das nicht prüfen; können Personen
  ihre Adresse in Ihrem Verzeichnis selbst ändern, laden Sie nur bekannte Konten ein.

### Die Gruppen benennen

Eine IdP-Gruppe je Rolle und eine KeyUser-Gruppe je Abteilung:

| Gruppe | Rolle | Abteilung |
|---|---|---|
| `C4visual.Viewer` | `viewer` | — |
| `C4visual.KeyUser.<Department>` | `keyuser` | die ID der Abteilung |
| `C4visual.Expert` | `expert` | — |
| `C4visual.Admin` | `admin` | — |

- **Benennen Sie die KeyUser-Gruppe nach der Abteilung** und schreiben Sie die ID der Abteilung
  daneben in den Plan. Die ID ist der Name des Abteilungsordners `departments/<id>/` im
  Arbeitsbereich: kleine ASCII-Buchstaben, Ziffern und `_`, Umlaute ausgeschrieben (`Qualität` →
  `qualitaet`). IDs unterscheiden Groß- und Kleinschreibung: `Einkauf` und `einkauf` wären zwei
  Abteilungen.
- **Verschachteln statt aufzählen.** Nehmen Sie vorhandene Unternehmensgruppen in die
  C4visual-Gruppen auf (in Entra ID: weisen Sie sie der App-Rolle zu), statt viele
  Unternehmensgruppen einzeln zuzuordnen. Der Plan hat dann eine Zeile je Rolle und Abteilung, und
  die Mitgliedschaft wird weiterhin im IdP verwaltet.
- **Halten Sie die Namen exakt.** C4visual vergleicht die Werte aus dem IdP exakt mit den
  Zuordnungen, auch in der Groß- und Kleinschreibung. Mit App-Rollen in Entra ID (unten empfohlen)
  ist der Wert der Wert der App-Rolle, Sie wählen ihn also selbst; mit Sicherheitsgruppen in
  Entra ID ist es die Objekt-ID der Gruppe (eine GUID).
- **Eine Abteilung, die es noch nicht gibt,** kann ihre KeyUser-Gruppe schon haben: Ihre Key-User
  schlagen dann die ersten Dateien der Abteilung vor.

### Durchgespieltes Beispiel: Muster Fertigung

Der Referenz-Arbeitsbereich ([Muster Fertigung](../../../examples/muster-fertigung/README.md)) hat
die Abteilungen `einkauf`, `geschaeftsfuehrung`, `it`, `konstruktion`, `logistik`, `produktion`
und `vertrieb`. Das Qualitätsmanagement (`qualitaet`) soll als Nächstes modelliert werden. Der
Plan:

| Gruppe | Rolle | Abteilung | Mitglieder |
|---|---|---|---|
| `C4visual.Viewer` | `viewer` | — | Die Unternehmensgruppe Alle Mitarbeitenden (verschachtelt), damit jeder Beschäftigte lesen kann |
| `C4visual.KeyUser.Einkauf` | `keyuser` | `einkauf` | Markus Becker |
| `C4visual.KeyUser.Vertrieb` | `keyuser` | `vertrieb` | Julia Schneider |
| `C4visual.KeyUser.Konstruktion` | `keyuser` | `konstruktion` | Ein Konstrukteur |
| `C4visual.KeyUser.Produktion` | `keyuser` | `produktion` | Der Produktionsplaner, der Schichtleiter |
| `C4visual.KeyUser.Logistik` | `keyuser` | `logistik` | Der Lagerleiter, der Schichtleiter |
| `C4visual.KeyUser.Qualitaet` | `keyuser` | `qualitaet` | Der Qualitätsingenieur (die Abteilung steht noch nicht in `main`) |
| `C4visual.Expert` | `expert` | — | Die beiden IT-Architekten |
| `C4visual.Admin` | `admin` | — | Zwei IT-Admins |

Was daraus folgt:

- **Die Geschäftsführung** liest nur: Die Geschäftsführer sind in Alle Mitarbeitenden und damit in
  `C4visual.Viewer`. Ihre Abteilung bekommt keine KeyUser-Gruppe; die Experten pflegen ihre
  Dateien.
- **Die IT** pflegt den Katalog, und dafür braucht es die Rolle Experte (ein Key-User darf nur
  Dateien unter seinem eigenen `departments/<id>/` vorschlagen). Die IT-Architekten sind also in
  `C4visual.Expert`, und die Abteilung `it` braucht keine KeyUser-Gruppe.
- **Der Schichtleiter** ist in den KeyUser-Gruppen von Produktion und Logistik: Key-User beider.
- **Ein IT-Architekt**, der auch in `C4visual.KeyUser.Produktion` ist, ist Experte: Die höchste
  Rolle gewinnt, und ein Experte darf ohnehin jede Datei ändern.
- **Die Leitung des Qualitätsmanagements** hat keine Rolle und keine Gruppe: Ein Experte lädt sie
  zu einem Interview für `qualitaet` ein.
- **Ein externer Berater**, der in keiner Unternehmensgruppe ist, bekommt eine
  [direkte Rolle](#direkte-rollen) (`expert`, für die Dauer des Projekts) und verliert sie in den
  [Schritten beim Austritt](#austritte-offboarding).

In der App sind das neun Zuordnungen, eine je Zeile. Per Skript mit dem lokalen Administrator
angelegt (die Routen stehen unter [Gruppen Rollen zuordnen](#gruppen-rollen-zuordnen)):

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

Mit App-Rollen in Entra ID tragen die App-Rollen diese Namen als Werte, die Zuordnungen sind also
dieselben. Mit Sicherheitsgruppen in Entra ID steht in der Gruppenspalte stattdessen die Objekt-ID
jeder Gruppe.

## Den Identity Provider anbinden

Gleich welcher IdP, C4visual braucht dasselbe:

| Was | Wert |
|---|---|
| Anwendungstyp | Eine Webanwendung mit dem Authorization Code Flow: ein vertraulicher Client mit Secret (ein öffentlicher Client nur mit PKCE funktioniert auch). C4visual sendet immer PKCE (S256) und eine Nonce |
| Redirect-URL | `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback` |
| Redirect-URL nach der Abmeldung | `<C4V_PUBLIC_URL>/login?signedOut=true`, genau so geschrieben (mit Query): Nach einer Abmeldung schickt der IdP den Browser dorthin, und die Seite meldet „Sie sind abgemeldet.“, statt die nächste Anmeldung zu starten. `C4V_OIDC_POST_LOGOUT_REDIRECT_URL` legt eine andere fest; eine Seite, die eine Sitzung braucht (etwa `<C4V_PUBLIC_URL>/`), schickt den Browser gleich zurück zum IdP |
| Scopes | Standardmäßig `openid profile email` (`C4V_OIDC_SCOPES`) |
| Claims | `sub`; `name` (oder `preferred_username`) und `email` für die Anzeige, `email` außerdem als Adresse der [Benachrichtigungs-Mails](email-notifications.md), wenn eingerichtet; die Gruppen oder Rollen in dem Claim, den `C4V_OIDC_GROUPS_CLAIM` nennt (standardmäßig `groups`), als Liste von Strings oder als ein String. Fehlt dieser Claim im ID-Token, fragt C4visual den Userinfo-Endpunkt |

`C4V_PUBLIC_URL` ist die Adresse, die die Menschen öffnen, etwa `https://c4visual.example.com`. Die
Einstellungen kommen in die `.env` neben `compose.yaml`; `docker compose up -d` übernimmt sie. Jede
Variable ist in [`.env.example`](../../../.env.example) erklärt, die Feinheiten im Einzelnen in
[`apps/server/.env.example`](../../../apps/server/.env.example).

### Microsoft Entra ID

Empfohlen mit App-Rollen: Sie wählen ihre Werte, es gibt keine Grenze für die Zahl der Gruppen,
und nur die Menschen, die der App zugewiesen sind, können sich anmelden. Im Microsoft Entra Admin
Center (<https://entra.microsoft.com>):

1. **Die App registrieren.** Identity → Applications → App registrations → *New registration*:
   - Name: `C4visual`.
   - Supported account types: *Accounts in this organizational directory only* (Single Tenant).
   - Redirect URI: Plattform *Web*, `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback`.

   *Register*. Notieren Sie auf der Overview-Seite der App die *Application (client) ID* und die
   *Directory (tenant) ID*.
2. **Die URL nach der Abmeldung ergänzen.** Authentication → unter *Web* *Add URI*:
   `<C4V_PUBLIC_URL>/login?signedOut=true`. Entra ID akzeptiert eine URL nach der Abmeldung nur,
   wenn sie auch eine Web-Redirect-URI der App ist; Query-Strings sind bei Single-Tenant-Apps
   erlaubt. Lassen Sie *Access tokens* und *ID tokens* unter Implicit Grant ohne Haken. *Save*.
3. **Ein Client-Secret anlegen.** Certificates & secrets → Client secrets → *New client secret*,
   mit einem Ablaufdatum (höchstens 24 Monate). Kopieren Sie seinen **Value** (nicht die Secret
   ID): Er wird nur einmal angezeigt. Tragen Sie das Ablaufdatum in den IT-Kalender ein; ein
   abgelaufenes Secret stoppt jede Anmeldung.
4. **Die Anmelde-Scopes erlauben.** API permissions: Behalten Sie `User.Read`, fügen Sie Microsoft
   Graph, delegiert, `openid`, `profile` und `email` hinzu, dann *Grant admin consent for
   <tenant>*, damit die Benutzer nicht um ihre Zustimmung gebeten werden.
5. **Die App-Rollen anlegen.** App roles → *Create app role*, einmal je Zeile des
   [Plans](#durchgespieltes-beispiel-muster-fertigung): ein Anzeigename (etwa C4visual Key-User Einkauf),
   erlaubte Mitgliedstypen *Users/Groups*, der Wert genau wie im Plan
   (`C4visual.KeyUser.Einkauf`), eine Beschreibung, aktiviert.
6. **Menschen zuweisen.** Enterprise applications → `C4visual`:
   - Properties: *Assignment required?* **Yes**, damit sich nur zugewiesene Menschen anmelden
     können. *Save*.
   - Users and groups → *Add user/group*: die Gruppe (oder die Benutzer) wählen, die App-Rolle
     wählen, *Assign*. Gruppen zuzuweisen braucht Entra ID P1 oder P2; ohne diese Lizenz weisen
     Sie Benutzer zu.
7. **C4visual einrichten** in `.env`, dann `docker compose up -d`:

   ```sh
   C4V_OIDC_PROVIDER=entra-id
   C4V_OIDC_ENTRA_TENANT_ID=<Directory (tenant) ID>
   C4V_OIDC_CLIENT_ID=<Application (client) ID>
   C4V_OIDC_CLIENT_SECRET=<secret value>
   C4V_OIDC_GROUPS_CLAIM=roles
   ```

   Die Tenant-ID ist die GUID, nicht der Domänenname und nicht `common`: Nur Benutzer Ihres eigenen
   Tenants dürfen sich anmelden. Für eine nationale Cloud setzen Sie statt der Tenant-ID
   `C4V_OIDC_ISSUER` (etwa `https://login.microsoftonline.us/<tenant>/v2.0`).
8. **Die Werte der App-Rollen** Rollen zuordnen: [Gruppen Rollen zuordnen](#gruppen-rollen-zuordnen).
   Entra ID schreibt die Werte der zugewiesenen App-Rollen einer Person in den Claim `roles` des
   ID-Tokens.

**Mit Sicherheitsgruppen statt App-Rollen.** Token configuration → *Add groups claim* →
*Security groups*, für das ID-Token *Group ID*; lassen Sie `C4V_OIDC_GROUPS_CLAIM` leer (Standard
ist `groups`) und ordnen Sie die **Objekt-ID** jeder Gruppe zu (eine GUID, auf der Overview-Seite
der Gruppe zu sehen), nicht ihren Namen. Ein Benutzer in mehr als 200 Gruppen bekommt gar keinen
Gruppen-Claim (der sogenannte Overage): C4visual gibt dann keine zugeordnete Rolle und schreibt
`oidc groups overage` ins Log. Vermeiden Sie das mit *Groups assigned to the application* (braucht
P1), oder nutzen Sie App-Rollen.

### Keycloak

In der Admin-Konsole von Keycloak, im Realm des Unternehmens (hier `werk`):

1. **Den Client anlegen.** Clients → *Create client*:
   - Client type *OpenID Connect*, Client ID `c4visual`. *Next*.
   - Capability config: *Client authentication* **On** (ein vertraulicher Client), *Standard flow*
     an, *Direct access grants* aus. *Next*.
   - Login settings: Root URL `<C4V_PUBLIC_URL>`, *Valid redirect URIs*
     `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback`, *Valid post logout redirect URIs*
     `<C4V_PUBLIC_URL>/login?signedOut=true`. *Save*.
2. **PKCE verlangen** (optional; C4visual sendet es immer): im Reiter Advanced des Clients →
   *Proof Key for Code Exchange Code Challenge Method* `S256`. *Save*.
3. **Das Secret kopieren.** Reiter Credentials des Clients → *Client secret*.
4. **Die Gruppen** des [Plans](#durchgespieltes-beispiel-muster-fertigung) unter Groups anlegen und ihre
   Mitglieder hinzufügen (oder sie über eine LDAP User Federation mit einem Group Mapper aus dem
   Active Directory holen). Halten Sie die Namen innerhalb des Realms eindeutig.
5. **Die Gruppen ins Token bringen.** Reiter *Client scopes* des Clients → `c4visual-dedicated` →
   *Configure a new mapper* (oder *Add mapper* → *By configuration*) → *Group Membership*:
   - Name und *Token Claim Name*: `groups`.
   - *Full group path* **aus**, damit der Claim `C4visual.Admin` trägt, nicht `/C4visual.Admin`
     (ist er an, ordnen Sie die vollen Pfade zu).
   - *Add to ID token* an, *Add to userinfo* an. *Save*.
6. **C4visual einrichten** in `.env`, dann `docker compose up -d`:

   ```sh
   C4V_OIDC_PROVIDER=generic
   C4V_OIDC_ISSUER=https://keycloak.example.com/realms/werk
   C4V_OIDC_CLIENT_ID=c4visual
   C4V_OIDC_CLIENT_SECRET=<client secret>
   ```

   Der Issuer ist genau der `issuer` aus
   `https://keycloak.example.com/realms/werk/.well-known/openid-configuration` (Keycloak vor
   Version 17: `/auth/realms/werk`); nur https. `C4V_OIDC_GROUPS_CLAIM` bleibt leer (`groups`).
7. **Die Gruppennamen** Rollen zuordnen: [Gruppen Rollen zuordnen](#gruppen-rollen-zuordnen).

**Mit Realm-Rollen statt Gruppen.** Legen Sie Realm-Rollen mit den Namen aus dem Plan an, setzen
Sie `C4V_OIDC_GROUPS_CLAIM=realm_access.roles` und schalten Sie *Add to ID token* für den Mapper
*realm roles* ein (Client scopes → `roles` → Mappers): Standardmäßig schreibt Keycloak Realm-Rollen
nur ins Access-Token.

### AD FS

Für ein Active Directory im eigenen Haus. Braucht **AD FS 2019** (Windows Server 2019) oder neuer,
weil C4visual immer PKCE verwendet. Der Userinfo-Endpunkt von AD FS liefert nur `sub`, also müssen
Name, E-Mail-Adresse und Gruppen im ID-Token kommen: Die Web API unten stellt sie aus, und der Scope
`allatclaims` kopiert sie ins ID-Token. Die Schritte folgen der AD-FS-Dokumentation von Microsoft
und wurden noch nicht auf einer AD-FS-Farm ausprobiert:
Prüfen Sie die erste Anmeldung wie
[unten](#die-erste-anmeldung-prüfen) beschrieben. In AD FS Management:

1. **Die Anwendungsgruppe anlegen.** Application Groups → *Add Application Group*: Name
   `C4visual`, Vorlage *Server application accessing a web API*. *Next*.
2. **Server application.** Notieren Sie den *Client Identifier* (eine GUID). Fügen Sie beide
   Redirect-URIs hinzu: `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback` und
   `<C4V_PUBLIC_URL>/login?signedOut=true` (AD FS schickt den Browser nach einer Abmeldung nur zu
   einer registrierten Redirect-URI zurück und vergleicht sie exakt). *Next*.
3. **Application credentials.** *Generate a shared secret* und kopieren: Es wird nur einmal
   angezeigt. *Next*.
4. **Web API.** Identifier: der **Client Identifier** aus Schritt 2, derselbe Wert; *Add*. *Next*.
5. **Access control policy.** *Permit everyone* oder *Permit specific group* mit einer Gruppe der
   Menschen, die sich überhaupt anmelden dürfen. *Next*.
6. **Application permissions.** Für die Server application die erlaubten Scopes `openid` und
   `allatclaims`. *Next*, *Close*.
7. **Die Claims ausstellen.** Öffnen Sie die Anwendungsgruppe → die Web API → Issuance Transform
   Rules → *Add Rule* → *Send LDAP Attributes as Claims*: Regelname `C4visual`, Attributspeicher
   *Active Directory* und diese Zeilen (die ausgehenden Claim-Typen von Hand eintippen; die Liste ist
   editierbar):

   | LDAP-Attribut | Ausgehender Claim-Typ |
   |---|---|
   | Display-Name | `name` |
   | E-Mail-Addresses | `email` |
   | Token-Groups - Unqualified Names | `groups` |

   *Finish*, *OK*. Die letzte Zeile sendet jede Sicherheitsgruppe des Benutzers, verschachtelte
   eingeschlossen, mit Namen. Um nur die C4visual-Gruppen zu senden, lassen Sie diese Zeile weg und
   fügen eine zweite Regel hinzu, *Send Claims Using a Custom Rule*:

   ```text
   c:[Type == "http://schemas.microsoft.com/ws/2008/06/identity/claims/windowsaccountname", Issuer == "AD AUTHORITY"]
     => add(store = "Active Directory", types = ("http://schemas.xmlsoap.org/claims/Group"), query = ";tokenGroups;{0}", param = c.Value);
   c:[Type == "http://schemas.xmlsoap.org/claims/Group", Value =~ "^C4visual\."]
     => issue(Type = "groups", Value = c.Value);
   ```
8. **Die Gruppen** des [Plans](#durchgespieltes-beispiel-muster-fertigung) im Active Directory als
   Sicherheitsgruppen anlegen und ihre Mitglieder hinzufügen (oder die vorhandenen
   Abteilungsgruppen verschachteln).
9. **C4visual einrichten** in `.env`, dann `docker compose up -d`:

   ```sh
   C4V_OIDC_PROVIDER=generic
   C4V_OIDC_ISSUER=https://adfs.example.com/adfs
   C4V_OIDC_CLIENT_ID=<Client Identifier>
   C4V_OIDC_CLIENT_SECRET=<shared secret>
   C4V_OIDC_SCOPES=openid allatclaims
   ```

   Der Issuer ist genau der `issuer` aus
   `https://adfs.example.com/adfs/.well-known/openid-configuration`. `C4V_OIDC_GROUPS_CLAIM` bleibt
   leer (`groups`).
10. **Die Gruppennamen** (ohne die Domäne, etwa `C4visual.Admin`) Rollen zuordnen:
    [Gruppen Rollen zuordnen](#gruppen-rollen-zuordnen).

### IdP mit einer internen CA

Node.js vertraut nur den öffentlichen CAs, die es mitbringt. Stammt das Zertifikat des IdP von
einer Unternehmens-CA (häufig bei AD FS und Keycloak), binden Sie das CA-Zertifikat (PEM) ein und
lassen `NODE_EXTRA_CA_CERTS` darauf zeigen, mit einer `compose.override.yaml` neben `compose.yaml`
(Compose liest sie automatisch):

```yaml
services:
  c4visual:
    environment:
      NODE_EXTRA_CA_CERTS: /etc/c4visual/company-ca.pem
    volumes:
      - /etc/c4visual/company-ca.pem:/etc/c4visual/company-ca.pem:ro
```

Bewahren Sie die PEM-Datei außerhalb des Checkouts auf, wie
[Hinter einem TLS-prüfenden Proxy](install.md#hinter-einem-tls-prüfenden-proxy) beschreibt; der
Override dort enthält diese Zeilen schon.

### Die erste Anmeldung prüfen

Melden Sie sich vor der ersten OIDC-Anmeldung als lokaler Administrator an und ordnen Sie
mindestens Ihre eigene Admin-Gruppe zu ([Gruppen Rollen zuordnen](#gruppen-rollen-zuordnen)). Öffnen
Sie dann `C4V_PUBLIC_URL` in einem privaten Browserfenster und melden Sie sich über den IdP an:

- **Die App öffnet sich** mit Ihrem Namen im Kontomenü: fertig. Melden Sie sich einmal auch als
  Mitglied einer KeyUser-Gruppe an und prüfen Sie, dass „Mein Bereich“ deren Abteilung zeigt.
- **„Meine Interviews“ zeigt die Erklärung zur fehlenden Rolle**, oder ein Link in den
  Arbeitsbereich zeigt **„Kein Zugriff“**: Die Anmeldung hat funktioniert, aber keine Zuordnung hat
  die Gruppen getroffen. Die Startseite behält eigene Einladungen und den Verlauf; ohne solche
  erklärt sie die fehlende Rolle, statt einen nicht verfügbaren KI-Assistenten zu melden. Sehen Sie
  nach, welche Gruppen der Server bei dieser Anmeldung bekommen hat: Öffnen Sie in dem Fenster, in
  dem Sie noch als lokaler Administrator angemeldet sind, **Administration · Personen**
  (`<C4V_PUBLIC_URL>/admin/people`, ein Reiter der Administration und in der
  Befehlspalette) und wählen Sie die Person. Unter ihrem Namen steht die Zeit ihrer letzten
  Anmeldung („Letzte Anmeldung“); der Bereich „IdP-Gruppen“ listet jede Gruppe dieser Anmeldung
  genau so, wie der Claim sie trug, auch die, die keine Zuordnung nennt, und der Bereich „Rollen“
  die direkten Rollen der Person und die Rollen, die passende Zuordnungen geben.
  Nur Admins sehen die Seite; mit der Anmeldesitzung eines Admins antwortet `GET /api/v1/admin/users/<user
  id>/access` mit denselben Gruppen und Zuordnungen, jede andere Rolle bekommt 403.

  Vergleichen Sie die Gruppen Zeichen für Zeichen mit den Zuordnungen: Eine Zuordnung trifft exakt
  und mit Groß- und Kleinschreibung. Eine Objekt-ID aus Entra ID, wo die Zuordnung den Gruppennamen
  nennt, ein voller Gruppenpfad aus Keycloak (`/C4visual.Admin`), wo sie `C4visual.Admin` nennt,
  oder eine andere Schreibweise trifft also nicht. „Bei der letzten Anmeldung kamen keine Gruppen.“
  bedeutet, dass der IdP keine gesendet hat: Prüfen Sie die Claim-Einrichtung oben und
  `C4V_OIDC_GROUPS_CLAIM`.
- **Eine Fehlerseite, oder zurück auf der Anmeldeseite**: `docker compose logs c4visual` sagt,
  warum. `oidc discovery failed`: Der Issuer ist falsch, oder dem Zertifikat des IdP wird nicht
  vertraut (siehe [IdP mit einer internen CA](#idp-mit-einer-internen-ca)). `oidc login failed` mit
  seinem `code` und `detail`: etwa ein falsches Client-Secret oder eine falsche Redirect-URL. Das
  eigene Log des IdP nennt eine abgewiesene Redirect-URL (AD FS: Ereignis 364 im AD FS Admin Log).
- **„Diese Anmeldung ist nicht mehr gültig, etwa weil sie abgelaufen ist oder in einem anderen Tab
  neu begonnen wurde. Melden Sie sich erneut an.“** (`oidc login failed` mit `code` `oidc_state`):
  Der Browser kam von einer IdP-Seite einer älteren Anmeldung zurück, einer, die länger als
  10 Minuten dauerte, in einem anderen Tab neu begonnen oder mit der Zurück-Schaltfläche wieder
  geöffnet wurde. Melden Sie sich erneut an. Ein Browser, der schon angemeldet ist, öffnet
  stattdessen die App (protokolliert als `oidc callback with a stale login state in a signed-in browser`).
- **Gruppenänderungen im IdP** erreichen C4visual bei der nächsten Anmeldung der Person, nicht
  vorher: Eine offene Sitzung behält die Gruppen der letzten Anmeldung, bis sie endet
  (`C4V_SESSION_TTL_HOURS`, standardmäßig 12 Stunden) oder [von einem Admin beendet
  wird](#austritte-offboarding).

## Gruppen Rollen zuordnen

Melden Sie sich als Admin an (zu Beginn als lokaler Administrator,
`<C4V_PUBLIC_URL>/login?method=local`) und öffnen Sie **Administration · Rollen-Zuordnung**
(`<C4V_PUBLIC_URL>/admin/role-mappings`, auch über das Kontomenü und die
Befehlspalette). Für jede Zeile des Plans:

1. „Zuordnung hinzufügen“.
2. „Gruppe“: der Wert genau so, wie der Claim ihn trägt (Entra ID: der Wert der App-Rolle oder die
   Objekt-ID der Gruppe; Keycloak und AD FS: der Name der Gruppe).
3. „Rolle“ und bei einem Key-User die „Abteilung“: eine der Abteilungen von `main` oder, unter
   „Andere Abteilung“, die ID einer Abteilung, die `main` noch nicht deklariert
   (`lower_snake_case`, der Name ihres künftigen Ordners `departments/<id>/` und nicht die ID eines
   Systems, Akteurs, einer Zone oder Anlage von `main`), damit ihre Key-User ihre ersten Dateien
   vorschlagen können. Die Liste markiert eine solche Abteilung mit „nicht in main“.
4. „Hinzufügen“. Eine Zuordnung, die es schon gibt, wird mit „Diese Zuordnung gibt es schon.“
   abgewiesen.

„Entfernen“ fragt zuerst nach und sagt, wer die Rolle verliert; es warnt, wenn die Zuordnung die
letzte ist, die überhaupt jemandem die Rolle Administrator gibt. Zuordnungen gelten ab der
nächsten Anfrage der Person, auch für offene Sitzungen und API-Tokens; die Gruppen sind die der
letzten OIDC-Anmeldung der Person.

Skripte nutzen dieselben Routen (Admins, nur aus einer Anmeldesitzung, nicht mit einem API-Token):
`GET` und `POST /api/v1/admin/role-mappings` (`{"group": "C4visual.KeyUser.Einkauf", "role": "keyuser",
"department": "einkauf"}`) und `DELETE /api/v1/admin/role-mappings/<id>`; das
[durchgespielte Beispiel](#durchgespieltes-beispiel-muster-fertigung) legt seinen Plan so an. Die Routen
nehmen jeden DSL-Bezeichner als Abteilung an (Buchstaben, Ziffern und `_`, nicht mit einer Ziffer
beginnend, höchstens 64 Zeichen), auch einen, der von der Konvention `lower_snake_case` abweicht,
etwa `Einkauf`, und sie lassen reservierte DSL-Schlüsselwörter wie `department` durch, die kein
Arbeitsbereich deklarieren kann; nur der Dialog besteht auf der Konvention und weist die
Schlüsselwörter ab.

## Direkte Rollen

**Administration · Direkte Rollen** (`<C4V_PUBLIC_URL>/admin/role-assignments`,
ebenfalls ein Reiter der Administration und in der Befehlspalette) gibt einer Person eine Rolle,
unabhängig von ihren Gruppen: einem Berater, der in keiner IdP-Gruppe ist, oder einer Vertretung
für ein paar Wochen.

1. „Rolle zuweisen“.
2. „Person“: Jeder, der sich mindestens einmal angemeldet hat, steht in der Liste; bitten Sie die
   Person also, sich zuerst anzumelden.
3. „Rolle“ und bei einem Key-User die Abteilung, wie bei einer Zuordnung. „Zuweisen“.

„Entfernen“ fragt zuerst nach. Die wirksame Rolle einer Person ist die höchste ihrer direkten und
ihrer zugeordneten Rollen; eine direkte Rolle kann eine Rolle also anheben, aber nie absenken: Um
eine zugeordnete Rolle zu entziehen, nehmen Sie die Person aus der IdP-Gruppe. Auch die eigene
Administrator-Rolle des lokalen Administrators ist eine direkte Rolle; entfernt, kommt sie bei
seiner nächsten Anmeldung zurück.

Halten Sie direkte Rollen für Ausnahmen bereit und notieren Sie, warum und bis wann: Anders als
Gruppen enden sie nicht, wenn die Person das Unternehmen verlässt (siehe
[Austritte](#austritte-offboarding)).

Die Routen für Skripte: `GET` und `POST /api/v1/admin/role-assignments` (`{"userId": "<id>",
"role": "keyuser", "department": "einkauf"}`; die Benutzer-IDs stehen in den `users` der Liste) und
`DELETE /api/v1/admin/role-assignments/<id>`, für Admins nur aus einer Anmeldesitzung.

## Eine Anmeldemethode ändern oder entfernen

Bei jedem Start meldet der Server die Benutzer ab, die sich mit den aktuellen Einstellungen nicht
mehr anmelden können, und **widerruft ihre API-Tokens**: lokale Benutzer außer
`C4V_ADMIN_USERNAME` (nach einer Umbenennung; alle, wenn der lokale Administrator abgeschaltet
ist), lokale Konten, solange sie ausgeschaltet sind (`C4V_LOCAL_ACCOUNTS=false`, oder `auto`,
sobald ein Firmen-Login eingerichtet ist), und OIDC-Benutzer eines Issuers, der nicht mehr
eingerichtet ist (nachdem sich `C4V_OIDC_ISSUER` oder `C4V_OIDC_ENTRA_TENANT_ID` geändert hat;
alle, wenn OIDC abgeschaltet ist). Das Log hat je widerrufenem Token eine Warnung, `api token revoked: sign-in provider no
longer configured`, mit dem Namen des Tokens (der meist den Client nennt), der Benutzer-ID des
Eigentümers und dem Anbieter. Die Tabelle `users` in PostgreSQL ordnet die Benutzer-ID dem
Anzeigenamen und dem `subject` des Eigentümers zu (lokaler Benutzername oder OIDC-`sub`).

Widerrufene Tokens bleiben widerrufen, wenn die alte Einstellung zurückkommt; ihre Eigentümer legen
neue an. Probieren Sie einen anderen IdP also auf einer Testinstallation aus, nicht durch Hin- und
Herschalten der produktiven. Ein neues Client-Secret ändert den Issuer nicht und widerruft nichts.

## Austritte (Offboarding)

Nehmen Sie C4visual in die Austritts-Checkliste des Unternehmens auf
([ADR-0024](../../adr/0024-api-tokens-and-git-access.md)). Deaktivieren oder entfernen Sie die
Person im IdP, damit sie sich nicht wieder anmelden kann; gehen Sie dann in C4visual die Schritte
unten durch. Administration · Personen (`/admin/people`) zeigt den Zugriff einer Person
an einer Stelle: ihre direkten Rollen und die Rollen, die ihre IdP-Gruppen ihr geben, die Gruppen
ihrer letzten Anmeldung, ihre offenen Sitzungen und ihre API-Tokens, und bietet jeden Schritt für
diese Person an (`GET /api/v1/admin/users/<user id>/access` antwortet mit den Gruppen, den
passenden Rollen-Zuordnungen und der Zahl der offenen Sitzungen). Die Schritte einzeln, in
dieser Reihenfolge: Wer noch angemeldet ist, kann ein neues API-Token erstellen, daher enden die
Sitzungen, bevor Sie die Tokens widerrufen.

1. **Ihre Anmeldesitzungen beenden:** Administration · Direkte Rollen (`/admin/role-assignments`),
   „Sitzungen beenden“, die Person wählen, „Sitzungen beenden“. Jeder Browser der Person
   wird ab seiner nächsten Anfrage abgemeldet.
   Ohne diesen Schritt behält eine offene Sitzung die IdP-Gruppen der letzten Anmeldung der Person,
   bis sie abläuft (`C4V_SESSION_TTL_HOURS`, standardmäßig 12 Stunden). Das ist ein Ereignis
   `sessions-end` im Protokoll, mit der Zahl der beendeten Sitzungen. MCP-Freigaben, aus denen noch
   keine Verbindung wurde, enden mit den Sitzungen; API-Tokens bleiben unberührt (Schritt 2). Beim IdP meldet es die Person nicht ab: Sobald der IdP sie nicht mehr hineinlässt,
   kann sie sich nicht wieder anmelden. Es stoppt auch die
   [Benachrichtigungs-Mails](email-notifications.md) der Person, bis sie sich wieder
   anmeldet: Eine Rolle, die eine IdP-Gruppe gibt, bleibt beim Konto, und eine Mail braucht keine
   Sitzung. Mit der Anmeldesitzung eines Admins (API-Tokens bekommen 403 `session_required`):
   `DELETE /api/v1/admin/users/<user id>/sessions` antwortet mit `{"ended": <count>}`.
2. **Alle ihre Tokens widerrufen:** Administration · API-Tokens (`/admin/api-tokens`),
   nach der Person suchen, „Alle Tokens widerrufen“ unter ihrem Namen (ein einzelnes Token: sein
   „Widerrufen“). Das löscht jedes Token der Person, auch abgelaufene, und die MCP-Freigaben, aus
   denen noch keine Verbindung wurde; jeder Widerruf ist ein Ereignis `token-revoke` im Protokoll. Mit der Anmeldesitzung eines Admins (API-Tokens bekommen
   403 `session_required`): `DELETE /api/v1/admin/users/<user id>/api-tokens` antwortet mit
   `{"revoked": <count>}`.
3. **Ihre direkten Rollen entfernen:** auf der Seite aus Schritt 1 (Administration · Direkte Rollen)
   „Entfernen“ bei jeder Zeile der Person; jedes Entfernen ist ein Ereignis
   `role-assignment-delete`.

Die Person nur im IdP zu entfernen genügt nicht: OIDC-Gruppen werden nur bei der Anmeldung
aufgefrischt, also behalten ihre offenen Sitzungen und ihre Tokens die Gruppen (und die ihnen
zugeordneten Rollen) ihrer letzten Anmeldung, bis jede Sitzung endet oder abläuft und jedes Token
abläuft oder widerrufen wird, und direkte Rollen hängen überhaupt nicht vom IdP ab. Ist Mail
eingerichtet, bekäme das Konto außerdem Benachrichtigungs-Mails, solange es eine Rolle hat;
Schritt 1 stoppt sie.

**Jemand wechselt in eine andere Abteilung:** Ändern Sie die Gruppen im IdP und beenden Sie die
Sitzungen der Person (Schritt 1). Die neuen Gruppen gelten ab ihrer nächsten Anmeldung, für ihre
Sitzungen und ihre API-Tokens gleichermaßen; bis dahin behalten beide die Gruppen der letzten
Anmeldung, und die Person bekommt keine Benachrichtigungs-Mails.

Eine ganze Anmeldemethode zu entfernen widerruft beim nächsten Start die Tokens ihrer Benutzer
(siehe [Eine Anmeldemethode ändern oder entfernen](#eine-anmeldemethode-ändern-oder-entfernen)).

**Ein Austritt mit lokalem Konto:** Administration · Lokale Konten, „Deaktivieren“ in der Zeile
der Person. Dieser eine Schritt verweigert ihre Anmeldung, beendet ihre Sitzungen und widerruft
ihre API-Tokens und MCP-Verbindungen; entfernen Sie auch ihre direkten Rollen, wenn das Konto nie
wieder genutzt wird.
