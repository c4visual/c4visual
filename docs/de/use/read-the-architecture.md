# Die Unternehmensarchitektur lesen

<p class="lead">Wie Sie sich in den Ansichten von C4visual zurechtfinden: Landschaft, Prozesse, Stammdaten und Fähigkeiten, der geplante Stand und die Befunde. Für die Geschäftsführung und alle, die mitlesen. Sie ändern hier nichts.</p>

Alle Ansichten entstehen aus demselben Modell. Niemand zeichnet sie von Hand: Ändert die IT oder
ein Fachbereich das Modell, zeigt jede Ansicht beim nächsten Öffnen den neuen Stand.

Die Bilder zeigen das Beispielunternehmen Muster Antriebstechnik im Modus **Management** und im
hellen Design; zeigt eines einen anderen Modus, steht es dabei. Sie entstehen automatisch aus der App
und zeigen daher die aktuelle Version.

## Sich zurechtfinden

Die Navigation links führt zu den Hauptseiten. Jede beantwortet eine Frage:

| Seite | Beantwortet |
|---|---|
| **Landschaft** | Welche Systeme betreiben wir, und wie hängen sie zusammen? |
| **Prozesse** | Welche Systeme nutzt ein Prozess, und wo werden Daten von Hand weitergegeben? |
| **Anleitungen** | Wie macht man einen Schritt, wie testet man ihn, und was hilft bei den Fehlermeldungen eines Systems? |
| **Stammdaten** | Welches System führt die Kunden-, Material- oder Lieferantendaten? |
| **Kennzahlen** | Was messen wir, und woher kommt jede Zahl? |
| **Fähigkeiten** | Was muss das Unternehmen können, und welche Systeme tragen das? |
| **Architektur** | Jedes Element mit seinen Details, Schnittstellen und Prozesse als Tabellen, Kosten und Vertragsdaten |
| **Diagnosen** | Was hat C4visual gefunden, das Aufmerksamkeit verdient? |
| **Prüfung** | Welche Änderungen haben Fachbereiche vorgeschlagen? Alle dürfen sie lesen; die Experten der IT entscheiden, über Dokumente einer Abteilung auch deren Key-User. |

Alle sehen zusätzlich **Mein Bereich**: die Rollen, Systeme, Prozesse und Stammdaten eines
Fachbereichs, für Key-User die ihres eigenen. Im Modus **Expert** kommt der **Editor** hinzu. Fehlt eine der Ansichten?
Vielleicht hat Ihr Unternehmen sie ausgeschaltet; ein Admin kann sie wieder einschalten.

Die Leiste oben enthält von links nach rechts: den Stand, den Sie gerade sehen (meist `main` ·
**Ist-Stand**), das Suchfeld, den **Ansichtsmodus**, DE / EN, das Design und Ihre Initialen. Die
Initialen zeigen, als wer Sie angemeldet sind, und bieten **Abmelden**. Das Fragezeichen neben dem Titel einer Seite öffnet die Hilfe zu dieser Seite.

**Menü einklappen** unten in der Navigation verkleinert sie auf ihre Symbole, **Menü ausklappen**
zeigt die Namen wieder; <kbd>Strg B</kbd> (<kbd>⌘ B</kbd> auf dem Mac) tut dasselbe. Ihr Browser
merkt sich die Einstellung. In einem schmalen Fenster öffnet **Navigation öffnen** in der oberen
Leiste die Links; eine Auswahl schließt das Menü wieder.

::: tip Genau das teilen, was Sie sehen
Jede Seite hat eine eigene Adresse, und die Adresse enthält Stand, Filter und Einfärbung. Kopieren
Sie den Link aus dem Browser, um einer Kollegin dieselbe Ansicht zu zeigen. Sie sieht sie, soweit
ihre Rolle es erlaubt.
:::

### Was Architektur enthält

**Architektur** listet im **Katalog** jedes Element mit seinen Details. Der **Überblick**
beantwortet auch, was ausläuft und was es kostet:

- **Systeme nach Lebenszyklus**: Eine Phase öffnet die Landschaft mit diesen Systemen.
- **Kosten pro Jahr** aller Systeme, mit der Zahl der Systeme, die welche angeben.
- **Hinweise zu Terminen**: abgelaufener Herstellersupport und Verträge, bei denen der letzte Tag
  zum Kündigen in höchstens 90 Tagen kommt oder schon vorbei ist.
- **Berichtswesen** zählt die Kennzahlen und Berichte ([Kennzahlen und woher die Zahlen
  kommen](kpis.md)).

