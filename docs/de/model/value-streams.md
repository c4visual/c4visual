# Wertströme und Übergaben

<p class="lead">Wie Sie die Prozesse des Unternehmens entlang seiner Wertströme aufreihen: einen Wertstrom mit seinen Abschnitten anlegen, jeden Prozess einem Abschnitt zuordnen, die nachfolgenden Prozesse eintragen, die Hinweise beantworten, die C4visual aus den Datenflüssen ableitet, und festhalten, wohin der Wertstrom sich entwickeln soll, in .c4v und in den Formularen.</p>

Ein **Wertstrom** ist ein Ablauf durch das ganze Unternehmen, etwa Order-to-Cash, in geordnete
**Abschnitte** geteilt. Drei Anweisungen in den Prozessen einer Abteilung stellen die Prozesse
darauf:

| Anweisung | In | Sagt |
|---|---|---|
| `stage <stream>.<stage>` | Einem Prozess | Der Prozess läuft in diesem Abschnitt des Wertstroms |
| `triggers <process>, …` | Einem Prozess | Diese Prozesse beginnen, wenn dieser übergibt: seine **Nachfolger** |
| `notTriggers <process>, …` | Einem Prozess | Dieser Prozess übergibt nicht an diese, was auch immer die Datenflüsse nahelegen |

