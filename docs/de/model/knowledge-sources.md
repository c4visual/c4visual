# Wissen über Ihre Systeme

<p class="lead">Für die IT, als Experten: welche Handbücher, Wikis und Tabellenlisten sich einzubringen lohnen, was Sie vor dem Kopieren klären und was Sie besser selbst schreiben.</p>

Jemand kommt in einer Maske des ERP nicht weiter. Der Hersteller hat sie beschrieben, aber niemand findet die Seite. Deshalb kann C4visual neben den eigenen Dokumenten auch aufbewahren, was andere über ein System
geschrieben haben: als **Wissensquelle** des Systems oder eines seiner Module.

| Was | Woher es kommt | Wie weit es gilt |
|---|---|---|
| Eigene Dokumente | Ihre Abteilungen und die IT schreiben sie in C4visual und geben sie frei | Sie gelten immer zuerst |
| Datenlexikon | Die Liste der Tabellen und Spalten aus der Datenbank des Systems | Sagt, was die Datenbank enthält, nicht, was es für Sie bedeutet |
| Wissensquellen | Das Handbuch des Herstellers, ein Wiki, Dateien | Beschreiben den Standard, nicht Ihre Anpassungen. Jede Seite sagt, von wem sie ist, und dass Ihre eigene Anleitung vorgeht |