Die Reiter **Schnittstellen** und **Prozesse × Systeme** sind Tabellen, beschrieben
[weiter unten](#schnittstellen-und-prozesse-als-tabellen-lesen). Im Modus **Expert** listet der
Reiter **Datenquellen** die Datenbanktabellen ([Die Datenbanktabellen
nachschlagen](kpis.md#die-datenbanktabellen-nachschlagen)).

## Wählen, wie viel Detail Sie sehen

Der **Ansichtsmodus** oben entscheidet, wie viel technisches Detail die Ansichten zeigen. Die Seite
bleibt dieselbe; nur die Darstellung ändert sich.

| Modus | Für | Zeigt |
|---|---|---|
| **Management** | Geschäftsführung, Bereichsleitungen | Abteilungen, Werke, Systeme, Fähigkeiten und die Zahlen auf einen Blick. Keine Kennungen, Protokolle oder Formate. |
| **Key-User** | Fachbereiche | Die eigenen Prozesse, die genutzten Systeme und Module, die gepflegten Stammdaten, was zu prüfen ist |
| **Expert** | IT und Architektur | Alles, bis zu Komponenten, Schnittstellendetails, Kennungen und der Quelle in den Dateien |

Sie beginnen im Modus Ihrer Rolle; Betrachter und Admins beginnen in **Management**. C4visual merkt
sich Ihre Wahl für Ihr Konto, auch wenn Sie sich in einem anderen Browser anmelden.

Im Modus **Management** erscheinen die Beschriftungen der Linien eines Diagramms nur, solange der
Zeiger auf einer Linie steht oder die Linie ausgewählt ist. So bleibt ein großes Bild lesbar.

::: info Der Ansichtsmodus ist keine Berechtigung
Was Sie sehen und ändern dürfen, entscheidet Ihre Rolle auf dem Server, in jedem Modus gleich. Der
Wechsel zu **Expert** zeigt mehr Detail, nicht mehr Rechte. Der Modus **Management** lässt die Knöpfe zum Ändern der Architektur weg,
gleich welche Rolle Sie haben; wechseln Sie zu **Key-User** oder **Expert**, um Ihre zu sehen.
:::

## Mit der Unternehmenslandschaft beginnen

**Landschaft** öffnet die **Unternehmenslandschaft**, den Einstieg für alle.

![Die Unternehmenslandschaft: die Zahlen auf einen Blick, die Filter und die Legende über dem Landschaftsdiagramm, gruppiert nach Ebene und eingefärbt nach Lebenszyklus](../../img/landscape-de.png "Die Unternehmenslandschaft, gruppiert nach Ebene und eingefärbt nach Lebenszyklus.")

### Sehen, was auffällt

Die Zahlen auf einen Blick oben zählen, was das Unternehmen betreibt und was Aufmerksamkeit
braucht: **IT-Systeme**, **Schnittstellen**, **Manuelle Schnittstellen**, **Schatten-IT zu
prüfen**, **Medienbrüche** und **OT-Direktzugriffe**.

Eine farbige Zahl ist ein Befund. Die Zeile darunter sagt, wo er liegt; bei vielen Abteilungen oder
Prozessen nennt sie die ersten drei und zählt den Rest, und der Zeiger darauf zeigt alle. Ein Klick
auf eine Zahl öffnet die Liste dahinter: die Systeme und Schnittstellen unter **Architektur**, die
Schatten-IT unter **Prüfung**, einen Befund in seiner Ansicht oder in den **Diagnosen**.

### Die Landschaft gruppieren

Drei Schaltflächen über dem Diagramm ordnen es:

- **Nach Ebene (ISA-95)** stapelt die Systeme von **Ebene 4 · Geschäft** (etwa dem ERP) über
  **Ebene 3 · Betrieb** (dem MES) bis zu **Ebenen 2–0 · Shopfloor (OT)**. Das ist die Grenze
  zwischen IT und Produktion.
- **Nach Abteilung** und **Nach Werk** zeigen, wer welche Systeme nutzt.

Im Modus **Management** beginnt das Diagramm als Überblick: Jede Gruppe ist eine Karte, die sagt,
was sie enthält (*9 Systeme*), und die Befunde darin nennt; die Zahlen auf den Linien zwischen den
Karten zählen die Schnittstellen. Der kleine Pfeil vor dem Namen einer Gruppe öffnet oder schließt
sie; **Alle aufklappen** und **Alle zuklappen** neben den Filtern tun das für alle Gruppen. In den
Modi **Key-User** und **Expert** beginnt eine Landschaft mit bis zu 40 Karten aufgeklappt, ebenso
eine gefilterte Landschaft in jedem Modus.

### Filtern und einfärben

**Filter** über dem Diagramm grenzen es ein nach **Werk**, **Abteilung**, **Kategorie**,
**Tag**, **Herkunft** (**Nur Katalog** oder **Nur lokal (Schatten-IT)**) und, wo die IT sie
erfasst hat, **Lebenszyklus** und **Kritikalität**. Wählen Sie unter Lebenszyklus **Auslaufend**,
um zu sehen, welche Systeme auf dem Weg hinaus sind. Der Knopf zählt die aktiven Filter, die Chips
daneben entfernen je einen, und **Filter zurücksetzen** zeigt wieder alles. Die Filter bleiben
erhalten, während Sie tiefer einsteigen.

**Einfärben nach** färbt die Systeme nach **Lebenszyklus** (Standard), **Kritikalität**,
**Hosting** oder **Strategie** ein, und nach jeder anderen Eigenschaft, der die IT eine Reihenfolge
gegeben hat. Jede eingefärbte Karte nennt ihren Wert auch in Worten, die **Legende** listet die
Werte, und eine geschlossene Gruppe nennt den höchsten Wert darin mit seiner Zahl. **Standard**
zeigt die schlichten Karten; ein kopierter Link öffnet sie dann ebenfalls schlicht.

Die eingebauten Farben:

| Einfärben nach | Farben |
|---|---|
| **Lebenszyklus** | Geplant blau, Aktiv grün, Auslaufend bernstein, Abgekündigt grau |
| **Kritikalität** | Von grün (niedrig) über bernstein und orange bis rot (kritisch) |
| **Hosting** | Kühle Töne, einer je Wert |
| **Strategie** | Behalten blau, Investieren grün, Migrieren bernstein, Ablösen rot |

Ein nicht gesetzter Wert bleibt grau. Hat Ihr Admin Farbprofile gespeichert, wählt **Farbprofil**
daneben eines, etwa ein Profil, das SaaS rot zeigt. Ihre Wahl bleibt bei Ihrem Konto; bis Sie eines
wählen, und wieder, nachdem Sie den als Unternehmensstandard markierten Eintrag wählen, gilt der
Unternehmensstandard, auch wenn Ihr Admin ihn später ändert. Exporte aus der App nutzen dieselben
Farben.

### Ein System öffnen

1. *Klicken Sie auf ein System*, um rechts neben dem Diagramm seine Details zu sehen: **Nutzung**,
   **Befunde**, den Knopf **Systemkontext** und den Link **Alle Details**. Sie bleiben im Blick,
   während Sie die Seite weiter nach unten scrollen; in einem schmalen Fenster stehen sie unter
   dem Diagramm. **Details schließen**
   oder <kbd>Esc</kbd> schließt sie wieder.
2. Wo die IT sie erfasst hat, zeigt **Betrieb und Portfolio** den **Lebenszyklus**, die
   **Kritikalität**, das **Hosting**, **Fachlich verantwortlich**, **IT-verantwortlich**,
   **Herstellersupport bis**, **Vertragsende**, **Kündigungsfrist (Monate)**, **Kosten pro Jahr**,
   **Nutzerzahl** und **Strategie** (behalten, investieren, migrieren oder ablösen). Ist der
   Herstellersupport eines Systems abgelaufen, das Prozesse noch nutzen, oder rückt der
   letzte Tag zum Kündigen eines Vertrags näher, sagt **Befunde** es.
3. *Klicken Sie auf eine Linie* zwischen zwei Systemen, auch auf eine Linie einer geschlossenen
   Gruppe, um die Schnittstellen dahinter zu sehen, jede mit Richtung, Daten, Art und Befunden. Der
   Name einer Schnittstelle öffnet ihre Seite, und **Dieses Paar in der Schnittstellenliste zeigen**
   öffnet die Schnittstellentabelle für die beiden Systeme.
4. **Umfeld zeigen** in den Details eines Systems behält nur dieses System, alles eine Linie
   entfernt und deren Gruppen; **2 Schritte** erweitert es. Die Zeile über dem Diagramm sagt, wie
   viele Karten ausgeblendet sind; **Alle zeigen** bringt die ganze Landschaft zurück. Filter,
   Farben und geschlossene Gruppen bleiben.

**Alle Details** öffnet die Seite des Systems. Unter den Details listet **Was hängt an diesem
System?**, was noch daran hängt; [Sehen, was an einem System
hängt](kpis.md#sehen-was-an-einem-system-hängt) erklärt es. Dazwischen steht unter **Wissen** alles, was es über das System zu lesen gibt: die Systemanleitungen, unter
**Anleitungen zu den Schritten in diesem System** die Arbeitsanweisungen und Testfälle aller Schritte, die darin laufen, und die Wissensquellen, die
andere geschrieben haben und die niemand im Unternehmen freigegeben hat. Das Feld oben durchsucht alles davon auf einmal ([Darin suchen](../model/knowledge-sources.md#darin-suchen)). Gibt es zu
einem System nichts, sehen Leser **Wissen** nicht. Wählen Sie in einem Prozess einen Schritt und öffnen Sie **Anleitungen**: Der Link **Wissen zu …**
darunter führt hierher.

![Wissen auf der Seite des ERP: ein Suchfeld, die Systemanleitung zu bekannten Fehlermeldungen, die Anleitungen zu den Schritten darin und darunter die Tabellenliste und das Wiki des Herstellers, beide als nicht freigegeben gekennzeichnet](../../img/system-knowledge-de.png "Wissen zum ERP. Die Dokumente des eigenen Unternehmens stehen zuerst.")

Gestrichelte Karten mit **lokal (Schatten-IT)** sind Werkzeuge, die ein Fachbereich selbst
betreibt, etwa eine Excel-Liste. Die IT prüft sie. Die **Legende** erklärt Farben und Linien; ein
Klick auf **Legende** blendet ihre Einträge aus oder wieder ein, und Ihr Browser merkt sich das für
jedes Diagramm.

### Tiefer einsteigen

Der Pfeilknopf auf einer Karte oder Gruppe (*ERP öffnen*) öffnet die nächste Ebene, wie ein
Doppelklick. Die Zeile unter dem Diagramm sagt es: **Klick: Details · Pfeil oder Doppelklick:
öffnen**.

- Ein System öffnet seinen **Systemkontext**: das System in der Mitte, seine Nachbarn darüber und
  darunter, jede Linie auf der Seite zu ihrem Nachbarn, und welche Stammdaten es führt oder liest.
  Ein System mit sehr vielen Linien, oft das ERP, wird stattdessen in Schichten gezeichnet, und in
  einem großen Unternehmen beginnen die Gruppen ringsum geschlossen. Mehrere Schnittstellen zwischen
  denselben zwei Kästen sind eine Linie mit ihrer Zahl; ein Klick zeigt die Namen.
- **Ebene** wechselt zwischen **Kontext** und **Module**, im Modus **Expert** auch **Container**.
- Eine Abteilung oder ein Werk öffnet nur seinen Teil der Landschaft.
- Führt ein System viele Stammdaten-Objekte, meist das ERP, erscheinen sie als eine Karte, etwa
  **Führt 9 Stammdaten-Objekte**. Ihr Pfeil öffnet die **Datenhoheitsmatrix**.

Der Pfad über dem Titel (*Landschaft › ERP › Module*) führt Schritt für Schritt zurück.

### Die Befunde lesen

Unter der Landschaft zeigt **Auffälligkeiten** als Karten, was Aufmerksamkeit verdient: einen Medienbruch
in einem Prozess, Stammdaten, die ein System ohne Schnittstelle bekommt, einen OT-Zugriff an Ebene 3
vorbei, eine Fähigkeitslücke. Jede Karte öffnet die Ansicht, die ihn zeigt. **Alle Diagnosen**
listet jeden Befund, auch die Schatten-IT und die manuellen Schnittstellen, die die Zahlen auf einen
Blick zählen.

## Einem Prozess folgen

**Prozesse** listet jeden Prozess mit der Zahl seiner Schritte, seinen Medienbrüchen (*2
Medienbrüche*) und wie viele Schritte mit Systemen verknüpft sind (*7 von 8 Schritten verknüpft*).
Ein Klick öffnet seinen Ablauf. Über der Liste reiht die **Prozesslandkarte** die Prozesse entlang
der Wertströme des Unternehmens auf ([Die Prozesslandkarte lesen](process-map.md)).

![Der Prozessablauf von Order-to-Cash: der BPMN-Ablauf mit den System- und Datenmarken jedes Schritts](../../img/process-journey-de.png "Order-to-Cash: Jeder Schritt nennt sein System und seine Daten.")

1. Der **Ablauf** zeigt das BPMN-Diagramm. Marken an jedem Schritt nennen das System und die Daten,
   mit denen er arbeitet. Weit herausgezoomt behält ein Schritt nur seine Befunde, **Nicht
   verknüpft** und die Marke eines
   [verknüpften Prozesses](#wenn-ein-schritt-einen-eigenen-prozess-hat); zoomen Sie hinein, um die
   Marken zu lesen. Ein Prozess ohne BPMN-Diagramm zeigt
   stattdessen seine Schritte der Reihe nach.
2. *Klicken Sie auf einen Schritt*: Die **Schritt-Details** nennen das **System**, die **Rolle**,
   die Daten, die der Schritt **liest** und **schreibt**, und **über** welche Schnittstelle.
3. Der **Systemweg** darunter zeigt, welche Systeme und Schnittstellen der Prozess nacheinander
   berührt. Ein Klick auf ein System hebt seine Schritte im Ablauf hervor.

Unter dem Namen des Prozesses sagt **Fachlich verantwortlich:**, wer für ihn zuständig ist, eine Rolle oder Funktion wie *Leitung Einkauf*
([Angeben, wer für einen Prozess verantwortlich ist](keep-your-department-current.md#angeben-wer-für-einen-prozess-verantwortlich-ist)).

**Präsentieren** neben **Systemnamen anzeigen** zeigt nur den Ablauf, bildschirmfüllend und ganz,
für einen Workshop: Seitenkopf, Schritt-Details und Systemweg sind ausgeblendet. Die kleine Leiste
oben links nennt den Prozess und enthält die Zoomknöpfe, **Alles einpassen**,
**Systemnamen anzeigen**, den Status des Prozesses (dort setzen Sie ihn wie im Seitenkopf, so
stimmt eine Abstimmungsrunde den Prozess ab, während sie ihn zeigt) und
**Präsentation beenden**; <kbd>Esc</kbd> beendet sie auch. Ein Klick
auf einen Schritt hebt ihn weiter hervor; seine Details zeigt die Seite wieder, wenn die
Präsentation endet. Ein Prozess ohne BPMN-Diagramm hat kein **Präsentieren**.

### Wenn ein Schritt einen eigenen Prozess hat

Manche Schritte stehen für einen ganzen Ablauf, den ein eigener Prozess beschreibt, oft einer aus
einer anderen Abteilung. Der Wareneingang etwa lässt die Ware prüfen, und diese Prüfung beschreibt
das Qualitätsmanagement. Ein solcher Schritt trägt eine kleine Marke mit dem Namen dieses Prozesses,
im Diagramm und in der Liste der Schritte. Wo wenig Platz ist, etwa neben einem Befund, erscheint nur
das Symbol der Marke. Die Legende unter einem Diagramm nennt sie **verknüpfter Prozess**.

![Der Wareneingang: der Schritt Ware prüfen lassen, markiert mit dem Prozess Wareneingangsprüfung, und in den Schritt-Details der verknüpfte Prozess mit Abteilung, Status, Systemen und Daten](../../img/linked-step-de.png "Der Schritt Ware prüfen lassen und der Prozess, der ihn beschreibt, im Modus Key-User.")

1. *Klicken Sie auf den Schritt*: Seine Details zeigen **Verknüpfter Prozess** mit dessen
   Namen. Im Modus **Key-User** und **Expert** nennen sie auch seine **Abteilung**, seinen
   **Status** (mit **Archiviert**, wenn die Abteilung ihn nicht mehr ausführt), seine **Systeme** und
   die Daten, die er **liest** und **schreibt**.
2. *Klicken Sie auf seinen Namen*, um diesen Prozess zu öffnen. Die Zurück-Schaltfläche Ihres
   Browsers bringt Sie wieder zum Schritt.
3. Auf der Seite des verknüpften Prozesses listet **Genutzt von** die Schritte, die in ihm
   beschrieben sind, jeden mit seinem Prozess. Ein Klick öffnet diesen Prozess beim Schritt. Ein
   Prozess, mit dem kein Schritt verknüpft ist, hat kein **Genutzt von**.

Der verknüpfte Prozess läuft *innerhalb* des Schritts, danach geht der erste Prozess weiter. Die
Verknüpfung allein macht ihn unter **Vorher / Nachher** weder zum Vorgänger noch zum Nachfolger, und
seine Systeme gehören nicht zu dem **Systemweg**, den Sie gerade ansehen.

::: info Daten werden über die Verknüpfung hinweg nicht geprüft
C4visual vergleicht nicht, was der Schritt liest und schreibt, mit dem verknüpften Prozess und findet
keinen Medienbruch zwischen beiden. Was der Schritt selbst angibt, wird geprüft wie immer.
:::

Die Adresse der Seite nennt den Schritt, den Sie angeklickt haben: Kopieren Sie den Link, öffnet er
den Prozess bei diesem Schritt. Auch die Präsentation und das exportierte Bild des Ablaufs zeigen die
Marken; das Bild des Systemwegs zeigt nur Systeme. Wann ein Schritt einen eigenen Prozess verdient,
steht in [Verknüpfte Prozesse](../model/linked-processes.md).

### Ein Wort in den Anleitungen finden

Sie kennen das Wort auf dem Bildschirm, aber nicht den Namen der Anleitung? *Tippen Sie es in das Feld* auf
**Anleitungen**: eine Meldungsnummer, einen Transaktionscode oder die Wörter einer Fehlermeldung.

![Die Seite Anleitungen nach der Suche nach EK-2140: die Anleitung zu den Fehlermeldungen des ERP und weitere Dokumente, jedes mit der Stelle, an der die Nummer steht](../../img/instructions-search-de.png "Die Suche nach der Meldungsnummer EK-2140.")

- Was in einem Namen steht, erscheint sofort. Einen Moment später folgen die Dokumente, die die Wörter **in ihrem Text**
  enthalten, jedes mit der Stelle und den markierten Wörtern. Sie kommen aus allen Listen, auch Testfälle und
  Anleitungen zu Systemen.
- *Ein Teil genügt*: *2140* findet *EK-2140*, *freigabe* findet *Bestellfreigabe*. Auch andere Wortformen werden
  gefunden, *Bestellungen* ebenso wie *Bestellung*.
- *Mehrere Wörter* grenzen die Suche ein. Enthält kein Dokument alle, sagt C4visual das und zeigt die mit den meisten.
- Auch Ihre **Abteilung** und Ihre **Rolle** grenzen die Treffer ein. Anleitungen zu Systemen bleiben dabei, denn sie
  erklären die Fehlermeldungen.
- Hat ein System Handbücher oder ein Wiki, folgt darunter **Wissen zu Systemen**: was andere geschrieben haben, nie
  freigegeben. Wählen Sie dort ein System, um [alles dazu zu durchsuchen](../model/knowledge-sources.md#darin-suchen).

Wörter in Bildern werden nicht gefunden, und von einem Dokument in einem anderen System nur der Name. Wonach Sie
suchen, wird weder gespeichert noch protokolliert.

### Eine Anleitung lesen und drucken

**Anleitungen** in der Navigation listet jedes Dokument beim Prozess, zu dem es gehört. *Tippen Sie ein Wort* aus der
Anleitung, dem Prozess oder dem Schritt in das Feld oben
([Ein Wort in den Anleitungen finden](#ein-wort-in-den-anleitungen-finden)), oder wählen Sie Ihre **Abteilung** und Ihre **Rolle**: Dann
sehen Sie nur, womit Ihre Rolle arbeitet. C4visual merkt sich beides in diesem Browser. **Testfälle** und **Zu
Systemen** daneben zeigen die übrigen Dokumente. Die Adresse der Seite enthält Ihre Auswahl; so kann Ihr Intranet auf
alle Anleitungen des Lagers verlinken.

Ein Dokument steht auch auf der Seite der Rolle, die damit arbeitet, und auf der Seite des Systems oder der
Schnittstelle, die es beschreibt; die Seite eines Systems listet auch die Dokumente zu seinen Modulen. Die Seite eines Dokuments zeigt den
Text mit seinen Bildern; *klicken Sie auf ein Bild*, um es zu vergrößern. **Angaben** neben dem Text nennt, wer
zuständig ist und zu welchen Prozessschritten der Text gehört, mit ihren Rollen und Systemen.

Über dem Text steht, wer hinter ihm steht:

- **Freigegeben von … am …**: Die Abteilung selbst hat diesen Text freigegeben oder, bei einer Systemanleitung, die IT.
- **Übernommen von … am …**: Ein Experte hat den Text angenommen, auch einen, den die Abteilung eingebracht hat. Die
  Abteilung selbst hat ihn noch nicht freigegeben. So steht es bei den meisten Texten aus der Zeit vor Version 0.6.1,
  weil damals nur Experten und Admins Änderungen annahmen.
- **Vorschlag, noch nicht freigegeben**: Sie sehen eine Änderung, die jemand vorgeschlagen hat.
- **Schritt seit der Freigabe geändert** (oder **Schritt seit der Übernahme geändert**) und, bei einer Systemanleitung, **System seit der Freigabe geändert**: Der Text
  ist derselbe, aber sein Schritt hat inzwischen ein anderes System, eine andere Rolle oder andere Daten. Die Zeilen darunter
  sagen, was vorher war, was jetzt gilt und seit wann. Lesen Sie den Text mit Vorsicht, bis die Abteilung ihn geprüft hat.
  **Zuletzt bestätigt von … am …** sagt, dass das geschehen ist.

Die Texte, deren Schritt sich geändert hat, finden Sie unter **Anleitungen**: Wählen Sie **Schritt geändert** neben Abteilung
und Rolle.

**Freigegeben** und **Übernommen** gelten beide: Arbeiten Sie danach. Auch wenn sich der Schritt geändert hat, gilt der Text weiter, lesen Sie
ihn dann aber mit Vorsicht. Nur ein Vorschlag gilt noch nicht. Kommt Ihnen etwas in einem Text falsch vor, sagen Sie es mit
**Stimmt nicht oder fehlt?** ([ohne Ihren Namen](#sagen-dass-etwas-nicht-stimmt-oder-fehlt)).

**Fassungen** neben dem Text listet jede Fassung mit ihrem Tag, wer sie geschrieben (ab Version 0.6.1) und wer sie freigegeben hat, auch wenn das
dieselbe Person war. **Vergleichen** stellt sie dem aktuellen Text gegenüber; Neues ist unterstrichen, Entferntes
durchgestrichen. Wer das Dokument ändern darf, findet dort **Ältere Fassung wieder vorschlagen**.

Eine gute Anweisung passt auf ein bis zwei Seiten und beschreibt eine Aufgabe. Müssen Sie lange nach Ihrem Schritt
suchen, sagen Sie es den Autoren auf demselben Weg: [Eine Anweisung schreiben, die hilft](write-instructions.md) ist eine
Seite für sie.

**Drucken** macht daraus ein Blatt für den Arbeitsplatz: Titel, Stand, dieselbe Zeile zur Freigabe und ein QR-Code.
*Scannen Sie den Code*, um die Fassung zu öffnen, die heute gilt; sind Sie nicht angemeldet, fragt C4visual danach
und öffnet dann das Dokument. So sehen Sie, ob das Blatt an der Wand noch das aktuelle ist. Gibt es das Dokument
nicht mehr, sagt die Seite, dass der Ausdruck nicht mehr gilt.

In einem [Szenario](scenarios.md) zeigt die Seite den Text für die Zukunft. **Mit main vergleichen** stellt ihn neben
den, der heute gilt, und hebt die Unterschiede hervor.

Ein Dokument, das in einem anderen System liegt, ist mit **extern** gekennzeichnet; **Im anderen System öffnen** führt
dorthin.

### Eine Anleitung neben dem Diagramm lesen

Auf der Seite eines Prozesses lesen Sie seine Anleitungen neben dem Ablauf, in einer Prüfrunde oder für sich. Ein
Schritt mit einer Anleitung trägt im Ablauf und in der Liste der Schritte ein kleines Blatt; die Legende nennt es
**Anleitung vorhanden**.

1. Wählen Sie neben dem Ablauf **Kommentare und Anleitungen aufklappen**, dann den Reiter **Anleitungen**. Die Zahl
   darin zählt die Dokumente: zuerst die des ganzen Prozesses, dann die seiner Schritte der Reihe nach.
2. *Klicken Sie auf einen Schritt* im Ablauf oder in der Liste der Schritte: Nur seine Anleitung bleibt und öffnet sich
   gleich. Hat der Schritt mehrere, *klicken Sie die an*, die Sie brauchen. **Alle Anleitungen** bringt die ganze
   Liste zurück.
3. Lesen Sie den Text und wer ihn freigegeben hat, und *klicken Sie auf ein Bild*, um es zu vergrößern. **Öffnen**
   führt zur Seite des Dokuments; dort drucken Sie es.
4. Stimmt etwas nicht? Sagen Sie es [ohne Ihren Namen](#sagen-dass-etwas-nicht-stimmt-oder-fehlt), oder wechseln Sie für eine
   Anmerkung mit Namen zu **Kommentare**: Sie gilt dem Schritt, dessen Anleitung Sie gerade gelesen haben. Was Sie dort
   schon getippt hatten, ist noch da.

Beschreibt [ein eigener Prozess](#wenn-ein-schritt-einen-eigenen-prozess-hat) einen Schritt, stehen dessen Anleitungen
auch beim Schritt. Ein Prozess eines Wertstroms ohne Arbeitsanweisung sagt **Für diesen Prozess gibt es noch keine
Arbeitsanweisung.** Beim Präsentieren öffnet **Anleitung** in der Leiste denselben Text über dem Diagramm. In einem
Szenario oder Vorschlag gibt es keine Kommentare; dort steht **Anleitungen** allein, mit dem Text dieser Fassung.

### Sagen, dass etwas nicht stimmt oder fehlt

Sie haben einen Fehler in einer Anleitung gefunden, oder ein Schritt hat keine? Sagen Sie es dort, wo Sie gerade sind. Mehr Rechte als zum
Lesen brauchen Sie nicht.

1. Wählen Sie **Stimmt nicht oder fehlt?**: auf der Seite eines Dokuments, neben dem Diagramm eines Prozesses unten in
   **Anleitungen** (für den angeklickten Schritt, auch wenn er keine Anleitung hat) oder auf der Seite eines Systems, Moduls oder einer Schnittstelle. Neben einem Diagramm
   wählen Sie zuerst **Kommentare und Anleitungen aufklappen**, dann **Anleitungen**. Auf einem Ausdruck scannen Sie den QR-Code: Er öffnet die
   Seite des Dokuments.
2. Wählen Sie **Etwas stimmt nicht** oder **Etwas fehlt** und schreiben Sie ein, zwei Sätze. Bitte keine Namen und keine
   Kundendaten. Vor dem Senden sagt der Dialog alles, was mitgeht.
3. **Senden**. Die Key-User der Abteilung, die Experten und die Admins können Ihren Hinweis sofort lesen.

**Das ist keine Support-Anfrage. Sie bekommen keine Antwort.** Brauchen Sie jetzt Hilfe, sehen Sie im Dialog nach: Vielleicht hat Ihr
Unternehmen dort eingetragen, wo es sie gibt.

**Ihr Name wird nicht gespeichert.** Auch die Uhrzeit nicht, nur der Tag. Trotzdem kann jemand erraten, dass der Hinweis von Ihnen ist: an Ihren
Worten oder weil nur wenige diese Seite lesen. Schreiben Sie also nur, was Sie auch laut sagen würden.

Ab dann sehen alle an dieser Stelle, wie viele Hinweise offen sind, etwa *2 Hinweise offen, zuletzt am 03.03.2027*, aber nicht, was darin
steht. So weiß der Nächste, dass er aufpassen muss. Die Zeile verschwindet, sobald die Hinweise erledigt sind. Ein Snapshot nimmt keine
Hinweise an, weil sich darin nichts mehr berichtigen lässt.

### Anmerkungen in der Prüfung festhalten

Wenn Sie einen Prozess mit seinen Key-Usern durchgehen, halten Sie fest, was auffällt, direkt auf
der Prozessseite, auf `main`: Kommentieren darf jeder, der das Modell liest, auch Betrachter. Ein
Kommentar ist eine Anmerkung, keine Änderung: Das Modell bleibt, wie es ist, bis jemand die Änderung
vorschlägt.

![Die Kommentare zu Order-to-Cash nach einer Prüfung: ein Änderungswunsch zu einem Schritt mit einer Antwort, eine Frage zu einem anderen Schritt und ein Hinweis zum Prozess, jeweils mit ihrem Status, neben dem Ablauf, darüber das Feld für einen neuen Kommentar](../../img/process-comments-de.png "Kommentare zu Order-to-Cash, in einer Prüfung festgehalten.")

1. **Kommentare** neben dem Ablauf listet die Kommentare zum Prozess und zu seinen Schritten; die
   Zahl im Reiter zählt die offenen. **Offene** zeigt die offenen, **Alle** jeden. Der
   Kommentar zu einem Schritt nennt seinen Schritt: Ein Klick zeigt diesen Schritt. In einem
   schmalen Fenster steht **Kommentare** unter dem Ablauf.
2. Zum Kommentieren schreiben Sie in das Feld oben in **Kommentare**, wählen die **Art**
   (**Hinweis**, wenn Sie nicht **Änderungswunsch**, **Frage** oder **Problem** wählen) und wählen
   **Kommentieren**. <kbd>Strg</kbd>+<kbd>Enter</kbd> sendet ihn auch. Ohne angeklickten Schritt
   gilt der Kommentar dem ganzen Prozess; nachdem Sie einen Schritt im Ablauf angeklickt haben,
   diesem Schritt, und **Bezug** stellt ihn wieder auf den Prozess.
3. **Kommentar zum Schritt** in den Details eines Schritts öffnet dasselbe Feld für diesen Schritt.
   Ein Schritt mit offenen Kommentaren trägt im Ablauf eine kleine Sprechblase mit ihrer Anzahl.
4. Beim Präsentieren öffnet **Kommentar** in der Leiste das Feld, ohne die Präsentation zu verlassen:
   zum angeklickten Schritt oder zum Prozess (**Bezug**).

Zuerst ist **Kommentare** ein schmaler Streifen neben dem Ablauf mit der Zahl der offenen Kommentare und
der [Anleitungen](#eine-anleitung-neben-dem-diagramm-lesen), sodass das Diagramm die ganze Breite
bekommt. **Kommentare und Anleitungen aufklappen** öffnet ihn und passt das Diagramm in den schmaleren
Ablauf ein; **Kommentare und Anleitungen einklappen** faltet ihn wieder zu. Ihr Browser merkt sich die
Wahl und den Reiter.

Unter einem Kommentar fügt **Antworten** eine kurze Antwort hinzu. Experten, Admins und die Key-User
der Abteilung des Prozesses setzen den **Status**: **offen**, **erledigt** oder **verworfen**; der
Kommentar nennt dann, wer das wann getan hat. Ihren eigenen Kommentar löschen Sie, solange niemand
geantwortet hat; ein Admin löscht jeden. Ein Kommentar, dessen Prozess sich seit dem Schreiben
geändert hat, sagt **Prozess seither geändert**. Kommentare bleiben beim Prozess, wenn er umbenannt
wird, und bei einem entfernten oder archivierten. Exporte des Ablaufs zeigen sie nie.

Ein **Medienbruch** heißt: Zwischen zwei Schritten gehen Daten ohne Schnittstelle von einem System
ins andere, von Hand. Hier gehen Zeit und Qualität verloren, deshalb lohnt sich der Blick hierher
zuerst.

## Sehen, wer welche Stammdaten führt

**Stammdaten** öffnet die **Datenhoheitsmatrix**. Im Beispielunternehmen ist jede Zeile ein System
und jede Spalte ein Stammdaten-Objekt, etwa der Materialstamm, sein Name oben auf bis zu zwei
Zeilen. Mit dem Zeiger auf einem Namen erscheinen der ganze Name und die Abteilungen, die die Daten
pflegen.

![Die Datenhoheitsmatrix: eine Zeile je System, eine Spalte je Stammdaten-Objekt](../../img/master-data-matrix-de.png "Die Datenhoheitsmatrix. Öffnen Sie ein Objekt, um seine Attributgruppen zu sehen.")

Eine Zelle zeigt das stärkste Symbol über die Attributgruppen des Objekts:

| Symbol | Bedeutet |
|---|---|
| **F** | **führend**: Die Daten entstehen hier und sind maßgeblich |
| **K** | **Konsument**: Das System bekommt die Daten über eine Schnittstelle |
| **K~** | **nur manuell**: Jemand überträgt die Daten von Hand |
| **K!** | **ohne Schnittstelle**: Das System nutzt die Daten, aber nichts liefert sie |

Mit dem Zeiger auf einem Symbol erscheint seine Bedeutung. Jede Attributgruppe braucht genau ein
führendes System; keines oder mehrere sind ein Befund.

### Mit der Matrix arbeiten

- Die Tabelle füllt die Breite des Fensters und rollt nur seitlich, wenn ihre Spalten nicht passen.
  Nur die Tabelle rollt; ihre Überschriften und die erste Spalte bleiben stehen.
- Der Pfeil vor dem Namen eines Objekts öffnet seine Attributgruppen, jede mit eigenen Symbolen, und
  **ganzes Objekt** zeigt die Systeme, die das Objekt als Ganzes nutzen. **Alle aufklappen** und
  **Alle zuklappen** öffnen oder schließen alle Objekte; C4visual merkt sich, welche Sie geöffnet
  haben.
- Das Suchfeld zeigt nur die Objekte oder Attributgruppen, deren Name passt.
- **Filter** blendet mit **Nur führende Systeme** die Systeme aus, die nichts führen, und ordnet
  unter **Spalten** die Systeme **Nach Kennung**: die, die am meisten führen, zuerst.
- **Zeilen** tauscht Zeilen und Spalten: **Daten** stellt die Objekte in die Zeilen, mit der Spalte
  **gepflegt von**; **Systeme** stellt die Systeme dorthin. Zuerst steht die längere Liste senkrecht,
  und C4visual merkt sich Ihre Wahl.

### Ein Objekt öffnen

*Klicken Sie auf den Namen eines Objekts*, oder wählen Sie **Objekt** unter **Darstellung**, um seine
Stammdatenkarte zu öffnen: **Wer führt was, wohin fließt es** zeichnet den Datenfluss, und
**Befunde** daneben nennt die Befunde des Objekts. **Matrix** führt zurück.

Unter der Karte listet **Felder** die Felder jeder Attributgruppe: **Feld**, **Typ**,
**Schlüssel**, **Verweis auf** (das Objekt, auf das ein Feld zeigt), **Werte** (die Codeliste, ein
Code und seine Bezeichnung je Zeile) und **Bedeutung**. Eine Gruppe ohne Felder zeigt stattdessen
ihre Attribute; Experten wandeln sie mit **Attribute in Felder umwandeln** in Felder um.

Hat die IT die Datenbanktabellen beschrieben, folgt **Gespeichert in**: die Systeme, deren Tabellen
das Feld halten, das führende System zuerst. Im Modus **Expert** nennt es Tabelle und Spalte, etwa
`CRM · ACCOUNT.ACCOUNT_NO`.

### Bewegungsdaten

In den Modi **Key-User** und **Expert** stehen unter der Überschrift die Reiter **Datenhoheit**,
**Bewegungsdaten** und **Datenmodell**. **Bewegungsdaten** listet die Belege (Aufträge, Rechnungen,
Bestände …) mit ihrem **Ursprung** (dem System, das sie erzeugt), **Körnung** (was ein Datensatz
ist, etwa eine Zeile je Rechnungsposition), **Kopf** (dem Beleg, zu dem eine Zeile gehört), der
Zahl der **Felder**, den daraus berechneten **Kennzahlen** und **Stichtag** (Bestand zum
Periodenende, nie über die Zeit summiert). Ein Name öffnet die Seite des Belegs mit seinen Befunden
und Feldern. Das **Datenmodell** erklärt [Kennzahlen und woher die Zahlen
kommen](kpis.md#sehen-wonach-sich-eine-zahl-aufgliedern-lässt).

## Sehen, was das Unternehmen kann

**Fähigkeiten** öffnet die **Fähigkeitenlandkarte**: was das Unternehmen können muss, von Markt
und Kunde bis zu den Finanzen, und welche Systeme jede Fähigkeit unterstützen. Die Bereiche laufen
in Spalten, die das Fenster füllen.

![Die Fähigkeitenlandkarte nach Abdeckung eingefärbt, mit den Lücken Qualitätsprüfung und Instandhaltung](../../img/capability-map-de.png "Die Fähigkeitenlandkarte, nach Abdeckung eingefärbt.")

Die Zahlen oben sagen, wie viele Fähigkeiten es gibt, wie viele **unterstützt** sind, und nennen die
**Lücken** und **Überschneidungen**.

Nach **Abdeckung** eingefärbt, dem Standard, hat jede Fähigkeit **ein System**, **mehrere
Systeme** oder ist eine **Lücke (kein System)**. Jede Kachel nennt ihre Systeme und darunter ihre
Prozesse.

- Eine *Lücke* ist etwas, das das Unternehmen tut, ohne dass ein System es trägt.
- Eine *Überschneidung*, mehrere Systeme für eine Fähigkeit, ist ein Kandidat für die
  Konsolidierung.

Weitere Einfärbungen:

- **Anteil Schatten-IT**: welche Fähigkeiten **ohne Schatten-IT**, mit **teilweise Schatten-IT**
  oder mit **nur Schatten-IT** laufen.
- Eine Eigenschaft, die die IT erfasst hat, etwa **Kritikalität** oder **Lebenszyklus**. Eine
  Fähigkeit ohne Wert zeigt **nicht angegeben**. Eine Eigenschaft der Systeme färbt eine Fähigkeit
  nach ihren unterstützenden Systemen: deren Wert, wenn alle ihn teilen, **gemischt**, wenn sie sich
  unterscheiden. Die Kacheln nehmen dieselben Farben wie die Karten der Landschaft an und das
  Farbprofil, das neben **Einfärben nach** gewählt ist.

*Klicken Sie auf eine Fähigkeit*, um die Systeme und Prozesse zu sehen, die sie unterstützen. **Was
auffällt** unter der Karte sammelt die Lücken, die Überschneidungen und das System, das die meisten
Fähigkeiten trägt.

## Den Plan oder einen früheren Stand ansehen

Der Stand oben links, meist `main`, ist das, was Sie sehen. Ein Klick darauf wählt einen anderen:

| Gruppe | Was es ist | Die obere Leiste zeigt zum Beispiel |
|---|---|---|
| **Ist-Stand** | `main`, die Architektur, wie sie heute ist | `main` · **Ist-Stand** |
| **Szenarien** | Ein geplanter Stand, an dem die IT arbeitet, ohne den heutigen zu ändern | `scenario/soll-2027` · **Soll** |
| **Snapshots** | Ein festgehaltener früherer Stand, etwa zum Quartalsende. Er ändert sich nie. | `snapshot/ist-2026-q3` · **Snapshot** |
| **Vorschläge** | Ein offener Änderungsvorschlag, so wie das Modell nach der Übernahme aussähe | Nummer und Titel des Vorschlags |

Dieselbe Seite öffnet sich in diesem Stand, mit allen Zahlen und Befunden.

- In einem Szenario zeigt die obere Leiste, wie viele Änderungen es gegenüber `main` hat. Auf der
  Landschaft, im **Systemweg** eines Prozesses und in der Stammdatenkarte eines Objekts zeichnet
  **Änderungen zeigen** sie ein: neue, geänderte und entfernte Elemente. Ein Klick auf die Zahl
  öffnet die Liste der **Änderungen**.
- Auf einem Snapshot stellt **Vergleichen** ihn dem Stand gegenüber, von dem Sie kamen, etwa den
  heutigen Stand dem Ende des letzten Quartals.

![Vergleichen auf dem Snapshot von Q3: die Landschaft mit eingeschalteten Änderungen und der Liste der Änderungen](../../img/compare-snapshot-de.png "Der heutige Stand im Vergleich mit dem Ende von Q3: eine neue Schnittstelle.")

Zurück zum heutigen Stand: die Liste wieder öffnen und `main` wählen. Wie Experten Szenarien und
Snapshots anlegen und vergleichen, steht in [Szenarien: Ist und Soll](scenarios.md).

## Die Befunde abarbeiten

**Diagnosen** listet die **Befunde** des Stands, den Sie sehen: Medienbrüche, Schatten-IT, manuelle
Schnittstellen, Stammdaten ohne oder mit mehreren führenden Systemen, Maschinen, die Systeme an der
Betriebsebene vorbei erreichen.

- Jede Zeile nennt die **Schwere**, den **Befund** (im Modus **Management** die **Meldung**) und das **Element**. Einen **Fehler** muss die
  IT beheben, eine **Warnung** verdient einen Blick, ein **Hinweis** dient Ihrer Information.
- In den Modi **Key-User** und **Expert** steht über jeder Meldung ihr Name. Ein Klick darauf erklärt den
  Befund: **Was das heißt**, **Warum es wichtig ist** und **So beheben Sie es**. Dort zeigen Sie auch nur die
  Befunde dieser Art, und **In der Hilfe öffnen** führt zum Eintrag in [Diagnosen](../reference/diagnostics.md).
  <kbd>Esc</kbd> schließt die Erklärung. Auf den Seiten von Elementen und Prozessen, in **Mein Bereich**, im Editor und in einem Vergleich öffnet der Name sie genauso.
- **Alle**, **Fehler**, **Warnungen** und **Hinweise** filtern nach Schwere; unter **Abteilung**
  wählen Sie eine Abteilung statt **Alle Abteilungen**. Im Modus **Key-User** öffnet die Liste mit
  Ihrer eigenen Abteilung.
- Eine Zahl auf einen Blick öffnet die Liste nur mit ihren Befunden; ein Chip mit ihrem **Code**
  zeigt das, und ein Klick darauf listet wieder alle Befunde.
- Ein Klick auf das Element öffnet seine Seite mit allen Details. Im Modus **Expert** kommen der
  **Code** des Befunds und seine **Quelle** in den Dateien hinzu.

Dieselben Befunde stehen auch an den Elementen selbst: als Marken in den Diagrammen und unter
**Befunde** in den Details.

## Mit Strg+K überallhin springen

Drücken Sie <kbd>Strg K</kbd> (<kbd>⌘ K</kbd> auf dem Mac) oder klicken Sie ins Suchfeld, um die
**Befehlspalette** zu öffnen. Tippen Sie ein paar Buchstaben, oder fügen Sie einen Code oder eine Meldungsnummer ein:
Der erste Treffer ist markiert. Mit den Pfeiltasten wählen Sie einen anderen. Drücken Sie <kbd>Enter</kbd>; <kbd>Esc</kbd> schließt sie.

| Gruppe | Enthält |
|---|---|
| **Elemente** | Systeme, Module, Prozesse, Stammdaten und Attributgruppen, Fähigkeiten, Abteilungen, Werke, Gesellschaften, Rollen, externe Akteure, Schnittstellen, Bewegungsdaten, OT-Zonen und Anlagen, Kennzahlen, Berichte, Felder, Wertströme mit ihren Abschnitten und Dokumente. Im Modus **Expert** auch Container, Komponenten und die Datenbanktabellen und -spalten. |
| **Ansichten** | Jede Seite der Navigation, mit einer kurzen Erklärung. **Medienbrüche** und **Schatten-IT** öffnen die Diagnosen, auf sie gefiltert. |
| **Ansichtsmodus**, **Design**, **Sprache** | Umschalten, ohne zur Maus zu greifen |
| **Hilfe** | Der Leitfaden zu Ihrem Ansichtsmodus, in einem neuen Tab |
| **Konto** | Ihre API-Tokens |
| **Administration** | Für Admins: jede Seite der Administration, etwa **Personen** und **Protokoll** |
| **Aktionen** | **Dateien hochladen** und **Aus Tabelle übernehmen**, wo Sie sie nutzen dürfen |
| **Befunde** | Jede Art von Befund, nach ihrem Code (`MD-003`) oder einem Wort ihres Namens, mit der Zahl in dieser Version. Öffnet die Liste mit der Erklärung |
| **In Anleitungen** | Dokumente, die Ihre Wörter in ihrem Text enthalten, mit der Stelle. Sie erscheinen einen Moment nach den übrigen |
| **Wissen zu Systemen** | Darunter, wenn ein System [Wissensquellen](../model/knowledge-sources.md#darin-suchen) hat: zuerst die Systeme, dann Tabellen im Modus **Expert** und Seiten aus Handbüchern und Wikis |

Jedes Element sagt, was es ist, und wo es hilft seine Abteilung oder seine Endpunkte, etwa
*Schnittstelle · CRM → ERP*. Ein Prozess öffnet seinen Ablauf, Stammdaten ihre Karte, eine
Kennzahl oder ein Bericht seine Seite unter **Kennzahlen**, jedes andere Element seine Seite in
**Architektur**.

Die Palette durchsucht den Stand, den Sie sehen. Elemente findet sie nach Name oder Kennung, die besten Treffer zuerst.
Jedes Wort, das Sie tippen, muss darin vorkommen, in beliebiger Reihenfolge; Groß- und Kleinschreibung
zählen nicht, Umlaute schon (*geschaftskritisch* findet *geschäftskritisch* nicht). Eine Kennzahl,
ein Bericht, ein Stammdaten-Objekt oder ein Feld wird auch über seine anderen Namen gefunden:
*Net sales* findet *Nettoumsatz*. Eine Datenbanktabelle wird über ihren physischen Namen
(*RECHNUNGSKOPF*) oder ihre Kennung gefunden, eine Spalte auch als *TABELLE.SPALTE*.

::: tip Die Systeme eines Herstellers finden
Tippen Sie den Namen eines Herstellers, etwa *SAP*. Elemente, die nur über Beschreibung,
Hersteller, Kategorie, Tags oder Eigenschaftswerte passen, stehen unter den Seiten bei **Weitere
Elemente**, sodass <kbd>Enter</kbd> weiterhin die Seite öffnet, deren Namen Sie getippt haben.
:::

## Sich in einem großen Bild bewegen

Jedes Diagramm in C4visual funktioniert gleich, auch die Prozessabläufe:

- *Ziehen* verschiebt das Bild. Ein großes Bild beginnt in lesbarer Größe.
- Das Mausrad rollt die Seite. Zum Zoomen halten Sie <kbd>Strg</kbd> (<kbd>⌘</kbd> auf dem Mac)
  und drehen das Rad, oder Sie ziehen auf dem Trackpad zwei Finger auseinander. **Vergrößern** und
  **Verkleinern** tun dasselbe.
- **Alles einpassen** (vier Pfeile nach innen) zeigt das ganze Bild auf einmal.
- Mit der Tastatur wechseln die Pfeiltasten zwischen den Elementen (auf der Landschaft auch den
  Linien), <kbd>Enter</kbd> wählt aus, <kbd>Enter</kbd> noch einmal öffnet, <kbd>Esc</kbd> hebt die
  Auswahl auf; <kbd>+</kbd> und <kbd>-</kbd> zoomen, <kbd>0</kbd> zeigt alles.

Wer eine Gruppe auf der Landschaft aufklappt, behält sie unter dem Zeiger, und die Seite rollt nur
so weit, dass das ganze Bild zu sehen ist.

**Präsentieren** im Seitenkopf zeigt nur das Bild, bildschirmfüllend und ganz, für einen Workshop
oder eine Besprechung: ohne Navigation, Zahlen, Filter und Befunde. Eine kleine Leiste oben links
nennt die Ansicht und enthält die Zoomknöpfe, **Alles einpassen**, **Legende** und **Präsentation
beenden**; <kbd>Esc</kbd> beendet sie auch. In der Präsentation zoomt das Rad ohne Taste.

## Schnittstellen und Prozesse als Tabellen lesen

**Architektur** hat die Reiter **Überblick**, **Schnittstellen** und **Prozesse × Systeme**, für
Experten und Admins auch **Kommentare** ([Die Kommentare zu Prozessen abarbeiten](review-and-decide.md#die-kommentare-zu-prozessen-abarbeiten)).
Die Tabellen beantworten eine Frage ohne Diagramm; die Befehlspalette öffnet sie auch.

### Schnittstellen

Eine Zeile je Schnittstelle: ihr Name, **Von** und **Nach** (ein Klick öffnet das Element), die
**Daten**, die sie trägt, die **Art** (das Protokoll; *manuell* heißt, ein Mensch bewegt die Daten),
**Format**, **Auslöser**, **Richtung**, **Eigentümer / Abteilung** (*lokal* für ein eigenes Werkzeug
eines Fachbereichs) und ihre **Befunde**. Die Zeile neben der Überschrift zählt sie, etwa *20
Schnittstellen, davon 2 manuell*.

Das Suchfeld findet Namen, Systeme und Daten. **Filter** grenzt ein auf die Systeme, an denen eine
Schnittstelle beginnt oder endet, eine Abteilung, **Nur manuelle**, **Nur mit Befunden** und **Nur
lokale**. Die Filter sind Teil der Adresse, ein kopierter Link zeigt also dieselben Zeilen; **Filter
zurücksetzen** hebt sie auf.

### Prozesse × Systeme

Eine Zeile je Prozess, nach Abteilung gruppiert, und eine Spalte je System. Eine Zahl sagt, wie
viele Schritte des Prozesses auf diesem System laufen; ein Modul zählt für sein System, und der
Zeiger auf der Zahl zeigt die Module. Die Spalte **ohne IT** zählt die Schritte ohne System.

- Der Zeiger auf dem Namen eines Prozesses zeigt, wie viele Schritte und Systeme er hat, auf dem
  Namen eines Systems, in wie vielen Prozessen es genutzt wird.
- Ein Klick auf eine Zahl öffnet den Prozessablauf mit diesen Schritten markiert; ein Name öffnet
  den Prozess oder das System.
- **Zeilen** tauscht Zeilen und Spalten (**Prozesse** oder **Systeme**). Zuerst steht die längere
  Liste senkrecht, und C4visual merkt sich Ihre Wahl.

## Ein Bild oder eine Tabelle in einen Bericht übernehmen

**Exportieren** im Kopf einer Ansicht speichert das ganze Diagramm oder die ganze Tabelle, nicht nur
den sichtbaren Ausschnitt, mit Legende und einer Fußzeile mit Unternehmen, Ansicht, Stand,
Quell-Commit und Datum. Stellen Sie Filter, Ansichtsmodus, Gruppierung, geschlossene Gruppen und
Vergleich vorher ein; der Export übernimmt sie. Auswahlringe, der Zeiger und die Detailbereiche neben
einem Diagramm bleiben außerhalb des Bilds. Während einer Präsentation ist der Kopf ausgeblendet:
Beenden Sie sie zum Exportieren.

| Format | Wofür |
|---|---|
| **SVG (.svg)** | Folien, die Sie bearbeiten wollen. Der Text bleibt Text: Installieren Sie IBM Plex Sans und IBM Plex Mono (freie Schriften) auf dem Rechner, der es öffnet, für genaue Textbreiten. |
| **PNG (2×)** | Ein festes Bild in doppelter Größe, mit den Schriften von C4visual. Für ein sehr großes Bild nehmen Sie SVG oder PDF. |
| **PDF (Drucken…)** | Ein einseitiges Dokument. Wählen Sie im Druckdialog *Als PDF speichern*, die eigene Seitengröße des Dokuments und keine Ränder, Kopf- oder Fußzeilen; prüfen Sie die Vorschau. |
| **CSV (.csv)**, **Excel (.xlsx)** | Die Tabellen: Datenhoheit, Schnittstellen, Prozesse × Systeme, Kennzahlen und die anderen. Die aktuellen Zeilen, Reihenfolge und Spalten, in der Sprache der Oberfläche. |

- **Bildthema** wählt **Hell (Standard)** oder **Dunkel** für das exportierte Bild; das Design der
  App bleibt, wie es ist.
- In einem Prozessablauf wählt **Diagramm** den **Ablauf** (mit seinen Marken, der Legende und dem
  bpmn.io-Wasserzeichen) oder den **Systemweg**. Ein Prozess ohne BPMN exportiert seinen Systemweg.
- Eine CSV-Datei nutzt UTF-8 und Semikolons und setzt ein Apostroph vor Text, den eine
  Tabellenkalkulation als Formel lesen könnte. Excel-Zellen bleiben reiner Text. Die Dateinamen
  enthalten Ansicht, Stand und Datum.

Für Katalogdaten in der Form der Importvorlage öffnen Sie **Architektur**, **Überblick** und wählen
**Katalog exportieren**: eine Arbeitsmappe oder eine CSV-Datei mit Systemen, Stammdaten,
Schnittstellen, Fähigkeiten oder Feldern. Alle, die das Modell lesen dürfen, dürfen sie
herunterladen. Experten und Admins finden dort auch **Dokumente mit Bildern (.zip)**: alle Dokumente des
geöffneten Stands mit ihren Bildern
([Das Archiv der Dokumente](../operate/documents.md#das-archiv-der-dokumente-neben-der-sicherung)).

Im Modus **Expert** bietet **Exportieren** auch das **KI-Kontextpaket** als **Markdown (.md)** oder
**JSON (.json)**: das fachliche Datenmodell des offenen Stands (Stammdaten, Bewegungsdaten und
Kennzahlen mit Bedeutung, Feldern und Codelisten) für einen KI-Assistenten, in der Sprache der
Oberfläche, ohne einen einzigen Datensatz. Es ist derselbe Text, den ein MCP-Client bekommt
([Editor, Git, VS Code und MCP](../model/expert-tools.md#das-ki-kontextpaket-exportieren)).

::: info Folien in anderen Programmen
Das SVG nutzt einfache Vektorformen und Ersatzschriften. Ändert ein Programm, in das Sie es
importieren, Textbreiten oder Pfeilspitzen, nehmen Sie das PNG, oder prüfen Sie den Import, bevor Sie
die Folien weitergeben.
:::

## Sprache und Design wechseln

DE / EN oben schaltet die Oberfläche zwischen Deutsch und Englisch um; der Browser merkt es sich.
Beim ersten Besuch folgt sie der Sprache Ihres Browsers. Namen und Beschreibungen im Modell bleiben,
wie Ihr Unternehmen sie geschrieben hat; sie werden nicht übersetzt.

Der Knopf daneben wechselt zwischen **Helles Design** und **Dunkles Design**. In der Befehlspalette
bietet **Design** auch **Systemeinstellung**, das dem Betriebssystem folgt. Beide Knöpfe stehen auch
auf der Anmeldeseite und auf den Seiten **Seite nicht gefunden**, **Etwas ist schiefgelaufen** und
**Kein Zugriff**, sodass Sie vor der Anmeldung umschalten können.

## Wie es weitergeht

- [Kennzahlen und woher die Zahlen kommen](kpis.md): was das Unternehmen misst, und wie jede Zahl von
  der Quelltabelle bis in den Bericht kommt.
- [Szenarien: Ist und Soll](scenarios.md): den Soll-Stand planen und mit heute vergleichen.
- [Den eigenen Bereich pflegen](keep-your-department-current.md): für Key-User, die berichtigen
  wollen, was sie sehen.
