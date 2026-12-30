# Kennzahlen und woher die Zahlen kommen

<p class="lead">Was das Unternehmen misst, welcher Abteilung jede Kennzahl gehört, welche Berichte sie zeigen und wie ihre Zahl von der Quelltabelle bis in den Bericht kommt. Für die Geschäftsführung, das Controlling und alle, die fragen, woher eine Zahl kommt.</p>

**Kennzahlen** in der Navigation beantwortet vier Fragen: welche Kennzahlen das Unternehmen hat,
was jede bedeutet, wem sie gehört und woher ihre Zahl kommt. Jede Kennzahl und jeder Bericht gehört
einer Abteilung.

Im Beispielunternehmen Muster Antriebstechnik gehören die meisten Kennzahlen und der Monatsbericht
Geschäftsführung dem Controlling; Vertrieb, Einkauf und Service gehören die übrigen.

## Eine Kennzahl finden

Die Seite hat in jedem Modus die Reiter **Kennzahlen** und **Berichte**. Hat die IT die
Datenbanktabellen beschrieben, folgt ein dritter Reiter, **Herkunft**. Jeder Reiter, jede Kennzahl
und jeder Bericht hat eine eigene Adresse, und die Befehlspalette öffnet sie auch.

**Kennzahlen** listet jede Kennzahl:

| Spalte | Zeigt |
|---|---|
| **Kennzahl** | Ihren Namen; ein Klick öffnet ihre Seite |
| **Abteilung** | Die Abteilung, der sie gehört |
| **Einheit**, **Ziel** | Wie die Abteilung sie erfasst hat |
| **Berichte** | Die Berichte, die sie zeigen |
| **Daten** | **verknüpft**, wenn die Kennzahl die Daten nennt, aus denen sie berechnet wird, oder eine Formel über andere Kennzahlen ist; sonst **ohne Daten** |
| **Befunde** | Was C4visual zu ihr gefunden hat |

Eine Kennzahl **ohne Daten** hat eine Definition, aber nichts im Modell sagt, woher ihre Zahl
kommt. Die Zeile neben der Überschrift zählt sie: im Beispielunternehmen *19 Kennzahlen* und *1 ohne
Daten*, die Kundenzufriedenheit des Service, deren Umfrage noch nicht modelliert ist.

- Das Suchfeld findet eine Kennzahl über ihren Namen oder einen ihrer anderen Namen: *Net sales*
  findet Nettoumsatz.
- **Filter** wählt eine **Abteilung**, und **Nur ohne Daten** behält die Kennzahlen, die noch
  niemand mit Daten verknüpft hat. Die Filter sind Teil der Adresse; **Filter zurücksetzen** hebt sie
  auf.
- **Kennzahlenhandbuch herunterladen (.xlsx)** speichert eine Excel-Arbeitsmappe des offenen Stands
  mit jeder Kennzahl, ihrer Definition, Einheit, ihrem Ziel, Eigentümer und ihren Berichten. Alle,
  die das Modell lesen dürfen, dürfen sie herunterladen. Im Modus **Expert** finden Experten und
  Admins daneben auch **Aus Tabelle übernehmen**
  ([Aus Tabellen importieren](../model/import.md)).
- **Exportieren** speichert die Tabelle als CSV oder Excel.

## Die Seite einer Kennzahl lesen

Unter dem Titel listet **auch:** die anderen Namen der Kennzahl (für Nettoumsatz: Umsatz, Net
sales). Die Liste darunter nennt immer:

| Eintrag | Bedeutet |
|---|---|
| **Definition** | Was die Zahl misst und wie sie berechnet wird |
| **Einheit**, **Richtung**, **Ziel** | Etwa **Höher ist besser** |
| **Verantwortlich** | Die Abteilung |
| **Berichte** | Die Berichte, die sie zeigen, oder **in keinem Bericht** |

Ein Wert, den niemand erfasst hat, lautet **nicht angegeben**. Wo sie erfasst sind, folgen:

- **Zeitbezug**: das Datum, nach dem die Kennzahl gezählt wird.
- **Aufgliederung**: wonach sie sich aufteilen lässt, ein Weg je Zeile, etwa Rechnungsempfänger →
  Kundengruppe.
- **Filter**: was sie auslässt, etwa Rechnungen zwischen Konzerngesellschaften.
- **Formel**: für eine aus anderen Kennzahlen berechnete Kennzahl, jede davon ein Link.
- **Hinweise** und **Beispielfragen**.

