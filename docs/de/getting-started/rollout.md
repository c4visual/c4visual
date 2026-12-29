# Vom leeren System zum Unternehmensmodell

<p class="lead">Für die Menschen, die C4visual gemeinsam einführen: Ansprechpartner aus den Fachbereichen, Geschäftsführung und IT. Eine Reihenfolge für die Arbeit vom ersten Bestand bis zu den Kennzahlen und ihren Quellen, keine Zusage, dass das Unternehmen in einer bestimmten Zahl von Tagen modelliert ist.</p>

Beginnen Sie mit einem Fachbereich und einer nützlichen Frage, etwa: Wo werden Kundendaten zwischen
Vertrieb und Versand zweimal eingegeben? Ein erstes gemeinsames Modell darf bekannte Lücken haben.
Halten Sie diese fest, statt Annahmen als Tatsachen einzutragen.

::: tip Die Hilfe neben dem Plan
Während der Einführung öffnet **Hilfe** im Kontomenü den Leitfaden Ihres Ansichtsmodus in einem
neuen Tab. Kehren Sie danach zu diesem Plan zurück, um den nächsten Schritt abzustimmen.
:::

## Die Zuständigkeiten vereinbaren

| Wer | Tut |
|---|---|
| *Die Administration* | Stellt Adresse, Anmeldung und Rollen bereit. |
| *Ein Experte* | Pflegt den gemeinsamen Katalog und prüft Vorschläge. |
| *Jeder Fachbereich* | Benennt eine Person, die seine Arbeit erklären kann; ein Key-User darf Änderungen für diesen Bereich vorschlagen und gibt dessen Anleitungen frei. |
| *Die Geschäftsführung* | Benennt die Fragen, die eine erste Besprechung beantworten soll. |

