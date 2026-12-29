# Konzepte

<p class="lead">Die Ideen hinter dem Modell: der Katalog und die Abteilungen, lokale Elemente, Stammdaten und ihre führenden Systeme, Prozesse und BPMN, Szenarien und Snapshots, Kennzahlen und die Datenschicht.</p>

Ein **Arbeitsbereich** ist die Menge der Dateien, die Ihre Unternehmensarchitektur beschreibt:
`.c4v`-Dateien in reinem Text und BPMN-2.0-Diagramme. In einer Installation ist er das
Git-Repository des Unternehmens, das C4visual verwaltet; auf Ihrem Rechner ist er ein Ordner oder ein
Klon dieses Repositorys. C4visual kompiliert alle Dateien eines Stands in ein Unternehmensmodell, die
Aufteilung auf Dateien ändert das Ergebnis also nie; der Ordner, in dem eine Datei liegt, entscheidet,
wem sie gehört.

Diese Seite erklärt die Konzepte; [Die Sprache .c4v](language.md) zeigt, wie Sie sie
schreiben, das [Tutorial](tutorial.md) baut einen Arbeitsbereich Schritt für Schritt auf,
und die [Sprachspezifikation](../../reference/language-specification.md) nennt jede Regel.

## Der Aufbau

```
c4visual.json                    workspace settings
catalog/**/*.c4v                 shared elements, kept by IT and the Experts
departments/<id>/**/*.c4v        one department each, kept by that department
departments/<id>/**/*.bpmn       the BPMN diagrams of that department's processes
**/*.md below these folders      the texts of documents (spec 1.6)
```

