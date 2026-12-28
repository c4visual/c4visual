---
outline: 2
---

# Diagnosen

<p class="lead">Jeder Befund von C4visual nach seinem Code: was er bedeutet, wie ernst er ist und wie Sie ihn beheben.</p>

C4visual prüft das ganze Modell jedes Mal, wenn es eine Version übersetzt. Jeder Befund hat einen festen Code
wie `C4V-MD-001`, eine Schwere und eine Meldung auf Deutsch oder Englisch. Der Code ändert sich nie und wird
nie neu vergeben. Sie können also nach ihm suchen, danach filtern und ihn in einem Ticket nennen.

Diese Seite sagt zu jedem Code, was er heißt, warum er wichtig ist und wie Sie ihn beheben. In den Meldungen steht
… für die Namen aus Ihrem Modell. Die [Sprachspezifikation](../../reference/language-specification.md#15-diagnostics) (englisch) nennt jede Regel genau.

## Schwere

| Schwere | Bedeutet | Was geschieht |
|---|---|---|
| **Fehler** | Das Modell ist hier falsch oder unvollständig | Eine Änderung, die einen Fehler hinzufügt, wird abgelehnt, auf jedem Weg: Editor, Formular, Hochladen, Import, MCP oder git push. Fehler, die schon da sind, halten andere Änderungen nicht auf. |
| **Warnung** | Wahrscheinlich ist etwas falsch oder fehlt | Überall sichtbar, hält nie eine Änderung auf. `c4visual validate --max-warnings <n>` lässt einen CI-Lauf ab einer Anzahl scheitern. |
| **Hinweis** | Gut zu wissen, oft eine Lücke für später | Hält nie eine Änderung auf. |

## Wo Befunde stehen

- **„Diagnosen“** in der App listet jeden Befund der Version, die Sie ansehen, nach Schwere oder Abteilung
  gefiltert. Das Management sieht die Zahlen, Key-User die Befunde ihrer Abteilung, Experten alle. In einer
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
| [C4V-SYN-002](#c4v-syn-002) | Warnung | undefined |
| [C4V-SYN-003](#c4v-syn-003) | Fehler | undefined |
| [C4V-SYN-004](#c4v-syn-004) | Fehler | undefined |
| [C4V-SYN-005](#c4v-syn-005) | Fehler | undefined |
| [C4V-SYN-006](#c4v-syn-006) | Fehler | undefined |
| [C4V-SYN-007](#c4v-syn-007) | Fehler | undefined |

<a id="c4v-syn-001"></a>

### C4V-SYN-001: Text unvollständig oder an falscher Stelle

**Fehler.** C4visual meldet: Syntaxfehler bei „…“: Die Anweisung ist hier unvollständig oder nicht erlaubt. Erwartet: ….

**Was das heißt:** An dieser Stelle kann C4visual die Datei nicht lesen. Entweder fehlt etwas, zum Beispiel eine Klammer oder ein Anführungszeichen, oder eine Angabe steht, wo sie nicht hingehört.

**Warum es wichtig ist:** Was dort steht, kann in den Ansichten fehlen, und oft folgen daraus weitere Fehler. Eine Änderung mit einem neuen Fehler wird nicht gespeichert.

**So beheben Sie es:**

- Beginnen Sie mit dem ersten Fehler der Datei. Die folgenden verschwinden oft mit ihm.
- Lesen Sie in der Meldung, was hier erwartet wird, und sehen Sie auch in die Zeile davor.
- Ist die Angabe richtig geschrieben, gehört sie in einen anderen Block.

<a id="c4v-syn-002"></a>

### C4V-SYN-002: undefined

**Warnung.** C4visual meldet: „…“ steht mehrfach in diesem Block. Nur die erste Anweisung gilt, diese wird ignoriert.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-syn-003"></a>

### C4V-SYN-003: undefined

**Fehler.** C4visual meldet: Unbekanntes Zeichen „…“. Außerhalb von Text in Anführungszeichen kennt die Sprache nur die Buchstaben A–Z ohne Umlaute und Akzente (ä, ö, ü, ß als ae, oe, ue, ss schreiben), Ziffern und Unterstriche; Text steht in geraden Anführungszeichen ("…"), und Anweisungen brauchen kein „;“ am Ende.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-syn-004"></a>

### C4V-SYN-004: undefined

**Fehler.** C4visual meldet: „…“ ist ein Schlüsselwort der Sprache und kann hier nicht als ID stehen. Eine andere ID wählen, zum Beispiel „…“; als Schlüssel in „properties“ in Anführungszeichen schreiben ("…").

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-syn-005"></a>

### C4V-SYN-005: undefined

**Fehler.** C4visual meldet: Blöcke sind hier tiefer als … Ebenen verschachtelt. Die Datei wird nur bis zu diesem Block gelesen, der Rest bleibt unberücksichtigt. Weniger Ebenen verwenden, zum Beispiel im Baum der Fähigkeiten.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-syn-006"></a>

### C4V-SYN-006: undefined

**Fehler.** C4visual meldet: Diese Datei kann nicht gelesen werden: Einer ihrer Texte ist zu lang (mehrere Millionen Zeichen). Die ganze Datei bleibt unberücksichtigt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-syn-007"></a>

### C4V-SYN-007: undefined

**Fehler.** C4visual meldet: Die Klammern einer Formel sind hier tiefer als … Ebenen verschachtelt. Die Datei wird nur bis zu dieser Klammer gelesen, der Rest bleibt unberücksichtigt. Die Formel mit weniger Klammern schreiben.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## REF: Verweise

Ein Name in einer Datei zeigt ins Leere oder auf etwas von der falschen Art. Die Meldung schlägt den ähnlichsten Namen vor, wenn es einen gibt. Die Regeln: [Spezifikation](../../reference/language-specification.md#4-names-namespaces-and-references) (englisch).

<!-- codes: REF, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-REF-001](#c4v-ref-001) | Fehler | Verweis auf etwas, das es nicht gibt |
| [C4V-REF-002](#c4v-ref-002) | Fehler | undefined |
| [C4V-REF-003](#c4v-ref-003) | Fehler | undefined |

<a id="c4v-ref-001"></a>

### C4V-REF-001: Verweis auf etwas, das es nicht gibt

**Fehler.** C4visual meldet: Unbekannter Verweis: „…“ wurde nicht gefunden.

**Was das heißt:** Ein Eintrag nennt etwas, zum Beispiel ein System, Daten oder eine Abteilung. Unter diesem Namen gibt es das hier nicht.

**Warum es wichtig ist:** C4visual weiß nicht, was gemeint ist. Andere Prüfungen lassen den Verweis aus, und Probleme an dieser Stelle bleiben verborgen. Eine Änderung mit einem neuen Fehler wird nicht gespeichert.

**So beheben Sie es:**

- Prüfen Sie die Schreibweise. Oft schlägt die Meldung den richtigen Namen vor.
- Gehört das Gemeinte zu einem System oder zu einer anderen Abteilung, schreiben Sie den ganzen Pfad, zum Beispiel `erp.pps`.
- Ist es noch nicht erfasst, legen Sie es zuerst an. Gemeinsame Systeme und Daten legt die IT im Katalog an.
- Wurde es umbenannt oder gelöscht, ändern oder entfernen Sie den Verweis.

<a id="c4v-ref-002"></a>

### C4V-REF-002: undefined

**Fehler.** C4visual meldet: „…“ hat hier den falschen Typ (…). Bei „…“ erlaubt: ….

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-ref-003"></a>

### C4V-REF-003: undefined

**Fehler.** C4visual meldet: Eine Beziehung im System „…“ verweist auf „…“, einen Teil eines anderen Systems. Eine Beziehung (-&gt;) verbindet nur Teile des eigenen Systems; Systeme werden über eine Schnittstelle verbunden.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## ID: IDs

Eine ID ist doppelt vergeben oder passt nicht zu den Regeln für Namen. IDs sind feste Schlüssel: Benennen Sie eine mit dem Umbenennen des Editors (F2) um, das jeden Verweis mitändert. Die Regeln: [Spezifikation](../../reference/language-specification.md#4-names-namespaces-and-references) (englisch).

<!-- codes: ID, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-ID-001](#c4v-id-001) | Fehler | undefined |
| [C4V-ID-002](#c4v-id-002) | Hinweis | undefined |
| [C4V-ID-003](#c4v-id-003) | Fehler | undefined |

<a id="c4v-id-001"></a>

### C4V-ID-001: undefined

**Fehler.** C4visual meldet: Die ID „…“ ist doppelt vergeben: Sie ist bereits in „…“ deklariert.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-id-002"></a>

### C4V-ID-002: undefined

**Hinweis.** C4visual meldet: Die ID „…“ folgt nicht der Schreibweise lower_snake_case (Kleinbuchstaben, Ziffern und Unterstriche).

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-id-003"></a>

### C4V-ID-003: undefined

**Fehler.** C4visual meldet: Die Abteilung „…“ hat dieselbe ID wie das Katalogelement „…“. Dadurch wären Verweise mit Punkt-Pfad mehrdeutig. Bitte eine der beiden IDs umbenennen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## FILE: Dateien und Ablage

Eine Datei oder ein Block steht im Workspace an der falschen Stelle. Die Regeln: [Spezifikation](../../reference/language-specification.md#3-files-and-workspace-layout) (englisch).

<!-- codes: FILE, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-FILE-001](#c4v-file-001) | Fehler | undefined |
| [C4V-FILE-002](#c4v-file-002) | Fehler | undefined |
| [C4V-FILE-003](#c4v-file-003) | Fehler | undefined |
| [C4V-FILE-004](#c4v-file-004) | Fehler | undefined |
| [C4V-FILE-005](#c4v-file-005) | Fehler | undefined |
| [C4V-FILE-006](#c4v-file-006) | Warnung | undefined |

<a id="c4v-file-001"></a>

### C4V-FILE-001: undefined

**Fehler.** C4visual meldet: Die Abteilung „…“ steht im Ordner „departments/…/“. Die ID im Block muss dem Ordnernamen entsprechen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-file-002"></a>

### C4V-FILE-002: undefined

**Fehler.** C4visual meldet: „… …“ ist an dieser Stelle nicht erlaubt. Katalogelemente gehören nach „catalog/“ (in Abteilungsdateien nur mit „local“), Abteilungen in ihren Ordner unter „departments/“, die Dokumente einer Abteilung in deren Block „department“.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-file-003"></a>

### C4V-FILE-003: undefined

**Fehler.** C4visual meldet: Die Abteilung „…“ muss genau einmal mit Anzeigenamen deklariert werden. Weitere Blöcke ohne Namen ergänzen diese Deklaration nur.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-file-004"></a>

### C4V-FILE-004: undefined

**Fehler.** C4visual meldet: Ein Ergänzungsblock der Abteilung „…“ setzt „…“. Das darf nur die Deklaration mit Anzeigenamen; deren Wert bleibt gültig.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-file-005"></a>

### C4V-FILE-005: undefined

**Fehler.** C4visual meldet: „…“ fehlt oder gibt keine unterstützte DSL-Version an („dslVersion“: „…“; unterstützt: …). Bis dahin wird nichts weiter geprüft.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-file-006"></a>

### C4V-FILE-006: undefined

**Warnung.** C4visual meldet: Die Datei „…“ liegt außerhalb der Workspace-Ordner und wird ignoriert. .c4v-Dateien gehören nach „catalog/“ oder „departments/&lt;Abteilung&gt;/“, .bpmn-Dateien nach „departments/&lt;Abteilung&gt;/“.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## ORG: Organisation

Das Unternehmen und seine Abteilungen ergeben keinen einheitlichen Baum. Die Regeln: [Spezifikation](../../reference/language-specification.md#6-organization-and-actors) (englisch).

<!-- codes: ORG, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-ORG-001](#c4v-org-001) | Fehler | undefined |
| [C4V-ORG-002](#c4v-org-002) | Fehler | undefined |

<a id="c4v-org-001"></a>

### C4V-ORG-001: undefined

**Fehler.** C4visual meldet: Zirkelbezug in der Abteilungshierarchie (partOf): ….

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-org-002"></a>

### C4V-ORG-002: undefined

**Fehler.** C4visual meldet: Es muss genau ein Unternehmen (company) deklariert sein, gefunden: ….

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## SYS: Systeme

Einem System fehlt, wonach eine Prüfung der Architektur zuerst fragt. Die Regeln: [Spezifikation](../../reference/language-specification.md#7-systems) (englisch).

<!-- codes: SYS, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-SYS-001](#c4v-sys-001) | Warnung | undefined |
| [C4V-SYS-002](#c4v-sys-002) | Hinweis | undefined |

<a id="c4v-sys-001"></a>

### C4V-SYS-001: undefined

**Warnung.** C4visual meldet: Für das System „…“ ist keine verantwortliche Abteilung (owner) angegeben.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-sys-002"></a>

### C4V-SYS-002: undefined

**Hinweis.** C4visual meldet: Das System „…“ wird von keiner Rolle, keinem Akteur, keiner Abteilung und keinem Prozess genutzt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## VAL: Werte und Eigenschaften

Ein Wert liegt außerhalb dessen, was eine Anweisung oder eine Eigenschaft erlaubt. VAL-008 und VAL-009 hängen von einem Datum ab: Sie erscheinen auf der Seite „Diagnosen“ und mit `c4visual validate` (`--today` setzt das Datum), nie beim Übersetzen der Dateien allein. Die VS-Code-Erweiterung zeigt sie darum nicht. Die Regeln: [Spezifikation](../../reference/language-specification.md#5-common-attributes) (englisch).

<!-- codes: VAL, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-VAL-001](#c4v-val-001) | Fehler | undefined |
| [C4V-VAL-002](#c4v-val-002) | Hinweis | undefined |
| [C4V-VAL-003](#c4v-val-003) | Warnung | undefined |
| [C4V-VAL-004](#c4v-val-004) | Warnung | undefined |
| [C4V-VAL-005](#c4v-val-005) | Warnung | undefined |
| [C4V-VAL-006](#c4v-val-006) | Warnung | undefined |
| [C4V-VAL-007](#c4v-val-007) | Hinweis | undefined |
| [C4V-VAL-008](#c4v-val-008) | Hinweis | undefined |
| [C4V-VAL-009](#c4v-val-009) | Hinweis | undefined |

<a id="c4v-val-001"></a>

### C4V-VAL-001: undefined

**Fehler.** C4visual meldet: „…“ ist kein gültiger Wert für „…“ und wird ignoriert. Erlaubt: ….

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-val-002"></a>

### C4V-VAL-002: undefined

**Hinweis.** C4visual meldet: „…“ ist keine bekannte Systemkategorie und bestimmt daher weder das Symbol noch die Standard-ISA-95-Ebene. Eigene Kategorien sind erlaubt; bitte die Schreibweise prüfen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-val-003"></a>

### C4V-VAL-003: undefined

**Warnung.** C4visual meldet: „…“ steht nicht in der Werteskala der Eigenschaft „…“ und wird daher nicht eingestuft. Werte von niedrig bis hoch: ….

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-val-004"></a>

### C4V-VAL-004: undefined

**Warnung.** C4visual meldet: Die Werteskala der Eigenschaft „…“ ist bereits in „…“ deklariert; nur die erste Deklaration gilt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-val-005"></a>

### C4V-VAL-005: undefined

**Warnung.** C4visual meldet: Die Eigenschaft „…“ erwartet …; „…“ ist das nicht.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-val-006"></a>

### C4V-VAL-006: undefined

**Warnung.** C4visual meldet: „…“ ist kein bekannter Wert der Eigenschaft „…“. Bekannte Werte: …. Eigene Werte legt eine Werteskala (propertyScale) fest.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-val-007"></a>

### C4V-VAL-007: undefined

**Hinweis.** C4visual meldet: Das System „…“ ist als abgekündigt geführt (lifecycle end_of_life), aber Prozesse nutzen es noch.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-val-008"></a>

### C4V-VAL-008: undefined

**Hinweis.** C4visual meldet: Der Herstellersupport für das System „…“ endete am …, aber Prozesse nutzen es noch.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-val-009"></a>

### C4V-VAL-009: undefined

**Hinweis.** C4visual meldet: Der Vertrag für „…“ endet am … und liegt damit innerhalb der Kündigungsfrist (Monate: …).

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## MD: Stammdaten und Bewegungsdaten

Die Regeln der Stammdaten: genau ein führendes System je Datengruppe, und die Daten erreichen die Systeme, die sie nutzen. Die Regeln: [Spezifikation](../../reference/language-specification.md#8-stammdaten-and-transaction-data) (englisch).

<!-- codes: MD, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-MD-001](#c4v-md-001) | Fehler | Stammdaten ohne führendes System |
| [C4V-MD-002](#c4v-md-002) | Fehler | undefined |
| [C4V-MD-003](#c4v-md-003) | Warnung | Stammdaten ohne Schnittstelle |
| [C4V-MD-004](#c4v-md-004) | Warnung | undefined |
| [C4V-MD-005](#c4v-md-005) | Fehler | undefined |
| [C4V-MD-006](#c4v-md-006) | Fehler | undefined |
| [C4V-MD-007](#c4v-md-007) | Fehler | undefined |
| [C4V-MD-008](#c4v-md-008) | Hinweis | undefined |
| [C4V-MD-009](#c4v-md-009) | Hinweis | undefined |
| [C4V-MD-010](#c4v-md-010) | Hinweis | undefined |

<a id="c4v-md-001"></a>

### C4V-MD-001: Stammdaten ohne führendes System

**Fehler.** C4visual meldet: Für die Stammdaten „…“ ist kein führendes System festgelegt. Jede Datengruppe braucht genau eines.

**Was das heißt:** Für diese Stammdaten oder eine ihrer Datengruppen ist nicht festgelegt, in welchem System sie maßgeblich gepflegt werden. Jede Datengruppe braucht genau ein führendes System.

**Warum es wichtig ist:** Stehen in zwei Systemen verschiedene Angaben, kann niemand sagen, welche gilt. Eine Änderung mit einem neuen Fehler wird nicht gespeichert.

**So beheben Sie es:**

- Tragen Sie das System ein, in dem die Daten gepflegt werden und aus dem die anderen sie bekommen.
- Werden sie in mehreren Systemen gepflegt, entscheiden Sie mit den Abteilungen, welches gilt.
- Führt für einen Teil der Angaben ein anderes System, teilen Sie die Stammdaten in Datengruppen auf.
- Entstehen die Daten bei jedem Vorgang neu, wie ein Auftrag, erfassen Sie sie als Bewegungsdaten.

<a id="c4v-md-002"></a>

### C4V-MD-002: undefined

**Fehler.** C4visual meldet: Für die Stammdaten „…“ sind mehrere führende Systeme festgelegt (…). Jede Datengruppe braucht genau eines.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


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

### C4V-MD-004: undefined

**Warnung.** C4visual meldet: Das führende System „…“ für die Stammdaten „…“ ist ein lokales, noch nicht geprüftes Element (Schatten-IT).

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-md-005"></a>

### C4V-MD-005: undefined

**Fehler.** C4visual meldet: Die Stammdaten „…“ haben Datengruppen. „leading“ und „maintainedBy“ gehören dann in die Gruppen, nicht auf die Objektebene.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-md-006"></a>

### C4V-MD-006: undefined

**Fehler.** C4visual meldet: Das Feld „…“ steht auf der Objektebene der Stammdaten „…“, die Datengruppen haben. Felder gehören dann in eine Gruppe, sonst hat das Feld kein führendes System.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-md-007"></a>

### C4V-MD-007: undefined

**Fehler.** C4visual meldet: Zirkelbezug bei den Bewegungsdaten (partOf): …. Eine Position kann nicht ihr eigener Kopf sein.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-md-008"></a>

### C4V-MD-008: undefined

**Hinweis.** C4visual meldet: Die Bewegungsdaten „…“ haben Felder, aber kein eigenes Schlüsselfeld. Die Felder, die einen Satz bestimmen, mit „key“ kennzeichnen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-md-009"></a>

### C4V-MD-009: undefined

**Hinweis.** C4visual meldet: Der Schlüssel „…“ der Stammdaten „…“ nennt keines ihrer Schlüsselfelder. Das Feld dieses Namens mit „key“ kennzeichnen oder anlegen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-md-010"></a>

### C4V-MD-010: undefined

**Hinweis.** C4visual meldet: Der Eintrag „…“ in „attributes“ von „…“ heißt wie das Feld „…“. Das Feld beschreibt ihn schon: den Eintrag entfernen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## IF: Schnittstellen

Eine Schnittstelle überträgt nichts, verbindet ein System mit sich selbst oder wird von Hand bedient. Die Regeln: [Spezifikation](../../reference/language-specification.md#9-interfaces) (englisch).

<!-- codes: IF, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-IF-001](#c4v-if-001) | Warnung | undefined |
| [C4V-IF-002](#c4v-if-002) | Hinweis | undefined |
| [C4V-IF-003](#c4v-if-003) | Fehler | undefined |

<a id="c4v-if-001"></a>

### C4V-IF-001: undefined

**Warnung.** C4visual meldet: Die Schnittstelle „…“ überträgt keine Daten: Es fehlt „carries“.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-if-002"></a>

### C4V-IF-002: undefined

**Hinweis.** C4visual meldet: „…“ ist eine manuelle Schnittstelle: Die Daten werden von Hand übertragen. Automatisierung prüfen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-if-003"></a>

### C4V-IF-003: undefined

**Fehler.** C4visual meldet: Die Schnittstelle „…“ verbindet „…“ mit sich selbst. Quelle und Ziel müssen verschieden sein.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## LOC: Lokale Elemente (Schatten-IT)

Die eigenen Werkzeuge einer Abteilung warten auf die Prüfung durch einen Experten: in den Katalog übernehmen oder einem Element zuordnen, das dort schon steht. Die Regeln: [Spezifikation](../../reference/language-specification.md#14-merge-semantics) (englisch).

<!-- codes: LOC, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-LOC-001](#c4v-loc-001) | Warnung | Lokales Element, noch nicht geprüft |
| [C4V-LOC-002](#c4v-loc-002) | Warnung | undefined |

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

### C4V-LOC-002: undefined

**Warnung.** C4visual meldet: Das lokale Element „…“ ähnelt dem Katalogelement „…“. Falls beide dasselbe sind: zuordnen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## PR: Prozesse und BPMN

Die Schritte der Prozesse, ihr BPMN-Diagramm und wie Daten entlang des Ablaufs von System zu System kommen. PR-003, der Medienbruch, ist der Befund, den Abteilungen sich zuerst ansehen. PR-010 und PR-011 betreffen Schritte, die mit `calls` einen verknüpften Prozess nennen. Die Regeln: [Spezifikation](../../reference/language-specification.md#13-processes-and-bpmn-linking) (englisch).

<!-- codes: PR, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-PR-001](#c4v-pr-001) | Fehler | undefined |
| [C4V-PR-002](#c4v-pr-002) | Fehler | undefined |
| [C4V-PR-003](#c4v-pr-003) | Warnung | Medienbruch: Daten von Hand übergeben |
| [C4V-PR-004](#c4v-pr-004) | Hinweis | Aufgaben im Diagramm noch nicht verknüpft |
| [C4V-PR-005](#c4v-pr-005) | Warnung | undefined |
| [C4V-PR-006](#c4v-pr-006) | Fehler | undefined |
| [C4V-PR-007](#c4v-pr-007) | Fehler | undefined |
| [C4V-PR-008](#c4v-pr-008) | Hinweis | undefined |
| [C4V-PR-009](#c4v-pr-009) | Fehler | undefined |
| [C4V-PR-010](#c4v-pr-010) | Warnung | undefined |
| [C4V-PR-011](#c4v-pr-011) | Warnung | undefined |

<a id="c4v-pr-001"></a>

### C4V-PR-001: undefined

**Fehler.** C4visual meldet: Die BPMN-Datei „…“ des Prozesses „…“ wurde nicht gefunden.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-pr-002"></a>

### C4V-PR-002: undefined

**Fehler.** C4visual meldet: Im Prozess „…“ verweist ein Schritt oder eine Lane auf „…“, diese ID gibt es in „…“ aber nicht.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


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

### C4V-PR-005: undefined

**Warnung.** C4visual meldet: Im Prozess „…“ liest der Schritt „…“ die Daten „…“ in „…“, obwohl dieses System dafür weder führend noch als Nutzer eingetragen ist.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-pr-006"></a>

### C4V-PR-006: undefined

**Fehler.** C4visual meldet: Der Prozess „…“ hat keine BPMN-Datei, daher braucht der Schritt „…“ einen Namen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-pr-007"></a>

### C4V-PR-007: undefined

**Fehler.** C4visual meldet: Die BPMN-Datei „…“ des Prozesses „…“ lässt sich nicht lesen: …. Bis sie korrigiert ist, gilt die Reihenfolge der Schritte im Prozess.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-pr-008"></a>

### C4V-PR-008: undefined

**Hinweis.** C4visual meldet: Die BPMN-Datei „…“ wird von keinem Prozess genannt und daher nicht ausgewertet. Einem Prozess zuordnen („bpmn“) oder löschen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-pr-009"></a>

### C4V-PR-009: undefined

**Fehler.** C4visual meldet: Der Prozess „…“ enthält „… …“ mehrfach. Jeder Schritt und jede Lane braucht im Prozess eine eigene ID; diesen Eintrag entfernen oder ihm eine andere ID geben.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-pr-010"></a>

### C4V-PR-010: undefined

**Warnung.** C4visual meldet: Der Prozess „…“ ruft sich über seine Schritte selbst auf: …. Ein Prozess kann nicht Teil seines eigenen Schritts sein. Einen der Aufrufe („calls“) entfernen; startet der Prozess danach erneut, „triggers“ verwenden.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-pr-011"></a>

### C4V-PR-011: undefined

**Warnung.** C4visual meldet: Ein Schritt des Prozesses „…“ ruft den archivierten Prozess „…“ auf. Ein archivierter Prozess läuft nicht mehr, der Schritt ist damit nirgends beschrieben. Den Schritt mit einem anderen Prozess verknüpfen, die Verknüpfung entfernen oder „…“ wiederherstellen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## CAP: Fähigkeiten

Eine Fähigkeit, die kein System trägt. Die Regeln: [Spezifikation](../../reference/language-specification.md#10-capabilities) (englisch).

<!-- codes: CAP, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-CAP-001](#c4v-cap-001) | Hinweis | undefined |

<a id="c4v-cap-001"></a>

### C4V-CAP-001: undefined

**Hinweis.** C4visual meldet: Die Fähigkeit „…“ wird von keinem System und keinem Modul unterstützt (Lücke).

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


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
| [C4V-DOC-002](#c4v-doc-002) | Hinweis | undefined |
| [C4V-DOC-003](#c4v-doc-003) | Warnung | undefined |
| [C4V-DOC-004](#c4v-doc-004) | Warnung | undefined |
| [C4V-DOC-005](#c4v-doc-005) | Warnung | undefined |
| [C4V-DOC-006](#c4v-doc-006) | Warnung | undefined |

<a id="c4v-doc-001"></a>

### C4V-DOC-001: Dokument ohne gültigen Text

**Fehler.** C4visual meldet: Das Dokument „…“ hat keinen gültigen Text: ….

**Was das heißt:** Das Dokument ist eingetragen, aber C4visual weiß nicht, wo sein Text steht. Den Grund nennt die Meldung.

**Warum es wichtig ist:** Wer die Anleitung braucht, findet sie womöglich nicht. Eine Änderung mit einem neuen Fehler wird nicht gespeichert.

**So beheben Sie es:**

- Die Datei gibt es nicht: Prüfen Sie den Namen, auch Groß- und Kleinschreibung, oder legen Sie die Datei an.
- Die Datei liegt am falschen Ort: Sie muss auf `.md` enden und im Ordner der eigenen Abteilung liegen, bei einem Dokument des Katalogs im Ordner `catalog`.
- Es ist weder eine Datei noch eine Adresse genannt: Ergänzen Sie `file` für einen Text in C4visual oder `url` für einen Text in einem anderen System.
- Beides ist genannt: Entfernen Sie eines davon.
- Das Dokument wird nicht mehr gebraucht: Löschen Sie den Eintrag.

<a id="c4v-doc-002"></a>

### C4V-DOC-002: undefined

**Hinweis.** C4visual meldet: Kein Dokument nennt die Datei „…“, darum findet sie in der App niemand. Legen Sie ein „document“ an, das sie mit „file“ nennt, oder löschen Sie die Datei.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-doc-003"></a>

### C4V-DOC-003: undefined

**Warnung.** C4visual meldet: Das Dokument „…“ beschreibt den archivierten Prozess „…“. Ordnen Sie es dem Prozess zu, der ihn ablöst, oder löschen Sie es, wenn es niemand mehr braucht.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-doc-004"></a>

### C4V-DOC-004: undefined

**Warnung.** C4visual meldet: Das Dokument „…“ beschreibt den Schritt „…“ des Prozesses „…“, aber der Prozess hat keinen solchen Schritt. Ordnen Sie es dem richtigen Schritt oder dem ganzen Prozess zu.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-doc-005"></a>

### C4V-DOC-005: undefined

**Warnung.** C4visual meldet: Der Text in „…“ lässt sich nicht lesen: …. Alles andere wird wie gewohnt gelesen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-doc-006"></a>

### C4V-DOC-006: undefined

**Warnung.** C4visual meldet: Der Prozess „…“ auf dem Abschnitt „…“ hat keine Arbeitsanweisung, weder für den ganzen Prozess noch für einen seiner Schritte. Schreiben Sie eine, oder verlinken Sie sie mit „url“, wenn sie in einem anderen System liegt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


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
- Ist die direkte Verbindung so gewollt, bleibt die Warnung stehen. Sie verhindert nichts.

<!-- /codes -->

## KPI: Kennzahlen und Berichte

Kennzahlen (`measure`) und Berichte (`report`): ihre Definitionen, ihre Verbindung zu den Daten und ob das Werkzeug eines Berichts die Daten bekommt, die er zeigt. Die Regeln: [Spezifikation](../../reference/language-specification.md#measures-spec-11) (englisch).

<!-- codes: KPI, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-KPI-001](#c4v-kpi-001) | Warnung | undefined |
| [C4V-KPI-002](#c4v-kpi-002) | Hinweis | undefined |
| [C4V-KPI-003](#c4v-kpi-003) | Fehler | undefined |
| [C4V-KPI-004](#c4v-kpi-004) | Warnung | undefined |
| [C4V-KPI-005](#c4v-kpi-005) | Fehler | undefined |
| [C4V-KPI-006](#c4v-kpi-006) | Warnung | undefined |
| [C4V-KPI-007](#c4v-kpi-007) | Warnung | undefined |
| [C4V-KPI-008](#c4v-kpi-008) | Warnung | undefined |
| [C4V-KPI-009](#c4v-kpi-009) | Warnung | undefined |
| [C4V-KPI-010](#c4v-kpi-010) | Hinweis | undefined |
| [C4V-KPI-011](#c4v-kpi-011) | Warnung | undefined |
| [C4V-KPI-012](#c4v-kpi-012) | Warnung | undefined |
| [C4V-KPI-013](#c4v-kpi-013) | Warnung | undefined |
| [C4V-KPI-014](#c4v-kpi-014) | Fehler | undefined |
| [C4V-KPI-015](#c4v-kpi-015) | Warnung | undefined |

<a id="c4v-kpi-001"></a>

### C4V-KPI-001: undefined

**Warnung.** C4visual meldet: Die Kennzahl „…“ hat keine Definition: Es fehlt „description“. Ohne vereinbarte Definition versteht jeder etwas anderes darunter.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-002"></a>

### C4V-KPI-002: undefined

**Hinweis.** C4visual meldet: Die Kennzahl „…“ ist noch mit keinen Daten verknüpft: Kein „from“ nennt das Feld oder die Daten, aus denen sie berechnet wird, und keine „formula“ die Kennzahlen, aus denen sie berechnet wird.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-003"></a>

### C4V-KPI-003: undefined

**Fehler.** C4visual meldet: Die Kennzahl „…“ berechnet „…“ über „…“, das weder Zahl noch Betrag noch Menge ist. Dem Feld einen numerischen „type“ geben, ein numerisches Feld aggregieren oder mit „count“ oder „distinct“ zählen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-004"></a>

### C4V-KPI-004: undefined

**Warnung.** C4visual meldet: Der Pfad „…“ der Kennzahl „…“ zu „…“ beginnt bei „…“, nicht bei ihren Daten „…“ oder deren Kopf, und nennt so kein Feld der Datensätze, die die Kennzahl aggregiert. Den Pfad bei einem Feld von „…“ beginnen und dessen Bezügen mit „-&gt;“ folgen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-005"></a>

### C4V-KPI-005: undefined

**Fehler.** C4visual meldet: Zirkelbezug in den Formeln der Kennzahlen: …. Eine Kennzahl kann nicht aus sich selbst berechnet werden.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-006"></a>

### C4V-KPI-006: undefined

**Warnung.** C4visual meldet: Die Kennzahl „…“ wird aus den Stichtagsdaten „…“ berechnet, nennt aber kein „overTime“. Stichtagswerte werden nie über die Zeit summiert: Mit „overTime last“ (oder „first“, „average“) festlegen, welchen Wert ein Quartal oder ein Jahr zeigt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-007"></a>

### C4V-KPI-007: undefined

**Warnung.** C4visual meldet: Die Kennzahl „…“ nennt keine „time“, und ihre Daten „…“ haben … Datumsfelder statt genau eines. Unklar ist, nach welchem Datum die Kennzahl je Monat oder Jahr ausgewiesen wird. Das Datumsfeld mit „time“ nennen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-008"></a>

### C4V-KPI-008: undefined

**Warnung.** C4visual meldet: Die Kennzahlen „…“ und „…“ (Abteilung „…“) heißen beide „…“. Eine gemeinsame Definition vereinbaren oder die Namen unterscheiden.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-009"></a>

### C4V-KPI-009: undefined

**Warnung.** C4visual meldet: Die Kennzahl „…“ berechnet „…“ über „…“, dessen Einheit je Zeile in „…“ steht, aber kein „by“ gliedert nach dieser Einheit, sodass Werte verschiedener Einheiten addiert werden. „by“ mit dem Pfad zu „…“ ergänzen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-010"></a>

### C4V-KPI-010: undefined

**Hinweis.** C4visual meldet: Der Bericht „…“ läuft auf dem lokalen System „…“: Berichtswesen außerhalb des IT-Katalogs, etwa in Excel. Das Werkzeug in den Katalog übernehmen oder den Bericht auf ein Katalogsystem umstellen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-011"></a>

### C4V-KPI-011: undefined

**Warnung.** C4visual meldet: Das Feld „…“ von „…“ verweist auf Stammdaten, deren Schlüssel in „…“ geführt wird. „…“, wo die Datensätze von „…“ entstehen, führt diese Gruppe nicht, nutzt sie nicht und erhält sie über keine Schnittstelle: Es kann die Schlüssel nicht kennen. „…“ als Nutzer der Gruppe und die Schnittstelle eintragen, die sie liefert.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-012"></a>

### C4V-KPI-012: undefined

**Warnung.** C4visual meldet: Der Bericht „…“ zeigt Kennzahlen aus „…“, aber „…“ erhält diese Daten über keine Schnittstelle und erzeugt sie auch nicht. Die Schnittstelle eintragen, die „…“ an „…“ liefert.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-013"></a>

### C4V-KPI-013: undefined

**Warnung.** C4visual meldet: Die Kennzahl „…“ filtert „…“ mit „where“ auf „…“, das keiner der Werte des Felds ist (…), sodass der Filter dafür nichts bewirkt. Den Wert korrigieren oder in die Codeliste des Felds aufnehmen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-014"></a>

### C4V-KPI-014: undefined

**Fehler.** C4visual meldet: Die Kennzahl „…“ hat sowohl eine „formula“ als auch „from“ („…“). Eine Formel nimmt ihre Daten aus den Kennzahlen, die sie nennt: „from“ oder die Formel entfernen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-kpi-015"></a>

### C4V-KPI-015: undefined

**Warnung.** C4visual meldet: Die Kennzahl „…“ filtert mit „where“ auf „…“, ein Feld vom Typ „…“. Ein Filter behält oder verwirft Datensätze nach einer Liste von Werten und ist für Code- und Ja/Nein-Felder gedacht: Bei einem Betrag, einem Datum oder einem freien Text trifft er nur Datensätze mit genau diesem Wert. Auf ein Code- oder Ja/Nein-Feld filtern oder dem Feld den Typ „code“ geben.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## SRC: Datenquellen und Data Warehouse

Quelltabellen, das Data Warehouse und seine Ladungen, verglichen mit den führenden Systemen, der Herkunft der Daten und den Schnittstellen (der Datenhoheit). Verglichen wird auf der Ebene der Systeme. Die Regeln: [Spezifikation](../../reference/language-specification.md#physical-schemas-spec-12) (englisch).

<!-- codes: SRC, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-SRC-001](#c4v-src-001) | Warnung | undefined |
| [C4V-SRC-002](#c4v-src-002) | Warnung | undefined |
| [C4V-SRC-003](#c4v-src-003) | Warnung | undefined |
| [C4V-SRC-004](#c4v-src-004) | Warnung | undefined |
| [C4V-SRC-005](#c4v-src-005) | Warnung | Tabelle lädt ohne Schnittstelle |
| [C4V-SRC-006](#c4v-src-006) | Fehler | undefined |
| [C4V-SRC-007](#c4v-src-007) | Hinweis | undefined |
| [C4V-SRC-008](#c4v-src-008) | Fehler | undefined |
| [C4V-SRC-009](#c4v-src-009) | Hinweis | undefined |
| [C4V-SRC-010](#c4v-src-010) | Hinweis | undefined |
| [C4V-SRC-011](#c4v-src-011) | Warnung | undefined |
| [C4V-SRC-012](#c4v-src-012) | Hinweis | undefined |
| [C4V-SRC-013](#c4v-src-013) | Warnung | undefined |
| [C4V-SRC-014](#c4v-src-014) | Fehler | undefined |
| [C4V-SRC-015](#c4v-src-015) | Hinweis | undefined |
| [C4V-SRC-016](#c4v-src-016) | Warnung | undefined |
| [C4V-SRC-017](#c4v-src-017) | Warnung | undefined |
| [C4V-SRC-018](#c4v-src-018) | Warnung | undefined |
| [C4V-SRC-019](#c4v-src-019) | Warnung | undefined |
| [C4V-SRC-020](#c4v-src-020) | Hinweis | undefined |

<a id="c4v-src-001"></a>

### C4V-SRC-001: undefined

**Warnung.** C4visual meldet: Die Quelltabelle „…“ speichert „…“, aber ihr System „…“ führt diese Daten weder, erzeugt sie, konsumiert sie noch erhält sie über eine Schnittstelle. Eine solche Kopie hält niemand mit dem führenden System gleich. Erfassen Sie das System als Konsument und die Schnittstelle, die die Daten liefert, oder entfernen Sie die Daten aus der Tabelle.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-002"></a>

### C4V-SRC-002: undefined

**Warnung.** C4visual meldet: Die Spalte „…“ bildet ein Feld ab, dessen Pfad bei „…“ beginnt; ihre Tabelle „…“ hält (holds) aber weder diese Daten noch eine Position, deren Kopf sie sind. Der Pfad beginnt bei dem, was die Tabelle hält, oder die Tabelle nennt diese Daten mit „holds“.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-003"></a>

### C4V-SRC-003: undefined

**Warnung.** C4visual meldet: Die DWH-Tabelle „…“ lädt „…“ aus „…“, aber dessen System „…“ führt oder erzeugt diese Daten nicht. Laden Sie sie aus dem führenden System; erhält „…“ die Daten über eine Schnittstelle, ist es eine Kopie, nicht das führende System.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-004"></a>

### C4V-SRC-004: undefined

**Warnung.** C4visual meldet: Die Dimensionstabelle „…“ lädt aus mehreren Tabellen, aber „…“ hat keine Spalte für den Schlüssel von „…“ (…). Ihre Zeilen lassen sich den Zeilen der anderen Tabellen nicht zuordnen: Derselbe Datensatz käme doppelt oder gar nicht an. Ergänzen Sie die Schlüsselspalte mit „maps“.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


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

### C4V-SRC-006: undefined

**Fehler.** C4visual meldet: Zyklus in den Ladebeziehungen der Tabellen (loadsFrom): …. Eine Tabelle kann sich nicht über andere Tabellen aus sich selbst laden; nur das inkrementelle Laden aus der Tabelle selbst ist erlaubt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-007"></a>

### C4V-SRC-007: undefined

**Hinweis.** C4visual meldet: Die Faktentabelle „…“ hat keine Spalte für … (Schlüssel von „…“): Sie ist über dessen Granularität hinaus verdichtet, eine Zeile steht für mehrere Datensätze. Kennzahlen aus dieser Tabelle lassen sich nicht feiner aufschlüsseln als das, was sie behält.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-008"></a>

### C4V-SRC-008: undefined

**Fehler.** C4visual meldet: „…“ hat denselben physischen Namen wie „…“, verglichen in der Groß- und Kleinschreibung des SQL-Dialekts. Zwei Tabellen eines Schemas oder zwei Spalten einer Tabelle brauchen verschiedene Namen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-009"></a>

### C4V-SRC-009: undefined

**Hinweis.** C4visual meldet: Die Kennzahl „…“ nutzt das Feld „…“, aber keine Tabelle des Systems, das es führt oder erzeugt, hat eine Spalte dafür, obwohl eine Tabelle dieses Systems „…“ bereits speichert. Ergänzen Sie die Spalte mit „maps“, damit sich die Zahl bis zur Quelle verfolgen lässt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-010"></a>

### C4V-SRC-010: undefined

**Hinweis.** C4visual meldet: Die Faktentabelle „…“ hat keine Spalte für „…“, über das „…“ eine Dimension erreicht. Diese Dimension lässt sich an die Tabelle nicht anbinden. Ergänzen Sie die Spalte mit „maps“ (bei einem Surrogatschlüssel mit „references“).

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-011"></a>

### C4V-SRC-011: undefined

**Warnung.** C4visual meldet: Die Faktentabelle „…“ hat keine Spalte für „…“, die Zeit der Kennzahl „…“: Keine Spalte ohne „references“ bildet es ab. Ohne das Datum lässt sich die Kennzahl aus dieser Tabelle nicht über die Zeit auswerten, und die Datumsdimension lässt sich nicht verknüpfen. Ergänzen Sie die Datumsspalte neben dem Datumsschlüssel.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-012"></a>

### C4V-SRC-012: undefined

**Hinweis.** C4visual meldet: Die Dimensionstabelle „…“ hat einen Surrogatschlüssel (surrogate), aber keine Spalte mit dem fachlichen Schlüssel: Keine bildet ein Schlüsselfeld dessen ab, was die Tabelle hält. Ihre Zeilen lassen sich dann den Datensätzen der Quellsysteme nicht zuordnen, und kein Join über den fachlichen Schlüssel lässt sich ableiten. Ergänzen Sie eine Spalte, die das Schlüsselfeld abbildet.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-013"></a>

### C4V-SRC-013: undefined

**Warnung.** C4visual meldet: Die Spalte „…“ bildet dasselbe Feld „…“ ab wie „…“ in derselben Tabelle. Die Herkunft eines Werts wäre dann nicht eindeutig: Nur eine Spalte einer Tabelle bildet ein Feld ab.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-014"></a>

### C4V-SRC-014: undefined

**Fehler.** C4visual meldet: Das Schema „…“ beschreibt dasselbe physische Schema wie „…“ (dasselbe System, dieselbe Datenbank, derselbe Schemaname). Jedes physische Schema hat genau einen Block; die Tabellen gehören in „…“.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-015"></a>

### C4V-SRC-015: undefined

**Hinweis.** C4visual meldet: Der Pfad bei „maps“ der Spalte „…“ hat eine kürzere Schreibweise mit derselben Bedeutung: „…“. Ein Pfad über den Kopf einer Position beginnt beim Kopf, und ein letzter Schritt zum einzigen Schlüsselfeld des verwiesenen Objekts entfällt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-016"></a>

### C4V-SRC-016: undefined

**Warnung.** C4visual meldet: Woher die Spalte „…“ ihren Wert „…“ lädt, ist nicht eindeutig: aus …. Weder das führende System noch das erzeugende System noch das, was die Tabellen halten (holds), entscheidet zwischen ihnen. Laden Sie die Spalte aus einer dieser Tabellen oder aus dem führenden System.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-017"></a>

### C4V-SRC-017: undefined

**Warnung.** C4visual meldet: „…“ hat bei „…“ keine Bedeutung (Rolle der Tabelle: …). „dbt“ benennt das Modell einer Data-Warehouse-Tabelle, nie einer Quelltabelle; „landing“ gehört zu einem Quellschema, dessen Tabellen aus keiner Tabelle laden; „history“ und „kind date“ gehören zu einer Dimension; ein Surrogatschlüssel (surrogate) wird erzeugt und bildet nichts ab. Entfernen Sie die Angabe, oder ändern Sie, woraus sich die Rolle ergibt („holds“, „loadsFrom“).

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-018"></a>

### C4V-SRC-018: undefined

**Warnung.** C4visual meldet: Der dbt-Name „…“ der Tabelle „…“ …. Der dbt-Export benennt das Modell der Tabelle danach; er muss daher ein Name sein, den dbt annimmt, und in seinem System eindeutig.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-019"></a>

### C4V-SRC-019: undefined

**Warnung.** C4visual meldet: Die Spalte „…“ verweist (references) auf „…“, das keine Schlüsselspalte einer erlaubten Tabelle ist. Ein physischer Fremdschlüssel zeigt auf eine Schlüsselspalte einer anderen Tabelle desselben Systems oder einer Tabelle, die aus der Tabelle der Spalte lädt, auf die eigene Tabelle nur bei einer Eltern-Kind-Hierarchie; ein Join über eine andere Spalte wäre falsch.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-src-020"></a>

### C4V-SRC-020: undefined

**Hinweis.** C4visual meldet: Für das Schema „…“ ist kein SQL-Dialekt bekannt: Sein System ist kein Container mit einer bekannten Technologie (technology), und „dialect“ fehlt. MCP und das Kontextpaket geben dann die Join-Paare an, aber keinen SQL-Text.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->

## VS: Wertströme und Übergaben

Wertströme mit ihren Stufen, wo jeder Prozess darauf steht und an welche Prozesse er übergibt. VS-004, VS-005 und VS-006 erscheinen erst, wenn der Workspace einen Wertstrom hat. VS-010 vergleicht die Schritte mit dem Ziel ihrer Stufe (`expects`, `avoids`) und erscheint nur bei einem Wertstrom, der eines nennt. Die Regeln: [Spezifikation](../../reference/language-specification.md#value-streams-spec-13) (englisch).

<!-- codes: VS, written by scripts/diagnostics-page.mjs -->

| Code | Schwere | Was nicht stimmt |
|---|---|---|
| [C4V-VS-001](#c4v-vs-001) | Warnung | undefined |
| [C4V-VS-002](#c4v-vs-002) | Warnung | undefined |
| [C4V-VS-003](#c4v-vs-003) | Warnung | undefined |
| [C4V-VS-004](#c4v-vs-004) | Hinweis | undefined |
| [C4V-VS-005](#c4v-vs-005) | Hinweis | undefined |
| [C4V-VS-006](#c4v-vs-006) | Hinweis | undefined |
| [C4V-VS-007](#c4v-vs-007) | Warnung | undefined |
| [C4V-VS-008](#c4v-vs-008) | Warnung | undefined |
| [C4V-VS-009](#c4v-vs-009) | Warnung | undefined |
| [C4V-VS-010](#c4v-vs-010) | Hinweis | undefined |

<a id="c4v-vs-001"></a>

### C4V-VS-001: undefined

**Warnung.** C4visual meldet: Der Wertstrom „…“ hat zwei gleich benannte Abschnitte: „…“ und „…“. In der Prozesslandkarte sind sie nicht zu unterscheiden. Jedem Abschnitt einen eigenen Namen geben.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-002"></a>

### C4V-VS-002: undefined

**Warnung.** C4visual meldet: Der Prozess „…“ liegt auf zwei Abschnitten des Wertstroms „…“: Es gilt nur „…“, der zuerst geschriebene, „…“ wird ignoriert. Ein Prozess liegt je Wertstrom auf einem Abschnitt: die andere „stage“-Zeile entfernen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-003"></a>

### C4V-VS-003: undefined

**Warnung.** C4visual meldet: Der Prozess „…“ nennt sich selbst in „…“. Ein Prozess kann nicht an sich selbst übergeben, der Eintrag wird ignoriert. Ihn entfernen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-004"></a>

### C4V-VS-004: undefined

**Hinweis.** C4visual meldet: Der Prozess „…“ liest …, was „…“ schreibt, doch „…“ sagt nicht, ob er an ihn übergibt. Startet „…“ nach „…“, ihn bei „triggers“ ergänzen; läuft einer der beiden innerhalb eines Schritts des anderen, ihn an diesem Schritt mit „calls“ nennen; sonst „…“ bei „notTriggers“ ergänzen, das beantwortet den Hinweis dauerhaft.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-005"></a>

### C4V-VS-005: undefined

**Hinweis.** C4visual meldet: Auf dem Abschnitt „…“ des Wertstroms „…“ liegt kein Prozess, die Prozesslandkarte zeigt dort eine leere Spalte. Einen Prozess mit „stage“ darauf legen oder den Abschnitt entfernen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-006"></a>

### C4V-VS-006: undefined

**Hinweis.** C4visual meldet: Der Kernprozess „…“ liegt auf keinem Wertstrom, daher zeigt ihn die Prozesslandkarte abseits der Abschnitte. Ihn mit „stage“ auf einen Abschnitt legen, ihm die Kategorie support oder management geben oder, wenn er innerhalb eines Schritts eines Prozesses auf einem Abschnitt läuft, ihn an diesem Schritt mit „calls“ nennen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-007"></a>

### C4V-VS-007: undefined

**Warnung.** C4visual meldet: Der Prozess „…“ nennt „…“ sowohl bei „triggers“ als auch bei „notTriggers“. Es gilt „triggers“: einen der beiden Einträge entfernen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-008"></a>

### C4V-VS-008: undefined

**Warnung.** C4visual meldet: Der Wertstrom „…“ hat keine Abschnitte, darum kann kein Prozess darauf liegen. Seine Abschnitte mit „stage“ in der Reihenfolge des Ablaufs ergänzen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-009"></a>

### C4V-VS-009: undefined

**Warnung.** C4visual meldet: Der Prozess „…“ nennt bei „triggers“ den archivierten Prozess „…“. Ein archivierter Prozess ist kein Nachfolger, die Übergabe endet hier. Den Eintrag entfernen, einen anderen Nachfolger nennen oder „…“ wiederherstellen.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<a id="c4v-vs-010"></a>

### C4V-VS-010: undefined

**Hinweis.** C4visual meldet: Der Schritt „…“ des Prozesses „…“ auf dem Abschnitt „…“ läuft in „…“, abweichend vom Zielbild des Wertstroms (…: …). Den Schritt mit einem erwarteten System verknüpfen oder das Zielbild anpassen, wenn es nicht mehr gilt.

**Was das heißt:** 

**Warum es wichtig ist:** 

**So beheben Sie es:**


<!-- /codes -->