Sie möchten nur lesen und suchen, was schon da ist? Dann gehen Sie gleich zu [Wo alle das finden](#wo-alle-das-finden). Alles davor ist für die, die Wissen einbringen.

## Was zu welchem System passt

| Sie haben | Nehmen Sie | Hinweise |
|---|---|---|
| Ein Wiki oder eine Online-Hilfe des Herstellers, die alle öffnen können | die Art „Wiki“ | Ein Admin muss den Host vorher erlauben |
| Ein Wiki hinter einer Anmeldung oder im eigenen Netz | die Art „Dateien“, mit einer Zip-Datei seiner Seiten | C4visual meldet sich nirgends an und liest nichts aus Ihrem eigenen Netz |
| Handbücher, Versionshinweise, Schulungsfolien | die Art „Dateien“ | Eine Quelle je Produkt und Version, damit eine neue Ausgabe die richtige ersetzt |
| Die Datenbank eines ERP, CRM oder MES mit kryptischen Namen | die Art „Datenlexikon“ | Eines je System |
| Eine eigene Seite, die das Besondere in Ihrem Unternehmen erklärt | keine Quelle: [eine Systemanleitung](../use/write-instructions.md) | [Was Sie selbst schreiben](#was-sie-selbst-schreiben) |

Beginnen Sie mit einem System, zu dem oft gefragt wird. Legen Sie eine Quelle an ein **Modul**, wenn es darin nur um dieses Modul geht. Das Datenlexikon gehört immer zum System.

## Bevor Sie kopieren

**Eine Seite, die alle lesen können, darf man deshalb noch nicht kopieren.** Über Kopien entscheidet, wer sie geschrieben hat. Klären Sie also zuerst:

1. **Suchen Sie eine Lizenz** auf der Seite oder in der Fußzeile der Website, zum Beispiel eine Creative-Commons-Lizenz, und lesen Sie, was sie verlangt.
2. **Keine Lizenz? Sehen Sie in den Vertrag** mit dem Hersteller: Dürfen Sie Kopien der Dokumentation aufbewahren, für wen und wie lange?
3. **Auch dort nichts? Fragen Sie den Herausgeber,** und heben Sie die Antwort auf. Eine kurze E-Mail mit einem Ja reicht für das Feld „Welche genau?“.
4. **Achten Sie auf personenbezogene Daten.** Namen, Telefonnummern und Bilder von Personen stehen oft in Schulungsfolien und Tickets. C4visual lässt Autoren, Kommentare und Dateieigenschaften weg, aber nicht einen
   Namen mitten im Text.
5. **Nehmen Sie heraus, was niemand lesen darf,** und zwar vorher und in der Datei selbst. Ein schwarzer oder farbiger Balken und ein unscharfer Name reichen nicht: C4visual schwärzt nichts, und der Text darunter kann [trotzdem herauskommen](#dateien-einbringen).
6. **Denken Sie daran, wer es lesen kann:** alle, die sich bei C4visual anmelden. Eine Quelle nur für einige gibt es nicht.

Bevor der erste Inhalt hereinkommt, stellt C4visual zwei Fragen und hält fest, wer sie wann beantwortet hat:

| Frage | Was sie bedeutet |
|---|---|
| „Auf welcher Grundlage darf das Unternehmen eine Kopie aufbewahren?“ | Eine Lizenz, ein Vertrag, eine schriftliche Zustimmung oder ein eigenes Dokument, und welche genau. Für die Tabellenliste gibt es auch „Auszug aus unserer eigenen Datenbank“; der Vertrag mit dem Hersteller kann auch die Namen und Beschreibungen seiner Tabellen umfassen |
| „Dürfen Auszüge an eine KI gehen?“ | **Nein, bis Sie Ja sagen.** Bei Nein lesen nur Menschen die Quelle, in der App. Ein Ja gilt für die KI-Programme von Personen, die [über MCP verbunden](expert-tools.md#wissen-zu-den-systemen) sind, für jedes API-Token und für die eigene KI von C4visual, die bisher nichts aus Wissensquellen bekommt. Was gelesen wurde, lässt sich nicht zurückholen |

::: warning Keine Rechtsberatung
C4visual stellt diese Fragen, prüft die Antworten aber nicht. Fragen Sie im Zweifel die Stelle, die sich in Ihrem Unternehmen um Verträge und Datenschutz kümmert.
:::

## Eine Quelle anlegen

1. Wechseln Sie oben in den Modus **Key-User** oder **Expert**: Im Modus **Management**, in dem ein Admin beginnt, fehlt die Schaltfläche. Öffnen Sie dann die Seite des Systems oder Moduls, und wählen Sie „Wissensquelle anlegen“.
2. Geben Sie ihr einen Namen, den alle wiedererkennen, wählen Sie die Art, und sagen Sie, wer sie herausgegeben hat, welche Version des Produkts sie beschreibt und in welcher Sprache sie ist. Eine Version, die niemand kennt, steht als „Unbekannt“ da; das ist
   besser als geraten.
3. Beantworten Sie die beiden Fragen; ohne sie lässt sich die Quelle nicht speichern. Bei Dateien und Tabellenlisten werden sie jedes Mal neu gestellt, wenn Sie etwas einbringen; Ihre letzten Antworten
   sind schon ausgefüllt. Die neuen gelten für die ganze Quelle, sobald Sie den neuen Stand verwenden; ein Nein bei der KI gilt sofort.
4. Bringen Sie den Inhalt ein, wie unten für jede Art beschrieben.
5. **Sehen Sie nach, bevor Sie ihn verwenden.** Was hereinkommt, ist ein vorbereiteter Stand. Einen aus einem Wiki gelesenen sehen alle Experten und Admins, und er wartet 30 Tage auf eine Entscheidung. Was Sie hochgeladen haben, Dateien oder eine Tabellenliste, öffnen **nur Sie, und es wird 24 Stunden nach der letzten Änderung gelöscht**, wenn Sie nicht entschieden haben. Andere Experten und Admins sehen, dass es einen neuen Stand gibt, und können ihn verwerfen. Admins sehen außerdem seine Bilder, unter Administration → „Bilder“. Die Karte nennt, wie viele Seiten neu oder geändert sind und wegfallen, und **ein Klick auf eine Zahl zeigt genau diese Seiten**; im Inhaltsverzeichnis des neuen Standes steht dann „Neu“ oder „Geändert“ dabei, und bei einem Ordner, wie viele solche Seiten darin stehen: „darin 5 geändert, 2 neu“. Auf einer geänderten Seite zeigt „Was sich geändert hat“ den Unterschied zur bisherigen: Neues ist unterstrichen, Entferntes durchgestrichen. „Vorbereitete Seiten ansehen“ öffnet sie, bei einer Liste „Vorbereitete Tabellen ansehen“. Danach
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
Nach den **Lizenzen der Bilder** eines MediaWiki fragt jede Aktualisierung. Eine geänderte steht danach unter dem Bild. Nennt das Wiki ein Bild nicht mehr frei oder keine Lizenz mehr dafür, fällt es weg, und an der Quelle steht, auf welchen Seiten. Lässt sich der Artikel in diesem Moment nicht lesen, bleiben sein bisheriger Text und die anderen Bilder.
**Automatisch aktualisieren** steht auf **Nie**, bis ein Experte **Wöchentlich** oder **Monatlich** wählt. Vor jeder Aktualisierung zählt, welche Hosts dann erlaubt sind und was die `robots.txt` der Website dann sagt.

Eine fertige Aktualisierung wird von selbst verwendet. Sie wartet auf einen Experten,

- wenn sie nicht zu Ende gekommen ist,
- wenn sie weniger als halb so viele Seiten hat wie bisher,
- wenn die Website eine andere Lizenz nennt oder keine mehr; dann wird auch die Frage nach der Grundlage der Kopie noch einmal gestellt,
- wenn vielleicht eine Seite dabei ist, die schon einmal endgültig entfernt wurde, zum Beispiel weil das Wiki umgezogen ist,
- wenn inzwischen angegeben ist, dass es das Original nicht mehr gibt.

Auch wenn Sie die Website über **Seiten aus dem Internet lesen** noch einmal lesen und sie jetzt eine andere Lizenz nennt oder keine mehr, wird vor dem Verwenden nach der Grundlage der Kopie gefragt.

Ist eine Aktualisierung fällig und der Wissens-Container aus, der Host nicht mehr erlaubt, eine andere Website an der Reihe oder ein vorbereiteter Stand offen, dann wartet sie und läuft danach einmal. Was auf einen Experten wartet, steht bei „Prüfung“ unter **Zu erledigen**, auch eine Website,
die nicht zu Ende gelesen wurde. Dieser Eintrag bleibt, bis jemand handelt oder eine Aktualisierung gelingt.

## Dateien einbringen

PDF, PowerPoint (`.pptx`), Word (`.docx`) oder eine Zip-Datei mit HTML- oder Markdown-Seiten, zum Beispiel ein gespeichertes Wiki. Wie viele und wie groß sie sein dürfen, steht unter [Grenzen und Speicherplatz](../operate/customization.md#wissensquellen).

::: danger Was niemand lesen darf, muss vorher aus der Datei heraus
**Verlassen Sie sich nie darauf, dass C4visual etwas schwärzt.** Es findet nicht jede verdeckte Stelle. Nur in PDF und PowerPoint lässt es Text unter einem Balken weg, und auch dort nur, soweit es ihn erkennt: Auf einer gescannten Seite können trotzdem Namen als Text herauskommen, vor allem kurze Namen und Nummern, die nur unscharf oder gerastert gemacht sind, und alles, was ein Balken nicht ganz bedeckt.
**Aus PowerPoint kommt ein Text ganz mit, wenn der Balken nur einen Teil seines Kastens verdeckt oder ein Bild oder eine dicke Linie darüber liegt. Auch ein Bild kommt ganz mit, samt dem, was ein Balken auf der Folie darin verdeckt.** Die Seite sagt es dann, aber der Name steht da. **Aus Word kommt alles mit, was unter einem Balken oder Bild liegt,** ohne Hinweis. Auch **Text in der Farbe seines Hintergrunds,** etwa weiß auf weiß, kommt aus Word und PowerPoint mit. Die App sagt es, wenn die Farbe am Text selbst eingestellt ist; kommt sie aus einer Formatvorlage, oder kann ein Bild oder eine Form hinter dem Text liegen, sagt sie nichts. Und von einem zugeschnittenen Bild kommt auch der abgeschnittene Teil.
Diese Liste ist nicht vollständig: Es gibt mehr Wege, einen Text zu verstecken, als ein Programm kennt.
Entfernen Sie solche Stellen vorher in der Datei selbst, mit einem Programm, das sie wirklich löscht und nicht nur überdeckt. Prüfen Sie es: Lässt sich die Stelle in der neuen Datei noch markieren, kopieren oder über die Suche finden, ist sie noch da.
:::

1. **Nehmen Sie die beste Fassung.** Am besten ist die Datei, die der Herausgeber selbst als PDF gespeichert hat: Darin stehen Überschriften und Tabellen oft als solche. Ein Ausdruck, den jemand eingescannt hat, besteht nur aus Bildern.
2. **Nur ein Scan da?** C4visual erkennt keinen Text in Bildern, und die Suche findet darin nichts. Lassen Sie den Text vorher mit dem Programm Ihres Scanners oder Ihrer PDF-Software erkennen, und bringen Sie die neue Datei ein.
3. Wählen Sie „Dateien einbringen“, dann die Dateien. Sagen Sie, wer die Rechte daran hat, und beantworten Sie die beiden Fragen von oben für genau diese Dateien. Dateien mit anderen Rechten gehören in eine eigene Quelle. Bilder kommen mit, wenn Sie das Häkchen bei „Bilder mit einlesen“ nicht wegnehmen.
4. „Einlesen“. Lassen Sie C4visual offen, bis alle gesendet sind; weiterlesen können Sie darin. Was fehlt, steht danach als „Noch nicht gesendet“ da, und Sie haben 24 Stunden, es noch einmal zu wählen.
5. **Sehen Sie jede Datei an,** bevor Sie „Neuen Stand verwenden“ wählen: Stehen Namen, Gesichter, Kundendaten oder Vermerke wie *vertraulich* darin? Kopf- und Fußzeilen kommen nicht mit. C4visual zählt sie und sagt es, wenn ein Vermerk wie *vertraulich* oder *intern* darin steht, findet aber nicht jeden: Sehen Sie dafür auch ins Original. Titel, Version und Ausgabe berichtigen Sie unter „Angaben ändern“.

Ändert jemand eine dieser Antworten bei der Quelle, bevor Sie den neuen Stand verwenden, gilt die neuere. „Neuen Stand verwenden“ zeigt sie dann und verwendet nichts, bis Sie sie bestätigt haben.
Auch sonst nimmt ein Fenster, das länger offen war, nichts zurück, was jemand anderes inzwischen gesagt hat: Gespeichert wird nur, was Sie selbst geändert haben. Haben beide dasselbe geändert, steht da, was vorher galt und was jetzt gilt, und Sie entscheiden noch einmal. Ein Nein bei der KI gilt immer sofort.

**Eine neue Ausgabe:** Wählen Sie „Neue Dateien einbringen“. Die bisherigen Dateien stehen unter „Diese Dateien bleiben“. Eine neue mit demselben Namen ersetzt die alte. Heißt sie anders, nehmen Sie das Häkchen bei der alten weg. Vor dem Verwenden steht da, welche Dateien wegfallen. In einer Zip-Datei hilft ein eigener Titel auf jeder Seite, *Bestellung anlegen* statt *Teil 3*: Daran erkennt C4visual die Seite in der neuen Ausgabe wieder, und Links auf sie bleiben richtig.
Ihre Antworten auf die beiden Fragen gelten dann auch für die Dateien, die bleiben, auch ein Ja bei der KI.
**Kommt eine Datei ein zweites Mal,** weil Sie eine andere mit demselben Namen gewählt haben oder sie ohne Bilder neu lesen lassen, bleibt die gelesene Fassung, bis die neue ganz gelesen ist. Kommt die neue nicht an oder lässt sie sich nicht lesen, steht bei der Datei, warum. Wartet die neue noch, können Sie den Stand nicht verwenden, außer Sie wählen „Gelesene Fassung behalten“.
Titel, Version und Ausgabe der alten Datei kommen nicht mit: Tragen Sie die der neuen unter „Angaben ändern“ ein, bevor Sie den neuen Stand verwenden. **Die Version der Quelle bleibt, bis jemand sie ändert,** und steht auf jeder Seite, deren Datei keine eigene nennt. Gilt sie nicht mehr, ändern Sie sie danach unter „Bearbeiten“.

**Etwas übersehen?** Titel, Version und Ausgabe berichtigen Sie auch noch, wenn die Datei schon in Verwendung ist, ohne sie noch einmal zu senden. Klappen Sie auf der Karte der Quelle die Zeile auf, in der steht, wer die Dateien bestätigt hat, und wählen Sie bei der Datei „Angaben ändern“.
Das kann jeder Experte und Admin, und es gilt sofort für alle: auf den Seiten, in der Suche und für KI-Programme. Links auf die Seiten stimmen weiter.

**Im PDF steht, dass Kopieren nicht erlaubt ist?** Dann wird es erst gelesen, wenn Sie für diese Datei bestätigen, dass eine Lizenz oder ein Vertrag es doch erlaubt.

| Art | Was Sie wissen sollten |
|---|---|
| PowerPoint | Eine Seite je Folie. **Die Notizen kommen mit,** ausgeblendete Folien auch, mit einem Hinweis. In beiden steht oft, was nicht für alle gedacht war |
| Word | Eine Seite je Hauptkapitel. Textfelder, Fußnoten und Formeln fehlen und werden gezählt |
| Zip | Die Ordner werden zum Inhaltsverzeichnis. PDF-, PowerPoint- und Word-Dateien darin werden nicht gelesen; wählen Sie diese direkt |
| `.ppt`, `.doc`, `.chm`, Dateien mit Makros oder Kennwort | Werden abgewiesen, und die App sagt, wie Sie sie speichern |

### Was aus einer Datei wird

**Was aus einer PDF-Datei wird.** Überschriften, Listen, Tabellen und Bilder kommen aus den Angaben in der Datei, sonst aus der Anordnung des Textes. Eine Tabelle, die nicht eindeutig ist, bleibt Zeile für Zeile so stehen, wie
sie gedruckt ist. Wo sich die Reihenfolge des Textes auf zwei Arten lesen lässt, sagt es die Seite und nennt die Stelle im Original. Text, den auf der Seite niemand sieht, etwa ein Name unter einem schwarzen Balken, wird weggelassen und gezählt, wo C4visual sicher ist. Im Zweifel bleibt er stehen, mit einem Hinweis, und auf einer gescannten Seite können unkenntlich gemachte Namen trotzdem herauskommen ([was vorher aus der Datei heraus muss](#dateien-einbringen)).
Eine gescannte Seite kommt als Bild; was ein Scanner erkannt hat, steht darunter mit dem Hinweis, dass es falsch sein kann. Die App sagt für jede Datei, wie viele Seiten keinen Text haben und was fehlt.
Ausprobiert haben wir Dateien aus LibreOffice, Browsern, TeX und mehreren PDF-Programmen, nicht aber Dateien, die Microsoft Office selbst gespeichert hat. Eine Tabelle, die über die Breite von zwei Seiten geht, bleibt geteilt:
Auf der zweiten Seite stehen Werte ohne die Namen ihrer Zeilen. C4visual kennzeichnet diese Seite, wenn es sicher ist, also nicht bei einer Tabelle mit bis zu drei Zeilen und nicht, wenn neben dem ersten Teil noch Platz war.

**Was aus den anderen Dateien wird.**

- *PowerPoint* (`.pptx`): eine Seite je Folie mit Titel, Texten, Tabellen, Bildern und Notizen. Eine Folie, die in der Präsentation ausgeblendet ist, ist gekennzeichnet. Was neben der Folie steht, wird weggelassen und gezählt. Ein zugeschnittenes Bild kommt ganz mit, und die App sagt es. Text, dessen Kasten ganz unter einem undurchsichtigen Rechteck oder einer Ellipse liegt, wird weggelassen und gezählt. Ist er nur zum Teil verdeckt, von einem Bild, von einer dicken Linie, von einer anderen Form oder in der Vorführung nur zeitweise, kommt er ganz mit, und die App sagt es: Was niemand lesen darf, nehmen Sie vorher aus der Datei. Diagramme, Zeichnungen und Formeln fehlen; die App sagt, wie viele.
- *Word* (`.docx`): eine Seite je Hauptkapitel. Textfelder, Fußnoten und Formeln fehlen und werden gezählt, verborgener Text auch.
- *Zip* mit HTML- oder Markdown-Seiten und ihren Bildern, zum Beispiel ein als Dateien gespeichertes Wiki: Die Ordner werden zum Inhaltsverzeichnis, und Links zwischen den Seiten funktionieren. PDF-, PowerPoint- und Word-Dateien darin werden nicht gelesen; die App nennt ihre Anzahl, und Sie wählen sie direkt.

Kopf- und Fußzeilen von PDF-, PowerPoint- und Word-Dateien werden weggelassen und gezählt, und die App sagt es, wenn ein Vermerk wie *vertraulich* darin steht. Jeden solchen Vermerk findet sie nicht.

Ältere Formate (`.ppt`, `.doc`, `.chm`) und Dateien mit Makros werden abgewiesen, und die App sagt, wie man sie speichert.

### Was die Hinweise auf den Seiten bedeuten

Eine Seite zeigt lieber weniger als etwas Falsches. Was fehlt oder unsicher ist, steht dabei, außer Seitenzahlen. Bei Word steht es an der Datei als Ganzes, nicht am einzelnen Kapitel:

| Hinweis | Was er bedeutet |
|---|---|
| „Die Reihenfolge des Textes auf dieser Seite ist unsicher. Bitte sehen Sie im Original nach: handbuch.pdf, Seite 12.“ | Der Text steht im Original in Spalten oder Kästen, und C4visual ist nicht sicher, was zuerst kommt. Sätze können vertauscht sein. Oder die Seite setzt eine andere nach rechts fort, wie bei einer breiten Tabelle aus Excel: Dann stehen die Namen ihrer Zeilen auf einer früheren Seite. Es zählt das Original |
| „1 Seite fehlt in der Datei“ | Die Datei nennt diese Seite und hat sie nicht, oder nicht das, was darauf steht: Die Datei ist also beschädigt. Die anderen Seiten sind gelesen. Holen Sie die Datei noch einmal von dort, wo sie herkommt |
| „1 Text nicht lesbar“ | Ein Teil der Seite ließ sich nicht lesen: Er fehlt in der Datei oder ist beschädigt, oder seine Buchstaben sind nicht zu erkennen. Der Rest der Seite ist da. Sehen Sie sich die Seite im Original an. Ist sie auch dort nicht vollständig, holen Sie die Datei noch einmal von dort, wo sie herkommt |
| „2 Tabellen wie gedruckt“ | Welcher Wert zu welcher Spalte gehört, war nicht sicher. Die Zeilen stehen deshalb so da, wie sie gedruckt sind, auch mit ihren Lücken |
| „1 Seite nur als Bild“ | Eine gescannte Seite. Sie ist als Bild zu sehen, und die Suche findet nichts darin, außer der nächste Hinweis steht dabei |
| „1 Text automatisch erkannt“ | Der Text unter dem Bild kommt von einem Scanner, und die Suche findet ihn. Buchstaben und Zahlen können falsch sein; im Zweifel gilt das Bild |
| „1 zugeschnittenes Bild steht ganz da“ | Auch der abgeschnittene Teil ist jetzt zu sehen. Darf das niemand, schneiden Sie das Bild vorher wirklich zu, und bringen Sie die Datei neu ein |
| „1 Bild steht ganz da, auf der Folie liegt etwas darüber“ | Auf der Folie verdeckt eine Form einen Teil des Bildes, und hier steht das Bild ohne sie. Oft ist das nur Schmuck. **Sehen Sie nach, ob darin etwas verdeckt werden sollte:** Dann verdecken Sie es im Bild selbst, und bringen Sie die Datei neu ein |
| „1 Text steht ganz da, im Original ist er vielleicht nicht zu sehen“ | Auf der Folie liegt eine Form, eine dicke Linie, eine Tabelle oder ein Bild über dem Text oder einem Teil davon; in Word oder auf der Folie hat der Text die Farbe seines Hintergrunds; in einem PDF war nicht sicher zu erkennen, ob er sich von seinem Grund abhebt oder unkenntlich gemacht ist. Oft ist es harmlos, etwa ein Bild am Rand oder ein Schatten. **Sehen Sie nach, ob dort etwas verdeckt werden sollte:** Dann löschen Sie es in der Datei, und bringen Sie sie neu ein |
| „240 Kopf- oder Fußzeilen weggelassen“ | Sie stehen auf jeder Seite, einer Folie oder in Word und kommen nicht mit. Das steht nur bei der Datei, solange Sie über den Stand entscheiden. Seitenzahlen allein werden nicht gezählt |
| „240 Kopf- oder Fußzeilen mit einem Vermerk wie vertraulich oder intern weggelassen“ | **Klären Sie, für wen die Datei gedacht ist,** bevor Sie den Stand verwenden. Gesucht wird nur nach wenigen Wörtern auf Deutsch und Englisch: Fehlt der Hinweis, kann trotzdem ein Vermerk dort stehen, zum Beispiel in einem Bild |
| „2 Stellen mit unsichtbarem Text weggelassen“ | Im Original sieht sie niemand, zum Beispiel in einem PDF weiß auf weiß oder unter einem Balken, in PowerPoint neben der Folie oder ganz unter einer Form, in Word als verborgen markiert. **Das ist kein Beweis, dass alles Verdeckte weg ist, und Text, den eine Website nur durch ihre Gestaltung versteckt, kommt mit** |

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

Aus der Arbeit heraus kommen Sie von einem Prozess dorthin: Wählen Sie einen Schritt und öffnen Sie **Anleitungen**. Darunter führt **Wissen zu …** zum System des Schritts und sagt, wie viele Dokumente und Quellen es gibt. Solange Sie keinen Schritt wählen, ist es der, den die Seite von selbst markiert.

Die Tabellen und Spalten eines Datenlexikons sind im Modus **Expert** zu sehen. Suchen Sie nach einem Namen, ab drei Zeichen auch nach einem Teil davon oder nach einem Wort aus einer Beschreibung. Neben jeder Spalte steht das Feld, das Ihr Modell ihr zuordnet. Steht ein Name nicht in der Liste,
heißt das nicht, dass er in der Datenbank fehlt: Die Liste muss nicht vollständig sein. Experten und Admins öffnen dort auch **Abweichungen zum Modell**.

Stimmt auf einer Seite etwas nicht, wählen Sie **Stimmt nicht oder fehlt?**. Der Hinweis geht zum System, Titel und Adresse der Seite stehen schon darin.

### Woran Sie erkennen, was gilt

Texte von anderen sagen an jedem Treffer und auf jeder Seite, von wem sie sind. Ihre eigenen Dokumente stehen darüber:

| Kennzeichen | Bedeutung |
|---|---|
| **Gilt in Ihrem Unternehmen** | Ein Dokument Ihres Unternehmens, freigegeben für den Schritt oder das System, wie es heute ist. Daneben steht, welche Abteilung es freigegeben hat |
| **Vom Hersteller** | Beschreibt den Standard. Hat Ihr Unternehmen eine eigene Anleitung dazu, gilt diese |
| **Aus dem Internet** | Aus einem Wiki, das nicht vom Hersteller ist |
| **Von außerhalb** | Eine Datei von jemand anderem, nicht vom Hersteller |
| **Interne Unterlage** | Eine Datei oder ein Wiki aus Ihrem Unternehmen, als Quelle eingebracht. In C4visual hat sie niemand freigegeben |
| **Aus dem Datenbankschema** | Die Liste der Tabellen und Spalten |

Ein Dokument Ihres Unternehmens ohne Kennzeichen ist auch in Gebrauch. Ob und von wem es freigegeben ist, steht auf seiner Seite oben ([Eine Anleitung lesen](../use/read-the-architecture.md#eine-anleitung-lesen-und-drucken)).

Bei einer Quelle steht die Version daneben, wenn sie bekannt ist. Auf der Seite einer Quelle bleibt das Kennzeichen oben stehen, während Sie lesen, auch wenn ein Treffer Sie mitten in den Text geführt hat.

## Darin suchen

Auf der Seite eines Systems oder Moduls steht oben in **Wissen** ein Suchfeld für alles, was es dazu gibt. Die Treffer stehen in der Reihenfolge, in der Sie ihnen trauen können:

1. **Dokumente des Unternehmens**, immer in der Version, die Sie geöffnet haben.
2. **Tabellen und Spalten**, nur im Modus **Expert**.
3. **Wissensquellen**. An jedem Treffer steht, von wem er ist, zum Beispiel „Vom Hersteller · Version 7.2“ ([die Kennzeichen](#woran-sie-erkennen-was-gilt)), dazu die Quelle, das Kapitel und die Seite oder Folie und wann er gelesen oder eingelesen wurde.

Ein Treffer öffnet die Seite bei dem Kapitel mit der Fundstelle. Gibt es zu denselben Wörtern etwas in anderen Systemen, stehen diese darunter, und ein Klick sucht dort.

**Anleitungen** und die Suche mit Strg+K haben unter ihren eigenen Treffern die Gruppe **Wissen zu Systemen**. Sie nennt zuerst die Systeme: Die Suche in einem System findet die richtige Seite viel öfter als die über alles.

- **Wörter und ihre Formen** findet sie immer: `Bestellung` auch in `Bestellungen`. Kürzel wie `BST-FREI` zählen am meisten.
- **Auch nach Sinn** sucht sie, wenn die Installation den [Wissens-Container](../operate/knowledge-container.md#suche-nach-sinn) hat. Dann können Sie eine ganze Frage stellen, und eine deutsche Frage findet auch eine englische Seite. An manchem Treffer steht dann „Passt vielleicht nur lose“: Ihre Wörter kommen dort nicht vor, und der Sinn ist nicht nah. Sehen Sie trotzdem hinein, gerade bei Seiten in einer anderen Sprache. Passt alles nur lose, steht vielleicht nichts dazu da. Nach einer Pause, oder während eine Datei eingelesen wird, kann eine Suche nur nach Wörtern gehen. Eine Zeile über den Treffern sagt es; nach einer Pause hilft „Noch einmal suchen“. In einem Szenario oder einer anderen Version als `main` werden Ihre eigenen Dokumente nur nach Wörtern durchsucht.
- **Ohne den Container** findet ein deutsches Wort kaum eine englische Seite. Suchen Sie dann in einer Quelle in anderer Sprache mit einem Wort dieser Sprache.
- **Was nur in einem Bild steht**, findet sie nicht, und auch nicht, was nicht gelesen wurde. Die Seite sagt es.
- **Nach einem neuen Stand** wird die Suche einen Moment vorbereitet. Solange sagt sie, dass Treffer fehlen können; sie erscheinen von selbst.
- **Wird nichts gefunden**, können Sie gleich dort melden, was fehlt.

C4visual speichert nicht, wonach Sie suchen, und es steht in keiner Adresse und keinem Protokoll.

## Ordnung halten

- **Wer dafür zuständig ist:** Nennen Sie unter „Zuständig im Unternehmen“ eine Abteilung oder Rolle.
- **Wie alt es ist:** Nach so vielen Monaten, wie Sie einstellen, steht auf den Seiten „Möglicherweise veraltet.“. Bei Dateien zählt die Ausgabe, oder der Tag des Einlesens, wenn niemand sie kennt; bei einem Wiki das letzte Einlesen. Bei einer Tabellenliste erinnert „Zu erledigen“ daran, eine neue einzubringen.
- **Das Original gibt es nicht mehr:** Kreuzen Sie es an. Die Seiten bleiben und sagen es.
- **Eine Seite, die weg muss,** weil ein Name oder ein Geheimnis darin steht: „Seite endgültig entfernen“ auf dieser Seite. Sie verschwindet sofort aus allen Quellen des Systems und seiner Module, und mit ihr jede Seite mit demselben Text. Aus diesem Wiki kommt sie nicht wieder herein, auch nicht unter einem anderen Titel. In einer anderen Version oder Sprache des Wikis ist sie eine andere Seite und bleibt, wenn dort ein anderer Text steht: Sehen Sie dort nach. Zieht das Wiki um, nennt der vorbereitete Stand die Seite, und Sie entscheiden. **Bei Dateien sehen Sie nach der nächsten Ausgabe noch einmal nach:** Eine
  Seite mit anderem Text an derselben Stelle kommt wieder herein, und der neue Stand nennt die Stelle. Nur der Verweis und ein Fingerabdruck des Textes bleiben.
- **Eine ganze Quelle:** „Löschen“ auf ihrer Karte. Ab diesem Moment kann niemand sie mehr lesen.
- **Sicherungen von vorher enthalten noch, was Sie gelöscht haben,** bis Sie sie aussondern ([Sicherung](../operate/backup.md#eine-sicherung-erstellen)).

## Wie es weitergeht

- [Den Wissens-Container einschalten](../operate/knowledge-container.md)
- [Grenzen und Speicherplatz](../operate/customization.md#wissensquellen)
- [Was ein KI-Client davon liest](expert-tools.md#wissen-zu-den-systemen) und [ein eigener Helpdesk-Assistent](../operate/helpdesk-assistant.md)
