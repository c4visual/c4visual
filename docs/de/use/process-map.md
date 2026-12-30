# Die Prozesslandkarte lesen

<p class="lead">Wie sich die Prozesse des Unternehmens entlang seiner Wertströme aufreihen: welche Abteilung in welchem Abschnitt arbeitet, wer an wen übergibt und wo die Datenflüsse eine Übergabe nahelegen, die niemand eingetragen hat. Für die Geschäftsführung, Abteilungsleitungen und alle, die einen Ablauf über Abteilungen hinweg besprechen.</p>

Ein *Wertstrom* ist ein Ablauf durch das ganze Unternehmen, etwa ein Auftrag von der ersten Anfrage
bis zur Zahlung, in *Abschnitte* geteilt. Die **Prozesslandkarte** zeigt jeweils einen Wertstrom:
die Abschnitte von links nach rechts, die Abteilungen von oben nach unten und in jeder Zelle die
Prozesse, die eine Abteilung in diesem Abschnitt betreibt.

Im Beispielunternehmen Muster Antriebstechnik gibt es zwei: den Maschinenauftrag, das Neugeschäft
von der Anfrage bis zur Rechnung in acht Abschnitten, und den Aftermarket-Auftrag für Ersatzteile,
Austauschantriebe und Service in sechs. Die Namen von Wertströmen, Abschnitten und Prozessen sind
Daten des Unternehmens und stehen so da, wie es sie geschrieben hat.

## Die Karte finden

**Prozesse** in der Navigation öffnet die Seite **Wertströme**: die **Prozesslandkarte** über der
Liste der Abteilungen. Die Zeile unter dem Titel nennt den Wertstrom und zählt, was die Karte
zeigt, etwa *Maschinenauftrag · 8 Abschnitte · 23 Prozesse · davon 19 abgestimmt · 14 Abteilungen ·
1 Hinweis*; die abgestimmten zählt sie, sobald ein Prozess der Karte diesen Status hat. Die
Karte ist so hoch, wie sie in ihrer ganzen Breite braucht, und die Seite rollt an ihr vorbei.

- **Karte ausblenden** klappt die Karte weg, **Karte zeigen** holt sie zurück; der Browser merkt
  sich Ihre Wahl. Auf einem schmalen Bildschirm beginnt die Karte ausgeblendet.
- **Wertstrom** in der linken oberen Ecke der Karte wechselt zwischen den Wertströmen.
- **Bereich** zeigt mit **Alle** das ganze Unternehmen oder eine Abteilung mit ihren
  Unterabteilungen. Die Liste der Abteilungen unter der Karte folgt dem Bereich.
