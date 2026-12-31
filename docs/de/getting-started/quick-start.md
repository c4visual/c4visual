# In 5 Minuten ausprobieren

<p class="lead">C4visual mit einem erfundenen Beispielunternehmen auf dem eigenen Rechner starten. Drei Befehle, nichts einzustellen.</p>

Das ist zum Umsehen gedacht. Um C4visual für Ihr Unternehmen zu installieren, folgen Sie
[C4visual installieren](../operate/install.md).

## Was Sie brauchen

- Docker mit dem Compose-Plugin v2: Docker Engine 23 oder neuer unter Linux, oder Docker Desktop unter
  Windows oder macOS.
- Etwa 2 GB freien Arbeitsspeicher.

Sonst nichts: kein Node, keine Datenbank, kein Konto.

## C4visual starten

*1. Die Datei des Schnellstarts holen.*

```sh
curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/compose.quickstart.yaml
```

Diese eine Datei ist alles, was der Schnellstart braucht; kein Checkout. In Windows PowerShell 5
schreiben Sie `curl.exe` statt `curl`.

*2. Starten.*

```sh
docker compose -f compose.quickstart.yaml up -d
```

Der erste Start lädt das veröffentlichte Image herunter, `ghcr.io/c4visual/c4visual` in der Version,
die die Datei nennt, und PostgreSQL; spätere Starts dauern Sekunden. Er schreibt auch seine
Geheimnisse (das Sitzungsgeheimnis, das Datenbankpasswort, das Passwort des Administrators und ein
Passwort je [Anmeldung](#als-jemand-anderes-anmelden)) in ein Docker-Volume und behält sie. Es gibt
keine `.env`-Datei zu bearbeiten.

::: info Ein signiertes Image
Jedes Release-Image ist signiert. Ob das Image, das Sie starten, das vom Projekt veröffentlichte ist,
prüfen Sie wie in [Das Image prüfen](../operate/install.md#das-image-prüfen). Um es stattdessen aus
dem Quellcode zu bauen, siehe [Aus dem Quellcode bauen](#aus-dem-quellcode-bauen).
:::

*3. Nach Adresse und Passwörtern fragen.*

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
quickstart-1  |   login:    vertrieb    8a0b-…  Julia Schneider, Key user of Sales (Vertrieb)
quickstart-1  |   login:    einkauf     c41f-…  Markus Becker, Key user of Purchasing (Einkauf)
quickstart-1  |   login:    management  07d2-…  Dr. Klaus Richter, Viewer (read only)
```

Jeder Start schreibt dieselben Zeilen: die Adresse, den Administrator `admin` und sein Passwort, dann
eine Anmeldung je Rolle mit Benutzername, Passwort, Person und Rolle.

Die App antwortet nur auf diesem Rechner (`127.0.0.1`).

::: tip Port 3000 belegt?
Setzen Sie für beide Befehle einen anderen Port, etwa `C4V_HTTP_PORT=3100` (PowerShell:
`$env:C4V_HTTP_PORT = "3100"`).
:::

## Das Beispielunternehmen laden

1. Öffnen Sie <http://127.0.0.1:3000>. Lädt die Seite noch nicht, startet der Server noch:
   `docker compose -f compose.quickstart.yaml ps` zeigt nach einigen Sekunden `healthy`.
2. Melden Sie sich als `admin` mit dem Passwort aus dem Log an.
3. Die Landschaft ist leer. Drücken Sie unter ihrem Text **Beispielunternehmen laden**, wählen Sie **Deutsch** oder **Englisch** und
   bestätigen Sie. Namen, Prozesse und Anleitungen sind dann in dieser Sprache, und sie lässt sich später nicht ändern. Diese Seite nennt
   die Dinge wie das deutsche.

Ein paar Sekunden später zeigt die Landschaft Muster Antriebstechnik, einen erfundenen Hersteller von
Getrieben, Getriebemotoren und Servoantrieben mit etwa 600 Beschäftigten: 20 Abteilungen entlang
Lead-to-Cash, 79 Prozesse, 39 Systeme und 9 lokale Werkzeuge, ihre Schnittstellen und den Shopfloor
seiner zwei Werke.

## Als jemand anderes anmelden

Der Schnellstart hat keine Unternehmensanmeldung, also melden sich die Personen mit lokalen Konten an
([Anmeldung](../operate/sign-in.md#ohne-firmen-login)). Mit dem
Beispielunternehmen kommen seine Personen, eine fertige Anmeldung je Rolle:

| Benutzername | Person | Rolle |
|---|---|---|
| `expert` | Thomas Wagner | Experte: modelliert die Architektur und prüft Vorschläge |
| `vertrieb` | Julia Schneider | Key-User Vertrieb: schlägt Änderungen für ihre Abteilung vor |
| `einkauf` | Markus Becker | Key-User Einkauf: schlägt Änderungen für seine Abteilung vor |
| `management` | Dr. Klaus Richter | Betrachter: liest alles, ändert nichts |

Öffnen Sie ein privates Fenster oder einen anderen Browser und melden Sie sich mit einem Benutzernamen
und seinem Passwort aus `docker compose -f compose.quickstart.yaml logs quickstart` an. Als `vertrieb`
zeigt **Mein Bereich** den Vertrieb, und eine Änderung, die Julia dort vorschlägt, wartet unter
**Prüfung** auf `expert` oder `admin`. Als `management` liest Dr. Klaus Richter jede Ansicht, schlägt
aber nichts vor.

- Die Anmeldungen kommen mit dem Beispielunternehmen: Das Laden legt sie als letzten Schritt an,
  fertig zum Gebrauch. Bis dahin meldet sich keine davon an. Legen Sie stattdessen Ihr eigenes
  Unternehmen an (mit **Eigenes Unternehmen anlegen**, einem Import, einem Upload oder einem ersten
  Speichern), kommen sie nie, und `admin` bleibt das einzige Konto.
- Die Passwörter bleiben über `down` und `up` erhalten, ebenso die Konten, wie `admin` sie
  hinterlassen hat. Nach `down -v` erzeugt der nächste Start neue.
- `admin` verwaltet die Konten wie jedes andere: Ihre Initialen oben rechts, **Administration**, dann
  **Lokale Konten**. **Passwort zurücksetzen** gibt einer Anmeldung ein Einmalpasswort, das die Person
  bei der nächsten Anmeldung ersetzt; **Konto anlegen** fügt eine weitere Person hinzu.

## Zwei Minuten umsehen

- *Die Landschaft.* Die Zahlen oben zählen, was auffällt: manuelle Schnittstellen,
  Schatten-IT zu prüfen, Medienbrüche. Ein Doppelklick auf ein System zeigt seinen Kontext.
- *Drei Zielgruppen.* Wechseln Sie den **Ansichtsmodus** zwischen **Management**, **Key-User** und
  **Expert**: dasselbe Modell, für andere Lesende gezeichnet. DE / EN und das Design stehen daneben.
- *Ist und Soll.* Klicken Sie oben links auf `main`, wählen Sie `scenario/soll-2027` und schalten Sie
  auf der Landschaft **Änderungen zeigen** ein: was das Szenario hinzufügt, ändert und entfernt.
- *Ein Prozess.* **Prozesse**, dann Order-to-Cash: das BPMN-Diagramm mit den Systemen und Daten jedes
  Schritts, über sechs Abteilungen.
- *Eine Anleitung.* **Anleitungen**, dann Bestellung anlegen: der Text mit seinem Bild, wer ihn übernommen hat und zu welchem
  Schritt er gehört. **Drucken** setzt einen QR-Code dazu; auf dem Server Ihres Unternehmens öffnet er die Fassung,
  die an dem Tag gilt.
- *Was andere geschrieben haben.* <kbd>Strg K</kbd>, dann ERP: Unter **Wissen** stehen auf seiner Seite die eigene Anleitung des
  Unternehmens und darunter, **Vom Hersteller**, das Wiki eines erfundenen Herstellers.
- *Suche.* <kbd>Strg K</kbd> (<kbd>⌘ K</kbd> auf dem Mac) findet jedes System, jeden Prozess und jedes
  Stammdaten-Objekt, Wörter in den Anleitungen und den Code eines Befunds.

Der [Rundgang mit dem Beispielunternehmen](tour.md) dauert etwa 30 Minuten und zeigt auch Vorschläge,
die Prüfung, den Editor und den Import. [Die Unternehmensarchitektur lesen](../use/read-the-architecture.md)
erklärt jede Ansicht.

## Den KI-Assistenten ausprobieren

Der Interview-Assistent braucht einen eigenen API-Schlüssel von Anthropic (`sk-ant-…`; die Nutzung
wird diesem Konto berechnet). Der Schnellstart gibt dem Server keinen Schlüssel, und ein in der Shell
gesetzter Schlüssel erreicht ihn nicht: **Administration**, **KI-Assistent** bittet dann, den
Schlüssel auf dem Server zu hinterlegen. Geben Sie ihm einen über eine Override-Datei:

1. Speichern Sie den Schlüssel in einer eigenen Datei außerhalb des Repositorys, der Schlüssel als
   einzige Zeile, etwa `C:/Users/you/.c4visual/anthropic-api-key` (unter Linux lesbar für uid 1000,
   den Benutzer des Images).
2. Schreiben Sie `compose.ai.local.yaml` neben `compose.quickstart.yaml`, mit dem absoluten Pfad
   dieser Datei als `source` (Git ignoriert `compose.*.local.yaml`, sie wird also nie committet):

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

3. Starten Sie mit beiden Dateien. Jedes spätere `up` braucht beide; `logs`, `ps` und `down` gehen mit
   der ersten allein. (Aus dem [Quellcode gebaut](#aus-dem-quellcode-bauen), bekommt `up` auch
   `-f compose.build.yaml`.)

   ```sh
   docker compose -f compose.quickstart.yaml -f compose.ai.local.yaml up -d
   ```

4. Öffnen Sie als `admin` **Administration**, **KI-Assistent** und drücken Sie **Verbindung prüfen**:
   Die Antwort ist **Verbindung in Ordnung**. Dann setzen Sie das Häkchen **KI-Assistent aktivieren**
   und drücken **Einstellungen speichern**. Nun lädt `admin` oder `expert` unter **Prüfung**,
   **Interviews** jemanden ein, und `vertrieb` oder `einkauf` beginnt eines in **Mein Bereich**
   ([Das Abteilungsinterview](../use/interview.md)).

Der Schlüssel bleibt in seiner Datei: Er steht weder in einer Compose-Datei noch in der Shell-Historie
noch im Log. Ein Interview sendet den Teil des Beispielunternehmens, der die Abteilung betrifft, und
die Antworten an Anthropic ([was gesendet wird](../operate/ai-assistant.md#was-an-anthropic-gesendet-wird)). Hinter einem Proxy, der TLS prüft, braucht der Server zusätzlich die CA Ihres
Unternehmens: Ergänzen Sie die Zeilen aus
[Hinter einem TLS-prüfenden Proxy](../operate/install.md#hinter-einem-tls-prüfenden-proxy) in
derselben Override-Datei.

## Anhalten und entfernen

```sh
docker compose -f compose.quickstart.yaml down       # anhalten; Daten und Passwörter bleiben
docker compose -f compose.quickstart.yaml up -d      # wieder starten
docker compose -f compose.quickstart.yaml down -v    # anhalten und Daten und Geheimnisse entfernen
```

Nach `down -v` ist der nächste Start eine neue, leere Installation mit neuen Passwörtern.

## Aus dem Quellcode bauen

Um den Code eines Checkouts statt des veröffentlichten Images zu starten (einen Branch, eine eigene
Änderung), holen Sie den Code und starten den Schnellstart mit `compose.build.yaml` als zweiter
Datei, die das Image aus dem Checkout baut:

```sh
git clone https://github.com/c4visual/c4visual.git c4visual && cd c4visual
docker compose -f compose.quickstart.yaml -f compose.build.yaml up -d --build
```

Der Build dauert je nach Rechner und Netz einige Minuten (etwa eine Minute auf einer schnellen
Workstation). Jedes spätere `up` braucht beide Dateien; `logs`, `ps` und `down` gehen mit der ersten
allein. **Über C4visual** im Kontomenü sagt dann, dass der Commit unbekannt ist. Damit es den Commit
nennt, bauen Sie zuerst mit ihm und starten dann:

```sh
docker compose -f compose.quickstart.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
docker compose -f compose.quickstart.yaml -f compose.build.yaml up -d
```

## Was der Schnellstart nicht ist

- *Keine Installation für ein Unternehmen.* Er antwortet auf `127.0.0.1` über einfaches http, die
  Passwörter liegen in einem Docker-Volume und im Log, und nichts wird gesichert. Für Ihr Unternehmen
  folgen Sie [C4visual installieren](../operate/install.md): eigener Hostname und TLS,
  Anmeldung über Ihre Unternehmensanmeldung, Sicherungen. Eine Installation aus `compose.yaml` legt
  keine Anmeldungen der Demo-Personen an.
- *Nicht bereit für eigene Handbücher oder ein Wiki.* Er läuft ohne den [Wissens-Container](../operate/knowledge-container.md), der
  sie liest, und seine Suche geht nur nach Wörtern. Eine zweite Datei [bringt den Container dazu](../operate/knowledge-container.md#schnellstart), für 2 GB Speicher.
- *Nicht die vorbereitete Demo.* `pnpm demo` im Repository ergänzt offene Vorschläge und ein fertiges
  Interview derselben Personen und braucht Node und pnpm ([Eine Demo fürs
  Team](../operate/demo.md#eine-eigene-vorbereitete-demo-aus-einem-checkout)).
- *Keine öffentliche Demo.* Eine Demo, die anonyme Besucher aus dem Internet öffnen dürfen, ist der
  [öffentliche Demo-Modus](../operate/public-demo.md).