Die eigenen Befunde der Kennzahl stehen neben der Liste unter **Befunde**.

## Sehen, woher die Zahl kommt

**Woher kommt die Zahl?** folgt auf die Liste: eine Zeile für jeden Schritt auf dem Weg.

| Zeile | Nennt |
|---|---|
| **Feld** | Das Feld, aus dem die Kennzahl berechnet wird, mit seinen Bewegungsdaten. **Daten** für eine Kennzahl, die ganze Datensätze zählt. |
| **Entsteht in** | Das System, das die Datensätze erzeugt; bei Stammdaten **Führendes System** |
| **Erfasst in** | Jeden Prozessschritt, der die Daten schreibt, mit Prozess und Abteilung |
| **Gespeichert in** | Die Quellspalte, die den Wert hält (wenn die IT die Datenbanktabellen beschrieben hat) |
| **Im DWH** | Die Spalte im Data Warehouse, mit der Spalte, aus der sie geladen wird, der Schnittstelle und ihrem Rhythmus, und was beim Lesen zu beachten ist |
| **Gezeigt in** | Die Berichte |

Jeder Name öffnet seine Seite; ein Prozess öffnet seinen Ablauf. Eine leere Zeile sagt es, etwa
**kein Prozessschritt schreibt diese Daten**.

::: tip Ein Beispiel aus dem Beispielunternehmen
Nettoumsatz kommt aus dem Feld Nettowert der Rechnungsposition. Er entsteht in Vertrieb und
Fakturierung des ERP und wird von den Fakturierungsschritten von Auftragsabwicklung, Vertrieb und
Service erfasst. Er steht in RECHNUNGSPOS.NETTO im ERP, wird nach FACT_SALES.NET_AMOUNT auf der
BI-Plattform geladen (Gutschriften sind negative Zeilen) und im Monatsbericht Geschäftsführung
gezeigt.
:::

Eine aus anderen berechnete Kennzahl zeigt stattdessen **Berechnet aus**, und jede ihrer Kennzahlen
hat auf ihrer Seite ihre eigene Kette: Deckungsbeitrag ist Nettoumsatz minus Herstellkosten des
Umsatzes. Eine Kennzahl ohne Daten sagt **Diese Kennzahl ist noch mit keinen Daten verknüpft.**
Befunde auf dem Weg, etwa ein in Excel gebauter Bericht, stehen unter der Kette.

### Dieselbe Kette in jedem Modus

- Der Modus **Management** liest sie in fachlichen Worten: Die Systemzeile heißt **Herkunft** und sagt
  **aus dem führenden System**, die Schritte lassen weg, welchen Beleg sie schreiben, und der Name
  von Bewegungsdaten ist reiner Text.
- In den Modi **Management** und **Key-User** nennen **Gespeichert in** und **Im DWH** die Systeme
  statt Tabellen: *im ERP*, und *aus dem DWH der Berichtsplattform (BI), geladen aus ERP*.
- Der Modus **Expert** ergänzt die Kennung der Kennzahl neben dem Titel, den Pfad des Felds und die
  Kennung des Schritts in der Kette, die **Quelle** in den Dateien und **Im Editor öffnen**.

