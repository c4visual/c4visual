# Prüfen und entscheiden (Experten)

<p class="lead">Für Experten und Admins: die Änderungen eines Vorschlags im Modell lesen, zurückfragen, ihn aktualisieren und übernehmen oder ablehnen; die lokalen Werkzeuge der Fachbereiche übernehmen oder zuordnen; die Vorschläge aus einem Interview bearbeiten.</p>

Jede Änderung eines Key-Users, außer am Status eines Prozesses, und jede Änderung, die ein
Experte als Vorschlag speichert, wartet auf der Seite **Prüfung**, bis ein Experte sie übernimmt oder ablehnt. `main` bleibt bis dahin
unverändert. Über einen Vorschlag, der nichts als Dokumente einer Abteilung ändert, darf auch ein Key-User dieser
Abteilung entscheiden ([Wer einen Text freigegeben hat](../operate/documents.md#wer-einen-text-freigegeben-hat-sehen-alle)).

## Bevor Sie beginnen

| | |
|---|---|
| *Ihre Rolle* | Übernehmen, Ablehnen, Rückfragen, Konflikte lösen und lokale Elemente übernehmen oder zuordnen brauchen die Rolle Experte oder Admin. Key-User dürfen nur dann übernehmen, ablehnen und rückfragen, wenn ein Vorschlag nichts als Dokumente ihrer eigenen Abteilung ändert. Alle anderen lesen die Vorschläge und kommentieren sie; Key-User beantworten außerdem eine Rückfrage, ändern ihre eigenen Vorschläge und ziehen sie zurück. |
| *Modus Expert* | Wählen Sie oben unter **Ansichtsmodus** **Expert**. Nur dieser Modus zeigt Elementschlüssel, die Dateien, Zweig und Commits eines Vorschlags und den Bereich **Übernahme**. Ein Admin beginnt im Modus **Management**, der außer Kommentaren keine Prüfaktion bietet; ein offener Vorschlag erinnert dann: **Zum Übernehmen oder Ablehnen wechseln Sie oben in den Modus Expert.** |
| *Woher Vorschläge kommen* | Die Spalte **Herkunft** sagt es: **Formular** (das geführte Formular eines Key-Users), **Prozess-Editor**, **Upload**, **Editor**, **Prüfung** (ein als Vorschlag gesendetes Übernehmen oder Zuordnen), **MCP**, **Git** (ein gepushter Zweig `proposal/*`), **Interview**, **Szenario**, **Tabellen-Import**, **Word-Import** und **KI-Entwurf** (ein Entwurf aus einer Idee der KI-Bewertung eines Wertstroms). |

## Finden, was auf Sie wartet

1. Öffnen Sie **Prüfung** in der Navigation; das Abzeichen zählt, was für Sie neu ist, ohne die Vorschläge, die eine Abteilung selbst freigibt. Die Seite hat
   die Reiter **Vorschläge**, **Lokale Elemente** und, für Experten und Admins, **Zu erledigen** (siehe unten, nicht im Modus **Management**) sowie, solange der
   KI-Assistent eingeschaltet ist, **Interviews** (bei ausgeschaltetem Assistenten bleibt er, solange
   eine Einladung noch offen ist, damit Sie sie widerrufen können). Hat Ihr Admin E-Mail eingerichtet, erreichen Sie ein neuer Vorschlag und die
   Antwort eines Autors auf Ihre Rückfrage auch per Mail; Sie schalten das im Kontomenü unter
   **Benachrichtigungen** ab. Ein Vorschlag, den eine Abteilung freigibt, geht stattdessen an ihre Key-User; Sie bekommen eine Mail, wenn er in einen
   Konflikt gerät oder jemand mehr als Dokumente darin ändert.
2. Die Liste zeigt die offenen Vorschläge aller Abteilungen, die zuletzt aktualisierten zuerst, mit
   **Nr.**, **Vorschlag**, **Von**, **Abteilungen**, **Herkunft**, **Ziel**, **Aktualisiert** und
   **Kommentare**; ● markiert, was Sie noch nicht gelesen haben. *Offen · 5* und *Geschlossen · 8*
   zählen die Vorschläge unter den übrigen Filtern.
3. Grenzen Sie die Liste mit **Status**, **Abteilung**, **Inhalt**, **Herkunft**, **Ziel** und **Auswahl**
   (**Alle**, **Meine**) ein; **Filter zurücksetzen** hebt die Filter auf.

**Zu erledigen** zeigt, wofür keine Abteilung zuständig ist: Vorschläge und geänderte Texte zu Systemen und von Abteilungen ohne Key-User, Hinweise von
Lesern zu Systemen und Schnittstellen, Vorschläge zu Dokumenten, deren Konflikt nur Sie lösen können, und Vorschläge, für die es in der Abteilung keinen zweiten Key-User gibt, der sie ansehen könnte. Es funktioniert wie die Liste, die eine Abteilung in
**Mein Bereich** hat ([Abarbeiten, was wartet](keep-your-department-current.md#abarbeiten-was-wartet)).

Dort stehen auch die [Wissensquellen](../model/knowledge-sources.md#ordnung-halten), um die sich jemand kümmern muss. Sie gehören zu keinem Stand,
deshalb zeigt jeder Stand sie, und die wöchentliche E-Mail lässt sie weg:

- **Wissensquellen ohne System**: Das System oder Modul gibt es weder auf `main` noch in einem Szenario. **Verschieben** Sie die Quelle an ein
  anderes, oder wählen Sie **Löschen**. Das Löschen lässt sich nicht rückgängig machen.
- **Wissensquellen: Aktualisierung**: Eine Aktualisierung ist gescheitert, nicht zu Ende gekommen oder überfällig, ein neuer Stand wartet auf eine
  Entscheidung, oder die letzte Aktualisierung ist länger her, als die Quelle erlaubt. **Ansehen** führt zum System.

Eine Wissensquelle geht mit, wenn Sie ihr System in der App umbenennen, in den Katalog übernehmen oder zuordnen. Einer mit Git gepushten
Umbenennung folgt sie nicht, und wer ein System löscht, löscht seine Quellen nicht: Beide stehen dann hier.

Die Status-Chips:

| Chip | Bedeutet |
|---|---|
| **in Prüfung** | Wartet auf Sie |
| **Rückfrage** | Wartet auf den Autor |
| **übernommen**, **abgelehnt**, **zurückgezogen** | Geschlossen und endgültig |
| **veraltet** | Das Ziel (`main` oder ein Szenario) hat sich bewegt, seit der Vorschlag abzweigte. Das hindert eine Übernahme nicht. |
| **Konflikt** | Die Übernahme ergäbe einen Konflikt: zuerst [den Vorschlag aktualisieren](#einen-vorschlag-aktualisieren-und-konflikte-lösen) |

## Einen Vorschlag lesen

Der Kopf nennt Nummer, Titel, Ziel (*nach main*) und Autor des Vorschlags, mit **Ablehnen**,
**Rückfrage** und **Übernehmen**. Darunter:

| Bereich | Zeigt |
|---|---|
| **Beschreibung** | Die Worte des Autors. Titel, Beschreibungen und Kommentare sind Unternehmensdaten und werden nie übersetzt. |
| **Geänderte Dokumente** | Der Text jedes neuen oder geänderten Dokuments zum Lesen: Neues unterstrichen, Entferntes durchgestrichen, ein geändertes Bild neben dem alten. Ein geänderter Name, eine andere Art, Adresse oder Zuordnung steht darüber. **Ganzer Text** zeigt auch, was gleich bleibt. |
| **Änderungen am Modell** | Jedes Element unter **Neu**, **Geändert** oder **Entfernt**, eine Zeile je geändertem Feld (alt → neu, hinzugefügte und entfernte Einträge). Eine umbenannte Kennung erscheint als **Umbenannt**, eine Änderung; die Verweise, die nur der neuen Kennung folgen, stehen nicht in der Liste. Eine geänderte Reihenfolge der Werte einer Eigenschaft folgt als eigener Block. |
| **Änderungen im Ablauf** | Bei einem geänderten BPMN-Diagramm die vorgeschlagene Zeichnung (nur lesbar) und ihre hinzugefügten, verschobenen, umbenannten und neu verknüpften Schritte. Ein Schritt, der neu mit dem Prozess verknüpft ist, der ihn beschreibt, nennt diesen Prozess; der Prozess-Editor zeichnet ihn auch als Aufrufaktivität, deshalb ändert sich sein Typ mit ([Verknüpfte Prozesse](../model/linked-processes.md)). |
| **Dateien** | Die geänderten Dateien, jede **neu**, **geändert** oder **gelöscht**. **Änderungen anzeigen** öffnet einen nur lesbaren Textvergleich, mit Kommentaren und Formatierung, zwischen zwei festen Commits; **Im Editor öffnen** öffnet die Datei. |
| **Diagnosen** | Die Befunde, die die Übernahme brächte (**neu**) und entfernte (**behoben**). Ein Vorschlag mit einem neuen Fehler lässt sich nicht übernehmen. Ein Klick auf den Namen eines Befunds erklärt, was er heißt und wie Sie ihn beheben. |
| **Übernahme** | Die Übernahmeprüfung, etwa *Geprüft gegen main, Commit 3f2a91c*, **Ohne Konflikte**, **Keine neuen Fehler** |
| **Gespräch**, **Verlauf** | Die Kommentare, und wer den Vorschlag angelegt, geändert, aktualisiert, übernommen oder abgelehnt hat, mit jedem Commit |

**In den Ansichten öffnen** zeigt Landschaft, Abläufe und Matrizen im Stand des Vorschlags; der
Stand oben links lautet dann `#12 · Titel` statt `main`. **Betroffene Dokumente** listet die Arbeitsanweisungen,
Testfälle und Systemanleitungen, die der Vorschlag trifft, und welche fertig sind
([Welche Anleitungen betroffen sind](scenarios.md#welche-anleitungen-betroffen-sind)).

## Kommentieren und zurückfragen

1. Schreiben Sie unter **Gespräch** den Kommentar. **Bezieht sich auf** wählt **Den ganzen
   Vorschlag** oder eines der geänderten Elemente; der Kommentarknopf an einer Zeile der **Änderungen
   am Modell** wählt dieses Element vor. **Kommentieren** veröffentlicht ihn.
2. Um den Vorschlag an seinen Autor zurückzugeben, setzen Sie vor **Kommentieren** das Häkchen **Als
   Rückfrage markieren**, oder nehmen Sie **Rückfrage** im Kopf, das dasselbe Feld mit gesetztem
   Häkchen öffnet. Der Status wird **Rückfrage**, und der Autor sieht Ihren Namen am Vorschlag, bis er
   antwortet, einen Commit hinzufügt oder aktualisiert; jedes davon setzt ihn zurück auf **in
   Prüfung**.
3. Kommentare sind reiner Text, bis 4000 Zeichen. Alle bearbeiten und löschen ihre eigenen; Admins
   löschen jeden, auch an einem geschlossenen Vorschlag. Ein geschlossener Vorschlag nimmt keine
   neuen Kommentare an.

Auch Betrachter und die Geschäftsführung kommentieren: Das Gespräch ist der Ort, eine
Abteilungsleitung zu fragen, bevor Sie entscheiden.

## Übernehmen oder ablehnen

### Übernehmen

Zeigt der Bereich **Ohne Konflikte** und **Keine neuen Fehler**, fragt **Übernehmen** im Kopf einmal
nach, *Vorschlag #12 nach main übernehmen?*, und nennt das Ziel. Ist eine Rückfrage noch nicht
beantwortet, sagt er es. **Übernehmen** in diesem Dialog schreibt einen Merge-Commit auf das Ziel;
die eigenen Commits des Vorschlags behalten ihre Autoren im Verlauf. Der Status wird **übernommen**,
die Ansichten zeigen die Änderung sofort, und das Protokoll hält sie fest. Eine zweite Freigabe ist
nicht nötig: Der übernehmende Experte ist die Prüfung.

Ändert der Vorschlag den Text eines Dokuments einer Abteilung, sagt es der Dialog: Über dem Text steht danach **Übernommen von … am
…**, bis die Abteilung ihn bestätigt. Soll lieber die Abteilung entscheiden, lassen Sie den Vorschlag offen; die Zeile unter dem
Titel nennt sie. Ist Ihre Übernahme die Freigabe, bei einer Systemanleitung oder weil Sie auch Key-User der Abteilung
sind, heißt der Knopf **Freigeben**.

**Übernehmen** ist gesperrt, solange etwas im Weg steht, und der Grund steht daneben:

| Grund | Was zu tun ist |
|---|---|
| **Wartet auf die Prüfung** | Einen Moment warten; die Übernahmeprüfung läuft. |
| *Erst aktualisieren: Konflikt mit main* | [Den Vorschlag aktualisieren](#einen-vorschlag-aktualisieren-und-konflikte-lösen) und den Konflikt lösen. |
| *Erst beheben: 1 neuer Fehler auf main* | Der Fehler steht unter **Diagnosen**. [Den Vorschlag ändern](#einen-vorschlag-selbst-ändern) oder den Autor mit einer Rückfrage bitten. |

Eine Übernahme prüft, dass sich weder der Vorschlag noch das Ziel bewegt hat, während Sie gelesen
haben. Hat sich eines bewegt, wird nichts übernommen, und die Seite sagt **Der Vorschlag hat sich
geändert.** oder **main hat sich geändert.** Lesen Sie den neuen Stand und übernehmen Sie erneut.

### Die Vorschläge eines Word-Imports zusammen übernehmen

Wer viele Word-Dateien einbringt, macht viele Vorschläge auf einmal. Ist E-Mail eingerichtet, bekommen Sie eine E-Mail über die, die keine Abteilung selbst freigibt, und ihr Link öffnet
die Liste nur mit diesem Import; die Key-User bekommen eine über ihre. **Vorschläge ansehen** auf der Seite des Imports tut dasselbe.

1. Öffnen Sie ein oder zwei Vorschläge und sehen Sie sich Texte und Bilder an.
2. Wählen Sie oben den Modus **Expert** und markieren Sie die Vorschläge in der Liste, oder alle mit dem Kästchen im
   Kopf der Tabelle.
3. **8 Vorschläge übernehmen** fragt einmal nach und nennt das Ziel.

C4visual prüft und übernimmt einen nach dem anderen, jeden mit eigenem Merge-Commit und eigenem Eintrag im Audit-Log.
Einer, der im Konflikt steht oder einen Fehler brächte, bleibt offen; die Liste sagt, welcher und warum. Ein Kästchen
haben nur Vorschläge, die nichts als Dokumente enthalten. Hat jemand einem Vorschlag etwas anderes hinzugefügt,
übernehmen Sie ihn auf seiner Seite.

### Eine Übernahme zurücknehmen

**übernommen** ist endgültig: Die App schreibt den Verlauf nie um. Um eine Übernahme
zurückzunehmen, öffnen Sie den übernommenen Vorschlag im Modus **Expert** und wählen **Gegenänderung
vorschlagen**. Der Dialog zeigt, was sich jetzt ändern würde: die Änderungen der Übernahme,
umgekehrt auf den heutigen Stand des Ziels angewandt, sodass spätere Änderungen bleiben. **Vorschlag
anlegen** legt einen neuen Vorschlag `Gegenänderung zu #12` an, den Sie wie jeden anderen prüfen und
übernehmen. Die App legt ihn nur an, wenn das sauber geht:

| Der Dialog sagt | Warum, und was zu tun ist |
|---|---|
| **Nicht automatisch möglich.** mit Dateien | Eine spätere Änderung berührt dieselben Zeilen (oder dasselbe `.bpmn` oder denselben Text eines Dokuments). Machen Sie die Gegenänderung von Hand, im **Editor** oder als neuen Vorschlag. |
| **Ein Text wird nicht zurückgenommen:** mit einer Datei | Die Übernahme hat den Text eines Dokuments ersetzt oder entfernt, den die App nicht speichern kann: Er ist kein UTF-8-Text, größer als 1 MB, oder sein Dateiname ist nicht erlaubt. Er bleibt, wie er auf dem Ziel ist, alles andere wird zurückgenommen. Bleibt sonst nichts übrig, ist **Vorschlag anlegen** gesperrt. Brauchen Sie den früheren Text, speichern Sie ihn als UTF-8 und laden Sie ihn hoch. |
| **Nichts zurückzunehmen** | Das Ziel enthält nichts mehr von der Übernahme, etwa nach einer früheren Gegenänderung. |
| *Offene Gegenänderung #13* | Eine Gegenänderung zur Zeit: Erledigen oder schließen Sie zuerst die offene. |
| Eine Liste neuer Fehler | Eine spätere Änderung nutzt, was die Übernahme hinzugefügt hat. Ändern Sie das zuerst, oder nehmen Sie die Übernahme von Hand zurück. |
| *… gibt es nicht mehr.* | Das Ziel ist weg (ein archiviertes Szenario) oder der Merge-Commit fehlt (eine teilweise Wiederherstellung). Machen Sie die Gegenänderung von Hand. |

### Ablehnen

**Ablehnen** fragt nach einem **Grund**, den der Autor am Vorschlag sieht. Ablehnen ist endgültig:
Der Vorschlag bleibt lesbar. Zurückziehen kann einen Vorschlag nur sein Autor; einen
Interview-Vorschlag zieht niemand zurück, Experten lehnen ihn ab.

### Den Titel bearbeiten

**Titel bearbeiten** ändert Titel (bis 120 Zeichen in einer Zeile) und Beschreibung eines offenen
Vorschlags, etwa wenn ein gepushter Zweig ihm seinen Zweignamen gegeben hat. Das dürfen der Autor
und jeder Experte oder Admin; bei einem Interview-Vorschlag nur Experten und Admins. Was der
Vorschlag ändert, bleibt gleich, und eine Übernahme nimmt den Titel als Betreff ihres Commits. Das
Protokoll hält fest, wer welchen Text geändert hat, nie die Texte selbst.

## Einen Vorschlag aktualisieren und Konflikte lösen

**Aktualisieren** holt die neueren Commits des Ziels in den Vorschlag: ein Merge-Commit auf dem
Vorschlag, sodass die geprüften Commits, die Kommentare und der Verlauf bleiben, wie sie sind. Der
Knopf steht im Bereich **Übernahme**, wann immer der Vorschlag veraltet ist.

- *Ohne Konflikt* läuft es sofort, und die Prüfung läuft erneut. Key-User aktualisieren ihre eigenen
  Vorschläge genauso, außer Interview-Vorschlägen. Hätte das Ergebnis einen Fehler, den keine Seite
  allein hat, ändert sich nichts, und die Seite sagt etwa **Die Aktualisierung brächte 1 neuen
  Fehler.**, mit dem Fehler. [Ändern Sie den Vorschlag](#einen-vorschlag-selbst-ändern) so, dass er
  zum neuen Stand des Ziels passt, und aktualisieren Sie erneut. Im Modus **Expert** öffnet **Dateien
  im Vergleich bearbeiten** den Aktualisierungsdialog mit den Dateien, auf die die Fehler zeigen; dort
  beheben Sie das zusammengeführte Ergebnis direkt.
- *Mit Konflikt* zeigt der Bereich etwa **Konflikt in 1 Datei** und listet jede Datei als **auf
  beiden Seiten geändert** oder **auf einer Seite gelöscht**. Konflikte lösen nur Experten und
  Admins; der Autor sieht **Dieser Vorschlag muss aktualisiert werden.** und wartet.

So lösen Sie ihn:

1. **Aktualisieren** öffnet den Dialog **Vorschlag #12 aktualisieren** mit den auf beiden Seiten
   geänderten Dateien.
2. Wählen Sie für jede eine Fassung: **Fassung des Vorschlags** behält die Datei des Vorschlags,
   **Fassung aus main** nimmt die des Ziels, **Im Vergleich bearbeiten** öffnet beide nebeneinander,
   um sie von Hand zusammenzuführen.
3. Im Vergleich behalten Sie, was beide Seiten hinzugefügt haben, und entfernen jede Konfliktmarke
   (die Zeilen mit `<<<<<<<`, `|||||||` oder `>>>>>>>`). Ein Text, der noch Marken enthält, wird nie
   gespeichert; der Dialog zählt die Dateien, die noch welche enthalten.
4. Ein BPMN-Diagramm wird nicht als Text zusammengeführt: **Diagramme werden nicht zusammengeführt:
   Wählen Sie eine Fassung.** Nehmen Sie eine Seite und zeichnen Sie die Änderung der anderen Seite im
   Prozess-Editor auf dem Vorschlag nach. Eine Binärdatei, ein symbolischer Link oder eine Datei über
   1 MiB wird ebenfalls nicht zusammengeführt; die gewählte Seite bleibt, wie sie ist.
5. Der Text eines Dokuments (eine `.md`-Datei, etwa eine Arbeitsanweisung) wird nie zusammengeführt,
   auch wenn die beiden Änderungen in verschiedenen Absätzen stehen: Sie nehmen einen der beiden
   ganzen Texte. Vorausgewählt ist keiner. Was Sie aus dem nicht gewählten Text noch brauchen,
   schreiben Sie danach in das Dokument.
6. Liegt ein Fehler in einer Datei ohne Konflikt (der Vorschlag verweist etwa auf ein System, das
   `main` entfernt hat), listet der Dialog diese Datei mit **Ergebnis der Zusammenführung** und **Im
   Vergleich bearbeiten**: Beheben Sie den Fehler in der zusammengeführten Fassung, und die Prüfung
   läuft erneut. Eine solche Bearbeitung legt nie eine Datei an, löscht oder verschiebt keine. Liegt
   sie außerhalb der Abteilung des Autors, kann ein Key-User den Vorschlag danach nicht mehr selbst
   aktualisieren oder ergänzen.
7. **Aktualisieren** prüft das Ergebnis gegen das Ziel; ein neuer Fehler verhindert es, und der
   Dialog nennt ihn. Danach ist **Übernehmen** frei.

Meldet der Dialog **Die Konflikte haben sich geändert.**, hat inzwischen jemand anders aktualisiert:
**Konflikte neu laden** und erneut entscheiden. **Schon aktuell.** heißt, es gibt nichts mehr zu
holen.

Haben Sie im Dialog schon etwas entschieden oder bearbeitet, fragen **Abbrechen**, Esc und ein Klick
neben den Dialog zuerst **Entscheidungen verwerfen?**; **Weiter bearbeiten** bleibt im Dialog. Esc im
Vergleich selbst schließt nur dessen Suche oder Vorschlagsliste, nie den Dialog. Sind die
bearbeiteten Fassungen größer, als der Server annimmt, nennt der Dialog die Grenze; ein neuer
Versuch ändert daran nichts. Ändert sich der Vorschlag oder das Ziel, während Sie im Dialog
arbeiten, bleibt Ihre Arbeit stehen und der Dialog sagt **Der Stand hat sich geändert.**: **Meine
Entscheidungen behalten** übernimmt sie auf den neuen Stand, **Verwerfen und neu laden** beginnt dort
von vorn.

::: tip Zwei Vorschläge in derselben Datei
Zwei Vorschläge, die an derselben Stelle einer Abteilungsdatei etwas ergänzen, geraten in Konflikt,
sobald der erste übernommen ist. Das ist erwartet: Übernehmen Sie den ersten, aktualisieren Sie den
zweiten, behalten Sie beide Ergänzungen.
:::

## Einen Vorschlag selbst ändern

Experten und Admins dürfen jedem offenen Vorschlag Commits hinzufügen, auch einem von einem Key-User
oder aus einem Interview. So beheben Sie einen kleinen Fehler, statt eine Rückfrage zu schicken, und
so ergänzen Sie einen Interview-Vorschlag.

1. Wählen Sie in der Standliste oben links (**Stand wählen**) den Vorschlag unter **Vorschläge**,
   oder nehmen Sie **Im Editor öffnen** unter **Dateien**.
2. Ändern Sie ihn wie auf `main`: im **Editor**, im Prozess-Editor (**BPMN bearbeiten**) oder mit
   **Upload**. Jedes Speichern schreibt einen Commit auf den Vorschlag, nicht auf `main`, nach
   derselben Prüfung **Keine neuen Fehler**.
3. Zurück auf der Prüfseite steht der Commit unter **Verlauf**, und Vergleich und Prüfung folgen ihm.
   Eine offene Rückfrage bleibt offen: Nur Antwort, Commit oder Aktualisierung des Autors beendet sie.

### Vorschläge aus einem Szenario

**Als Vorschlag für main** in der Standliste macht aus einem ganzen Szenario einen Vorschlag für
`main`; sein Kopf sagt *aus scenario/soll-2027*. Der Vorschlag ist eine Kopie des Szenarios zu diesem
Zeitpunkt: Korrekturen nach einer Rückfrage kommen auf den Vorschlag, spätere Arbeit im Szenario
erreicht ihn nicht, und das Szenario bleibt nach der Übernahme bestehen. Siehe [Ein Szenario für main
vorschlagen](scenarios.md#ein-szenario-für-main-vorschlagen).

### Vorschläge aus einem Tabellen-Import

**Als Vorschlag speichern** im Importdialog eines Experten macht aus einer Tabelle einen Vorschlag
mit der Herkunft **Tabellen-Import**, benannt nach der Datei, etwa *Import aus systeme.xlsx*. Er
enthält jede Zeile, die der Experte eingeschlossen hat und die der Import planen konnte, bis zu 500
Änderungen: neue Katalogsysteme, Schnittstellen und Stammdaten, geänderte Felder und Eigenschaften,
ergänzte Listeneinträge, Konsumenten und pflegende Abteilungen. Er löscht nie, leert nichts, benennt
keine Kennung um, ändert kein führendes System und keine Endpunkte einer Schnittstelle und ordnet
kein lokales Element zu. Prüfen Sie ihn wie jeden Vorschlag und korrigieren Sie einzelne Zeilen wie
oben; eine korrigierte Datei ist ein neuer Import. Siehe
[Aus Tabellen importieren](../model/import.md).

## Lokale Elemente übernehmen oder zuordnen

Fachbereiche beschreiben Werkzeuge, Schnittstellen und Daten, die der Katalog noch nicht kennt, als
*lokale* Elemente (Schatten-IT). Sie bleiben Prüfpunkte, bis ein Experte sie in den Katalog
übernimmt oder einem vorhandenen Katalogelement zuordnet.

1. Öffnen Sie den Reiter **Lokale Elemente**. Er gruppiert sie nach Abteilung, jedes mit seiner Art
   (**Lokales System**, **Lokale Schnittstelle**, **Lokale Stammdaten**, **Lokale Bewegungsdaten**),
   **Genutzt von**, **Verweise** und **Befunde**. *sieht aus wie …* nennt ein Katalogelement mit
   ähnlichem Namen: oft das, das die Abteilung meinte.
2. Der Reiter arbeitet auf dem Stand, den Sie offen haben. Auf `main` und auf Szenarien schreiben
   beide Aktionen dort einen Commit; auf einem Vorschlag fügen sie ihm einen Commit hinzu. Auf einem
   Snapshot sind sie gesperrt.

### Übernehmen

**In den Katalog übernehmen** macht aus dem lokalen Element ein Katalogelement.

1. **Zieldatei** wählt die Katalogdatei für seine Art vor; **Neue Katalogdatei …** nimmt einen neuen
   Pfad unter `catalog/`.
2. **ID im Katalog** schlägt die Kennung ohne Abteilung vor, und eine andere, wenn sie vergeben ist.
   Kommentare und Verweise folgen der neuen Kennung.
3. Ein Katalogelement darf nicht auf lokale Elemente verweisen. Tut es das, listet **Lokale
   Elemente, auf die es verweist** sie auf, und *Ebenfalls übernehmen* nimmt sie mit.
4. **Diagnosen** zeigt, was das Übernehmen ändert. **Übernehmen** schreibt es; **Als Vorschlag
   senden** mit einem **Titel des Vorschlags** schickt es stattdessen in die Prüfung. Beide sind
   gesperrt, solange das Ergebnis einen neuen Fehler hätte. Ein mehrfach deklariertes lokales Element
   lässt sich nicht übernehmen; entfernen Sie zuerst die anderen Kopien.

### Zuordnen

**Vorhandenem Element zuordnen** ersetzt das lokale Element durch ein vorhandenes Katalogelement.

1. **Ziel** bietet die Katalogelemente derselben Art; eines mit ähnlichem Namen ist vorgeschlagen.
2. *Verweise, die umgeschrieben werden* listet jede Stelle, die nun auf das Katalogelement zeigt; die
   lokale Deklaration entfällt. Ihre Felder gehen in das gleichnamige Feld des Katalogelements, und
   Felder, die ihm fehlen, wandern hinein.
3. **Zuordnen** schreibt es; **Als Vorschlag senden** schickt es in die Prüfung. Der Dialog lehnt
   mit Grund ab, wenn das Ziel eine andere Art hat, wenn andere Elemente auf Teile des lokalen
   Elements verweisen, wenn ein gleichnamiges Element der Abteilung den neuen Verweis verdecken würde
   oder wenn das lokale Element mehrfach deklariert ist.

Ein Vorschlag, der neue lokale Elemente bringt, lässt sich vor der Übernahme aufräumen: Öffnen Sie
ihn in der Standliste, übernehmen oder ordnen Sie auf seinem Reiter **Lokale Elemente** zu, dann
übernehmen Sie ihn.

## Interview-Vorschläge bearbeiten

Hat ein Admin den Interview-Assistenten eingeschaltet, beschreibt eine Abteilungsleitung ihre
Abteilung in einem Chat, und das Ergebnis kommt als ein Vorschlag für diese Abteilung an, verfasst
vom Assistenten im Namen der Person. Was die Person sieht, steht in [Das
Abteilungsinterview](interview.md), das Sie ihr geben können.

### Einladen

Der Reiter **Interviews** listet **Einladungen und Interviews**.

1. **Einladen** öffnet **Zum Interview einladen**. Geben Sie die Person über ein bekanntes Konto
   oder die E-Mail-Adresse ihrer Firmenanmeldung an, wählen Sie die **Abteilung** und, für ein
   Interview zu einem Prozess, den **Prozess (optional)**. Wahlweise setzen Sie einen **Schwerpunkt**
   und eine kurze Notiz: Der Assistent fragt diese Bereiche zuerst. **Einladen** legt die Einladung
   an und zeigt, wie lange sie gilt; ist E-Mail eingerichtet, bekommt die Person eine
   Einladungs-E-Mail. Jeden Schritt und jeden Schwerpunkt erklärt
   [Das Abteilungsinterview](interview.md#zum-interview-einladen-experten).
2. Der Status folgt dem Interview: **Eingeladen**, **Aktiv**, **Pausiert**, **Gesendet**,
   **Abgelaufen**, **Nicht fortgesetzt**, **Widerrufen**. Eine Einladung über die E-Mail-Adresse
   wartet unter **Warten auf erste Anmeldung**, bis sich die Person zum ersten Mal anmeldet.
   **Widerrufen** beendet eine Einladung, die nicht mehr gewünscht ist.
3. Interviews beziehen sich immer auf `main`. Ein Key-User kann auch selbst eines für seine
   Abteilung beginnen. Zwei Personen, die zur selben Abteilung befragt werden, senden zwei
   Vorschläge.

### Prüfen

Ein Interview-Vorschlag hat die Herkunft **Interview** und den Chip **aus dem Interview**. Seine
Beschreibung nennt Abteilung, Datum und Schwerpunkt. Prüfen Sie ihn wie jeden anderen, dazu den
Bereich **Aus dem Interview**:

| Teil | Zeigt |
|---|---|
| **Gespeicherte Änderungen** | Was die Person vor dem Senden bestätigt hat, in einfachen Worten |
| **Offene Punkte** | Was das Interview offen ließ. Klären Sie diese vor der Übernahme. |
| **Freitext — besonders prüfen** | Text, den der Assistent direkt in die `.c4v`-Datei der Abteilung geschrieben hat, wo keine geführte Bearbeitung passt. Er hat die Prüfung **Keine neuen Fehler** bestanden, aber lesen Sie ihn Zeile für Zeile. |
| **Interview-Transkript (nur lesen)** | Der Chat selbst, für Experten und Admins, bis die Installation ihn löscht (standardmäßig 90 Tage, nachdem der Vorschlag übernommen oder abgelehnt ist), und für die befragte Person, solange der Vorschlag offen ist |

Ist das Gespräch gelöscht, sagt der Bereich das und zeigt weiter die anderen Teile. Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag.

Die befragte Person liest und antwortet nur; sie kann weder die Dateien ändern noch den Vorschlag
zurückziehen. Den Rest machen also Sie:

1. Beantworten Sie eine Frage, oder stellen Sie eine mit **Rückfrage**; die Person antwortet im
   Gespräch.
2. Ergänzen Sie die Dateien selbst ([Einen Vorschlag selbst ändern](#einen-vorschlag-selbst-ändern)):
   Freitext im **Editor** korrigieren, ein erzeugtes Diagramm mit **BPMN bearbeiten** verfeinern,
   die lokalen Werkzeuge, die das Interview fand, übernehmen oder zuordnen.
3. **Aktualisieren** und Konflikte lösen wie bei jedem Vorschlag; ein zweites Interview derselben
   Abteilung gerät meist mit dem ersten in Konflikt, sobald dieses übernommen ist.
4. **Übernehmen**, oder **Ablehnen** mit Grund. Beides beendet den Zugang der Person zum Vorschlag.

## Die Anleitungen zu Systemen pflegen

Um ihre eigenen Anleitungen kümmert sich jede Abteilung selbst. Die Systemanleitungen gehören Ihnen, mit bekannten Fehlern und Einstellungen.

1. *Eine schreiben:* Öffnen Sie die Seite des Systems und wählen Sie **Dokument schreiben**. Speichern Sie direkt, gilt das als Freigabe: Über der
   Anleitung steht **Freigegeben von … am …**. Sie können auch eine Word-Datei einbringen und dabei das **System** wählen. Daraus wird ein Vorschlag, und
   wer ihn übernimmt, gibt die Anleitung frei.
2. *Eine prüfen:* Bekommt ein System einen anderen Namen oder kommt es in eine andere Phase seines Lebenszyklus, steht über seinen Anleitungen **System seit
   der Freigabe geändert**. Stimmt der Text noch, wählen Sie **Gilt weiterhin**. Sonst korrigieren Sie ihn mit **Bearbeiten**.
3. *Den Lesern antworten:* Hinweise zu Systemen, Modulen und Schnittstellen kommen zu Ihnen, ebenso die einer Abteilung ohne Key-User. Sie
   stehen auf der Seite, um die es geht, und unter **Zu erledigen** in der **Prüfung**. Wie Sie einen erledigen, steht unter
   [Die Hinweise der Leser abarbeiten](keep-your-department-current.md#die-hinweise-der-leser-abarbeiten).

## Die Kommentare zu Prozessen abarbeiten

Prüfungen eines Prozesses mit seinen Key-Usern hinterlassen Kommentare auf der Prozessseite
([Anmerkungen in der Prüfung festhalten](read-the-architecture.md#anmerkungen-in-der-prüfung-festhalten)).
Sie ändern nichts am Modell; **Kommentare** unter **Architektur** sammelt sie für Experten und
Admins.

1. Öffnen Sie **Architektur** › **Kommentare** (auf `main`; die Befehlspalette findet sie auch).
   Eine Zeile je Kommentar: der Prozess, der Schritt, **Art**, **Status**, der Kommentar, wer ihn
   wann geschrieben hat, die Abteilung, die Abschnitte, **Prozess seither geändert** (oder dass der
   Prozess entfernt oder archiviert ist) und die Zahl der Antworten. **Öffnen** öffnet den Prozess
   des Kommentars.
2. **Filter** grenzt die Zeilen nach Wertstrom, Abschnitt, Abteilung, Prozess, Art, Status, Autor, den
   Tagen des Schreibens und **Nur seither geänderte Prozesse** ein. Die Filter sind Teil der
   Adresse.
3. **Je Prozess** und **Je Abschnitt** zählen die gezeigten Kommentare und wie viele davon offen sind.
4. **Exportieren** speichert genau die gezeigten Zeilen als CSV oder Arbeitsmappe. Ein Kommentar,
   der wie eine Formel beginnt, bekommt ein vorangestelltes Apostroph, damit eine Tabellenkalkulation
   ihn nie ausführt.

Machen Sie aus einem Kommentar eine Änderung mit einem eigenen Vorschlag und setzen Sie danach
seinen Status auf der Prozessseite auf **erledigt**; **verworfen** sagt, dass es nicht umgesetzt
wird. MCP-Clients lesen dieselbe Liste mit `list_process_comments`
([MCP-Werkzeuge](../model/expert-tools.md)).

## Wer was darf

| Aktion | Betrachter | Key-User | Experte, Admin |
|---|:-:|:-:|:-:|
| Vorschläge lesen, kommentieren, eigene Kommentare bearbeiten und löschen | ✓ | ✓ | ✓ |
| Commits hinzufügen, ohne Konflikt aktualisieren | | Eigene Vorschläge (nicht aus einem Interview), eigene Abteilung | ✓ |
| Zurückziehen | | Eigene Vorschläge (nicht aus einem Interview) | Eigene Vorschläge (nicht aus einem Interview) |
| Titel und Beschreibung bearbeiten | | Eigene Vorschläge (nicht aus einem Interview) | ✓ |
| Rückfrage, ablehnen, übernehmen | | Nur Dokumente der eigenen Abteilung | ✓ |
| Konflikte lösen | | | ✓ |
| Lokale Elemente übernehmen und zuordnen | | | ✓ |
| Zum Interview einladen | | | ✓ |
| Kommentare anderer löschen | | | Admin |
| Prozesse und Schritte kommentieren, antworten | ✓ | ✓ | ✓ |
| Den Status eines Prozesskommentars setzen | | Prozesse der eigenen Abteilung | ✓ |
| Den Status eines Prozesses setzen, ohne Vorschlag | | Prozesse der eigenen Abteilung | ✓ |
| Die Übersicht **Kommentare** öffnen (die Kommentare selbst dürfen alle lesen) | | | ✓ |
| Mit **Stimmt nicht oder fehlt?** einen Hinweis geben, ohne Namen | ✓ | ✓ | ✓ |
| Diese Hinweise lesen, erledigen, weitergeben und löschen | | Eigene Abteilung | ✓ |

Der Server setzt diese Regeln durch, was auch immer der Ansichtsmodus zeigt. Ein API-Token mit den
Bereichen Lesen und Vorschlagen übernimmt, lehnt ab und löst nie etwas, auch nicht für einen Experten.

## Wie es weitergeht

- [Szenarien: Ist und Soll](scenarios.md): einen Soll-Stand planen und für `main` vorschlagen.
- [Editor, Git, VS Code und MCP](../model/expert-tools.md): die anderen Werkzeuge der
  Experten.
- [Aus Tabellen importieren](../model/import.md): Systemlisten und Matrizen
  hereinholen.