Daraus leitet C4visual die [Prozesslandkarte](../use/process-map.md), das „Vorher / Nachher“ der
Prozessseite und die Übergabehinweise ab. Nichts auf der Karte ist von Hand gezeichnet. Die
Beispiele stammen aus dem Beispielunternehmen Muster Antriebstechnik; die
[Sprachspezifikation](../../reference/language-specification.md#value-streams-spec-13) nennt jede
Regel.

## Einen Wertstrom anlegen

Wertströme gehören in den Katalog, üblicherweise in `catalog/value-streams.c4v`. Experten und
Admins pflegen sie, wie jede Katalogdatei.

```c4v
// catalog/value-streams.c4v
valueStream maschinenauftrag "Maschinenauftrag" {
  stage anfrage "Anfrage"
  stage angebot "Angebot"
  stage auftrag "Auftrag"
  stage konstruktion "Konstruktion"
  stage beschaffung "Beschaffung"
  stage fertigung "Fertigung"
  stage versand "Versand"
  stage faktura "Faktura"
}

valueStream aftermarket "Aftermarket-Auftrag" {
  stage meldung "Meldung"
  stage angebot "Angebot"
  stage auftrag "Auftrag"
  stage einsatz "Einsatz"
  stage versand "Versand"
  stage faktura "Faktura"
}
```

- **Die geschriebene Reihenfolge ist die Reihenfolge der Abschnitte.** Um einen Abschnitt zu
  verschieben, verschieben Sie seine Zeile.
- Der Schlüssel eines Abschnitts ist sein Wertstrom und seine Kennung: `maschinenauftrag.angebot`.
  Zwei Wertströme dürfen beide einen Abschnitt `angebot` haben.
- Wertstrom und Abschnitt können eine `description` tragen, wie jedes Element.
- Ein Unternehmen kann beliebig viele Wertströme anlegen; keiner ist eingebaut. Die
  Prozesslandkarte zeigt zuerst den ersten.
- Ein Wertstrom ist nie `local` und steht nie im Ordner einer Abteilung.

Halten Sie die Abschnitte grob: Ein Abschnitt ist eine Phase des Ablaufs, in der mehrere
Abteilungen arbeiten, etwa das Angebot, keine einzelne Aufgabe. Sechs bis zehn Abschnitte lassen
sich auf einem Bildschirm gut lesen.

## Mit der Vorlage beginnen

Ohne Wertstrom bietet die Prozesslandkarte Experten und Admins „Order-to-Cash als Vorlage
übernehmen“ an. Der Dialog zeigt die acht Abschnitte, von der Anfrage bis zur Zahlung, und speichert
sie als `catalog/value-streams.c4v`, direkt oder als Vorschlag. Benennen Sie die Abschnitte danach
im Editor um, ergänzen, entfernen oder ordnen Sie sie neu, und legen Sie weitere Wertströme daneben
an.

Zwei weitere Wege zum Anfang:

- Der Dialog, der auf einem leeren System ein eigenes Unternehmen anlegt, hat das Kästchen „Mit dem
  Wertstrom Order-to-Cash beginnen“, das dieselbe Vorlage hinzufügt.
- Im DSL-Editor fügt der Baustein „Wertstrom“ einen Wertstrom mit seinem ersten Abschnitt zum
  Ausfüllen ein.

## Einen Prozess einem Abschnitt zuordnen

Eine Abteilung ordnet ihre eigenen Prozesse zu, im Prozess selbst:

```c4v
// departments/angebotswesen/angebotswesen.c4v
department angebotswesen {
  process angebot_kalkulieren "Angebot konfigurieren und kalkulieren" {
    category core
    stage maschinenauftrag.angebot
    triggers angebot_freigeben
  }
}
```

- `stage` nimmt den vollen Pfad, `maschinenauftrag.angebot`; ein bloßes `angebot` ist ein Fehler,
  der den Pfad vorschlägt.
- Ein Prozess steht in **einem Abschnitt je Wertstrom** und kann in mehreren Wertströmen stehen.
  Im Beispielunternehmen stehen Versand und Rechnungsstellung in beiden.
- Abschnitte sind für **Kernprozesse** (`category core` oder ohne Kategorie). Prozesse der Kategorie
  `management` oder `support` erscheinen in eigenen Bändern über und unter der Karte, in jedem
  Wertstrom, ob sie einen Abschnitt nennen oder nicht.
- Ein Kernprozess ohne Abschnitt steht unter „Nicht zugeordnet“, bis ihn jemand zuordnet.

## Die nachfolgenden Prozesse eintragen

`triggers` nennt die Prozesse, die beginnen, wenn dieser übergibt, in der eigenen oder einer anderen
Abteilung, mit ihrer Kennung. Der Prozess der anderen Abteilung wird nur gelesen, nie geändert:

```c4v
// departments/auftragsabwicklung/auftragsabwicklung.c4v
department auftragsabwicklung {
  process auftragsklaerung "Auftragsklärung und Terminierung" {
    category core
    stage maschinenauftrag.auftrag
    triggers variantenkonstruktion, fertigung_planen
  }
}
```

Die Auftragsklärung des Auftragszentrums übergibt an die Konstruktion, für eine Variante, und an
die Arbeitsvorbereitung, die die Fertigung plant.

Für Vorgänger gibt es keine Anweisung: C4visual leitet sie aus den `triggers` der anderen Prozesse
ab. So trägt jede Abteilung nur ihre eigenen Übergaben ein, und die ganze Kette über die Abteilungen
ergibt sich. Ein Nachfolger muss nicht im nächsten Abschnitt stehen: Eine Übergabe im selben
Abschnitt oder eine, die einen Abschnitt überspringt, ist in Ordnung.

## Die Hinweise aus den Datenflüssen beantworten

C4visual sucht Übergaben, die niemand eingetragen hat. Es meldet einen **Hinweis** (C4V-VS-004, eine
Info) an einem Prozess A für einen Prozess B, wenn all das gilt:

1. ein Schritt von A schreibt Bewegungsdaten, die ein Schritt von B liest;
2. A und B stehen in einem gemeinsamen Wertstrom, und der Abschnitt von B liegt nicht vor dem von A;
3. keiner ist ein Management- oder Unterstützungsprozess;
4. keiner erreicht den anderen über `triggers`, direkt oder über andere Prozesse;
5. A lehnt B nicht mit `notTriggers` ab;
6. kein Schritt des einen nennt den anderen mit `calls` als verknüpften Prozess (Spec 1.5).

Die Abteilung von A antwortet im Prozess A, auf eine von zwei Arten:

- **B folgt auf A:** Tragen Sie B in `triggers` ein. Aus dem Hinweis wird ein Nachfolger.
- **B folgt nicht auf A:** Tragen Sie B in `notTriggers` ein. Der Hinweis ist dauerhaft weg, und
  der Grund steht in Git wie jede andere Anweisung.

Läuft B *innerhalb* eines Schritts von A, ist es keines von beiden: Dieser Schritt nennt B mit
`calls` ([verknüpfte Prozesse](linked-processes.md)). Läuft A innerhalb eines Schritts von B, schreibt
die Abteilung von B das `calls` in diesen Schritt: etwa bei einer Prüfung, deren Befund der
Wareneingang liest. In beiden Fällen endet der Hinweis, und B ist trotzdem kein Nachfolger von A.

```c4v
process reklamation "Kundenreklamation bearbeiten (8D)" {
  category core
  stage aftermarket.meldung
  triggers austauschauftrag
  notTriggers wartung
}
```

Im Beispielunternehmen lehnt die 8D-Reklamation die Wartung beim Kunden ab: Beide lesen den
Serviceauftrag, aber eine Reklamation löst keine Wartung aus. Ihr Hinweis auf die Einsatzplanung
bleibt absichtlich offen, damit man sieht, wie ein Hinweis aussieht.

Stammdaten ergeben keinen Hinweis, und ein Prozess mit vielen Lesern meldet höchstens 64.

## Einen Hinweis im Formular beantworten

Das „Vorher / Nachher“ der Prozessseite zeigt die Vorgänger und Nachfolger des Prozesses und
darunter seine Hinweise. Wer den Prozess ändern darf, die Key-User seiner Abteilung, Experten und
Admins, findet dort Knöpfe:

| Knopf | Wo | Schreibt |
|---|---|---|
| „Als Nachfolger eintragen“ | An einem Hinweis | Den Prozess in `triggers` |
| „Kein Nachfolger“ | An einem Hinweis | Den Prozess in `notTriggers` |
| × | An einem eingetragenen Nachfolger | Entfernt ihn aus `triggers` |

Jeder Knopf öffnet einen Dialog, der die Änderung nennt und die Befunde, die sie hinterließe. Er
speichert wie jedes geführte Formular: Key-User als Vorschlag zur Prüfung, Experten und Admins
direkt oder als Vorschlag ([Den eigenen Bereich pflegen](../use/keep-your-department-current.md)).
Das Formular ändert nur den Prozess, auf dem es steht; den Prozess einer anderen Abteilung berührt
es nie.

Läuft einer der beiden Prozesse innerhalb eines Schritts des anderen, gibt es dafür keinen Knopf: Die
Abteilung, der der Schritt gehört, verknüpft ihn mit jenem Prozess
([Einen Schritt verknüpfen](linked-processes.md#einen-schritt-verknüpfen)), dann endet der Hinweis.

Für die Zuordnung zu einem Abschnitt gibt es noch kein Formular: Schreiben Sie die Zeile `stage`
im Editor, in VS Code oder über Git ([Editor, Git, VS Code und MCP](expert-tools.md)). Zwei
Vorschläge können sie ebenfalls setzen: Ein [Interview](../use/interview.md) ordnet die eigenen
Prozesse der Abteilung zu, und eine Idee des [KI-Bewertungsberichts](#der-ki-bewertungsbericht),
als Vorschlag entworfen, kann Prozesse zuordnen, Abschnitte ergänzen und Nachfolger ändern; beide
werden wie jeder Vorschlag geprüft.

## Das Zielbild festhalten

Ein Wertstrom kann sein **Zielbild** nennen: in welchen Systemen oder Systemkategorien seine
Schritte laufen sollen, welche sie meiden sollen, und **Leitlinien** in Worten (Spec 1.4). Das
Zielbild gibt die Richtung vor, es ist keine Regel: C4visual vergleicht jeden Schritt damit,
meldet einen Schritt, der davon abweicht, als Info und misst die Übereinstimmung im
[Reifegrad](#der-reifegrad). Wie der Wertstrom gehört das Zielbild der IT und steht im Katalog;
ein Soll-Szenario kann es verschärfen.

```c4v
// catalog/value-streams.c4v
valueStream maschinenauftrag "Maschinenauftrag" {
  expects category erp, crm
  avoids category spreadsheet
  guideline "Kundendaten, Anfragen und Verkaufschancen werden nur im CRM gepflegt, Aufträge, Bestellungen und Rechnungen nur im ERP."

  stage anfrage "Anfrage" {
    expects category crm
    expects system marketing_automation
  }
  stage konstruktion "Konstruktion" { expects category plm, cad, erp }
  stage versand "Versand" {
    expects category erp, wms
    expects system zollsoftware
  }
}
```

| Anweisung | In | Sagt |
|---|---|---|
| `expects category <category>, …` | Einem Wertstrom oder Abschnitt | Die Schritte dort sollen in einem System einer dieser Kategorien laufen (die `category` eines Systems) |
| `expects system <system>, …` | Einem Wertstrom oder Abschnitt | … oder in einem dieser Systeme |
| `avoids category <category>, …`, `avoids system <system>, …` | Einem Wertstrom oder Abschnitt | Die Schritte dort sollen nicht in diesen laufen |
| `guideline "<text>"` | Einem Wertstrom oder Abschnitt | Eine Leitlinie in Worten, für Leser und die KI; wird nie gemessen |

- **Ein Abschnitt erbt das Zielbild seines Wertstroms.** Ein eigenes `expects` des Abschnitts
  ersetzt das des Wertstroms für diesen Abschnitt; so erwartet die Konstruktion im Beispiel PLM,
  CAD und ERP, aber nicht mehr das CRM. `avoids` und die Leitlinien addieren sich: Was der Wertstrom meidet, meidet
  jeder Abschnitt.
- Wiederholte Zeilen addieren sich; ein System zählt mit seinen Modulen (ein Schritt auf
  `erp.vertrieb` läuft im ERP).
- Eine Kategorie ist jede Systemkategorie; eine, die einer bekannten nahekommt, ohne eine zu sein
  (`scda`), bekommt wie bei einem System die Info C4V-VAL-002. Ein System muss ein `system` sein,
  kein Modul.
- Was gemieden wird, weicht ab, auch wenn es zugleich erwartet wird. Ein Abschnitt, der nur
  meidet, akzeptiert jedes andere System.

**C4V-VS-010** (Info) markiert jeden Schritt eines aktiven Prozesses auf einem Abschnitt, der vom
Zielbild des Abschnitts abweicht, am Prozess, mit dem Schritt, dem System und dem, was der
Abschnitt erwartet (oder dem gemiedenen System oder der gemiedenen Kategorie). Ein Wertstrom ohne
`expects` oder `avoids` bekommt keinen, ein Arbeitsbereich behält also seine Befunde, bis er ein
Zielbild nennt. Im Beispielunternehmen erwartet der Maschinenauftrag CRM und ERP, meidet
Tabellenkalkulationen und nennt je Abschnitt die Systeme, die er braucht; sechs Schritte weichen
ab: vier Excel-Dateien und zwei Schritte in der eigenen Projektplanung.

Um eine Abweichung zu schließen, verknüpfen Sie den Schritt mit einem erwarteten System oder
ändern das Zielbild, wenn es nicht mehr gilt: Beides ist eine geprüfte Änderung in Git.

## Was C4visual prüft

Die Prüfungen zu Zuordnung und Hinweisen beginnen, sobald der Arbeitsbereich seinen ersten
Wertstrom anlegt. Ein Arbeitsbereich ohne Wertstrom bekommt keinen neuen Befund.

| Code | Schwere | Befund |
|---|---|---|
| C4V-VS-001 | Warnung | Zwei Abschnitte eines Wertstroms haben denselben Namen |
| C4V-VS-002 | Warnung | Ein Prozess steht in zwei Abschnitten eines Wertstroms; der zuerst geschriebene zählt |
| C4V-VS-003 | Warnung | Ein Prozess nennt sich selbst in `triggers` oder `notTriggers` |
| C4V-VS-004 | Info | Ein Übergabehinweis, wie oben |
| C4V-VS-005 | Info | Ein Abschnitt, in dem kein Prozess steht |
| C4V-VS-006 | Info | Ein Kernprozess in keinem Wertstrom, außer ein Schritt eines Prozesses mit Abschnitt ruft ihn auf |
| C4V-VS-007 | Warnung | Ein Prozess nennt denselben Prozess in `triggers` und `notTriggers`; `triggers` zählt |
| C4V-VS-008 | Warnung | Ein Wertstrom ohne Abschnitte |
| C4V-VS-009 | Warnung | Ein Prozess nennt bei `triggers` einen archivierten Prozess; die Übergabe endet dort |
| C4V-VS-010 | Info | Ein Schritt läuft außerhalb des Zielbilds seines Abschnitts (Spec 1.4); nur bei einem Wertstrom, der eines nennt |

Ein archivierter Prozess (`lifecycle "end_of_life"`, [Die Sprache .c4v](language.md#prozesse-und-bpmn))
liegt auf keinem Abschnitt, ist kein Folge- oder Vorgängerprozess und kein Hinweis und bekommt keinen
dieser Befunde.

Ein Prozess auf einem Abschnitt kann eine weitere Warnung bringen: `C4V-DOC-006`, wenn er keine Arbeitsanweisung hat, weder für sich selbst noch
für einen seiner Schritte. Ohne andere Einstellung erscheint sie nur in Abteilungen, die schon eine Arbeitsanweisung haben; ein Admin kann das
ändern ([Warnungen bei fehlenden Arbeitsanweisungen](../operate/customization.md#warnungen-bei-fehlenden-arbeitsanweisungen)).

[Diagnosen](../reference/diagnostics.md) nennt jede Meldung vollständig.

## Der Reifegrad

Jeder Wertstrom bekommt einen Reifegrad von 1,0 bis 10,0. C4visual berechnet ihn nach festen
Regeln aus dem Modell: Derselbe Stand ergibt dieselbe Zahl, und keine KI legt sie fest. Er zeigt,
wie vollständig und stimmig der Wertstrom beschrieben ist: ob jeder Abschnitt Prozesse hat, ob die
Übergaben eingetragen sind, ob Systeme die Schritte unterstützen, ob die Daten beschrieben und
gesteuert sind, ob die Angaben zueinander passen und, wenn der Wertstrom ein Zielbild nennt, ob
seine Schritte dort laufen, wo das Zielbild es sagt. Die Prozesslandkarte zeigt ihn als Abzeichen
neben der Wertstrom-Auswahl ([Die Prozesslandkarte lesen](../use/process-map.md#den-reifegrad-lesen)),
`c4visual assess` gibt ihn aus ([CLI](../../reference/cli.md#c4visual-assess)), und KI-Clients lesen
ihn mit `get_value_stream_maturity`.

Gezählt werden die *eigenen Prozesse* des Wertstroms: seine Kernprozesse (`category core` oder
keine Kategorie), die auf einem seiner Abschnitte stehen. Archivierte Prozesse zählen nicht. Ein
Wertstrom ohne Abschnitte oder ohne einen solchen Prozess ist *noch nicht bewertbar* und bekommt
keine Zahl.

Jede Dimension zählt ihre Kriterien als *erfüllt von gesamt* und bekommt den Mittelwert der
Kriterien, die etwas zählen, von 0 bis 100 %. Eine Dimension, in der nichts zählt (Prozesse ohne
Schritte, keine gelesenen oder geschriebenen Daten), bekommt 0. Der Reifegrad ist 1 plus 9 mal
der gewichtete Mittelwert der Dimensionen, auf eine Nachkommastelle gerundet. Die ersten sechs
Dimensionen gibt es immer, zusammen wiegen sie 100. Die siebte, das **Zielbild**, gibt es nur, wenn
der Wertstrom ein Zielbild nennt; sie wiegt 15 neben den 100 der anderen, so sinkt der Anteil jeder
Dimension um denselben Faktor (Abdeckung 17 %, Zielbild 13 %). Ein Wertstrom ohne Zielbild wird
bewertet, als gäbe es die Dimension nicht.

| Dimension | Gewicht | Was zählt |
|---|---|---|
| Abdeckung | 20 % | Die Abschnitte mit mindestens einem Prozess (C4V-VS-005); die Kernprozesse der beteiligten Abteilungen, die in einem Wertstrom stehen (C4V-VS-006; einer ohne Abschnitt, den ein Prozess mit Abschnitt aufruft, zählt nicht mit); die Prozesse mit BPMN-Diagramm; die abgestimmten Prozesse (`review_status "approved"`; ein Prozess ohne Status zählt nicht) |
| Durchgängigkeit | 20 % | Die zwischen den Prozessen des Wertstroms eingetragenen Nachfolger und die mit `notTriggers` abgelehnten Hinweise, gegen die offenen Übergabehinweise (C4V-VS-004; ein Hinweis, den ein verknüpfter Prozess beantwortet, zählt auf keiner Seite); die Prozesse mit Vorgänger und Nachfolger (der erste Abschnitt mit einem Prozess braucht keinen Vorgänger, der letzte keinen Nachfolger); die Nachfolger, die nicht archiviert sind (C4V-VS-009) |
| Systemunterstützung | 20 % | Die Schritte mit System (als `manual` markierte Schritte zählen nicht); die Übergaben zwischen Systemen ohne Medienbruch (C4V-PR-003); die Systeme und Schnittstellen der Schritte, die nicht `local` sind (Schatten-IT) |
| Daten | 15 % | Die im Wertstrom geschriebenen Bewegungsdaten, die ein anderer seiner Prozesse im selben oder einem späteren Abschnitt liest (nur im letzten Abschnitt geschriebene Daten zählen nicht); die gelesenen Datengruppen der Stammdaten mit genau einem führenden System; die Felder dieser Daten mit Beschreibung (Daten ohne Felder zählen als ein Feld ohne Beschreibung) |
| Steuerung | 10 % | Die im Wertstrom geschriebenen Bewegungsdaten, die eine Kennzahl auswertet (`from` oder über eine `formula`); die Prozesse mit Verantwortlichen (die Eigenschaft `business_owner`); die Prozesse mit `lifecycle` |
| Konsistenz | 15 % | Der Wertstrom, seine Abschnitte und Prozesse ohne einen Befund von C4V-VS-001, -002, -003, -007 oder -008 |
| Zielbild | 15 von 115, nur mit Zielbild | Die Schritte mit System auf den Abschnitten mit Zielbild, die in einem erwarteten System oder einer erwarteten Kategorie laufen; ein Schritt auf einem gemiedenen System oder einer gemiedenen Kategorie, außerhalb der erwarteten oder auf einem `local`-System weicht ab ([Das Zielbild festhalten](#das-zielbild-festhalten)) |

Der Reifegrad ist kein Befund: Er fügt keine Meldung hinzu und ändert keine. Im
Beispielunternehmen hat der Maschinenauftrag 8,6 (8,5 ohne sein Zielbild: 111 von 117 Schritten
laufen dort, wo das Zielbild es sagt, Zielbild 95 %) und der Aftermarket-Auftrag, der kein
Zielbild nennt, 8,0; beide verlieren
am meisten bei der Steuerung (noch kein Prozess hat einen Lebenszyklus, und zwei des Maschinenauftrags und die meisten des Aftermarket-Auftrags haben keine Verantwortlichen) und bei
den Daten (die meisten Felder haben keine Beschreibung), der Aftermarket-Auftrag auch bei der
Abdeckung (mehrere seiner Prozesse sind noch nicht abgestimmt).

**So steigt er:** Das Panel nennt die Elemente, die Punkte kosten, jeweils mit dem Grund. Womit man bei der Arbeit selbst anfängt, sagt die Zeile **Was hilft als Nächstes?** unter der Karte
([Sehen, was als Nächstes hilft](../use/process-map.md#sehen-was-als-nächstes-hilft)).

- Ordnen Sie jedem Abschnitt einen Prozess zu und die Kernprozesse der Abteilungen einem
  Wertstrom; zeichnen Sie für die Prozesse ein BPMN-Diagramm; stimmen Sie sie ab und setzen Sie
  ihren Status auf „Abgestimmt“.
- Beantworten Sie jeden Übergabehinweis mit `triggers` oder `notTriggers`, oder mit `calls`, wenn
  einer der beiden Prozesse innerhalb eines Schritts des anderen läuft; tragen Sie für jeden Prozess
  in der Mitte des Wertstroms einen Nachfolger ein.
- Verknüpfen Sie jeden Schritt, der auf einem System läuft, mit ihm; ersetzen Sie einen
  Medienbruch durch eine Schnittstelle; übernehmen oder ordnen Sie lokale Systeme und
  Schnittstellen zu.
- Beschreiben Sie die Felder der Daten, die entlang des Wertstroms fließen; geben Sie jeder
  Datengruppe der Stammdaten genau ein führendes System.
- Legen Sie Kennzahlen über die Bewegungsdaten des Wertstroms an; geben Sie zu jedem Prozess an, wer für
  ihn verantwortlich ist ([auf seiner Seite](../use/keep-your-department-current.md#angeben-wer-für-einen-prozess-verantwortlich-ist) oder mit `business_owner`), und setzen Sie `lifecycle`.
- Verlagern Sie die Schritte, die vom Zielbild abweichen, in ein erwartetes System, oder halten
  Sie das Zielbild so fest, wie das Unternehmen es wirklich will.

## Der KI-Bewertungsbericht

Der Reifegrad sagt, *wie* vollständig ein Wertstrom beschrieben ist; er kann nicht sagen, was an
seinem Prozessdesign gut ist, was schwach ist und was sich zu versuchen lohnt. Dafür kann ein
Experte oder Admin die KI um einen Bewertungsbericht bitten: „KI-Bewertung erstellen“ im
Reifegrad-Panel der Prozesslandkarte. Das braucht die von einem Admin eingeschaltete KI
([KI-Assistent](../operate/ai-assistant.md#wertstrom-bewertung)).

- **Was sie liest:** den Modellkontext des Wertstroms auf dem aktuellen `main` und sonst nichts:
  seine Abschnitte und sein [Zielbild](#das-zielbild-festhalten) mit den Leitlinien; seine Kernprozesse mit ihren Beschreibungen, wer für sie
  verantwortlich ist (`business_owner`), ihrem Lebenszyklus, ihren Schritten, Lanes, Systemen, den Daten, die sie lesen
  und schreiben, dem verknüpften Prozess eines Schritts (Schlüssel und Name), Nachfolgern,
  Vorgängern, Ablehnungen, offenen Übergabehinweisen und Medienbrüchen; die Systeme, Schnittstellen, Daten und Kennzahlen, die diese nutzen; die Befunde
  zum Wertstrom und seinen Prozessen; und den Reifegrad mit seinen Dimensionen. Nie Datensätze.
- **Was sie sagt:** einen kurzen Gesamtkommentar, dann *Stärken*, *Schwächen* und *Ideen*. Jeder
  Punkt steht unter einer der Dimensionen des Wertstroms oben (sechs, oder sieben mit **Zielbild**,
  wenn der Wertstrom ein Ziel nennt), wiegt gering, mittel oder hoch und nennt die
  Elemente, um die es geht, verlinkt auf ihre Seiten. C4visual behält einen Punkt nur, wenn jedes
  Element, das er nennt, zum Kontext des Wertstroms gehört, sodass ein Punkt nie auf etwas
  verweist, das das Modell nicht hat; ein Bericht ohne einen solchen Punkt wird nicht aufbewahrt.
- **Geteilte Prozesse:** Ein Prozess kann auf mehreren Wertströmen stehen (auf jedem in einem
  Abschnitt), und seine `triggers`, `notTriggers` und Schrittverknüpfungen sind auf allen dieselben.
  Der Bericht kennt die anderen Wertströme jedes Prozesses; ein Punkt, der eine Änderung an einem
  solchen Prozess vorschlägt, nennt die anderen Wertströme, die die Änderung auch betrifft
  („betrifft auch: …“).
- **Der Reifegrad bleibt der der Regeln:** Die KI setzt ihn nie. Der Bericht zeigt den Reifegrad
  des Stands, den er bewertet hat, daneben, und die Liste der früheren Berichte zeigt den jedes
  einzelnen, sodass sich eine Änderung des Modells als Änderung des Reifegrads zeigt.
- **Aufbewahrt, nicht neu erzeugt:** Ein Bericht gehört zu einem Stand von `main`, einer Sprache
  und einem Modell. Eine erneute Anfrage dafür liefert den aufbewahrten Bericht ohne KI-Aufruf;
  sobald sich `main` bewegt hat, ist der Bericht als „veraltet“ markiert, und ein neuer kann
  erstellt werden. Nach einem Upgrade, das die Anweisungen von C4visual für die Bewertung ändert,
  erstellt die nächste Anfrage ebenfalls einen neuen Bericht, auch wenn `main` unverändert ist. Berichte sind App-Daten in der Datenbank von C4visual, keine Architektur: Sie
  kommen nie nach git, und nichts in ihnen ändert das Modell.
- **Von einem Punkt zum Interview:** Eine Schwäche oder Idee zu einem Prozess bietet Experten und
  Admins „Interview zu diesem Prozess“ an, ein [Prozess-Interview](../use/interview.md) mit dem
  Prozess und seiner Abteilung ausgefüllt; der Bericht zeigt dann, wann ein solches Interview nach
  ihm begonnen wurde.
- **Von der Idee zum Vorschlagsentwurf:** Eine Idee bietet Experten und Admins „Als Vorschlag
  entwerfen“ an. Die KI entwirft die Änderungen dafür, beschränkt auf die Zuordnung von Prozessen
  zu Abschnitten, einen neuen Abschnitt, `triggers` und `notTriggers` und die Verknüpfungen von
  Schritten und Lanes, ohne den verknüpften Prozess eines Schritts (die Verknüpfungen eines Schritts
  nur aus einem Prozess mit BPMN-Diagramm entfernt, nie den Schritt selbst); C4visual plant
  sie auf `main` mit der üblichen Prüfung und zeigt die Auswirkung auf jeden Wertstrom, auf dem ein geänderter Prozess steht: den Reifegrad vorher und
  nachher und die Nachfolger und Hinweise, die hinzukommen oder entfallen; die anderen
  Wertströme sind mit „betrifft auch: …“ markiert. „Vorschlag erstellen“ macht daraus einen
  gewöhnlichen Änderungsvorschlag, den Experten und Admins prüfen; der Bericht zeigt zu jeder Idee ihren
  Vorschlag und seinen Zustand
  ([KI-Assistent](../operate/ai-assistant.md#von-der-idee-zum-vorschlagsentwurf)).
- **Wer ihn liest:** jeder, der den Wertstrom lesen darf, im Panel und über MCP mit
  `get_value_stream_report` (der neueste Bericht eines Wertstroms oder einer über seine ID).

## Wo es sich zeigt

- Die [Prozesslandkarte](../use/process-map.md) unter „Prozesse“ und „Vorher / Nachher“ auf jeder
  Prozessseite.
- Die Kommandozeile exportiert die Karte: `c4visual export process-map --stream maschinenauftrag
  --area vertrieb` ([CLI](../../reference/cli.md)), mit `--color-by reviewStatus` nach dem
  Status der Prozesse eingefärbt.
- KI-Clients lesen sie über MCP mit `get_process_map`, samt dem Zielbild je Abschnitt und dem
  Status der Prozesse; `get_element` und `get_process_journey` nennen Vorgänger, Nachfolger und
  Hinweise eines Prozesses und seinen Status ([Editor, Git, VS Code und MCP](expert-tools.md)).
- Das Zielbild: der Tooltip der Abschnittsköpfe auf der Prozesslandkarte, die Dimension „Zielbild“
  des Reifegrads und die Befunde C4V-VS-010.
- Der Reifegrad: das Abzeichen auf der Prozesslandkarte, `c4visual assess` und das MCP-Werkzeug
  `get_value_stream_maturity`.
- Der KI-Bewertungsbericht: das Reifegrad-Panel der Prozesslandkarte und das MCP-Werkzeug
  `get_value_stream_report`.
- Der Status eines Prozesses (`review_status`: `draft`, `in_review`, `approved`, `rework`; Spec
  1.3) sagt, wie weit sein Platz, seine Nachfolger und seine Schritte abgestimmt sind. Eine
  Abstimmungsrunde kann die Karte nach „Status“ eingefärbt durchgehen und den Status jedes
  Prozesses auf seiner Seite setzen; die Key-User der Abteilung speichern ihn ohne Vorschlag
  ([ADR-0046](../../adr/0046-keyusers-commit-process-review-status.md)).

## Wie es weitergeht

- [Die Prozesslandkarte lesen](../use/process-map.md): was die Karte ihren Lesern zeigt.
- [Verknüpfte Prozesse](linked-processes.md): wenn ein Prozess innerhalb eines Schritts läuft und
  nicht danach.
- [Die Sprache .c4v](language.md): Prozesse, Schritte und die Daten, die sie lesen und schreiben.
- [Konzepte](concepts.md): Katalog und Abteilungen, und wer was ändern darf.
