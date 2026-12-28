# Eine Anweisung schreiben, die hilft

<p class="lead">Eine Seite für alle, die Anweisungen in Word schreiben: was hineingehört, wie lang sie wird und was C4visual übernimmt.</p>

Beginnen Sie mit einer Vorlage. Sie hat die Überschriften, die C4visual erwartet, und unterwegs geht nichts verloren:

- [Arbeitsanweisung (.docx)](../../public/files/vorlage-arbeitsanweisung.docx)
- [Testfall (.docx)](../../public/files/vorlage-testfall.docx)

Danach [bringen Sie die Datei ein](keep-your-department-current.md#word-dateien-einbringen), unter **Anleitungen**, **Word-Dateien einbringen**.

Es geht auch ohne Word: [Schreiben Sie den Text direkt in C4visual](keep-your-department-current.md#eine-anleitung-schreiben-oder-korrigieren). Der
Editor bietet dieselben Überschriften, und was auf dieser Seite steht, gilt dort genauso.

## Eine Anweisung je Schritt schreiben

- *Eine Aufgabe, eine Datei.* Eine Bestellung anlegen ist eine Anweisung. Der ganze Einkauf ist keine.
- *Ein bis zwei Seiten.* Wird sie länger, stecken zwei Aufgaben darin. Teilen Sie sie.
- *Nach der Aufgabe benennen:* Gegenstand und Verb, wie man es sagt. Aus dem Dateinamen wird der Name des Dokuments.
- *Für jemanden, der es zum ersten Mal tut.* Lassen Sie weg, was bei diesem Schritt niemand braucht.

## Diese Überschriften verwenden

| Überschrift | Was dort steht |
|---|---|
| *Wofür* | Ein Satz: was da ist, wenn Sie fertig sind |
| *Voraussetzungen* | Was bereit sein muss: eine Freigabe, eine Nummer, ein Beleg. Entfällt, wenn es nichts gibt |
| *Schritte* | Nummeriert, je eine Handlung. Schaltflächen und Felder so nennen, wie sie auf dem Bildschirm heißen, in Fett |
| *Wenn etwas nicht klappt* | Die zwei oder drei Fehler, die wirklich vorkommen, und was hilft |

Ein Testfall hat andere Überschriften: *Ausgangslage*, *Testdaten* und *Schritte*, mit einer Tabelle aus zwei Spalten, dem
Schritt und seinem erwarteten Ergebnis.

## Regeln schreiben, bei denen niemand raten muss

Enthält der Text eine Regel, etwa wer eine Bestellung unterschreibt oder wie dringend eine Störung ist? Dann muss jemand Neues zur selben Antwort kommen wie
Sie. Dasselbe gilt für den KI-Client, den manche fragen, wie ein Schritt geht: Auch er liest Ihren Text ([MCP-Clients](../model/expert-tools.md#die-dokumente-eines-schritts)).

- *Schreiben Sie Grenzen als Zahlen.* Ab 5.000 EUR unterschreibt die Einkaufsleitung. Nicht: größere Bestellungen.
- *Sagen Sie, welche Zeile gilt,* wenn Regeln in einer Tabelle stehen: Von oben nach unten lesen, die erste Zeile, die passt, gilt.
- *Sagen Sie, was ein Wort bedeutet und wie gerundet wird.* Reichweite ist Bestand geteilt durch Verbrauch je Arbeitstag, abgerundet.
- *Nennen Sie die Ausnahmen* und die Tage, an denen sie gelten.
- *Sagen Sie, was zu tun ist, wenn eine Angabe fehlt* oder weit vom Üblichen abweicht. Fehlt der Preis: nachfragen und keine Summe ausrechnen. Ohne diesen
  Satz nimmt ein Mensch oder ein KI-Client etwas an.

Probieren Sie den Text mit zwei oder drei Fällen aus, deren Antwort Sie kennen. Ein KI-Client bereitet nur vor: Entscheiden muss ein Mensch.

## Bilder machen, die stimmen

- Ein Bild der Maske am Anfang der Schritte reicht oft. Nummerieren Sie die Stellen darauf in Ihrem Zeichenprogramm, *bevor* Sie es
  in Word einfügen: In Word gezeichnete Pfeile und Textfelder kommen nicht mit.
- Nehmen Sie erfundene Daten oder ein Testsystem. Keine Namen, keine Kunden, keine Preise.
- Schneiden Sie das Bild vor dem Einfügen zu. Schneiden Sie es nur in Word zu, wird der verdeckte Teil wieder sichtbar.
- Geben Sie jedem Bild in Word einen *Alternativtext*: Wer es nicht sehen kann, bekommt ihn vorgelesen.

## Wissen, was C4visual übernimmt

| Das kommt mit | Das bleibt weg |
|---|---|
| Überschriften mit den Formatvorlagen von Word | Textfelder, Formen, SmartArt und Diagramme |
| Nummerierte Listen und Aufzählungen | Kopfzeilen, Fußzeilen und Inhaltsverzeichnisse |
| Einfache Tabellen | Verbundene Zellen (der Text bleibt) |
| Fett, kursiv und Links ins Web | Farben, Schriften und Seitenumbrüche |
| Bilder als PNG und JPEG | Fußnoten, Kommentare und eingebettete Dateien |

Die Vorschau des Imports zählt unter **Fehlt im Text**, was wegfällt. Von Farben und Schriften sagt sie nichts, also darf
keine Farbe etwas bedeuten: Schreiben Sie *Vorsicht:*, statt einen Satz rot zu färben.

## Vor dem Einbringen

1. Lassen Sie jemanden den Schritt mit Ihrem Text tun, ohne Sie zu fragen. Wo es stockt, fehlt ein Satz.
2. Suchen Sie noch einmal nach Namen und Kundendaten, im Text und in den Bildern.
3. Nehmen Sie alle nachverfolgten Änderungen an oder lehnen Sie sie ab.

## Wie es weitergeht

- [Arbeitsanweisungen einbringen](work-instructions.md): viele Dateien, ein neues System, mehrere Werke.
- [Eine Anleitung lesen und drucken](read-the-architecture.md#eine-anleitung-lesen-und-drucken): wie sie bei den Lesern aussieht.