**Herkunft als Diagramm** im Seitenkopf zeichnet denselben Weg als Bild
([weiter unten](#den-zahlen-im-diagramm-folgen)).

## Die Berichte ansehen

**Berichte** listet jeden Bericht:

| Spalte | Zeigt |
|---|---|
| **Bericht** | Seinen Namen; ein Klick öffnet seine Seite |
| **Abteilung** | Die Abteilung, der er gehört |
| **Werkzeug** | Das System, in dem der Bericht gebaut ist. **lokal** kennzeichnet ein eigenes Werkzeug eines Fachbereichs, meist eine Excel-Arbeitsmappe. |
| **Kennzahlen**, **Empfänger**, **Rhythmus** | Was er zeigt, für wen und wie oft |

Er hat dieselbe Suche und denselben Filter **Abteilung** wie die Kennzahlen. Die Seite eines Berichts
nennt **Beschreibung**, **Verantwortlich**, **Werkzeug**, **Kennzahlen**, **Empfänger** und
**Rhythmus**.

Im Beispielunternehmen laufen der Monatsbericht Geschäftsführung des Controllings und der
Wochenbericht Vertrieb auf der BI-Plattform. Der Einkauf baut seinen Lieferantenbericht in einer
eigenen Arbeitsmappe: Er ist **lokal** und ein Befund.

Key-User finden die Kennzahlen und Berichte ihrer Abteilung in **Mein Bereich** unter **Kennzahlen
und Berichte**; **Zu den Kennzahlen** öffnet die Liste, auf die Abteilung gefiltert. Wie sie eine
vorschlagen, steht in
[Den eigenen Bereich pflegen](keep-your-department-current.md#eine-kennzahl-oder-einen-bericht-vorschlagen).

## Sehen, wie weit die Kennzahlen belegt sind

**Herkunft**, der dritte Reiter, sobald die IT die Datenbanktabellen beschrieben hat, öffnet in jedem
Modus **Herkunft der Kennzahlen**: jede Kennzahl mit **Kennzahl**, **Abteilung**, **Berichte**,
**Bis zur Quelle belegt** (**ja**, oder **nein** in einem grauen Chip) und **Gespeichert in**, die
noch nicht belegten Kennzahlen zuerst.

- Bei einer belegten Kennzahl nennt **Gespeichert in** die Quellspalten, aus denen ihre Zahl kommt,
  etwa *ERP · RECHNUNGSPOS.NETTO*; in den Modi **Management** und **Key-User** nur das System.
- Bei den übrigen sagt es, was fehlt: ein Feld **in keiner Quelltabelle**, eine Kennzahl aus noch
  nicht belegten Kennzahlen oder **ohne Daten**.

Die Zeile über der Tabelle zählt im Beispielunternehmen *15 von 19 Kennzahlen bis zur Quelle
belegt*. **Alle**, **Belegt** und **Nicht belegt** grenzen die Zeilen ein, der Filter die Abteilung
und den Bericht. **Exportieren** speichert die Tabelle.

### Die Zusammenfassung unter Architektur

**Architektur**, **Überblick** fasst alles in jedem Modus unter **Berichtswesen** zusammen, sobald
das Modell eine Kennzahl oder einen Bericht hat:

| Kachel | Zeigt | Ein Klick öffnet |
|---|---|---|
| **Kennzahlen** | Ihre Zahl | Die Kennzahlen |
| **Berichte** | Ihre Zahl, etwa *davon 1 lokal (Excel)* | Die Berichte |
| **Mit Daten verknüpft** | Den Anteil der mit Daten verknüpften Kennzahlen: *18 von 19 Kennzahlen* | |
| **Bis zur Quelle belegt** | Den Anteil der Kennzahlen, deren Weg eine Quellspalte erreicht: *15 von 19 Kennzahlen* | **Herkunft der Kennzahlen** auf **Nicht belegt** |
| **Auf Plattform mit Vertragsende** | Die Berichte, deren Werkzeug ein Vertragsende hat, mit Plattform und Datum | Was an dieser Plattform hängt |

## Den Zahlen im Diagramm folgen

**Herkunft als Diagramm** auf der Seite einer Kennzahl, eines Berichts oder einer Tabelle öffnet in
jedem Modus **Herkunft der Zahlen** (für einen Bericht) oder **Herkunft der Zahl** (für eine
Kennzahl).

![Das Herkunftsdiagramm des Monatsberichts Geschäftsführung: Quelltabellen, DWH-Tabellen, Kennzahlen und der Bericht von links nach rechts, die noch nicht bis zur Quelle belegten Kennzahlen als eine graue Karte](../../img/lineage-de.png "Der Weg der Zahlen des Monatsberichts, von den Quelltabellen bis zum Bericht.")

Vier Spalten laufen von links nach rechts: **Quelltabellen**, **DWH-Tabellen**, **Kennzahlen** und
**Berichte**. Beim Monatsbericht Geschäftsführung werden die Rechnungspositionen und -köpfe des ERP in
den Umsatz-Fakt des DWH geladen, die belegten Kennzahlen lesen ihn, und der Bericht zeigt sie.

Die Linien sagen, wie die Daten reisen:

- Von einer Quelltabelle in eine DWH-Tabelle, beschriftet damit, wie oft geladen wird (dem Rhythmus
  der Schnittstelle, die es trägt; im Modus **Expert** mit dem Namen der Schnittstelle). Die Linie
  ist gestrichelt und mit **ohne Schnittstelle** markiert, wenn keine Schnittstelle das Laden trägt.
- Von einer Tabelle zu einer Kennzahl, beschriftet mit den Spalten, die die Kennzahl liest; im Modus
  **Management** mit den Namen der Felder.
- Von einer Kennzahl zu ihrem Bericht.

Befunde stehen als Marken auf den Karten. Eine Kennzahl, deren Weg eine Quellspalte erreicht, heißt
**bis zur Quelle belegt**. Die übrigen stehen zusammen in einer grauen Karte, etwa *4 Kennzahlen noch
nicht bis zur Quelle belegt*. Ein Klick zeigt sie einzeln; der Pfeil an einer von ihnen faltet sie
wieder zusammen. Der Öffnen-Knopf der Karte öffnet **Herkunft der Kennzahlen** auf **Nicht
belegt**, auf den Bericht gefiltert.

- *Klicken Sie auf eine Kennzahl*, um ihr eigenes Diagramm zu öffnen. *Klicken Sie auf eine Tabelle
  oder den Bericht*, um die Details neben dem Diagramm zu sehen; ein Doppelklick oder
  <kbd>Enter</kbd> öffnet die Seite.
- In den Modi **Management** und **Key-User** heißt eine Tabelle danach, was sie hält und wo, etwa
  *Rechnungsposition · DWH*; im Modus **Expert** nach ihrem physischen Namen.
- **Einfärben nach** **System**, dem Standard, färbt die Tabellen und den Bericht nach ihrem System
  ein, mit den Farbprofilen der Landschaft; **Standard** zeigt die schlichten Karten.
- **Präsentieren** zeigt das Diagramm bildschirmfüllend, und **Exportieren** speichert es als SVG,
  PNG oder PDF.

## Die Datenbanktabellen nachschlagen

Hat die IT oder der BI-Partner die Datenbanktabellen beschrieben, zeigt C4visual, wo die fachlichen
Daten physisch liegen und wie sie ins Data Warehouse (DWH) und in die Berichte kommen. Im
Beispielunternehmen sind die Beleg- und Stammdatentabellen des ERP, die Kundentabelle des CRM und das
DWH der BI-Plattform mit seinen sieben Fakttabellen beschrieben, sodass sich 15 seiner 19 Kennzahlen
bis zu einer Quellspalte verfolgen lassen.

Tabellen und Spalten behalten die Namen, die die Datenbank ihnen gibt (RECHNUNGSKOPF, FACT_SALES). Im
Modus **Management** heißt eine Tabelle danach, was sie hält und wo (*Kundenstamm · DWH*,
*Ausgangsrechnung · ERP*), und eine Spalte nach dem Feld, das sie abbildet; eine Tabelle oder Spalte,
die nichts abbildet, behält ihren Datenbanknamen, und Befunde nennen Tabellen mit ihrem
Datenbanknamen.

![Architektur, Datenquellen im Modus Expert: die Tabellen der Quellsysteme mit System und Schema, was sie abbilden, ihren Spalten und wohin sie geladen werden](../../img/data-sources-de.png "Die Tabellenliste im Modus Expert.")

Im Modus **Expert** hat **Architektur** den Reiter **Datenquellen**, den auch die Befehlspalette
öffnet: jede beschriebene Tabelle in einer Liste. **Tabellen** wechselt zwischen **Quellsysteme** (wo
die Daten entstehen, etwa RECHNUNGSKOPF im ERP und ACCOUNT im CRM) und **DWH** (etwa FACT_SALES und
DIM_CUSTOMER).

| Liste | Spalten |
|---|---|
| **Quellsysteme** | **Tabelle**, **System / Schema**, **Bildet ab** (die Stamm- oder Bewegungsdaten, die die Tabelle hält), **Spalten**, **Geladen in**, **Befunde** |
| **DWH** | Dazu **Rolle** (**Fakt**, **Dimension** oder **Datum**), **Lädt aus** und **dbt-Modell** |

- Das Suchfeld findet eine Tabelle über ihren Namen, eine ihrer Spalten oder ihr System. **Filter**
  wählt ein **System** und **Nur mit Befunden**. Die Filter sind Teil der Adresse.
- **Tabellenliste herunterladen (.xlsx)** speichert die Importvorlage mit ausgefülltem
  Tabellenblatt: jede beschriebene Spalte, die Übergabe an den BI-Partner. Experten und Admins
  finden daneben auch **Aus Tabelle übernehmen**
  ([Aus Tabellen importieren](../model/import.md#tabellen-physische-spalten)).
- **Exportieren** speichert die gezeigte Liste als CSV oder Excel.

Der Name einer Tabelle öffnet ihre Seite: **System**, **Datenbank / Schema**, **Rolle**, **Bildet
ab**, **Körnung**, **Lädt aus**, **Geladen in**, **Geladen über** (die Schnittstelle mit ihrem
Rhythmus, oder **ohne Schnittstelle**), **Verknüpft mit** (die Tabellen, mit denen sie sich
verknüpfen lässt, und über welche Spalten), **dbt-Modell**, **Kennzahlen** und **Hinweise**, jeweils
wo es einen Wert gibt. Ihre **Befunde** stehen daneben, ihre **Spalten** darunter: jede mit Typ,
Schlüssel, Verweis, dem abgebildeten Feld und woher sie geladen wird. Im Beispielunternehmen trägt
DIM_CUSTOMER im DWH eine Warnung: Sie wird aus dem CRM geladen, aber keine Schnittstelle bringt die
Kundendaten dorthin.

Die Seite eines Systems listet seine Tabellen im Modus **Expert** unter **Tabellen**, nach Datenbank
und Schema gruppiert; **In Datenquellen zeigen** öffnet die Liste, auf das System gefiltert.

Diese Liste enthält die Tabellen, die das Modell beschreibt. Jede andere Tabelle oder Spalte kann im Datenlexikon des Systems stehen, sobald die IT eines
eingelesen hat: im Modus **Expert** unter **Wissen** auf der Seite des Systems
([Die Liste der Tabellen und Spalten](../model/knowledge-sources.md#die-liste-der-tabellen-und-spalten)).

## Sehen, was an einem System hängt

Bevor eine Plattform abgelöst wird oder ihr Vertrag endet, sagt **Was hängt an diesem System?** auf
der Seite des Systems, was noch daran hängt: die darauf gebauten Berichte, die Kennzahlen, die sie
zeigen, die Prozessschritte und Rollen, die es nutzen, seine eingehenden Schnittstellen und seine
DWH-Tabellen, jeweils mit ihrer Abteilung. Archivierte Prozesse zählen nicht; eine Zeile unter der
Tabelle nennt die, die das System noch nennen.

![Was hängt an diesem System? auf der Seite der BI-Plattform, verglichen mit scenario/soll-2027: zuerst die Kundendimension, die auf der Plattform bleibt, die 50 umgezogenen Elemente zusammengefaltet](../../img/system-dependents-de.png "Die BI-Plattform im Vergleich mit dem Soll 2027: nur die Kundendimension bleibt.")

**Vergleichen mit** wählt ein Szenario, das den Umzug plant. Was es auf ein anderes System verlegt,
ist mit **im Szenario umgezogen** markiert und unter **50 umgezogene anzeigen** zusammengefaltet; was
bleibt, steht zuerst und ist mit **bleibt auf dieser Plattform** markiert. Im Beispielunternehmen
verlegt scenario/soll-2027 50 der 51 Elemente, die an der BI-Plattform hängen; nur die
Kundendimension bleibt zurück.

Auf **Architektur**, **Überblick** führt ein Vertragshinweis mit **Was hängt an diesem System?** zu
dieser Liste.

## Sehen, wonach sich eine Zahl aufgliedern lässt

In den Modi **Key-User** und **Expert** hat **Stammdaten** den Reiter **Datenmodell**: welche
Stammdaten, Werke, Gesellschaften und Daten jede Art von Bewegungsdaten erreicht, und wie weit die
Kennzahlen mit Daten verknüpft sind. Er beantwortet, wonach sich eine Zahl aufgliedern lässt: eine
Rechnungsposition etwa nach Kunde, Material und Gesellschaft. **Diagramm** und **Busmatrix** neben
**Exportieren** wechseln zwischen zwei Darstellungen; jede hat eine eigene Adresse.

Das Diagramm ist in jedem Modus auch von anderswo erreichbar: **Im Datenmodell zeigen** auf der
Seite einer Kennzahl öffnet den Beleg, aus dem ihre Zahl kommt, auf der Seite eines Belegs seinen
eigenen, und **Berichtswesen** im **Überblick** von Architektur das ganze Diagramm. So erreicht auch
der Modus **Management**, der keinen Reiter **Datenmodell** zeigt, das Diagramm.

![Das Datenmodell-Diagramm: die Belege, gruppiert nach dem Bereich, der sie schreibt, mit den Stammdaten, die sie erreichen, und den Rollen an den Pfeilen](../../img/data-model-de.png "Die Belege des Beispielunternehmens und die Stammdaten, die sie erreichen.")

### Das Diagramm

- Jeder Beleg (Aufträge, Rechnungen, Bestände …) steht in dem Bereich, dessen Prozessschritte ihn
  schreiben, etwa Auftragszentrum oder Einkauf; Belege, die kein Schritt schreibt, stehen unter
  **Ohne Prozess**. Ein Kopf und seine Positionen stehen zusammen, der Pfeil der Position zeigt auf
  ihren Kopf. Unter dem Namen eines Belegs steht seine Körnung, etwa *Eine Zeile je
  Rechnungsposition*.
- Die Stammdaten, die die Belege erreichen, stehen um sie herum, jeder Pfeil mit der Rolle
  beschriftet: Die Ausgangsrechnung erreicht den Kundenstamm als Rechnungsempfänger.
- *Klicken Sie auf einen Beleg*, um seinen Stern zu öffnen: den Beleg in der Mitte mit den daraus
  berechneten Kennzahlen, seine Stammdaten mit jeder Rolle, seinen Kopf und seine Positionen und die
  Belege, auf die er verweist. **Datenmodell** im Pfad über dem Titel oder die Zurück-Taste des
  Browsers führt zum Überblick zurück. Ein Klick auf Stammdaten oder eine Kennzahl zeigt ihre
  Details neben dem Diagramm.
- **Einfärben nach** **Führendes System**, dem Standard, färbt einen Beleg nach dem System ein, in dem
  er entsteht, und Stammdaten nach dem System, das sie führt. **Standard** zeigt schlichte Karten; ein
  gespeichertes Farbprofil wählt seine eigenen Farben.
- **Präsentieren** und **Exportieren** funktionieren wie auf der Landschaft.

### Die Busmatrix

Die Zeile über der **Busmatrix** zählt die Kennzahlen, wie viele mit Daten verknüpft sind, wie viele
eine Definition und wie viele einen Zeitbezug haben: im Beispielunternehmen beginnt sie mit *19
Kennzahlen* und *18 mit Daten verknüpft*.

Die Matrix hat eine Zeile je Art von Bewegungsdaten mit Feldern und eine Spalte je Dimension, die eine
Zeile erreicht: Stammdaten-Objekte wie Kundenstamm und Materialstamm, dann **Werk**,
**Gesellschaft** und **Zeit**. Eine Zelle nennt die Rollen, die Felder, über die der Beleg die
Dimension erreicht: Die Ausgangsrechnung erreicht den Kundenstamm als Rechnungsempfänger und darüber
als Rechnungsempfänger → Konzernzentrale.

- Die Position eines Belegs, etwa eine Rechnungsposition, erreicht auch, was ihr Kopf erreicht; mit
  dem Zeiger auf einer solchen Rolle nennt der Hinweis den Kopf.
- Die längere Liste steht von selbst senkrecht. Die Matrix füllt das Fenster; ihre Überschriften und
  die erste Spalte bleiben stehen.
- **Exportieren** speichert die Busmatrix mit den **Felder** und **mit Bedeutung** jedes Belegs als
  CSV oder Excel. Im Modus **Expert** zeigt jede Zeile auch ihren Pfad in den Dateien.

## Welcher Modus was zeigt

Der Modus ist eine Darstellung, keine Berechtigung
([Wählen, wie viel Detail Sie sehen](read-the-architecture.md#wählen-wie-viel-detail-sie-sehen)).

| Modus | Kennzahlen und Berichte | Stammdaten |
|---|---|---|
| **Management** | Die Reiter, jede Seite in fachlichen Worten, **Berichtswesen** im Überblick | **Datenhoheit** mit den Feldern; das Datenmodell über **Im Datenmodell zeigen** |
| **Key-User** | Dasselbe vollständig; in **Mein Bereich** die Knöpfe, um eine Kennzahl oder einen Bericht vorzuschlagen | Dazu **Bewegungsdaten** und **Datenmodell** |
| **Expert** | Dazu Kennungen, Feldpfade, die Quelle in den Dateien, **Datenquellen** und **Aus Tabelle übernehmen** | Dazu die Pfade und die Quelle, und **Attribute in Felder umwandeln** |

## Wie es weitergeht

- [Die Unternehmensarchitektur lesen](read-the-architecture.md): Landschaft, Prozesse, Stammdaten und
  die anderen Ansichten.
- [Den eigenen Bereich pflegen](keep-your-department-current.md#eine-kennzahl-oder-einen-bericht-vorschlagen):
  wie ein Key-User eine Kennzahl, einen Bericht oder ein Feld vorschlägt.
- [Szenarien: Ist und Soll](scenarios.md): wie ein geplanter Plattformwechsel sichtbar wird, bevor er
  geschieht.