- **`c4visual.json`** enthält `{ "dslVersion": "0", "defaultLocale": "de" }`. Ohne diese Datei oder
  ohne eine unterstützte `dslVersion` wird nichts anderes kompiliert (C4V-FILE-005). `defaultLocale`
  ist die Sprache des Arbeitsbereichs, etwa der Meldungen der Kommandozeile. `workInstructionWarnings`
  sagt, welche Abteilungen bei einer fehlenden Arbeitsanweisung gewarnt werden (Spezifikation 1.7);
  Admins legen es in der App fest
  ([die Auswahl](../operate/customization.md#warnungen-bei-fehlenden-arbeitsanweisungen)).
- **Katalogdateien** deklarieren, was das Unternehmen gemeinsam nutzt: `company` (genau eines),
  `actor`, `system`, `masterData`, `transactionData`, `interface`, `capability`, `zone`, `asset`,
  `schema` (das physische Schema eines Systems mit seinen Tabellen und Spalten, Spezifikation 1.2,
  nach Konvention in `catalog/schemas/<system>.c4v`: siehe [physische Quellen und das Data
  Warehouse](#physische-quellen-und-das-data-warehouse)), `valueStream` (ein durchgehender Ablauf
  in geordneten Abschnitten, Spezifikation 1.3: siehe [Wertströme und Übergaben](value-streams.md)),
  `document` (eine Anleitung zu einem System oder einer Schnittstelle, Spezifikation 1.6: siehe [Dokumente](language.md#dokumente)) und `propertyScale`. Teilen Sie sie auf, wie
  Sie möchten; der Referenz-Arbeitsbereich nutzt eine Datei je Art (`systems.c4v`, `masterdata.c4v`,
  `interfaces.c4v` …). Eine `propertyScale` ordnet die Werte einer Eigenschaft vom niedrigsten zum
  höchsten, `propertyScale criticality "niedrig", "mittel", "hoch"`, und die Fähigkeiten-Heatmap
  stuft ihre Kacheln danach ab
  ([Spezifikation §5](../../reference/language-specification.md#5-common-attributes)). Ein Wert
  außerhalb der Skala ist C4V-VAL-003; in einer Abteilungsdatei ist die Skala C4V-FILE-002.
- **Bekannte Eigenschaften.** `properties { … }` nimmt jeden Schlüssel, aber eine Reihe von
  Schlüsseln ist nach Konvention typisiert
  ([Spezifikation §5](../../reference/language-specification.md#5-common-attributes)): `lifecycle`,
  `lifecycle_until`, `criticality`, `hosting`, `business_owner`, `it_owner`, `vendor_support_until`,
  `contract_end`, `notice_period_months`, `cost_per_year`, `users` und `disposition` an einem System
  (manche auch an Modulen, Schnittstellen, Fähigkeiten und Anlagen), `lifecycle`, `business_owner` und `review_status`
  an einem Prozess (siehe [Prozesse und BPMN](#prozesse-und-bpmn)) und `code` an einem Standort oder
  einer Gesellschaft: der Code, unter dem die Quellsysteme ihn speichern (eine Werksnummer, ein
  Buchungskreis; die Schlüsselspalte einer Tabelle mit `holds site`, Spezifikation 1.2). Die
  Vervollständigung des Editors bietet sie und ihre Werte innerhalb von `properties` an; die
  Ansichten zeigen sie als beschriftete Felder; ein fehlerhaftes Datum oder eine fehlerhafte Zahl ist
  C4V-VAL-005 und ein unbekannter Wert C4V-VAL-006, beides Warnungen. Daten haben die Form
  `YYYY-MM-DD`, `cost_per_year` ist eine reine Zahl in der Währung des Arbeitsbereichs: Ergänzen Sie
  `"currency": "CHF"` in `c4visual.json`, wenn diese nicht EUR ist. `"fiscalYearStart": 4` (ein
  Monat von 1 bis 12, standardmäßig Januar) legt den Monat fest, in dem Ihr Geschäftsjahr beginnt. Um
  für einen Schlüssel Ihre eigenen Worte zu verwenden, deklarieren Sie sie als seine `propertyScale`.
- **Abteilungsdateien** enthalten nur Blöcke `department <id> { … }`, und `<id>` ist der Ordnername
  (C4V-FILE-001). Genau ein Block trägt den Anzeigenamen, `department einkauf "Einkauf"`: die
  Deklaration. Eine große Abteilung kann in weiteren Dateien ihres Ordners Blöcke ohne Namen
  hinzufügen; diese Beiträge ergänzen Rollen, Prozesse und Ähnliches, aber nicht die Attribute der
  Deklaration (C4V-FILE-004).
- **BPMN-Dateien** liegen unterhalb des Ordners ihrer Abteilung, meist in `processes/`. Ein Prozess
  nennt seine Datei relativ zu seiner `.c4v`-Datei: `bpmn "processes/order-to-cash.bpmn"`.
- **Alles andere** (ein README auf oberster Ebene, Bilder) wird ignoriert. Eine `.c4v`- oder `.bpmn`-Datei außerhalb
  dieser Ordner, etwa eine `systems.c4v` auf oberster Ebene, wird ebenfalls ignoriert und gemeldet
  (C4V-FILE-006), damit sie nicht unbemerkt verloren geht. Eine BPMN-Datei, die kein Prozess nennt,
  wird ebenso gemeldet (C4V-PR-008), und auch eine `.md`-Datei in diesen Ordnern, die kein Dokument nennt (C4V-DOC-002).

Spezifikation: [§3 Dateien und Aufbau des Arbeitsbereichs](../../reference/language-specification.md#3-files-and-workspace-layout).

## Katalog und Abteilungen

Der Katalog und die Abteilungen beschreiben Verschiedenes, und Abteilungen ändern den Katalog nie.
Eine Abteilung verweist über ihre Kennung auf Katalogelemente.

| Steht im Katalog | Steht in einer Abteilung |
|---|---|
| Das Unternehmen, seine Gesellschaften und Standorte | Die Abteilung, ihre übergeordnete Abteilung (`partOf`) und ihre Standorte |
| Systeme mit ihren Modulen, Containern und Komponenten | Rollen (Tätigkeiten, nie Personen) mit `count` und den Systemen, die sie nutzen (`uses`) |
| Stammdaten mit einem führenden System je Attributgruppe; Bewegungsdaten | Prozesse mit ihren Schritten, Lanes und ihrem BPMN-Diagramm |
| Die Felder der Stamm- und Bewegungsdaten und die Struktur der Bewegungsdaten | Kennzahlen (`measure`) und Berichte (`report`): Jede Kennzahl und jeder Bericht gehört einer Abteilung |
| Schnittstellen zwischen Systemen | `local`-Elemente: Werkzeuge, Schnittstellen und Daten, die der Katalog noch nicht kennt |
| Fähigkeiten, OT-Zonen und Anlagen, externe Akteure | |
| Physische Schemas von Systemen mit ihren Tabellen und Spalten (Spezifikation 1.2) | |
| Systemanleitungen (`document`, Spezifikation 1.6): Einrichtung und bekannte Fehler eines Systems oder einer Schnittstelle | Arbeitsanweisungen und Testfälle (`document`, Spezifikation 1.6) zu den Prozessen der Abteilung und ihren Schritten |
| Wertströme mit ihren Abschnitten (Spezifikation 1.3) | Der Abschnitt, auf dem ein Prozess steht (`stage`), und seine Nachfolger (`triggers`, `notTriggers`); der Prozess, der einen Schritt beschreibt (`calls`, Spezifikation 1.5) |

Eine Katalogart in einer Abteilung ohne `local` zu deklarieren ist ein Fehler (C4V-FILE-002), ebenso
ein `department` im Katalog. Ein `document` steht in beiden, in einer Abteilung in deren Block, und nie
mit `local`.

**Kennungen.** Jede Deklaration hat eine Kennung, ihren stabilen Schlüssel über Stände, Kommentare
und Berechtigungen hinweg. Schreiben Sie sie in ASCII-`lower_snake_case` und schreiben Sie Umlaute
aus (`Stückliste` → `stueckliste`); der Anzeigename in Anführungszeichen ist freier Text. Ein Umlaut
in einer Kennung wird als unbekanntes Zeichen gemeldet (C4V-SYN-003), mit der umschriebenen Kennung
als Vorschlag. Ein Wort der Sprache (`vendor`, `asset`, `site`, `role`, `process`, `owner`, …) kann
keine Kennung sein: C4V-SYN-004 sagt es, und ein anderes Wort (`vendor_master`) tut es. Kennungen
sind je Namensraum eindeutig
([Spezifikation §4](../../reference/language-specification.md#4-names-namespaces-and-references)).
Systeme, Akteure, Zonen und Anlagen teilen sich einen Namensraum; Stamm- und Bewegungsdaten einen
zweiten; das Unternehmen, seine Gesellschaften und Standorte und die Abteilungen einen dritten. Eine
Abteilung `produktion` und eine Fähigkeit `produktion` können also beide existieren, ein System und
ein Akteur `erp` aber nicht. Teile werden über Punktpfade angesprochen (`erp.pps`, das Modul `pps` des
Systems `erp`), ebenso die Rollen und lokalen Elemente einer Abteilung von außerhalb
(`logistik.versand`); innerhalb ihrer eigenen Abteilung heißen sie ohne Präfix. Eine Kennung
umzubenennen ist ein Refactoring, das jeden Verweis umschreibt (F2 im Editor der App), nie ein
Suchen und Ersetzen.

## Wer was ändern darf

Die Zuständigkeit folgt dem Ordner: Die Dateien von `departments/<id>/` gehören dieser Abteilung, der
Katalog der IT und den Experten. Der Server setzt das für jeden Weg durch, auf dem eine Änderung
hereinkommt: die App, die MCP-Werkzeuge und Git.

| Wer | Darf ändern | Wie |
|---|---|---|
| Key-User einer Abteilung | Die Dateien des Ordners der eigenen Abteilung, ihre Kennzahlen und Berichte eingeschlossen; im Katalog nur zwei Dinge: die eigene Abteilung im `maintainedBy` einer Stammdatengruppe hinzufügen oder entfernen, und die Felder der Daten ihrer Abteilung hinzufügen und beschreiben (die Gruppen, die sie pflegt, die Bewegungsdaten, die ihre Prozessschritte schreiben: Name, Bedeutung, Codeliste, andere Namen, Vorbehalte; nie Typ, Schlüssel, Verweise oder das führende System, [ADR-0041](../../adr/0041-keyuser-fields-of-department-data.md)) | Geführte Formulare, der Prozess-Editor, Uploads und MCP `propose_change`, innerhalb des Ordners ihrer Abteilung; die beiden Katalogänderungen nur über die geführten Formulare (und das Interview). Jede Änderung wird zu einem Änderungsvorschlag, den ein Experte prüft, außer dem Status eines Prozesses, den sie direkt speichern ([ADR-0046](../../adr/0046-keyusers-commit-process-review-status.md)); einen Vorschlag, der nichts als Dokumente ihrer Abteilung ändert, dürfen sie selbst freigeben ([ADR-0051](../../adr/0051-departments-approve-their-own-documents.md)) |
| Experte, Admin | Jede Datei | Der DSL-Editor, Uploads und Git-Push schreiben direkt einen Commit; sie prüfen und übernehmen außerdem Vorschläge und übernehmen lokale Elemente in den Katalog oder ordnen sie zu |
| Betrachter | Nichts | Liest, wie alle, das ganze Modell und kommentiert Vorschläge und Prozesse |

Alle lesen das ganze Unternehmensmodell: Der Abteilungsbereich begrenzt, was jemand ändert, nie, was
er sieht. Ein Key-User, der etwas Neues im Katalog braucht, deklariert es in seiner Abteilung als
`local`; ein Experte entscheidet dann, was daraus wird.

Zwei Attribute in den Dateien sagen, wer im Unternehmen verantwortlich ist. Sie sind Teil des Modells,
keine Berechtigungen:

- **`owner <department>`** an einem System, einem Stammdatenobjekt oder einer Schnittstelle: die
  verantwortliche Abteilung (Datenverantwortung). Jedes interne System sollte eine haben
  (C4V-SYS-001). Ein Element hat einen Eigentümer: Ein zweites `owner` im selben Block wird ignoriert
  und gemeldet (C4V-SYN-002).
- **`maintainedBy <departments>`** an Stammdaten: die Abteilungen, die die Daten erfassen und pflegen
  (Pflegeverantwortung).

## Lokale Elemente: übernehmen oder zuordnen

Eine Abteilung deklariert ein System, eine Schnittstelle, ein Stammdatenobjekt oder Bewegungsdaten als
`local`, wenn der Katalog es nicht kennt: eine Excel-Liste, eine Access-Datenbank, ein Export, den
jemand jeden Monat zieht.

```c4v
department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses erp.einkauf, lieferantenbewertung
  }

  local system lieferantenbewertung "Lieferantenbewertung.xlsx" {
    category spreadsheet
  }
}
```

Ein lokales Element ist sichtbar gemachte Schatten-IT: Es gehört seiner Abteilung, sein Schlüssel
trägt die Abteilung (`element:einkauf.lieferantenbewertung`), es erscheint gestrichelt in der
Landschaft, und es löst C4V-LOC-001 aus, bis ein Experte es prüft. Ähnelt sein Name einem
Katalogelement, sagt C4V-LOC-002 es. Die Prüfung endet auf eine von zwei Arten:

- **Übernehmen**: Das Element ist echt und wird gemeinsam genutzt, also wandert es in den Katalog.
  Die Deklaration wandert mit ihren Teilen und Kommentaren in eine Katalogdatei, ohne `local`: hinter
  die Deklaration ihrer Art mit der nächstkleineren Kennung, vor die erste nach Kennung, wenn keine
  kleiner ist, und ans Ende einer Datei, die keine dieser Art hat. Sie behält ihre Kennung, sofern der
  Experte keine andere wählt; Verweise in anderen Abteilungen werden umgeschrieben, und ein System,
  eine Schnittstelle oder ein Stammdatenobjekt ohne `owner` erhält die Abteilung als Eigentümer. Ihr
  Schlüssel wird `element:lieferantenbewertung`, und C4V-LOC-001 verschwindet. Ein Übernehmen wird
  abgelehnt, solange das Element auf ein anderes lokales Element verweist (übernehmen Sie zuerst
  dieses) oder solange seine Kennung im Katalog vergeben ist.
- **Zuordnen**: Der Katalog hat es bereits unter einem anderen Namen. Jeder Verweis auf das lokale
  Element wird auf das Katalogelement derselben Art umgeschrieben, und die lokale Deklaration
  entfällt. Ein Zuordnen wird abgelehnt, solange etwas außerhalb des lokalen Elements auf einen
  seiner Teile verweist.

In der App finden Experten die lokalen Elemente im Modus Expert unter „Prüfung“ → „Lokale Elemente“,
nach Abteilung, mit denen, die sie nutzen, und ihren Befunden. „In den Katalog übernehmen“ übernimmt,
„Vorhandenem Element zuordnen“ ordnet zu; jedes ist ein Commit und gesperrt, solange es einen Fehler
hinzufügen würde. Ein Experte, der die Dateien von Hand bearbeitet, tut dasselbe: die Deklaration
verschieben und die Verweise anpassen, und `c4visual validate` zeigt, was übrig ist. Spezifikation:
[§14, Schritte 6 und 7](../../reference/language-specification.md#14-merge-semantics).

## Stammdaten und führende Systeme

Stammdaten sind die Daten, die viele Prozesse teilen: Kunden, Materialien, Lieferanten, Stücklisten.
C4visual beschreibt sie als **Objekte mit Attributgruppen**, den Sichten, von denen ein Unternehmen
ohnehin spricht (Konstruktionsdaten, Dispositionsdaten), und stellt je Gruppe eine Frage: In welchem
System wird sie angelegt und gepflegt?

```c4v
masterData material "Materialstamm" {
  key "Materialnummer"
  owner produktion

  group konstruktion "Konstruktionsdaten" {
    leading plm
    maintainedBy konstruktion
    consumers erp
  }
  group dispo "Dispositionsdaten" {
    leading erp
    maintainedBy produktion
    consumers mes, wms
  }
}
```

| Begriff | Bedeutet |
|---|---|
| **Führendes System** (`leading`) | Wo die Daten der Gruppe entstehen und maßgeblich sind. **Genau eines je Gruppe**: keines (C4V-MD-001) oder zwei (C4V-MD-002) ist ein Fehler. |
| **Konsument** (`consumers`) | Ein System, das die Daten nutzt. Es sollte sie über eine Schnittstelle erhalten, die sie trägt (`carries`); sonst C4V-MD-003. |
| **Datenverantwortung** (`owner`) | Die Abteilung, die für die Daten verantwortlich ist. |
| **Pflegeverantwortung** (`maintainedBy`) | Die Abteilungen, die die Daten erfassen und pflegen. |

Ein Objekt ohne Gruppen schreibt `leading`, `maintainedBy` und `consumers` direkt; es hat dann eine
Gruppe, das Objekt selbst. **Bewegungsdaten** (Angebote, Aufträge, Rechnungen) haben kein führendes
System, sondern eine Herkunft (`origin`): das System, in dem ihre Datensätze entstehen.

In der App zeigt **Stammdaten** dies als Datenhoheitsmatrix: eine Zeile je System, eine Spalte je
Objekt, mit L für führend und C für Konsument. Ein Verweis nennt ein Objekt (`material`), eine Gruppe
(`material.dispo`) oder Bewegungsdaten (`fertigungsauftrag`). Spezifikation:
[§8 Stammdaten und Bewegungsdaten](../../reference/language-specification.md#8-stammdaten-and-transaction-data).

## Prozesse und BPMN

Eine Abteilung beschreibt ihre Prozesse in ihrem eigenen Ordner. Ein Prozess listet seine
**Schritte**; jeder Schritt nennt das **System**, in dem er läuft, die **Daten**, die er liest und
schreibt, und die **Rolle**, die ihn ausführt. Die Zeichnung ist eine einfache BPMN-2.0-Datei daneben:

```c4v
process o2c "Order-to-Cash" {
  category core
  bpmn "processes/order-to-cash.bpmn"

  lane Lane_Innendienst { role innendienst }

  step Task_Auftrag {
    system erp.vertrieb
    reads angebot, kunde
    writes kundenauftrag
  }
}
```

- **Das BPMN bleibt rein.** Mit einem Diagramm benennen `step` und `lane` dessen Aufgaben und Lanes
  über ihre BPMN-IDs. Das Diagramm braucht keine eigene Erweiterung; die Verknüpfungen zu Systemen und
  Daten stehen in der `.c4v`-Datei, sodass jeder BPMN-Modeler es öffnen kann. In der App zeichnet der
  Prozess-Editor das Diagramm und setzt die Verknüpfungen an einer Stelle.
- **Ohne Diagramm** haben die Schritte Namen und laufen in ihrer geschriebenen Reihenfolge.
- **Übergaben folgen dem Ablauf.** Entlang des Sequenzflusses (und der Nachrichtenflüsse zwischen
  Pools) verfolgt C4visual jedes Datum von dem Schritt, der es schreibt, zu den Schritten, die es
  lesen. Wechselt es dabei von einem System in ein anderes, und keine Schnittstelle trägt es, ist das
  eine **manuelle Übergabe** (Medienbruch, C4V-PR-003): Die Daten werden von Hand abgetippt oder
  kopiert.
- **Ein Schritt liest, wo die Daten sind.** Ein Schritt, der Daten in einem System liest, das sie
  weder führt noch konsumiert, ist C4V-PR-005.
- **`category`** ist `core`, `support` oder `management`, für die Prozesslandkarte;
  **`capabilities`** nennt die Fähigkeiten, denen der Prozess dient.
- **Wertströme.** Ein Prozess nennt den Abschnitt (`stage`) eines Wertstroms, auf dem er steht,
  und seine Nachfolger (`triggers`); `notTriggers` lehnt einen Übergabehinweis aus den Datenflüssen
  ab. Die Prozesslandkarte und der Reifegrad leiten sich daraus ab: siehe [Wertströme und
  Übergaben](value-streams.md).
- **Verknüpfte Prozesse.** Ein Schritt, den ein eigener Prozess beschreibt, in welcher Abteilung
  auch immer, nennt ihn mit `calls`: Dieser Prozess läuft innerhalb des Schritts. Daten werden nicht
  in ihn verfolgt: siehe [Verknüpfte Prozesse](linked-processes.md).
- **Wer verantwortlich ist.** Die bekannte Eigenschaft `business_owner` nennt eine Rolle oder Funktion, etwa *Leitung Einkauf*, nie eine
  Person. C4visual prüft sie nicht. Key-User schlagen sie auf der Prozessseite vor; Experten und Admins können sie sofort speichern.
- **Status.** Die bekannte Eigenschaft `review_status` (`draft`, `in_review`, `approved`,
  `rework`) sagt, wie weit die Modellierung des Prozesses ist; ein Prozess ohne sie hat keinen
  Status. Experten und die Key-User der Abteilung setzen ihn auf der Prozessseite ohne
  Änderungsvorschlag.
- **Archiviert.** Ein Prozess, den die Abteilung nicht mehr ausführt, behält mit
  `properties { lifecycle "end_of_life" }` seine Dateien: Er verlässt die Prozessliste, die
  Prozesslandkarte und die Übergaben, und das Wiederherstellen entfernt den Wert.

Spezifikation: [§13 Prozesse und BPMN-Verknüpfung](../../reference/language-specification.md#13-processes-and-bpmn-linking).

## Szenarien und Snapshots

Das Repository bewahrt jeden Stand auf, und die App zeigt jeden mit allen Ansichten und Befunden:

| Stand | Ref | Was er ist |
|---|---|---|
| **Ist** | `main` | Die Architektur, wie sie heute ist |
| **Szenario** | `scenario/<name>` | Ein geplanter Soll-Stand, etwa `scenario/soll-2027`, den Experten getrennt von `main` ändern und, sobald er entschieden ist, für `main` vorschlagen |
| **Vorschlag** | `proposal/<n>` | Eine Änderung, die auf die Prüfung wartet, gezeigt so, wie das Modell nach der Übernahme aussähe |
| **Snapshot** | `snapshot/<name>` | Ein festgehaltener Stand, etwa das Ende eines Quartals. Er ändert sich nie. |

Jeder ist ein vollständiger Arbeitsbereich mit demselben Aufbau. **Änderungen zeigen** in der App
zeichnet, was ein Szenario hinzufügt, ändert und entfernt; **Vergleichen** stellt zwei Stände
einander gegenüber. Auf der Kommandozeile prüft `c4visual validate --ref <ref>` einen Stand in einem
lokalen Klon, ohne ihn auszuchecken, und `c4visual diff` vergleicht zwei
([Kommandozeile](../../reference/cli.md)). Wie Experten damit arbeiten:
[Szenarien: Ist und Soll](../use/scenarios.md) und [Prüfen und
entscheiden](../use/review-and-decide.md).

## Kennzahlen, Berichte und Felder

Das Berichtswesen, und eine KI, die Berichte schreibt, muss wissen, was die Zahlen des Unternehmens
bedeuten: welche Kennzahlen es gibt und wem ihre Definition gehört, welche Berichte sie zeigen, welche
Felder ein Datensatz hat und wie eine Zahl berechnet wird. Der Arbeitsbereich sagt es in drei Teilen,
jeder davon optional und jeder für sich nützlich:

| Teil | Wo | Anweisungen |
|---|---|---|
| Kennzahlen und Berichte | Der Block der zuständigen Abteilung, neben ihren Prozessen | `measure`, `report` |
| Felder | Der Katalog: in einer Stammdatengruppe, in einem Stammdatenobjekt ohne Gruppen, in Bewegungsdaten | `field` |
| Struktur der Datensätze | Der Katalog: in Bewegungsdaten | `grain`, `partOf`, `snapshot` |

Ein vollständiges Beispiel, das jede Anweisung nutzt und ohne Befund kompiliert, ist
[Spezifikation §17](../../reference/language-specification.md#17-example-kpis-reports-and-fields-spec-11).
Die Wörter dieser Anweisungen (`field`, `measure`, `time`, `value`, …) sind **weiche
Schlüsselwörter**: Sie bleiben überall sonst gültige Kennungen, sodass eine Kennung wie `value`
weiter funktioniert ([Spezifikation §2](../../reference/language-specification.md#2-lexical-structure)).

### Mit den Kennzahlen beginnen

Schreiben Sie die 10 bis 20 Kennzahlen auf, die die Geschäftsführung liest, mit ihrem Eigentümer und
ihrer Definition, bevor irgendwelche Daten modelliert werden. Jede Kennzahl und jeder Bericht gehört
einer Abteilung und steht in ihrem Ordner, Unternehmenskennzahlen beim Controlling oder bei der
Geschäftsführung; eine zweite Datei der Abteilung, etwa
`departments/controlling/kennzahlen.c4v`, enthält sie in einem Beitragsblock:

```c4v
department controlling {
  measure nettoumsatz "Nettoumsatz" {
    description "Fakturierter Nettowert nach Gutschriften, ohne Intercompany."
    aliases "Umsatz", "Net sales"
    unit "EUR"
    direction up
    target "+5 % gegenüber dem Vorjahr"
    caveat "Gutschriften sind negative Positionen mit Rechnungsart GU."
    question "Wie hoch war der Nettoumsatz je Kundengruppe im letzten Quartal?"
  }
  measure liefertreue "Liefertreue"   // valid: a KPI before its definition and its data

  report monatsbericht "Monatsbericht Geschäftsführung" {
    system bi
    measures nettoumsatz, liefertreue
    recipients geschaeftsfuehrung, controller, hausbank
    trigger schedule "monatlich, 3. Werktag"
  }
}
```

- **Nur der Name ist Pflicht.** `description` ist die vereinbarte Definition der Kennzahl: Ohne sie
  ist es C4V-KPI-001 (Warnung). `unit` ist die Einheit des Ergebnisses, `direction up | down` sagt, in
  welche Richtung sie besser wird, `target` ist freier Text, der nie gegen Daten geprüft wird,
  `aliases` sind die anderen Namen, die das Geschäft verwendet, `caveat` ein Fallstrick beim Lesen und
  `question` eine Beispielfrage, die sie beantwortet (beide dürfen sich wiederholen).
- **Der Schlüssel ist global:** `measure:nettoumsatz`, `report:monatsbericht`, eindeutig über alle
  Abteilungen, sodass ein Bericht oder eine Formel die Kennzahl einer anderen Abteilung über ihre
  bloße Kennung nennt. Es gibt kein `owner`: Die Abteilung des Blocks besitzt sie. Eine Kennzahl oder
  ein Bericht im Katalog, außerhalb eines Abteilungsblocks oder als `local` ist ein Syntaxfehler.
- **Doppelte fallen auf:** Zwei Kennzahlen zweier Abteilungen mit demselben Namen oder Alias
  (`Umsatz` des Vertriebs neben `Nettoumsatz` des Controllings mit dem Alias `Umsatz`) sind an beiden
  C4V-KPI-008. Einigen Sie sich auf eine Definition, oder unterscheiden Sie die Namen.
- **Ein Bericht** nennt das Werkzeug, auf dem er läuft (`system`, ein Katalogsystem; ein `local`-System
  ist Berichtswesen in Excel, C4V-KPI-010, Info), die Kennzahlen, die er zeigt (`measures`), wer ihn
  erhält (`recipients`: Abteilungen, Rollen, Akteure) und seinen Rhythmus (`trigger`, wie an einer
  Schnittstelle).

Key-User pflegen die Kennzahlen und Berichte ihrer Abteilung selbst, mit „Kennzahl vorschlagen“ und
„Bericht vorschlagen“ in „Mein Bereich“, als Vorschläge; das Controlling kann einem Experten auch das
ausgefüllte Kennzahlenhandbuch zum Import geben
([Import-Leitfaden](import.md#kennzahlen-das-kennzahlenhandbuch)).
Spezifikation: [§12 Kennzahlen und Berichte](../../reference/language-specification.md#measures-spec-11).

### Felder dort ergänzen, wo eine Kennzahl sie braucht

Felder kommen dort hinzu, wo eine Kennzahl, ein Bericht oder eine Schnittstelle sie braucht, nicht für
jede Spalte des ERP. Ein Feld erhält einen eigenen Schlüssel, `field:<object>.<field>`, sodass
Kennzahlen, Berichte und die KI es nennen können:

```c4v
masterData kunde "Kundenstamm" {
  key "Kundennummer"
  aliases "Debitor"
  group allgemein "Allgemeine Daten" {
    leading crm
    maintainedBy vertrieb
    field nummer "Kundennummer" { key  type text }
    field branche "Branche" { type code  value "MB" "Maschinenbau"  value "AU" "Automotive" }
    field kundengruppe "Kundengruppe" { references kundengruppe }
    field zentrale "Konzernzentrale" { references kunde }   // a hierarchy of customers
  }
}
```

- **Wo:** in der Gruppe, deren führendes System das Feld hält (das Schlüsselfeld steht in der Gruppe
  des Systems, das die Nummer vergibt), auf Objektebene bei einem Stammdatenobjekt ohne Gruppen, oder
  in Bewegungsdaten. Ein Feld auf Objektebene neben Gruppen ist C4V-MD-006 (Fehler).
- **Der Schlüssel gilt je Objekt,** nicht je Gruppe: Ein Feld in eine andere Gruppe zu verschieben
  oder einem Objekt seine ersten Gruppen zu geben, behält `field:kunde.nummer`. Zwei Objekte dürfen
  jeweils ein Feld `nummer` haben.
- **`type`** ist einer von `text`, `number`, `amount`, `quantity`, `date`, `datetime`, `boolean`,
  `code`, `site` und `legalEntity`. `site` und `legalEntity` sind die Organisationsdimensionen (Werk,
  Gesellschaft): Schreiben Sie `type site`, nie einen Verweis auf einen einzelnen Standort.
- **`key`** kennzeichnet die Felder, die einen Datensatz identifizieren; das `key "…"` des Objekts
  bleibt der fachliche Name seines Schlüssels, und nennt es kein Schlüsselfeld, erhält das Objekt
  C4V-MD-009 (Info).
- **`value "MB" "Maschinenbau"`** deklariert einen Code einer Codeliste (`value "SO"` einen Code ohne
  Beschriftung); ein Codefeld kann stattdessen über `references` auf eine Stammdaten-Codetabelle
  verweisen. Nur deklarierte Codes sind Teil des Modells, nie Datensätze, Stichproben oder Anzahlen.
- **`references`** nennt das Stammdatenobjekt (eine Dimension) oder die Bewegungsdaten (einen
  verwandten Fakt), auf die das Feld zeigt; ein Verweis auf das eigene Objekt bildet eine
  Eltern-Kind-Hierarchie.
- **`unit "EUR"`** ist ein Literal; `unit waehrung` nennt ein Feld desselben Datensatzes (oder seines
  Kopfs), das die Einheit Zeile für Zeile hält.
- **`description`, `aliases` und `caveat`** sagen, was das Feld bedeutet, an Feldern und an den
  Objekten.
- **Felder ersetzen die Liste `attributes`** Schritt für Schritt: Ein Eintrag in `attributes`, der dem
  Namen eines Felds gleicht, ist C4V-MD-010 (Info), und „Attribute in Felder umwandeln“ auf der Seite
  des Objekts macht aus der Liste in einer Änderung Felder (Modus Expert).

Spezifikation: [§8 Felder](../../reference/language-specification.md#fields-spec-11).

### Den Datensätzen ihre Struktur geben

Bewegungsdaten sagen, was ein Datensatz ist, was sein Kopf ist und ob er ein Bestand ist:

```c4v
transactionData rechnungsposition "Rechnungsposition" {
  origin erp
  partOf rechnung                      // the header: a line reaches its dimensions
  grain "Eine Zeile je Rechnungsposition"
  field position "Position" { key }
  field material "Material" { references material }
  field nettowert "Nettowert" { type amount  unit "EUR" }
}

transactionData lagerbestand "Lagerbestand" {
  origin wms
  snapshot periodic                    // the state at each month's end, never summed over time
  grain "Bestand je Material und Monatsende"
  field stichtag "Stichtag" { key  type date }
  field material "Material" { key  references material }
  field wert "Bestandswert" { type amount  unit "EUR" }
}
```

- **`grain "…"`** ist die fachliche Bezeichnung; die Körnung selbst sind die Schlüsselfelder,
  zuzüglich derer des Kopfs über `partOf`. Bewegungsdaten mit Feldern, aber ohne eigenes Schlüsselfeld
  sind C4V-MD-008 (Info).
- **`partOf <transactionData>`** macht einen Datensatz zur Position eines Kopfs (Kopf, Position): Die Position
  erreicht die Felder und Dimensionen des Kopfs, nie umgekehrt. Ein Zyklus ist C4V-MD-007 (Fehler).
- **`snapshot periodic`** kennzeichnet periodische Stichtagsdaten (Bestand, offene Posten). Ohne
  diese Angabe sind die Datensätze Ereignisse (eine Rechnung, eine Lieferung).
- **Der Schlüssel muss die Herkunft erreichen:** Ein Feld, das auf Stammdaten verweist, in
  Bewegungsdaten, deren `origin` die Gruppe des Schlüsselfelds dieser Stammdaten weder führt,
  konsumiert noch empfängt, ist C4V-KPI-011 (Warnung): Ergänzen Sie die Schnittstelle, die die
  Kundennummer ins ERP bringt.

Spezifikation: [§8 Struktur der Bewegungsdaten](../../reference/language-specification.md#transaction-structure-spec-11).

### Die Kennzahlen mit ihren Daten verknüpfen

Eine Kennzahl mit Daten nennt das Feld, das sie aggregiert, und wie. Von da an weiß C4visual, woher
ihre Zahl kommt: das Feld, das führende System oder das System, das die Datensätze erzeugt, die
Prozessschritte, die sie schreiben, und die Berichte, die sie zeigen.

```c4v
measure nettoumsatz "Nettoumsatz" {
  description "Fakturierter Nettowert nach Gutschriften, ohne Intercompany."
  from rechnungsposition.nettowert
  aggregation sum
  time rechnungsposition.rechnung -> datum
  by rechnungsposition.rechnung -> auftraggeber -> kundengruppe
  by rechnungsposition.material
  where rechnungsposition.rechnung -> art not in "IC"
}
measure bestandswert "Bestandswert" {
  description "Bewerteter Bestand aller Lager am Monatsende."
  from lagerbestand.wert
  aggregation sum
  overTime last
}
measure dso "Forderungslaufzeit (DSO)" {
  description "Tage, bis eine Forderung im Mittel bezahlt ist."
  formula offene_posten / nettoumsatz * 90
}
```

- **`from`** nennt ein numerisches Feld (`rechnungsposition.nettowert`) oder, zum Zählen, ganze
  Bewegungsdaten oder ein ganzes Stammdatenobjekt (`from lieferposition`). Eine Kennzahl ohne `from`
  und ohne `formula` ist noch nicht mit Daten verknüpft: C4V-KPI-002 (Info), der Befund zur
  Abdeckung, nie ein Fehler.
- **`aggregation`** ist `sum`, `count`, `distinct`, `average`, `min` oder `max`. `sum`, `average`,
  `min` und `max` brauchen ein Feld vom Typ `number`, `amount` oder `quantity` (C4V-KPI-003, Fehler).
- **`time`** ist das Datum, nach dem die Kennzahl berichtet wird. Ohne diese Angabe nimmt die Kennzahl
  das einzige Datumsfeld ihrer Datensätze; bei keinem oder mehreren ist es C4V-KPI-007 (Warnung).
- **`overTime`** (`sum`, `last`, `first`, `average`) sagt, wie ein längerer Zeitraum einen Bestand
  zeigt: Eine Kennzahl über periodische Stichtagsdaten ohne diese Angabe ist C4V-KPI-006 (Warnung).
- **Pfade.** `time`, `by`, `where` und `unit` nehmen einen **Feldpfad**: ein Feld der Datensätze der
  Kennzahl oder ihres Kopfs (`rechnung.datum`, oder `rechnungsposition.rechnung -> datum` über den Kopf
  der Position), dann ein `->`-Schritt je Verweis, jeweils zu einem Feld des Objekts, auf das das Feld
  davor verweist. Die geschriebene Kette ist die Rolle: `-> auftraggeber -> kundengruppe` ist die
  Kundengruppe des Auftraggebers der Rechnung. Ein Pfad, der anderswo beginnt, ist C4V-KPI-004
  (Warnung). Jedes Glied ist ein Verweis, sodass die Umbenennung (F2) eines Felds es in jedem Pfad
  umschreibt.
- **`by`** fügt eine Aufgliederung hinzu, so oft wie nötig. Ein `sum` oder `average` über ein Feld mit
  einer Einheit je Zeile (`unit mengeneinheit`) addiert Stück und Meter, sofern kein `by`-Pfad bei
  diesem Einheitenfeld endet (C4V-KPI-009, Warnung).
- **`where <path> in "…"`** (oder `not in`) behält oder verwirft Datensätze anhand eines Felds vom
  Typ `code` oder `boolean`; mehrere `where`-Zeilen gelten alle. Ein Code außerhalb der Codeliste des
  Felds ist C4V-KPI-013 (Warnung); ein `where` über ein Feld eines anderen Typs, einen Betrag, ein
  Datum oder einen Text, ist C4V-KPI-015 (Warnung).
- **`formula`** berechnet eine Kennzahl aus anderen Kennzahlen mit Zahlen und `+ - * / ( )`, sonst
  nichts: keine Funktionen, kein SQL, keine Zeitfenster (schreiben Sie ein solches Fenster, die
  letzten 90 Tage, als `caveat`). `formula` und `from` schließen einander aus (C4V-KPI-014, Fehler);
  eine Formel, die ihre eigene Kennzahl erreicht, ist C4V-KPI-005 (Fehler).
- **Das Werkzeug des Berichts muss die Daten bekommen:** Ein Bericht, dessen `system` die Datensätze
  seiner Kennzahlen weder erzeugt noch über eine Schnittstelle empfängt, ist C4V-KPI-012 (Warnung).

Aus diesen Anweisungen leitet C4visual das fachliche Modell ab: die Fakten (Bewegungsdaten mit
Feldern), die Dimensionen, die sie erreichen, und in welcher Rolle (die Busmatrix), die Additivität
jeder Kennzahl (additiv, semi-additiv über die Zeit bei Beständen, nicht additiv bei Durchschnitten,
Distinct-Zählungen und Formeln) und die Abdeckung (wie viele Kennzahlen eine Definition haben, mit
Daten verknüpft sind und ein Zeitfeld haben). Nichts davon wird deklariert: Es folgt aus den Dateien.
Spezifikation: [§12 Kennzahlen](../../reference/language-specification.md#measures-spec-11).

### Das Geschäftsjahr

`"fiscalYearStart": 4` in `c4visual.json` sagt, dass das Geschäftsjahr im April beginnt (ein Monat
von 1 bis 12, standardmäßig Januar). Die Kennzahlen werden darin berichtet; die MCP-Werkzeuge und das
KI-Kontextpaket nennen es. Das Kompilieren liest nie das Datum.

### Wo es sich zeigt

In der App erscheinen die Kennzahlen und Berichte unter „Kennzahlen“ (der Katalog, eine Seite je
Kennzahl und je Bericht, der Reiter „Berichte“), die Felder auf der Seite jedes Stammdatenobjekts und
die Bewegungsdaten auf dem Reiter „Bewegungsdaten“ der Seite Stammdaten. Experten lesen das Modell
über MCP (`explain_measure` für eine Kennzahl mit ihrer Additivität und Herkunft,
`get_data_object`, `get_fact`) und geben einer KI das ganze fachliche Datenmodell als
KI-Kontextpaket (`c4visual export context`, MCP `get_context_pack`): siehe
[Expertenwerkzeuge](expert-tools.md#das-ki-kontextpaket-exportieren). Das Kennzahlenhandbuch
und die Felder lassen sich über Excel hin und zurück übertragen: siehe den
[Import-Leitfaden](import.md#kennzahlen-das-kennzahlenhandbuch) und sein
[Tabellenblatt für Felder](import.md#felder).

## Physische Quellen und das Data Warehouse

Die Kennzahlen, Berichte und Felder sagen, was die Daten des Unternehmens bedeuten. Die physische
Schicht sagt, wo sie liegen und wie sie in die Berichte kommen: die Tabellen und Spalten der
Quellsysteme, die ein Feld speichern, die Tabellen des Data Warehouse (DWH), die sie laden, und wie
eine Faktentabelle ihre Dimensionen verknüpft. Mit ihr verfolgen `explain_measure` und `find_source`
die Zahl einer Kennzahl bis zu einer Spalte, eine KI schreibt SQL gegen die echten Tabellen, und das
dbt-Projekt des DWH erhält seine Quellen, Tests und Metriken aus den Dateien
([Expertenwerkzeuge](expert-tools.md#die-dbt-datei-exportieren)). Die IT oder der BI-Partner
pflegt sie; sie ist optional.

Ein vollständiges Beispiel, das jede Anweisung nutzt und ohne Befund kompiliert, ist
[Spezifikation §18](../../reference/language-specification.md#18-example-physical-sources-and-the-dwh-spec-12).
Die Wörter dieser Anweisungen (`schema`, `table`, `column`, `holds`, `maps`, `loadsFrom`, …) sind
ebenfalls **weiche Schlüsselwörter**
([Spezifikation §2](../../reference/language-specification.md#2-lexical-structure)).

Halten Sie sie **kuratiert**: Beschreiben Sie die Tabellen und Spalten, die die Kennzahlen, Berichte,
Schnittstellen und das DWH brauchen, nicht die ganze Datenbank. Die Spaltenliste einer Datenbank
kommt über das Tabellenblatt für Tabellen des Imports mit den mitgelieferten Filterabfragen herein
([Import-Leitfaden](import.md#tabellen-physische-spalten)); was eine Tabelle hält, ihre
Ladestrecken und ihre Schlüssel werden dann im Editor ergänzt.

### Schemas, Tabellen und Spalten

Ein `schema`-Block ist ein physisches Schema eines Systems oder Containers, in einer Katalogdatei:
nach Konvention `catalog/schemas/<system>.c4v`, eine Wahl, keine Regel. Nie in einer Abteilung und nie
`local`.

```c4v
schema erp_dbo "dbo" {
  system erp.db                     // the container: its technology gives the SQL dialect
  database "ERPDB"
  landing "BIDW" "raw_erp"          // where its loads arrive in the DWH
  table rechnungskopf "RECHNUNGSKOPF" {
    holds rechnung
    column nummer "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }
    column datum "RECHNUNGSDATUM" { datatype "DATE"  maps rechnung.rechnungsdatum }
  }
  table rechnungsposition "RECHNUNGSPOS" {
    holds rechnungsposition
    column rechnung "RECHNUNG_NR" { key  maps rechnung.nummer }   // the header's key
    column position "POS_NR" { key  maps rechnungsposition.position }
    column nettowert "NETTO" { datatype "DECIMAL(15,2)"  maps rechnungsposition.nettowert }
  }
}
```

- **Die Namen in Anführungszeichen sind die physischen Namen:** des Schemas (`dbo`), der Tabelle und
  der Spalte, genau so, wie die Datenbank sie schreibt. Die Kennungen sind C4visuals eigene, und die
  Schlüssel sind Kennungspfade: `schema:erp_dbo`, `schema:erp_dbo.rechnungskopf`,
  `schema:erp_dbo.rechnungskopf.nummer`. Eine **physische Umbenennung** in der Datenbank ändert den
  Namen in Anführungszeichen und behält den Schlüssel, sodass Kommentare, Vergleiche und der
  `c4v_key` der dbt-Datei verbunden bleiben. Eine **Umbenennung der Kennung** ist F2 im Editor, das
  jedes `loadsFrom` und `references` umschreibt, das sie nennt (die Umbenennung eines Felds schreibt
  jeden `maps`-Pfad um, der durch es führt).
- **`system`** ist das System oder der Container, zu dem das Schema gehört, **`database`** die
  Datenbank, in der es liegt (optional). Zwei Blöcke für dasselbe System, dieselbe Datenbank und
  dasselbe Schema sind C4V-SRC-014 (Fehler): ein Block je physischem Schema. Zwei Tabellen eines
  Schemas oder zwei Spalten einer Tabelle mit demselben physischen Namen sind C4V-SRC-008 (Fehler).
- **`holds`** nennt, was eine Tabelle speichert: ein Stammdatenobjekt, eine seiner Gruppen,
  Bewegungsdaten, oder das Schlüsselwort `site` oder `legalEntity` für eine Tabelle einer
  Organisationsdimension (ihre einzige `key`-Spalte ist der Werks- oder Buchungskreiscode, die
  bekannte Eigenschaft `code` des Organisationselements). Mehrere `holds` ergänzen einander.
- **`key`** kennzeichnet die Schlüsselspalten (mehrere bilden einen zusammengesetzten Schlüssel),
  **`datatype`** den physischen Typ, wie geschrieben, nie geprüft.
- **`maps`** nennt das Feld, das eine Spalte speichert, als Feldpfad wie bei einer Kennzahl: ein Feld
  dessen, was die Tabelle hält, oder des Kopfs einer gehaltenen Position, dann ein `->`-Schritt je
  Verweis (`maps rechnung.kunde -> branche` speichert die Branche des Kunden in einer
  Rechnungstabelle). Schreiben Sie die kurze, **kanonische Form**: `rechnung.nummer` für den
  Kopfschlüssel der Position, nicht `rechnungsposition.rechnung -> nummer`; eine andere Form ist
  C4V-SRC-015 (Info) mit der kanonischen. Ein Pfad, der anderswo beginnt, ist C4V-SRC-002 (Warnung),
  zwei Spalten einer Tabelle, die dasselbe Feld speichern, sind C4V-SRC-013 (Warnung).
- **`description`, `tags`, `url`, `properties` und `caveat`** stehen an Schemas, Tabellen und
  Spalten; ein `caveat` (etwa *In Belegwährung.*) wird zu einer Zeile *immer* im KI-Kontextpaket.

Spezifikation: [§8 Physische Schemas](../../reference/language-specification.md#physical-schemas-spec-12).

### Dialekte

Der SQL-Dialekt entscheidet, wie Namen verglichen werden und wie SQL-Text sie maskiert. Er kommt aus
der `technology` des Containers, den das Schema nennt: Microsoft SQL Server, Azure SQL, Fabric oder
Synapse ergeben `tsql`, PostgreSQL 16 ergibt `postgres`, und Oracle, HANA, DB2, Snowflake,
Databricks, BigQuery und DuckDB ihre eigenen. Ein Schema auf einem System ohne Container (einem
SaaS-CRM) nennt ihn mit **`dialect`**: `tsql`, `postgres`, `oracle`, `hana`, `db2`, `snowflake`,
`databricks`, `bigquery` oder `duckdb`. Ein Schema mit keinem von beiden hat keinen Dialekt,
C4V-SRC-020 (Info): Die MCP-Werkzeuge und das Kontextpaket geben dann die Spaltenpaare einer
Verknüpfung und keinen SQL-Text.

Namen werden ohne Rücksicht auf Groß- und Kleinschreibung verglichen, außer auf PostgreSQL, wo
`orders` und `ORDERS` zwei Tabellen sind; Oracle, DB2, HANA und Snowflake wandeln in Großbuchstaben
um. SQL-Text maskiert einen Namen nur, wenn der Dialekt es verlangt (`[Rechnung Nr]` auf SQL Server).

### Das Data Warehouse

Eine Tabelle wird zur **DWH-Tabelle**, indem sie aus anderen lädt. Ob sie ein Fakt oder eine
Dimension ist, folgt aus dem, was sie hält, nie aus einer Deklaration: Bewegungsdaten machen einen
**Fakt**, Stammdaten, eine Organisationsdimension oder `kind date` eine **Dimension**. Jede andere
Tabelle ist eine **Quelle**.

```c4v
schema bi_mart "mart" {
  system bi.dwh
  database "BIDW"
  table fakt_umsatz "FACT_SALES" {
    dbt "fct_sales"
    holds rechnungsposition
    loadsFrom erp_dbo.rechnungsposition, erp_dbo.rechnungskopf
    column rechnung "INVOICE_NO" { key  maps rechnung.nummer }
    column position "LINE_NO" { key  maps rechnungsposition.position }
    column kunde_key "CUSTOMER_KEY" { references dim_kunde.kunde_key  maps rechnung.rechnungsempfaenger }
    column datum_key "DATE_KEY" { references dim_datum.datum_key  maps rechnung.rechnungsdatum }
    column datum "INVOICE_DATE" { datatype "DATE"  maps rechnung.rechnungsdatum }
    column nettowert "NET_AMOUNT" { maps rechnungsposition.nettowert }
  }
  table dim_kunde "DIM_CUSTOMER" {
    dbt "dim_customer"
    holds kunde
    loadsFrom crm_public.kunde
    column kunde_key "CUSTOMER_KEY" { key  surrogate }
    column nummer "CUSTOMER_NO" { maps kunde.nummer }            // the business key
    column gueltig_ab "VALID_FROM" { history from }
    column gueltig_bis "VALID_TO" { history to }
  }
  table dim_datum "DIM_DATE" {
    kind date
    dbt "dim_date"
    column datum_key "DATE_KEY" { key  surrogate }
    column datum "CALENDAR_DATE" { datatype "DATE" }
  }
}
```

- **`loadsFrom`** nennt die Tabellen, aus denen eine Tabelle geladen wird, transitiv gelesen; ein
  Laden aus sich selbst (ein inkrementelles Laden) ist erlaubt, ein Zyklus aus zwei oder mehr Tabellen
  ist C4V-SRC-006 (Fehler). Ladestrecken gelten auf Tabellenebene: Welche Spalte aus welcher kommt,
  folgt aus den Spalten, die dasselbe Feld abbilden, bevorzugt aus der Tabelle des führenden Systems,
  dann der Herkunft, dann einer Tabelle, die das Objekt des Felds hält. Bleiben danach noch zwei
  Kandidaten, ist die Herkunft der Spalte mehrdeutig: C4V-SRC-016 (Warnung). Der Rhythmus des Ladens
  kommt aus der Schnittstelle, die es trägt.
- **`landing "<database>" "<schema>"`** an einem Quellschema sagt, wo seine Ladungen im DWH ankommen,
  unter den eigenen Tabellennamen der Quelle: Die dbt-Quellen lesen sie dort. An einem Schema, dessen
  Tabellen laden, bedeutet es nichts (C4V-SRC-017).
- **`surrogate`** kennzeichnet einen Schlüssel, den das DWH erzeugt: eine `key`-Spalte, die nichts
  abbildet. Eine Dimension mit einem Surrogatschlüssel braucht daneben eine **Spalte mit dem
  fachlichen Schlüssel** (eine Spalte, die das Schlüsselfeld abbildet), sonst lassen sich ihre Zeilen
  den Quelldatensätzen nicht zuordnen: C4V-SRC-012 (Info).
- **`references <schema>.<table>.<column>`** ist ein physischer Fremdschlüssel auf einen
  Surrogatschlüssel: eine `key`-Spalte einer anderen Tabelle desselben Systems, einer Tabelle, in die
  die Tabelle der Spalte lädt, oder der eigenen Tabelle für eine Eltern-Kind-Hierarchie; jedes andere
  Ziel ist C4V-SRC-019 (Warnung). An einer solchen Spalte **nennt `maps` die Rolle**, für die der
  Schlüssel steht (`CUSTOMER_KEY` ist der Rechnungsempfänger der Rechnung), nicht seinen Wert: Sie
  verknüpft, ist aber nie die Stelle, aus der ein Wert kommt. Ein Fakt hält den Wert des Datums daher
  in einer eigenen Spalte (`INVOICE_DATE` neben `DATE_KEY`).
- **`history from | to | current`** kennzeichnet die Gültigkeitsspalten einer Dimension: ein halboffenes
  Intervall [from, to) und das Kennzeichen der aktuellen Version. Eine Verknüpfung über den fachlichen
  Schlüssel ergänzt die Gültigkeitsbedingung zum Datum des Fakts (der Datumsspalte des `time` der
  Kennzahl), NULL-sicher am offenen Ende; eine Verknüpfung über ein `references` auf einen Surrogat tut
  das nie, da der Surrogat bereits eine Version nennt.
- **`kind date`** kennzeichnet die Datumsdimension. Ihre Datumsspalte ist ihr `key` mit einem
  Datumstyp oder, bei einem Surrogatschlüssel, die eine datierte Spalte, die nichts abbildet. Die
  Datumsspalte eines Fakts verknüpft sie über den Wert, ein `DATE_KEY` nur über `references`.
- **`dbt "<model>"`** nennt das dbt-Modell einer DWH-Tabelle, einen gültigen dbt-Knotennamen,
  eindeutig je System (sonst C4V-SRC-018). `dbt` an einer Quelltabelle, `history` oder `kind date` an
  einer Tabelle, die keine Dimension ist, und `surrogate` zusammen mit `maps` bedeuten nichts:
  C4V-SRC-017 (Warnung).

**Verknüpfungen werden abgeleitet, nie geraten.** Ein `references` gewinnt; sonst bilden eine
Faktspalte und eine Dimensionsspalte, die dasselbe Schlüsselfeld abbilden, ein Paar, für jedes
Schlüsselfeld des Objekts der Dimension, sodass zusammengesetzte Schlüssel funktionieren. Die Tabelle
einer Position verknüpft sich über den Schlüssel des Kopfs mit der Tabelle ihres Kopfs. Eine
Verknüpfung ohne Paar für jedes Schlüsselfeld ist *nicht ableitbar* und sagt, warum: Die
MCP-Werkzeuge und das Kontextpaket erfinden nie eine.

### Die Prüfungen gegen die Datenhoheit

Die physischen Prüfungen vergleichen, was die Tabellen speichern und laden, mit den führenden
Systemen, Herkünften, Konsumenten und Schnittstellen der Daten, auf Systemebene (ein Container zählt
als sein System):

| Code | Schweregrad | Befund |
|---|---|---|
| C4V-SRC-001 | Warnung | Eine Quelltabelle speichert eine Gruppe, die ihr System weder führt, erzeugt, konsumiert noch empfängt: eine Kopie, die niemand abgleicht |
| C4V-SRC-003 | Warnung | Eine DWH-Tabelle lädt eine Gruppe aus einem System, das sie weder führt noch erzeugt (eine Info, wenn dieses System sie empfängt: eine Kopie, nicht das führende System) |
| C4V-SRC-004 | Warnung | Eine Dimension lädt aus mehreren Tabellen, und eine hat keine Spalte für den Schlüssel des Objekts: Ihre Zeilen lassen sich nicht zuordnen |
| C4V-SRC-005 | Warnung | Ein Laden aus einem anderen System, das keine Schnittstelle trägt: Es umgeht jede vereinbarte Schnittstelle, und sein Rhythmus ist unbekannt |
| C4V-SRC-007 | Info | Eine Faktentabelle hält weniger Schlüsselfelder als ihre Bewegungsdaten: oberhalb der Körnung aggregiert |
| C4V-SRC-009 | Info | Ein Feld, das eine Kennzahl nutzt, hat keine Spalte in seinem führenden oder Herkunftssystem, obwohl eine Tabelle dort sein Objekt bereits speichert |
| C4V-SRC-010 | Info | Eine Faktentabelle hat keine Spalte für eine Rolle, die ihr Fakt erreicht: Diese Dimension lässt sich nicht verknüpfen |
| C4V-SRC-011 | Warnung | Eine DWH-Faktentabelle hat keine Datumsspalte für das `time` einer Kennzahl (eine `references`-Spalte bildet die Rolle ab, nicht den Wert) |

C4V-KPI-012 (das Werkzeug eines Berichts bekommt die Daten seiner Kennzahlen nicht) bleibt still für
einen Fakt, den eine DWH-Faktentabelle auf dem Werkzeug des Berichts hält.

### Wo sich die physische Schicht zeigt

Experten lesen die physische Schicht über MCP: `find_source` nennt die Spalten, die ein Feld
speichern, und ihre Herkunft, `get_join_path` den `ON …`-Text der Verknüpfungen eines Fakts, und
`explain_measure`, `get_fact`, `get_data_object`, `get_element` und `search_elements` schließen die
Tabellen und Spalten ein
([Expertenwerkzeuge](expert-tools.md#kennzahlen-und-das-datenmodell)). Das KI-Kontextpaket
ergänzt einen physischen Abschnitt je Fakt und System mit dem SQL, um ihn zu lesen, und
`c4visual export dbt` schreibt die dbt-Datei eines DWH-Systems
([Expertenwerkzeuge](expert-tools.md#die-dbt-datei-exportieren)). Der Editor vervollständigt die
Anweisungen und ihre Verweise (die Tabellen bei `loadsFrom`, die Felder eines `maps`-Pfads), und der
Hover zeigt den qualifizierten physischen Namen einer Tabelle, was sie hält, ihre Ladestrecken und ihr
dbt-Modell und das Feld, das eine Spalte abbildet.

## Einen Arbeitsbereich beginnen

| Ausgangspunkt | Wie | Geeignet für |
|---|---|---|
| Nichts | `c4visual init <dir> --name "<company>"`, oder in der App auf einer leeren Installation: „Eigenes Unternehmen anlegen“ in der leeren Landschaft (Experten und Admins), das dieselben Dateien als ersten Stand von `main` committet, standardmäßig mit dem Wertstrom Order-to-Cash als Vorlage | Ihr eigenes Unternehmen: ein Arbeitsbereich ohne Befunde, mit dem Unternehmen, einem kommentierten System und der IT-Abteilung (mit Order-to-Cash: ein Hinweis je Abschnitt, bis Prozesse darauf stehen) |
| Der Referenz-Arbeitsbereich | `c4visual init --example <dir>` | Die Sprache lernen: Muster Fertigung GmbH, ein fiktiver Serienfertiger von Komponenten mit fast jedem Konstrukt der DSL und beabsichtigten Befunden, jeder in seinem [README](../../../examples/muster-fertigung/README.md) erklärt |
| Das Beispielunternehmen | In der App, auf einer leeren Installation: „Beispielunternehmen laden“ in der leeren Landschaft (Admins) | Die App ausprobieren: Muster Antriebstechnik als größeres Unternehmen (20 Abteilungen, 79 Prozesse, [sein README](../../../examples/demo-company/README.md)) mit einem Snapshot eines früheren Stands und einem Soll-Szenario ([die Demo-Schicht](../../../examples/demo-company-layer/README.md)) |
| Das Beispielunternehmen neben Ihren Daten | In der App, auf einer genutzten Installation: „Beispielunternehmen daneben laden“ in der Standliste (Admins) | Die App zeigen, ohne Ihre eigenen Refs zu berühren: dieselbe Demo als die schreibgeschützten Refs `demo/main`, `demo/ist-2026-q3` und `demo/soll-2027` ([ADR-0035](../../adr/0035-read-only-demo-refs.md)) |
| Das Ergebnis des Tutorials | [examples/tutorial](../../../examples/tutorial/README.md) in einem Checkout von C4visual | Ein kleiner Arbeitsbereich auf Englisch: eine Abteilung, ein Prozess mit BPMN, zwei Befunde |

`c4visual` ist die Kommandozeile des [Tutorials](tutorial.md#1-die-kommandozeile-besorgen).
`init` überschreibt nie eine Datei: Existiert eine seiner Dateien, schreibt es nichts.

Laden Sie die Demo nur in einer Testinstallation auf `main`. Ihre Commits bleiben wie jeder Commit für
immer in der Historie des Repositorys, sodass eine Produktivinstallation, die sie geladen hat, mit
neuen Volumes neu beginnt. Eine genutzte Installation lädt sie stattdessen neben ihre eigenen Daten:
Die Demo-Refs sind schreibgeschützt, werden nie geklont, gepusht oder gespiegelt und bleiben
ebenfalls für immer im Repository.

Ein Arbeitsbereich, den Sie auf Ihrem Rechner geschrieben haben, kommt über einen Experten in die
App: in der App hochgeladen oder mit Git gepusht
([Git: klonen und pushen](expert-tools.md#2-git-klonen-und-pushen)). Jede Änderung, auf
welchem Weg sie auch kommt, wird gleich geprüft: Sie darf keinen Fehler hinzufügen.
