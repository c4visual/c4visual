---
outline: 2
---

# Diagnosen

<p class="lead">Jeder Befund von C4visual nach seinem Code: was er bedeutet, wie ernst er ist und wie Sie ihn beheben.</p>

C4visual prüft das ganze Modell jedes Mal, wenn es eine Version übersetzt. Jeder Befund hat einen festen Code
wie `C4V-MD-001`, eine Schwere und eine Meldung auf Deutsch oder Englisch. Der Code ändert sich nie und wird
nie neu vergeben. Sie können also nach ihm suchen, danach filtern und ihn in einem Ticket nennen.

Diese Seite sagt zu jedem Code, was er heißt, warum er wichtig ist und wie Sie ihn beheben. Denselben Text zeigt die
App: Klicken Sie auf den Namen eines Befunds, oder suchen Sie den Code mit Strg+K. In den Meldungen steht
… für die Namen aus Ihrem Modell. Die [Sprachspezifikation](../../reference/language-specification.md#15-diagnostics) (englisch) nennt jede Regel genau.

## Schwere

| Schwere | Bedeutet | Was geschieht |
|---|---|---|
| **Fehler** | Das Modell ist hier falsch oder unvollständig | Eine Änderung, die einen Fehler hinzufügt, wird abgelehnt, auf jedem Weg: Editor, Formular, Hochladen, Import, MCP oder git push. Fehler, die schon da sind, halten andere Änderungen nicht auf. |
| **Warnung** | Wahrscheinlich ist etwas falsch oder fehlt | Überall sichtbar, hält nie eine Änderung auf. `c4visual validate --max-warnings <n>` lässt einen CI-Lauf scheitern, wenn es mehr als `n` Warnungen sind. |
| **Hinweis** | Gut zu wissen, oft eine Lücke für später | Hält nie eine Änderung auf. |

## Wo Befunde stehen

- **„Diagnosen“** in der App listet jeden Befund der Version, die Sie ansehen, nach Schwere, Abteilung oder Code
  gefiltert. Der Modus „Key-User“ beginnt mit Ihrer eigenen Abteilung; mit „Alle Abteilungen“ sehen Sie auch die anderen. Der Modus „Expert“
  zeigt dazu den Code und die Stelle in der Datei. Der Modus „Management“ zeigt die Meldungen ohne die Namen, die die Erklärung öffnen. In einer
  Version, die Sie ändern dürfen, öffnet „Datenfluss erfassen“ das Formular der zuständigen Abteilung; beide
  Systeme und die Daten sind schon eingetragen. Wer eine Übertragung von Hand erfasst, behält die Warnung.
  „Nachfolge prüfen“ öffnet die vorgeschlagene Übergabe an ihrem Prozess, um sie zu bestätigen oder zu verwerfen.
  Experten können im Expert-Modus außerdem mit „Lokales Element prüfen“ das Werkzeug hinter einem Befund
  übernehmen oder zuordnen. Für jede dieser Aktionen gelten die Rechte ihres Formulars.
- **Der Editor** und die **VS-Code-Erweiterung** unterstreichen den Befund in der Datei, während Sie schreiben.
- **`c4visual validate`** gibt sie auf der Kommandozeile und in CI aus
  ([Kommandozeile](../../reference/cli.md#c4visual-validate), englisch).
- **MCP**-Clients lesen sie mit `list_diagnostics` und prüfen eine Änderung vor dem Speichern mit `validate_dsl`.

## Einen Code finden

| Anfang | Bereich |
|---|---|
| `C4V-SYN` | [Syntax](#syn-syntax) |
| `C4V-REF` | [Verweise](#ref-verweise) |
| `C4V-ID` | [IDs](#id-ids) |
| `C4V-FILE` | [Dateien und Ablage](#file-dateien-und-ablage) |
| `C4V-ORG` | [Organisation](#org-organisation) |
| `C4V-SYS` | [Systeme](#sys-systeme) |
| `C4V-VAL` | [Werte und Eigenschaften](#val-werte-und-eigenschaften) |
| `C4V-MD` | [Stammdaten und Bewegungsdaten](#md-stammdaten-und-bewegungsdaten) |
| `C4V-IF` | [Schnittstellen](#if-schnittstellen) |
| `C4V-LOC` | [Lokale Elemente (Schatten-IT)](#loc-lokale-elemente-schatten-it) |
| `C4V-PR` | [Prozesse und BPMN](#pr-prozesse-und-bpmn) |
| `C4V-CAP` | [Fähigkeiten](#cap-fähigkeiten) |
| `C4V-DOC` | [Dokumente](#doc-dokumente) |
| `C4V-OT` | [Shopfloor (OT)](#ot-shopfloor-ot) |
| `C4V-KPI` | [Kennzahlen und Berichte](#kpi-kennzahlen-und-berichte) |
| `C4V-SRC` | [Datenquellen und Data Warehouse](#src-datenquellen-und-data-warehouse) |
| `C4V-VS` | [Wertströme und Übergaben](#vs-wertströme-und-übergaben) |

## SYN: Syntax

Der Text einer Datei ist an einer Stelle nicht lesbar. C4visual liest den Rest der Datei, wo es kann. Beheben Sie darum zuerst den ersten Syntaxfehler: Spätere folgen oft daraus. Die Regeln: [Spezifikation](../../reference/language-specification.md#2-lexical-structure) (englisch).

<!-- codes: SYN, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-SYN-001](#c4v-syn-001) | Fehler | Text unvollständig oder an falscher Stelle |
| [C4V-SYN-002](#c4v-syn-002) | Warnung | Angabe doppelt im selben Block |
| [C4V-SYN-003](#c4v-syn-003) | Fehler | Unerlaubtes Zeichen |
| [C4V-SYN-004](#c4v-syn-004) | Fehler | Reserviertes Wort als ID |
| [C4V-SYN-005](#c4v-syn-005) | Fehler | Zu viele Ebenen ineinander |
| [C4V-SYN-006](#c4v-syn-006) | Fehler | Datei nicht lesbar |
| [C4V-SYN-007](#c4v-syn-007) | Fehler | Zu viele Klammern in einer Formel |

<a id="c4v-syn-001"></a>

### C4V-SYN-001: Text unvollständig oder an falscher Stelle

**Fehler.** C4visual meldet: Syntaxfehler bei „…“: Die Anweisung ist hier unvollständig oder nicht erlaubt. Erwartet: …

**Was das heißt:** An dieser Stelle kann C4visual die Datei nicht lesen. Entweder fehlt etwas, zum Beispiel eine Klammer oder ein Anführungszeichen, oder eine Angabe steht, wo sie nicht hingehört.

**Warum es wichtig ist:** Was dort steht, kann in den Ansichten fehlen, und oft folgen daraus weitere Fehler.

**So beheben Sie es:**

- Beginnen Sie mit dem ersten Fehler der Datei. Die folgenden verschwinden oft mit ihm.
- Lesen Sie in der Meldung, was hier erwartet wird, und sehen Sie auch in die Zeile davor.
- Ist die Angabe richtig geschrieben, gehört sie in einen anderen Block.

<a id="c4v-syn-002"></a>

### C4V-SYN-002: Angabe doppelt im selben Block

**Warnung.** C4visual meldet: „…“ steht mehrfach in diesem Block. Nur die erste Anweisung gilt, diese wird ignoriert.

**Was das heißt:** Diese Angabe darf in einem Block nur einmal stehen, zum Beispiel `owner` oder `description`. Hier steht sie noch einmal. Die erste gilt, diese nicht.

**Warum es wichtig ist:** Wer die zweite Angabe liest oder ändert, glaubt, dass sie gilt. In den Ansichten steht aber die erste.

**So beheben Sie es:**

- Entscheiden Sie, welche der beiden stimmt, und löschen Sie die andere.
- Brauchen Sie beide Beschreibungen, fassen Sie sie in einer zusammen.
- Nutzt ein Prozessschritt wirklich zwei Systeme, teilen Sie ihn in zwei Schritte auf, bei einem Diagramm auch dort.
- Gehört die Angabe zu einem anderen Element, verschieben Sie sie in dessen Block.

<a id="c4v-syn-003"></a>

### C4V-SYN-003: Unerlaubtes Zeichen

**Fehler.** C4visual meldet: Unbekanntes Zeichen „…“. Außerhalb von Text in Anführungszeichen kennt die Sprache nur die Buchstaben A–Z ohne Umlaute und Akzente (ä, ö, ü, ß als ae, oe, ue, ss schreiben), Ziffern und Unterstriche; Text steht in geraden Anführungszeichen ("…"), und Anweisungen brauchen kein „;“ am Ende.

**Was das heißt:** Außerhalb von Anführungszeichen steht ein Zeichen, das die Sprache dort nicht kennt, zum Beispiel ein Umlaut, ein Bindestrich in einer ID oder ein Semikolon. In Texten in Anführungszeichen sind alle diese Zeichen erlaubt.

**Warum es wichtig ist:** Der Eintrag an dieser Stelle kann in den Ansichten fehlen, und Verweise auf ihn führen dann ins Leere.

**So beheben Sie es:**

- Umlaute in einer ID: Schreiben Sie `ae`, `oe`, `ue` und `ss`. Meist schlägt die Meldung die ID vor.
- Bindestrich in einer ID: Nehmen Sie einen Unterstrich, zum Beispiel `it_betrieb`.
- Es ist ein Text, zum Beispiel ein Name: Setzen Sie ihn in gerade Anführungszeichen.
- Aus einem Textprogramm kopiert: Ersetzen Sie typografische Anführungszeichen durch gerade (`"`).
- Ein Semikolon am Ende einer Zeile oder ein Zeichen, das niemand braucht: Löschen Sie es.

<a id="c4v-syn-004"></a>

### C4V-SYN-004: Reserviertes Wort als ID

**Fehler.** C4visual meldet: „…“ ist ein Schlüsselwort der Sprache und kann hier nicht als ID stehen. Eine andere ID wählen, zum Beispiel „…“; als Schlüssel in „properties“ in Anführungszeichen schreiben ("…").

**Was das heißt:** Hier muss eine ID stehen. Das Wort an dieser Stelle hat in der Sprache aber eine feste Bedeutung, wie `system` oder `owner`, und kann deshalb keine ID sein.

**Warum es wichtig ist:** C4visual kann den Eintrag nicht lesen. Er kann in den Ansichten fehlen, und oft folgen daraus weitere Fehler.

**So beheben Sie es:**

- Sie legen etwas an: Wählen Sie eine andere ID. Die Meldung schlägt eine vor. Der Anzeigename in Anführungszeichen darf bleiben.
- Es ist ein Verweis: Schreiben Sie die ID des Elements, das Sie meinen.
- Es ist der Name einer Eigenschaft in `properties`: Setzen Sie ihn in Anführungszeichen, zum Beispiel `"owner"`.
- Vor dem Wort fehlt etwas: Ergänzen Sie die ID, und beginnen Sie mit dem Wort eine neue Zeile.

<a id="c4v-syn-005"></a>

### C4V-SYN-005: Zu viele Ebenen ineinander

**Fehler.** C4visual meldet: Blöcke sind hier tiefer als … Ebenen verschachtelt. Die Datei wird nur bis zu diesem Block gelesen, der Rest bleibt unberücksichtigt. Weniger Ebenen verwenden, zum Beispiel im Baum der Fähigkeiten.

**Was das heißt:** In dieser Datei stehen mehr als 32 Blöcke in geschweiften Klammern ineinander. C4visual liest die Datei nur bis zu dieser Stelle.

**Warum es wichtig ist:** Alles, was danach in der Datei steht, fehlt in den Ansichten, auch wenn es richtig geschrieben ist.

**So beheben Sie es:**

- Der Baum der Fähigkeiten ist zu tief: Verwenden Sie weniger Ebenen. Drei bis fünf genügen meist.
- Weiter oben fehlen schließende Klammern, sodass jeder neue Block im vorigen steht: Ergänzen Sie sie.
- Ein Programm hat die Datei erzeugt: Prüfen Sie, ob die vielen Ebenen beabsichtigt sind.

<a id="c4v-syn-006"></a>

### C4V-SYN-006: Datei nicht lesbar

**Fehler.** C4visual meldet: Diese Datei kann nicht gelesen werden: C4visual ist dabei an eine technische Grenze gestoßen. Die ganze Datei bleibt unberücksichtigt.

**Was das heißt:** Beim Lesen dieser Datei ist C4visual an eine technische Grenze gestoßen. Bei gewöhnlichen Dateien kommt das nicht vor. Die ganze Datei zählt als leer.

**Warum es wichtig ist:** Alles aus dieser Datei fehlt in den Ansichten, und Verweise darauf aus anderen Dateien führen ins Leere.

**So beheben Sie es:**

- Sehen Sie nach, was zuletzt geändert wurde, und nehmen Sie es zurück, zum Beispiel einen sehr langen eingefügten Text.
- Teilen Sie die Datei in mehrere kleinere auf. So finden Sie auch die Stelle, an der es liegt.
- Hat ein Programm die Datei erzeugt oder ist sie beschädigt, erzeugen Sie sie neu, oder holen Sie eine frühere Version zurück.
- Niemand braucht die Datei: Löschen Sie sie.

<a id="c4v-syn-007"></a>

### C4V-SYN-007: Zu viele Klammern in einer Formel

**Fehler.** C4visual meldet: Die Klammern einer Formel sind hier tiefer als … Ebenen verschachtelt. Die Datei wird nur bis zu dieser Klammer gelesen, der Rest bleibt unberücksichtigt. Die Formel mit weniger Klammern schreiben.

**Was das heißt:** In der Formel einer Kennzahl stehen mehr als 32 runde Klammern ineinander. C4visual liest die Datei nur bis zu dieser Klammer.

**Warum es wichtig ist:** Die Formel ist unvollständig, und alles, was danach in der Datei steht, fehlt in den Ansichten.

**So beheben Sie es:**

- Entfernen Sie Klammern, die nichts ändern. Punkt vor Strich gilt auch ohne sie.
- Fehlen schließende Klammern, ergänzen Sie sie.
- Ist die Rechnung wirklich so verschachtelt, erfassen Sie Teile davon als eigene Kennzahlen, und verwenden Sie diese in der Formel.

<!-- /codes -->

## REF: Verweise

Ein Name in einer Datei zeigt ins Leere oder auf etwas von der falschen Art. Die Meldung schlägt den ähnlichsten Namen vor, wenn es einen gibt. Die Regeln: [Spezifikation](../../reference/language-specification.md#4-names-namespaces-and-references) (englisch).

<!-- codes: REF, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-REF-001](#c4v-ref-001) | Fehler | Verweis auf etwas, das es nicht gibt |
| [C4V-REF-002](#c4v-ref-002) | Fehler | Verweis auf die falsche Art |
| [C4V-REF-003](#c4v-ref-003) | Fehler | Pfeil führt in ein anderes System |

<a id="c4v-ref-001"></a>

### C4V-REF-001: Verweis auf etwas, das es nicht gibt

**Fehler.** C4visual meldet: Unbekannter Verweis: „…“ wurde nicht gefunden.

**Was das heißt:** Ein Eintrag nennt etwas, zum Beispiel ein System, Daten oder eine Abteilung. Unter diesem Namen gibt es das hier nicht.

**Warum es wichtig ist:** C4visual weiß nicht, was gemeint ist. Andere Prüfungen lassen den Verweis aus, und Probleme an dieser Stelle bleiben verborgen.

**So beheben Sie es:**

- Prüfen Sie die Schreibweise. Oft schlägt die Meldung den richtigen Namen vor.
- Gehört das Gemeinte zu einem System oder zu einer anderen Abteilung, schreiben Sie den ganzen Pfad, zum Beispiel `erp.pps`.
- Ist es noch nicht erfasst, legen Sie es zuerst an. Gemeinsame Systeme und Daten legt die IT im Katalog an.
- Wurde es umbenannt oder gelöscht, ändern oder entfernen Sie den Verweis.

<a id="c4v-ref-002"></a>

### C4V-REF-002: Verweis auf die falsche Art

**Fehler.** C4visual meldet: „…“ hat hier den falschen Typ (…). Bei „…“ erlaubt: …

**Was das heißt:** Ein Eintrag nennt etwas, das es gibt, das aber an dieser Stelle nicht passt, zum Beispiel eine Rolle, wo ein System stehen muss. Die Meldung sagt, was hier erlaubt ist.

**Warum es wichtig ist:** C4visual kann den Verweis nicht auswerten. Andere Prüfungen lassen ihn aus, und Probleme an dieser Stelle bleiben verborgen.

**So beheben Sie es:**

- Sie meinen etwas anderes mit ähnlichem Namen: Tragen Sie das ein. Oft schlägt die Meldung es vor.
- Der Name stimmt, aber die Angabe ist die falsche: Setzen Sie ihn dorthin, wo diese Art erlaubt ist.
- Es ist zu genau oder zu grob angegeben: Nennen Sie zum Beispiel statt eines Felds die Daten, zu denen es gehört.
- Das Gemeinte ist noch nicht erfasst: Legen Sie es an, und verweisen Sie darauf.
- Ein Dokument im Katalog nennt etwas Lokales einer Abteilung: Übernehmen Sie das zuerst in den Katalog.
- Der Verweis wird nicht gebraucht: Entfernen Sie ihn.

<a id="c4v-ref-003"></a>

### C4V-REF-003: Pfeil führt in ein anderes System

**Fehler.** C4visual meldet: Eine Beziehung im System „…“ verweist auf „…“, einen Teil eines anderen Systems. Eine Beziehung (-&gt;) verbindet nur Teile des eigenen Systems; Systeme werden über eine Schnittstelle verbunden.

**Was das heißt:** Im Block eines Systems zeigen Pfeile (`->`), wie seine eigenen Teile zusammenhängen. Dieser Pfeil beginnt oder endet an einem Teil eines anderen Systems.

**Warum es wichtig ist:** Zwei Systeme verbindet eine Schnittstelle. Nur dort steht, welche Daten übertragen werden, und nur so findet C4visual fehlende Verbindungen und Medienbrüche.

**So beheben Sie es:**

- Sie meinen einen Teil des eigenen Systems: Nennen Sie diesen. Hat er dieselbe ID wie der fremde, schlägt die Meldung ihn vor.
- Der eigene Teil ist noch nicht erfasst: Legen Sie ihn im Block dieses Systems an.
- Die beiden Systeme tauschen wirklich Daten aus: Löschen Sie den Pfeil, und erfassen Sie eine Schnittstelle mit diesen Daten.
- Es gibt die Verbindung nicht: Löschen Sie den Pfeil.

<!-- /codes -->

## ID: IDs

Eine ID ist doppelt vergeben oder passt nicht zu den Regeln für Namen. IDs sind feste Schlüssel: Benennen Sie eine mit dem Umbenennen des Editors (F2) um, das jeden Verweis mitändert. Die Regeln: [Spezifikation](../../reference/language-specification.md#4-names-namespaces-and-references) (englisch).

<!-- codes: ID, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-ID-001](#c4v-id-001) | Fehler | ID doppelt vergeben |
| [C4V-ID-002](#c4v-id-002) | Hinweis | ID in anderer Schreibweise |
| [C4V-ID-003](#c4v-id-003) | Fehler | Abteilung heißt wie ein anderer Eintrag |

<a id="c4v-id-001"></a>

### C4V-ID-001: ID doppelt vergeben

**Fehler.** C4visual meldet: Die ID „…“ ist doppelt vergeben: Sie ist bereits in „…“ deklariert.

**Was das heißt:** Zwei Einträge haben dieselbe ID, also denselben kurzen Namen in den Dateien. C4visual nimmt nur den ersten. Welche Datei ihn enthält, steht in der Meldung.

**Warum es wichtig ist:** Der zweite Eintrag fehlt in den Ansichten. Verweise, die ihn meinen, zeigen auf den ersten, und niemand merkt es.

**So beheben Sie es:**

- Es ist zweimal dasselbe: Übernehmen Sie fehlende Angaben in einen der beiden Einträge, und löschen Sie den anderen.
- Es sind verschiedene Dinge: Geben Sie einem eine andere ID, und passen Sie die Verweise an, die ihn meinen. Ändern Sie die ID direkt im Text, denn das Umbenennen im Editor ändert beide.
- Eine Datei wurde kopiert: Löschen Sie die Kopie, oder ändern Sie darin die IDs.

<a id="c4v-id-002"></a>

### C4V-ID-002: ID in anderer Schreibweise

**Hinweis.** C4visual meldet: Die ID „…“ folgt nicht der Schreibweise lower_snake_case (Kleinbuchstaben, Ziffern und Unterstriche).

**Was das heißt:** Eine ID soll nur aus Kleinbuchstaben, Ziffern und einzelnen Unterstrichen dazwischen bestehen und mit einem Buchstaben beginnen, zum Beispiel `kunden_auftrag`. Diese ist anders geschrieben. Sie funktioniert trotzdem.

**Warum es wichtig ist:** Sind IDs verschieden geschrieben, vertippt man sich beim Verweisen leichter, denn Groß- und Kleinschreibung zählt.

**So beheben Sie es:**

- Benennen Sie die ID im Editor um. Dabei ändern sich alle Verweise mit. Oft schlägt die Meldung eine passende Schreibweise vor.
- Bei einer Abteilung ist die ID auch der Name ihres Ordners. Ändern Sie beides von Hand und dazu alle Verweise. Ein Admin muss danach die Rechte der Abteilung neu zuordnen.
- Die ID eines Prozessschritts ändern Sie direkt im Text, auch dort, wo ein Dokument den Schritt nennt.
- Soll die ID so bleiben, bleibt auch der Hinweis stehen.

<a id="c4v-id-003"></a>

### C4V-ID-003: Abteilung heißt wie ein anderer Eintrag

**Fehler.** C4visual meldet: Die Abteilung „…“ hat dieselbe ID wie das Katalogelement „…“. Dadurch wären Verweise mit Punkt-Pfad mehrdeutig. Bitte eine der beiden IDs umbenennen.

**Was das heißt:** Die ID dieser Abteilung ist zugleich die ID eines Systems, eines Akteurs, einer Zone, einer Anlage oder von Stammdaten oder Bewegungsdaten im Katalog. Es geht um die ID, nicht um den Anzeigenamen.

**Warum es wichtig ist:** Ein Verweis mit Punkt kann dann zweierlei bedeuten: einen Teil des Systems oder etwas aus der Abteilung. C4visual könnte das Falsche nehmen.

**So beheben Sie es:**

- Geben Sie dem Eintrag im Katalog eine andere ID. Das ist meist einfacher: Beim Umbenennen im Editor ändern sich die Verweise mit.
- Soll die Abteilung anders heißen, ändern Sie ihre ID, den Namen ihres Ordners und alle Verweise von Hand. Ein Admin muss danach die Rechte der Abteilung neu zuordnen.
- Wurde die Abteilung versehentlich auch als System oder Akteur erfasst, löschen Sie diesen Eintrag.

<!-- /codes -->

## FILE: Dateien und Ablage

Eine Datei oder ein Block steht im Workspace an der falschen Stelle. Die Regeln: [Spezifikation](../../reference/language-specification.md#3-files-and-workspace-layout) (englisch).

<!-- codes: FILE, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-FILE-001](#c4v-file-001) | Fehler | Abteilung im falschen Ordner |
| [C4V-FILE-002](#c4v-file-002) | Fehler | Eintrag am falschen Ort |
| [C4V-FILE-003](#c4v-file-003) | Fehler | Abteilung mehrfach oder nie benannt |
| [C4V-FILE-004](#c4v-file-004) | Fehler | Angabe außerhalb des Hauptblocks |
| [C4V-FILE-005](#c4v-file-005) | Fehler | Sprachversion fehlt oder ist unbekannt |
| [C4V-FILE-006](#c4v-file-006) | Warnung | Datei außerhalb der Ordner |

<a id="c4v-file-001"></a>

### C4V-FILE-001: Abteilung im falschen Ordner

**Fehler.** C4visual meldet: Die Abteilung „…“ steht im Ordner „departments/…/“. Die ID im Block muss dem Ordnernamen entsprechen.

**Was das heißt:** Jede Abteilung hat einen eigenen Ordner, der genauso heißt wie ihre ID. In dieser Datei steht eine Abteilung mit einer anderen ID als der Ordner.

**Warum es wichtig ist:** Nach dem Ordner entscheidet C4visual, welche Abteilung etwas pflegt und ändern darf. Hier gehört der Inhalt zu der einen Abteilung, liegt aber bei einer anderen.

**So beheben Sie es:**

- Die ID im Block ist falsch geschrieben: Ändern Sie sie so, dass sie dem Ordnernamen genau entspricht.
- Die Datei liegt im falschen Ordner: Verschieben Sie sie in den Ordner ihrer Abteilung.
- Der Ordner heißt falsch: Verschieben Sie alle Dateien der Abteilung in einen Ordner mit ihrer ID. Ein Admin prüft danach, ob die Rechte der Abteilung zu dieser ID gehören.
- Der Block ist beim Kopieren einer Datei stehen geblieben: Löschen Sie ihn.

<a id="c4v-file-002"></a>

### C4V-FILE-002: Eintrag am falschen Ort

**Fehler.** C4visual meldet: „… …“ ist an dieser Stelle nicht erlaubt. Katalogelemente gehören nach „catalog/“ (in Abteilungsdateien nur mit „local“), Abteilungen in ihren Ordner unter „departments/“, die Dokumente einer Abteilung in deren Block „department“.

**Was das heißt:** Der Eintrag ist in dieser Datei nicht erlaubt. Gemeinsame Einträge wie Systeme und Stammdaten stehen im Katalog. Was einer Abteilung gehört, steht in ihrem Ordner und dort in ihrem Block `department`.

**Warum es wichtig ist:** Der Ort sagt, wer einen Eintrag verantwortet. Am falschen Ort pflegt eine Abteilung etwas, das für alle gilt, oder die IT etwas, das einer Abteilung gehört.

**So beheben Sie es:**

- Der Eintrag gilt für das ganze Unternehmen: Verschieben Sie ihn in eine Datei im Ordner `catalog`. Das gilt auch für eine Werteskala.
- Nur diese Abteilung nutzt das System, die Schnittstelle oder die Daten: Setzen Sie den Eintrag in den Block der Abteilung, und schreiben Sie `local` davor. Bis die IT ihn geprüft hat, erscheint dafür eine Warnung.
- Es ist ein Dokument der Abteilung: Setzen Sie es in den Block der Abteilung.
- Eine Abteilung steht im Katalog: Verschieben Sie sie in ihren eigenen Ordner unter `departments`.
- Dasselbe ist schon am richtigen Ort erfasst: Löschen Sie den Eintrag hier.

<a id="c4v-file-003"></a>

### C4V-FILE-003: Abteilung mehrfach oder nie benannt

**Fehler.** C4visual meldet: Die Abteilung „…“ muss genau einmal mit Anzeigenamen deklariert werden. Weitere Blöcke ohne Namen ergänzen diese Deklaration nur.

**Was das heißt:** Eine Abteilung darf auf mehrere Dateien verteilt sein. Aber genau einer ihrer Blöcke muss den Anzeigenamen tragen. Hier tragen ihn mehrere Blöcke oder keiner.

**Warum es wichtig ist:** Es ist nicht klar, welcher Block die Abteilung beschreibt. Was in einem gemeldeten Block über sie selbst steht, zählt nicht, zum Beispiel welche Systeme sie nutzt.

**So beheben Sie es:**

- Mehrere Blöcke haben einen Namen: Lassen Sie ihn nur im Hauptblock stehen. Verschieben Sie auch Beschreibung, Standorte, übergeordnete Abteilung, Schlagwörter, Link und Eigenschaften dorthin.
- Kein Block hat einen Namen: Schreiben Sie ihn in Anführungszeichen hinter die ID, und zwar bei dem Block, der die Abteilung beschreibt.
- Die Datei mit dem Hauptblock wurde gelöscht oder verschoben: Holen Sie sie zurück, oder legen Sie den Block neu an.
- Der Block ist eine Kopie, die niemand braucht: Löschen Sie ihn.

<a id="c4v-file-004"></a>

### C4V-FILE-004: Angabe außerhalb des Hauptblocks

**Fehler.** C4visual meldet: Ein Ergänzungsblock der Abteilung „…“ setzt „…“. Das darf nur die Deklaration mit Anzeigenamen; deren Wert bleibt gültig.

**Was das heißt:** Diese Abteilung ist auf mehrere Blöcke verteilt. Ein Block ohne Anzeigenamen enthält eine Angabe, die nur im Hauptblock mit dem Namen stehen darf: übergeordnete Abteilung, Standorte, Beschreibung, Schlagwörter, Link oder Eigenschaften. Rollen, Prozesse, genutzte Systeme und lokale Elemente sind dort erlaubt.

**Warum es wichtig ist:** C4visual beachtet die Angabe an dieser Stelle nicht. Wer sie dort ändert, sieht davon in keiner Ansicht etwas.

**So beheben Sie es:**

- Verschieben Sie die Angabe in den Block, der den Anzeigenamen trägt.
- Steht sie dort schon, prüfen Sie, welche stimmt, und löschen Sie sie hier.
- Ist sie überholt, löschen Sie sie.

<a id="c4v-file-005"></a>

### C4V-FILE-005: Sprachversion fehlt oder ist unbekannt

**Fehler.** C4visual meldet: „…“ fehlt oder gibt keine unterstützte DSL-Version an („dslVersion“: „…“; unterstützt: …). Bis dahin wird nichts weiter geprüft.

**Was das heißt:** Die Datei `c4visual.json` sagt, in welcher Version der Sprache die Dateien geschrieben sind. Sie fehlt, ist nicht lesbar, nennt keine Version oder eine, die dieses C4visual nicht kennt.

**Warum es wichtig ist:** C4visual liest dann keine einzige Datei. Alle Ansichten bleiben leer, und andere Fehler werden nicht gemeldet.

**So beheben Sie es:**

- Die Datei fehlt: Legen Sie sie auf der obersten Ebene an, neben den Ordnern `catalog` und `departments`, mit dem Inhalt `{ "dslVersion": "0" }`.
- Die Angabe fehlt oder ist falsch: Schreiben Sie `"dslVersion": "0"`.
- Die Datei ist beschädigt: Suchen Sie ein fehlendes oder überzähliges Komma, Anführungszeichen oder eine Klammer.
- Die Dateien stammen aus einem neueren C4visual: Lassen Sie die Installation aktualisieren, statt die Version zu ändern.

<a id="c4v-file-006"></a>

### C4V-FILE-006: Datei außerhalb der Ordner

**Warnung.** C4visual meldet: Die Datei „…“ liegt außerhalb der Workspace-Ordner und wird ignoriert. .c4v-Dateien gehören nach „catalog/“ oder „departments/&lt;Abteilung&gt;/“, .bpmn-Dateien nach „departments/&lt;Abteilung&gt;/“.

**Was das heißt:** Diese Datei liegt an einem Ort, an dem C4visual keine Dateien dieser Art liest. Sie wird übergangen.

**Warum es wichtig ist:** Alles, was in der Datei steht, fehlt in den Ansichten. Verweise darauf führen ins Leere.

**So beheben Sie es:**

- Eine `.c4v`-Datei für alle gehört in den Ordner `catalog`, die einer Abteilung in deren Ordner unter `departments`, nicht direkt in `departments`.
- Eine `.bpmn`-Datei gehört immer in den Ordner einer Abteilung, nie in den Katalog. Prüfen Sie danach, ob ihr Prozess sie noch unter dem richtigen Pfad nennt.
- Der Ordner ist falsch geschrieben: Benennen Sie ihn um. Groß- und Kleinschreibung zählt.
- Niemand braucht die Datei: Löschen Sie sie.

<!-- /codes -->

## ORG: Organisation

Das Unternehmen und seine Abteilungen ergeben keinen einheitlichen Baum. Die Regeln: [Spezifikation](../../reference/language-specification.md#6-organization-and-actors) (englisch).

<!-- codes: ORG, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-ORG-001](#c4v-org-001) | Fehler | Abteilungen im Kreis zugeordnet |
| [C4V-ORG-002](#c4v-org-002) | Fehler | Nicht genau ein Unternehmen |

<a id="c4v-org-001"></a>

### C4V-ORG-001: Abteilungen im Kreis zugeordnet

**Fehler.** C4visual meldet: Zirkelbezug in der Abteilungshierarchie (partOf): …

**Was das heißt:** Eine Abteilung gehört zu einer anderen, und diese gehört über eine oder mehrere Stufen wieder zur ersten. Oder eine Abteilung ist sich selbst untergeordnet. Die Meldung zeigt den Kreis.

**Warum es wichtig ist:** Niemand kann ablesen, welche Abteilung oben steht. Die Organisation lässt sich so nicht richtig darstellen.

**So beheben Sie es:**

- Suchen Sie im Kreis die Abteilung, die am höchsten steht, und entfernen Sie dort die übergeordnete Abteilung, oder tragen Sie die richtige ein.
- Wurden bei zwei Abteilungen oben und unten vertauscht, berichtigen Sie beide.
- Ist eine Abteilung sich selbst untergeordnet, entfernen Sie diese Angabe.
- Eine Änderung an einer Stelle genügt: Danach verschwindet der Fehler bei allen Abteilungen des Kreises.

<a id="c4v-org-002"></a>

### C4V-ORG-002: Nicht genau ein Unternehmen

**Fehler.** C4visual meldet: Es muss genau ein Unternehmen (company) deklariert sein, gefunden: …

**Was das heißt:** C4visual beschreibt genau ein Unternehmen. Es ist keines eingetragen oder mehr als eines.

**Warum es wichtig ist:** Gesellschaften und Standorte stehen im Eintrag des Unternehmens. Fehlt er, fehlen auch sie, und bei mehreren ist nicht klar, wessen Architektur das ist.

**So beheben Sie es:**

- Es fehlt: Tragen Sie es im Katalog mit `company` ein, mit ID und Namen.
- Es sollte schon da sein: Prüfen Sie, ob seine Datei gelöscht oder verschoben wurde oder einen Fehler enthält.
- Es sind mehrere Gesellschaften einer Gruppe: Behalten Sie ein Unternehmen, tragen Sie die anderen darin als `legalEntity` ein, und verschieben Sie auch ihre Standorte dorthin.
- Ein Eintrag stammt aus einem Beispiel oder einer Kopie: Löschen Sie ihn.

<!-- /codes -->

## SYS: Systeme

Einem System fehlt, wonach eine Prüfung der Architektur zuerst fragt. Die Regeln: [Spezifikation](../../reference/language-specification.md#7-systems) (englisch).

<!-- codes: SYS, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-SYS-001](#c4v-sys-001) | Warnung | System ohne verantwortliche Abteilung |
| [C4V-SYS-002](#c4v-sys-002) | Hinweis | System ohne eingetragene Nutzung |

<a id="c4v-sys-001"></a>

### C4V-SYS-001: System ohne verantwortliche Abteilung

**Warnung.** C4visual meldet: Für das System „…“ ist keine verantwortliche Abteilung (owner) angegeben.

**Was das heißt:** Für dieses System ist keine Abteilung eingetragen, die es verantwortet. Angaben wie „Fachlich verantwortlich“ oder „IT-verantwortlich“ in den Eigenschaften ersetzen sie nicht.

**Warum es wichtig ist:** Bei einer Störung, einer Änderung oder einer Vertragsfrage ist nicht klar, wer entscheidet.

**So beheben Sie es:**

- Tragen Sie die Abteilung ein, die das System verantwortet. Oft ist das die IT oder die Abteilung, die es am meisten nutzt.
- Ist die Abteilung noch nicht erfasst, legen Sie sie zuerst an.
- Gehört das System einem anderen Unternehmen, zum Beispiel das Portal eines Kunden oder Spediteurs, kennzeichnen Sie es als extern. Dann ist keine Abteilung nötig. Ein gemietetes Cloud-System ist nicht extern: Es braucht eine Abteilung.
- Gibt es das System nicht mehr, entfernen Sie den Eintrag und alles, was ihn noch nennt, zum Beispiel Schnittstellen.

<a id="c4v-sys-002"></a>

### C4V-SYS-002: System ohne eingetragene Nutzung

**Hinweis.** C4visual meldet: Das System „…“ wird von keiner Rolle, keinem Akteur, keiner Abteilung und keinem laufenden Prozess genutzt.

**Was das heißt:** Keine Abteilung, keine Rolle, kein externer Akteur und kein Schritt eines laufenden Prozesses nennt dieses System oder einen seiner Teile. Archivierte Prozesse zählen nicht, auch wenn sie es noch nennen. Schnittstellen, Berichte und Daten, für die es führend ist, zählen hier nicht als Nutzung.

**Warum es wichtig ist:** Vielleicht zahlt das Unternehmen für ein System, das niemand braucht. Oder es wird gebraucht, und bei einer Umstellung fragt niemand die Betroffenen.

**So beheben Sie es:**

- Eine Abteilung oder Rolle nutzt es: Tragen Sie das System dort ein.
- Es wird in einem Prozess gebraucht: Geben Sie es bei den Schritten an.
- Es arbeitet nur im Hintergrund, zum Beispiel zwischen zwei anderen Systemen: Der Hinweis bleibt stehen, der Eintrag ist richtig.
- Niemand nutzt es mehr: Klären Sie mit der IT, ob es abgeschaltet werden kann, und entfernen Sie danach den Eintrag und alles, was ihn noch nennt, zum Beispiel Schnittstellen.

<!-- /codes -->

## VAL: Werte und Eigenschaften

Ein Wert liegt außerhalb dessen, was eine Anweisung oder eine Eigenschaft erlaubt. VAL-008 und VAL-009 hängen von einem Datum ab: Die App zeigt sie unter „Architektur“ › „Überblick“ als „Hinweise zu Terminen“ und bei den Details des Systems oder der Anlage, nicht auf der Seite „Diagnosen“. Auch `c4visual validate` gibt sie aus (`--today` setzt das Datum). Beim Übersetzen der Dateien allein entstehen sie nie. Die VS-Code-Erweiterung zeigt sie darum nicht. Die Regeln: [Spezifikation](../../reference/language-specification.md#5-common-attributes) (englisch).

<!-- codes: VAL, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-VAL-001](#c4v-val-001) | Fehler | Wert nicht erlaubt |
| [C4V-VAL-002](#c4v-val-002) | Hinweis | Systemkategorie vielleicht vertippt |
| [C4V-VAL-003](#c4v-val-003) | Warnung | Wert fehlt in der Werteskala |
| [C4V-VAL-004](#c4v-val-004) | Warnung | Werteskala doppelt festgelegt |
| [C4V-VAL-005](#c4v-val-005) | Warnung | Datum oder Zahl falsch geschrieben |
| [C4V-VAL-006](#c4v-val-006) | Warnung | Unbekannter Wert einer Eigenschaft |
| [C4V-VAL-007](#c4v-val-007) | Hinweis | Abgekündigtes System noch in Prozessen |
| [C4V-VAL-008](#c4v-val-008) | Hinweis | Herstellersupport abgelaufen |
| [C4V-VAL-009](#c4v-val-009) | Hinweis | Vertrag: Kündigungsfrist beachten |

<a id="c4v-val-001"></a>

### C4V-VAL-001: Wert nicht erlaubt

**Fehler.** C4visual meldet: „…“ ist kein gültiger Wert für „…“ und wird ignoriert. Erlaubt: …

**Was das heißt:** Für diese Angabe gibt es eine feste Liste von Werten, und dieser steht nicht darin. Die Meldung nennt die erlaubten. C4visual lässt die Angabe weg.

**Warum es wichtig ist:** C4visual rechnet dann ohne die Angabe oder mit einem Standardwert. Mit einer falschen Ebene kann zum Beispiel eine riskante Verbindung zur Fertigung verborgen bleiben.

**So beheben Sie es:**

- Der Wert ist falsch geschrieben: Übernehmen Sie einen aus der Meldung, genau so geschrieben.
- Es ist ein Dokument am falschen Ort: Eine Systemanleitung gehört in den Katalog, eine Arbeitsanweisung oder ein Testfall in den Block der Abteilung. Verschieben Sie das Dokument.
- Es geht um eine Ebene: Erlaubt sind nur die Zahlen von 0 bis 4.
- Etwas läuft zu festen Zeiten: Schreiben Sie `schedule` und dahinter die Zeit in Anführungszeichen, zum Beispiel `schedule "täglich 6 Uhr"`.
- Kein Wert passt: Lassen Sie die Angabe weg, und schreiben Sie es in die Beschreibung. Nur die Art eines Dokuments ist Pflicht.

<a id="c4v-val-002"></a>

### C4V-VAL-002: Systemkategorie vielleicht vertippt

**Hinweis.** C4visual meldet: „…“ ist keine bekannte Systemkategorie und bestimmt daher weder das Symbol noch die Standard-ISA-95-Ebene. Eigene Kategorien sind erlaubt; bitte die Schreibweise prüfen.

**Was das heißt:** Diese Systemkategorie kennt C4visual nicht, aber sie ist einer bekannten sehr ähnlich. Wahrscheinlich ist es ein Tippfehler. Eigene Kategorien sind erlaubt.

**Warum es wichtig ist:** Mit einem Tippfehler bekommt ein System das falsche Symbol und vielleicht die falsche Ebene. Dann steht zum Beispiel ein System der Fertigung bei den Bürosystemen. Steht der Tippfehler im Zielbild eines Wertstroms, passt kein System dazu.

**So beheben Sie es:**

- Es ist ein Tippfehler: Übernehmen Sie die Kategorie, die die Meldung vorschlägt.
- Es ist Ihre eigene Kategorie: Lassen Sie sie stehen. Der Hinweis bleibt, solange der Name einer bekannten Kategorie so ähnlich ist.
- Die Kategorie sagt nichts aus: Entfernen Sie sie.

<a id="c4v-val-003"></a>

### C4V-VAL-003: Wert fehlt in der Werteskala

**Warnung.** C4visual meldet: „…“ steht nicht in der Werteskala der Eigenschaft „…“ und wird daher nicht eingestuft. Werte von niedrig bis hoch: …

**Was das heißt:** Für diese Eigenschaft hat Ihr Unternehmen im Katalog eine Werteskala festgelegt, vom niedrigsten zum höchsten Wert. Der Wert hier gehört nicht dazu. Er bleibt stehen, hat aber keinen Platz in der Reihenfolge.

**Warum es wichtig ist:** Ansichten, die nach dieser Eigenschaft einfärben, können den Wert nicht einordnen. Etwas Wichtiges fällt dort dann nicht auf.

**So beheben Sie es:**

- Der Wert ist anders geschrieben als in der Skala: Übernehmen Sie die Schreibweise aus der Meldung. Groß- und Kleinschreibung und Leerzeichen zählen.
- Ein anderer Wert der Skala trifft es auch: Verwenden Sie diesen.
- Der Wert gehört in die Skala: Die IT ergänzt ihn dort an der richtigen Stelle.
- Die Eigenschaft passt hier nicht: Entfernen Sie sie.

<a id="c4v-val-004"></a>

### C4V-VAL-004: Werteskala doppelt festgelegt

**Warnung.** C4visual meldet: Die Werteskala der Eigenschaft „…“ ist bereits in „…“ deklariert; nur die erste Deklaration gilt.

**Was das heißt:** Für dieselbe Eigenschaft gibt es im Katalog mehr als eine Werteskala. Nur die erste gilt. Welche Datei sie enthält, steht in der Meldung.

**Warum es wichtig ist:** Wer diese zweite Skala ändert, bewirkt damit nichts. Werte, die nur hier stehen, gelten als unbekannt.

**So beheben Sie es:**

- Ergänzen Sie in der ersten Skala, was ihr fehlt, und löschen Sie dann die zweite, also die hier gemeldete.
- Soll diese hier gelten, löschen Sie die andere.
- Ist diese Skala für eine andere Eigenschaft gedacht, berichtigen Sie den Namen der Eigenschaft.

<a id="c4v-val-005"></a>

### C4V-VAL-005: Datum oder Zahl falsch geschrieben

**Warnung.** C4visual meldet: Die Eigenschaft „…“ erwartet …; „…“ ist das nicht.

**Was das heißt:** Diese Eigenschaft erwartet ein Datum oder eine Zahl in einer festen Schreibweise, zum Beispiel das Vertragsende oder die Kosten pro Jahr. Der Wert hier hat eine andere Form.

**Warum es wichtig ist:** C4visual zeigt den Wert nur als Text und kann nicht damit rechnen. Ein Hinweis auf ein nahes Vertragsende oder auf beendeten Support bleibt dann aus.

**So beheben Sie es:**

- Datum: Schreiben Sie Jahr, Monat und Tag, zum Beispiel `2027-12-31`. Den Tag muss es im Kalender geben.
- Ganze Zahl, zum Beispiel Monate oder Nutzer: Schreiben Sie nur Ziffern, ohne Einheit.
- Betrag: Schreiben Sie ihn ohne Währung und ohne Tausenderpunkt, Nachkommastellen nach einem Punkt, zum Beispiel `1250.50`.
- Der Wert ist nicht bekannt: Entfernen Sie die Eigenschaft, statt „unbekannt“ einzutragen.

<a id="c4v-val-006"></a>

### C4V-VAL-006: Unbekannter Wert einer Eigenschaft

**Warnung.** C4visual meldet: „…“ ist kein bekannter Wert der Eigenschaft „…“. Bekannte Werte: … Eigene Werte legt eine Werteskala (propertyScale) fest.

**Was das heißt:** Für diese Eigenschaft, zum Beispiel Lebenszyklus oder Kritikalität, kennt C4visual bestimmte Werte. Dieser gehört nicht dazu. Er bleibt als Text stehen.

**Warum es wichtig ist:** C4visual versteht den Wert nicht. Ein System, das abgekündigt ist, erkennt es dann zum Beispiel nicht als abgekündigt.

**So beheben Sie es:**

- Übernehmen Sie einen Wert aus der Meldung, genau so geschrieben. Die Ansichten zeigen ihn in der Sprache des Lesers.
- Ihr Unternehmen möchte eigene Werte verwenden: Die IT legt dafür im Katalog eine Werteskala fest. Danach gelten nur noch deren Werte. Ihre Bedeutung kennt C4visual aber nicht: Beim Lebenszyklus zählt nur `end_of_life` als abgekündigt.
- Die Angabe ist nicht bekannt oder passt hier nicht: Entfernen Sie die Eigenschaft.

<a id="c4v-val-007"></a>

### C4V-VAL-007: Abgekündigtes System noch in Prozessen

**Hinweis.** C4visual meldet: Das System „…“ ist als abgekündigt geführt (lifecycle end_of_life), aber Prozesse nutzen es noch.

**Was das heißt:** Dieses System ist als abgekündigt eingetragen. Trotzdem steht es oder eines seiner Teile noch bei mindestens einem Schritt eines Prozesses, der nicht archiviert ist.

**Warum es wichtig ist:** Wird das System abgeschaltet, können diese Schritte nicht mehr so erledigt werden wie bisher.

**So beheben Sie es:**

- Ein anderes System hat es schon abgelöst: Tragen Sie das neue bei den Schritten ein.
- Es gibt noch keinen Ersatz: Planen Sie ihn mit den betroffenen Abteilungen. Der Hinweis bleibt, bis die Schritte umgestellt sind.
- Das System läuft erst noch aus oder ist weiter in Betrieb: Berichtigen Sie den Lebenszyklus.
- Den Prozess gibt es nicht mehr: Archivieren oder löschen Sie ihn. Archivierte Prozesse zählen hier nicht.

<a id="c4v-val-008"></a>

### C4V-VAL-008: Herstellersupport abgelaufen

**Hinweis.** C4visual meldet: Der Herstellersupport für das System „…“ endete am …, aber Prozesse nutzen es noch.

**Was das heißt:** Das Datum, bis zu dem der Hersteller dieses System unterstützt, ist vorbei. Mindestens ein Schritt eines Prozesses, der nicht archiviert ist, nutzt das System oder eines seiner Teile noch.

**Warum es wichtig ist:** Ohne Support gibt es meist keine Korrekturen und keine Sicherheitsupdates mehr. Fällt das System aus, hilft der Hersteller womöglich nicht.

**So beheben Sie es:**

- Der Support wurde verlängert oder das System auf eine neue Version gebracht: Tragen Sie das neue Datum ein.
- Der Support ist wirklich vorbei: Planen Sie mit der IT ein Update, eine Verlängerung oder einen Ersatz. Bis dahin bleibt der Hinweis stehen.
- Die Schritte nutzen inzwischen ein anderes System: Berichtigen Sie sie. Archivierte Prozesse zählen nicht.
- Das Datum ist falsch: Berichtigen oder entfernen Sie es.

<a id="c4v-val-009"></a>

### C4V-VAL-009: Vertrag: Kündigungsfrist beachten

**Hinweis.** C4visual meldet: Der Vertrag für „…“ endet am … Kündigen können Sie bis zum …

**Was das heißt:** Der Vertrag für dieses System oder diese Anlage hat ein Enddatum und eine Kündigungsfrist. Daraus ergibt sich der letzte Tag, an dem Sie rechtzeitig kündigen können. Der Hinweis erscheint 90 Tage vorher und bleibt, bis der Vertrag endet. C4visual rechnet nur mit diesen beiden Angaben: Maßgeblich ist, was im Vertrag steht.

**Warum es wichtig ist:** Wird der letzte Tag zum Kündigen verpasst, kann sich der Vertrag verlängern, obwohl niemand das will. Und wer kündigt, braucht vorher Zeit, einen Ersatz zu finden.

**So beheben Sie es:**

- Klären Sie mit dem Einkauf und der verantwortlichen Abteilung, ob der Vertrag weiterlaufen soll. Soll er enden, kündigen Sie bis zu dem Tag, den der Hinweis nennt.
- Der Tag ist schon vorbei: Fragen Sie sofort beim Einkauf nach, ob der Vertrag trotzdem endet oder sich verlängert.
- Er wurde verlängert: Tragen Sie das neue Vertragsende ein.
- Er läuft ohne festes Ende weiter: Entfernen Sie das Vertragsende.
- Er ist gekündigt: Hier ist nichts zu ändern. Der Hinweis verschwindet nach dem Vertragsende von selbst.
- Vertragsende oder Kündigungsfrist stimmen nicht: Berichtigen Sie die Angabe.

<!-- /codes -->

## MD: Stammdaten und Bewegungsdaten

Die Regeln der Stammdaten: genau ein führendes System je Datengruppe, und die Daten erreichen die Systeme, die sie nutzen. Die Regeln: [Spezifikation](../../reference/language-specification.md#8-stammdaten-and-transaction-data) (englisch).

<!-- codes: MD, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-MD-001](#c4v-md-001) | Fehler | Stammdaten ohne führendes System |
| [C4V-MD-002](#c4v-md-002) | Fehler | Mehrere führende Systeme |
| [C4V-MD-003](#c4v-md-003) | Warnung | Stammdaten ohne Schnittstelle |
| [C4V-MD-004](#c4v-md-004) | Warnung | Führendes System noch nicht geprüft |
| [C4V-MD-005](#c4v-md-005) | Fehler | Zuständigkeit außerhalb der Datengruppen |
| [C4V-MD-006](#c4v-md-006) | Fehler | Feld außerhalb der Datengruppen |
| [C4V-MD-007](#c4v-md-007) | Fehler | Kreis bei Kopf und Position |
| [C4V-MD-008](#c4v-md-008) | Hinweis | Bewegungsdaten ohne Schlüsselfeld |
| [C4V-MD-009](#c4v-md-009) | Hinweis | Schlüssel ohne passendes Schlüsselfeld |
| [C4V-MD-010](#c4v-md-010) | Hinweis | Attribut doppelt als Feld erfasst |

<a id="c4v-md-001"></a>

### C4V-MD-001: Stammdaten ohne führendes System

**Fehler.** C4visual meldet: Für die Stammdaten „…“ ist kein führendes System festgelegt. Jede Datengruppe braucht genau eines.

**Was das heißt:** Für diese Stammdaten oder eine ihrer Datengruppen ist nicht festgelegt, in welchem System sie maßgeblich gepflegt werden. Jede Datengruppe braucht genau ein führendes System.

**Warum es wichtig ist:** Stehen in zwei Systemen verschiedene Angaben, kann niemand sagen, welche gilt.

**So beheben Sie es:**

- Tragen Sie das System ein, in dem die Daten gepflegt werden und aus dem die anderen sie bekommen.
- Werden sie in mehreren Systemen gepflegt, entscheiden Sie mit den Abteilungen, welches gilt.
- Führt für einen Teil der Angaben ein anderes System, teilen Sie die Stammdaten in Datengruppen auf.
- Entstehen die Daten bei jedem Vorgang neu, wie ein Auftrag, erfassen Sie sie als Bewegungsdaten.

<a id="c4v-md-002"></a>

### C4V-MD-002: Mehrere führende Systeme

**Fehler.** C4visual meldet: Für die Stammdaten „…“ sind mehrere führende Systeme festgelegt (…). Jede Datengruppe braucht genau eines.

**Was das heißt:** Für diese Stammdaten oder eine ihrer Datengruppen sind mehrere führende Systeme eingetragen. Es darf nur eines sein. Auch ein System und eines seiner Module zählen als zwei.

**Warum es wichtig ist:** Weichen die Angaben in den Systemen voneinander ab, sagt das Modell nicht, welche gilt.

**So beheben Sie es:**

- Entscheiden Sie mit den Abteilungen, welches System gilt, und entfernen Sie die anderen als führendes System.
- Eines der Systeme bekommt die Daten nur: Tragen Sie es stattdessen als Konsumenten ein.
- Jedes System führt für einen anderen Teil der Angaben: Teilen Sie die Stammdaten in Datengruppen auf, jede mit ihrem führenden System. Führendes System und Felder stehen dann nur noch in den Datengruppen.
- Eingetragen sind ein System und sein Modul: Behalten Sie nur eines von beiden.

<a id="c4v-md-003"></a>

### C4V-MD-003: Stammdaten ohne Schnittstelle

**Warnung.** C4visual meldet: „…“ nutzt die Stammdaten „…“, erhält sie aber über keine Schnittstelle.

**Was das heißt:** Bei diesen Stammdaten ist ein System eingetragen, das sie nutzt. Aber keine Schnittstelle bringt sie dorthin.

**Warum es wichtig ist:** Niemand kann sehen, wie die Daten in dieses System kommen. Gibt sie dort jemand von Hand ein, können sie veraltet oder falsch sein, ohne dass es auffällt.

**So beheben Sie es:**

- Es gibt eine Schnittstelle, aber sie nennt diese Daten nicht: Ergänzen Sie die Daten dort, und prüfen Sie ihre Richtung.
- Die Schnittstelle fehlt im Modell: Erfassen Sie sie.
- Jemand überträgt die Daten von Hand: Erfassen Sie das als manuelle Schnittstelle. Statt dieses Befunds weist dann ein anderer auf die Handarbeit hin.
- Das System nutzt die Daten gar nicht: Entfernen Sie es bei den Stammdaten aus den Konsumenten.

<a id="c4v-md-004"></a>

### C4V-MD-004: Führendes System noch nicht geprüft

**Warnung.** C4visual meldet: Das führende System „…“ für die Stammdaten „…“ ist ein lokales, noch nicht geprüftes Element (Schatten-IT).

**Was das heißt:** Als führendes System dieser Stammdaten oder einer ihrer Datengruppen ist ein Werkzeug eingetragen, das eine Abteilung selbst erfasst hat. Die IT hat es noch nicht geprüft.

**Warum es wichtig ist:** Andere verlassen sich auf diese Daten. Vielleicht sichert sie niemand, und vielleicht kennt nur eine Person das Werkzeug.

**So beheben Sie es:**

- Das Werkzeug führt die Daten wirklich: Ein Experte prüft es und übernimmt es in den Katalog.
- Es steht unter anderem Namen schon im Katalog: Ein Experte ordnet es dort zu.
- Die Daten werden in Wirklichkeit in einem anderen System gepflegt: Tragen Sie dieses als führendes System ein.
- Die Daten gehören besser in ein System der IT: Planen Sie den Umzug, und ändern Sie danach das führende System.

<a id="c4v-md-005"></a>

### C4V-MD-005: Zuständigkeit außerhalb der Datengruppen

**Fehler.** C4visual meldet: Die Stammdaten „…“ haben Datengruppen. „leading“ und „maintainedBy“ gehören dann in die Gruppen, nicht auf die Objektebene.

**Was das heißt:** Diese Stammdaten sind in Datengruppen aufgeteilt. Trotzdem steht ein führendes System (`leading`) oder eine pflegende Abteilung (`maintainedBy`) auch bei den Stammdaten als Ganzes. Beides gehört dann in die Datengruppen.

**Warum es wichtig ist:** Es ist unklar, für welche Datengruppe die Angabe gelten soll. In der Übersicht der Stammdaten zählt nur, was in den Datengruppen steht.

**So beheben Sie es:**

- Schreiben Sie die Angabe in jede Datengruppe, für die sie gilt, und entfernen Sie sie bei den Stammdaten als Ganzes. Konsumenten dürfen dort stehen bleiben.
- In den Datengruppen steht schon alles: Entfernen Sie nur die Angabe außerhalb.
- Für alle Angaben führt dasselbe System, und die Aufteilung wird nicht gebraucht: Verschieben Sie alles aus den Datengruppen zu den Stammdaten als Ganzes, und entfernen Sie dann die Gruppen. Schritte und Schnittstellen, die eine Gruppe nennen, müssen danach die Stammdaten nennen.

<a id="c4v-md-006"></a>

### C4V-MD-006: Feld außerhalb der Datengruppen

**Fehler.** C4visual meldet: Das Feld „…“ steht auf der Objektebene der Stammdaten „…“, die Datengruppen haben. Felder gehören dann in eine Gruppe, sonst hat das Feld kein führendes System.

**Was das heißt:** Diese Stammdaten sind in Datengruppen aufgeteilt, aber ein Feld steht in keiner davon.

**Warum es wichtig ist:** Das führende System steht bei der Datengruppe. Für dieses Feld weiß also niemand, in welchem System der gültige Wert steht.

**So beheben Sie es:**

- Verschieben Sie das Feld in die Datengruppe, zu der es fachlich gehört.
- Es passt in keine: Legen Sie eine weitere Datengruppe mit ihrem führenden System an.
- Für alle Felder führt dasselbe System, und die Aufteilung wird nicht gebraucht: Verschieben Sie alles aus den Datengruppen zu den Stammdaten als Ganzes, und entfernen Sie dann die Gruppen. Schritte und Schnittstellen, die eine Gruppe nennen, müssen danach die Stammdaten nennen.
- Das Feld wird nicht gebraucht: Entfernen Sie es.

<a id="c4v-md-007"></a>

### C4V-MD-007: Kreis bei Kopf und Position

**Fehler.** C4visual meldet: Zirkelbezug bei den Bewegungsdaten (partOf): … Eine Position kann nicht ihr eigener Kopf sein.

**Was das heißt:** Bewegungsdaten können zu einem Kopf gehören, wie eine Rechnungsposition zu ihrer Rechnung. Hier führt diese Zuordnung im Kreis: Die Daten gehören direkt oder über andere zu sich selbst.

**Warum es wichtig ist:** Eine Position übernimmt den Schlüssel ihres Kopfes. Im Kreis bleibt offen, was ein einzelner Datensatz ist, und darauf bauen Kennzahlen auf.

**So beheben Sie es:**

- Kopf und Position nennen sich gegenseitig: Entfernen Sie `partOf` beim Kopf. Nur die Position nennt ihren Kopf.
- Die Daten nennen sich selbst als Kopf: Nennen Sie den richtigen Kopf, oder entfernen Sie die Zeile mit `partOf`.
- Mehrere Daten bilden den Kreis: Die Meldung zeigt ihn. Suchen Sie die Zuordnung, die nicht stimmt, und berichtigen Sie sie.

<a id="c4v-md-008"></a>

### C4V-MD-008: Bewegungsdaten ohne Schlüsselfeld

**Hinweis.** C4visual meldet: Die Bewegungsdaten „…“ haben Felder, aber kein eigenes Schlüsselfeld. Die Felder, die einen Satz bestimmen, mit „key“ kennzeichnen.

**Was das heißt:** Für diese Bewegungsdaten sind Felder erfasst, aber keines ist als Schlüsselfeld gekennzeichnet. Ein Schlüsselfeld bestimmt einen Datensatz eindeutig, wie die Rechnungsnummer eine Rechnung.

**Warum es wichtig ist:** Es bleibt offen, was genau ein Datensatz ist. Wer damit Auswertungen baut, zählt leicht doppelt.

**So beheben Sie es:**

- Das passende Feld ist schon da: Kennzeichnen Sie es als Schlüsselfeld. Es können auch mehrere sein, die zusammen einen Datensatz bestimmen.
- Es fehlt noch: Ergänzen Sie es, und kennzeichnen Sie es.
- Die Daten sind Positionen eines Kopfes: Sie brauchen ein eigenes Schlüsselfeld, zum Beispiel die Positionsnummer. Der Schlüssel des Kopfes reicht nicht.
- Die Felder werden hier nicht gebraucht: Entfernen Sie sie. Ohne Felder gibt es diesen Hinweis nicht.

<a id="c4v-md-009"></a>

### C4V-MD-009: Schlüssel ohne passendes Schlüsselfeld

**Hinweis.** C4visual meldet: Der Schlüssel „…“ der Stammdaten „…“ nennt keines ihrer Schlüsselfelder. Das Feld dieses Namens mit „key“ kennzeichnen oder anlegen.

**Was das heißt:** Bei diesen Stammdaten steht, wie ihr Schlüssel heißt, zum Beispiel „Kundennummer“. Unter den erfassten Feldern gibt es aber kein Schlüsselfeld mit diesem Namen.

**Warum es wichtig ist:** Wer Daten aus zwei Systemen zusammenführt, muss wissen, welches Feld einen Datensatz bestimmt. Hier sagt das Modell zwei verschiedene Dinge oder nur die Hälfte.

**So beheben Sie es:**

- Das Feld ist erfasst, aber nicht gekennzeichnet: Kennzeichnen Sie es als Schlüsselfeld.
- Das Schlüsselfeld heißt anders: Gleichen Sie die Namen an, oder tragen Sie den Namen des Schlüssels beim Feld als anderen Namen ein.
- Das Feld fehlt: Ergänzen Sie es als Schlüsselfeld.
- Der angegebene Schlüssel stimmt nicht: Berichtigen oder entfernen Sie ihn.

<a id="c4v-md-010"></a>

### C4V-MD-010: Attribut doppelt als Feld erfasst

**Hinweis.** C4visual meldet: Der Eintrag „…“ in „attributes“ von „…“ heißt wie das Feld „…“. Das Feld beschreibt ihn schon: den Eintrag entfernen.

**Was das heißt:** Ein Eintrag in der einfachen Liste der Attribute heißt genauso wie ein Feld derselben Stammdaten. Das Feld beschreibt ihn schon. Groß- und Kleinschreibung, Leerzeichen und Satzzeichen zählen dabei nicht.

**Warum es wichtig ist:** Dasselbe steht an zwei Stellen. Wird später nur eine davon geändert, weiß niemand, welche stimmt.

**So beheben Sie es:**

- Beides meint dasselbe: Entfernen Sie den Eintrag aus der Liste der Attribute. Das Feld bleibt.
- Beides meint Verschiedenes: Geben Sie einem von beiden einen genaueren Namen.
- Das Feld wurde versehentlich angelegt: Entfernen Sie das Feld, und behalten Sie den Eintrag.

<!-- /codes -->

## IF: Schnittstellen

Eine Schnittstelle überträgt nichts, verbindet ein System mit sich selbst oder wird von Hand bedient. Die Regeln: [Spezifikation](../../reference/language-specification.md#9-interfaces) (englisch).

<!-- codes: IF, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-IF-001](#c4v-if-001) | Warnung | Schnittstelle ohne Daten |
| [C4V-IF-002](#c4v-if-002) | Hinweis | Übertragung von Hand |
| [C4V-IF-003](#c4v-if-003) | Fehler | Schnittstelle zu sich selbst |

<a id="c4v-if-001"></a>

### C4V-IF-001: Schnittstelle ohne Daten

**Warnung.** C4visual meldet: Die Schnittstelle „…“ überträgt keine Daten: Es fehlt „carries“.

**Was das heißt:** Die Schnittstelle verbindet zwei Seiten, aber es ist nicht eingetragen, welche Daten sie überträgt.

**Warum es wichtig ist:** Niemand sieht, was betroffen ist, wenn die Schnittstelle ausfällt. C4visual kann auch einen Medienbruch melden, obwohl es die Verbindung gibt.

**So beheben Sie es:**

- Tragen Sie die Stammdaten oder Bewegungsdaten ein, die übertragen werden.
- Sind die Daten noch nicht erfasst, legen Sie sie zuerst an.
- Wissen Sie es nicht, fragen Sie die Abteilung, der die Schnittstelle gehört, oder die IT.
- Gibt es die Schnittstelle nicht mehr, löschen Sie den Eintrag.

<a id="c4v-if-002"></a>

### C4V-IF-002: Übertragung von Hand

**Hinweis.** C4visual meldet: „…“ ist eine manuelle Schnittstelle: Die Daten werden von Hand übertragen. Automatisierung prüfen.

**Was das heißt:** Diese Schnittstelle ist als manuell erfasst: Jemand exportiert und importiert die Daten oder tippt sie ab.

**Warum es wichtig ist:** Das kostet jedes Mal Zeit, und dabei entstehen Fehler. Fehlt die Person, bleiben die Daten liegen.

**So beheben Sie es:**

- Prüfen Sie mit der IT, ob sich die Übertragung automatisieren lässt. Danach tragen Sie das neue Protokoll ein.
- Läuft sie längst automatisch, berichtigen Sie das Protokoll. Wird sie nur von Hand gestartet, gehört das zum Auslöser.
- Lohnt sich eine Automatisierung nicht, bleibt der Hinweis stehen. Der Eintrag ist trotzdem richtig.
- Überträgt niemand mehr diese Daten, löschen Sie den Eintrag.

<a id="c4v-if-003"></a>

### C4V-IF-003: Schnittstelle zu sich selbst

**Fehler.** C4visual meldet: Die Schnittstelle „…“ verbindet „…“ mit sich selbst. Quelle und Ziel müssen verschieden sein.

**Was das heißt:** Bei dieser Schnittstelle sind Quelle und Ziel dasselbe Element. Eine Schnittstelle verbindet aber zwei verschiedene.

**Warum es wichtig ist:** Die wirkliche Gegenseite fehlt. Wer sie ändert oder abschaltet, sieht nicht, dass diese Übertragung daran hängt.

**So beheben Sie es:**

- Eine der beiden Seiten ist falsch eingetragen: Berichtigen Sie sie.
- Die Daten gehen von einem Modul des Systems zu einem anderen: Tragen Sie die beiden Module ein.
- Zwei getrennte Installationen desselben Systems tauschen Daten aus: Erfassen Sie sie als zwei Systeme.
- Es werden keine Daten übertragen: Löschen Sie die Schnittstelle.

<!-- /codes -->

## LOC: Lokale Elemente (Schatten-IT)

Die eigenen Werkzeuge einer Abteilung warten auf die Prüfung durch einen Experten: in den Katalog übernehmen oder einem Element zuordnen, das dort schon steht. Die Regeln: [Spezifikation](../../reference/language-specification.md#14-merge-semantics) (englisch).

<!-- codes: LOC, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-LOC-001](#c4v-loc-001) | Warnung | Lokales Element, noch nicht geprüft |
| [C4V-LOC-002](#c4v-loc-002) | Warnung | Lokales Element ähnlich wie im Katalog |

<a id="c4v-loc-001"></a>

### C4V-LOC-001: Lokales Element, noch nicht geprüft

**Warnung.** C4visual meldet: „…“ ist ein lokales Element der Abteilung „…“ (Schatten-IT) und wartet auf Prüfung: in den Katalog übernehmen oder einem Katalogelement zuordnen.

**Was das heißt:** Eine Abteilung hat ein Werkzeug, eine Schnittstelle oder Daten erfasst, die nicht im Katalog der IT stehen. Man nennt das auch Schatten-IT. Es ist kein Vorwurf: Die IT hat den Eintrag nur noch nicht geprüft.

**Warum es wichtig ist:** Was die IT nicht kennt, kann sie nicht sichern, schützen oder bei einer Umstellung berücksichtigen.

**So beheben Sie es:**

- Ein Experte prüft den Eintrag. Ist er neu und wird gebraucht, übernimmt er ihn in den Katalog.
- Steht dasselbe schon im Katalog, ordnet er den Eintrag dort zu.
- Nutzt die Abteilung es nicht mehr, wird der Eintrag entfernt.
- Aus der Abteilung hilft eine kurze Beschreibung, wofür es gebraucht wird.

<a id="c4v-loc-002"></a>

### C4V-LOC-002: Lokales Element ähnlich wie im Katalog

**Warnung.** C4visual meldet: Das lokale Element „…“ ähnelt dem Katalogelement „…“. Falls beide dasselbe sind: zuordnen.

**Was das heißt:** Eine Abteilung hat etwas erfasst, das genauso oder fast so heißt wie ein Eintrag im Katalog der IT oder eine ähnliche ID hat. Vielleicht ist beides dasselbe. C4visual vergleicht nur Namen und IDs.

**Warum es wichtig ist:** Steht dasselbe zweimal im Modell, zeigt keiner der beiden Einträge, wer es wirklich nutzt.

**So beheben Sie es:**

- Beides ist dasselbe: Ein Experte ordnet den Eintrag der Abteilung dem Eintrag im Katalog zu.
- Es sind zwei verschiedene Dinge: Geben Sie dem Eintrag der Abteilung einen deutlich anderen Namen. Ein Zusatz genügt oft nicht. Bleibt der Befund, ist die ID noch zu ähnlich. Ein Experte kann sie ändern.
- Es ist etwas Eigenes und wird gebraucht: Ein Experte übernimmt es in den Katalog. Damit verschwindet auch dieser Befund.
- Die Abteilung nutzt es nicht mehr: Entfernen Sie ihren Eintrag, auch an den Schritten, die ihn noch nennen.

<!-- /codes -->

## PR: Prozesse und BPMN

Die Schritte der Prozesse, ihr BPMN-Diagramm und wie Daten entlang des Ablaufs von System zu System kommen. PR-003, der Medienbruch, ist der Befund, den Abteilungen sich zuerst ansehen. PR-010 und PR-011 betreffen Schritte, die mit `calls` einen verknüpften Prozess nennen. Die Regeln: [Spezifikation](../../reference/language-specification.md#13-processes-and-bpmn-linking) (englisch).

<!-- codes: PR, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-PR-001](#c4v-pr-001) | Fehler | Prozessdiagramm nicht gefunden |
| [C4V-PR-002](#c4v-pr-002) | Fehler | Schritt oder Lane nicht im Diagramm |
| [C4V-PR-003](#c4v-pr-003) | Warnung | Medienbruch: Daten von Hand übergeben |
| [C4V-PR-004](#c4v-pr-004) | Hinweis | Aufgaben im Diagramm noch nicht verknüpft |
| [C4V-PR-005](#c4v-pr-005) | Warnung | Daten im System nicht vorgesehen |
| [C4V-PR-006](#c4v-pr-006) | Fehler | Prozessschritt ohne Namen |
| [C4V-PR-007](#c4v-pr-007) | Fehler | Prozessdiagramm nicht lesbar |
| [C4V-PR-008](#c4v-pr-008) | Hinweis | Diagramm ohne Prozess |
| [C4V-PR-009](#c4v-pr-009) | Fehler | ID im Prozess mehrfach vergeben |
| [C4V-PR-010](#c4v-pr-010) | Warnung | Prozess als Teil seiner selbst |
| [C4V-PR-011](#c4v-pr-011) | Warnung | Schritt mit archiviertem Prozess |

<a id="c4v-pr-001"></a>

### C4V-PR-001: Prozessdiagramm nicht gefunden

**Fehler.** C4visual meldet: Die BPMN-Datei „…“ des Prozesses „…“ wurde nicht gefunden.

**Was das heißt:** Der Prozess nennt eine Datei mit seinem Diagramm, aber C4visual findet sie nicht.

**Warum es wichtig ist:** Das Diagramm fehlt. C4visual nimmt an, dass die Schritte in der Reihenfolge laufen, in der sie eingetragen sind, und kann Medienbrüche übersehen oder falsch melden.

**So beheben Sie es:**

- Prüfen Sie den Namen, auch Groß- und Kleinschreibung, und den Pfad. Er beginnt bei dem Ordner, in dem die Datei mit dem Prozess liegt.
- Die Datei liegt am falschen Ort: Sie muss auf `.bpmn` enden und im Ordner einer Abteilung liegen.
- Die Datei wurde nicht mitgeliefert oder gelöscht: Fügen Sie sie hinzu, oder zeichnen Sie das Diagramm neu.
- Der Prozess braucht kein Diagramm: Entfernen Sie die Zeile mit `bpmn`. Jeder Schritt braucht dann einen Namen.

<a id="c4v-pr-002"></a>

### C4V-PR-002: Schritt oder Lane nicht im Diagramm

**Fehler.** C4visual meldet: Im Prozess „…“ verweist ein Schritt oder eine Lane auf „…“, diese ID gibt es in „…“ aber nicht.

**Was das heißt:** Zu einem Schritt oder einer Lane dieses Prozesses sind Angaben erfasst, aber im Diagramm gibt es dazu kein passendes Element mit dieser ID. Eine Lane ist die Bahn im Diagramm, die zeigt, wer etwas tut.

**Warum es wichtig ist:** Die Angaben, zum Beispiel System und Daten, gehören zu nichts, was gezeichnet ist. Wer das Diagramm liest, findet sie dort nicht.

**So beheben Sie es:**

- Das Element wurde neu gezeichnet oder das Diagramm ersetzt: Verknüpfen Sie die Angaben mit dem neuen Element.
- Dem Prozess ist das falsche Diagramm zugeordnet: Ordnen Sie das richtige zu.
- Das Element gibt es im Ablauf nicht mehr: Entfernen Sie die Angaben dazu.
- Es fehlt im Diagramm: Zeichnen Sie es, und verknüpfen Sie die Angaben damit.
- Die ID gehört zu etwas anderem, etwa zu einem Pfeil: Ein Schritt braucht eine Aufgabe, ein Ereignis, eine Verzweigung oder einen Teilprozess. Eine Lane braucht eine Lane oder einen Pool.

<a id="c4v-pr-003"></a>

### C4V-PR-003: Medienbruch: Daten von Hand übergeben

**Warnung.** C4visual meldet: Medienbruch im Prozess „…“: „…“ geht von „…“ (Schritt „…“) an „…“ (Schritt „…“), aber keine Schnittstelle überträgt die Daten. Sie werden von Hand übergeben.

**Was das heißt:** In diesem Prozess entstehen Daten in einem System, und ein anderer Schritt braucht sie in einem anderen System. Das Modell kennt keine automatische Schnittstelle, die sie dorthin bringt. Also überträgt sie jemand von Hand.

**Warum es wichtig ist:** Abtippen kostet Zeit, und dabei entstehen Fehler. Danach können in beiden Systemen verschiedene Angaben stehen.

**So beheben Sie es:**

- Es gibt eine automatische Schnittstelle: Erfassen Sie sie, oder ergänzen Sie dort diese Daten.
- Die Daten werden wirklich von Hand übertragen: Erfassen Sie das als manuelle Schnittstelle. Der Befund bleibt und nennt sie, bis es eine automatische gibt.
- An einem der Schritte steht das falsche System oder stehen die falschen Daten: Berichtigen Sie den Schritt.
- Der Ablauf im Diagramm stimmt nicht: Berichtigen Sie das Diagramm.

<a id="c4v-pr-004"></a>

### C4V-PR-004: Aufgaben im Diagramm noch nicht verknüpft

**Hinweis.** C4visual meldet: Im Prozess „…“ sind nicht alle BPMN-Aufgaben einem Schritt zugeordnet (ohne Zuordnung: … von …).

**Was das heißt:** Im Diagramm dieses Prozesses stehen Aufgaben, zu denen noch nicht erfasst ist, in welchem System sie erledigt werden und welche Daten sie brauchen.

**Warum es wichtig ist:** Diese Aufgaben fehlen in den Auswertungen. Einen Medienbruch kann C4visual dort nicht finden.

**So beheben Sie es:**

- Verknüpfen Sie die Aufgabe, und geben Sie System und Daten an.
- Wird sie ohne System erledigt, geben Sie an, dass sie von Hand geschieht.
- Gibt es die Aufgabe nicht mehr, nehmen Sie sie aus dem Diagramm.

<a id="c4v-pr-005"></a>

### C4V-PR-005: Daten im System nicht vorgesehen

**Warnung.** C4visual meldet: Im Prozess „…“ liest der Schritt „…“ die Daten „…“ in „…“, obwohl dieses System dafür weder führend noch als Nutzer eingetragen ist.

**Was das heißt:** Ein Schritt liest Daten in einem System. Das Modell sagt aber nicht, wie die Daten dorthin kommen: Das System führt sie nicht, ist nicht als Empfänger bekannt, und kein Schritt davor hat sie in einem System erzeugt.

**Warum es wichtig ist:** Vielleicht arbeitet jemand mit einer Kopie, von der die IT nichts weiß und die veraltet sein kann.

**So beheben Sie es:**

- Das System nutzt diese Stammdaten wirklich: Lassen Sie es dort als Konsumenten eintragen. Eine Schnittstelle allein genügt nicht. Fehlt sie, meldet C4visual das danach.
- Es sind Bewegungsdaten: Entstehen sie in diesem System, tragen Sie es bei den Daten als Ursprung ein. Kommen sie aus einem anderen, erfassen Sie die Schnittstelle, die sie hierher bringt.
- Ein Schritt davor erzeugt die Daten: Ergänzen Sie das dort, mit seinem System, und prüfen Sie den Ablauf. Ein Schritt ohne System zählt nicht.
- Am Schritt steht das falsche System oder stehen die falschen Daten: Berichtigen Sie den Schritt.

<a id="c4v-pr-006"></a>

### C4V-PR-006: Prozessschritt ohne Namen

**Fehler.** C4visual meldet: Der Prozess „…“ hat keine BPMN-Datei, daher braucht der Schritt „…“ einen Namen.

**Was das heißt:** Dieser Prozess hat kein Diagramm, und einer seiner Schritte hat keinen Namen. Nur mit einem Diagramm können die Namen von dort kommen.

**Warum es wichtig ist:** Wer den Prozess liest, erfährt nicht, was in diesem Schritt geschieht.

**So beheben Sie es:**

- Geben Sie dem Schritt einen kurzen Namen, der sagt, was getan wird, zum Beispiel „Bestellung anlegen“.
- Es gibt ein Diagramm zu diesem Prozess: Ordnen Sie es dem Prozess zu, und verknüpfen Sie jeden Schritt mit seinem Element im Diagramm. Dann kommen die Namen von dort.
- Der Schritt wird nicht gebraucht: Entfernen Sie ihn.

<a id="c4v-pr-007"></a>

### C4V-PR-007: Prozessdiagramm nicht lesbar

**Fehler.** C4visual meldet: Die BPMN-Datei „…“ des Prozesses „…“ lässt sich nicht lesen: … Bis sie korrigiert ist, gilt die Reihenfolge der Schritte im Prozess.

**Was das heißt:** Die Datei mit dem Diagramm dieses Prozesses ist da, aber C4visual kann sie nicht lesen. Den Grund nennt die Meldung.

**Warum es wichtig ist:** Das Diagramm fehlt. C4visual nimmt an, dass die Schritte in der Reihenfolge laufen, in der sie eingetragen sind, und kann Medienbrüche übersehen oder falsch melden.

**So beheben Sie es:**

- Die Datei ist leer, abgeschnitten oder beschädigt: Speichern Sie sie im Zeichenprogramm neu, oder nehmen Sie eine frühere Version.
- Sie ist kein BPMN 2.0: Wählen Sie im Zeichenprogramm beim Export dieses Format.
- Sie enthält etwas, das C4visual nicht lesen kann, zum Beispiel eine Element-ID mit Umlauten: Ändern Sie diese Stelle im Zeichenprogramm. Nennt ein Schritt die geänderte ID, passen Sie ihn an.
- Nichts davon hilft: Zeichnen Sie das Diagramm in C4visual neu.
- Der Prozess braucht kein Diagramm: Entfernen Sie es beim Prozess, und löschen Sie die Datei. Jeder Schritt braucht dann einen Namen.

<a id="c4v-pr-008"></a>

### C4V-PR-008: Diagramm ohne Prozess

**Hinweis.** C4visual meldet: Die BPMN-Datei „…“ wird von keinem Prozess genannt und daher nicht ausgewertet. Einem Prozess zuordnen („bpmn“) oder löschen.

**Was das heißt:** Im Ordner einer Abteilung liegt eine Datei mit einem Prozessdiagramm, aber kein Prozess nennt sie. C4visual liest sie deshalb nicht.

**Warum es wichtig ist:** Den gezeichneten Ablauf sieht niemand, und seine Lücken bleiben unbemerkt.

**So beheben Sie es:**

- Es ist das Diagramm eines erfassten Prozesses: Ordnen Sie es ihm zu. Nennt der Prozess eine andere Datei, prüfen Sie, welche die richtige ist.
- Der Prozess ist noch nicht erfasst: Legen Sie ihn mit diesem Diagramm an.
- Das Diagramm wurde ersetzt oder wird nicht mehr gebraucht: Löschen Sie die Datei.

<a id="c4v-pr-009"></a>

### C4V-PR-009: ID im Prozess mehrfach vergeben

**Fehler.** C4visual meldet: Der Prozess „…“ enthält „… …“ mehrfach. Jeder Schritt und jede Lane braucht im Prozess eine eigene ID; diesen Eintrag entfernen oder ihm eine andere ID geben.

**Was das heißt:** Zwei Schritte oder zwei Lanes dieses Prozesses haben dieselbe ID. Jeder Schritt und jede Lane braucht im Prozess eine eigene.

**Warum es wichtig ist:** Kommentare, Links und Befunde finden einen Schritt über seine ID. Ist sie doppelt, landen sie womöglich beim falschen.

**So beheben Sie es:**

- Der Eintrag ist versehentlich doppelt: Übernehmen Sie in den ersten, was nur im zweiten steht, und entfernen Sie den zweiten.
- Es sind zwei verschiedene Schritte oder Lanes: Geben Sie einem davon eine eigene ID. Hat der Prozess ein Diagramm, nehmen Sie die ID von dort.

<a id="c4v-pr-010"></a>

### C4V-PR-010: Prozess als Teil seiner selbst

**Warnung.** C4visual meldet: Der Prozess „…“ ruft sich über seine Schritte selbst auf: … Ein Prozess kann nicht Teil seines eigenen Schritts sein. Einen der Aufrufe („calls“) entfernen; startet der Prozess danach erneut, „triggers“ verwenden.

**Was das heißt:** Ein Schritt kann auf einen anderen Prozess verweisen, der ihn genau beschreibt. Hier führen diese Verweise im Kreis zurück: Der Prozess beschreibt damit einen Schritt von sich selbst, direkt oder über andere Prozesse.

**Warum es wichtig ist:** Wer nachlesen will, wie der Schritt abläuft, wird im Kreis geschickt und findet die Antwort nirgends.

**So beheben Sie es:**

- Ein Schritt nennt den falschen Prozess: Verknüpfen Sie ihn mit dem richtigen, oder entfernen Sie die Verknüpfung.
- Der andere Prozess läuft nicht innerhalb des Schritts, sondern startet danach: Entfernen Sie die Verknüpfung, und tragen Sie ihn als Nachfolger ein.
- Mehrere Abteilungen sind beteiligt: Die Meldung zeigt den Kreis. Klären Sie gemeinsam, welcher Prozess den Schritt wirklich beschreibt. Meist genügt es, eine Verknüpfung zu entfernen. Bleibt der Befund, gibt es noch einen Kreis oder einen zweiten Schritt mit derselben Verknüpfung.

<a id="c4v-pr-011"></a>

### C4V-PR-011: Schritt mit archiviertem Prozess

**Warnung.** C4visual meldet: Ein Schritt des Prozesses „…“ ruft den archivierten Prozess „…“ auf. Ein archivierter Prozess läuft nicht mehr, der Schritt ist damit nirgends beschrieben. Den Schritt mit einem anderen Prozess verknüpfen, die Verknüpfung entfernen oder „…“ wiederherstellen.

**Was das heißt:** Ein Schritt verweist auf einen anderen Prozess, der ihn genau beschreibt. Dieser andere Prozess ist archiviert, wird also nicht mehr ausgeführt. Verweisen mehrere Schritte auf ihn, steht der Befund nur beim ersten.

**Warum es wichtig ist:** Für den Schritt gibt es keine gültige Beschreibung mehr. Wer danach arbeitet, folgt einem alten Ablauf.

**So beheben Sie es:**

- Ein anderer Prozess hat ihn abgelöst: Verknüpfen Sie den Schritt mit diesem.
- Der Schritt wird jetzt anders erledigt: Entfernen Sie die Verknüpfung, und beschreiben Sie den Schritt selbst mit System und Daten.
- Den Schritt gibt es nicht mehr: Entfernen Sie ihn.
- Der andere Prozess läuft doch noch: Stellen Sie ihn wieder her.

<!-- /codes -->

## CAP: Fähigkeiten

Eine Fähigkeit, die kein System trägt. Die Regeln: [Spezifikation](../../reference/language-specification.md#10-capabilities) (englisch).

<!-- codes: CAP, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-CAP-001](#c4v-cap-001) | Hinweis | Fähigkeit ohne unterstützendes System |

<a id="c4v-cap-001"></a>

### C4V-CAP-001: Fähigkeit ohne unterstützendes System

**Hinweis.** C4visual meldet: Die Fähigkeit „…“ wird von keinem System und keinem Modul unterstützt (Lücke).

**Was das heißt:** Zu dieser Fähigkeit ist kein System und kein Modul eingetragen, das sie unterstützt. Geprüft werden nur Fähigkeiten, unter denen keine weiteren mehr stehen.

**Warum es wichtig ist:** Entweder wird diese Arbeit ohne System erledigt, oder es fehlt eine Angabe. In beiden Fällen zeigt die Fähigkeitenlandkarte hier eine Lücke, und Entscheidungen stützen sich darauf.

**So beheben Sie es:**

- Es gibt ein System oder Modul dafür: Tragen Sie die Fähigkeit dort ein. Dass ein Prozess sie nennt, genügt nicht.
- Das System ist nur bei der übergeordneten Fähigkeit eingetragen: Tragen Sie im System auch diese ein.
- Die Abteilung nutzt dafür ein eigenes Werkzeug: Erfassen Sie es als lokales System, und tragen Sie die Fähigkeit dort ein. Bis die IT es geprüft hat, erscheint dafür eine Warnung.
- Es gibt wirklich kein System: Der Hinweis bleibt stehen und zeigt die Lücke.
- Das Unternehmen braucht die Fähigkeit nicht, oder sie steht unter anderem Namen schon da: Entfernen Sie den Eintrag, auch bei den Prozessen, die ihn nennen.

<!-- /codes -->

## DOC: Dokumente

Arbeitsanweisungen, Testfälle und Systemanleitungen und die `.md`-Dateien mit ihren Texten. Nur C4V-DOC-001 ist ein Fehler. Die Regeln: [Spezifikation](../../reference/language-specification.md#documents-spec-16) (englisch).

C4V-DOC-006 zeigt, welche Prozesse der Wertströme keine Arbeitsanweisung haben. Eine Abteilung bekommt den Befund,
sobald sie eine eigene Arbeitsanweisung hat, als Text oder als Link. Ein Admin kann stattdessen „Immer“ oder „Nie“
wählen, für das ganze Unternehmen oder für eine Abteilung
([Warnungen bei fehlenden Arbeitsanweisungen](../operate/customization.md#warnungen-bei-fehlenden-arbeitsanweisungen)).
Die Seite eines Prozesses sagt es in jedem Fall.

<!-- codes: DOC, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-DOC-001](#c4v-doc-001) | Fehler | Dokument ohne gültigen Text |
| [C4V-DOC-002](#c4v-doc-002) | Hinweis | Textdatei ohne Dokument |
| [C4V-DOC-003](#c4v-doc-003) | Warnung | Dokument zu archiviertem Prozess |
| [C4V-DOC-004](#c4v-doc-004) | Warnung | Dokument zu unbekanntem Schritt |
| [C4V-DOC-005](#c4v-doc-005) | Warnung | Textdatei nicht lesbar |
| [C4V-DOC-006](#c4v-doc-006) | Warnung | Prozess ohne Arbeitsanweisung |

<a id="c4v-doc-001"></a>

### C4V-DOC-001: Dokument ohne gültigen Text

**Fehler.** C4visual meldet: Das Dokument „…“ hat keinen gültigen Text: …

**Was das heißt:** Das Dokument ist eingetragen, aber C4visual weiß nicht, wo sein Text steht. Den Grund nennt die Meldung.

**Warum es wichtig ist:** Wer die Anleitung braucht, findet sie womöglich nicht.

**So beheben Sie es:**

- Die Datei gibt es nicht: Prüfen Sie den Namen, auch Groß- und Kleinschreibung, oder legen Sie die Datei an.
- Die Datei liegt am falschen Ort: Sie muss auf `.md` enden und im Ordner der eigenen Abteilung liegen, bei einem Dokument des Katalogs im Ordner `catalog`.
- Es ist weder eine Datei noch eine Adresse genannt: Ergänzen Sie `file` für einen Text in C4visual oder `url` für einen Text in einem anderen System.
- Beides ist genannt: Entfernen Sie eines davon.
- Das Dokument wird nicht mehr gebraucht: Löschen Sie den Eintrag.

<a id="c4v-doc-002"></a>

### C4V-DOC-002: Textdatei ohne Dokument

**Hinweis.** C4visual meldet: Kein Dokument nennt die Datei „…“, darum findet sie in der App niemand. Legen Sie ein „document“ an, das sie mit „file“ nennt, oder löschen Sie die Datei.

**Was das heißt:** In einem Ordner einer Abteilung oder des Katalogs liegt eine Textdatei mit der Endung `.md`. Kein Dokument nennt sie.

**Warum es wichtig ist:** In der App findet diesen Text niemand, auch wenn eine wichtige Anleitung darin steht.

**So beheben Sie es:**

- Der Text wird gebraucht: Legen Sie in derselben Abteilung ein Dokument an, das die Datei mit `file` nennt. Liegt die Datei im Katalog, gehört auch das Dokument dorthin.
- Ein Dokument nennt noch eine andere, ältere Datei: Ändern Sie dort den Namen der Datei.
- Der Text ist veraltet oder doppelt: Löschen Sie die Datei.
- Der Text soll gar nicht in C4visual erscheinen: Legen Sie die Datei außerhalb der Ordner `departments` und `catalog` ab.

<a id="c4v-doc-003"></a>

### C4V-DOC-003: Dokument zu archiviertem Prozess

**Warnung.** C4visual meldet: Das Dokument „…“ beschreibt den archivierten Prozess „…“. Ordnen Sie es dem Prozess zu, der ihn ablöst, oder löschen Sie es, wenn es niemand mehr braucht.

**Was das heißt:** Das Dokument beschreibt einen Prozess oder einen Schritt eines Prozesses, der archiviert ist. Die Abteilung führt ihn also nicht mehr aus.

**Warum es wichtig ist:** Jemand könnte nach einer Anleitung arbeiten, die nicht mehr gilt. Und beim neuen Prozess fehlt sie vielleicht.

**So beheben Sie es:**

- Ein anderer Prozess hat ihn abgelöst: Ordnen Sie das Dokument diesem statt dem archivierten zu, und prüfen Sie, ob der Text noch stimmt.
- Das Dokument gehört auch zu Prozessen, die noch laufen: Entfernen Sie nur die Zuordnung zum archivierten.
- Niemand braucht das Dokument mehr: Löschen Sie es.
- Der Prozess läuft doch noch: Stellen Sie ihn wieder her.

<a id="c4v-doc-004"></a>

### C4V-DOC-004: Dokument zu unbekanntem Schritt

**Warnung.** C4visual meldet: Das Dokument „…“ beschreibt den Schritt „…“ des Prozesses „…“, aber der Prozess hat keinen solchen Schritt. Ordnen Sie es dem richtigen Schritt oder dem ganzen Prozess zu.

**Was das heißt:** Das Dokument beschreibt einen Schritt, den der Prozess nicht hat. Er steht weder bei den erfassten Schritten noch als Aufgabe im Diagramm.

**Warum es wichtig ist:** Wer den Prozess liest, findet die Anleitung nicht bei dem Schritt, für den sie gedacht ist.

**So beheben Sie es:**

- Der Schritt wurde gelöscht oder neu gezeichnet: Ordnen Sie das Dokument dem Schritt zu, der ihn ersetzt.
- Der Text gilt für den ganzen Prozess: Ordnen Sie ihn dem Prozess zu.
- Das Dokument gilt noch für andere Schritte: Entfernen Sie nur die Zuordnung zu diesem.
- Gemeint ist ein Ereignis, eine Verzweigung oder ein aufgeklappter Teilprozess im Diagramm: Erfassen Sie dieses Element zuerst als Schritt, denn von selbst zählen nur Aufgaben.
- Den Schritt gibt es nicht mehr, und niemand braucht den Text: Löschen Sie das Dokument.

<a id="c4v-doc-005"></a>

### C4V-DOC-005: Textdatei nicht lesbar

**Warnung.** C4visual meldet: Der Text in „…“ lässt sich nicht lesen: … Alles andere wird wie gewohnt gelesen.

**Was das heißt:** C4visual kann eine Textdatei mit der Endung `.md` nicht lesen, oder ihr Name ist nicht erlaubt. Den Grund nennt die Meldung. Alle anderen Dateien werden wie gewohnt gelesen.

**Warum es wichtig ist:** Lässt sich die Datei eines Dokuments nicht lesen, fehlt der Text denen, die danach arbeiten. Ein nicht erlaubter Name kann auf anderen Rechnern Probleme machen.

**So beheben Sie es:**

- Die Datei ist nicht als UTF-8 gespeichert: Öffnen Sie sie in einem Texteditor, und speichern Sie sie mit der Zeichencodierung UTF-8. Ein umbenanntes Word-Dokument ist keine Textdatei.
- Die Datei ist zu groß: Teilen Sie den Text auf mehrere Dokumente auf.
- Der Name ist nicht erlaubt: Benennen Sie die Datei um, und ändern Sie den Namen auch beim Dokument. Zwei Namen dürfen sich nicht nur in Groß- und Kleinschreibung unterscheiden.
- Niemand braucht den Text: Löschen Sie die Datei und auch das Dokument, das sie nennt.

<a id="c4v-doc-006"></a>

### C4V-DOC-006: Prozess ohne Arbeitsanweisung

**Warnung.** C4visual meldet: Der Prozess „…“ auf dem Abschnitt „…“ hat keine Arbeitsanweisung, weder für den ganzen Prozess noch für einen seiner Schritte. Schreiben Sie eine, oder verlinken Sie sie mit „url“, wenn sie in einem anderen System liegt.

**Was das heißt:** Dieser Prozess liegt auf einem Wertstrom, aber weder für ihn noch für einen seiner Schritte gibt es eine Arbeitsanweisung. Normalerweise warnt C4visual erst, wenn die Abteilung schon eine eigene Arbeitsanweisung hat. Ein Admin kann das ändern.

**Warum es wichtig ist:** Wer für jemanden einspringt oder neu dazukommt, findet in C4visual nicht, wie die Arbeit gemacht wird.

**So beheben Sie es:**

- Es gibt noch keine: Schreiben Sie eine für den ganzen Prozess oder für einen seiner Schritte.
- Sie liegt in einem anderen System: Legen Sie ein Dokument mit einem Link dorthin an.
- Sie steht schon in C4visual: Ordnen Sie sie diesem Prozess zu, und prüfen Sie ihre Art. Ein Testfall zählt nicht.
- Ein anderer Prozess beschreibt einen Schritt und hat eine Anweisung: Verknüpfen Sie den Schritt mit ihm.
- Die Abteilung braucht keine Arbeitsanweisungen: Ein Admin kann die Warnung für sie abschalten.

<!-- /codes -->

Der Grund bei C4V-DOC-001: Die Datei gibt es nicht; sie ist keine `.md`-Datei im Ordner des eigenen Bereichs;
das Dokument nennt weder `file` noch `url`; oder es nennt beides. Der Grund bei C4V-DOC-005: Die Datei ist nicht
als UTF-8 gespeichert oder lässt sich nicht öffnen; sie ist größer als 1 MB; oder ihr Name ist nicht erlaubt.

## OT: Shopfloor (OT)

Anlagen der Fertigung, die ohne die Betriebsebene dazwischen an die Geschäftssysteme angebunden sind. Die Regeln: [Spezifikation](../../reference/language-specification.md#11-shop-floor-ot) (englisch).

<!-- codes: OT, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-OT-001](#c4v-ot-001) | Warnung | Fertigung umgeht die Zonengrenze |

<a id="c4v-ot-001"></a>

### C4V-OT-001: Fertigung umgeht die Zonengrenze

**Warnung.** C4visual meldet: Die Schnittstelle „…“ verbindet „…“ (Ebene …) direkt mit „…“ (Ebene 4) und umgeht so Ebene 3 und die Zonengrenze.

**Was das heißt:** Eine Schnittstelle verbindet etwas aus der Fertigung, zum Beispiel eine Maschine, eine Steuerung oder ein Terminal, direkt mit einem Geschäftssystem wie dem ERP. Dazwischen steht kein System der Ebene 3, zum Beispiel ein MES.

**Warum es wichtig ist:** Das Netz der Fertigung soll vom Büronetz getrennt sein. Über eine direkte Verbindung kann eine Störung oder ein Angriff leichter von der einen Seite auf die andere kommen.

**So beheben Sie es:**

- Führen Sie die Verbindung über ein System der Ebene 3.
- Gibt es dieses System schon dazwischen, tragen Sie es an der Schnittstelle ein, und prüfen Sie seine Ebene. Ohne Angabe gelten nur MES und WMS als Ebene 3.
- Ist bei der Anlage oder dem System eine falsche Ebene eingetragen, berichtigen Sie sie.
- Ist die direkte Verbindung so gewollt, bleibt die Warnung stehen.

<!-- /codes -->

## KPI: Kennzahlen und Berichte

Kennzahlen (`measure`) und Berichte (`report`): ihre Definitionen, ihre Verbindung zu den Daten und ob das Werkzeug eines Berichts die Daten bekommt, die er zeigt. Die Regeln: [Spezifikation](../../reference/language-specification.md#measures-spec-11) (englisch).

<!-- codes: KPI, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-KPI-001](#c4v-kpi-001) | Warnung | Kennzahl ohne Definition |
| [C4V-KPI-002](#c4v-kpi-002) | Hinweis | Kennzahl noch ohne Daten |
| [C4V-KPI-003](#c4v-kpi-003) | Fehler | Berechnung ohne Zahlenfeld |
| [C4V-KPI-004](#c4v-kpi-004) | Warnung | Feld außerhalb der Kennzahldaten |
| [C4V-KPI-005](#c4v-kpi-005) | Fehler | Zirkelbezug in Formeln |
| [C4V-KPI-006](#c4v-kpi-006) | Warnung | Stichtagswerte ohne Regel über die Zeit |
| [C4V-KPI-007](#c4v-kpi-007) | Warnung | Unklar, welches Datum gilt |
| [C4V-KPI-008](#c4v-kpi-008) | Warnung | Kennzahlname in zwei Abteilungen |
| [C4V-KPI-009](#c4v-kpi-009) | Warnung | Verschiedene Einheiten zusammengezählt |
| [C4V-KPI-010](#c4v-kpi-010) | Hinweis | Bericht außerhalb des IT-Katalogs |
| [C4V-KPI-011](#c4v-kpi-011) | Warnung | Stammdaten fehlen im erzeugenden System |
| [C4V-KPI-012](#c4v-kpi-012) | Warnung | Datenweg zum Bericht nicht erfasst |
| [C4V-KPI-013](#c4v-kpi-013) | Warnung | Filterwert, den es nicht gibt |
| [C4V-KPI-014](#c4v-kpi-014) | Fehler | Kennzahl mit Formel und eigenen Daten |
| [C4V-KPI-015](#c4v-kpi-015) | Warnung | Filter auf ein ungeeignetes Feld |

<a id="c4v-kpi-001"></a>

### C4V-KPI-001: Kennzahl ohne Definition

**Warnung.** C4visual meldet: Die Kennzahl „…“ hat keine Definition: Es fehlt „description“. Ohne vereinbarte Definition versteht jeder etwas anderes darunter.

**Was das heißt:** Zu dieser Kennzahl ist nicht beschrieben, was sie misst.

**Warum es wichtig ist:** Jeder versteht dann etwas anderes darunter, zum Beispiel Umsatz mit oder ohne Gutschriften. In Besprechungen stehen sich zwei Zahlen gegenüber, die beide „richtig“ sind.

**So beheben Sie es:**

- Beschreiben Sie in ein bis zwei Sätzen, was gezählt wird und was nicht.
- Ist die Definition noch nicht abgestimmt, klären Sie sie mit den Abteilungen, die mit der Zahl arbeiten. Bis dahin bleibt die Warnung zu Recht stehen.
- Nutzt niemand die Kennzahl mehr, entfernen Sie sie.

<a id="c4v-kpi-002"></a>

### C4V-KPI-002: Kennzahl noch ohne Daten

**Hinweis.** C4visual meldet: Die Kennzahl „…“ ist noch mit keinen Daten verknüpft: Kein „from“ nennt das Feld oder die Daten, aus denen sie berechnet wird, und keine „formula“ die Kennzahlen, aus denen sie berechnet wird.

**Was das heißt:** Bei dieser Kennzahl steht nicht, aus welchen Daten oder aus welchen anderen Kennzahlen sie berechnet wird. Das ist erlaubt: Sie dürfen eine Kennzahl erfassen, bevor ihre Daten beschrieben sind.

**Warum es wichtig ist:** Auf die Frage, woher die Zahl kommt, hat C4visual keine Antwort. Ändert sich ein System, sieht niemand, dass die Kennzahl betroffen sein kann.

**So beheben Sie es:**

- Nennen Sie mit `from` das Feld oder die Daten, aus denen sie berechnet wird.
- Wird sie aus anderen Kennzahlen berechnet, geben Sie mit `formula` die Formel an.
- Sind die Daten noch nicht beschrieben, erfassen Sie zuerst diese. So lange kann der Hinweis stehen bleiben.

<a id="c4v-kpi-003"></a>

### C4V-KPI-003: Berechnung ohne Zahlenfeld

**Fehler.** C4visual meldet: Die Kennzahl „…“ berechnet „…“ über „…“, das weder Zahl noch Betrag noch Menge ist. Dem Feld einen numerischen „type“ geben, ein numerisches Feld aggregieren oder mit „count“ oder „distinct“ zählen.

**Was das heißt:** Die Kennzahl bildet eine Summe, einen Durchschnitt, einen kleinsten oder einen größten Wert. Was sie dafür nennt, ist aber keine Zahl, kein Betrag und keine Menge, oder es sind ganze Datensätze statt eines Felds.

**Warum es wichtig ist:** Diese Zahl lässt sich nicht berechnen. Wer den Bericht baut, muss raten, was gemeint ist.

**So beheben Sie es:**

- Nennen Sie bei `from` das Feld mit dem Wert, zum Beispiel den Nettobetrag statt der ganzen Rechnung.
- Wollen Sie zählen, nehmen Sie `count` für die Anzahl der Datensätze oder `distinct` für die Anzahl verschiedener Werte.
- Enthält das Feld doch Zahlen, berichtigen Sie seinen Typ: `number`, `amount` oder `quantity`.

<a id="c4v-kpi-004"></a>

### C4V-KPI-004: Feld außerhalb der Kennzahldaten

**Warnung.** C4visual meldet: Der Pfad „…“ der Kennzahl „…“ zu „…“ beginnt bei „…“, nicht bei ihren Daten „…“ oder deren Kopf, und nennt so kein Feld der Datensätze, die die Kennzahl aggregiert. Den Pfad bei einem Feld von „…“ beginnen und dessen Bezügen mit „-&gt;“ folgen.

**Was das heißt:** Die Kennzahl nennt für Zeit, Aufgliederung, Filter oder Einheit ein Feld. Der Weg dorthin beginnt aber nicht bei den Daten, aus denen sie berechnet wird, und auch nicht bei deren Kopf, zum Beispiel der Rechnung zu einer Rechnungsposition.

**Warum es wichtig ist:** Es ist nicht zu erkennen, welcher Datensatz der Kennzahl zu welchem Wert gehört. Eine Auswertung danach wäre geraten.

**So beheben Sie es:**

- Beginnen Sie den Pfad bei den Daten der Kennzahl, und folgen Sie von dort den Verweisen mit `->`, zum Beispiel von der Rechnung zum Kunden und zu dessen Kundengruppe.
- Nennt `from` die falschen Daten, berichtigen Sie es dort.
- Gehören die Daten als Positionen zu einem Kopf, und ist das nicht erfasst, ergänzen Sie bei ihnen `partOf`.
- Wird die Angabe nicht gebraucht, entfernen Sie sie.

<a id="c4v-kpi-005"></a>

### C4V-KPI-005: Zirkelbezug in Formeln

**Fehler.** C4visual meldet: Zirkelbezug in den Formeln der Kennzahlen: … Eine Kennzahl kann nicht aus sich selbst berechnet werden.

**Was das heißt:** Die Formel dieser Kennzahl führt wieder zu ihr selbst zurück, direkt oder über die Formeln anderer Kennzahlen. Die Meldung zeigt den Kreis.

**Warum es wichtig ist:** Keine Kennzahl in diesem Kreis lässt sich berechnen, denn jede wartet auf eine andere.

**So beheben Sie es:**

- Gehen Sie den Kreis in der Meldung durch, und berichtigen Sie die Formel, die die falsche Kennzahl nennt. Damit verschwindet der Fehler auch bei den anderen in diesem Kreis, sofern sie nicht noch in einem weiteren stehen.
- Wird eine der Kennzahlen in Wirklichkeit direkt aus Daten berechnet, entfernen Sie ihre Formel, und nennen Sie die Daten mit `from`.
- Ist mit demselben Namen etwas anderes gemeint, zum Beispiel der Wert des Vorjahrs, erfassen Sie dafür eine eigene Kennzahl.

<a id="c4v-kpi-006"></a>

### C4V-KPI-006: Stichtagswerte ohne Regel über die Zeit

**Warnung.** C4visual meldet: Die Kennzahl „…“ wird aus den Stichtagsdaten „…“ berechnet, nennt aber kein „overTime“. Stichtagswerte werden nie über die Zeit summiert: Mit „overTime last“ (oder „first“, „average“) festlegen, welchen Wert ein Quartal oder ein Jahr zeigt.

**Was das heißt:** Die Kennzahl beruht auf Stichtagsdaten, also auf einem Stand wie dem Lagerbestand am Monatsende. Es fehlt die Angabe, welcher Wert für ein Quartal oder ein Jahr gilt.

**Warum es wichtig ist:** Zählt ein Bericht drei Monatsbestände zusammen, zeigt er für das Quartal etwa das Dreifache des wirklichen Bestands.

**So beheben Sie es:**

- Soll der letzte Stand gelten, wie meist bei Beständen, ergänzen Sie `overTime last`.
- Soll der erste Stand oder der Durchschnitt gelten, nehmen Sie `overTime first` oder `overTime average`.
- Sind es gar keine Stichtagsdaten, sondern einzelne Vorgänge wie Rechnungen, entfernen Sie bei den Daten die Angabe `snapshot periodic`.

<a id="c4v-kpi-007"></a>

### C4V-KPI-007: Unklar, welches Datum gilt

**Warnung.** C4visual meldet: Die Kennzahl „…“ nennt keine „time“, und ihre Daten „…“ haben … Datumsfelder statt genau eines. Unklar ist, nach welchem Datum die Kennzahl je Monat oder Jahr ausgewiesen wird. Das Datumsfeld mit „time“ nennen.

**Was das heißt:** Die Kennzahl nennt kein Datum, nach dem sie ausgewertet wird. C4visual nimmt sonst das einzige Datumsfeld ihrer Daten, aber hier gibt es keines oder mehrere.

**Warum es wichtig ist:** Umsatz nach Rechnungsdatum und Umsatz nach Lieferdatum ergeben für denselben Monat verschiedene Zahlen.

**So beheben Sie es:**

- Nennen Sie das Datum mit `time`.
- Steht das Datum beim Kopf, zum Beispiel an der Rechnung und nicht an der Position, nennen Sie das Feld des Kopfs. Von selbst nimmt C4visual es nicht.
- Gibt es das Datumsfeld schon, aber ohne passenden Typ, geben Sie ihm den Typ `date` oder `datetime`.
- Fehlt das Datum in den Daten ganz, erfassen Sie es dort als Feld mit dem Typ `date`, und nennen Sie es bei der Kennzahl mit `time`.

<a id="c4v-kpi-008"></a>

### C4V-KPI-008: Kennzahlname in zwei Abteilungen

**Warnung.** C4visual meldet: Die Kennzahlen „…“ und „…“ (Abteilung „…“) heißen beide „…“. Eine gemeinsame Definition vereinbaren oder die Namen unterscheiden.

**Was das heißt:** Zwei Abteilungen haben je eine Kennzahl mit demselben Namen. Auch die anderen Namen einer Kennzahl zählen, und Groß- und Kleinschreibung, Leerzeichen und Satzzeichen spielen keine Rolle.

**Warum es wichtig ist:** Zwei Berichte zeigen „Umsatz“ und nennen verschiedene Zahlen. Niemand sieht am Namen, dass Verschiedenes gemeint ist.

**So beheben Sie es:**

- Meinen beide dasselbe, einigen Sie sich auf eine Definition. Behalten Sie eine Kennzahl, stellen Sie Berichte und Formeln auf sie um, und entfernen Sie dann die andere. Berichte können die Kennzahl jeder Abteilung zeigen.
- Meinen sie Verschiedenes, geben Sie ihnen Namen, die den Unterschied zeigen, zum Beispiel „Umsatz Service“.
- Stört nur einer der anderen Namen, entfernen Sie ihn bei einer der beiden.

<a id="c4v-kpi-009"></a>

### C4V-KPI-009: Verschiedene Einheiten zusammengezählt

**Warnung.** C4visual meldet: Die Kennzahl „…“ berechnet „…“ über „…“, dessen Einheit je Zeile in „…“ steht, aber kein „by“ gliedert nach dieser Einheit, sodass Werte verschiedener Einheiten addiert werden. „by“ mit dem Pfad zu „…“ ergänzen.

**Was das heißt:** Die Kennzahl bildet eine Summe oder einen Durchschnitt über Werte, deren Einheit in jedem Datensatz eine andere sein kann, zum Beispiel die Währung einer Rechnung. Sie wird aber nicht nach dieser Einheit aufgegliedert.

**Warum es wichtig ist:** Euro und Dollar oder Stück und Meter landen in einer Summe. Diese Zahl sagt nichts aus, sieht aber richtig aus.

**So beheben Sie es:**

- Gliedern Sie die Kennzahl nach der Einheit auf: Ergänzen Sie `by` mit dem Pfad zum Feld der Einheit.
- Gibt es ein Feld mit dem umgerechneten Wert, zum Beispiel in Hauswährung, berechnen Sie die Kennzahl daraus.
- Haben alle Datensätze dieselbe Einheit, ersetzen Sie beim Feld mit dem Wert die Angabe bei `unit` durch die feste Einheit, zum Beispiel `unit "EUR"`.
- Lässt ein Filter nur eine Einheit übrig, bleibt der Befund trotzdem stehen. Ergänzen Sie auch dann `by`.

<a id="c4v-kpi-010"></a>

### C4V-KPI-010: Bericht außerhalb des IT-Katalogs

**Hinweis.** C4visual meldet: Der Bericht „…“ läuft auf dem lokalen System „…“: Berichtswesen außerhalb des IT-Katalogs, etwa in Excel. Das Werkzeug in den Katalog übernehmen oder den Bericht auf ein Katalogsystem umstellen.

**Was das heißt:** Dieser Bericht ist in einem eigenen Werkzeug der Abteilung gebaut, oft in einer Excel-Datei. Das Werkzeug steht nicht im Katalog der IT.

**Warum es wichtig ist:** Solche Berichte hängen oft an einer einzelnen Person. Fällt sie aus oder geht die Datei verloren, fehlen die Zahlen.

**So beheben Sie es:**

- Wird das Werkzeug gebraucht, übernimmt ein Experte es in den Katalog. Steht es dort schon, ordnet er es zu.
- Soll der Bericht umziehen, bauen Sie ihn in einem System aus dem Katalog, und ändern Sie danach hier das System.
- Ist beim Bericht das falsche System eingetragen, berichtigen Sie es.
- Gibt es den Bericht nicht mehr, entfernen Sie ihn.

<a id="c4v-kpi-011"></a>

### C4V-KPI-011: Stammdaten fehlen im erzeugenden System

**Warnung.** C4visual meldet: Das Feld „…“ von „…“ verweist auf Stammdaten, deren Schlüssel in „…“ geführt wird. „…“, wo die Datensätze von „…“ entstehen, führt diese Gruppe nicht, nutzt sie nicht und erhält sie über keine Schnittstelle: Es kann die Schlüssel nicht kennen. „…“ als Nutzer der Gruppe und die Schnittstelle eintragen, die sie liefert.

**Was das heißt:** Ein System erzeugt Bewegungsdaten, zum Beispiel Rechnungen, und darin steht die Nummer eines Stammdatensatzes, etwa des Kunden. Nach dem Modell führt dieses System diese Nummern nicht, nutzt sie nicht und bekommt sie über keine Schnittstelle.

**Warum es wichtig ist:** Entweder fehlt im Modell ein Datenfluss, oder jemand tippt die Nummern ab. Dann passen Rechnungen und Kunden nicht sicher zusammen, und Auswertungen nach Kunden werden falsch.

**So beheben Sie es:**

- Bekommt das System die Stammdaten über eine Schnittstelle, erfassen Sie sie, oder ergänzen Sie dort diese Daten.
- Nutzt das System sie, tragen Sie es als Konsument ein, und zwar bei der Datengruppe, die die Meldung nennt. Ein Eintrag nur bei den Stammdaten im Ganzen reicht nicht, wenn sie Datengruppen haben. Erfassen Sie dann auch die Schnittstelle, über die es die Daten bekommt.
- Entstehen die Bewegungsdaten in einem anderen System, berichtigen Sie ihren Ursprung.
- Verweist das Feld auf die falschen Stammdaten, berichtigen Sie den Verweis.

<a id="c4v-kpi-012"></a>

### C4V-KPI-012: Datenweg zum Bericht nicht erfasst

**Warnung.** C4visual meldet: Der Bericht „…“ zeigt Kennzahlen aus „…“, aber „…“ erhält diese Daten über keine Schnittstelle und erzeugt sie auch nicht. Die Schnittstelle eintragen, die „…“ an „…“ liefert.

**Was das heißt:** Der Bericht zeigt Kennzahlen, aber das Modell sagt nicht, wie ihre Daten in das Werkzeug des Berichts kommen. Es erzeugt sie nicht selbst, keine Schnittstelle bringt sie dorthin, und keine Tabelle eines Data Warehouse in diesem System enthält sie.

**Warum es wichtig ist:** Niemand weiß, wie alt die Zahlen im Bericht sind. Ändert die IT das liefernde System, kann der Bericht ohne Vorwarnung ausfallen.

**So beheben Sie es:**

- Erfassen Sie die Schnittstelle, die die Daten an das Werkzeug liefert. Gibt es sie schon, ergänzen Sie dort die Daten.
- Lädt jemand die Daten von Hand herunter, zum Beispiel nach Excel, erfassen Sie das als manuelle Schnittstelle.
- Liegen die Daten in einem Data Warehouse in diesem System, erfassen Sie die Tabelle mit `loadsFrom`, und nennen Sie bei `holds` genau die Daten aus der Meldung.
- Ist beim Bericht das falsche Werkzeug oder die falsche Kennzahl eingetragen, berichtigen Sie den Bericht.
- Nennt die Kennzahl die falschen Daten, berichtigen Sie die Kennzahl.

<a id="c4v-kpi-013"></a>

### C4V-KPI-013: Filterwert, den es nicht gibt

**Warnung.** C4visual meldet: Die Kennzahl „…“ filtert „…“ mit „where“ auf „…“, das keiner der Werte des Felds ist (…), sodass der Filter dafür nichts bewirkt. Den Wert korrigieren oder in die Codeliste des Felds aufnehmen.

**Was das heißt:** Die Kennzahl filtert ihre Daten nach einem Wert, den das Feld nicht hat. Er steht nicht in der Werteliste des Felds. Bei einem Ja/Nein-Feld ohne Werteliste gelten nur `true` und `false`.

**Warum es wichtig ist:** Der Filter wirkt für diesen Wert nicht. Was ausgeschlossen sein sollte, wird mitgezählt, oder was zählen sollte, fehlt.

**So beheben Sie es:**

- Prüfen Sie die Schreibweise, auch Groß- und Kleinschreibung. Die Meldung nennt die Werte, die es gibt.
- Nennen Sie das Kürzel aus der Werteliste, nicht seine Bezeichnung.
- Gibt es den Wert im System wirklich, ergänzen Sie ihn in der Werteliste des Felds.
- Gibt es ihn nicht mehr, entfernen Sie ihn aus dem Filter. Ist er der einzige, entfernen Sie den ganzen Filter.

<a id="c4v-kpi-014"></a>

### C4V-KPI-014: Kennzahl mit Formel und eigenen Daten

**Fehler.** C4visual meldet: Die Kennzahl „…“ hat sowohl eine „formula“ als auch „from“ („…“). Eine Formel nimmt ihre Daten aus den Kennzahlen, die sie nennt: „from“ oder die Formel entfernen.

**Was das heißt:** Bei dieser Kennzahl stehen zwei Rechenwege: eine Formel aus anderen Kennzahlen und mit `from` eigene Daten. Nur einer davon kann gelten.

**Warum es wichtig ist:** Beide Wege können verschiedene Zahlen ergeben. Niemand kann sagen, welche die Kennzahl ist.

**So beheben Sie es:**

- Wird die Kennzahl aus anderen Kennzahlen berechnet, entfernen Sie `from`. Ihre Daten kommen dann aus diesen Kennzahlen.
- Wird sie direkt aus Daten berechnet, entfernen Sie die Formel.
- Brauchen Sie beide Zahlen, erfassen Sie zwei Kennzahlen mit verschiedenen Namen.

<a id="c4v-kpi-015"></a>

### C4V-KPI-015: Filter auf ein ungeeignetes Feld

**Warnung.** C4visual meldet: Die Kennzahl „…“ filtert mit „where“ auf „…“, ein Feld vom Typ „…“. Ein Filter behält oder verwirft Datensätze nach einer Liste von Werten und ist für Code- und Ja/Nein-Felder gedacht: Bei einem Betrag, einem Datum oder einem freien Text trifft er nur Datensätze mit genau diesem Wert. Auf ein Code- oder Ja/Nein-Feld filtern oder dem Feld den Typ „code“ geben.

**Was das heißt:** Die Kennzahl filtert nach einem Feld, das weder Codes noch Ja/Nein-Werte enthält, sondern zum Beispiel einen Betrag, ein Datum oder freien Text. Ein Filter vergleicht nur mit einzelnen, genau gleichen Werten.

**Warum es wichtig ist:** Bei einem Betrag oder Datum trifft so ein Filter fast nie zu, bei freiem Text nur bei genau gleicher Schreibweise. Die Kennzahl zeigt dann leicht eine falsche Zahl.

**So beheben Sie es:**

- Filtern Sie nach einem Feld mit Codes oder Ja/Nein-Werten, zum Beispiel nach der Belegart.
- Enthält das Feld doch feste Codes, geben Sie ihm den Typ `code` und am besten eine Werteliste.
- Geht es um einen Zeitraum, brauchen Sie keinen Filter: Das Datum der Auswertung nennt `time`.
- Geht es um Werke oder Gesellschaften, gliedern Sie die Kennzahl mit `by` danach auf, statt zu filtern.

<!-- /codes -->

## SRC: Datenquellen und Data Warehouse

Quelltabellen, das Data Warehouse und seine Ladungen, verglichen mit den führenden Systemen, der Herkunft der Daten und den Schnittstellen (der Datenhoheit). Verglichen wird auf der Ebene der Systeme. Die Regeln: [Spezifikation](../../reference/language-specification.md#physical-schemas-spec-12) (englisch).

<!-- codes: SRC, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-SRC-001](#c4v-src-001) | Warnung | Gespeicherte Daten unklarer Herkunft |
| [C4V-SRC-002](#c4v-src-002) | Warnung | Spalte passt nicht zum Tabelleninhalt |
| [C4V-SRC-003](#c4v-src-003) | Warnung | Nicht aus dem führenden System geladen |
| [C4V-SRC-004](#c4v-src-004) | Warnung | Ladequelle ohne gemeinsamen Schlüssel |
| [C4V-SRC-005](#c4v-src-005) | Warnung | Tabelle lädt ohne Schnittstelle |
| [C4V-SRC-006](#c4v-src-006) | Fehler | Tabellen laden im Kreis |
| [C4V-SRC-007](#c4v-src-007) | Hinweis | Faktentabelle gröber als ihre Daten |
| [C4V-SRC-008](#c4v-src-008) | Fehler | Doppelter Tabellen- oder Spaltenname |
| [C4V-SRC-009](#c4v-src-009) | Hinweis | Feld einer Kennzahl ohne Quellspalte |
| [C4V-SRC-010](#c4v-src-010) | Hinweis | Dimension lässt sich nicht verknüpfen |
| [C4V-SRC-011](#c4v-src-011) | Warnung | Faktentabelle ohne Datum der Kennzahl |
| [C4V-SRC-012](#c4v-src-012) | Hinweis | Dimension ohne fachlichen Schlüssel |
| [C4V-SRC-013](#c4v-src-013) | Warnung | Zwei Spalten für dasselbe Feld |
| [C4V-SRC-014](#c4v-src-014) | Fehler | Schema doppelt beschrieben |
| [C4V-SRC-015](#c4v-src-015) | Hinweis | Feldpfad nicht in der kurzen Form |
| [C4V-SRC-016](#c4v-src-016) | Warnung | Herkunft einer Spalte nicht eindeutig |
| [C4V-SRC-017](#c4v-src-017) | Warnung | Angabe an dieser Stelle ohne Bedeutung |
| [C4V-SRC-018](#c4v-src-018) | Warnung | Ungültiger oder doppelter dbt-Name |
| [C4V-SRC-019](#c4v-src-019) | Warnung | Fremdschlüssel mit falschem Ziel |
| [C4V-SRC-020](#c4v-src-020) | Hinweis | Schema ohne SQL-Dialekt |

<a id="c4v-src-001"></a>

### C4V-SRC-001: Gespeicherte Daten unklarer Herkunft

**Warnung.** C4visual meldet: Die Quelltabelle „…“ speichert „…“, aber ihr System „…“ führt diese Daten weder, erzeugt sie, konsumiert sie noch erhält sie über eine Schnittstelle. Eine solche Kopie hält niemand mit dem führenden System gleich. Erfassen Sie das System als Konsument und die Schnittstelle, die die Daten liefert, oder entfernen Sie die Daten aus der Tabelle.

**Was das heißt:** Eine Tabelle speichert Daten, für die ihr System nach dem Modell nicht zuständig ist. Es führt oder erzeugt sie nicht, ist nicht als Konsument eingetragen und bekommt sie über keine Schnittstelle.

**Warum es wichtig ist:** Es kann eine Kopie sein, die niemand mit dem führenden System abgleicht. Wer mit ihr arbeitet, nutzt vielleicht eine alte Adresse oder einen alten Preis.

**So beheben Sie es:**

- Bekommt das System die Daten über eine Schnittstelle, erfassen Sie sie, oder ergänzen Sie dort diese Daten.
- Nutzt das System Stammdaten, tragen Sie es als Konsument der Datengruppe ein, die die Meldung nennt, und erfassen Sie die Schnittstelle, über die es sie bekommt. Bei Bewegungsdaten wie Aufträgen hilft nur die Schnittstelle oder der richtige Ursprung.
- Führt das System diese Stammdaten in Wirklichkeit selbst, berichtigen Sie das führende System.
- Speichert die Tabelle etwas anderes, berichtigen Sie `holds` oder das `maps` der Spalten.
- Gehört die Tabelle zu einem Data Warehouse, ergänzen Sie mit `loadsFrom`, aus welchen Tabellen sie lädt.

<a id="c4v-src-002"></a>

### C4V-SRC-002: Spalte passt nicht zum Tabelleninhalt

**Warnung.** C4visual meldet: Die Spalte „…“ bildet ein Feld ab, dessen Pfad bei „…“ beginnt; ihre Tabelle „…“ hält (holds) aber weder diese Daten noch eine Position, deren Kopf sie sind. Der Pfad beginnt bei dem, was die Tabelle hält, oder die Tabelle nennt diese Daten mit „holds“.

**Was das heißt:** Die Spalte soll ein Feld speichern, das zu anderen Daten gehört als denen, die ihre Tabelle laut Modell enthält. Erlaubt sind die Daten der Tabelle selbst und bei Positionen auch die ihres Kopfs.

**Warum es wichtig ist:** Es ist nicht zu erkennen, zu welcher Zeile der Tabelle der Wert gehört. Der Weg einer Zahl bis zu ihrer Quelle wird dadurch unsicher.

**So beheben Sie es:**

- Enthält die Tabelle diese Daten auch, ergänzen Sie sie bei `holds`. Fehlt `holds` ganz, tragen Sie es nach.
- Gehören die Daten der Tabelle als Positionen zu einem Kopf, und ist das nicht erfasst, ergänzen Sie bei den Daten `partOf`.
- Kommt der Wert über einen Verweis, schreiben Sie den ganzen Weg ab dem Inhalt der Tabelle, zum Beispiel bei einer Rechnungstabelle `rechnung.kunde -> branche` statt `kunde.branche`.
- Speichert die Spalte ein anderes Feld, berichtigen Sie `maps`.
- Enthält die Tabelle nur Werke, Gesellschaften oder Kalendertage, entfernen Sie `maps`. Dort bildet keine Spalte ein Feld ab.

<a id="c4v-src-003"></a>

### C4V-SRC-003: Nicht aus dem führenden System geladen

**Warnung.** C4visual meldet: Die DWH-Tabelle „…“ lädt „…“ aus „…“, aber dessen System „…“ führt oder erzeugt diese Daten nicht. Laden Sie sie aus dem führenden System; erhält „…“ die Daten über eine Schnittstelle, ist es eine Kopie, nicht das führende System.

**Was das heißt:** Eine Tabelle im Data Warehouse lädt Daten aus einem System, das sie weder führt noch erzeugt. Bekommt dieses System die Daten über eine Schnittstelle, ist es eine Kopie, und der Befund ist nur ein Hinweis.

**Warum es wichtig ist:** Die Berichte zeigen dann vielleicht einen anderen Stand als das führende System. Fehlt etwas in der Kopie, fehlt es auch in den Zahlen.

**So beheben Sie es:**

- Laden Sie die Daten aus der Tabelle des Systems, das sie führt oder erzeugt, und ändern Sie `loadsFrom`.
- Ist im Modell das falsche führende System oder der falsche Ursprung eingetragen, berichtigen Sie es bei den Daten.
- Ist die Tabelle, aus der geladen wird, selbst eine Zwischentabelle des Data Warehouse, ergänzen Sie bei ihr `loadsFrom`.
- Laden Sie bewusst aus einer Kopie, erfassen Sie die Schnittstelle, die sie füllt. Dann bleibt nur der Hinweis.
- Enthält eine der beiden Tabellen diese Daten gar nicht, berichtigen Sie, was sie enthält.

<a id="c4v-src-004"></a>

### C4V-SRC-004: Ladequelle ohne gemeinsamen Schlüssel

**Warnung.** C4visual meldet: Die Dimensionstabelle „…“ lädt aus mehreren Tabellen, aber „…“ hat keine Spalte für den Schlüssel von „…“ (…). Ihre Zeilen lassen sich den Zeilen der anderen Tabellen nicht zuordnen: Derselbe Datensatz käme doppelt oder gar nicht an. Ergänzen Sie die Schlüsselspalte mit „maps“.

**Was das heißt:** Eine Dimensionstabelle, also eine Tabelle mit Stammdaten im Data Warehouse, wird aus mehreren Tabellen gefüllt. Bei einer davon ist keine Spalte mit dem Schlüssel dieser Stammdaten erfasst, zum Beispiel mit der Kundennummer.

**Warum es wichtig ist:** Ohne den Schlüssel lassen sich die Zeilen nicht zusammenführen. Derselbe Kunde kann doppelt ankommen oder fehlen.

**So beheben Sie es:**

- Hat die Tabelle eine Spalte mit dem Schlüssel, erfassen Sie sie, und ordnen Sie sie mit `maps` dem Schlüsselfeld zu. Besteht der Schlüssel aus mehreren Feldern, braucht jedes seine Spalte.
- Ist die Spalte schon erfasst, hat aber `references`, zählt sie hier nicht. Enthält sie die Nummer selbst, entfernen Sie `references`.
- Lädt die Dimensionstabelle nicht aus dieser Tabelle, entfernen Sie sie bei `loadsFrom`.
- Ist bei den Stammdaten das falsche Feld als Schlüssel gekennzeichnet, berichtigen Sie es dort.
- Liefert die Tabelle nur Bezeichnungen, zum Beispiel die Namen der Kundengruppen, bleibt die Warnung stehen, obwohl alles stimmt.

<a id="c4v-src-005"></a>

### C4V-SRC-005: Tabelle lädt ohne Schnittstelle

**Warnung.** C4visual meldet: Die Tabelle „…“ lädt „…“ aus „…“ in einem anderen System, aber keine Schnittstelle von „…“ nach „…“ überträgt diese Daten. Die Ladung läuft dann an jeder vereinbarten Schnittstelle vorbei, und ihr Rhythmus ist unbekannt. Erfassen Sie die Schnittstelle, die die Daten überträgt.

**Was das heißt:** Eine Tabelle, meist im Data Warehouse, holt Daten aus der Tabelle eines anderen Systems. Das Modell kennt zwischen den beiden Systemen keine Schnittstelle, die diese Daten überträgt.

**Warum es wichtig ist:** Wer das liefernde System ändert, sieht nicht, dass jemand die Daten dort holt. Auch wie oft geladen wird, ist nicht bekannt.

**So beheben Sie es:**

- Erfassen Sie die Schnittstelle vom liefernden zum ladenden System, mit diesen Daten.
- Gibt es sie schon, ergänzen Sie dort die Daten, und prüfen Sie ihre Richtung.
- Lädt die Tabelle in Wirklichkeit nicht von dort, berichtigen Sie, woraus sie lädt.
- Enthält eine der beiden Tabellen diese Daten gar nicht, berichtigen Sie, was sie enthält.

<a id="c4v-src-006"></a>

### C4V-SRC-006: Tabellen laden im Kreis

**Fehler.** C4visual meldet: Zyklus in den Ladebeziehungen der Tabellen (loadsFrom): … Eine Tabelle kann sich nicht über andere Tabellen aus sich selbst laden; nur das inkrementelle Laden aus der Tabelle selbst ist erlaubt.

**Was das heißt:** Eine Tabelle lädt aus einer anderen, und diese lädt, direkt oder über weitere Tabellen, wieder aus der ersten. Die Meldung zeigt den Kreis. Dass eine Tabelle ihren eigenen Stand fortschreibt, also aus sich selbst lädt, ist erlaubt.

**Warum es wichtig ist:** Keine Tabelle in diesem Kreis kann als erste gefüllt werden. Woher ihre Zahlen kommen, lässt sich nicht bis zu einer Quelle verfolgen.

**So beheben Sie es:**

- Suchen Sie im Kreis die Beziehung, die es nicht gibt oder die verkehrt herum eingetragen ist, und berichtigen Sie dort `loadsFrom`. Eine Tabelle nennt, woraus sie lädt, nicht wohin.
- Laden die Tabellen wirklich gegenseitig, hilft nur eine Änderung im Data Warehouse: Legen Sie die gemeinsamen Daten in einer eigenen Tabelle ab, aus der beide laden und die selbst aus keiner der beiden lädt.

<a id="c4v-src-007"></a>

### C4V-SRC-007: Faktentabelle gröber als ihre Daten

**Hinweis.** C4visual meldet: Die Faktentabelle „…“ hat keine Spalte für … (Schlüssel von „…“): Sie ist über dessen Granularität hinaus verdichtet, eine Zeile steht für mehrere Datensätze. Kennzahlen aus dieser Tabelle lassen sich nicht feiner aufschlüsseln als das, was sie behält.

**Was das heißt:** Eine Faktentabelle, also eine Tabelle mit Bewegungsdaten im Data Warehouse, hat nicht für jedes Schlüsselfeld dieser Daten eine Spalte. Nach dem Modell steht eine Zeile deshalb für mehrere Datensätze, zum Beispiel für alle Positionen einer Rechnung.

**Warum es wichtig ist:** Was zusammengefasst ist, lässt sich nicht mehr trennen. Kennzahlen aus dieser Tabelle können Sie nicht bis zum einzelnen Datensatz aufgliedern.

**So beheben Sie es:**

- Gibt es die Spalte in der Tabelle, erfassen Sie sie, und ordnen Sie sie mit `maps` dem Schlüsselfeld zu. Bei Positionen gehört auch der Schlüssel des Kopfs dazu.
- Ist die Tabelle absichtlich verdichtet, kann der Hinweis stehen bleiben.
- Enthält die Tabelle andere Daten als angegeben, berichtigen Sie `holds`.
- Ist bei den Daten ein Feld zu Unrecht als Schlüssel gekennzeichnet, berichtigen Sie es dort.

<a id="c4v-src-008"></a>

### C4V-SRC-008: Doppelter Tabellen- oder Spaltenname

**Fehler.** C4visual meldet: „…“ hat denselben physischen Namen wie „…“, verglichen in der Groß- und Kleinschreibung des SQL-Dialekts. Zwei Tabellen eines Schemas oder zwei Spalten einer Tabelle brauchen verschiedene Namen.

**Was das heißt:** In einem Schema, also einem benannten Bereich der Datenbank, haben zwei Tabellen denselben Namen, oder zwei Spalten einer Tabelle haben denselben Namen. Groß- und Kleinschreibung zählt dabei nicht, außer bei PostgreSQL.

**Warum es wichtig ist:** Eine Datenbank lässt das in der Regel nicht zu, ein Eintrag ist also falsch. Wer nach der Tabelle oder Spalte sucht, weiß nicht, welcher Eintrag stimmt.

**So beheben Sie es:**

- Ist dieselbe Tabelle oder Spalte zweimal erfasst, führen Sie die Angaben zusammen, und entfernen Sie einen Eintrag. Passen Sie Verweise auf ihn an.
- Ist ein Name falsch abgeschrieben, übernehmen Sie ihn genau so, wie ihn die Datenbank zeigt.
- Liegt die Tabelle in einem anderen Schema, verschieben Sie sie dorthin.
- Unterscheidet eine PostgreSQL-Datenbank die Namen wirklich nur durch Groß- und Kleinschreibung, ergänzen Sie beim Schema `dialect postgres`.

<a id="c4v-src-009"></a>

### C4V-SRC-009: Feld einer Kennzahl ohne Quellspalte

**Hinweis.** C4visual meldet: Die Kennzahl „…“ nutzt das Feld „…“, aber keine Tabelle des Systems, das es führt oder erzeugt, hat eine Spalte dafür, obwohl eine Tabelle dieses Systems „…“ bereits speichert. Ergänzen Sie die Spalte mit „maps“, damit sich die Zahl bis zur Quelle verfolgen lässt.

**Was das heißt:** Eine Kennzahl nutzt ein Feld, zum Beispiel für ihren Wert, ihr Datum oder einen Filter. Das System, das diese Daten führt oder erzeugt, hat dafür schon eine Tabelle im Modell, aber keine Spalte für dieses Feld.

**Warum es wichtig ist:** Die Zahl lässt sich nicht lückenlos bis zu ihrer Quelle verfolgen. Wer die Tabelle ändert, sieht nicht, dass eine Kennzahl davon abhängt.

**So beheben Sie es:**

- Erfassen Sie die Spalte, und ordnen Sie sie mit `maps` dem Feld zu.
- Gibt es die Spalte im Modell schon, fehlt ihr `maps`, oder es nennt ein anderes Feld. Eine Spalte mit `references` zählt nicht: C4visual liest sie als Schlüssel, nicht als Wert. Enthält sie den Wert selbst, zum Beispiel die Kundennummer, entfernen Sie `references`.
- Steht das Feld in einem anderen System, berichtigen Sie bei den Daten das führende System oder den Ursprung.
- Nutzt die Kennzahl das falsche Feld, berichtigen Sie die Kennzahl.

<a id="c4v-src-010"></a>

### C4V-SRC-010: Dimension lässt sich nicht verknüpfen

**Hinweis.** C4visual meldet: Die Faktentabelle „…“ hat keine Spalte für „…“, über das „…“ eine Dimension erreicht. Diese Dimension lässt sich an die Tabelle nicht anbinden. Ergänzen Sie die Spalte mit „maps“ (bei einem Surrogatschlüssel mit „references“).

**Was das heißt:** Bewegungsdaten verweisen auf etwas, nach dem man sie auswerten kann, zum Beispiel auf den Kunden, das Material oder das Werk. Das nennt man eine Dimension. Ihre Faktentabelle im Data Warehouse hat dafür aber keine Spalte.

**Warum es wichtig ist:** Aus dieser Tabelle können Sie die Kennzahlen nicht danach aufgliedern, zum Beispiel den Umsatz nicht nach Kunden.

**So beheben Sie es:**

- Gibt es die Spalte in der Tabelle, erfassen Sie sie, und nennen Sie mit `maps` den Verweis, für den sie steht.
- Enthält die Spalte einen Schlüssel, den das Data Warehouse selbst vergibt, ergänzen Sie außerdem `references` auf die Schlüsselspalte der anderen Tabelle.
- Braucht niemand diese Auswertung, kann der Hinweis stehen bleiben.
- Ist der Verweis in den Bewegungsdaten falsch, berichtigen Sie ihn dort.

<a id="c4v-src-011"></a>

### C4V-SRC-011: Faktentabelle ohne Datum der Kennzahl

**Warnung.** C4visual meldet: Die Faktentabelle „…“ hat keine Spalte für „…“, die Zeit der Kennzahl „…“: Keine Spalte ohne „references“ bildet es ab. Ohne das Datum lässt sich die Kennzahl aus dieser Tabelle nicht über die Zeit auswerten, und die Datumsdimension lässt sich nicht verknüpfen. Ergänzen Sie die Datumsspalte neben dem Datumsschlüssel.

**Was das heißt:** Eine Kennzahl wird nach einem bestimmten Datum ausgewertet, zum Beispiel dem Rechnungsdatum. Die Faktentabelle, also die Tabelle mit ihren Bewegungsdaten im Data Warehouse, hat dafür keine Spalte mit dem Datum selbst.

**Warum es wichtig ist:** Ohne Datum lässt sich die Kennzahl aus dieser Tabelle nicht je Monat oder Jahr zeigen. Hat die Tabelle nur einen Schlüssel auf die Kalendertabelle, geht es allein über diese, und im dbt-Export fehlt die Kennzahl.

**So beheben Sie es:**

- Gibt es die Spalte in der Tabelle, erfassen Sie sie, und ordnen Sie sie mit `maps` dem Datumsfeld zu.
- Hat die Tabelle nur einen Schlüssel auf die Kalendertabelle, also eine Spalte mit `references`, reicht das nicht. Ergänzen Sie daneben eine Spalte mit dem Datum.
- Gilt für die Kennzahl ein anderes Datum, das die Tabelle schon enthält, nennen Sie dieses bei der Kennzahl mit `time`.
- Enthält die Tabelle andere Daten als angegeben, berichtigen Sie `holds`.

<a id="c4v-src-012"></a>

### C4V-SRC-012: Dimension ohne fachlichen Schlüssel

**Hinweis.** C4visual meldet: Die Dimensionstabelle „…“ hat einen Surrogatschlüssel (surrogate), aber keine Spalte mit dem fachlichen Schlüssel. Ihre Zeilen lassen sich dann den Datensätzen der Quellsysteme nicht zuordnen, und kein Join über den fachlichen Schlüssel lässt sich ableiten. Ergänzen Sie eine Spalte, die das Schlüsselfeld mit „maps“ abbildet, bei Werken oder Gesellschaften eine mit deren Code („key“, ohne „maps“).

**Was das heißt:** Eine Dimensionstabelle, also eine Tabelle mit Stammdaten, Werken oder Gesellschaften im Data Warehouse, hat einen Surrogatschlüssel: eine Nummer, die das Data Warehouse selbst vergibt. Es fehlt eine Spalte mit dem Schlüssel aus dem Geschäft, zum Beispiel der Kundennummer.

**Warum es wichtig ist:** Die Zeilen lassen sich keinem Datensatz im Quellsystem zuordnen. Ob ein Kunde fehlt oder doppelt ist, kann niemand prüfen.

**So beheben Sie es:**

- Erfassen Sie die Spalte mit dem fachlichen Schlüssel, und ordnen Sie sie mit `maps` dem Schlüsselfeld der Stammdaten zu.
- Ist bei den Stammdaten kein Feld als Schlüssel gekennzeichnet, ergänzen Sie dort `key`. Ohne diese Angabe bleibt der Hinweis stehen.
- Enthält die Tabelle Werke oder Gesellschaften, braucht sie genau eine Spalte mit deren Code: mit `key`, aber ohne `maps` und ohne `surrogate`.
- Vergibt das Data Warehouse die Nummer gar nicht selbst, entfernen Sie `surrogate`.

<a id="c4v-src-013"></a>

### C4V-SRC-013: Zwei Spalten für dasselbe Feld

**Warnung.** C4visual meldet: Die Spalte „…“ bildet dasselbe Feld „…“ ab wie „…“ in derselben Tabelle. Die Herkunft eines Werts wäre dann nicht eindeutig: Nur eine Spalte einer Tabelle bildet ein Feld ab.

**Was das heißt:** Zwei Spalten einer Tabelle sind demselben Feld zugeordnet. C4visual meldet die spätere der beiden.

**Warum es wichtig ist:** Es ist nicht zu erkennen, welche Spalte den gültigen Wert enthält. Zwei Berichte können verschiedene Spalten nehmen und verschiedene Zahlen zeigen.

**So beheben Sie es:**

- Speichert eine der Spalten etwas anderes, berichtigen Sie ihr `maps`.
- Steht das Feld in zwei Rollen in der Tabelle, zum Beispiel die Branche des Kunden und die des Lieferanten, schreiben Sie bei beiden den ganzen Weg über den Verweis.
- Ist eine Spalte ein Schlüssel auf eine andere Tabelle, ergänzen Sie dort `references`. Dann darf sie neben der Spalte mit dem Wert stehen.
- Enthalten beide wirklich dasselbe, lassen Sie `maps` nur bei der gültigen Spalte.

<a id="c4v-src-014"></a>

### C4V-SRC-014: Schema doppelt beschrieben

**Fehler.** C4visual meldet: Das Schema „…“ beschreibt dasselbe physische Schema wie „…“ (dasselbe System, dieselbe Datenbank, derselbe Schemaname). Jedes physische Schema hat genau einen Block; die Tabellen gehören in „…“.

**Was das heißt:** Zwei Einträge beschreiben dasselbe Schema, also denselben Bereich einer Datenbank: System, Datenbank und Name sind gleich. Fehlt die Datenbank bei beiden, gilt sie auch als gleich.

**Warum es wichtig ist:** Die Tabellen verteilen sich auf zwei Stellen. Wer an der einen nachsieht, hält eine Tabelle für nicht erfasst, die an der anderen steht.

**So beheben Sie es:**

- Verschieben Sie alle Tabellen in den ersten Eintrag, und entfernen Sie den zweiten. Passen Sie Verweise auf die verschobenen Tabellen an.
- Sind es zwei verschiedene Datenbanken, nennen Sie sie mit `database`.
- Gehört einer der Einträge zu einem anderen System oder heißt das Schema dort anders, berichtigen Sie ihn.

<a id="c4v-src-015"></a>

### C4V-SRC-015: Feldpfad nicht in der kurzen Form

**Hinweis.** C4visual meldet: Der Pfad bei „maps“ der Spalte „…“ hat eine kürzere Schreibweise mit derselben Bedeutung: „…“. Ein Pfad über den Kopf einer Position beginnt beim Kopf, und ein letzter Schritt zum einzigen Schlüsselfeld des verwiesenen Objekts entfällt.

**Was das heißt:** Bei einer Spalte steht mit `maps` das richtige Feld, aber auf einem Umweg geschrieben. Die Meldung nennt die kurze Schreibweise mit derselben Bedeutung.

**Warum es wichtig ist:** Am Ergebnis ändert sich nichts, denn C4visual versteht beide gleich. Wer die Dateien liest oder durchsucht, hält zwei Schreibweisen aber leicht für zwei verschiedene Felder.

**So beheben Sie es:**

- Ersetzen Sie den Pfad bei `maps` durch den aus der Meldung.
- Meint die kurze Form nicht das Feld, das die Spalte speichert, war schon der alte Pfad falsch. Nennen Sie dann das richtige Feld.

<a id="c4v-src-016"></a>

### C4V-SRC-016: Herkunft einer Spalte nicht eindeutig

**Warnung.** C4visual meldet: Woher die Spalte „…“ ihren Wert „…“ lädt, ist nicht eindeutig: aus … Weder das führende System noch das erzeugende System noch das, was die Tabellen halten (holds), entscheidet zwischen ihnen. Laden Sie die Spalte aus einer dieser Tabellen oder aus dem führenden System.

**Was das heißt:** Der Wert einer Spalte im Data Warehouse kann aus mehreren Spalten kommen, die die Meldung nennt. C4visual zieht das führende oder das erzeugende System vor und danach die Tabelle, die diese Daten laut `holds` enthält. Hier entscheidet das nicht.

**Warum es wichtig ist:** Auf die Frage, woher die Zahl kommt, gibt es keine eindeutige Antwort. Weichen die Quellen voneinander ab, weiß niemand, welche im Bericht steht.

**So beheben Sie es:**

- Speichert eine der genannten Spalten etwas anderes, berichtigen Sie ihr `maps`.
- Ist nur eine der Quelltabellen die eigentliche Tabelle für diese Daten, nennen Sie die Daten nur bei ihr mit `holds`.
- Lädt die Tabelle aus einer der Quellen gar nicht, entfernen Sie diese bei `loadsFrom`.
- Ist bei den Daten das falsche führende System oder der falsche Ursprung eingetragen, berichtigen Sie es. Fehlt die Tabelle dieses Systems bei `loadsFrom`, obwohl daraus geladen wird, ergänzen Sie sie.
- Führt das Data Warehouse die Werte wirklich aus mehreren Quellen zusammen, bleibt die Warnung stehen.

<a id="c4v-src-017"></a>

### C4V-SRC-017: Angabe an dieser Stelle ohne Bedeutung

**Warnung.** C4visual meldet: „…“ hat bei „…“ keine Bedeutung (Rolle der Tabelle: …). „dbt“ benennt das Modell einer Data-Warehouse-Tabelle, nie einer Quelltabelle; „landing“ gehört zu einem Quellschema, dessen Tabellen aus keiner Tabelle laden; „history“ und „kind date“ gehören zu einer Dimension; ein Surrogatschlüssel (surrogate) wird erzeugt und bildet nichts ab. Entfernen Sie die Angabe, oder ändern Sie, woraus sich die Rolle ergibt („holds“, „loadsFrom“).

**Was das heißt:** Bei einer Tabelle, einer Spalte oder einem Schema steht eine Angabe, die dort nichts bewirkt. Welche Rolle eine Tabelle hat, leitet C4visual daraus ab, was sie enthält und woraus sie lädt. Die Meldung nennt die Angabe und die Rolle.

**Warum es wichtig ist:** Wer die Angabe liest, verlässt sich auf etwas, das nicht gilt. Oft zeigt sie, dass eine andere Angabe fehlt.

**So beheben Sie es:**

- `dbt`, `kind date` oder `history`: Oft fehlt der Tabelle `loadsFrom` oder `holds`, und C4visual kennt sie deshalb nicht als Tabelle des Data Warehouse oder als Dimensionstabelle. Ergänzen Sie es. Bei einer Kalendertabelle, die selbst nichts lädt, fehlt `loadsFrom` meist bei den anderen Tabellen des Data Warehouse.
- `surrogate` zusammen mit `maps`: Vergibt das Data Warehouse den Schlüssel selbst, entfernen Sie `maps`. Kommt er aus dem Quellsystem, entfernen Sie `surrogate`.
- `landing`: Die Angabe gehört an das Schema des Quellsystems. An einem Schema, dessen Tabellen aus anderen laden, entfernen Sie sie.
- Wird die Angabe nicht gebraucht, entfernen Sie sie.

<a id="c4v-src-018"></a>

### C4V-SRC-018: Ungültiger oder doppelter dbt-Name

**Warnung.** C4visual meldet: Der dbt-Name „…“ der Tabelle „…“ … Der dbt-Export benennt das Modell der Tabelle danach; er muss daher ein Name sein, den dbt annimmt, und in seinem System eindeutig.

**Was das heißt:** dbt ist ein Werkzeug, mit dem Tabellen eines Data Warehouse gebaut werden. Der Name, den diese Tabelle dort hat, ist so nicht erlaubt, oder eine andere Tabelle desselben Systems hat ihn schon.

**Warum es wichtig ist:** Die Datei, die C4visual für dbt schreibt, ordnet die Angaben über diesen Namen zu. Stimmt er nicht, fehlen sie dort oder landen bei der falschen Tabelle.

**So beheben Sie es:**

- Übernehmen Sie den Namen genau so, wie er im dbt-Projekt steht. Er beginnt mit einem Buchstaben oder Unterstrich und enthält nur Buchstaben ohne Umlaute, Ziffern und Unterstriche.
- Steht er bei zwei Tabellen, berichtigen Sie ihn bei der falschen.
- Wird die Tabelle gar nicht mit dbt gebaut, entfernen Sie die Angabe.

<a id="c4v-src-019"></a>

### C4V-SRC-019: Fremdschlüssel mit falschem Ziel

**Warnung.** C4visual meldet: Die Spalte „…“ verweist (references) auf „…“, das keine Schlüsselspalte einer erlaubten Tabelle ist. Ein physischer Fremdschlüssel zeigt auf eine Schlüsselspalte einer anderen Tabelle desselben Systems oder einer Tabelle, die aus der Tabelle der Spalte lädt, auf die eigene Tabelle nur bei einer Eltern-Kind-Hierarchie; ein Join über eine andere Spalte wäre falsch.

**Was das heißt:** Ein Fremdschlüssel ist eine Spalte, die auf eine Zeile einer anderen Tabelle zeigt. Diese hier zeigt auf eine Spalte, die nicht als Schlüssel gekennzeichnet ist, oder auf eine Tabelle, die nicht als Ziel infrage kommt.

**Warum es wichtig ist:** Wer die Tabellen darüber verbindet, bekommt womöglich falsche oder doppelte Zeilen. Summen im Bericht können dann falsch sein.

**So beheben Sie es:**

- Nennen Sie bei `references` die Schlüsselspalte der Zieltabelle, nicht eine andere Spalte.
- Ist die Spalte dort der Schlüssel, aber nicht so gekennzeichnet, ergänzen Sie `key`.
- Liegt die Zieltabelle in einem anderen System, ist `references` nur erlaubt, wenn sie direkt oder über andere aus dieser Tabelle lädt. Ist das so, ergänzen Sie dort `loadsFrom`. Sonst entfernen Sie `references`.
- Zeigt die Spalte auf die eigene Tabelle, muss ihr `maps` ein Feld nennen, das auf dieselben Stammdaten verweist, zum Beispiel den übergeordneten Kunden.

<a id="c4v-src-020"></a>

### C4V-SRC-020: Schema ohne SQL-Dialekt

**Hinweis.** C4visual meldet: Für das Schema „…“ ist kein SQL-Dialekt bekannt: Sein System ist kein Container mit einer bekannten Technologie (technology), und „dialect“ fehlt. MCP und das Kontextpaket geben dann die Join-Paare an, aber keinen SQL-Text.

**Was das heißt:** Datenbanken sprechen SQL, die Abfragesprache für Tabellen, in verschiedenen Dialekten. Für dieses Schema weiß C4visual nicht, welcher gilt.

**Warum es wichtig ist:** KI-Assistenten und das KI-Kontextpaket bekommen von C4visual dann nur, welche Spalten zusammengehören, aber kein fertiges SQL. Wer eine Abfrage braucht, muss sie selbst schreiben.

**So beheben Sie es:**

- Ergänzen Sie beim Schema `dialect`, zum Beispiel `dialect tsql` für Microsoft SQL Server oder `dialect postgres` für PostgreSQL.
- Oder erfassen Sie die Datenbank als Container des Systems mit ihrer Technologie, zum Beispiel „Microsoft SQL Server“, und nennen Sie beim Schema diesen Container statt des Systems.
- Kennt C4visual den Dialekt Ihrer Datenbank nicht, oder braucht niemand SQL, kann der Hinweis stehen bleiben.

<!-- /codes -->

## VS: Wertströme und Übergaben

Wertströme mit ihren Abschnitten, wo jeder Prozess darauf liegt und an welche Prozesse er übergibt. VS-004, VS-005 und VS-006 erscheinen erst, wenn der Workspace einen Wertstrom hat. VS-010 vergleicht die Schritte mit dem Zielbild ihres Abschnitts (`expects`, `avoids`) und erscheint nur bei einem Wertstrom, der eines nennt. Die Regeln: [Spezifikation](../../reference/language-specification.md#value-streams-spec-13) (englisch).

<!-- codes: VS, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-VS-001](#c4v-vs-001) | Warnung | Gleichnamige Abschnitte im Wertstrom |
| [C4V-VS-002](#c4v-vs-002) | Warnung | Prozess auf zwei Abschnitten |
| [C4V-VS-003](#c4v-vs-003) | Warnung | Prozess als eigener Nachfolger |
| [C4V-VS-004](#c4v-vs-004) | Hinweis | Mögliche Übergabe noch offen |
| [C4V-VS-005](#c4v-vs-005) | Hinweis | Abschnitt ohne Prozess |
| [C4V-VS-006](#c4v-vs-006) | Hinweis | Kernprozess auf keinem Wertstrom |
| [C4V-VS-007](#c4v-vs-007) | Warnung | Nachfolger eingetragen und abgelehnt |
| [C4V-VS-008](#c4v-vs-008) | Warnung | Wertstrom ohne Abschnitte |
| [C4V-VS-009](#c4v-vs-009) | Warnung | Archivierter Prozess als Nachfolger |
| [C4V-VS-010](#c4v-vs-010) | Hinweis | Schritt abseits des Zielbilds |

<a id="c4v-vs-001"></a>

### C4V-VS-001: Gleichnamige Abschnitte im Wertstrom

**Warnung.** C4visual meldet: Der Wertstrom „…“ hat zwei gleich benannte Abschnitte: „…“ und „…“. In der Prozesslandkarte sind sie nicht zu unterscheiden. Jedem Abschnitt einen eigenen Namen geben.

**Was das heißt:** Zwei Abschnitte dieses Wertstroms heißen gleich. Groß- und Kleinschreibung, Leerzeichen und Satzzeichen machen für C4visual keinen Unterschied.

**Warum es wichtig ist:** Auf der Prozesslandkarte kann niemand die beiden unterscheiden. Prozesse landen leicht auf dem falschen Abschnitt.

**So beheben Sie es:**

- Es sind zwei verschiedene Abschnitte: Geben Sie jedem einen eigenen Namen, der sagt, was dort geschieht.
- Der Abschnitt ist versehentlich doppelt: Ordnen Sie seine Prozesse dem anderen zu, und entfernen Sie ihn.

<a id="c4v-vs-002"></a>

### C4V-VS-002: Prozess auf zwei Abschnitten

**Warnung.** C4visual meldet: Der Prozess „…“ liegt auf zwei Abschnitten des Wertstroms „…“: Es gilt nur „…“, der zuerst geschriebene, „…“ wird ignoriert. Ein Prozess liegt je Wertstrom auf einem Abschnitt: die andere „stage“-Zeile entfernen.

**Was das heißt:** Dieser Prozess ist zwei Abschnitten desselben Wertstroms zugeordnet. C4visual beachtet nur den, der zuerst eingetragen ist. Auf mehreren verschiedenen Wertströmen darf ein Prozess dagegen liegen.

**Warum es wichtig ist:** Auf der Prozesslandkarte steht der Prozess nur an einer Stelle, und das ist vielleicht die falsche.

**So beheben Sie es:**

- Entscheiden Sie, wohin der Prozess gehört, und entfernen Sie den anderen Abschnitt.
- Er reicht über beide Abschnitte: Lassen Sie ihn dort, wo er beginnt, und entfernen Sie den anderen Abschnitt beim Prozess.
- In ihm stecken eigentlich zwei Abläufe: Teilen Sie ihn in zwei Prozesse auf, und tragen Sie den zweiten beim ersten als Nachfolger ein.

<a id="c4v-vs-003"></a>

### C4V-VS-003: Prozess als eigener Nachfolger

**Warnung.** C4visual meldet: Der Prozess „…“ nennt sich selbst in „…“. Ein Prozess kann nicht an sich selbst übergeben, der Eintrag wird ignoriert. Ihn entfernen.

**Was das heißt:** Der Prozess nennt sich selbst, entweder als Nachfolger oder unter den Prozessen, die kein Nachfolger sind. Ein Prozess kann nicht an sich selbst übergeben, deshalb beachtet C4visual den Eintrag nicht.

**Warum es wichtig ist:** Vielleicht war ein anderer Prozess gemeint. Dann fehlt die Angabe zu diesem, und die Prozesslandkarte stimmt an dieser Stelle nicht.

**So beheben Sie es:**

- Ein anderer Prozess war gemeint: Nennen Sie diesen.
- Der Prozess beginnt von vorn oder wiederholt Schritte: Zeichnen Sie das als Schleife in sein Diagramm, und entfernen Sie den Eintrag.
- Der Eintrag ist ein Versehen: Entfernen Sie ihn.

<a id="c4v-vs-004"></a>

### C4V-VS-004: Mögliche Übergabe noch offen

**Hinweis.** C4visual meldet: Der Prozess „…“ liest …, was „…“ schreibt, doch „…“ sagt nicht, ob er an ihn übergibt. Startet „…“ nach „…“, ihn bei „triggers“ ergänzen; läuft einer der beiden innerhalb eines Schritts des anderen, ihn an diesem Schritt mit „calls“ nennen; sonst „…“ bei „notTriggers“ ergänzen, das beantwortet den Hinweis dauerhaft.

**Was das heißt:** Dieser Prozess schreibt Bewegungsdaten, die ein anderer Prozess auf demselben oder einem späteren Abschnitt des Wertstroms liest. Noch ist nicht erfasst, ob er an ihn übergibt.

**Warum es wichtig ist:** Solange das offen ist, zeigt die Prozesslandkarte die Übergabe höchstens als Vermutung. Wer den Prozess ändert, weiß nicht sicher, wen es betrifft.

**So beheben Sie es:**

- Der andere Prozess startet danach: Tragen Sie ihn als Nachfolger ein.
- Der andere Prozess läuft vor diesem: Tragen Sie dort diesen als Nachfolger ein.
- Dazwischen läuft noch ein Prozess: Tragen Sie die Nachfolger der Reihe nach ein.
- Einer der beiden läuft innerhalb eines Schritts des anderen: Verknüpfen Sie diesen Schritt mit ihm.
- Es gibt keine Übergabe: Geben Sie an, dass der andere kein Nachfolger ist. Dann kommt der Hinweis nicht wieder.
- An einem Schritt stehen die falschen Daten: Berichtigen Sie den Schritt.

<a id="c4v-vs-005"></a>

### C4V-VS-005: Abschnitt ohne Prozess

**Hinweis.** C4visual meldet: Auf dem Abschnitt „…“ des Wertstroms „…“ liegt kein Prozess, die Prozesslandkarte zeigt dort eine leere Spalte. Einen Prozess mit „stage“ darauf legen oder den Abschnitt entfernen.

**Was das heißt:** Auf diesem Abschnitt des Wertstroms liegt kein Prozess. Archivierte Prozesse zählen nicht.

**Warum es wichtig ist:** Die Prozesslandkarte hat dort eine leere Spalte. Entweder fehlt dort noch ein Prozess, oder es gibt den Abschnitt gar nicht.

**So beheben Sie es:**

- Der passende Prozess ist schon erfasst: Ordnen Sie ihn diesem Abschnitt zu. Liegt er schon auf einem anderen Abschnitt dieses Wertstroms, zählt nur der zuerst eingetragene.
- Der Prozess fehlt noch: Klären Sie, welche Abteilung hier arbeitet, und erfassen Sie ihn.
- Den Abschnitt gibt es in Ihrem Unternehmen nicht: Entfernen Sie ihn aus dem Wertstrom und auch bei Prozessen, die ihn noch nennen, etwa bei archivierten.

<a id="c4v-vs-006"></a>

### C4V-VS-006: Kernprozess auf keinem Wertstrom

**Hinweis.** C4visual meldet: Der Kernprozess „…“ liegt auf keinem Wertstrom, daher zeigt ihn die Prozesslandkarte abseits der Abschnitte. Ihn mit „stage“ auf einen Abschnitt legen, ihm die Kategorie support oder management geben oder, wenn er innerhalb eines Schritts eines Prozesses auf einem Abschnitt läuft, ihn an diesem Schritt mit „calls“ nennen.

**Was das heißt:** Dieser Prozess gilt als Kernprozess, liegt aber auf keinem Abschnitt eines Wertstroms. Ein Prozess ohne Kategorie zählt auch als Kernprozess.

**Warum es wichtig ist:** Die Prozesslandkarte zeigt ihn abseits. Niemand sieht, an welcher Stelle er zur Leistung für den Kunden beiträgt.

**So beheben Sie es:**

- Er gehört zu einem Wertstrom: Ordnen Sie ihn dem passenden Abschnitt zu.
- Er unterstützt oder steuert nur: Geben Sie ihm die Kategorie Unterstützungsprozess oder Managementprozess.
- Er läuft innerhalb eines Schritts eines anderen Prozesses, der auf einem Abschnitt liegt: Verknüpfen Sie diesen Schritt mit ihm.
- Er wird nicht mehr ausgeführt: Archivieren Sie ihn.

<a id="c4v-vs-007"></a>

### C4V-VS-007: Nachfolger eingetragen und abgelehnt

**Warnung.** C4visual meldet: Der Prozess „…“ nennt „…“ sowohl bei „triggers“ als auch bei „notTriggers“. Es gilt „triggers“: einen der beiden Einträge entfernen.

**Was das heißt:** Derselbe Prozess ist hier als Nachfolger eingetragen und zugleich als „kein Nachfolger“. C4visual behandelt ihn als Nachfolger.

**Warum es wichtig ist:** Die beiden Einträge widersprechen sich. Vielleicht zeigt die Prozesslandkarte eine Übergabe, die es nicht gibt.

**So beheben Sie es:**

- Der andere Prozess startet nach diesem: Entfernen Sie den Eintrag, dass er kein Nachfolger ist.
- Er startet nicht danach: Entfernen Sie ihn bei den Nachfolgern.

<a id="c4v-vs-008"></a>

### C4V-VS-008: Wertstrom ohne Abschnitte

**Warnung.** C4visual meldet: Der Wertstrom „…“ hat keine Abschnitte, darum kann kein Prozess darauf liegen. Seine Abschnitte mit „stage“ in der Reihenfolge des Ablaufs ergänzen.

**Was das heißt:** Für diesen Wertstrom sind keine Abschnitte erfasst. Prozesse werden aber immer einem Abschnitt zugeordnet.

**Warum es wichtig ist:** Kein Prozess kann auf diesem Wertstrom liegen, und die Prozesslandkarte bleibt für ihn leer.

**So beheben Sie es:**

- Ergänzen Sie die Abschnitte in der Reihenfolge des Ablaufs, zum Beispiel Angebot, Auftrag, Versand.
- Der Wertstrom ist doppelt oder wird nicht gebraucht: Entfernen Sie ihn.

<a id="c4v-vs-009"></a>

### C4V-VS-009: Archivierter Prozess als Nachfolger

**Warnung.** C4visual meldet: Der Prozess „…“ nennt bei „triggers“ den archivierten Prozess „…“. Ein archivierter Prozess ist kein Nachfolger, die Übergabe endet hier. Den Eintrag entfernen, einen anderen Nachfolger nennen oder „…“ wiederherstellen.

**Was das heißt:** Dieser Prozess nennt einen Nachfolger, der archiviert ist, also nicht mehr ausgeführt wird. C4visual zählt ihn nicht als Nachfolger.

**Warum es wichtig ist:** Die Übergabe endet hier. Niemand sieht, wer die Arbeit jetzt weiterführt.

**So beheben Sie es:**

- Ein anderer Prozess hat ihn abgelöst: Tragen Sie diesen als Nachfolger ein, und entfernen Sie den archivierten.
- Danach kommt nichts mehr: Entfernen Sie den Eintrag.
- Der archivierte Prozess läuft doch noch: Stellen Sie ihn wieder her.

<a id="c4v-vs-010"></a>

### C4V-VS-010: Schritt abseits des Zielbilds

**Hinweis.** C4visual meldet: Der Schritt „…“ des Prozesses „…“ auf dem Abschnitt „…“ läuft in „…“, abweichend vom Zielbild des Wertstroms (…: …). Den Schritt mit einem erwarteten System verknüpfen oder das Zielbild anpassen, wenn es nicht mehr gilt.

**Was das heißt:** Für diesen Wertstrom oder diesen Abschnitt ist festgelegt, in welchen Systemen gearbeitet werden soll oder in welchen nicht. Das ist das Zielbild. Dieser Schritt läuft in einem System, das nicht dazu passt.

**Warum es wichtig ist:** Hier weicht die tägliche Arbeit von dem ab, was das Unternehmen erreichen will. Das kann zum Beispiel eine Tabelle sein, die neben den Systemen geführt wird.

**So beheben Sie es:**

- Der Schritt läuft wirklich dort: Planen Sie den Wechsel in ein System des Zielbilds. Der Hinweis bleibt, bis der Schritt dort läuft.
- Am Schritt steht das falsche System: Berichtigen Sie es.
- Der Prozess liegt auf dem falschen Abschnitt: Ordnen Sie ihn dem richtigen zu.
- Beim System fehlt die Kategorie, oder sie ist falsch: Berichtigen Sie sie beim System. Das Zielbild kann auch ganze Kategorien nennen.
- Das Zielbild gilt so nicht mehr: Lassen Sie es anpassen, für den Wertstrom oder nur für diesen Abschnitt.

<!-- /codes -->
