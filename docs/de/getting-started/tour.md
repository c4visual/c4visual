# Rundgang mit dem Beispielunternehmen

<p class="lead">Etwa dreißig Minuten durch das Beispielunternehmen Muster Antriebstechnik, in vier Rollen: die Landschaft und die Ansichten, der heutige Stand gegen einen Plan und einen Snapshot, die Vorschläge einer Key-Userin, ihre Prüfung durch die IT, ein Szenario und ein Tabellen-Import.</p>

Der Rundgang zeigt jede Aufgabe einmal. Die Anleitungen erklären sie vollständig: [Die
Unternehmensarchitektur lesen](../use/read-the-architecture.md), [Kennzahlen](../use/kpis.md), [Den
eigenen Bereich pflegen](../use/keep-your-department-current.md), [Das
Abteilungsinterview](../use/interview.md), [Prüfen und entscheiden](../use/review-and-decide.md),
[Szenarien](../use/scenarios.md), [Editor, Git, VS Code und MCP](../model/expert-tools.md) und
[Aus Tabellen importieren](../model/import.md).

## Bevor Sie beginnen

Das Beispielunternehmen gibt es auf Deutsch und auf Englisch. Dieser Rundgang nennt die Dinge wie das deutsche, der
[englische](../../getting-started/tour.md) wie das englische. Wer es lädt, wählt die Sprache, und eine Installation behält sie
([wie](../operate/demo.md#deutsch-oder-englisch)).

Ihre IT nennt Ihnen die Adresse der Demo und sagt, welches Konto Sie nehmen. Öffnen Sie die Adresse im
Browser; eine Kommandozeile brauchen Sie für diesen Rundgang nicht. Die benannten Konten unten gehören
zur vorbereiteten Demo. In einer Testinstallation mit Ihrer Unternehmensanmeldung oder anderen lokalen
Konten nehmen Sie die Konten, die Ihre IT vorbereitet hat.

Für die Übungen mit Vorschlägen, Editor und Import nehmen Sie eine Demo, in die Sie schreiben dürfen.
Hat die IT die nur lesbare Demo neben Ihr eigenes Unternehmen geladen, folgen Sie den Leseteilen und
heben die Schreibübungen für eine Testinstallation auf. Prüfen Sie den Stand oben links, bevor Sie
etwas ändern.

::: info Für alle, die die Demo vorbereiten
[Eine Demo fürs Team](../operate/demo.md) beschreibt drei Wege, sie aufzusetzen. Die
vorbereitete Demo aus einem Checkout bringt die Konten, Vorschläge und das Interview unten mit; wer
das Beispielunternehmen in der App lädt, bekommt Modell, Snapshot und Szenario ohne sie.
:::

### Was die Demo mitbringt

- `main`: Muster Antriebstechnik, wie es heute ist, ein Hersteller von Getrieben, Getriebemotoren und
  Servoantrieben mit etwa 600 Beschäftigten. 20 Abteilungen entlang Lead-to-Cash, 79 Prozesse (22 mit
  BPMN-Diagramm), 39 Systeme und 9 lokale Werkzeuge, der Shopfloor des Hauptwerks und des Montagewerks
  im Ausland. Seine Befunde: sieben Medienbrüche, Schatten-IT in neun Abteilungen, manuelle
  Schnittstellen, zwei OT-Direktzugriffe und zwei Fähigkeitslücken.
- Seine Kennzahlen: der Monatsbericht Geschäftsführung des Controllings mit zwölf Kennzahlen vom
  Auftragseingang bis zur Ausschussquote, die Felder der Stamm- und Bewegungsdaten dahinter und drei
  Kennzahl-Befunde (zwei Kennzahlen namens Umsatz, ein Einkaufsbericht in Excel, eine Kennzahl ohne
  Daten). Woher die Kennzahlen physisch kommen: die Tabellen des ERP, die Konten des CRM und das Data
  Warehouse des gehosteten BI-Dienstes mit sieben Fakttabellen, sodass 15 der 19 Kennzahlen eine
  Quellspalte erreichen. Die Lücken bleiben sichtbar: Die Kundendaten werden ohne vereinbarte
  Schnittstelle aus dem CRM geladen, und vier Kennzahlen sind noch nicht bis zur Quelle belegt.
- Seine zwei Wertströme, der Maschinenauftrag (Neugeschäft, acht Abschnitte von der Anfrage bis
  zur Faktura) und der Aftermarket-Auftrag (Ersatzteile, Austauschantriebe und Service, sechs
  Abschnitte), mit jedem Kernprozess in einem Abschnitt, den Übergaben zwischen den Abteilungen und
  je einem Übergabehinweis.
- Seine 32 Dokumente: Arbeitsanweisungen, zwei Testfälle und eine Anleitung zu den Fehlermeldungen des ERP. Neun haben ihren Text und
  ihre Bilder hier, etwa Bestellung anlegen; die anderen sind Links in eine Dokumentenlenkung.
- Was andere über seine Systeme geschrieben haben, etwa das erfundene Wiki des ERP-Herstellers, auf Englisch und teils auf Deutsch, und die Liste der 300 Tabellen des ERP. Niemand
  im Unternehmen hat sie freigegeben. In der schreibgeschützten Demo neben Ihrem eigenen Unternehmen fehlen sie.
- Der Snapshot `snapshot/ist-2026-q3`: der Stand zum Ende von Q3 2026, bevor das Lagersystem
  Versandaufträge an das Speditionsportal übergab.
- Das Szenario `scenario/soll-2027` (ERP-Konsolidierung Montagewerk): Das kleine eigene ERP des
  Montagewerks wird abgelöst, das Werk plant seine Montageaufträge im zentralen ERP, und der Prüfstand
  meldet über seine Software statt direkt in die Datenbank des ERP. Dazu ein eigenes DWH (Eigenes
  DWH): Die heutigen Berichte laufen auf einem gehosteten BI-Dienst, dessen Vertrag am 30.09.2027
  endet, und ziehen auf eine eigene Plattform um, zusammen mit dem Monatsbericht des Montagewerks aus
  Excel. Und der Einkauf beginnt mit einem neuen ERP (Neues ERP): Der Schritt Bestellung anlegen in Procure-to-Pay läuft
  dort, also sind seine Arbeitsanweisung und sein Testfall zu überarbeiten.
- Nur in der vorbereiteten Demo drei offene Vorschläge unter **Prüfung**:
  - #1 von Julia Schneider,
    `Eigenes Werkzeug „Angebotskalkulation.xlsx“ für Vertrieb erfassen, genutzt von Vertriebsinnendienst`,
    mit einer Rückfrage von Thomas Wagner;
  - #2 von Markus Becker, `Einkaufsleitung: 2 Personen, nutzt EDI-Konverter`;
  - #3, `Interview: Einkauf`, aus Markus Beckers Interview zum Einkauf: der Prozess Lieferanten
    bewerten mit seinem Diagramm und einem offenen Punkt.

### Anmelden

Öffnen Sie die Adresse: Die Anmeldeseite von C4visual fragt nach **Benutzername** und **Passwort**.
Geben Sie einen der Benutzernamen unten mit seinem Passwort ein und klicken Sie auf **Anmelden**. Die
Passwörter gibt Ihnen Ihre IT: Jede Demo-Installation hat ihre eigenen, und wer sie gestartet hat,
findet sie in der Ausgabe von `pnpm demo up` und `pnpm demo status`.

| Benutzername | Person | Rolle | Beginnt im Modus |
|---|---|---|---|
| `admin` | Sabine Hofmann (IT-Leitung) | Admin | **Management** |
| `expert` | Thomas Wagner (Unternehmensarchitekt) | Experte | **Expert** |
| `vertrieb` | Julia Schneider | Key-User Vertrieb | **Key-User** |
| `einkauf` | Markus Becker | Key-User Einkauf | **Key-User** |
| `management` | Dr. Klaus Richter (Geschäftsführer) | Betrachter | **Management** |

Zum Abmelden klicken Sie oben rechts auf Ihre Initialen, dann auf **Abmelden**; die Anmeldeseite sagt
dann **Sie sind abgemeldet.** Für zwei Personen zugleich, etwa eine Key-Userin und einen Experten,
öffnen Sie ein zweites, privates Browserfenster. DE / EN oben wechselt die Sprache; dieser Rundgang
nutzt die deutsche Oberfläche.

## Die Landschaft und die Ansichten

Melden Sie sich als `management` an.

1. **Landschaft** zeigt die **Unternehmenslandschaft**: oben die Zahlen auf einen Blick, darunter
   das Diagramm. Im Modus **Management** beginnt es als Überblick geschlossener Gruppen. Stellen Sie
   über dem Diagramm von **Nach Ebene (ISA-95)** auf **Nach Abteilung** um und klicken Sie sich
   durch: Der Pfeil an der IT öffnet die Abteilung, der am ERP seinen **Systemkontext**, der am ERP
   dort seine Module. Der Pfad über dem Titel führt zurück. **Alle aufklappen** zeigt jedes System;
   ein Klick auf eine Karte zeigt ihre Details.
2. Wechseln Sie oben den **Ansichtsmodus** zwischen **Management**, **Key-User** und **Expert**. Der
   Modus ist eine Darstellung, keine Berechtigung. Im Modus **Expert** erscheinen Kennungen,
   technische Details und der **Editor**.
3. **Prozesse** öffnet mit der **Prozesslandkarte** des Maschinenauftrags: seine acht Abschnitte von
   der Anfrage bis zur Faktura von links nach rechts, eine Zeile je Abteilung. Klicken Sie in der
   Zeile Angebotswesen und Kalkulation auf Angebot konfigurieren und kalkulieren: Sein Vorgänger und
   sein Nachfolger werden markiert, und die Angaben unter der Karte nennen sie. Das Abzeichen
   **Reifegrad 8,6 / 10** über der Karte zeigt mit einem Klick, wie
   vollständig der Wertstrom beschrieben ist; in den Modi **Key-User** und **Expert** auch, was ihn Punkte kostet. Die Zeile **Was hilft als Nächstes?** ganz oben nennt, was Zeit kostet und wer es lösen kann. Wechseln Sie mit **Wertstrom** in der Ecke der Karte zum
   Aftermarket-Auftrag, dem Geschäft mit Ersatzteilen und Service. Im Modus **Key-User** trägt eine
   Karte **1 Hinweis**: eine Übergabe, die die Datenflüsse nahelegen, die aber niemand eingetragen
   hat ([Die Prozesslandkarte lesen](../use/process-map.md)).
4. Öffnen Sie unter der Karte Order-to-Cash: unter **Ablauf** das BPMN-Diagramm mit System und
   Daten jedes Schritts, darunter der **Systemweg**. Der Prozess läuft durch sechs Abteilungen, vom
   Vertriebsinnendienst bis zum Versand. Der Schritt vom Auftrag im ERP zum Montageauftrag im eigenen
   ERP des Montagewerks (ERP Montagewerk) ist ein **Medienbruch**: Der Auftrag wird von Hand neu
   eingetippt. **Fachlich verantwortlich:** unter dem Namen sagt, wer für den Prozess verantwortlich ist, hier die Vertriebsleitung. Die Anzeige **Status: Abgestimmt** im Kopf sagt, dass der Prozess abgestimmt ist; in
   einer Prüfrunde halten alle Anmerkungen unter **Kommentare** neben dem Ablauf fest. Ein Schritt
   kann auch in einem eigenen Prozess beschrieben sein: Öffnen Sie Wareneingang buchen und einlagern
   und klicken Sie auf Ware prüfen lassen; **Verknüpfter Prozess** führt zur Prüfung, die das
   Qualitätsmanagement beschreibt.
5. **Anleitungen** listet die Arbeitsanweisungen nach Prozess. *Lesen Sie eine neben ihrem Prozess*: Öffnen Sie unter **Prozesse**
   Procure-to-Pay, den Prozess des Einkaufs, und klicken Sie auf den Schritt Bestellung anlegen. Wählen Sie **Kommentare und Anleitungen
   aufklappen**, dann den Reiter **Anleitungen**: Zu dem Schritt gibt es eine Anweisung und einen Testfall. Klicken Sie auf Bestellung
   anlegen: Der Text öffnet sich neben dem Ablauf, darüber steht, wer ihn übernommen hat. Die Anweisung am
   Schritt Bestellung freigeben ist schon freigegeben: **Freigegeben von Einkauf (Beispielunternehmen)**, denn im Beispielunternehmen steht kein Mensch dahinter. *Finden Sie ein
   Wort in den Texten*: Gehen Sie zurück zu **Anleitungen** und geben Sie oben in das Feld EK-2140 ein, eine Fehlernummer des ERP; unter den Namen
   erscheinen die Textstellen. Darunter nennt **Wissen zu Systemen** das ERP. Klicken Sie darauf: **Wissen** zeigt auf seiner Seite zuerst die eigene
   Anleitung des Unternehmens und dann die Seite des Herstellers, mit **Vom Hersteller** ([Wissen über Ihre Systeme](../model/knowledge-sources.md#wo-alle-das-finden)). *Drucken*: Öffnen Sie Bestellung anlegen und wählen Sie **Drucken**. Der QR-Code auf dem Blatt öffnet die
   Fassung, die an dem Tag gilt ([Eine Anleitung lesen und drucken](../use/read-the-architecture.md#eine-anleitung-lesen-und-drucken)). In der
   schreibgeschützten Demo heißt die Schaltfläche **Anleitungen aufklappen**, das Blatt hat keinen QR-Code, und keine Anweisung einer Abteilung ist freigegeben.
6. **Stammdaten** öffnet die **Datenhoheitsmatrix**: welches System jede Attributgruppe führt und wer
   sie pflegt. Ein Klick auf ein Objekt öffnet seine Karte; darunter listet **Felder** die Felder,
   etwa die Kundengruppe des Kundenstamms mit ihrer Codeliste. In den Modi **Key-User** oder
   **Expert** stehen die Reiter **Bewegungsdaten** und **Datenmodell** neben **Datenhoheit**.
7. **Kennzahlen** listet die Kennzahlen des Unternehmens mit Abteilung, Einheit, Ziel und Berichten;
   nur die Kundenzufriedenheit des Service ist **ohne Daten**. Öffnen Sie Nettoumsatz: seine anderen
   Namen, seine Definition, sein Ziel und Eigentümer, und **Woher kommt die Zahl?**: das Feld
   Nettowert der Rechnungspositionen, das ERP, die Fakturierungsschritte, die es erfassen, und der
   Monatsbericht Geschäftsführung, der es zeigt. Der Reiter **Berichte** listet die drei Berichte; der
   Lieferantenbericht des Einkaufs ist **lokal**, in Excel gebaut.
8. **Fähigkeiten**: Qualitätsprüfung und Instandhaltung haben kein System, jede eine **Lücke (kein
   System)**.
9. **Diagnosen** listet jeden Befund von `main`, mit **Fehler**, **Warnungen** und **Hinweise** als
   Filter. Klicken Sie im Modus **Key-User** oder **Expert** auf den Namen eines Befunds: Dort steht, was er heißt, warum er wichtig ist und wie Sie
   ihn beheben. <kbd>Strg K</kbd> findet einen Befund über seinen Code, etwa C4V-PR-003.

## Heute, der Plan und ein Snapshot

Bleiben Sie als `management` angemeldet. Oben links steht `main` · **Ist-Stand**; ein Klick öffnet
die Standliste mit **Ist-Stand**, **Szenarien**, **Snapshots** und **Vorschläge**.

1. Wählen Sie unter **Szenarien** `scenario/soll-2027`. Dieselbe Seite öffnet sich im Soll-Stand, und
   die obere Leiste sagt, wie viele Änderungen das Szenario gegenüber `main` hat. Die Zahlen auf einen
   Blick ändern sich mit: **Medienbrüche** sinkt von 7 auf 6, **OT-Direktzugriffe** von 2 auf 1, und
   der Monatsbericht des Montagewerks in Excel ist keine Schatten-IT mehr. Unter **Kennzahlen**,
   **Berichte** laufen der Monatsbericht Geschäftsführung und der Wochenbericht Vertrieb auf der
   Eigenen Berichtsplattform mit DWH.
2. Schalten Sie auf der Landschaft **Änderungen zeigen** ein: Neue Elemente sind getönt, geänderte
   tragen einen neutralen Chip, entfernte sind gestrichelt. Der Chip oben öffnet die Liste
   **Änderungen**.
3. Öffnen Sie die Standliste erneut, wählen Sie `main`, und am Snapshot `snapshot/ist-2026-q3`
   **Vergleichen**: Die Landschaft zeigt, was sich seit dem Ende von Q3 geändert hat, die neue
   Schnittstelle vom Lagersystem zum Speditionsportal.
4. Über die Standliste zurück zu `main`.

![Vergleichen auf dem Snapshot von Q3: die Landschaft mit eingeschalteten Änderungen und der Liste der Änderungen mit der neuen Schnittstelle](../../img/compare-snapshot-de.png "Der heutige Stand im Vergleich mit dem Ende von Q3.")

Ein Snapshot ändert sich nie. Szenarien und Snapshots legen Experten und Admins an; lesen dürfen sie
alle.

## Als Key-User Vertrieb

Melden Sie sich ab, als `vertrieb` an und öffnen Sie **Mein Bereich**: die Abteilung Vertrieb mit **Zu erledigen** oben, **Meine Prozesse**, **Unsere Anleitungen**,
**Wer nutzt was**, **Unsere Daten** und **Kennzahlen und Berichte** links, **Zu
prüfen** und **Meine Vorschläge** rechts. Jede Änderung wird vor dem Senden geprüft (die **Vorschau**,
etwa mit **Keine neuen Fehler**) und geht als Vorschlag an die IT; `main` bleibt bis zur Übernahme
unverändert. Zwei Dinge brauchen die IT nicht: den Status eines Prozesses und die Anleitungen der eigenen Abteilung, die Sie
selbst freigeben.
[Den eigenen Bereich pflegen](../use/keep-your-department-current.md) erklärt jedes Formular.

1. *Die Rückfrage beantworten*: Unter **Meine Vorschläge** hat #1 zur Angebotskalkulation den Status
   **Rückfrage**. Öffnen Sie ihn: Unter dem Titel steht Thomas Wagners Bitte, im **Gespräch** seine
   Frage. **Antworten**, schreiben Sie etwa, dass es nur eine zentrale Arbeitsmappe gibt, und
   **Senden**. Der Status ist wieder **in Prüfung bei der IT**.
2. *Ein lokales Werkzeug*: **Änderung vorschlagen**, **Wir nutzen ein Werkzeug, das fehlt** (schon
   gewählt). Als **Name** etwa Preisliste Ersatzteile, als **Art** **Excel-Liste**, unter **Wer nutzt
   es?** die Vertriebsleitung. Die Vorschau zeigt das neue Werkzeug als Schatten-IT. **Vorschlag
   senden**.
3. *Ein Datenfluss*: Unter **Zu prüfen**, am Medienbruch in Order-to-Cash, **Datenfluss erfassen**.
   **Von** ERP, **Nach** ERP Montagewerk und der Kundenauftrag unter **Daten** sind ausgefüllt; unter
   **Wie kommen die Daten hinüber?** wählen Sie **automatisch**. Die Vorschau zeigt den Medienbruch
   als **behoben**. **Vorschlag senden**.
4. *Rollen*: Bei **Wer nutzt was** auf **Bearbeiten** klicken, die Zahl der **Personen** der
   Vertriebsleitung ändern oder **System hinzufügen**. **Vorschlag senden**.
5. *Der Prozess-Editor*: Order-to-Cash öffnen, **BPMN bearbeiten**. Mit **Aufgabe anlegen** eine
   Aufgabe ins Diagramm setzen, sie anklicken und unter **Verknüpfung** ein **System** wählen.
   **Speichern** zeigt, was sich ändert; einen **Titel des Vorschlags** eingeben und **Vorschlag
   senden**.
6. *Upload*: Ändern Sie eine Kopie von `examples/demo-company/departments/vertrieb/vertrieb.c4v` aus
   dem Repository, etwa die Beschreibung der Abteilung. Auf der Landschaft **Hochladen**, **Dateien
   auswählen**, unter **Ordner im Workspace** `departments/vertrieb` eingeben, **Prüfen**, einen
   **Titel des Vorschlags**, **Vorschlag senden**. Der Server lehnt eine Datei außerhalb Ihres
   Bereichs ab, etwa unter `catalog`.

Die Vorschläge dieses Teils bekommen in der Reihenfolge des Sendens die Nummern #4 bis #8.

Wahlweise: Melden Sie sich als `einkauf` an. Markus Becker sieht den Einkauf in **Mein Bereich** mit
seiner Schatten-IT (der Lieferantenbewertung in Excel) und, unter **Meine Vorschläge**, #2 und den
Vorschlag aus seinem Interview, #3. Öffnen Sie #3: Er ist **In Prüfung** und trägt den Chip **aus
dem Interview**, und der Bereich **Aus dem Interview** zeigt, was er dem Assistenten erzählt hat
([Das Abteilungsinterview](../use/interview.md#nach-dem-senden)).

### Eine Anweisung für das neue ERP überarbeiten

Bleiben Sie als `einkauf` angemeldet. Im Plan für 2027 arbeitet der Einkauf in einem neuen ERP, und eine seiner Anweisungen
beschreibt noch das alte.

1. Öffnen Sie `scenario/soll-2027` in der Standliste, dann **Mein Bereich** und **Betroffene Dokumente**. Bei Bestellung anlegen steht
   **Nicht überarbeitet**, ebenso bei ihrem Testfall. Die Anweisung Bestellung freigeben fehlt in der Liste: Ihr Schritt
   bleibt, wie er ist.
2. *Öffnen Sie die Anweisung.* Der Kasten über dem Text sagt **Schritt seit der Übernahme geändert** und nennt das System
   vorher und jetzt.
3. *Korrigieren Sie sie*: **Bearbeiten**, schreiben, dass die Bestellung im neuen ERP angelegt wird, **Speichern …**, **Speichern und
   freigeben**. Der Kasten ist weg, und über dem Text steht **Freigegeben von … am …** mit dem Namen von Markus Becker.
4. *Sehen Sie noch einmal in die Liste*: In der Zeile steht **Fertig**. Der Testfall ist noch offen.
5. *Als Leser*: Melden Sie sich als `management` an, öffnen Sie dieselbe Anweisung im Szenario und wählen Sie **Stimmt nicht oder fehlt?**. Markus Becker findet den
   Hinweis dann unter **Zu erledigen** in **Mein Bereich** und unter dem Text, ohne Namen.

[Den eigenen Bereich pflegen](../use/keep-your-department-current.md#bestätigen-dass-eine-anleitung-noch-stimmt) erklärt es ganz. Auf
`main` hat sich nichts geändert: Dort gilt der alte Text, bis das Szenario live geht.

## Als Expert: Prüfung und Editor

Melden Sie sich als `expert` an und öffnen Sie **Prüfung**: die Reiter **Vorschläge**, **Zu erledigen** und
**Lokale Elemente**. [Prüfen und entscheiden](../use/review-and-decide.md) erklärt eine Prüfung vollständig;
hier sind die Schritte am Beispielunternehmen.

1. *Lesen und übernehmen*: Öffnen Sie #1. **Änderungen am Modell** nennt das neue Werkzeug, das
   **Gespräch** die Rückfrage und Julia Schneiders Antwort. **Übernehmen** fragt einmal nach und
   schreibt den Vorschlag dann nach `main`.
2. *In den Katalog übernehmen*: Unter **Lokale Elemente** steht die Angebotskalkulation nun beim
   Vertrieb, neben der Schatten-IT der anderen Abteilungen, etwa der Lieferantenbewertung des Einkaufs
   und dem Schichtplan der Teilefertigung. An ihr **In den Katalog übernehmen**, dann im Dialog
   **Übernehmen**: Aus Schatten-IT wird ein System im Katalog. Die Alternative ist **Vorhandenem
   Element zuordnen**.
3. *Den Medienbruch gegen den Plan abwägen*: Öffnen Sie den Datenfluss-Vorschlag aus dem Key-User-Teil
   (#5). Er ist **veraltet**, weil #1 und das Übernehmen `main` geändert haben, aber der Bereich sagt
   **Ohne Konflikte**. Hätte ein anderer Vorschlag dieselbe Stelle von
   `departments/vertrieb/vertrieb.c4v` geändert, stünde dort etwa **Konflikt in 1 Datei**:
   **Aktualisieren** und beide Änderungen im Vergleich behalten. Soll 2027 löst das ERP Montagewerk ab,
   der Medienbruch geht also mit, und eine Schnittstelle ins alte ERP würde die Aktualisierung des
   Szenarios später sperren. Also **Ablehnen** mit einem **Grund**, etwa dass Soll 2027 das alte ERP
   ablöst.
4. *Die anderen übernehmen*: Übernehmen Sie #2 von Markus Becker und den Rollen-Vorschlag (#6). Die
   Preisliste Ersatzteile (#4) sagt danach **Konflikt in 1 Datei**, weil es auch darin um die
   Vertriebsleitung geht. Lassen Sie sie offen, wie den Rest aus dem Key-User-Teil.
5. *Der Editor*: Öffnen Sie im Modus **Expert** den **Editor** und ändern Sie etwa die Beschreibung
   des CRM in `catalog/systems.c4v`. Die Befunde rechnen beim Tippen mit; **Speichern** zeigt
   die **Änderungen am Modell** und schreibt einen Commit nach `main`, **Als Vorschlag speichern**
   schickt sie stattdessen in die Prüfung.
6. *Ein Interview-Vorschlag*: Öffnen Sie #3, Herkunft **Interview**, mit dem Chip **aus dem
   Interview**. Der Bereich **Aus dem Interview** zeigt **Gespeicherte Änderungen**, **Offene
   Punkte** (ab welcher Bewertung ein Lieferant zum Gespräch eingeladen wird) und das
   **Interview-Transkript (nur lesen)**: Markus Beckers zwei Antworten, die Frage des Assistenten und
   seine Zusammenfassung. Der Prozess Lieferanten bewerten kommt mit seinem erzeugten Diagramm, das
   **BPMN bearbeiten** verfeinert.

## Als Expert: Snapshot und Szenario

Bleiben Sie als `expert` angemeldet, im Modus **Expert**. [Szenarien: Ist und
Soll](../use/scenarios.md) erklärt jeden Schritt vollständig.

1. *Ein Snapshot*: Auf `main` die Standliste öffnen, **Snapshot anlegen**, unter **Name** etwa Nach
   dem Rundgang und unter **Notiz (optional)** eine Notiz eingeben. Der Dialog erinnert daran, dass ein Snapshot
   sich weder ändern noch löschen lässt; **Anlegen** öffnet ihn. Von da an steht er unter
   **Snapshots**.
2. *Aus main aktualisieren*: Öffnen Sie `scenario/soll-2027`. `main` hat die Übernahmen aus dem
   Expert-Teil bekommen, also sagt ein Hinweis unter dem Seitenkopf, dass sich `main` geändert hat,
   mit der Zahl der Commits, und bietet **Aus main aktualisieren**. Am Beispielunternehmen läuft es
   sofort, ohne Konflikt.
3. *Für main vorschlagen*: Die Zeile des Szenarios in der Standliste bietet **Als Vorschlag für main**
   neben **Archivieren**. Der Dialog füllt den **Titel** aus, nimmt eine **Beschreibung** und sagt, wie
   viele Änderungen der Vorschlag mitnimmt. **Vorschlag anlegen** öffnet ihn; seine **Herkunft** ist
   **Szenario**. Das Szenario bleibt.
4. *Übernehmen*: Prüfen Sie den Vorschlag und **Übernehmen**. `main` hat nun den Soll-Stand:
   **OT-Direktzugriffe** ist 1 (nur die Verzahnungsmessmaschine bleibt), und das Montagewerk plant
   seine Montageaufträge im zentralen ERP. Die Notiz des Szenarios sagt, dass es übernommen wurde, mit
   **Archivieren**.

## Import aus Excel und CSV

Bleiben Sie als `expert` angemeldet, im Modus **Expert**. Experten und Admins bringen Systemlisten,
Schnittstellenlisten und Stammdatenmatrizen aus Excel (`.xlsx`) oder CSV in den Katalog: Jede Zeile
wird eine Änderung des Modells, und geschrieben wird erst, wenn Sie bestätigen. [Aus Tabellen
importieren](../model/import.md) erklärt Vorlagen, Spalten und Regeln.

1. *Den Dialog öffnen*: Wählen Sie `scenario/soll-2027` in der Standliste. Auf der Landschaft steht
   **Aus Tabelle übernehmen** neben **Hochladen**; die Suche (<kbd>Strg K</kbd>) bietet es auch. Es
   steht auf `main` und auf Szenarien, nur im Modus **Expert**.
2. *Die Vorlage*: **Vorlage herunterladen (.xlsx · .csv)** liefert eine Excel-Arbeitsmappe mit
   sieben Blättern (Systeme, Schnittstellen, Stammdaten, Fähigkeiten, Kennzahlen, Felder und
   Tabellen) und einem Anleitungsblatt, gefüllt mit dem Katalog des Szenarios und seinen Kennungen;
   der CSV-Link liefert nur die Systeme.
3. *Eine Datei*: Das Repository hat zwei Beispiele in `examples/demo-company-layer/import/`:
   `systeminventar.xlsx` mit den Blättern Systeme, Schnittstellen und Stammdaten, und `systeme.csv` nur
   mit den Systemen. **Datei auswählen**, `systeminventar.xlsx` wählen und **Prüfen**. Bei einer
   CSV-Datei fragt der Dialog zuerst nach ihrem **Inhalt**.
4. *Die Vorschau*: **Vorschau** zeigt einen Reiter je Blatt und für jede Zeile **Zeile**, **ID**,
   **Name**, **Aktion** und **Details**, mit einem Häkchen zum Einschließen. Das CRM bekommt einen neuen
   Hersteller (**Änderung**), die Zeile Lagerverwaltung hat keine Kennung und findet `wms` über ihren
   Namen, das CAQ-System und die Prüfmittelverwaltung sind **Neu**, ERP und PLM bleiben
   **Unverändert**, und die Zeile Etikettendruck ist **Übersprungen**: Ihr Eigentümer `versand` ist
   keine Abteilung. Wer eine Zeile abwählt, prüft die Datei ohne sie erneut. **Diagnosen** zeigt, was
   der Import hinzufügen würde; die Fußzeile zählt 12 Änderungen.
5. *Übernehmen oder vorschlagen*: **Übernehmen** schreibt alle Änderungen als einen Commit in das
   Szenario; seine Landschaft zeigt dann die zwei neuen Systeme. **Als Vorschlag speichern** schickt
   sie stattdessen in die Prüfung, als Vorschlag nach `scenario/soll-2027` mit der **Herkunft**
   **Tabellen-Import**. Beide bleiben gesperrt, solange der Import einen Fehler brächte oder nichts
   ändert.
6. *Noch einmal importieren*: Prüfen Sie dieselbe Datei erneut. Jede Zeile ist **Unverändert** außer
   den zwei übersprungenen, und beide Knöpfe bleiben gesperrt. Ein Import löscht nie und benennt nie
   eine Kennung um; eine leere Zelle lässt den Wert, wie er ist.

## Das Interview braucht einen KI-Schlüssel

Im Abteilungsinterview fragt ein KI-Assistent eine Abteilungsleitung nach der Arbeit ihrer Abteilung,
und die Antworten werden ein Vorschlag ([Das Abteilungsinterview](../use/interview.md)). Der Assistent
ist aus, bis ein Admin ihn einschaltet, und er braucht einen API-Schlüssel von Anthropic.

Die vorbereitete Demo hat keinen Schlüssel. Ihr erster Start führt Markus Beckers Interview mit vorab
geschriebenen Antworten, sodass nichts an Anthropic geht, und schaltet den Assistenten danach wieder
aus. Ein neues Interview braucht eine eigene Testinstallation mit Schlüssel.

In einer eigenen Testinstallation stimmen Sie zuerst mit dem Datenschutz und dem Betriebsrat ab, was
gesendet wird. Dann geben Sie dem Server den Schlüssel und setzen unter **Administration**,
**KI-Assistent** das Häkchen **KI-Assistent aktivieren** und **Einstellungen speichern**. Experten
laden unter **Prüfung**, **Interviews** ein, und Key-User beginnen ein Interview für ihre eigene
Abteilung in **Mein Bereich**. [KI-Assistent](../operate/ai-assistant.md) erklärt die
Einrichtung, die Kosten und was gesendet wird.

## Als Admin: Protokoll und Austritt

Melden Sie sich als `admin` an, klicken Sie auf Ihre Initialen, **Administration**. Sie öffnet auf
**Rollen-Zuordnung**; daneben stehen unter anderem **Direkte Rollen**, **Lokale Konten**,
**Protokoll** und **API-Tokens**.

1. *Protokoll*: wer was über welchen Kanal geändert hat, gefiltert nach **Zeitraum**, **Art**,
   **Herkunft**, **Person** und **Ref**: die Vorschläge, Übernahmen und Commits dieses Rundgangs.
2. *Lokale Konten*: die fünf Personen der Demo mit Benutzernamen, Rollen und letzter Anmeldung. Die
   Demo hat keine Unternehmensanmeldung, also legt ein Admin jedes Konto hier an und gibt ihm eine
   Rolle; **Direkte Rollen** listet diese Rollen. Mit einer Unternehmensanmeldung kommen die Rollen aus
   deren Gruppen unter **Rollen-Zuordnung** ([Anmeldung](../operate/sign-in.md)).
3. *Austritt*: Angenommen, Julia Schneider verlässt das Unternehmen. Unter **Lokale Konten**
   **Deaktivieren** in ihrer Zeile: Sie kann sich nicht mehr anmelden, ist überall abgemeldet, und ihre
   API-Tokens sind widerrufen; das Protokoll hält es fest. **Aktivieren** lässt sie sich wieder mit
   ihrem Passwort anmelden. Um jemanden abzumelden, ohne das Konto zu deaktivieren, hat **Direkte
   Rollen** **Sitzungen beenden**; **API-Tokens** widerruft einzelne Tokens mit **Widerrufen**.
   **Personen** zeigt alles für eine Person: Wählen Sie Julia Schneider, und es listet ihre Rollen,
   offenen Sitzungen und Tokens, mit denselben Knöpfen.

## Wie es weitergeht

- Für Ihr eigenes Unternehmen: [Vom leeren System zum Unternehmensmodell](rollout.md).
- [Häufige Fragen](../use/faq.md) und [Wenn etwas nicht klappt](../use/troubleshooting.md).
- Rückmeldungen: ein [Fehlerbericht](https://github.com/c4visual/c4visual/issues/new?template=bug_report.yml),
  ein [Wunsch](https://github.com/c4visual/c4visual/issues/new?template=feature_request.yml) oder eine
  [Frage](https://github.com/c4visual/c4visual/discussions). Nennen Sie Rolle, Ansichtsmodus, Stand,
  Schritte und eine geschwärzte Seitenadresse oder einen Screenshot, und lassen Sie Namen, Passwörter,
  Einladungslinks und vertrauliche Unternehmensdaten weg. Eine Sicherheitslücke melden Sie
  vertraulich, wie die [Sicherheitsrichtlinie](../../../SECURITY.md) es beschreibt. Gestaltungswünsche
  beschreiben Sie in Worten.
