# Aus Excel und CSV importieren

<p class="lead">Systembestände, Schnittstellenlisten, Stammdaten-Matrizen, Felder, Fähigkeiten, Tabellenlisten und das Kennzahlenhandbuch aus Excel oder CSV ins Modell bringen, als ein Commit oder als ein Änderungsvorschlag.</p>

Für Experten und Admins: wie Sie einen Systembestand, eine Schnittstellenliste, eine Stammdaten-Matrix,
die Felder von Stammdaten und Bewegungsdaten, eine Fähigkeitenlandkarte und eine gefilterte
Schemaliste der Tabellen und Spalten einer Datenbank aus Excel oder einer CSV-Datei in den Katalog
bringen, und das Kennzahlenhandbuch in die Abteilungen, als ein Commit oder als ein
Änderungsvorschlag. Der Import liest die Zeilen, gleicht sie mit dem Katalog ab, zeigt die Wirkung
jeder Zeile und schreibt nichts, bevor Sie bestätigen. Er ergänzt und ändert nur: Er löscht, leert
und benennt nie etwas um. Eine neue Installation kann mit ihm beginnen: siehe
[Mit einer leeren Installation beginnen](#mit-einer-leeren-installation-beginnen).

Beschriftungen in `„…“` sind so zitiert, wie die deutsche Oberfläche sie zeigt. Die Sprache wechseln
Sie oben rechts (DE / EN). Beispielwerte, Dateinamen und Spaltennamen, die Sie eingeben, stehen in
`code`.

## Bevor Sie beginnen

Ziel kann ein bestehender Branch oder ein leerer `main` sein: Letzterer nutzt den unterstützten
[Weg des ersten Imports](#mit-einer-leeren-installation-beginnen), ohne vorherigen Upload mit init. Nach diesem
ersten Commit verwenden Sie für größere Änderungen ein Szenario. Die
[Prüfpunkte der Einführung](../getting-started/rollout.md) setzen diesen Import vor die Eingaben
der Fachbereiche und die Prüfung der Vorschläge.

- **Ihre Rolle.** Der Import braucht die Rolle `expert` oder `admin`. Betrachter und Key-User
  erhalten ihn nicht: Der Katalog gehört der IT. Ebenso wenig MCP-Clients, git-Pushes oder das
  Interview; der Import läuft in der App (oder über die API mit einem Token, siehe
  [Mit einem API-Token](#mit-einem-api-token)). Ein Key-User übernimmt nur die lokalen Werkzeuge
  seiner Abteilung, immer als Vorschlag
  ([Key-User-Leitfaden](../use/keep-your-department-current.md#viele-werkzeuge-auf-einmal-aus-einer-tabelle)).
  Auf einem lokalen Checkout führt die Kommandozeile denselben Import aus
  ([Auf einem lokalen Checkout](#auf-einem-lokalen-checkout)).
- **Modus Expert.** Öffnen Sie oben rechts den „Ansichtsmodus“ und wählen Sie „Expert“. Nur der
  Modus Expert bietet den Import an.
- **Das Ziel.** Der Import schreibt auf den Stand, den Sie geöffnet haben: `main` oder ein Szenario.
  Auf einem Snapshot, einem Vorschlag oder einem älteren Commit wird er nicht angeboten. Um eine
  große Datei zuerst auszuprobieren, importieren Sie sie in ein Szenario
  ([Leitfaden zu Szenarien](../use/scenarios.md#ein-szenario-anlegen)) und schlagen das Szenario für
  `main` vor, sobald es stimmt.
- **Wo.** **„Aus Tabelle übernehmen“** steht im Seitenkopf der Landschaft und der „Diagnosen“, neben
  „Hochladen“, im Kopf des Kennzahlenkatalogs („Kennzahlen“) und der „Datenquellen“ und in der
  Befehlspalette (Strg+K).
- **Die Organisation.** Systeme nennen Abteilungen (verantwortlich, genutzt von) und Werke. Das
  Systemblatt legt die noch fehlenden an, wenn es sie mit ihrem Anzeigenamen nennt
  ([Abteilungen und Werke, die das Systemblatt nennt](#abteilungen-und-werke-die-das-systemblatt-nennt)).
  Die anderen Blätter verweisen nur: Eine Abteilung, die das Schnittstellenblatt oder die Matrix
  nennt, muss bestehen oder auf dem Systemblatt derselben Datei genannt sein. In der DSL ist eine
  Abteilung `department finanzen "Finanzen" {}` in `departments/finanzen/finanzen.c4v`, und ein
  Werk ist `site werk_a "Werk A" { city "…" }` im Block `company … { }` von
    `catalog/organization.c4v`.
- **Nicht zum Nachschlagen.** Dieser Import bringt herein, was das Modell beschreibt. Die Liste aller Tabellen und Spalten eines Systems
  ([Datenlexikon](#alle-tabellen-und-spalten-eines-systems)), Handbücher und Wikis eines Herstellers sind [Wissensquellen](knowledge-sources.md);
  Arbeitsanweisungen in Word haben [ihren eigenen Weg](../use/keep-your-department-current.md#word-dateien-einbringen).

### Mit einer leeren Installation beginnen

Auf einer neuen Installation hat `main` noch keinen Commit, und die Landschaft ist leer. Im Modus
Expert funktioniert „Aus Tabelle übernehmen“ auch dort, und der Import wird der erste Commit:

1. Laden Sie die Vorlage herunter: Sie enthält die Spaltenüberschriften und die „Anleitung“, keine
   Zeilen. Für die Fähigkeitenlandkarte liefert der zweite Link eine Startkarte (Abschnitt 1).
2. Tragen Sie Ihre Systeme mit „Verantwortlich“, „Werke“ und „Genutzt von“ mit Namen ein
   (`Finanzen`, `Werk A`).
3. „Prüfen“: Der erste Hinweis der Vorschau sagt, dass `main` noch keinen Commit hat und dass der
   Import `c4visual.json` und das Unternehmen (`catalog/organization.c4v`) anlegt. Das Unternehmen
   heißt nach `C4V_BRAND_NAME`, wenn der Admin es gesetzt hat, sonst „Unser Unternehmen“; benennen
   Sie es später im Editor um. Die Sprache des Arbeitsbereichs (`defaultLocale`) ist die Sprache der
   Spaltenüberschriften der Datei.
4. „Übernehmen“. „Als Vorschlag speichern“ gibt es hier nicht: Ein Vorschlag braucht einen Commit,
   auf dem er steht. Ein Szenario gibt es ebenfalls noch nicht.

Die anderen Wege zum Anfang sind „Eigenes Unternehmen anlegen“ in der leeren Landschaft, das die
Dateien von `c4visual init` committet (danach importieren Sie wie gewohnt in diesen Arbeitsbereich),
der Upload einer Zip-Datei und der Editor
([Installation, erste Anmeldung](../operate/install.md#installieren)).

Auf einer Fähigkeitenlandkarte ohne Fähigkeiten öffnet „Standard-Fähigkeitenlandkarte für die
Fertigung hinzufügen“ diesen Dialog mit der Startkarte und geht direkt zu ihrer Vorschau:
„Übernehmen“ oder „Als Vorschlag speichern“ wie bei jeder Datei.

## 1. Mit der Vorlage beginnen

Die Vorlage ist der einfachste Weg zu einer Datei, die der Import ohne Ausprobieren liest.

1. Öffnen Sie „Aus Tabelle übernehmen“. Unter der Dateiauswahl bietet **„Vorlage herunterladen
   (.xlsx · .csv)“** zwei Links.
2. **`.xlsx`** liefert eine Arbeitsmappe mit den Blättern „Systeme“, „Schnittstellen“, „Stammdaten“,
   „Fähigkeiten“, „Kennzahlen“ (das Kennzahlenhandbuch, [Kennzahlen](#kennzahlen-das-kennzahlenhandbuch)),
   „Felder“ ([Felder](#felder)) und „Tabellen“ ([Tabellen](#tabellen-physische-spalten)) und einem
   letzten Blatt „Anleitung“.
   **`.csv`** liefert eine CSV-Datei mit einer Inhaltsart (eine CSV-Datei enthält ein Blatt): die
   Systeme, oder den Inhalt, den Sie unter „Inhalt“ gewählt haben, sobald Sie eine CSV-Datei gewählt
   haben (siehe Abschnitt 5).
3. Darunter lädt **„Als Startpunkt: Fähigkeitenlandkarte für den Maschinenbau (.xlsx)“** eine
   Startkarte der Fähigkeiten herunter: ein Blatt „Fähigkeiten“ mit fünf Bereichen (Vertrieb und
   Service, Entwicklung, Supply Chain, Produktion, Finanzen und Verwaltung) und ihren fünfzehn
   Fähigkeiten, Namen und IDs in der Sprache der Oberfläche. Unterstützende Systeme sind nicht
   eingetragen, daher beginnt jede Fähigkeit als Lücke auf der Fähigkeitenlandkarte; tragen Sie Ihre
   Systeme in „Unterstützt durch“ ein, löschen Sie die Zeilen, die Sie nicht brauchen, und
   importieren Sie sie. Es ist für jeden Stand dieselbe Datei und enthält nie Ihren Katalog.

Was die Vorlage enthält:

- **Den aktuellen Katalog des geöffneten Stands**: jedes System, jede Schnittstelle, jedes
  Stammdaten-Objekt, alle Bewegungsdaten, jedes Feld, jede Fähigkeit und jede physische Spalte mit
  ihrer ID, in der Reihenfolge der Dateien des Arbeitsbereichs. Abteilungsdeklarationen und
  `local`-Elemente sind nicht enthalten, außer den Kennzahlen der Abteilungen auf dem Blatt
  „Kennzahlen“; „Genutzt von“ listet die Abteilungen und Rollen, deren `uses` das System nennen.
  Blattnamen, Spaltenüberschriften und die „Anleitung“ folgen der Sprache der Oberfläche. Auf einem
  `main` ohne Commit enthält die Vorlage nur die Überschriften und die „Anleitung“.
- **Unverändert importiert, ändert sie nichts.** Wer die Vorlage so importiert, wie er sie
  heruntergeladen hat, plant 0 Änderungen: Jede Zeile ist „Unverändert“. Bearbeiten Sie Zellen,
  ergänzen Sie Zeilen, und die Vorschau zeigt genau das.
- **Das Blatt „Anleitung“** listet je Spalte ihren Inhalt und die erlaubten Werte: die Abteilungen,
  Werke, Kategorien, Protokolle, Formate und Auslöser Ihres Arbeitsbereichs. Der Import ignoriert
  dieses Blatt; Sie können es in der Arbeitsmappe lassen oder löschen.
- **Der Formelschutz in der `.csv`.** Excel führt eine CSV-Zelle, die mit `=`, `+`, `-` oder `@`
  beginnt, als Formel aus. Die CSV-Datei der Vorlage setzt deshalb einen Apostroph vor eine solche
  Zelle, zum Beispiel `'-> MES` oder `'=SUM(...) is no formula`. Ein Excel, das Listen mit Komma
  trennt, teilt die Datei an Kommas; deshalb steht der Apostroph auch nach einem Komma, einem
  Tabulator oder einem Zeilenumbruch in einer Zelle, zum Beispiel `kern, '-kritisch`. Der Import
  entfernt diesen Apostroph
  wieder, auch aus einer `.xlsx`, die Excel aus der geöffneten CSV gespeichert hat (Excel lässt den
  Apostroph sichtbar). Lassen Sie ihn stehen; in der `.xlsx` müssen Sie ihn nie eintippen.
- **Datumswerte in einer geöffneten `.csv`.** Excel macht aus einem datumsähnlichen Text wie
  `2028-12-31` beim Öffnen einer CSV-Datei ein Datum, und eine daraus gespeicherte Arbeitsmappe
  enthält dann eine fortlaufende Zahl. Die Datumsspalten des Systemblatts („Vertragsende“,
  „Herstellersupport bis“, „Phase endet am“) lesen eine solche Datumszelle als das Datum. Für ein
  Datum in einer eigenen Spalte `Property: <key>` bearbeiten Sie stattdessen die `.xlsx`, oder laden
  Sie die CSV in Excel über Daten › Aus Text/CSV mit den Spalten als Text.

Sie können auch eine eigene Datei bauen: Der Import erkennt jedes Blatt an seiner Kopfzeile, nicht
an seinem Namen oder seiner Position (Abschnitt 2).

## 2. Die Regeln für jedes Blatt

- **Die erste Zeile enthält die Spaltennamen**, jede weitere Zeile ist ein Element. Die Namen dürfen
  deutsch oder englisch sein, wie die Vorlage sie schreibt, oder der Feldname (`category`,
  `maintainedBy`, …); Groß- und Kleinschreibung und Leerzeichen spielen keine Rolle (`Gruppen-ID`,
  `gruppen-id` und `groupId` sind dieselbe Spalte). Die Reihenfolge der Spalten ist frei.
- **Was ein Blatt ist**, ergibt sich aus seinen Überschriften, nicht aus seinem Namen: die Art, deren
  Spalten die Kopfzeile am häufigsten nennt. Ein Systemblatt braucht „Name“, ein
  Schnittstellenblatt „Name“, „Quelle“ und „Ziel“, die Stammdaten-Matrix „Stammdaten“, die
  Fähigkeitenlandkarte „Fähigkeit“ (ein Blatt nur aus „ID“, „Name“ und „Beschreibung“ wird als
  Systeme gelesen; überschreiben Sie die Namensspalte daher mit „Fähigkeit“ oder ergänzen Sie
  „Übergeordnet“), das Kennzahlenhandbuch „Kennzahl“ und „Abteilung“, das Feldblatt „Datenobjekt“
  und „Feld“, das Tabellenblatt „Tabelle“ und „Spalte“. Eine Arbeitsmappe enthält höchstens ein
  Blatt jeder Art; ein zweites Blatt derselben Art, ein ausgeblendetes Blatt und ein Blatt ohne
  bekannte Spalten (etwa die „Anleitung“) nennt die Vorschau als nicht gelesen.
- **Pflichtspalten:** „Name“ auf dem System- und dem Schnittstellenblatt, „Stammdaten“ in der
  Matrix, „Fähigkeit“ auf der Fähigkeitenlandkarte, „Kennzahl“ und „Abteilung“ im
  Kennzahlenhandbuch, „Datenobjekt“ und „Feld“ auf dem Feldblatt, „Tabelle“ und „Spalte“ auf dem
  Tabellenblatt sowie „Quelle“ und „Ziel“ auf dem Schnittstellenblatt. Fehlt eine, wird jede Zeile
  des Blatts übersprungen.
- **Unbekannte Spalten werden nicht gelesen**; die Vorschau nennt sie. Tippfehler in einer
  Überschrift fallen daher dort auf.
- **Eine leere Zelle lässt den Wert, wie er ist.** Sie leert nie ein Feld. Texte werden um
  Leerzeichen am Anfang und Ende gekürzt.
- **Formeln werden nicht berechnet.** Der Import liest den Wert, den Excel für eine Formelzelle
  gespeichert hat, und ignoriert Zellformate.
- **Geben Sie Datumswerte als Text ein**, etwa `2026-11-12`. Eine als Datum formatierte Zelle kommt
  in einer `.xlsx` oder `.xls` als ihre fortlaufende Zahl an (`46338`) und in einer `.ods` als ihr
  ISO-Datum (`2026-11-12`), und würde als dieser Text gespeichert. Die Datumsspalten des
  Systemblatts („Vertragsende“, „Herstellersupport bis“, „Phase endet am“) sind die Ausnahme: Sie
  lesen eine Datumszelle als das Datum ([Systeme](#systeme)).
- **Grenzen:** höchstens 1000 Zeilen je Blatt und höchstens 5 Millionen Zellen über alle Blätter,
  die Datei innerhalb der Upload-Größe des Servers (20 MB, sofern der Admin sie nicht geändert hat),
  und je Zelle die Länge, die die Formulare erlauben (die Vorschau nennt sie). Eine Zelle einer
  Arbeitsmappe fasst höchstens 32.767 Zeichen (Excels eigene Grenze), ein Blattname höchstens 255,
  und alle Zellen einer Datei zusammen höchstens 50 Millionen Zeichen; eine Datei darüber wird als
  nicht lesbare Datei abgelehnt. Die Vorschau zeigt einen langen Namen gekürzt und höchstens
  20 Gründe je übersprungener Zeile.
- **Dateien:** `.xlsx` (Excel 2007 und neuer), `.xls` (Excel 97–2003) und `.ods` (LibreOffice,
  OpenDocument), jeweils ohne Kennwort, und CSV-Text (`.csv`, `.tsv` oder `.txt`) mit `;`, `,` oder
  Tabulator als Trennzeichen, in UTF-8, Windows-1252 oder UTF-16 mit Byte-Order-Mark (CSV
  (Trennzeichen-getrennt) und Unicode-Text aus deutschem Excel funktionieren so, wie sie sind).
  Eine beschädigte Datei wird abgelehnt, nie zum Teil gelesen. Die drei Arbeitsmappenformate lesen sich gleich: Dieselbe Arbeitsmappe als `.xlsx`, `.xls`
  oder `.ods` gespeichert ergibt dieselbe Vorschau, außer bei Datums- und Zeitzellen (oben) und
  Fehlerzellen (eine `.ods` liefert den Text, den LibreOffice zeigt, etwa `#WERT!`).
  Kennwortgeschützte Arbeitsmappen und Arbeitsmappen aus Excel 95 und älter werden abgelehnt:
  Speichern Sie sie als `.xlsx` ohne Kennwort.

## 3. Die Spalten

Jede Tabelle nennt die englische Überschrift einer Spalte, ihre deutsche Überschrift und ihren
Feldnamen; jede der drei funktioniert.

### Systeme

<!-- import-guide: columns systems -->
| Englisch | Deutsch | Feld | Inhalt |
|---|---|---|---|
| `ID` | `ID` | `id` | Die Kennung des Systems: Buchstaben, Ziffern und `_`, beginnend mit einem Buchstaben oder `_`, etwa `erp`, und kein Wort der Sprache (`site`, `owner`; [Kennungen](concepts.md#katalog-und-abteilungen)). Leer für ein neues System: Eine ID wird aus dem Namen vorgeschlagen |
| `Name` | `Name` | `name` | Pflicht: der Anzeigename |
| `Category` | `Kategorie` | `category` | Eine bekannte Kategorie über ihre ID oder Bezeichnung (`erp`, `ERP`, `Lagerverwaltung (WMS)`, `Warehouse management (WMS)`) oder eine eigene Kennung |
| `Vendor` | `Hersteller` | `vendor` | Freitext |
| `Owner` | `Verantwortlich` | `owner` | Die verantwortliche Abteilung, über ID oder Namen; ein Name, der noch keine Abteilung ist, legt sie an (unten) |
| `Used by` | `Genutzt von` | `usedBy` | Eine Liste der Abteilungen oder Rollen, die das System nutzen: eine Abteilung über ID oder Namen, eine Rolle über ihren Pfad (`vertrieb.innendienst`) oder Namen. Ein Abteilungsname, den es noch nicht gibt, legt die Abteilung an. Ergänzt die Nutzung nur (unten) |
| `Level` | `Ebene` | `level` | ISA-95-Ebene `0` bis `4`. Leer: die Ebene der Kategorie (MES und WMS 3, SCADA 2, sonst 4) |
| `Sites` | `Werke` | `sites` | Eine Liste von Werken, über ID oder Namen; ein Name, der noch kein Werk ist, legt es an (unten) |
| `External` | `Extern` | `external` | Ja oder nein: von einem Dritten betrieben |
| `URL` | `URL` | `url` | Eine Adresse, etwa `https://erp.example` |
| `Tags` | `Tags` | `tags` | Eine Liste von Tags |
| `Description` | `Beschreibung` | `description` | Freitext, mehrere Zeilen erlaubt |

Danach hat das Systemblatt eine Spalte je **bekannter Eigenschaft**: Lebenszyklus, Verantwortliche,
Kritikalität, Hosting, Vertrag, Kosten und Nutzer. Sie werden als Eigenschaften des Systems
gespeichert, und jede Ansicht zeigt sie unter „Betrieb und Portfolio“. Die Überschrift ist die
englische oder deutsche Bezeichnung oder der Schlüssel der Eigenschaft.

| Englisch | Deutsch | Eigenschaft | Inhalt |
|---|---|---|---|
| `Lifecycle` | `Lebenszyklus` | `lifecycle` | `planned`, `active`, `phase_out` oder `end_of_life`, oder das Wort („Aktiv“, „Auslaufend“) |
| `Phase ends on` | `Phase endet am` | `lifecycle_until` | Ein Datum: das geplante Ende der aktuellen Phase |
| `Criticality` | `Kritikalität` | `criticality` | `low`, `medium`, `high` oder `critical`, oder das Wort („Hoch“, „Kritisch“) |
| `Hosting` | `Hosting` | `hosting` | `on_premises`, `private_cloud`, `saas`, `hybrid` oder `external_provider`, oder das Wort |
| `Business owner` | `Fachlich verantwortlich` | `business_owner` | Freitext: eine Rolle oder Abteilung, keine Person |
| `IT owner` | `IT-verantwortlich` | `it_owner` | Freitext: eine Rolle oder Abteilung, keine Person |
| `Vendor support until` | `Herstellersupport bis` | `vendor_support_until` | Ein Datum |
| `Contract end` | `Vertragsende` | `contract_end` | Ein Datum |
| `Notice period (months)` | `Kündigungsfrist (Monate)` | `notice_period_months` | Eine ganze Zahl |
| `Cost per year` | `Kosten pro Jahr` | `cost_per_year` | Eine Zahl in der Währung des Arbeitsbereichs, ohne Währung: `48000`, `1250.50` oder `1250,50` |
| `Number of users` | `Nutzerzahl` | `users` | Eine ganze Zahl: etwa wie viele Menschen das System nutzen |
| `Strategy` | `Strategie` | `disposition` | `keep`, `invest`, `migrate` oder `retire`, oder das Wort („Ablösen“, „Stilllegen“) |

- **Datumswerte** schreiben Sie `2028-12-31` oder `31.12.2028`; eine Datumszelle einer Arbeitsmappe
  funktioniert ebenfalls, auch in einer Excel-Arbeitsmappe (`.xlsx` oder `.xls`), die im
  Datumssystem 1904 gespeichert ist (Excel für Mac 2008 und älter).
- **Zahlen** schreiben Sie ohne Tausendertrennzeichen: `184000`, nicht `184.000`. Eine als Text
  eingegebene Zahl mit Punkten vor Dreiergruppen von Ziffern (`184.000`, `1.250.000`) könnte
  Tausender oder Dezimalstellen bedeuten, daher wird ihre Zeile als ungültiger Wert übersprungen.
  Eine Zahlenzelle einer Arbeitsmappe wird nach ihrem Wert gelesen, nicht danach, wie die
  Tabellenkalkulation sie anzeigt; eine Zelle, die `184.000` für 184 Tausend zeigt, funktioniert
  also, ebenso eine Zahlenzelle mit genau drei Dezimalstellen (`0.125`). Als Text eingegeben oder in
  einer `.csv`-Datei wird ein Wert mit genau drei Dezimalstellen (`0.125`) aus demselben Grund
  abgelehnt: Schreiben Sie ihn mit weniger oder mehr Dezimalstellen.
- **Wörter** funktionieren auf Deutsch und Englisch, Groß- und Kleinschreibung spielt keine Rolle;
  die Vorlage schreibt sie in ihrer Sprache, und das Blatt „Anleitung“ listet sie. Deklariert Ihr
  Katalog eine eigene Werteskala für eine Eigenschaft
  (`propertyScale criticality "niedrig", "mittel", "hoch"`), nimmt diese Spalte die Wörter der Skala
  so, wie sie sind.
- Eine Zelle, die nicht passt, etwa `Ende 2028` als Vertragsende, überspringt ihre Zeile als
  ungültigen Wert, wie bei jeder anderen Spalte.
- Eine leere Zelle lässt die Eigenschaft, wie sie ist, und ein Wert, der dasselbe bedeutet wie die
  bisherige Angabe des Systems, ändert nichts.

#### Abteilungen und Werke, die das Systemblatt nennt

Ein Bestand nennt meist Abteilungen und Werke, die der Arbeitsbereich noch nicht hat. Das
Systemblatt legt sie an, damit die Zeilen nicht auf DSL-Dateien warten müssen:

- **Ein Anzeigename legt an.** „Verantwortlich“ oder „Genutzt von“ `Finanzen`, „Werke“ `Werk A`:
  Hat keine Abteilung und kein Werk diese ID oder diesen Namen, legt die Zeile sie an: die Abteilung
  als `department finanzen "Finanzen" {}` in `departments/finanzen/finanzen.c4v`, das Werk als
  `site werk_a "Werk A"` im Unternehmensblock. Die ID wird aus dem Namen vorgeschlagen, und nie eine,
  die ein Element schon hat, noch die des Systems, das dieselbe Zeile anlegt: Ein System
  `Instandhaltung`, dessen Verantwortliche eine neue Abteilung `Instandhaltung` ist, wird
  `instandhaltung`, die Abteilung `instandhaltung_2`. Die erste Zeile, die sie nennt, legt sie an;
  spätere Zeilen verweisen auf sie.
- **Eine ID verweist nur.** Ein Text in ID-Form (Kleinbuchstaben, Ziffern und `_`, etwa `versand`)
  wird als ID gelesen und muss bestehen; eine unbekannte überspringt die Zeile. So wird eine
  vertippte ID nie zu einer zweiten Abteilung. Schreiben Sie den Namen, um eine anzulegen.
- **Die Vorschau nennt jede Anlage** in ihrer Zeile, etwa mit dem Hinweis, dass es die Abteilung
  `Finanzen` noch nicht gibt und diese Zeile sie anlegt. Prüfen Sie dort die Schreibweise:
  `Finanzn` wäre eine neue Abteilung. Wählen Sie die Zeile ab oder korrigieren Sie die Datei, wenn
  eine Anlage ein Tippfehler ist.
- **Ein Werk braucht das Unternehmen.** Werke stehen im Block `company`. Ein Arbeitsbereich ohne
  einen (oder mit mehreren, C4V-ORG-002) erhält vom Import kein Werk: Deklarieren Sie zuerst das
  Unternehmen. Auf einem leeren `main` legt der Import das Unternehmen selbst an.
- **„Genutzt von“ ergänzt nur.** Jede Abteilung oder Rolle, die das System noch nicht nutzt, erhält
  ein `uses <system>` in ihrer Abteilungsdatei; eine Abteilung gilt als Nutzerin, wenn eine ihrer
  Rollen es nutzt. Nichts wird entfernt: Löschen Sie Nutzung in den Formularen oder im Editor. Die
  Vorlage schreibt, wer jedes System heute nutzt (die Abteilungen und Rollen, deren `uses` das
  System selbst nennen).
- **Nur das Systemblatt legt an.** Eine unbekannte Abteilung auf dem Schnittstellenblatt oder in der
  Matrix überspringt diese Zeile; nennen Sie die Abteilung auf dem Systemblatt derselben Datei.

### Schnittstellen

<!-- import-guide: columns interfaces -->
| Englisch | Deutsch | Feld | Inhalt |
|---|---|---|---|
| `ID` | `ID` | `id` | Die Kennung der Schnittstelle. Leer für eine neue Schnittstelle: Eine ID wird vorgeschlagen |
| `Name` | `Name` | `name` | Pflicht: der Anzeigename |
| `Source` | `Quelle` | `source` | Pflicht für eine neue Schnittstelle: ein System, Modul, Container, eine Komponente, Anlage oder ein Akteur, über ID-Pfad (`erp`, `erp.pps`) oder Namen |
| `Target` | `Ziel` | `target` | Wie die Quelle |
| `Bidirectional` | `Beidseitig` | `bidirectional` | Ja: Die Daten fließen in beide Richtungen. Leer oder nein: von der Quelle zum Ziel |
| `Protocol` | `Protokoll` | `protocol` | Ein bekanntes Protokoll über ID oder Bezeichnung (`rest`, `file`, …) oder eine eigene Kennung |
| `Format` | `Format` | `format` | Ein bekanntes Format über ID oder Bezeichnung (`json`, `csv`, …) oder eine eigene Kennung |
| `Trigger` | `Auslöser` | `trigger` | `event`, `manual` oder `ondemand` (oder ihre Bezeichnungen, etwa `Event-driven`, `Bei Bedarf`), oder ein Zeitplan als `schedule: <text>` (auch `Zeitgesteuert: <text>`), etwa `schedule: nightly` |
| `Middleware` | `Middleware` | `middleware` | Das System oder Modul, durch das die Daten laufen, über ID oder Namen |
| `Data` | `Daten` | `carries` | Eine Liste dessen, was die Schnittstelle trägt: Stammdaten-Objekte, Attributgruppen (`material.dispo`) oder Bewegungsdaten, über ID oder Namen |
| `Owner` | `Verantwortlich` | `owner` | Die verantwortliche Abteilung |
| `Description` | `Beschreibung` | `description` | Freitext, mehrere Zeilen erlaubt |

Eine bestehende Schnittstelle ändert nie ihre Quelle, ihr Ziel oder ihre Richtung: Eine Zeile, die
dafür eine andere Quelle, ein anderes Ziel oder eine andere Richtung nennt, wird übersprungen. Ändern
Sie die Endpunkte einer Schnittstelle im Editor.

### Stammdaten (die Matrix)

<!-- import-guide: columns masterData -->
| Englisch | Deutsch | Feld | Inhalt |
|---|---|---|---|
| `ID` | `ID` | `id` | Die Kennung des Stammdaten-Objekts, etwa `material`. Jede Zeile eines Objekts trägt dieselbe ID |
| `Master data` | `Stammdaten` | `masterData` | Pflicht: der Name des Objekts, etwa `Materialstamm` |
| `Group` | `Gruppe` | `group` | Der Name einer Attributgruppe, etwa `Dispositionsdaten`. Leer: Die Zeile beschreibt das Objekt selbst |
| `Group ID` | `Gruppen-ID` | `groupId` | Die Kennung der Gruppe, etwa `dispo`. Leer für eine neue Gruppe: Eine ID wird vorgeschlagen |
| `Key` | `Schlüssel` | `key` | Der fachliche Schlüssel, etwa `Materialnummer` |
| `Owner` | `Verantwortlich` | `owner` | Die Abteilung, die für die Daten verantwortlich ist |
| `Maintained by` | `Pflege` | `maintainedBy` | Eine Liste der Abteilungen, die die Gruppe pflegen |
| `Type` | `Art` | `type` | Leer oder `master data` (`Stammdaten`): Die Zeile beschreibt Stammdaten. `transaction data` (`Bewegungsdaten`): Die Zeile beschreibt Bewegungsdaten (siehe unten) |
| `Attributes` | `Attribute` | `attributes` | Eine Liste der Attribute der Gruppe (ihre informelle Feldliste), etwa `Benennung, Gewicht`. In der eigenen Zeile des Objekts nach seinen Gruppen die eigene Liste des Objekts |

Danach folgt **eine Spalte je System**, überschrieben mit der ID des Systems (`erp`), dem ID-Pfad
eines Moduls oder einer Anlage (`erp.pps`) oder seinem Namen. Jede Zelle enthält eine Markierung
oder bleibt leer:

<!-- import-guide: markers -->
| Markierung | Ebenfalls akzeptiert | Bedeutet |
|---|---|---|
| `L` | `führend`, `leading` | Das führende System der Gruppe (ADR-0005); in einer Zeile mit Bewegungsdaten deren Entstehungsort |
| `C` | `K`, `Konsument`, `consumer` | Ein Konsument der Gruppe |

Groß- und Kleinschreibung spielt keine Rolle. Eine Spalte, deren Überschrift kein System nennt, wird
nur dann als Systemspalte gelesen, wenn ihre Zellen nur L und C enthalten; dann wird jede markierte
Zeile als unbekannt übersprungen, andernfalls ist die Spalte eine unbekannte Spalte.

Die Zeilen der Matrix:

- **Ein Objekt ohne Gruppen** hat eine Zeile, ohne „Gruppe“ und „Gruppen-ID“: Ihr L, ihre Cs und
  „Pflege“ beschreiben die eine implizite Gruppe des Objekts.
- **Ein Objekt mit benannten Gruppen** hat eine Zeile je Gruppe, jede mit ID und Namen des Objekts,
  Namen und ID der Gruppe, ihrem L und ihren Cs. „Schlüssel“ und „Verantwortlich“ gehören zum
  Objekt: Füllen Sie sie einmal oder wiederholen Sie denselben Wert; eine Zeile, die sie anders
  füllt, wird übersprungen.
- **Die eigenen Konsumenten des Objekts** (Systeme, die das ganze Objekt nutzen, nicht eine Gruppe)
  kommen in eine weitere Zeile **nach** den Gruppenzeilen des Objekts: ID und Name des Objekts ohne
  Gruppe, nur mit Cs, „Attribute“ und Eigenschaften. Die Vorlage schreibt diese Zeile, wo ein Objekt
  solche Konsumenten oder Attribute hat. Halten Sie diese Reihenfolge bei einem neuen Objekt ein:
  Eine Zeile ohne Gruppe vor der ersten Gruppenzeile des Objekts wird als seine implizite Gruppe
  gelesen, und die benannten Gruppen danach werden dann übersprungen (ein Objekt hat entweder
  benannte Gruppen oder eine implizite Gruppe, C4V-MD-005).
- **Genau ein L** in jeder Gruppenzeile mit Markierungen (die Zeile der eigenen Konsumenten nach den
  Gruppen enthält nur Cs) und in jeder neuen Gruppe. Eine Zeile ohne L oder mit zweien wird
  übersprungen.

Ein kleines Beispiel mit zwei Systemen:

| ID | Stammdaten | Gruppe | Gruppen-ID | Verantwortlich | Pflege | erp | mes |
|---|---|---|---|---|---|---|---|
| material | Materialstamm | Dispositionsdaten | dispo | it | it, einkauf | L | C |
| material | Materialstamm | Einkaufsdaten | einkauf | it | einkauf | L | |
| material | Materialstamm | | | | | | C |
| kunde | Kundenstamm | | | vertrieb | vertrieb | L | C |

Die dritte Zeile macht `mes` zu einem Konsumenten des ganzen Objekts `material`; `kunde` hat keine
benannten Gruppen, daher ist seine eine Zeile seine implizite Gruppe.

**Bewegungsdaten** (Aufträge, Lieferungen, Rechnungen) haben je eine Zeile im selben Blatt, in der
Vorlage nach den Stammdaten. „Art“ sagt bei neuen Bewegungsdaten `Bewegungsdaten` (englisch
`transaction data`); eine Zeile, die bestehende Bewegungsdaten über ihre ID oder ihren Namen nennt,
ist ohnehin eine solche. Ihr **L markiert den Entstehungsort**, das System oder Modul, in dem die
Datensätze entstehen (`origin`). „Gruppe“, „Gruppen-ID“, „Schlüssel“, „Verantwortlich“, „Pflege“,
„Attribute“ und C bleiben leer: Eine Zeile mit Bewegungsdaten, die eines davon füllt, wird
übersprungen, ebenso eine mit zwei Ls. Eine neue Zeile ohne L legt Bewegungsdaten ohne
Entstehungsort an. Dateien ohne Spalte „Art“ werden gelesen wie bisher. Hat ein Blatt bereits eine
eigene Spalte mit dieser Überschrift (etwa eine, die Kundendaten einordnet), wird sie jetzt als
Datenart gelesen, und jede Zeile mit einem anderen Wort darin wird übersprungen: Benennen Sie diese
Spalte vor dem Import um oder leeren Sie sie.

| ID | Stammdaten | Art | erp | mes |
|---|---|---|---|---|
| kundenauftrag | Kundenauftrag | Bewegungsdaten | L | |
| rueckmeldung | Rückmeldung | Bewegungsdaten | | L |

Ein bestehender Entstehungsort wird nie geändert: Ein L bei einem anderen System überspringt die
Zeile, wie beim führenden System einer Gruppe. Bewegungsdaten ohne Entstehungsort erhalten das
System des L.

### Stammdaten als Liste

Statt einer Spalte je System darf ein Stammdatenblatt die Systeme in zwei Spalten nennen, eine Zeile
je Objekt oder Gruppe wie in der Matrix:

<!-- import-guide: columns masterData list -->
| Englisch | Deutsch | Feld | Inhalt |
|---|---|---|---|
| `Leading system` | `Führendes System` | `leading` | Das führende System der Gruppe, über ID oder Namen: das L der Matrix. In einer Zeile mit Bewegungsdaten deren Entstehungsort |
| `Consumers` | `Konsumenten` | `consumers` | Eine Liste der Konsumenten der Gruppe, über ID oder Namen: die Cs der Matrix |

Eine Listenzeile ergibt beim Import dieselben Änderungen wie die Matrixzeile mit einem L in der
Spalte des führenden Systems und einem C in der jedes Konsumenten, nach denselben Regeln: genau ein
führendes System je Gruppe, das führende System einer bestehenden Gruppe wird nie geändert,
Konsumenten werden nur ergänzt. Beide Formen lassen sich in einem Blatt mischen; ein System, das
beide auf dieselbe Weise nennen, zählt einmal. Ein System kann in einer Zeile nicht zugleich
führendes System und Konsument sein: Eine solche Zeile wird mit einem Hinweis übersprungen. Die
Vorlage schreibt die Matrix.

| ID | Stammdaten | Gruppe | Gruppen-ID | Pflege | Führendes System | Konsumenten |
|---|---|---|---|---|---|---|
| material | Materialstamm | Dispositionsdaten | dispo | it, einkauf | erp | mes |
| material | Materialstamm | Einkaufsdaten | einkauf | einkauf | erp | |
| material | Materialstamm | | | | | mes |
| kunde | Kundenstamm | | | vertrieb | erp | mes, crm |

### Fähigkeiten

<!-- import-guide: columns capabilities -->
| Englisch | Deutsch | Feld | Inhalt |
|---|---|---|---|
| `ID` | `ID` | `id` | Die Kennung der Fähigkeit. Leer für eine neue Fähigkeit: Eine ID wird aus dem Namen vorgeschlagen. IDs von Fähigkeiten sind über alle Ebenen eindeutig |
| `Capability` | `Fähigkeit` | `name` | Pflicht: der Name der Fähigkeit |
| `Parent` | `Übergeordnet` | `parent` | Die Fähigkeit, zu der sie gehört, über ID oder Namen: eine des Katalogs oder einer Zeile weiter oben. Leer: die oberste Ebene |
| `Supported by` | `Unterstützt durch` | `supportedBy` | Eine Liste der Systeme oder Module (`erp.pps`), die sie unterstützen, über ID-Pfad oder Namen |
| `Description` | `Beschreibung` | `description` | Freitext, mehrere Zeilen erlaubt |

Eine Zeile je Fähigkeit; „Übergeordnet“ baut die Ebenen der Karte auf (Bereich → Fähigkeit →
Teilfähigkeit). Listen Sie eine übergeordnete Fähigkeit über ihren untergeordneten: Eine Zeile kann
nur eine übergeordnete Fähigkeit nennen, die der Katalog hat oder eine Zeile weiter oben deklariert.

- **„Unterstützt durch“ schreibt die Systeme.** In der DSL sagt ein System, welche Fähigkeiten es
  unterstützt (`supports beschaffung`). Jedes System oder Modul, das die Zelle nennt und das die
  Fähigkeit noch nicht unterstützt, erhält sie; nichts wird entfernt. Eine Fähigkeit ohne
  unterstützendes System ist eine Lücke auf der Fähigkeitenlandkarte (C4V-CAP-001), bis eines sie
  unterstützt.
- **Eine bestehende Fähigkeit bleibt, wo sie ist.** Eine Zeile, die für sie eine andere
  übergeordnete Fähigkeit nennt, wird übersprungen: Verschieben Sie Fähigkeiten im Editor. Eine
  Zeile mit ihrer ID und einem anderen Namen benennt sie um, wie auf dem Systemblatt; die ID bleibt.
  Ihre Beschreibung, ihre Eigenschaften und ihre Unterstützer werden wie auf den anderen Blättern
  aktualisiert.
- **Das Blatt wird gelesen nach** den Systemen, den Stammdaten und den Schnittstellen, daher darf
  „Unterstützt durch“ ein System derselben Datei nennen.

### Kennzahlen (das Kennzahlenhandbuch)

Das Controlling füllt das Kennzahlenhandbuch in Excel, ein Experte importiert es: eine Zeile je
Kennzahl, jede in die Abteilung, die ihre „Abteilung“ nennt. Das Blatt „Kennzahlen“ der Vorlage
enthält jede Kennzahl des geöffneten Stands mit ihrer Abteilung. Alle, die die Kennzahlen lesen,
laden es ebenfalls herunter: „Kennzahlenhandbuch herunterladen (.xlsx)“ im Kopf des
Kennzahlenkatalogs liefert die Vorlage des geöffneten Stands, deren Blatt „Kennzahlen“ das Handbuch
ist.

<!-- import-guide: columns measures -->
| Englisch | Deutsch | Feld | Inhalt |
|---|---|---|---|
| `ID` | `ID` | `id` | Die Kennung der Kennzahl. Leer für eine neue Kennzahl: Eine ID wird aus dem Namen vorgeschlagen. IDs von Kennzahlen sind über alle Abteilungen eindeutig |
| `KPI` | `Kennzahl` | `name` | Pflicht: der Name der Kennzahl |
| `Department` | `Abteilung` | `department` | Pflicht: die Abteilung, der die Kennzahl gehört, über ID oder Namen |
| `Definition` | `Definition` | `description` | Was die Kennzahl misst, Freitext, mehrere Zeilen erlaubt |
| `Unit` | `Einheit` | `unit` | Die Einheit des Ergebnisses, etwa `EUR` oder `%` |
| `Direction` | `Richtung` | `direction` | `up` oder `down`, oder „Höher ist besser“, „Niedriger ist besser“ (auch englisch: `Higher is better`, `Lower is better`) |
| `Target` | `Ziel` | `target` | Das Ziel als Text, etwa `≥ 95 %`; es wird nie gegen Daten geprüft |
| `Other names` | `Andere Namen` | `aliases` | Eine Liste der anderen Namen, unter denen die Kennzahl bekannt ist |
| `Caveats` | `Hinweise` | `caveats` | Eine Liste dessen, worauf beim Lesen der Zahl zu achten ist |
| `Example questions` | `Beispielfragen` | `questions` | Eine Liste von Fragen, die die Kennzahl beantwortet |
| `Field` | `Feld` | `from` | Nur zur Anzeige: das Feld oder die Daten, aus denen die Kennzahl berechnet wird |
| `Aggregation` | `Aggregation` | `aggregation` | Nur zur Anzeige: wie die Werte zusammengefasst werden |
| `Time` | `Zeitbezug` | `time` | Nur zur Anzeige: das Datum, das die Kennzahl zeitlich einordnet, als Feldpfad (`rechnung.datum`) |
| `Over time` | `Über die Zeit` | `overTime` | Nur zur Anzeige: wie ein Bestand über die Zeit zusammengefasst wird |
| `Breakdowns` | `Aufgliederung` | `by` | Nur zur Anzeige: wonach sich die Kennzahl aufgliedern lässt, als Feldpfade (`rechnung.kunde -> branche`) |
| `Filter` | `Filter` | `where` | Nur zur Anzeige: welche Datensätze zählen, als Filter (`rechnung.art not in "IC"`) |
| `Formula` | `Formel` | `formula` | Nur zur Anzeige: die Formel über andere Kennzahlen |
| `Reports` | `Berichte` | `reports` | Nur zur Anzeige: die Berichte, die die Kennzahl zeigen |
| `Data` | `Daten` | `data` | Nur zur Anzeige: „verknüpft“ oder „ohne Daten“ (englisch `linked`, `no data`) |

- **Die fachlichen Spalten gehen hin und zurück**, von „ID“ bis „Beispielfragen“: Eine neue Zeile
  fügt die Kennzahl dem Ordner ihrer Abteilung hinzu (`departments/<id>/`), eine bestehende
  Kennzahl erhält jede gefüllte Zelle, die abweicht, und die Listen erhalten nur die Einträge, die
  ihnen fehlen. Ein Hinweis oder eine Frage mit einem Komma steht in geraden doppelten
  Anführungszeichen, wie in jeder Liste.
- **Die Spalten der Datenverknüpfung dienen nur der Anzeige.** Die Vorlage schreibt sie, damit sich
  das Handbuch vollständig liest; der Import liest sie nie, was immer sie enthalten, und die Vorschau
  nennt jede solche Spalte einmal. Verknüpfen Sie eine Kennzahl mit ihren Daten und ihren Berichten
  im Editor ([Konzepte](concepts.md#die-kennzahlen-mit-ihren-daten-verknüpfen)).
- **Eine Kennzahl wird über die ID gefunden, dann über den Namen innerhalb ihrer Abteilung.** Zwei
  Abteilungen dürfen je einen `Revenue` haben: Eine Zeile ohne ID trifft nur den der Abteilung, die
  sie nennt, und der andere ist die Dublette, die die Diagnosen melden (C4V-KPI-008).
- **Eine Kennzahl bleibt in ihrer Abteilung.** Eine Zeile, deren ID eine Kennzahl einer anderen
  Abteilung nennt, wird übersprungen. Eine Zeile mit der ID einer Kennzahl und einem anderen Namen
  behält den Namen (die Vorschau sagt es) und ändert die übrigen Zellen; benennen Sie eine Kennzahl
  im Editor um.
- **Das Blatt legt keine Abteilung an.** Eine unbekannte Abteilung überspringt die Zeile; nennen Sie
  eine neue Abteilung auf dem Systemblatt derselben Datei, das zuerst gelesen wird, oder deklarieren
  Sie sie vorher.
- **Der Import lokaler Werkzeuge einer Abteilung liest es nicht**: Ein Key-User übergibt das
  ausgefüllte Handbuch einem Experten.

### Felder

Die IT oder der BI-Partner beschreibt die Felder der Stammdatengruppen und der Bewegungsdaten in
Excel, ein Experte importiert sie: eine Zeile je Feld. Das Blatt „Felder“ der Vorlage enthält jedes
Feld der Stammdaten und Bewegungsdaten des Katalogs im geöffneten Stand; unverändert importiert,
ändert es nichts.

<!-- import-guide: columns fields -->
| Englisch | Deutsch | Feld | Inhalt |
|---|---|---|---|
| `Data object` | `Datenobjekt` | `object` | Pflicht: das Stammdaten-Objekt oder die Bewegungsdaten, zu denen das Feld gehört, über ID oder Namen; auch solche, die das Blatt „Stammdaten“ derselben Datei deklariert |
| `Group` | `Gruppe` | `group` | Die Gruppe (Sicht), die das Feld enthält, über ID oder Namen. Pflicht für ein neues Feld von Stammdaten mit benannten Gruppen; leer bei Bewegungsdaten und bei Stammdaten ohne Gruppen |
| `ID` | `ID` | `id` | Die Kennung des Felds. Leer für ein neues Feld: Eine ID wird aus dem Namen vorgeschlagen. IDs von Feldern sind je Datenobjekt eindeutig, über seine Gruppen hinweg |
| `Field` | `Feld` | `name` | Pflicht: der Name des Felds |
| `Type` | `Typ` | `type` | `text`, `number`, `amount`, `quantity`, `date`, `datetime`, `boolean`, `code`, `site` oder `legalEntity`, oder das Wort („Betrag“, „Menge“) |
| `Key field` | `Schlüsselfeld` | `key` | Ja: Das Feld gehört zum Schlüssel des Datensatzes (mehrere bilden einen zusammengesetzten Schlüssel) |
| `References` | `Verweist auf` | `references` | Das Stammdaten-Objekt oder die Bewegungsdaten, auf die das Feld verweist, über ID oder Namen, etwa `kunde` |
| `Unit` | `Einheit` | `unit` | Eine Einheit, etwa `EUR` oder `kg`, oder die ID eines Felds desselben Datensatzes (oder seines Kopfs), das die Einheit je Datensatz enthält, etwa `waehrung` |
| `Code list` | `Codeliste` | `values` | Eine Liste der erlaubten Codes, jeweils `<code> = <label>` oder nur der Code: `MB = Maschinenbau, AU = Automotive, SO` |
| `Meaning` | `Bedeutung` | `description` | Was das Feld bedeutet, Freitext, mehrere Zeilen erlaubt |
| `Other names` | `Andere Namen` | `aliases` | Eine Liste der anderen Namen, unter denen das Feld bekannt ist |
| `Caveats` | `Hinweise` | `caveats` | Eine Liste dessen, worauf beim Lesen des Felds zu achten ist |

- **Eine neue Zeile fügt das Feld hinzu**, in der Stammdatendatei des Katalogs, in seiner Gruppe
  oder in den Bewegungsdaten. **Ein bestehendes Feld** erhält jede gefüllte Zelle, die abweicht:
  einen neuen Namen (mit seiner ID, wie auf dem Systemblatt; die ID bleibt), eine neue Bedeutung
  oder Einheit. Die Codeliste, die anderen Namen und die Hinweise erhalten nur die Einträge, die
  ihnen fehlen; ein vorhandener Code behält seine Bezeichnung.
- **Eine leere Zelle lässt den Wert, wie er ist**, auch den Typ, den Schlüssel und den Verweis.
- **Gruppe, Typ, Schlüsselfeld und Verweis sind die Struktur der IT.** Eine Zelle ergänzt, was ein
  bestehendes Feld noch nicht sagt (einen fehlenden Typ, einen Verweis, die Schlüsselmarkierung);
  eine Zelle, die ihm widerspricht (eine andere Gruppe oder ein anderer Typ, „nein“ bei einem
  Schlüsselfeld, ein anderer Verweis), überspringt die Zeile: Ändern Sie diese im Editor
  ([Felder in den Konzepten](concepts.md#felder-dort-ergänzen-wo-eine-kennzahl-sie-braucht)). Der Import
  nimmt nie ein Feld aus dem Schlüssel.
- **Ein Feld wird über sein Datenobjekt und seine ID gefunden, dann über den Namen** innerhalb
  dieses Objekts; zwei Objekte dürfen je ein Feld `nummer` haben.
- **Eine Einheit nennt ein Feld**, wenn sie die ID eines Felds des Datensatzes oder seines Kopfs
  (`partOf`) ist, im Katalog oder in einer Zeile weiter oben; jeder andere Text ist eine Einheit,
  so wie er ist. Eine Einheit in geraden doppelten Anführungszeichen (`"stueck"`) ist immer eine
  Einheit, auch wenn ein Feld diese ID hat; die Vorlage schreibt eine solche Einheit so.
- **Ein Code, der selbst `=` enthält**, lässt sich im Blatt nicht schreiben; deklarieren Sie ihn im
  Editor. Eine Codeliste enthält Codes, wie sie deklariert sind, nie Datensätze: keine Datenwerte,
  Stichproben oder Anzahlen.
- **Das Blatt wird gelesen nach** dem Blatt „Stammdaten“ und den Kennzahlen, daher darf ein Feld zu
  Stammdaten oder Bewegungsdaten gehören, die eine Zeile derselben Datei deklariert. Es legt kein
  Datenobjekt und keine Gruppe an.
- **Der Import lokaler Werkzeuge einer Abteilung liest es nicht**: Felder gehören dem Katalog.

### Tabellen (physische Spalten)

Die IT oder der BI-Partner beschreibt, wo die Daten physisch liegen: die Schemas, Tabellen und
Spalten der Datenbank eines Systems und welches Feld jede Spalte enthält. Der Import nimmt eine
**gefilterte Schemaliste**: eine Zeile je Spalte, aus der Vorlage oder direkt aus dem Katalog einer
Datenbank mit einer der Filterabfragen unten. Das Blatt „Tabellen“ der Vorlage enthält jede Spalte
der Tabellen des Katalogs im geöffneten Stand, die Übergabe an den BI-Partner; unverändert
importiert, ändert es nichts.

<!-- import-guide: columns tables -->
| Englisch | Deutsch | Feld | Inhalt |
|---|---|---|---|
| `ID` | `ID` | `id` | Die ID des Schemas, etwa `erp_dbo`. Leer: Das Schema wird über sein System, seine Datenbank und seinen Schemanamen gefunden; ein neues erhält eine vorgeschlagene ID |
| `System` | `System` | `system` | Das System oder der Container, zu dem das Schema gehört, über ID oder Namen, etwa `erp.db`. Leer: das System, das die Importanfrage nennt (unten) |
| `Database` | `Datenbank` | `database` | Der Name der Datenbank, wie die Datenbank ihn schreibt, etwa `ERPDB` |
| `Schema` | `Schema` | `schema` | Der Name des Schemas in der Datenbank, etwa `dbo`. Pflicht ohne ID |
| `Table` | `Tabelle` | `table` | Pflicht: der Name der Tabelle in der Datenbank, etwa `RECHNUNGSKOPF` |
| `Table ID` | `Tabellen-ID` | `tableId` | Die ID der Tabelle in ihrem Schema. Leer für eine neue Tabelle: Eine ID wird aus dem Namen vorgeschlagen |
| `Column` | `Spalte` | `column` | Pflicht: der Name der Spalte in der Datenbank, etwa `RECHNUNG_NR` |
| `Column ID` | `Spalten-ID` | `columnId` | Die ID der Spalte in ihrer Tabelle. Leer für eine neue Spalte: Eine ID wird aus dem Namen vorgeschlagen |
| `Data type` | `Datentyp` | `datatype` | Der Typ, wie die Datenbank ihn schreibt, etwa `NVARCHAR(10)` oder `DECIMAL(15,2)` |
| `Key` | `Schlüssel` | `key` | Ja: Die Spalte gehört zum Schlüssel der Tabelle (mehrere bilden einen zusammengesetzten Schlüssel) |
| `Maps` | `Bildet ab` | `maps` | Das Feld, das die Spalte enthält, als Feldpfad: `rechnung.nummer`, `rechnung.kunde -> branche` |
| `Description` | `Beschreibung` | `description` | Was die Spalte enthält, Freitext, mehrere Zeilen erlaubt |

Die Spaltennamen des eigenen Katalogexports einer Datenbank werden als die Spalten des Blatts
gelesen, sodass sich ein Export liest, ohne eine Spalte umzubenennen (Groß- und Kleinschreibung
spielt keine Rolle):

<!-- import-guide: aliases tables -->
| Spalte | Gelesen aus |
|---|---|
| `database` | `TABLE_CATALOG` |
| `schema` | `TABLE_SCHEMA`, `SCHEMA_NAME` (SAP HANA), `OWNER` (Oracle) |
| `table` | `TABLE_NAME` |
| `column` | `COLUMN_NAME` |
| `datatype` | `DATA_TYPE`, `DATA_TYPE_NAME` (SAP HANA) |
| `key` | `IS_KEY` (die Filterabfragen unten) |
| `description` | `COMMENTS` (Oracle, SAP HANA), `COLUMN_COMMENT` (MySQL) |

- **Eine gefilterte Liste, nicht die ganze Datenbank.** Eine Zeile ohne „Bildet ab“ und ohne
  Schlüssel wird nicht übernommen: Die Vorschau zählt solche Zeilen auf dem Blatt und listet nur die
  übrigen. Listen Sie also, was die Kennzahlen, Berichte, Schnittstellen und das Data Warehouse
  brauchen, füllen Sie „Bildet ab“ für jede Spalte, die ein Feld enthält, und behalten Sie die
  Schlüsselspalten. Es bleiben die Grenzen jedes Blatts: höchstens 1000 Zeilen und höchstens 500
  Änderungen je Import, wobei **eine neue Tabelle mit all ihren Spalten eine Änderung** ist.
- **Das System kann mit der Anfrage kommen.** Ein Export hat keine Spalte „System“: Die Importanfrage
  nennt das System oder den Container (`element:erp.db`), das jede leere Zelle „System“ füllt, im
  Dialog über „System der Tabellen“ oberhalb der Vorschau
  ([Die Vorschau prüfen](#5-die-vorschau-prüfen)), über `system` im Body der API
  ([Mit einem API-Token](#mit-einem-api-token)). Eine gefüllte Zelle „System“ hat Vorrang.
- **Eine Zeile findet ihr Schema** über die „ID“, sonst über ihr System, ihre Datenbank und ihren
  Schemanamen; ein Schema-Block enthält ein Schema eines Systems und einer Datenbank. Ein neues
  Schema kommt in `catalog/schemas/<system>.c4v` (`erp` für `erp.db`). Sie findet ihre Tabelle über
  die „Tabellen-ID“, sonst über den Namen innerhalb des Schemas, und ihre Spalte über die
  „Spalten-ID“, sonst über den Namen innerhalb der Tabelle.
- **Namen werden verglichen, wie die Datenbank es tut:** ohne Rücksicht auf Groß- und
  Kleinschreibung, außer bei PostgreSQL (`orders` und `ORDERS` sind dort zwei Tabellen). Der Dialekt
  ist der `dialect` des Schemas, sonst der, den die `technology` des genannten Containers ergibt
  (`Microsoft SQL Server`, `PostgreSQL 16`); ein neues Schema übernimmt den seines Containers. Ein
  Schema auf einem System statt einem Container hat ohne `dialect` keinen, und seine Namen werden
  ohne Rücksicht auf Groß- und Kleinschreibung verglichen.
- **IDs entstehen aus den Namen**, in der Reihenfolge der Namen, unabhängig von der Reihenfolge der
  Zeilen: Dieselbe Liste ergibt dieselben IDs, auch wenn sie beim nächsten Mal anders sortiert ist.
- **Eine bestehende Spalte** erhält einen abweichenden Datentyp, eine abweichende Beschreibung und
  die Schlüsselmarkierung oder eine Zuordnung, die sie noch nicht hat. Ein „nein“ in „Schlüssel“ bei
  einer Schlüsselspalte, eine Zuordnung, die ein anderes Feld nennt, und ein „System“ oder eine
  „Datenbank“, die dem Schema widersprechen, das ihre „ID“ nennt, überspringen die Zeile: Ändern Sie
  diese im Editor. Eine Zeile mit einer ID und einem anderen physischen Namen behält den Namen (die
  Vorschau sagt es); benennen Sie eine Tabelle oder Spalte im Editor um.
- **Das Blatt sagt nicht, was eine Tabelle enthält** (`holds`): Ergänzen Sie das im Editor, wo die
  Diagnosen danach fragen (C4V-SRC-002). Ebenso wenig deklariert es Ladungen, Fremdschlüssel,
  Surrogatschlüssel oder Gültigkeitsspalten: Der
  [Leitfaden zum Arbeitsbereich](concepts.md#physische-quellen-und-das-data-warehouse)
  zeigt, wie Sie sie ergänzen und welche Prüfungen dann die Tabellen mit den führenden Systemen und
  Schnittstellen vergleichen.
- **Keine Daten:** Das Blatt trägt Namen, Typen, Schlüssel und Zuordnungen, nie Datenwerte,
  Stichproben oder Zeilenzahlen.
- **Das Blatt wird zuletzt gelesen**, nach dem Blatt „Felder“, daher darf „Bildet ab“ ein Feld
  nennen, das eine Zeile derselben Datei hinzufügt. Der Import lokaler Werkzeuge einer Abteilung
  liest es nicht: Schemas gehören dem Katalog.

#### Alle Tabellen und Spalten eines Systems

Das Blatt oben ordnet die wenigen Tabellen zu, die das Modell beschreibt. Damit sich jedes Feld nachschlagen lässt, bringt ein Experte
die ganze Liste als [Wissensquelle](knowledge-sources.md#die-liste-der-tabellen-und-spalten) des Systems ein: auf dessen Seite „Wissensquelle anlegen“ mit der Art
„Datenlexikon“, dann „Liste einlesen“. Dafür braucht es den [Wissens-Container](../operate/knowledge-container.md).

- **Die Datei:** `.csv`, auch gepackt als `.csv.gz`, oder `.xlsx` und `.xls` mit höchstens 200.000 Spalten, `.ods` mit höchstens 50.000. Die Überschriften sind die des Blatts
  oben; nötig sind nur Tabelle und Spalte. Datenbank, Schema, Datentyp, Schlüssel und Beschreibung werden auch gelesen, alles andere wird ausgelassen und genannt.
  Höchstens 100 MB je Datei und 1.000.000 Spalten je Liste, wenn [der Admin nichts anderes eingestellt hat](../operate/customization.md#wissensquellen).
- **Jede Zeile zählt,** auch ohne Schlüssel und ohne „Bildet ab“.
- **Die Abfragen unten ohne ihren letzten Filter:** Lassen Sie die Zeile `AND … TABLE_NAME IN (…)` weg, dann kommen alle Tabellen des Schemas heraus. Mehrere Schemas oder Datenbanken fügen Sie in einer Datei zusammen.
- **Die Liste muss nicht vollständig sein.** Die Tabellen der genutzten Module und alle eigenen reichen. Die Zahl der Zeilen kann bei der Auswahl helfen; eingelesen wird sie nie.
- **Eine neue Liste ersetzt die alte** als Ganzes, nach einer Vorschau auf Neues, Geändertes und Wegfallendes. Die Vorschau sehen nur Sie. Wählen Sie innerhalb von
  24 Stunden „Neuen Stand verwenden“, sonst wird die neue Liste gelöscht.
- **Das Modell wird mit der Liste verglichen,** über die Namen von Datenbank, Schema, Tabelle und Spalte, so wie der Dialekt des Schemas sie liest. Genannt werden ein
  abweichender Datentyp oder Schlüssel mit beiden Werten sowie Tabellen und Spalten, die nicht in der Liste stehen oder zu mehreren passen. Zwei Namen, die das Handbuch der Datenbank selbst denselben Typ nennt, etwa `int` und `integer`, sind keine
  Abweichung, eine andere Länge ist eine. Eine Tabelle, die nicht in der Liste steht, muss in der Datenbank nicht fehlen.
- **Nachschlagen:** Im Modus „Expert“ führt der Name der Quelle auf der Seite des Systems zu ihren Tabellen. Suchen Sie nach einem Namen, einem Teil davon oder einem Wort aus einer Beschreibung. Neben jeder Spalte steht das Feld,
  das das Modell ihr zuordnet. Experten und Admins öffnen unter der Suche „Abweichungen zum Modell“.

#### Filterabfragen

Jede Abfrage listet die Spalten der genannten Tabellen mit dem zusammengesetzten Datentyp und der
Schlüsselmarkierung (`IS_KEY`: `YES` für eine Primärschlüsselspalte). Ersetzen Sie das Schema und
die Tabellennamen in der `WHERE`-Klausel, führen Sie die Abfrage in Ihrem Datenbank-Client aus,
speichern Sie das Ergebnis als `.csv` oder `.xlsx`, füllen Sie „Bildet ab“ für die Spalten, die ein
Feld enthalten (ergänzen Sie eine Spalte `Maps` oder `Bildet ab`), und importieren Sie es. Die
Abfragen lesen nur den Katalog, nie die Daten.

SQL Server (auch Azure SQL):

```sql
SELECT c.TABLE_CATALOG, c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME,
       c.DATA_TYPE + CASE
         WHEN c.CHARACTER_MAXIMUM_LENGTH = -1 THEN '(MAX)'
         WHEN c.CHARACTER_MAXIMUM_LENGTH IS NOT NULL
           THEN '(' + CAST(c.CHARACTER_MAXIMUM_LENGTH AS varchar(10)) + ')'
         WHEN c.DATA_TYPE IN ('decimal', 'numeric')
           THEN '(' + CAST(c.NUMERIC_PRECISION AS varchar(10)) + ','
                + CAST(c.NUMERIC_SCALE AS varchar(10)) + ')'
         ELSE '' END AS DATA_TYPE,
       CASE WHEN k.COLUMN_NAME IS NULL THEN 'NO' ELSE 'YES' END AS IS_KEY
FROM INFORMATION_SCHEMA.COLUMNS AS c
LEFT JOIN (
  SELECT ku.TABLE_SCHEMA, ku.TABLE_NAME, ku.COLUMN_NAME
  FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS AS tc
  JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE AS ku
    ON ku.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND ku.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
  WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
) AS k
  ON k.TABLE_SCHEMA = c.TABLE_SCHEMA AND k.TABLE_NAME = c.TABLE_NAME
 AND k.COLUMN_NAME = c.COLUMN_NAME
WHERE c.TABLE_SCHEMA = 'dbo'
  AND c.TABLE_NAME IN ('RECHNUNGSKOPF', 'RECHNUNGSPOS')
ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION;
```

PostgreSQL:

```sql
SELECT c.table_catalog AS "TABLE_CATALOG", c.table_schema AS "TABLE_SCHEMA",
       c.table_name AS "TABLE_NAME", c.column_name AS "COLUMN_NAME",
       c.data_type || CASE
         WHEN c.character_maximum_length IS NOT NULL
           THEN '(' || c.character_maximum_length || ')'
         WHEN c.data_type = 'numeric' AND c.numeric_precision IS NOT NULL
           THEN '(' || c.numeric_precision || ',' || c.numeric_scale || ')'
         ELSE '' END AS "DATA_TYPE",
       CASE WHEN k.column_name IS NULL THEN 'NO' ELSE 'YES' END AS "IS_KEY"
FROM information_schema.columns AS c
LEFT JOIN (
  SELECT ku.table_schema, ku.table_name, ku.column_name
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS ku
    ON ku.constraint_schema = tc.constraint_schema AND ku.constraint_name = tc.constraint_name
  WHERE tc.constraint_type = 'PRIMARY KEY'
) AS k
  ON k.table_schema = c.table_schema AND k.table_name = c.table_name
 AND k.column_name = c.column_name
WHERE c.table_schema = 'public'
  AND c.table_name IN ('orders', 'order_lines')
ORDER BY c.table_name, c.ordinal_position;
```

Oracle (seine Katalogsichten statt `INFORMATION_SCHEMA`; das Schema ist der Eigentümer):

```sql
SELECT SYS_CONTEXT('USERENV', 'DB_NAME') AS TABLE_CATALOG,
       c.OWNER AS TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME,
       c.DATA_TYPE || CASE
         WHEN c.DATA_TYPE IN ('VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR')
           THEN '(' || c.CHAR_LENGTH || ')'
         WHEN c.DATA_TYPE = 'NUMBER' AND c.DATA_PRECISION IS NOT NULL
           THEN '(' || c.DATA_PRECISION || ',' || c.DATA_SCALE || ')'
         ELSE '' END AS DATA_TYPE,
       CASE WHEN k.COLUMN_NAME IS NULL THEN 'NO' ELSE 'YES' END AS IS_KEY,
       m.COMMENTS
FROM ALL_TAB_COLUMNS c
LEFT JOIN (
  SELECT cc.OWNER, cc.TABLE_NAME, cc.COLUMN_NAME
  FROM ALL_CONSTRAINTS ac
  JOIN ALL_CONS_COLUMNS cc ON cc.OWNER = ac.OWNER AND cc.CONSTRAINT_NAME = ac.CONSTRAINT_NAME
  WHERE ac.CONSTRAINT_TYPE = 'P'
) k ON k.OWNER = c.OWNER AND k.TABLE_NAME = c.TABLE_NAME AND k.COLUMN_NAME = c.COLUMN_NAME
LEFT JOIN ALL_COL_COMMENTS m
  ON m.OWNER = c.OWNER AND m.TABLE_NAME = c.TABLE_NAME AND m.COLUMN_NAME = c.COLUMN_NAME
WHERE c.OWNER = 'ERP'
  AND c.TABLE_NAME IN ('RECHNUNGSKOPF', 'RECHNUNGSPOS')
ORDER BY c.TABLE_NAME, c.COLUMN_ID;
```

SAP HANA:

```sql
SELECT (SELECT DATABASE_NAME FROM SYS.M_DATABASE) AS TABLE_CATALOG,
       c.SCHEMA_NAME AS TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME,
       c.DATA_TYPE_NAME || CASE
         WHEN c.DATA_TYPE_NAME IN ('VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'VARBINARY')
           THEN '(' || TO_VARCHAR(c.LENGTH) || ')'
         WHEN c.DATA_TYPE_NAME = 'DECIMAL' AND c.SCALE IS NOT NULL
           THEN '(' || TO_VARCHAR(c.LENGTH) || ',' || TO_VARCHAR(c.SCALE) || ')'
         ELSE '' END AS DATA_TYPE,
       CASE WHEN k.COLUMN_NAME IS NULL THEN 'NO' ELSE 'YES' END AS IS_KEY,
       c.COMMENTS
FROM SYS.TABLE_COLUMNS c
LEFT JOIN SYS.CONSTRAINTS k
  ON k.SCHEMA_NAME = c.SCHEMA_NAME AND k.TABLE_NAME = c.TABLE_NAME
 AND k.COLUMN_NAME = c.COLUMN_NAME AND k.IS_PRIMARY_KEY = 'TRUE'
WHERE c.SCHEMA_NAME = 'ERP'
  AND c.TABLE_NAME IN ('RECHNUNGSKOPF', 'RECHNUNGSPOS')
ORDER BY c.TABLE_NAME, c.POSITION;
```

### Eigenschaften

Weitere Spalten **`Property: <key>`** (`Eigenschaft: <key>`) setzen Freitext-Eigenschaften des
Elements der Zeile, etwa `Property: gdpr` oder `Eigenschaft: kostenstelle`: des Systems, der
Schnittstelle, der Fähigkeit, der Attributgruppe oder, in einer Matrixzeile ohne Gruppe, des
Objekts. Eine leere Zelle lässt die Eigenschaft, wie sie ist. Geben Sie Datumswerte hier als Text
ein (`2028-12-31`). Auf dem Systemblatt wird eine Spalte `Property:` einer bekannten Eigenschaft
(`Property: lifecycle`) wie die eigene Spalte dieser Eigenschaft oben gelesen.

### Werte

<!-- import-guide: yes-no -->
| Art | Schreibweise |
|---|---|
| Ja | `ja`, `yes`, `true`, `wahr`, `x`, `1` (auch Excels `TRUE`) |
| Nein | `nein`, `no`, `false`, `falsch`, `0`, `-` (oder die Zelle leer lassen) |

- **Listen** („Werke“, „Genutzt von“, „Tags“, „Daten“, „Pflege“, „Attribute“, „Unterstützt
  durch“, auf den Blättern der Kennzahlen und Felder „Andere Namen“, „Hinweise“, „Beispielfragen“
  und „Codeliste“): Einträge getrennt durch `,`, `;` oder einen Zeilenumbruch, etwa `werk_a, werk_b`. Eine
  Listenzelle ergänzt nur: Das Element behält jeden Eintrag, den es hat, und erhält die fehlenden.
  Ein Eintrag, der selbst `,` oder `;` enthält, steht in geraden doppelten Anführungszeichen:
  `"Länge, Breite", Gewicht` sind zwei Einträge. Die Vorlage schreibt solche Einträge so; ein
  doppeltes Anführungszeichen darin wird verdoppelt (`""`).
- **Verweise** (Verantwortlich, Werke, genutzt von, Quelle, Ziel, Middleware, Daten, Pflege, die
  Systemspalten, das führende System und die Konsumenten, übergeordnet, unterstützt durch) nennen
  ein Element über seine ID oder seinen ID-Pfad oder über seinen Namen. Sie dürfen ein Element
  nennen, das eine Zeile derselben Datei anlegt: Der Import liest zuerst die Systeme, dann die
  Stammdaten, die Schnittstellen, die Fähigkeiten, die Kennzahlen, die Felder und zuletzt die
  Tabellen, sodass eine Schnittstelle zwei neue Systeme aus derselben Arbeitsmappe verbinden kann.
- **Bekannte Werte** von „Kategorie“, „Protokoll“, „Format“ und „Auslöser“ stehen auf dem Blatt
  „Anleitung“; IDs und Bezeichnungen auf Deutsch oder Englisch funktionieren beide, Groß- und
  Kleinschreibung spielt keine Rolle.

## 4. Wie Zeilen ihr Element finden

- **Zuerst über die ID.** Eine Zeile mit ID ändert das Katalogelement mit dieser ID. Eine unbekannte
  ID legt ein neues Element mit genau dieser ID an. Die ID eines Elements einer anderen Art
  überspringt die Zeile.
- **Dann über den Namen**, bei einer Zeile ohne ID: Der Name wird ohne Rücksicht auf Groß- und
  Kleinschreibung und überzählige Leerzeichen mit den Elementen des Katalogs verglichen. Ein Element
  der Art der Zeile: Die Zeile ändert es. Keines: ein neues Element mit vorgeschlagener ID. Mehrere,
  oder eines einer anderen Art: Die Zeile wird übersprungen; geben Sie ihr dann ihre ID. Es gibt
  keinen unscharfen Abgleich: `Mueller` und `Müller` sind zwei Namen.
- **Eine über den Namen gefundene Zeile behält den Namen.** Nur eine Zeile mit ID ändert den
  Anzeigenamen eines Elements; die ID selbst ändert sich nie (eine ID umzubenennen ist das Umbenennen
  im Editor, F2).
- **`local`-Elemente werden nie getroffen.** Eine Zeile, deren Name dem lokalen Element einer
  Abteilung gleicht, legt ein Katalogelement an und überlässt das lokale der Prüfliste, wo ein
  Experte es zuordnet oder in den Katalog übernimmt
  ([Leitfaden zur Prüfung](../use/review-and-decide.md#lokale-elemente-übernehmen-oder-zuordnen)). Die
  Vorschau sagt es in der Zeile.
- **Eine Zeile je Element.** Eine zweite Zeile für dasselbe Element (oder dieselbe Gruppe) wird
  übersprungen.

## 5. Die Vorschau prüfen

1. **„Datei auswählen“** und wählen Sie Ihre `.xlsx`, `.xls`, `.ods` oder `.csv`.
2. Bei einer CSV-Datei zeigt **„Inhalt“**, was die Datei enthält, erkannt an ihren Spalten. Steht
   dort „Bitte wählen“, wählen Sie „Systeme“, „Schnittstellen“, „Stammdaten“, „Fähigkeiten“,
   „Kennzahlen“, „Felder“ oder „Tabellen“.
3. **„Prüfen“.** Der Server liest jede Zeile gegen den aktuellen Commit des Stands und zeigt die
   „Vorschau“. Noch wird nichts geschrieben.
4. Bei einer Datei mit Tabellenblatt nennt **„System der Tabellen“** oberhalb der Vorschau das
   System oder den Container einer Schemaliste ohne Spalte „System“: Wählen Sie eines der Systeme
   und Container des Katalogs (ein Container nach seinem System, etwa die Datenbank des ERP
   `erp.db`), und die Vorschau plant damit neu. Die Auswahl füllt jede leere Zelle „System“; eine
   gefüllte Zelle gilt weiter. Die erste Auswahl, aus der Datei, nennt keines. „Übernehmen“ und
   „Als Vorschlag speichern“ senden dieselbe Auswahl.

Die Vorschau:

- **„Blätter“**: ein Reiter je Inhaltsblatt mit seiner Zeilenzahl. Hinweise nennen die Blätter und
  Spalten, die nicht gelesen werden, und Zeilen, deren Name dem eines anderen Elements gleicht.
- **Die Zeilen**, mit „Zeile“ (wie Excel sie zählt, die Kopfzeile ist Zeile 1), „ID“, „Name“,
  „Aktion“, „Details“ und „übernehmen“. Die Aktionen: „Neu“ (das Element wird angelegt, mit seinen
  Feldern und Eigenschaften), „Ändern“ (jedes geänderte Feld als alt → neu), „Unverändert“ (die
  Zeile entspricht dem Katalog) und „Übersprungen“ (mit dem Grund, der die Spalte nennt). Eine
  übersprungene Zeile hält die anderen nie auf.
- **„Diagnosen“**: die Befunde, die der Import brächte („neu“) und beseitigte („behoben“). „Die
  Befunde ändern sich nicht.“, wenn es keine gibt.
- **Die Fußzeile**: die Zahl der Änderungen, der Stand und der Commit, auf dem die Vorschau geplant
  wurde, etwa „42 Änderungen auf main, Stand 3f2a91c“.

Entfernen Sie den Haken bei „übernehmen“ in einer Zeile, um sie auszulassen: Die Vorschau plant neu
(„Wird neu geplant …“), zeigt die Zeile als „Nicht übernommen: von Ihnen abgewählt.“ und überspringt
die Zeilen, die auf sie verwiesen. Um eine übersprungene Zeile zu beheben, korrigieren Sie die
Datei, wählen „Andere Datei“, wählen sie erneut aus und „Prüfen“.

Gründe, aus denen eine Zeile übersprungen wird, und was zu tun ist:

| Grund | Abhilfe |
|---|---|
| Ein Pflichtwert fehlt | Füllen Sie „Name“ („Stammdaten“ in der Matrix) sowie „Quelle“ und „Ziel“ einer neuen Schnittstelle |
| Eine ID ist ungültig | Buchstaben, Ziffern und `_`, beginnend mit einem Buchstaben oder `_`; kein DSL-Schlüsselwort |
| Ein Wert ist ungültig oder zu lang | Verwenden Sie einen Wert, den das Blatt „Anleitung“ listet, oder einen kürzeren Text |
| Ein Verweis ist unbekannt, mehrdeutig oder von einer anderen Art | Verwenden Sie die ID des Elements; prüfen Sie die Schreibweise des Namens |
| Eine Abteilung oder ein Werk gibt es noch nicht | Schreiben Sie auf dem Systemblatt den Namen (`Finanzen`, nicht `finanzen`), und die Zeile legt sie an; anderswo nennen Sie sie auf dem Systemblatt derselben Datei oder deklarieren sie vorher |
| Die übergeordnete Fähigkeit weicht ab | Der Import verschiebt nie eine Fähigkeit; verschieben Sie sie im Editor oder lassen Sie „Übergeordnet“ leer |
| Eine Kennzahl gehört einer anderen Abteilung | Der Import verschiebt nie eine Kennzahl; lassen Sie „Abteilung“ leer oder nennen Sie ihre Abteilung |
| Eine andere Zeile beschreibt dasselbe Element | Führen Sie die beiden Zeilen zusammen |
| Nicht genau ein L | Ein L je Gruppenzeile (die Zeile der eigenen Konsumenten des Objekts enthält nur Cs) und eines in jeder neuen Gruppe |
| Das führende System weicht ab | Der Import ändert nie das führende System einer Gruppe; ändern Sie es im Editor oder in einem Formular |
| Der Entstehungsort weicht ab | Der Import ändert nie den Entstehungsort von Bewegungsdaten; ändern Sie ihn im Editor |
| Gruppe, Typ, Schlüsselfeld oder Verweis eines Felds weichen ab | Der Import ändert nie die Struktur eines Felds (er ergänzt sie nur); ändern Sie sie im Editor oder lassen Sie die Zelle leer |
| System oder Datenbank eines Schemas weichen ab | Der Import verschiebt nie ein Schema; lassen Sie „System“ und „Datenbank“ in einer Zeile mit der „ID“ des Schemas leer oder nennen Sie seine eigenen |
| Schlüssel oder Zuordnung einer Spalte weichen ab | Der Import nimmt nie eine Spalte aus dem Schlüssel und ändert nie ihre Zuordnung; ändern Sie sie im Editor oder lassen Sie die Zelle leer |
| Benannte Gruppen und eine implizite Gruppe | Geben Sie jeder Zeile des Objekts eine Gruppe oder keiner (C4V-MD-005) |
| Quelle, Ziel oder Richtung weichen ab | Der Import ändert nie die Endpunkte einer bestehenden Schnittstelle; ändern Sie sie im Editor |
| Die Änderung ließ sich nicht planen | Die Details nennen den Grund und die Spalte; korrigieren Sie diese Zelle |

## 6. Was ein Import nie tut

- **Er löscht nie.** Eine Zeile, die in der Datei fehlt, lässt ihr Element stehen; ein fehlender
  Listeneintrag, ein fehlender Konsument und eine fehlende pflegende Abteilung bleiben.
- **Er leert nie.** Eine leere Zelle lässt den Wert stehen.
- **Er benennt nie eine ID um**, und eine über den Namen gefundene Zeile ändert nie den Namen.
- **Er ändert nie das führende System einer Gruppe**, den Entstehungsort von Bewegungsdaten, Gruppe,
  Typ, Schlüsselmarkierung oder Verweis eines bestehenden Felds (er ergänzt sie nur), Quelle, Ziel
  oder Richtung einer Schnittstelle, System oder Datenbank eines Schemas oder die
  Schlüsselmarkierung oder Zuordnung einer bestehenden Spalte (er ergänzt sie nur).
- **Er benennt nie einen physischen Namen um**, weder eines Schemas noch einer Tabelle oder Spalte.
- **Er verschiebt nie eine Fähigkeit** oder eine Kennzahl, benennt nie eine Kennzahl um und entfernt
  nie Nutzung oder Unterstützung.
- **Er ordnet nie ein `local`-Element** dem Katalogelement zu, das er anlegt.
- **Er schreibt nie eigenen DSL-Text.** Jede Zeile wird zu denselben gezielten Änderungen, die ein
  Formular vornimmt: Eine neue Deklaration kommt in die Katalogdatei, die bereits die meisten
  Elemente dieser Art deklariert, hinter die Deklaration dieser Art mit der nächstkleineren ID (vor
  die erste nach ID, wenn keine kleiner ist, ans Ende einer Datei, die keine dieser Art hat), und
  Formatierung, Kommentare und Reihenfolge der Autoren bleiben erhalten.

Elemente, Listeneinträge oder Konsumenten zu entfernen und ein führendes System, einen
Entstehungsort, einen Endpunkt oder die Struktur eines Felds zu ändern, bleibt dem Editor und den
Formularen vorbehalten.

## 7. Übernehmen oder als Vorschlag speichern

Die Fußzeile bietet zwei Wege, für jede Zeile, die übernommen und nicht übersprungen wird. Es gilt
alles oder nichts: Der Commit oder der Vorschlag enthält jede geplante Zeile oder keine. Auf einem
`main` ohne Commit bietet sie nur „Übernehmen“ an
([Mit einer leeren Installation beginnen](#mit-einer-leeren-installation-beginnen)).

- **„Übernehmen“** schreibt **einen Commit** auf den Stand, nach derselben Prüfung „Keine neuen
  Fehler“ wie jedes Speichern. Herkunft des Commits ist der Import, seine Nachricht nennt die Datei
  und die Zahl der Änderungen, und das Audit-Protokoll verzeichnet ihn. „Übernommen“ bestätigt ihn
  mit dem neuen Commit.
- **„Als Vorschlag speichern“** legt **einen Änderungsvorschlag** für den Stand an, mit dem Titel
  „Import aus systeme.xlsx“ nach Ihrer Datei und der Herkunft „Tabellen-Import“. „Vorschlag
  angelegt“ nennt seine Nummer; „Vorschlag öffnen“ zeigt ihn. Ein Experte prüft und übernimmt ihn
  wie jeden Vorschlag
  ([Leitfaden zur Prüfung](../use/review-and-decide.md#vorschläge-aus-einem-tabellen-import));
  nutzen Sie diesen Weg, wenn eine Kollegin oder ein Kollege den Import ansehen soll, bevor er
  ankommt.

Beide Knöpfe bleiben gesperrt, mit dem Grund darunter, wenn:

- **der Import neue Fehler brächte**: Die Liste „Diagnosen“ nennt sie. Korrigieren Sie die Datei
  oder wählen Sie die Zeilen ab, die sie verursachen. Es gibt keine Übersteuerung, für keine Rolle;
- **die Datei nichts ändert**: Jede Zeile ist „Unverändert“ oder „Übersprungen“. Dieselbe Datei
  zweimal zu importieren ist dieser Fall;
- **mehr als 500 Änderungen**: Ein Import schreibt höchstens 500, etwa „612 Änderungen; ein Import
  schreibt höchstens 500. Wählen Sie Zeilen ab oder teilen Sie die Datei.“ Die Vorschau zeigt
  weiterhin jede Zeile und ihren Grund, aber keine Diagnosen und nichts zum Absenden, bis Sie Zeilen
  abwählen oder die Datei teilen (Abschnitt 8).

**Wenn sich der Stand inzwischen bewegt hat.** Hat jemand nach Ihrer Vorschau auf den Stand
gespeichert, schreibt „Übernehmen“ nicht, was Sie nicht gesehen haben: Ein Dialog sagt etwa „main
wurde inzwischen geändert“, mit der Zahl der Änderungen auf dem neuen Commit. „Aktualisieren“ zeigt
die neue Vorschau, und Sie wählen erneut „Übernehmen“; „Abbrechen“ behält die alte Vorschau. „Als
Vorschlag speichern“ plant ohne Rückfrage auf dem aktuellen Commit: Die Prüfung sieht das Ergebnis.

**Wenn sich die Datei nicht lesen lässt**, sagt der Dialog, warum: keine `.xlsx`, `.xls`, `.ods`
oder `.csv`, ein Kennwort, eine leere Datei, mehr als 1000 Zeilen in einem Blatt, keine bekannte
Spalte in der ersten Zeile, eine Datei über der Größengrenze oder eine Arbeitsmappe mit mehr als
5 Millionen Zellen (sie wird als nicht lesbare Datei abgelehnt).

## 8. Große Dateien

- **Was zählt.** Ein neues Element ist eine Änderung, plus eine je Eigenschaft, die es erhält; ein
  geändertes Element ist eine Änderung je geändertem Feld oder geänderter Eigenschaft; eine neue
  Attributgruppe ist eine Änderung. Eine neue physische Tabelle ist mit all ihren Spalten eine
  Änderung, ein neues Schema eine weitere. Eine Abteilung oder ein Werk, die das Systemblatt anlegt,
  ist eine Änderung, ebenso jeder ergänzte Eintrag in „Genutzt von“ oder „Unterstützt durch“.
  250 neue Systeme und 250 neue Schnittstellen füllen einen Import; ebenso 100 neue Systeme mit je
  vier Einträgen in „Genutzt von“.
- **Nach Art aufteilen.** Importieren Sie zuerst die Systeme, dann die Schnittstellen und die
  Stammdaten in einer zweiten Datei: Die Verweise der zweiten Datei finden die Systeme, die die
  erste angelegt hat.
- **Oder Zeilen abwählen**, importieren und dann dieselbe Datei erneut importieren: Die bereits
  importierten Zeilen sind jetzt „Unverändert“, und der Rest kann folgen.

## Mit einem API-Token

Der Dialog nutzt vier REST-Routen, die ein Skript mit einem API-Token aufrufen kann
([API-Tokens](../operate/running.md#api-tokens)): die Vorlage mit dem Token aller, die das Modell
lesen dürfen, die Vorschau und beide Arten des Absendens mit dem eines Experten oder Admins. Die Datei reist base64-codiert im
JSON-Body; Vorschau und Absenden schicken dieselbe Datei erneut.

| Route | Tut | Token-Scope |
|---|---|---|
| `GET /api/v1/refs/<ref>/import/template?format=xlsx&locale=en` (oder `format=csv&content=interfaces&locale=en`; mit `format=xlsx&starter=capabilities` stattdessen die Startkarte der Fähigkeiten) | Die Vorlage, gefüllt aus einem beliebigen Stand oder Commit, auch einem Snapshot | read |
| `POST /api/v1/refs/<ref>/import/preview` | Die Vorschau | read |
| `POST /api/v1/refs/<ref>/import` | Ein Commit, mit dem Commit und dem Plan-Hash der Vorschau | commit |
| `POST /api/v1/refs/<ref>/import/proposals` | Ein Vorschlag | propose |

`<ref>` ist für die Vorschau und beide Arten des Absendens `main` oder ein Szenario
(`scenario%2Fsoll-2027`). Ein Token mit den Scopes read und propose kann nur vorschlagen.

Für eine gefilterte Schemaliste ohne Spalte „System“ nehmen die drei `POST`-Bodys
`"system": "element:erp.db"` neben `"file"` an: das System oder den Container, das jede leere Zelle
„System“ des Tabellenblatts füllt ([Tabellen](#tabellen-physische-spalten)); `"content": "tables"` nennt
den Inhalt einer CSV-Datei, wo ihre Spalten ihn nicht verraten.

Auf einem `main` ohne Commit ([Mit einer leeren Installation beginnen](#mit-einer-leeren-installation-beginnen))
ist `baseCommit` der Vorschau `null`, und die Commit-Route nimmt `"expectedHead": null` für den
ersten Commit. Die Vorschlagsroute antwortet dort mit `ref_not_found`, wie jede Route für ein
Szenario, das es nicht gibt: Ein Vorschlag braucht einen Commit, auf dem er steht.

## Auf einem lokalen Checkout

`c4visual import <file> [dir]` führt denselben Import auf einem Arbeitsbereich-Ordner aus, etwa Ihrem
Klon des Unternehmens-Repositorys oder dem Checkout eines CI-Jobs
([die Kommandozeile](expert-tools.md#4-die-kommandozeile-in-der-ci)). Er liest die Datei wie
der Server, gleicht die Zeilen mit den Dateien des Ordners ab und plant sie nach denselben Regeln:
ergänzend, höchstens 500 Operationen, keine neuen Fehler.

```sh
c4visual import systeminventar.xlsx .            # the preview: each row, the files, new findings
c4visual import systeminventar.xlsx . --apply    # writes the planned files into the folder
c4visual import schnittstellen.csv . --content interfaces --json
```

- Ohne `--apply` gibt er nur die Vorschau aus: jede Zeile als New, Change, Unchanged oder Skipped mit
  ihren Änderungen und Hinweisen, die Dateien, die der Import schreiben würde, und die Befunde, die
  er hinzufügen würde.
- `--apply` schreibt die Dateien. Jede Datei behält ihre Zeilenenden. Nichts wird committet: Prüfen
  Sie die Änderung mit `git diff`, dann committen und pushen Sie sie (oder öffnen Sie einen Vorschlag
  per Push, [Vorschlagen per Push](expert-tools.md#per-push-vorschlagen)).
- `--apply` schreibt alle Dateien oder keine. Er schreibt nichts, wenn sich eine Datei seit der
  geplanten Vorschau geändert hat, wenn eine Datei, die er anlegen würde, schon existiert, oder wenn
  ein Pfad gegen die Pfadregeln der App verstößt: ein Name, den Windows nicht auschecken kann, oder
  einer, der sich von einem anderen nur in Groß- und Kleinschreibung unterscheidet (Windows und macOS
  halten nur einen der beiden). Der Befehl endet dann mit 1 oder 2 und nennt die Datei.
- `--content systems|masterData|interfaces|capabilities|measures|fields|tables` legt fest, was eine
  CSV-Datei enthält, wie die Inhaltsauswahl des Dialogs (`measures`: das Kennzahlenhandbuch,
  `fields`: die Felder, `tables`: die physischen Spalten); standardmäßig ergibt es sich aus den
  Spalten. Die Kommandozeile hat keine Systemauswahl: Geben Sie dem Tabellenblatt eine Spalte
  „System“.
- Zeilen abwählen gibt es nicht: Entfernen Sie die Zeile stattdessen aus der Datei.
- `--json` gibt die Zeilen, Blätter und Hinweise so aus, wie die Vorschau des Servers sie hat, dazu
  die geplanten `files`, die Befunde `introduced` und `resolved` und den `status`.
- Exit-Codes: `0` die Vorschau oder die geschriebenen Dateien (auch wenn die Datei nichts ändert),
  `1` der Import wird abgelehnt (ein neuer Fehler, mehr als 500 Operationen oder ein Pfad, den die
  App ablehnt; nichts wird geschrieben), `2` der Befehl konnte nicht laufen (eine unbekannte Option
  oder eine Datei, die der Import nicht lesen kann oder ablehnt: fehlend, unlesbar, keine bekannten
  Spalten, mehr als 1000 Zeilen in einem Blatt, mehr als 5 Millionen Zellen, zu groß; mit `--apply`
  auch eine Datei, die sich seit der geplanten Vorschau geändert hat, eine anzulegende Datei, die
  schon existiert, eine schreibgeschützte Datei, die sich ändern soll, oder ein gescheiterter
  Schreibvorgang) ([die Befehlsreferenz](../../reference/cli.md#c4visual-import)).

Die Kommandozeile hat keine Anmeldung: Sie schreibt den Ordner als Sie. Die Regeln des Servers
gelten, wenn die Änderung ihn erreicht, per Push oder Upload.

## Wer was darf

| Aktion | Betrachter | Key-User | Experte, Admin |
|---|:-:|:-:|:-:|
| Die Vorlage herunterladen (auch über „Katalog exportieren“, das Kennzahlenhandbuch und die Tabellenliste) | ✓ | ✓ | ✓ |
| Vorschau | | | ✓ |
| Die lokalen Werkzeuge der eigenen Abteilung importieren (Blätter Systeme und Schnittstellen), immer als Vorschlag | | ✓ | |
| Auf `main` oder ein Szenario importieren | | | ✓ |
| Einen Import als Vorschlag speichern | | | ✓ |
| Einen Import-Vorschlag prüfen und übernehmen | | | ✓ |

Der Server setzt diese Regeln durch, was immer der Ansichtsmodus zeigt
([ADR-0032](../../adr/0032-spreadsheet-import.md#who-imports-onto-which-refs)).
