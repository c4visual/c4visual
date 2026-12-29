# Wissen über Ihre Systeme

<p class="lead">Für die IT, als Experten: welche Handbücher, Wikis und Tabellenlisten sich einzubringen lohnen, was Sie vor dem Kopieren klären und was Sie besser selbst schreiben.</p>

Jemand kommt in einer Maske des ERP nicht weiter. Der Hersteller hat sie beschrieben, aber niemand findet die Seite. Deshalb kann C4visual neben den eigenen Dokumenten auch aufbewahren, was andere über ein System
geschrieben haben: als **Wissensquelle** des Systems oder eines seiner Module.

| Was | Woher es kommt | Wie weit es gilt |
|---|---|---|
| Eigene Dokumente | Ihre Abteilungen und die IT schreiben sie in C4visual und geben sie frei | Sie gelten immer zuerst |
| Datenlexikon | Die Liste der Tabellen und Spalten aus der Datenbank des Systems | Sagt, was die Datenbank enthält, nicht, was es für Sie bedeutet |
| Wissensquellen | Das Handbuch des Herstellers, ein Wiki, Dateien | Beschreiben den Standard, nicht Ihre Anpassungen. Niemand hat sie freigegeben, und jede Seite sagt das |

## Was zu welchem System passt

| Sie haben | Nehmen Sie | Hinweise |
|---|---|---|
| Ein Wiki oder eine Online-Hilfe des Herstellers, die alle öffnen können | die Art „Wiki“ | Ein Admin muss den Host vorher erlauben |
| Ein Wiki hinter einer Anmeldung oder im eigenen Netz | die Art „Dateien“, mit einer Zip-Datei seiner Seiten | C4visual meldet sich nirgends an und liest nichts aus Ihrem eigenen Netz |
| Handbücher, Versionshinweise, Schulungsfolien | die Art „Dateien“ | Eine Quelle je Produkt und Version, damit eine neue Ausgabe die richtige ersetzt |
| Die Datenbank eines ERP, CRM oder MES mit kryptischen Namen | die Art „Datenlexikon“ | Eines je System |
| Eine eigene Seite, die das Besondere in Ihrem Unternehmen erklärt | keine Quelle: [eine Systemanleitung](../use/write-instructions.md) | [Was Sie selbst schreiben](#was-sie-selbst-schreiben) |

Beginnen Sie mit einem System, zu dem oft gefragt wird. Legen Sie eine Quelle an ein **Modul**, wenn es darin nur um dieses Modul geht. Das Datenlexikon gehört immer zum System.

<!-- #668: files (725, 730): formats and limits, what a good export looks like, adding text to scans with the company's own software, PowerPoint notes, zip -->

## Bevor Sie kopieren

**Eine Seite, die alle lesen können, darf man deshalb noch nicht kopieren.** Über Kopien entscheidet, wer sie geschrieben hat. Klären Sie also zuerst:

1. **Suchen Sie eine Lizenz** auf der Seite oder in der Fußzeile der Website, zum Beispiel eine Creative-Commons-Lizenz, und lesen Sie, was sie verlangt.
2. **Keine Lizenz? Sehen Sie in den Vertrag** mit dem Hersteller: Dürfen Sie Kopien der Dokumentation aufbewahren, für wen und wie lange?
3. **Auch dort nichts? Fragen Sie den Herausgeber,** und heben Sie die Antwort auf. Eine kurze E-Mail mit einem Ja reicht für das Feld „Welche genau?“.
4. **Achten Sie auf personenbezogene Daten.** Namen, Telefonnummern und Bilder von Personen stehen oft in Schulungsfolien und Tickets. C4visual lässt Autoren, Kommentare und Dateieigenschaften weg, aber nicht einen
   Namen mitten im Text.
5. **Denken Sie daran, wer es lesen kann:** alle, die sich bei C4visual anmelden. Eine Quelle nur für einige gibt es nicht.

Bevor der erste Inhalt hereinkommt, stellt C4visual zwei Fragen und hält fest, wer sie wann beantwortet hat:

| Frage | Was sie bedeutet |
|---|---|
| „Auf welcher Grundlage darf das Unternehmen eine Kopie aufbewahren?“ | Eine Lizenz, ein Vertrag, eine schriftliche Zustimmung oder ein eigenes Dokument, und welche genau. Für die Tabellenliste gibt es auch „Auszug aus unserer eigenen Datenbank“; der Vertrag mit dem Hersteller kann auch die Namen und Beschreibungen seiner Tabellen umfassen |
| „Dürfen Auszüge an eine KI gehen?“ | **Nein, bis Sie Ja sagen.** Bei Nein lesen nur Menschen die Quelle, in der App. Ein Ja gilt für die KI-Programme von Personen, die [über MCP verbunden](expert-tools.md#wissen-zu-den-systemen) sind, für jedes API-Token und für die eigene KI von C4visual, die bisher nichts aus Wissensquellen bekommt. Was gelesen wurde, lässt sich nicht zurückholen |

::: warning Keine Rechtsberatung
C4visual stellt diese Fragen, prüft die Antworten aber nicht. Fragen Sie im Zweifel die Stelle, die sich in Ihrem Unternehmen um Verträge und Datenschutz kümmert.
:::

## Eine Quelle anlegen

1. Öffnen Sie die Seite des Systems oder Moduls, und wählen Sie „Wissensquelle anlegen“.
2. Geben Sie ihr einen Namen, den alle wiedererkennen, wählen Sie die Art, und sagen Sie, wer sie herausgegeben hat, welche Version des Produkts sie beschreibt und in welcher Sprache sie ist. Eine Version, die niemand kennt, steht als „Unbekannt“ da; das ist
   besser als geraten.
3. Beantworten Sie die beiden Fragen, oder überlassen Sie das jemand anderem für später. Bis dahin kommt kein Inhalt herein.
4. Bringen Sie den Inhalt ein, wie unten für jede Art beschrieben.
5. **Sehen Sie nach, bevor Sie ihn verwenden.** Was hereinkommt, ist ein vorbereiteter Stand. Einen aus einem Wiki gelesenen sehen alle Experten und Admins, und er wartet 30 Tage auf eine Entscheidung. Eine Liste, die Sie hochgeladen haben, sehen **nur Sie, und sie wird nach 24 Stunden gelöscht**, wenn Sie nicht entschieden haben. Die Karte nennt, wie viele Seiten neu oder geändert sind und wegfallen; „Vorbereitete Seiten ansehen“ öffnet sie. Danach
   „Neuen Stand verwenden“ oder „Neuen Stand verwerfen“.

Um Inhalte einzubringen, brauchen Sie den [Wissens-Container](../operate/knowledge-container.md). Um zu lesen, was da ist, nicht.

## Ein Wiki im Internet lesen

Sie brauchen einen Host, den ein Admin [erlaubt](../operate/knowledge-container.md#ein-wiki-im-internet-lesen) hat.

1. Wählen Sie auf der Karte der Quelle „Seiten aus dem Internet lesen“, und geben Sie die Adresse einer Startseite ein. **Gelesen werden diese Seite und alles, was in ihrem Ordner liegt**, ohne Adressen mit einem
   Fragezeichen. Nehmen Sie also die Adresse des Teils, den Sie brauchen, nicht die der ganzen Website.
   **Ein MediaWiki** gibt alle seine Artikel, wo immer Sie beginnen. Lässt es Programme seine Schnittstelle fragen, wählen Sie vor dem Start seine Bereiche (Namensräume) und Übersetzungen. Sonst werden seine Artikel Seite für Seite gelesen, ohne Diskussionen und Übersetzungen.
2. „Website ansehen“ fragt die Website zuerst: wie viele Seiten ihre Übersicht nennt, wie lange das dauert, welche Lizenz sie nennt und ob sie das Lesen überhaupt erlaubt.
3. „Lesen starten“. Es geht im Hintergrund weiter und übersteht Neustarts: 10.000 Seiten dauern drei Stunden oder mehr. „Lesen anhalten“ und „Weiterlesen“ stehen auf der Karte.

**Bilder kommen nur mit, wenn Sie es wünschen.** Klären Sie vorher auch deren Rechte; sie können eigene haben. Bei einem MediaWiki, das über seine Schnittstelle gefragt wird, steht unter jedem Bild seine eigene Lizenz, als Link zu seiner Seite im Wiki, die auch nennt, von wem es ist.
Bilder ohne Lizenz bleiben weg, außer Sie sagen vor dem Start, dass die Lizenz des Wikis auch für sie gilt; solche, die das Wiki als nicht frei kennzeichnet, bleiben immer weg. Jede Seite sagt, wie viele fehlen und warum. Bei jeder anderen Website sieht niemand, welche Rechte an einem
einzelnen Bild bestehen. Oft liegen Bilder auf einem anderen Host: „Website ansehen“ nennt die, die ein Admin nicht erlaubt hat.

Verbietet es die Website, führt hier kein Weg daran vorbei. Dann hilft eine Zip-Datei mit den Seiten, wenn Ihr Unternehmen sie haben darf.

### Ein Wiki wieder lesen

Ist ein Wiki in Verwendung, steht an der Quelle **Jetzt aktualisieren**, bei einem MediaWiki auch **Alles neu lesen**. Das zweite braucht es, wenn sich eine Vorlage geändert hat: Dann ändert sich keine Nummer am Artikel, und die Aktualisierung bemerkt es nicht.
**Automatisch aktualisieren** steht auf **Nie**, bis ein Experte **Wöchentlich** oder **Monatlich** wählt. Vor jeder Aktualisierung zählt, welche Hosts dann erlaubt sind und was die `robots.txt` der Website dann sagt.

Eine fertige Aktualisierung wird von selbst verwendet. Sie wartet auf einen Experten,

- wenn sie nicht zu Ende gekommen ist,
- wenn sie weniger als halb so viele Seiten hat wie bisher,
- wenn die Website eine andere Lizenz nennt oder keine mehr; dann wird auch die Frage nach der Grundlage der Kopie noch einmal gestellt,
- wenn dort, wo früher eine Seite endgültig entfernt wurde, jetzt ein anderer Text steht,
- wenn inzwischen angegeben ist, dass es das Original nicht mehr gibt.

Ist eine Aktualisierung fällig und der Wissens-Container aus, eine andere Website an der Reihe oder ein vorbereiteter Stand offen, dann wartet sie und läuft danach einmal. Was auf einen Experten wartet, steht bei „Prüfung“ unter **Zu erledigen**, auch eine Website,
die nicht zu Ende gelesen wurde. Dieser Eintrag bleibt, bis jemand handelt oder eine Aktualisierung gelingt.

## Die Liste der Tabellen und Spalten

Damit finden alle, was hinter einem kryptischen Feldnamen steckt, und Experten sehen, wo [Modell und Datenbank voneinander abweichen](import.md#alle-tabellen-und-spalten-eines-systems). Nur Namen, Typen, Schlüssel und Beschreibungen, nie Daten.

1. **Wählen Sie die Tabellen aus.** Die Tabellen der genutzten Module und **alle eigenen** reichen. Ein großes ERP hat ein Vielfaches davon, und das erschwert nur die Suche. Die Seite sagt, welche Datenbanken und Schemas eingelesen wurden, und eine Suche ohne Treffer sagt, dass der Name nicht in dieser Liste steht,
   nicht, dass es ihn nicht gibt.
2. **Exportieren Sie sie.** Die [Abfragen für die gängigen Datenbanken](import.md#filterabfragen) stehen in der Importanleitung. Auf die Beschreibungen kommt es an: Führt Ihr ERP sie in eigenen Tabellen, nehmen Sie diese in die Abfrage auf.
3. „Liste einlesen“. Eine neue Liste ersetzt die alte als Ganzes, nach einer Vorschau.

## Was Sie selbst schreiben

Die Seite eines Herstellers beschreibt den Standard. Schreiben Sie ein [eigenes Dokument](../use/write-instructions.md) für alles, was bei Ihnen anders ist oder bei Ihnen entschieden wurde:

- **wer was darf:** *Die Einkaufsleitung gibt einen Lieferanten frei*, wo beim Hersteller *jeder Einkäufer* steht;
- **Meldungen, die wirklich kommen,** mit dem, was hier hilft und wen man fragt;
- **Einstellungen und eigene Programme,** die der Hersteller nicht kennt;
- **den Umweg** um einen bekannten Fehler, bis er behoben ist.

Korrigieren Sie nie eine Seite von außen: C4visual lässt es nicht zu, denn die nächste Ausgabe brächte den Fehler zurück. Wo beide etwas anderes sagen, steht Ihr Dokument zuerst.

## Wo alle das finden

Auf der Seite eines Systems oder Moduls steht alles, was es dazu gibt, unter **Wissen**. Die Reihenfolge ist die, in der Sie sich darauf verlassen können: zuerst die Dokumente Ihres Unternehmens über das System, dann die Anleitungen und Testfälle der Schritte, die darin laufen,
zuletzt die Wissensquellen, die andere geschrieben haben. Ein System zeigt auch die Quellen seiner Module, ein Modul die seines Systems.

Aus der Arbeit heraus kommen Sie von einem Prozess dorthin: Wählen Sie einen Schritt und öffnen Sie **Anleitungen**. Darunter führt **Wissen zu …** zum System des Schritts und sagt, wie viele Dokumente und Quellen es gibt.

Die Tabellen und Spalten eines Datenlexikons sind im Modus **Expert** zu sehen. Suchen Sie nach einem Namen, ab drei Zeichen auch nach einem Teil davon oder nach einem Wort aus einer Beschreibung. Neben jeder Spalte steht das Feld, das Ihr Modell ihr zuordnet. Steht ein Name nicht in der Liste,
heißt das nicht, dass er in der Datenbank fehlt: Die Liste muss nicht vollständig sein. Experten und Admins öffnen dort auch **Abweichungen zum Modell**.

Stimmt auf einer Seite etwas nicht, wählen Sie **Stimmt nicht oder fehlt?**. Der Hinweis geht zum System, Titel und Adresse der Seite stehen schon darin.

## Darin suchen

Auf der Seite eines Systems oder Moduls steht oben in **Wissen** ein Suchfeld für alles, was es dazu gibt. Die Treffer stehen in der Reihenfolge, in der Sie ihnen trauen können:

1. **Dokumente des Unternehmens**, immer in der Version, die Sie geöffnet haben.
2. **Tabellen und Spalten**, nur im Modus **Expert**.
3. **Wissensquellen**. An jedem Treffer steht „Nicht freigegeben“, dazu die Quelle, das Kapitel und die Seite oder Folie, die Version und wann er gelesen oder eingelesen wurde.

Ein Treffer öffnet die Seite bei dem Kapitel mit der Fundstelle. Gibt es zu denselben Wörtern etwas in anderen Systemen, stehen diese darunter, und ein Klick sucht dort.

**Anleitungen** und die Suche mit Strg+K haben unter ihren eigenen Treffern die Gruppe **Wissen zu Systemen**. Sie nennt zuerst die Systeme: Die Suche in einem System findet die richtige Seite viel öfter als die über alles.

- **Wörter und ihre Formen** findet sie immer: `Bestellung` auch in `Bestellungen`. Kürzel wie `BST-FREI` zählen am meisten.
- **Auch nach Sinn** sucht sie, wenn die Installation den [Wissens-Container](../operate/knowledge-container.md#suche-nach-sinn) hat. Dann können Sie eine ganze Frage stellen, und eine deutsche Frage findet auch eine englische Seite. An manchem Treffer steht dann „Passt vielleicht nur lose“: Ihre Wörter kommen dort nicht vor, und der Sinn ist nicht nah. Sehen Sie trotzdem hinein, gerade bei Seiten in einer anderen Sprache. Passt alles nur lose, steht vielleicht nichts dazu da. Nach einer Pause kann die erste Suche nur nach Wörtern gehen; suchen Sie dann einen Moment später noch einmal. In einem Szenario oder einer anderen Version als `main` werden Ihre eigenen Dokumente nur nach Wörtern durchsucht.
- **Ohne den Container** findet ein deutsches Wort kaum eine englische Seite. Suchen Sie dann in einer Quelle in anderer Sprache mit einem Wort dieser Sprache.
- **Was nur in einem Bild steht**, findet sie nicht, und auch nicht, was nicht gelesen wurde. Die Seite sagt es.
- **Nach einem neuen Stand** wird die Suche einen Moment vorbereitet. Solange sagt sie, dass Treffer fehlen können; sie erscheinen von selbst.
- **Wird nichts gefunden**, können Sie gleich dort melden, was fehlt.

C4visual speichert nicht, wonach Sie suchen, und es steht in keiner Adresse und keinem Protokoll.

## Ordnung halten

- **Wer dafür zuständig ist:** Nennen Sie unter „Zuständig im Unternehmen“ eine Abteilung oder Rolle.
- **Wie alt es ist:** Nach so vielen Monaten, wie Sie einstellen, steht auf den Seiten „Möglicherweise veraltet.“. Bei Dateien zählt die Ausgabe, bei einem Wiki das letzte Einlesen.
- **Das Original gibt es nicht mehr:** Kreuzen Sie es an. Die Seiten bleiben und sagen es.
- **Eine Seite, die weg muss,** weil ein Name oder ein Geheimnis darin steht: „Seite endgültig entfernen“ auf dieser Seite. Sie verschwindet sofort aus allen Quellen des Systems und seiner Module, und mit ihr jede Seite mit demselben Text. Dieselbe Seite eines Wikis kommt nicht wieder herein. **Bei Dateien sehen Sie nach der nächsten Ausgabe noch einmal nach:** Eine
  Seite mit anderem Text an derselben Stelle kommt wieder herein, und der neue Stand nennt die Stelle. Nur der Verweis und ein Fingerabdruck des Textes bleiben.
- **Eine ganze Quelle:** „Löschen“ auf ihrer Karte. Ab diesem Moment kann niemand sie mehr lesen.
- **Sicherungen von vorher enthalten noch, was Sie gelöscht haben,** bis Sie sie aussondern ([Sicherung](../operate/backup.md#eine-sicherung-erstellen)).

## Wie es weitergeht

- [Den Wissens-Container einschalten](../operate/knowledge-container.md)
- [Grenzen und Speicherplatz](../operate/customization.md#wissensquellen)
- [Was ein KI-Client davon liest](expert-tools.md#wissen-zu-den-systemen) und [ein eigener Helpdesk-Assistent](../operate/helpdesk-assistant.md)