- **Aktiv** und **Archiviert** über der Liste der Abteilungen wechseln zwischen den Prozessen,
  die die Abteilungen ausführen, und den archivierten, die die Karte nie zeigt
  ([Einen Prozess archivieren und wiederherstellen](keep-your-department-current.md#einen-prozess-archivieren-und-wiederherstellen)).
  Der Schalter erscheint, sobald der Bereich einen archivierten Prozess hat.

Wertstrom, Bereich, ein gewählter Abschnitt und ein ausgewählter Prozess stehen in der Adresse.
Kopieren Sie sie, um jemandem genau das Bild zu schicken, das Sie gerade sehen.

::: info Noch kein Wertstrom
Solange die IT keinen Wertstrom angelegt hat, erklärt die Karte, was sie braucht. Experten und
Admins können dort mit einer Vorlage beginnen: [Wertströme und Übergaben](../model/value-streams.md)
zeigt, wie.

Zeigt **Prozesse** nur eine Liste mit dem Titel **Alle Prozesse**? Dann hat Ihr Unternehmen die Wertströme ausgeschaltet
([Eine Seite fehlt](troubleshooting.md#eine-seite-oder-ein-eintrag-im-menü-fehlt)).
:::

## Das Raster lesen

![Die Prozesslandkarte des Maschinenauftrags: acht Abschnitte von links nach rechts, die Abteilungen der Geschäftsführung von oben nach unten, die Prozesse in ihren Zellen](../../img/process-map-de.png "Der Maschinenauftrag: jeder Prozess in seinem Abschnitt, in der Zeile seiner Abteilung.")

| Teil | Zeigt |
|---|---|
| Die Abschnittspfeile | Die Abschnitte in der Reihenfolge, in der der Ablauf sie durchläuft |
| Eine Zeile | Eine Abteilung; eine Unterabteilung steht eingerückt unter der Überschrift ihrer übergeordneten Abteilung |
| Eine Karte | Ein Prozess, den die Abteilung in diesem Abschnitt betreibt; ein Klick wählt ihn aus |
| **Managementprozesse** | Steuernde Prozesse oben, etwa die Monatsberichte; sie gehören zu keinem Abschnitt |
| **Unterstützungsprozesse** | Unterstützende Prozesse unten, etwa die Pflege der Stammdaten |
| **Nicht zugeordnet** | Kernprozesse des Bereichs, die noch in keinem Abschnitt stehen, mit **ohne Abschnitt** |

Ein Prozess kann in mehreren Wertströmen stehen, in jedem in einem Abschnitt. Management- und
Unterstützungsprozesse erscheinen in jedem Wertstrom, weil sie allen dienen.

Im Modus **Key-User** und **Expert** auf `main` trägt eine Karte mit offenen Kommentaren eine kleine
Sprechblase mit ihrer Zahl, so sieht eine Prüfrunde, wo Anmerkungen warten
([Anmerkungen in der Prüfung festhalten](read-the-architecture.md#anmerkungen-in-der-prüfung-festhalten)).

**Legende** am rechten Ende der Filterzeile blendet die Legende ein und aus. Die Fläche
funktioniert wie jedes Diagramm: *Ziehen* verschiebt sie, **Vergrößern**, **Verkleinern** und
**Alles einpassen** stehen unten rechts, und <kbd>Strg</kbd> mit dem Mausrad zoomt. Eine Karte, die
breiter als der Bildschirm ist, beginnt in lesbarer Größe; ziehen Sie sie, um die letzten Abschnitte
zu sehen.

## Einem Prozess entlang des Wertstroms folgen

*Klicken Sie auf einen Prozess*: Die Karte markiert, an wen er übergibt und wer an ihn übergibt.

![Angebot konfigurieren und kalkulieren ausgewählt: sein Vorgänger und sein Nachfolger markiert, alle anderen Prozesse treten zurück, eine Linie führt die Karte hinunter zu seinem Hinweis](../../img/process-map-selected-de.png "Ein ausgewählter Prozess mit seinem Vorgänger und seinem Nachfolger.")

| Markierung | Bedeutet |
|---|---|
| **← Vorgänger** | Ein Prozess, der an den ausgewählten übergibt |
| **Nachfolger →** | Ein Prozess, an den der ausgewählte übergibt |
| **Hinweis** | Ein Prozess, der wahrscheinlich folgt, was aber noch niemand eingetragen hat |

Linien führen vom ausgewählten Prozess zu seinen Vorgängern und Nachfolgern; alle anderen Prozesse
treten zurück. Die Linie eines Hinweises erscheint, solange der Mauszeiger auf seiner Karte ruht
(oder sie den Tastaturfokus hat), so bleibt auch ein Prozess mit vielen Hinweisen lesbar. Die
Angaben unter der Karte nennen Abschnitt und Abteilung, die **Vorgänger** und **Nachfolger** und
jeden Hinweis in einem Satz. **Prozess öffnen** (oder ein Doppelklick auf die Karte, oder
<kbd>Enter</kbd>) öffnet die Prozessseite; **Auswahl aufheben** oder ein Klick auf eine leere Stelle
beendet die Auswahl. Ein Prozess ohne Vorgänger **Beginnt den Wertstrom**, einer ohne Nachfolger
**Beendet den Wertstrom**.

*Klicken Sie auf einen Abschnittspfeil*: Die Spalte des Abschnitts bleibt hervorgehoben, der Rest
tritt zurück, so bleibt eine Besprechung bei einem Abschnitt. Ein zweiter Klick zeigt wieder den
ganzen Wertstrom.

## Die Hinweise verstehen

Ein Hinweis kommt aus den Datenflüssen: Ein Prozess schreibt Daten, etwa eine Lieferantenanfrage,
die ein Prozess im selben oder einem späteren Abschnitt liest, und der erste Prozess sagt nicht, ob
er an den zweiten übergibt. Im Beispielunternehmen schreibt die Angebotskalkulation
Lieferantenanfragen, die der Einkauf liest, wenn er Komponenten beschafft, aber kein Nachfolger
führt vom Auftrag in den Einkauf.

Eine Karte mit offenen Hinweisen trägt ihre Zahl, etwa **1 Hinweis**. Ein Hinweis ist eine Frage an
die Abteilung, der der erste Prozess gehört: Sie trägt den zweiten Prozess als Nachfolger ein oder
lehnt den Hinweis dauerhaft ab. Läuft dagegen einer der beiden Prozesse innerhalb eines Schritts des
anderen, verknüpft die Abteilung, der dieser Schritt gehört, ihn mit jenem Prozess, auch wenn der
Hinweis nicht bei ihr steht ([Verknüpfte Prozesse](../model/linked-processes.md)). Jede dieser
Antworten lässt den Hinweis verschwinden.

- **Hinweise aus Datenflüssen** blendet sie ein und aus.
- Im Modus **Management** zeigt die Karte keine Hinweise, nur, was die Abteilungen eingetragen
  haben. Wechseln Sie oben zu **Key-User** oder **Expert**, um sie zu sehen.

## Sehen, was als Nächstes hilft

Über der Karte steht die Zeile **Was hilft als Nächstes?** Sie sagt, wie viele Probleme bekannt sind, und nennt das erste, auch wenn die Karte ausgeblendet ist. Ein Klick klappt den Rest auf, und dieser Browser merkt sich, ob Sie sie offen gelassen haben.

Sie nennt höchstens drei wirkliche Probleme des Wertstroms auf einmal: was passiert,
in welchem Prozess und Schritt, was helfen würde und wer es lösen kann. Wo Daten von Hand übertragen werden, steht auch der Weg da: System, Daten, System.

![Was hilft als Nächstes: drei Probleme des Aftermarket-Auftrags. Zweimal werden Daten von Hand übertragen, jeweils mit dem Weg von System zu System, und zu einem Prozess fehlt die Anleitung. Darunter die fehlenden Angaben und die Tabelle, wo die Prozesse stehen](../../img/process-map-next-steps-de.png "Drei Probleme, das wichtigste zuerst. Eine Schaltfläche führt genau zu dem Schritt. Die Tabelle darunter zeigt, wo jeder Prozess steht.")

Die Reihenfolge folgt festen Regeln: erst was gestimmt hat und nicht mehr stimmt, dann Handarbeit, dann Werkzeuge und Daten, um die sich noch niemand gekümmert hat, dann was es noch nicht gibt.

1. *Was gestimmt hat und nicht mehr stimmt:* Ein Schritt ist seit der Freigabe seiner Anleitung ein anderer, ein Leser hat einen Fehler gemeldet, ein Prozess muss überarbeitet werden.
2. *Daten werden von Hand übertragen:* Ein Schritt braucht Daten aus einem anderen System, und keine Schnittstelle überträgt sie. Unter **Diagnosen** steht dasselbe als C4V-PR-003 (Medienbruch).
3. *Ein eigenes Werkzeug einer Abteilung wartet auf die Prüfung*, oder ein Schritt braucht Daten in einem System, in das keine Schnittstelle sie bringt.
4. *Zu einem Prozess gibt es keine Anleitung.*
5. *Zu einem Abschnitt gehört kein Prozess.*

Innerhalb einer Regel kommt zuerst, was im Ablauf früher steht, und was dieselbe Ursache hat, ist ein Problem. **Noch … weitere Probleme** klappt die übrigen auf. C4visual sagt nur, was im gezeigten Stand steht: nicht, wie oft etwas
vorkommt oder was es kostet. Gibt es eine Schnittstelle schon und ist sie nur nicht eingetragen, verschwindet das Problem, sobald sie es ist.

Angaben, die fehlen, sind kein Problem der Arbeit. Eine Zeile darunter sagt, wie viele es sind, etwa Prozesse ohne Verantwortliche, und **In der Tabelle zeigen** führt dorthin.

**Zurückstellen** blendet ein Problem für Sie aus, in diesem Browser und für diesen Wertstrom, und das nächste rückt nach. Es kommt wieder, wenn sich etwas daran ändert oder etwas Neues dazukommt, aber nicht, weil einer von mehreren Hinweisen erledigt ist; **Wieder zeigen** holt alle auf einmal zurück.
Der Modus **Management**, Snapshots und Vorschläge zeigen die Probleme und die Tabelle ohne Schaltflächen zum Bearbeiten.

Die Probleme sind keine Note: Es gibt keine Zahl für eine Abteilung oder das Unternehmen, und der Reifegrad darunter bleibt, wie er ist.

**Wo die Prozesse stehen**

Die Tabelle zeigt für jeden Prozess, in der Reihenfolge des Ablaufs, welche von sechs Punkten er erfüllt:

| Punkt | Erfüllt, wenn |
|---|---|
| **Beschrieben** | Er hat ein Diagramm oder Schritte |
| **Zuständig** | Er sagt, wer für ihn verantwortlich ist ([Angeben, wer für einen Prozess verantwortlich ist](keep-your-department-current.md#angeben-wer-für-einen-prozess-verantwortlich-ist)) |
| **Abgestimmt** | Sein Status ist **Abgestimmt** |
| **Anleitung vorhanden** | Eine Anleitung beschreibt ihn, einen seiner Schritte oder einen Prozess, mit dem ein Schritt verknüpft ist |
| **Anleitung freigegeben** | Die Abteilung, der die Anleitung gehört, hat ihren Text freigegeben |
| **Passt noch** | Seitdem ist kein Schritt ein anderer, und kein Hinweis eines Lesers ist offen. Ein Hinweis zählt bei jedem Prozess, auch wo der Rest nicht beurteilt wird |

Ein grüner Haken sagt, dass ein Punkt erfüllt ist, und **offen** fällt auf. Wo sich Punkte nicht für sich beurteilen lassen, steht an ihrer Stelle der Grund, einmal für alle zusammen:

- **Anleitung liegt in einem anderen System**: Ob sie freigegeben ist und noch passt, zeigt sich dort und nicht in C4visual.
- **Noch keine Anleitung**: Es gibt also keine, die man freigeben oder noch einmal prüfen könnte. Ihre Freigabe zählt als offen.
- **Anleitungen werden hier nicht geprüft**: Die Abteilung wird nie auf fehlende Anleitungen hingewiesen. Hat sie trotzdem eine, wird auch die nicht beurteilt.
- **Eigene Statuswörter**: Das Unternehmen hat eigene Wörter für den Status, und niemand kann sagen, welches davon **Abgestimmt** entspricht.

Ein Punkt ist **nicht bekannt**, wenn sich der Stand nicht laden ließ oder ein Text nicht lesbar ist. Er zählt nicht als offen, und die Punkte mit einem Grund auch nicht, außer der Freigabe, die noch aussteht.
**Angaben vollständig** unter dem Namen eines Prozesses sagt, dass jeder Punkt erfüllt ist oder einen solchen Grund hat. Ein Problem kann der Prozess trotzdem haben.

## Den Reifegrad lesen

Das Abzeichen am Anfang der Zeile über der Karte, etwa **Reifegrad 8,6 / 10**, ist der Reifegrad
des Wertstroms: wie vollständig und stimmig er beschrieben ist, von 1,0 bis 10,0. C4visual berechnet
ihn nach festen Regeln aus dem Modell, derselbe Stand ergibt also immer dieselbe Zahl. Ein
Wertstrom ohne Abschnitte oder ohne zugeordneten Kernprozess zeigt **Reifegrad: noch nicht
bewertbar**. [Wertströme und Übergaben](../model/value-streams.md#der-reifegrad) erklärt jede
Regel.

Die Zahl steht oben im Panel; darunter folgen ihre Teile:

| Teil | Zeigt |
|---|---|
| Die Zahl | Den Reifegrad des Wertstroms von 1,0 bis 10,0 |
| Eine Dimension | **Abdeckung**, **Durchgängigkeit**, **Systemunterstützung**, **Daten**, **Steuerung** und **Konsistenz**, jeweils mit Balken, Prozentwert und Gewicht; **Zielbild** als siebte, wenn der Wertstrom ein Zielbild nennt |
| Die Zählungen | Was die Dimension gezählt hat, etwa *Abschnitte mit Prozess: 8 von 8* |
| **Was Punkte kostet** | Die Elemente, die Punkte gekostet haben, jeweils mit ihrer Seite verlinkt und mit dem Grund, etwa *kein BPMN-Diagramm* |

Im Modus **Management** zeigt das Panel die Zahl und die Dimensionen; **Key-User** und **Expert**
sehen auch, was Punkte kostet.

Im Beispielunternehmen hat der Maschinenauftrag 8,6: vollständig bei der **Konsistenz**, hoch bei
**Abdeckung**, **Durchgängigkeit** und **Zielbild**, niedrig bei der **Steuerung**, weil noch kein
Prozess einen Lebenszyklus hat und zwei nicht sagen, wer für sie verantwortlich ist.

Das **Zielbild** zählt die Schritte, die in einem System laufen, das das Zielbild des Wertstroms
erwartet. Sein Gewicht ist ein Anteil: Neben ihm zählt jede Dimension etwas weniger (**Gewicht 17 %**
statt 20 %). Unter **Was Punkte kostet** nennt jeder abweichende Schritt sein System und das
Erwartete, etwa *Projektplanung statt ERP, CRM, …*. Das Zielbild selbst zeigt sich, wenn Sie den
Zeiger über den Kopf eines Abschnitts halten: was der Abschnitt erwartet, was er meidet und seine
Leitlinien. [Wertströme und Übergaben](../model/value-streams.md#das-zielbild-festhalten) sagt, wie
Sie eines festhalten.

**Vergleichen mit …** im Panel wählt den Ist-Stand, einen Snapshot oder ein Szenario. Das Panel
zeigt dann beide Zahlen und die Änderung jeder Dimension, etwa vom Ist 2026-Q3 über heute bis zum
Soll 2027. **Schließen** schließt das Panel.

## Die KI-Bewertung lesen

Der Reifegrad sagt, wie vollständig ein Wertstrom beschrieben ist; ein KI-Bewertungsbericht sagt,
was an seinem Prozessdesign gut ist, was schwach ist und was sich zu versuchen lohnt. Experten und
Admins starten einen mit **KI-Bewertung erstellen** im Panel, solange ein Admin die KI eingeschaltet
hat; die Schaltfläche sagt, warum, wenn er nicht starten kann (die KI ist aus, oder ihre Grenze ist
aufgebraucht). Ein Bericht entsteht in bis zu zwei Minuten. Jeder, der den Wertstrom lesen darf,
liest die Berichte.

![Das Reifegrad-Panel des Maschinenauftrags mit seiner KI-Bewertung: der bewertete Stand, der Gesamtkommentar, je eine Stärke, Schwäche und Idee mit den Prozessen, um die es geht, und der Verlauf des Reifegrads](../../img/value-stream-review-de.png "Eine KI-Bewertung des Maschinenauftrags, unter seinem Reifegrad.")

Ein Bericht zeigt:

| Teil | Zeigt |
|---|---|
| Der Kommentar | Ein kurzes Gesamturteil über den Wertstrom |
| **Stärken**, **Schwächen**, **Ideen** | Die Punkte des Berichts, jeder mit seiner Dimension, seinem Gewicht und den Elementen, um die es geht, verlinkt auf ihre Seiten |
| Der Stand | Der Stand des Modells, den er bewertet hat, und sein Datum; **veraltet**, wenn sich das Modell seitdem geändert hat |
| **Verlauf des Reifegrads** | Der Reifegrad jedes Berichts als kleines Liniendiagramm, sobald es zwei gibt; zeigen Sie darauf, oder fokussieren Sie es und nutzen Sie die Pfeiltasten, für Datum, Stand und Reifegrad eines Berichts |
| **Alle Bewertungen (n)** | Alle Berichte des Wertstroms mit Datum, Stand, Reifegrad und Autor (eine Person oder **Zeitplan**) |

Den Text schreibt die KI; der Reifegrad daneben ist immer der, den C4visual nach seinen Regeln für
diesen Stand berechnet hat. Ein Prozess kann auf mehreren Wertströmen stehen: Ein Punkt, der eine
Änderung an einem solchen Prozess vorschlägt, nennt die anderen Wertströme, die sie auch betrifft.

Im Modus **Key-User** und **Expert** bietet eine Schwäche oder Idee zu einem Prozess Experten und
Admins **Interview zu diesem Prozess** an, solange der KI-Assistent eingeschaltet ist: Es öffnet die Einladung zu einem Prozess-Interview mit dem Prozess und seiner Abteilung
ausgefüllt ([Das Abteilungsinterview](interview.md)). Wurde seitdem ein Interview zu diesem
Prozess begonnen, sagt der Punkt das.

Im Modus **Key-User** und **Expert** bietet eine Idee Experten und Admins **Als Vorschlag entwerfen** an: Die KI entwirft die Änderungen
für die Idee (nur Abschnitte, Nachfolger, abgelehnte Übergaben und die Verknüpfungen von
Schritten und Lanes, ohne den verknüpften Prozess eines Schritts; die Verknüpfungen
eines Schritts entfernt sie nur aus einem Prozess mit BPMN-Diagramm, wo die gezeichnete Aufgabe bleibt), C4visual prüft sie auf dem aktuellen Modell und zeigt sie mit ihrer
Auswirkung auf jeden Wertstrom, auf dem ein geänderter Prozess steht: den Reifegrad vorher und
nachher und die Nachfolger und Übergabehinweise, die hinzukommen oder entfallen. Ein anderer
Wertstrom als der bewertete ist als ebenfalls betroffen markiert. **Vorschlag erstellen** macht aus
dem Entwurf einen gewöhnlichen Änderungsvorschlag, den Experten und Admins wie jeden anderen prüfen;
die KI übernimmt nie selbst eine Änderung. Ein Entwurf, den die KI mit den erlaubten Änderungen
nicht machen konnte oder den die Prüfung abgelehnt hat, sagt, warum, und bietet keinen Vorschlag an.
Danach verlinkt die Idee ihren Vorschlag und zeigt seinen Zustand.

Ein Admin kann den Wertstrom jede Woche bewerten lassen: **Automatisch bewerten** im Panel, **Aus**
oder ein Wochentag wie **Wöchentlich am Montag**. Ein neuer Bericht entsteht nur in einer Woche, in der sich
das Modell auf `main` geändert hat; das Panel sagt, wann die nächste Prüfung läuft und was die
letzte getan hat. Ist E-Mail eingerichtet, erfahren Experten und Admins per E-Mail von einem neuen
wöchentlichen Bericht ([Wöchentliche Bewertungen](../operate/ai-assistant.md#wöchentliche-bewertungen)).

## Die Nachbarn eines Prozesses auf seiner Seite sehen

Die Prozessseite zeigt dieselben Nachbarn unter **Vorher / Nachher**: seine Vorgänger, den Prozess
selbst und seine Nachfolger, darunter seine Hinweise, **Hinweis · nicht eingetragen**. **In der
Prozesslandkarte zeigen** öffnet die Karte mit dem ausgewählten Prozess, in seinem Wertstrom.

Wer den Prozess ändern darf, die Key-User seiner Abteilung, Experten und Admins, findet dort
Knöpfe, um einen Hinweis zu beantworten oder einen Nachfolger zu entfernen;
[Wertströme und Übergaben](../model/value-streams.md#einen-hinweis-im-formular-beantworten)
beschreibt sie.

## Die Karte nach Status, Lebenszyklus oder Abteilung einfärben

**Einfärben nach** in der Filterzeile färbt die Prozesskarten ein. **Standard**, die Vorgabe,
lässt sie weiß; der Browser merkt sich Ihre Wahl.

| Einfärben nach | Färbt eine Karte nach |
|---|---|
| **Status** | Wie weit seine Modellierung ist: **Entwurf** blau, **In Abstimmung** bernsteinfarben, **Abgestimmt** grün, **Überarbeitung nötig** rot; ein Prozess ohne Status (**ohne Status**) bleibt weiß |
| **Lebenszyklus** | Ob er läuft: geplant, aktiv oder auslaufend |
| **Abteilung** | Die Abteilung, die ihn ausführt, eine Farbe je Zeile |

![Die Prozesslandkarte des Maschinenauftrags nach Status eingefärbt: abgestimmte Prozesse grün, die in Abstimmung bernsteinfarben, Entwürfe blau, darüber die Legende der Status](../../img/process-map-status-de.png "Der Maschinenauftrag, nach Status eingefärbt.")

Die **Legende** nennt die Werte, die die Karte zeigt. Ein ausgewählter Prozess, seine Vorgänger,
seine Nachfolger und die Karte eines Hinweises behalten ihre Markierungen über der Farbe; die
Farbe verdeckt also nie, was eine Auswahl zeigt. Die Präsentation und **Exportieren** zeichnen
dieselben Farben. Ein Admin ändert die Farben in einem Farbprofil
([C4visual anpassen](../operate/customization.md#farben)).

Eine Abstimmungsrunde kann die Karte nach Status durchgehen: einen Prozess öffnen, ihn
abstimmen, seinen Status auf seiner Seite setzen
([Festhalten, wie weit ein Prozess abgestimmt ist](keep-your-department-current.md#festhalten-wie-weit-ein-prozess-abgestimmt-ist)),
und die Karte zeigt den Fortschritt.

## Einen Bereich bildschirmfüllend besprechen

Für einen Workshop mit einer Abteilung oder eine Besprechung zu einem Abschnitt:

1. Wählen Sie **Wertstrom** und **Bereich**, etwa Vertrieb.
2. Klicken Sie oben auf der Seite auf **Präsentieren**. Die Karte füllt den Bildschirm, und die
   **Präsentationsleiste** oben enthält den Bereich, **Hinweise aus Datenflüssen**, **Einfärben
   nach**, den Zoom, **Legende** und **Präsentation beenden**.
3. Wechseln Sie den Bereich in der Leiste, wenn die Besprechung weiterzieht; klicken Sie auf einen
   Prozess, um seine Nachbarn zu zeigen, auf einen Abschnitt, um bei ihm zu bleiben. In der
   Präsentation zoomt das Mausrad ohne Taste.
4. **Präsentation beenden** oder <kbd>Esc</kbd> beendet sie.

![Die Prozesslandkarte bildschirmfüllend präsentiert für den Bereich Vertrieb, mit der Präsentationsleiste oben](../../img/process-map-present-de.png "Der Maschinenauftrag, präsentiert für den Bereich Vertrieb.")

**Exportieren** speichert die Karte des gewählten Wertstroms und Bereichs als SVG, PNG oder PDF,
für das Protokoll oder eine Folie.

## Wie es weitergeht

- [Die Unternehmensarchitektur lesen](read-the-architecture.md): die Landschaft, der Ablauf eines
  Prozesses und alle anderen Ansichten.
- [Wertströme und Übergaben](../model/value-streams.md): wie die IT die Wertströme anlegt und wie
  die Abteilungen ihre Prozesse zuordnen und ihre Nachfolger eintragen.
- [Den eigenen Bereich pflegen](keep-your-department-current.md): als Key-User korrigieren, was Sie
  sehen.