Bitten Sie die IT um die [Installation](../operate/install.md) und die
[Rollenplanung](../operate/sign-in.md#rollen-und-abteilungen-planen). Zuerst braucht der Experte Zugriff. Sobald die Abteilungen
im Modell stehen, ordnet die IT den Key-Usern ihre Bereiche zu. Eine Person ohne
unternehmensweite Rolle kann zu ihrem eigenen Interview eingeladen werden; die Einladung gibt ihr
keinen Zugriff auf das Unternehmensmodell.

## Den ersten Bestand erfassen

Wählen Sie einen Anfang:

| Anfang | Für | Was er tut |
|---|---|---|
| *Eine Tabelle* | Eine Liste der Systeme liegt vor | Ein Experte lädt die Systemvorlage herunter, trägt bekannte Systeme, verantwortliche Abteilungen, Standorte und nutzende Abteilungen ein und prüft die Vorschau. Der erste Import legt den Arbeitsbereich, das Unternehmen und die auf dem Systemblatt genannten Abteilungen und Standorte an. Er wird zum ersten Commit auf `main`, nicht zu einem Vorschlag ([Tabellen-Import](../model/import.md#mit-einer-leeren-installation-beginnen)). |
| *Architekturdateien* | Die IT pflegt sie bereits | Ein Experte legt einen Arbeitsbereich nach dem [Tutorial](../model/tutorial.md) und dem [Dateiaufbau](../model/concepts.md) an und lädt ihn hoch. |
| **Eigenes Unternehmen anlegen** | Keine Liste zur Hand | Ein Experte oder Admin legt in der leeren Landschaft das Unternehmen mit der Abteilung IT als ersten Commit an, standardmäßig mit dem Wertstrom Order-to-Cash; der Import ergänzt es danach. |

Ein vorheriger Upload mit der Kommandozeile ist für die Tabelle *nicht* nötig.

::: warning Das Beispiel bleibt in der Historie
Laden Sie das Beispielunternehmen nicht auf das künftige Produktiv-Repository, wenn seine Historie
dort nicht bleiben soll.
:::

Nach dem ersten Commit kommen Schnittstellenlisten und die Stammdaten-Matrix dazu. Für eine
größere Änderung legen Sie ein Szenario des aktuellen Modells an, importieren dort und schlagen die
Änderungen für `main` vor. Prüfen Sie die Vorschau mit ihren Gründen, bevor Sie übernehmen; bei
einer geänderten Datei prüfen Sie erneut. Der [Import-Leitfaden](../model/import.md) erklärt
Zuordnung, Änderungsgrenze und Spalten.

## Mit einem Fachbereich erproben, dann die anderen einbeziehen

Wählen Sie den passenden Weg:

- *Interview:* Die IT schaltet den Assistenten ein, und ein Experte oder ein Admin lädt die Person
  für eine bereits erfasste Abteilung ein: ein bekanntes Konto oder die E-Mail-Adresse ihrer
  Firmenanmeldung, die unter **Warten auf erste Anmeldung** wartet, bis sie sich zum ersten Mal
  anmeldet. Vor dem Beginn liest
  die Person den Datenhinweis. Siehe [Interview-Leitfaden](../use/interview.md), einschließlich
  des [Abschnitts zum Einladen](../use/interview.md#zum-interview-einladen-experten).
- *Formulare:* Ein Key-User erfasst Rollen, Werkzeuge, Nutzung und Datenflüsse unter
  **Mein Bereich**, beschreibt Prozesse mit dem Prozess-Editor und schlägt die Kennzahlen, Berichte
  und Felder der Abteilung vor. Siehe [Key-User-Leitfaden](../use/keep-your-department-current.md).
- *Vorhandene Dateien:* Ein Experte kann die DSL direkt pflegen. Ansprechpartner im Fachbereich
  müssen das nicht tun; siehe die [Experten-Werkzeuge](../model/expert-tools.md).

Ein Interviewentwurf oder Formularvorschlag ist noch nicht das veröffentlichte Unternehmensmodell.
Der Fachbereich prüft Namen und offene Punkte, ein Experte prüft den Vorschlag. Schließen Sie
zuerst diesen Kreis mit dem Pilotbereich ab. Danach können andere Bereiche parallel arbeiten, in
dem Tempo, in dem die Prüfung nachkommt.

## Abgleichen und einen nützlichen ersten Stand festhalten

Ein Experte liest jeden Vorschlag, fragt bei Unklarheiten nach und entscheidet, ob ein lokales
Werkzeug lokal bleibt, in den Katalog kommt oder einem vorhandenen Eintrag zugeordnet wird. Ein
ähnlicher Name beweist noch nicht, dass es dasselbe Werkzeug ist. Siehe
[Prüfen und entscheiden](../use/review-and-decide.md).

Lesen Sie die [Befunde](../use/read-the-architecture.md#die-befunde-abarbeiten) gemeinsam mit den
Fachbereichen. Ein Befund ist eine Frage oder ein Regelergebnis, kein Beweis für einen Fehler einer
Person. Legen Sie fest, welche fehlenden Schnittstellen oder unklaren führenden Systeme zuerst
geprüft werden und wer das übernimmt.

Der Experte erstellt einen ersten [Snapshot](../use/scenarios.md#einen-snapshot-anlegen), sobald die
Gruppe darin übereinstimmt, was das aktuelle Modell abbildet. Zeigen Sie der Geschäftsführung die
[Ansichten](../use/read-the-architecture.md), die wichtigen Befunde und die bekannten offenen
Fragen. Weitere Änderungen können über Vorschläge und Szenarien folgen, ohne diese Ausgangsbasis zu
verlieren.

## Erst einen Prozess zu Ende bringen

Beginnen Sie mit einem Wertstrom, und öffnen Sie das Abzeichen mit dem Reifegrad über seiner Karte: **Was hilft als Nächstes?** nennt höchstens drei Schritte, wer sie tut und wofür
sie gut sind ([Sehen, was als Nächstes hilft](../use/process-map.md#sehen-was-als-nächstes-hilft)). Bringen Sie erst einen Prozess so weit, dass man sich darauf verlassen kann, bevor Sie mit allen anfangen.

## Die Prozesse entlang der Wertströme durchgehen

Sobald die Prozesse der Fachbereiche erfasst sind, besprechen Sie, wie sie zusammenhängen. Ein
Experte legt die Wertströme im Katalog an, etwa Order-to-Cash, mit ihren Abschnitten; jede Abteilung
ordnet ihre Kernprozesse einem Abschnitt zu und nennt ihre Nachfolger, in den Formularen oder in
ihrem Interview ([Wertströme und Übergaben](../model/value-streams.md)).

Dann halten Sie Prüfrunden entlang der **Prozesslandkarte**, einen Wertstrom oder einen Bereich
nach dem anderen:

1. Öffnen Sie einen Prozess und gehen Sie ihn mit seinen Key-Usern durch, mit **Präsentieren**,
   wenn der Raum ein großes Bild braucht. Alle halten fest, was aufkommt, unter **Kommentare**, zum
   Prozess oder zu einem seiner Schritte
   ([Anmerkungen in der Prüfung festhalten](../use/read-the-architecture.md#anmerkungen-in-der-prüfung-festhalten)).
2. Setzen Sie am Ende der Besprechung den Status des Prozesses: **In Abstimmung**, solange er
   abgestimmt wird, **Abgestimmt**, sobald er der Arbeit der Abteilung entspricht,
   **Überarbeitung nötig**, wenn sich etwas ändern muss
      ([Festhalten, wie weit ein Prozess abgestimmt ist](../use/keep-your-department-current.md#festhalten-wie-weit-ein-prozess-abgestimmt-ist)).
   Geben Sie auch an, wer für ihn verantwortlich ist, eine Rolle oder Funktion und nie eine Person
   ([Angeben, wer für einen Prozess verantwortlich ist](../use/keep-your-department-current.md#angeben-wer-für-einen-prozess-verantwortlich-ist)).
   Beschreiben zwei Abteilungen dieselbe Arbeit, beschreibt sie eine, und die andere verknüpft ihren
   Schritt mit diesem Prozess ([Verknüpfte Prozesse](../model/linked-processes.md)).
3. Färben Sie die Karte nach **Status** ein, um den Fortschritt zu sehen; Experten verfolgen die
   offenen Kommentare unter **Architektur** › **Kommentare**.

Der Reifegrad des Wertstroms, von 1,0 bis 10,0, zeigt, was noch fehlt, etwa Abschnitte ohne
Prozess, Prozesse ohne Diagramm oder noch nicht abgestimmt und Übergabehinweise, die niemand
beantwortet hat ([Den Reifegrad lesen](../use/process-map.md#den-reifegrad-lesen)). Solange der
KI-Assistent eingeschaltet ist, holt ein Experte mit **KI-Bewertung erstellen** eine zweite
Meinung ein und lädt die Leute, die einen schwachen Prozess ausführen, mit **Interview zu diesem
Prozess** ein.

## Wer sich worum kümmert

Jede Art von Inhalt hat genau eine zuständige Stelle, und jede baut auf der vorigen auf. Beginnen Sie oben:

| Reihenfolge | Inhalt | Wer sich kümmert | Beginnen, wenn |
|---|---|---|---|
| 1 | *Katalog*: Systeme, Schnittstellen, Stammdaten, Wertströme | Die IT, als Experten | Die Installation läuft |
| 2 | *Prozesse*: Schritte, Rollen, genutzte Systeme | Die Key-User der Abteilung; ein Experte prüft | Die Abteilung und ihre Systeme im Katalog stehen |
| 3 | *Arbeitsanweisungen und Testfälle* | Die Abteilung, der der Prozess gehört: Ihre Key-User geben sie frei, oder ein Experte übernimmt sie | Der Prozess mit seinen Schritten auf seinem Wertstrom steht |
| 4 | *Systemanleitungen*: bekannte Fehler, Einstellungen | Die IT, als Experten | Das System im Katalog steht |
| 5 | *Wissen über Systeme*: Wiki und Handbücher eines Herstellers, die Liste der Tabellen | Die IT, als Experten, nachdem geklärt ist, ob Sie eine Kopie aufbewahren dürfen ([Anleitung](../model/knowledge-sources.md)); vorher richtet ein Admin den [Wissens-Container](../operate/knowledge-container.md) ein | Die Anleitungen zu diesem System sagen, was bei Ihnen anders ist |
| 6 | *Bilder in Dokumenten* | Wer den Text schreibt; ein Admin behält den Platz im Blick und löscht eines endgültig | Zusammen mit dem Text |
| 7 | *Freigaben*: ob der Text stimmt und ob er nach einer Änderung am Schritt noch gilt | Die Key-User der Abteilung; Experten bei Systemanleitungen und wo eine Abteilung keinen Key-User hat | Die Abteilung einen Key-User hat und ihr erster Text steht |
| 8 | *Hinweise der Leser*: was nicht stimmt oder fehlt | Wer den Text freigibt; ein Experte bei Systemen und Schnittstellen | Mit den ersten Anleitungen gearbeitet wird. Vorher trägt ein Admin ein, wo es Hilfe gibt |

Was auf jemanden wartet, steht unter **Zu erledigen**: für eine Abteilung in **Mein Bereich**, für die Experten in **Prüfung**.

Warten Sie nicht, bis eine Zeile vollständig ist: Eine Abteilung geht durch alle hindurch, während die nächste mit ihren
Prozessen beginnt. Wie viele Word-Dateien auf einmal hineinkommen, auch für ein neues ERP, steht in
[Arbeitsanweisungen einbringen](../use/work-instructions.md). Vor der ersten liest die IT
[Dokumente und ihre Bilder](../operate/documents.md): Jedes Dokument zeigt, wer es freigegeben hat.

## Den Interviews ein Projektbriefing mitgeben

Gehören die Interviews dazu, ein Unternehmen kennenzulernen, etwa in den ersten 100 Tagen eines
neuen Eigentümers, schreibt ein Administrator unter **Administration** › **KI-Assistent** ›
**Projektbriefing** ein Briefing. Der Assistent liest es vor jedem neuen Interview als Hintergrund:
Es bestimmt, welche Lücken zuerst drankommen und welche Begriffe die Fragen verwenden. Es gilt nie
als Tatsache über eine Abteilung, und die Befragten sehen es nicht (der Datenhinweis sagt ihnen,
dass ein Briefing die Fragen lenkt). Fügen Sie es ein oder laden Sie eine `.md`- oder `.txt`-Datei
mit höchstens 20.000 Bytes; **Versionen** bewahrt die früheren auf, **Zurücksetzen** leert es.

Ein gutes Briefing ist kurz und konkret:

- das Unternehmen in zwei, drei Sätzen: Produkte, Standorte, Größe, die wichtigsten Systeme;
- das Ziel des Vorhabens und sein Zeitrahmen;
- die Begriffe, die die Leute verwenden, besonders wo Abteilungen verschiedene haben;
- was zuerst anzusehen ist und worauf zu achten ist (Listen neben dem ERP, doppelte Erfassung,
  Übergaben zwischen Werken).

::: warning Nichts Vertrauliches
Keine Namen einzelner Personen, Gehälter, Zugangsdaten oder Kundendaten: Der Text geht mit jeder
Anfrage eines Interviews an den KI-Anbieter.
:::

Unter **Hinweise zur Organisation** können Sie jedem Eintrag der Organisation des Hauptstands einen
Hinweis mit höchstens 2.000 Bytes geben: dem Unternehmen, einer Gesellschaft, einem Standort oder
einer Abteilung, etwa für den Einkauf: Interesse an Lieferantenbewertung und den Excel-Listen neben
dem ERP. Das Interview einer Abteilung erhält ihren eigenen Hinweis und die ihrer übergeordneten
Abteilungen, ihrer Standorte, deren Gesellschaften und des Unternehmens. Ein kurzes Beispiel
für ein erfundenes Unternehmen:

```markdown
# Projekt „Kompass“ – die ersten 100 Tage

Die Beispiel Pumpen GmbH baut Industriepumpen in zwei Werken (Nord, Süd), 650 Beschäftigte.
Seit Oktober gehört sie einem neuen Eigentümer. ERP: ein System für beide Werke; CAD und PDM
in der Konstruktion; ein eigenes Fertigungsleitsystem nur in Süd.

Ziel: Bis Februar wissen wir, wie ein Auftrag vom Angebot bis zur Rechnung läuft, wo Daten
doppelt erfasst werden und welche Listen außerhalb des ERP liegen.

Begriffe: „Auftrag“ ist der Kundenauftrag, „Fertigungsauftrag“ der Produktionsauftrag.
Süd sagt „Arbeitsplan“, wo Nord „Routing“ sagt.

Achten auf: Excel-Dateien, die ins ERP einfließen, Übergaben zwischen den Werken, Schritte,
die nur eine Person kennt.
```

Die Einladung ergänzt einen Schwerpunkt für ein einzelnes Interview
([mit Schwerpunkt einladen](../use/interview.md#zum-interview-einladen-experten)).

## Kennzahlen, Felder und Quellen einbringen

Das Berichtswesen und eine KI, die bei Berichten hilft, müssen wissen, was die Zahlen des
Unternehmens bedeuten. Ein Unternehmen mit einigen hundert Beschäftigten beschreibt nicht Tausende
von Feldern: Lassen Sie die Nutzung die Arbeit ziehen, in dieser Reihenfolge.

1. *Die Kennzahlen, die die Geschäftsführung liest.* Der Key-User des Controllings trägt die 10 bis
   20 Kennzahlen ein, die die Geschäftsführung liest, jede mit Verantwortlichem und Definition, und
   die Berichte, die sie zeigen: **Kennzahl vorschlagen** und **Bericht vorschlagen** in
   **Mein Bereich**
   ([Key-User-Leitfaden](../use/keep-your-department-current.md#eine-kennzahl-oder-einen-bericht-vorschlagen)).
   Oder das Controlling füllt das Kennzahlenhandbuch aus, das
   **Kennzahlenhandbuch herunterladen (.xlsx)** unter **Kennzahlen** liefert, je Kennzahl eine
   Zeile, und ein Experte übernimmt es ([Import-Leitfaden](../model/import.md#kennzahlen-das-kennzahlenhandbuch)). Ein Interview mit
   dem Schwerpunkt **Kennzahlen und Berichte** geht ebenso
   ([Interview-Leitfaden](../use/interview.md#wenn-der-schwerpunkt-kennzahlen-und-berichte-ist)).
   Jede Kennzahl gehört einer Abteilung; die Kennzahlen des ganzen Unternehmens liegen beim
   Controlling oder bei der Geschäftsführung. Das lohnt sich vom ersten Tag an: eine vereinbarte
   Definition je Kennzahl, und die Dubletten erscheinen als Befunde, etwa ein Umsatz im Vertrieb
   neben einem Nettoumsatz im Controlling.
2. *Felder dort, wo eine Kennzahl, ein Bericht oder eine Schnittstelle sie braucht.* Nicht jede
   Spalte des ERP braucht ein Feld. Key-User schlagen die Felder der Daten vor, die ihre Abteilung
   pflegt oder schreibt, und beschreiben sie
   ([Key-User-Leitfaden](../use/keep-your-department-current.md#felder-vorschlagen-und-beschreiben));
   Typ, Schlüssel und Verweise legt die IT fest. Listet ein Stammdaten-Objekt noch nur Attribute,
   macht ein Experte mit **Attribute in Felder umwandeln** auf seiner Seite auf einmal Felder
   daraus. Danach verknüpft ein Experte jede Kennzahl mit ihren Daten
      ([Dateiaufbau](../model/concepts.md#die-kennzahlen-mit-ihren-daten-verknüpfen)). Der Reiter **Datenmodell** unter **Stammdaten** (in den
   Modi Key-User und Expert) zeigt unter **Busmatrix**, wie weit Sie sind, etwa **14 Kennzahlen**
   und **8 mit Daten verknüpft**; **Nur ohne Daten** im Kennzahlenkatalog listet den Rest.
3. *Die technischen Quellen, wo die Kennzahlen sie brauchen.* Sind die Kennzahlen mit ihren Daten
   verknüpft, beschreibt die IT oder der BI-Partner, wo diese Daten physisch liegen: die Tabellen
   und Spalten der Quellsysteme und des Data Warehouse (DWH). Auch hier nur, was die Kennzahlen,
   Berichte und Schnittstellen brauchen, nie die ganze Datenbank; C4visual übernimmt Namen, Typen,
   Schlüssel und Zuordnungen, nie Datenwerte.
   - *Die Spaltenliste.* Im Modus **Expert** liefert **Tabellenliste herunterladen (.xlsx)** unter
     **Architektur** › **Datenquellen** die Importvorlage des geöffneten Stands mit dem Blatt
     **Tabellen**, je bereits beschriebener Spalte eine Zeile: die Übergabe an den BI-Partner
     ([Kennzahlen und woher die Zahlen kommen](../use/kpis.md#die-datenbanktabellen-nachschlagen)).
     Oder eine Filterabfrage liest die Spalten der genannten Tabellen direkt aus dem Katalog der
     Datenbank, für SQL Server, PostgreSQL, Oracle und SAP HANA
     ([Import-Leitfaden](../model/import.md#filterabfragen)).
   - *Der Import.* Der BI-Partner oder die IT füllt **Bildet ab** für jede Spalte, die ein Feld
     hält, und ein Experte übernimmt die Datei mit **Aus Tabelle übernehmen** und nennt dabei das
          System, zu dem die Tabellen gehören ([Import-Leitfaden](../model/import.md#tabellen-physische-spalten)). Danach ergänzt
     ein Experte im Editor, was eine Liste nicht sagen kann: was jede Tabelle hält, die Ladungen ins
     DWH und die Schlüssel, über die sich die Tabellen verknüpfen
          ([Dateiaufbau](../model/concepts.md#physische-quellen-und-das-data-warehouse)); die Diagnosen nennen, was noch fehlt, etwa eine Ladung,
     die keine Schnittstelle trägt.
   - *Der dbt-Download.* Für ein DWH, das mit dbt gebaut wird, lädt der BI-Partner die dbt-Datei
     des DWH-Systems aus dem Menü **Exportieren** (**dbt für das DWH-System**,
     **dbt-Datei (_c4visual.yml)**) und legt sie ins dbt-Projekt: die Quellen mit ihren Tests, die
     Berichte und die Kennzahlen, einmal aufgeschrieben
          ([Experten-Werkzeuge](../model/expert-tools.md#die-dbt-datei-exportieren)).

   Bis der Weg einer Kennzahl eine Spalte im Quellsystem erreicht, sagt ein Hinweis an der
   Kennzahl, aus welchem System oder welcher Liste ihre Zahl heute kommt.

Die Geschäftsführung verfolgt den Fortschritt unter **Berichtswesen** im **Überblick**: die
Kennzahlen, die Berichte (davon lokal, also Excel), den Anteil **Mit Daten verknüpft** und, sobald
die Quellen beschrieben sind, den Anteil **Bis zur Quelle belegt**. **Herkunft als Diagramm** auf
der Seite eines Berichts zeigt, woher seine Zahlen kommen, und bevor ein Vertrag endet, listet
**Was hängt an diesem System?**, was noch an einer Plattform hängt
([Kennzahlen und woher die Zahlen kommen](../use/kpis.md#den-zahlen-im-diagramm-folgen)).

## Ein Planungsbeispiel mit Prüfpunkten

Angenommen, eine Liste mit etwa 40 Systemen liegt vor, acht Fachbereiche haben Ansprechpartner
benannt und ein Experte kann die Eingaben prüfen. Das sind Annahmen für dieses Beispiel, keine
gemessene Durchsatz- oder Dauerangabe. Vereinbaren Sie die Termine vor Ort. Ein Prüfpunkt kann eine
weitere Runde brauchen, bevor der nächste sinnvoll ist.

| Prüfpunkt | Wer bereitet ihn vor? | Fertig, wenn … |
|---|---|---|
| Vor dem Pilotbereich | IT und Experte | Die Anmeldung funktioniert, die Katalogpflege ist zugeordnet, der erste Bestand ist geprüft und die Pilotabteilung steht im Modell. |
| Übergabe des Pilotbereichs | Ansprechpartner und Experte | Ein Interview oder eine Reihe von Formularen hat Rückfragen, Prüfung und Zusammenführen durchlaufen. Fehlende Erläuterungen sind bekannt. |
| Runden der Fachbereiche | Ansprechpartner, Key-User und Experte | Jede Eingabe hat einen Verantwortlichen; doppelte und lokale Einträge sowie offene Fragen sind abgeglichen. Die Prüfung bestimmt das Tempo. |
| Erste Besprechung mit der Geschäftsführung | Experte, Ansprechpartner und Geschäftsführung | Ein Snapshot hat einen Namen, wichtige Befunde sind verstanden und weitere Prüfungen sind zugeordnet. |
| Prozessrunde | Key-User und Experte | Die Kernprozesse stehen mit ihren Nachfolgern in ihren Wertströmen, jeder war in einer Prüfrunde und hat seinen Status, und die offenen Kommentare sind zugeordnet. |
| Kennzahlenrunde | Key-User des Controllings und Experte | Die Kennzahlen, die die Geschäftsführung liest, haben einen Verantwortlichen und eine Definition, Dubletten sind geklärt, und die Abdeckung zeigt, welche Kennzahlen noch Daten brauchen. |
| Quellenrunde | IT oder BI-Partner und Experte | Die Tabellen und Spalten hinter diesen Kennzahlen sind übernommen und ihre Ladungen ins DWH erfasst; **Bis zur Quelle belegt** zeigt, welchen Kennzahlen noch eine Spalte im Quellsystem fehlt, und die Diagnosen haben Verantwortliche. |

::: tip Mit einem Problem beginnen, nicht mit einem perfekten Bild
Warten Sie nicht auf ein perfektes Diagramm, bevor Sie ein konkretes Problem besprechen. Nennen Sie
den ersten Bestand nicht vollständig, nur weil der Import ohne Fehler durchgelaufen ist.
:::

## Wie es weitergeht

- [Rundgang mit dem Beispielunternehmen](tour.md): die Ansichten zuerst gemeinsam ausprobieren.
- [Häufige Fragen](../use/faq.md): Rechte, Vorschläge, KI, Import und Export.
- [Wenn etwas nicht klappt](../use/troubleshooting.md): was Sie prüfen, wenn eine Aktion
  fehlschlägt.
