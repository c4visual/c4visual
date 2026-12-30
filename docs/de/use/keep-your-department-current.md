# Den eigenen Bereich pflegen

<p class="lead">Für Key-User: wie Sie Prozesse, Rollen, Werkzeuge und Stammdaten Ihrer Abteilung in C4visual aktuell halten, ohne Code und ohne Hilfe der IT. Jede Änderung geht als Vorschlag an die IT, außer den Dokumenten, die Ihre Abteilung selbst freigibt, und dem Status eines Prozesses.</p>

Wie Sie die Ansichten lesen, steht in [Die Unternehmensarchitektur lesen](read-the-architecture.md).
Diese Seite beginnt dort, wo Sie etwas ändern.

## Mein Bereich öffnen

Wählen Sie links **Mein Bereich**. Die Seite zeigt Ihre Abteilung:

- oben ihre Rollen, Personen und Werke;
- darunter **Zu erledigen**: [was für Ihre Abteilung wartet](#abarbeiten-was-wartet);
- links **Meine Prozesse**, **Unsere Anleitungen**, **Wer nutzt was**, **Unsere Daten** und **Kennzahlen und
  Berichte**;
- rechts **Zu prüfen** und **Meine Vorschläge**.

Ein Formular, das Sie öffnen, erscheint oben in der rechten Spalte, neben den Daten Ihrer Abteilung;
**Abbrechen** schließt es. In einem schmalen Fenster rückt die rechte Spalte unter den Rest, und die
Seite rollt zum Formular.

Bevor Sie etwas ändern, prüfen Sie oben drei Dinge:

1. Der **Ansichtsmodus** ist **Key-User**. Sie beginnen darin; im Modus **Management** blendet die
   App jeden Einstieg zum Ändern aus, auch für Sie.
2. Gehören Sie zu mehreren Abteilungen, ist die **Abteilung** die, die Sie pflegen. Jedes Formular
   der Seite gilt für diese eine Abteilung.
3. Der Stand oben links ist `main` (der heutige Stand) oder ein Szenario. Ein Vorschlag aus einem
   Szenario geht an dieses Szenario, nicht an `main`. Ein Snapshot ist nur lesbar: Wählen Sie wieder
   `main`.

**Zu prüfen** sammelt die Befunde Ihrer Abteilung, geordnet nach dem, worum es geht, etwa einen Medienbruch (eine Übergabe von Hand
zwischen Systemen) in einem Ihrer Prozesse oder ein eigenes Werkzeug, das die IT noch nicht kennt. Dort und unter
**Diagnosen** öffnet **Datenfluss erfassen** bei einem Medienbruch das Formular, Systeme und Daten sind schon ausgefüllt. **Nachfolge prüfen**
öffnet einen vorgeschlagenen Folgeprozess, den Sie bestätigen oder ablehnen.

Sie wissen nicht, was ein Befund bedeutet? Klicken Sie auf seinen Namen: Dort steht, was er heißt, warum er wichtig ist und wie Sie ihn beheben. Bei den
Befunden in der Vorschau eines Formulars geht das genauso ([Die Befunde abarbeiten](read-the-architecture.md#die-befunde-abarbeiten)).

## Abarbeiten, was wartet

**Zu erledigen** oben in **Mein Bereich** listet auf, worum sich Ihre Abteilung kümmern muss. Die Zahl neben **Mein Bereich** in der Navigation
zählt es, für alle Ihre Abteilungen zusammen.

| Unter | Finden Sie | Was Sie tun |
|---|---|---|
| **Zur Freigabe** | Vorschläge, die nur Ihre Dokumente ändern | **Prüfen und freigeben** ([Eine Anleitung freigeben](#eine-anleitung-freigeben)). Bei **Konflikt** muss ihn zuerst ein Experte lösen, danach können Sie freigeben |
| **Offene Rückfragen** | Solche Vorschläge mit einer offenen Frage | Antworten, wenn dort Ihr Name steht. Sonst sehen Sie, wer antworten muss |
| **Hinweise von Lesern** | Stellen, an denen jemand einen Fehler gefunden hat | **Ansehen** und abarbeiten ([Die Hinweise der Leser abarbeiten](#die-hinweise-der-leser-abarbeiten)) |
| **Schritt geändert, Text prüfen** | Freigegebene Anleitungen, deren Schritt jetzt ein anderer ist | **Text prüfen** ([Bestätigen, dass eine Anleitung noch stimmt](#bestätigen-dass-eine-anleitung-noch-stimmt)) |
| **Zusammen mit dem Schritt geändert** | Anleitungen, die ein Experte zusammen mit ihrem Schritt geändert hat | **Lesen** und, wenn sie stimmt, **Gilt weiterhin** wählen |

Ein Eintrag verschwindet, sobald er erledigt ist. Die Zeile darunter nennt die Dokumente, die ein Experte übernommen hat und die niemand aus Ihrer
Abteilung bestätigt hat, zum Beispiel nach einem Word-Import. Sie können sie bestätigen, aber niemand wartet darauf. Deshalb zählt die Zahl sie nicht mit. Sehen Sie sich
zuerst den Link in dieser Zeile an, der einen geänderten Schritt nennt: Dort passt der Text vielleicht nicht mehr.

Die Liste gehört zu dem Stand, den Sie geöffnet haben. Wartet auch in einem Szenario oder auf `main` etwas, steht das in einer Zeile am Ende, und sie
führt dorthin.

Sind Sie der einzige Key-User Ihrer Abteilung und möchten, dass jemand anderes einen Text vorher liest? Speichern Sie ihn als Vorschlag. Die Experten finden
ihn dann in ihrer Liste, und Sie können ihn weiterhin selbst freigeben.

Hat Ihr Admin E-Mail eingerichtet, erfahren Sie per Mail, wenn ein Dokument Ihre Freigabe braucht. Montags kommt außerdem eine kurze Zusammenfassung, wenn
etwas Neues auf die Liste gekommen ist, nur mit Zahlen. Beides schalten Sie im Kontomenü unter **Benachrichtigungen** mit **Prüfanfragen** ab.

## Wie eine Änderung zum Vorschlag wird

Jede Änderung wird zu einem Änderungsvorschlag. Der heutige Stand bleibt, wie er ist, bis ein
Experte Ihren Vorschlag übernimmt. Es gibt zwei Ausnahmen. Den Status eines Prozesses speichern Sie direkt
([Festhalten, wie weit ein Prozess abgestimmt ist](#festhalten-wie-weit-ein-prozess-abgestimmt-ist)). Und einen Vorschlag, der
nichts als Dokumente Ihrer Abteilung ändert, darf statt eines Experten ein Key-User der Abteilung freigeben.

1. Während Sie ein Formular ausfüllen, rechnet die **Vorschau** darunter mit. Unter **Änderungen**
   nennt sie, was sich ändert, und unter **Befunde**, welche Befunde **neu** sind, welcher **bleibt**
   und welche **behoben** sind.
2. Eine Änderung, die einen neuen Fehler brächte, lässt sich nicht senden: Die Vorschau nennt den
   Fehler, und der Knopf lautet **Erst den Fehler beheben**. **Keine neuen Fehler** heißt: alles in
   Ordnung.
3. Unter **Vorschlag** entsteht der **Titel des Vorschlags** aus Ihren Änderungen. Ändern Sie ihn,
   wenn Sie mögen, und ergänzen Sie eine **Nachricht an die IT (optional)**.
4. **Vorschlag senden**. Die App zeigt **Vorschlag gesendet** mit der Nummer des Vorschlags, dazu
   **Weitere Änderung** und **Vorschlag öffnen**. Der Vorschlag steht nun oben in **Meine
   Vorschläge**.

Mein Bereich zeigt weiter den heutigen Stand, bis die IT den Vorschlag übernimmt. Ihre Änderung ist
also noch nicht zu sehen; das ist richtig so.

::: info Ein Formular zur Zeit
Öffnen Sie ein anderes Formular, während das erste noch Eingaben enthält, fragt die App
**Änderungen verwerfen?**: **Weiter bearbeiten** behält sie, **Verwerfen** löscht sie. Ein Vorschlag
aus einem Formular ändert immer nur eine Abteilung.
:::

## Ein fehlendes Werkzeug erfassen

Ihre Abteilung arbeitet mit einer Excel-Liste, einem eigenen Programm oder dem Portal eines Kunden,
das die Architektur noch nicht zeigt.

1. Klicken Sie oben auf der Seite auf **Änderung vorschlagen**. Unter **Was möchten Sie erfassen?**
   ist **Wir nutzen ein Werkzeug, das fehlt** schon gewählt.
2. **Name**: wie Ihre Abteilung das Werkzeug nennt, etwa Preisliste Ersatzteile.
3. **Art**: **Excel-Liste**, **Software** oder **Portal eines Partners**.
4. **Wer nutzt es?**: die Rolle Ihrer Abteilung, die damit arbeitet.
5. Die Vorschau zeigt das neue Werkzeug und wer es nutzt. **Vorschlag senden**.

Das Werkzeug erscheint als **lokal (Schatten-IT)**, bis die IT es prüft: Die IT übernimmt es in den
Katalog oder ordnet es einem vorhandenen System zu. So sollen neue Werkzeuge anfangen.

### Viele Werkzeuge auf einmal: aus einer Tabelle

Führt Ihre Abteilung ihre Werkzeuge schon in einer Liste, bringen Sie die ganze Liste auf einmal
herein.

1. **Aus Tabelle übernehmen** steht oben auf **Landschaft** und **Diagnosen** und in der
   Befehlspalette (<kbd>Strg K</kbd>). Es öffnet **Lokale Werkzeuge aus Tabelle übernehmen**.
2. Betreuen Sie mehrere Abteilungen, wählen Sie zuerst die **Abteilung**.
3. **Datei auswählen**: eine Arbeitsmappe (`.xlsx`, `.xls` oder `.ods`) oder eine `.csv`-Datei, deren erste Zeile die
   Spalten benennt.
   - Ein Blatt mit `Name`, `ID`, `Category`, `Description` und `External` listet Ihre Werkzeuge, eine
     Zeile je Werkzeug. Deutsche Überschriften wie `Kategorie` und `Beschreibung` gehen auch.
   - Ein Blatt mit `Name`, `Source`, `Target` und, wenn Sie mögen, `ID`, `Bidirectional`,
     `Protocol`, `Format`, `Trigger`, `Data` und `Description` listet die Datenflüsse zwischen
     ihnen. Ein Fluss braucht Quelle und Ziel: ein Werkzeug derselben Datei oder ein System der
     Architektur, über Name oder Kennung.
   - `Name` ist Pflicht. Für eine CSV-Datei wählen Sie den **Inhalt**: **Systeme** oder
     **Schnittstellen**.
4. **Prüfen**. Die Vorschau zeigt jede Zeile: **Neu** für ein Werkzeug, das ein lokales Werkzeug
   Ihrer Abteilung wird, **Unverändert** für eines, das Ihre Abteilung schon hat, **Übersprungen** mit
   dem Grund. Andere Spalten, etwa `Vendor`, werden aufgeführt und nicht gelesen; ein
   Stammdaten-Blatt wird nicht gelesen.
5. **Als Vorschlag speichern**.

| Der Import … | |
|---|---|
| Ändert nur Ihre Abteilungen | Die Zeilen werden Werkzeuge der gewählten Abteilung, nie des Katalogs oder einer anderen Abteilung. |
| Ergänzt nur | Ein Werkzeug, das Ihre Abteilung schon hat, bleibt unverändert, auch wenn eine Zelle abweicht: Die Zeile wird übersprungen und nennt die Spalte. Ändern Sie es in seinem Formular oder fragen Sie die IT. |
| Ist immer ein Vorschlag | Die IT prüft jeden Import, bevor er gilt. |

## Einen Datenfluss erfassen

Daten kommen anders von einem System ins andere, als die Architektur zeigt, oder unter **Zu prüfen**
steht ein Medienbruch.

1. Bei einem Medienbruch unter **Zu prüfen** klicken Sie auf **Datenfluss erfassen**: Das Formular
   **Daten fließen anders** öffnet sich mit **Von**, **Nach** und **Daten** ausgefüllt. Sonst öffnen
   Sie **Änderung vorschlagen** und wählen **Daten fließen anders**.
2. **Von** und **Nach**: die beiden Systeme. **Daten**: welche Daten fließen, etwa Angebot.
3. **Wie kommen die Daten hinüber?**

   | Wahl | Wann |
   |---|---|
   | **automatisch** | Über eine Schnittstelle, ohne dass jemand etwas tut |
   | **als Datei** | Die Systeme tauschen eine Datei aus, ohne dass jemand sie anfasst, etwa ein Export, den das andere System selbst abholt |
   | **von Hand** | Jemand tippt die Daten neu ein, kopiert sie oder exportiert und importiert eine Datei. Muss ein Mensch die Datei weitergeben, wählen Sie dies. |

4. **Name** wird aus den Daten und Systemen vorgeschlagen; ändern Sie ihn bei Bedarf. **Vorschlag
   senden**.

Mit **automatisch** und **als Datei** ist der Medienbruch danach **behoben**. Mit **von Hand** bleibt
er: Die Übergabe ist dann dokumentiert, und die IT sieht sie als Kandidaten für die Automatisierung.

## Eine Beschreibung korrigieren

1. Öffnen Sie **Änderung vorschlagen** und wählen Sie **Beschreibung korrigieren**.
2. **Was beschreiben Sie?**: Ihre Abteilung, eine Rolle, einen Prozess, ein eigenes Werkzeug, eine
   Kennzahl oder einen Bericht. Angeboten werden nur die Elemente Ihrer Abteilung; die Systeme des
   Katalogs beschreibt die IT.
3. **Beschreibung** zeigt den aktuellen Text. Ändern Sie ihn; ein leeres Feld entfernt die
   Beschreibung.
4. **Vorschlag senden**.

## Rollen und ihre Systeme ändern

**Wer nutzt was** zeigt die Rollen Ihrer Abteilung, wie viele Personen jede hat und welche Systeme
jede Rolle nutzt.

1. Klicken Sie bei **Wer nutzt was** auf **Bearbeiten**. Das Formular öffnet sich oben in der
   rechten Spalte.
2. Ändern Sie die Zahl unter **Personen** für eine Rolle. Erfasst werden nur Rollen und Kopfzahlen,
   nie die Namen von Personen.
3. **System hinzufügen** öffnet eine Liste (**Systeme suchen**); wählen Sie ein System. Ein System
   entfernen Sie an seinem Eintrag in der Rolle.
4. **Rolle hinzufügen** legt eine Rolle an. **Rolle entfernen** markiert eine als **wird entfernt**;
   **Rückgängig** holt sie zurück. Arbeitet die Rolle noch in einem Prozess, zeigt die App **Rolle
   wird noch verwendet**: Behalten Sie die Rolle oder ändern Sie zuerst den Prozess.
5. Eine Zeile unten nennt die Änderungen und das Ergebnis der Prüfung, etwa **Keine neuen Fehler**.
   **Vorschlag senden**.

Wem ein System gehört, ist nur lesbar: Das erfasst die IT im Katalog.

## Ändern, welche Stammdaten Sie pflegen

**Unsere Daten** listet unter **Stammdaten** die Datengruppen, die Ihre Abteilung erfasst und
aktuell hält, etwa Materialstamm · Vertriebsdaten, mit dem führenden System, dem Status und ihren
Feldern. Unter **Bewegungsdaten** folgt, was Ihre Prozessschritte schreiben.

1. Klicken Sie bei **Unsere Daten** auf **Pflege ändern**.
2. Nehmen Sie ein Häkchen heraus: Ihre Abteilung pflegt diese Gruppe nicht mehr. Pflegt sie danach
   niemand, zeigt die App **danach: keine Abteilung**.
3. **Gruppe hinzufügen** öffnet die übrigen Gruppen (**Gruppe suchen**); wählen Sie eine, und Ihre
   Abteilung pflegt sie von nun an mit.
4. **Vorschlag senden**.

Das führende System einer Gruppe und ihre Attribute ändert nur die IT. **Zur Datenhoheitsmatrix**
öffnet den Überblick über alle Abteilungen.

## Einen neuen Prozess anlegen

1. Klicken Sie in **Meine Prozesse** auf **Neuer Prozess**.
2. Geben Sie einen **Name** und eine **Kurzbeschreibung** ein.
3. **Wie beschreiben Sie den Ablauf?**
   - **Diagramm zeichnen**: Der Vorschlag entsteht mit einem leeren Diagramm, und **Weiter zum
     Diagramm** öffnet den Prozess-Editor darauf ([weiter unten](#einen-prozess-im-prozess-editor-bearbeiten)).
   - **Schritte auflisten**: Geben Sie die Schritte nacheinander ein (**Schritt hinzufügen**) und
     **Vorschlag senden**. Systeme und Daten verknüpfen Sie danach im Ablauf des Prozesses.

Für eine Abteilung ohne Prozess bietet **Prozesse** **Neuer Prozess** neben jeder Abteilung, die Sie
bearbeiten dürfen; es öffnet dasselbe Formular.

## Einen Prozess im Prozess-Editor bearbeiten

Im Prozess-Editor zeichnen Sie den Ablauf als BPMN-Diagramm und verknüpfen jede Aufgabe mit dem
System, in dem sie läuft, und mit den Daten, die sie liest und schreibt.

1. Öffnen Sie den Prozess unter **Prozesse** oder **Meine Prozesse** und klicken Sie auf **BPMN
   bearbeiten**. In den Schritt-Details einer Aufgabe öffnet **Verknüpfung bearbeiten** den Editor
   mit dieser Aufgabe ausgewählt. Ein Prozess ohne Diagramm und ohne Schritte bietet **Diagramm
   anlegen**.
2. *Zeichnen*: Wählen Sie in der Werkzeugleiste **Aufgabe anlegen** und setzen Sie die Aufgabe, etwa
   auf den Pfeil zwischen zwei Schritten. Ein Doppelklick benennt sie.
3. *Verknüpfen*: Klicken Sie auf eine Aufgabe. Rechts unter **Verknüpfung**:
   - **System**: das System, in dem die Aufgabe läuft. **ohne IT (von Hand)** heißt, sie läuft ohne
     System; eine Aufgabe von Hand zwischen zwei Systemen (drucken, unterschreiben, neu eintippen)
     lässt den Medienbruch zwischen ihnen sichtbar. Fehlt das Werkzeug, legt **Neues Werkzeug…** es
     als Werkzeug Ihrer Abteilung an (**Anlegen und verknüpfen**).
   - **Liest** und **Schreibt**: mit **Daten hinzufügen** die Daten, die die Aufgabe braucht und
     erzeugt.
   - **Beschrieben in Prozess**: der Prozess, der die Aufgabe vollständig beschreibt, wenn es einen
     gibt ([weiter unten](#einen-schritt-mit-dem-prozess-verknüpfen-der-ihn-beschreibt)).
   - Die Rolle kommt aus der Lane, in der die Aufgabe liegt. Klicken Sie auf eine Lane: Unter **Wer
     arbeitet hier?** wählen Sie die Rolle.
4. Jede Änderung gilt sofort. Die Leiste **Nicht gespeicherte Änderungen** oben zählt mit und zeigt
   die Befunde. Steht dort etwa **1 nicht verknüpft**, springen die Pfeile daneben zur nächsten
   Aufgabe ohne System.
5. **Speichern** öffnet **Als Vorschlag speichern** mit den **Änderungen am Diagramm**, den
   **Verknüpfungen** und, wenn Sie Aufgaben gelöscht haben, den **Verknüpfungen, die entfernt
   werden**. Geben Sie einen **Titel des Vorschlags** und bei Bedarf eine **Beschreibung
   (optional)** ein, dann **Vorschlag senden**. Die App zeigt den Prozess danach so, wie er in Ihrem
   Vorschlag ist; oben links steht die Nummer des Vorschlags statt `main`.

Haben Sie eine Aufgabe gelöscht, zu der es eine Anleitung gibt? Der Dialog nennt die Dokumente, die ihre Zuordnung verlieren. Gehört
ein Dokument zu nichts anderem, entscheiden Sie: **Für die Abteilung behalten** oder **Löschen**. Einem Dokument, das Sie behalten, geben Sie mit
**Angaben ändern** auf seiner Seite einen anderen Schritt.

Verlassen Sie die Seite mit ungespeicherten Änderungen, fragt die App **Änderungen verwerfen?**, ebenso
**Verwerfen** in der Leiste. **Zur Journey** führt zurück zum Prozess.

::: warning Wenn Ihre Sitzung beim Zeichnen endet
Sagt die App **Sitzung beendet**, wählen Sie **Weiter bearbeiten**, dann **In neuem Tab anmelden**.
Dort angemeldet, kehren Sie in diesen Tab zurück und speichern: Ihre Änderungen sind noch auf der
Seite. Melden Sie sich stattdessen auf der Seite selbst an, gehen sie verloren.
:::

Ein Prozess ohne Diagramm, nur mit einer Liste von Schritten, wird in seinem Ablauf verknüpft:
Klicken Sie auf einen Schritt und in seinen Details auf **Verknüpfung bearbeiten**, wählen Sie
System, Rolle und Daten und **Vorschlag senden**. Auch **Beschrieben in Prozess** steht dort.

Möchten Sie ein Diagramm dazu? **Diagramm erzeugen** oben auf der Prozessseite öffnet den Prozess-Editor, und **Diagramm erzeugen** dort zeichnet
eines aus den Schritten. Jeder Schritt braucht vorher eine Rolle. Prüfen Sie die Zeichnung, und speichern Sie sie wie jede andere Änderung.

### Einen Schritt mit dem Prozess verknüpfen, der ihn beschreibt

Manchmal steht ein Schritt für einen ganzen Ablauf: Der Wareneingang lässt die Ware prüfen, und das
Qualitätsmanagement beschreibt die Prüfung in einem eigenen Prozess. Beschreiben Sie sie nicht noch
einmal. Verknüpfen Sie Ihren Schritt mit diesem Prozess.

1. Klicken Sie im Prozess-Editor auf die Aufgabe, bei einem Prozess ohne Diagramm auf den Schritt und
   auf **Verknüpfung bearbeiten**.
2. Öffnen Sie unter **Beschrieben in Prozess** die Liste **Prozess wählen**. Sie enthält die
   anderen aktiven Prozesse, aus allen Abteilungen. Suchen Sie nach dem Namen des Prozesses oder der
   Abteilung und wählen Sie ihn.
3. Lassen Sie **System**, Daten und **Rolle** des Schritts stehen. Sie sagen, was Ihr Schritt
   übergibt und was er zurückbekommt. C4visual prüft sie wie bisher, aber nicht gegen den verknüpften
   Prozess.
4. Speichern Sie wie immer. Im Prozess-Editor nennt das Speichern beim Schritt den verknüpften
   Prozess.

**Kein Prozess** in derselben Liste entfernt die Verknüpfung. Den Prozess muss es schon geben: Das
Formular legt ihn nicht an. Fehlt er, fragen Sie die Abteilung, der er gehört, oder legen Sie ihn
zuerst an, wenn es Ihr eigener ist.

- *Das Diagramm ändert sich mit.* Der Prozess-Editor zeichnet eine verknüpfte Aufgabe als
  BPMN-Aufrufaktivität, mit dickem Rand und einem kleinen Pluszeichen, und zählt **1 Typ geändert**
  neben der Verknüpfung. Rückgängig in der Zeichnung nimmt nur die Zeichnung zurück: Die Verknüpfung
  bleibt, bis Sie **Kein Prozess** wählen. Tun Sie das noch vor dem Speichern, bekommt die Aufgabe
  ihren früheren Typ zurück. War die Verknüpfung beim Öffnen des Editors schon gespeichert, wird
  daraus eine einfache Aufgabe: Setzen Sie den Typ neu, wenn Sie ihn brauchen.
- *Zwei Warnungen sind möglich.* Der Prozess führt über seine Verknüpfungen zu sich selbst zurück,
  oder ein Schritt nennt noch einen Prozess, der **Archiviert** ist. Speichern können Sie trotzdem;
  wählen Sie einen anderen Prozess oder entfernen Sie die Verknüpfung.
- *Die andere Abteilung muss nichts tun.* Sie sieht Ihren Schritt unter **Genutzt von** auf der Seite
  ihres Prozesses.

Nicht jeder Schritt braucht das. Macht jemand aus einer anderen Abteilung einen einzelnen Schritt,
genügt dessen Rolle daran, und ein Prozess, der nach Ihrem beginnt, ist ein Nachfolger. [Verknüpfte
Prozesse](../model/linked-processes.md#was-passt-wann) hilft bei der Wahl.

## Eine Anleitung schreiben oder korrigieren

Eine Arbeitsanweisung oder einen Testfall schreiben Sie direkt in C4visual, wie in einer Textverarbeitung, mit Bildern aus der
Zwischenablage. Was einen Text hilfreich macht, steht auf einer Seite: [Eine Anweisung schreiben, die hilft](write-instructions.md).

1. Wählen Sie **Dokument schreiben**: unter **Anleitungen** in der Navigation, auf der Seite eines Prozesses neben dem
   Diagramm oder bei der Warnung in **Mein Bereich**. Prozess und Schritt sind dann schon ausgefüllt.
2. Geben Sie dem Dokument unter **Name** einen Namen und wählen Sie die **Art**. Unter **Gehört zu** stehen der Prozess und der Schritt.
   **Weitere Zuordnung** nimmt einen zweiten dazu.
3. Fangen Sie mit Überschriften an, **Arbeitsanweisung**, **Testfall** oder **Bekannter Fehler**, oder schreiben Sie einfach
   los. Ein Strich oder eine Zahl mit Punkt am Anfang einer Zeile beginnt eine Liste.
4. Fügen Sie ein Bildschirmfoto mit Strg+V ein, ziehen Sie eine Datei in den Text oder wählen Sie **Bild einfügen**.
   Beschreiben Sie in wenigen Worten, was das Bild zeigt. Nehmen Sie Bilder ohne Namen und Kundendaten. Ein Bild ist
   PNG, JPEG oder WebP und höchstens 10 MB groß, wenn Ihr Admin nichts anderes eingestellt hat.
5. **Speichern …**, dann **Speichern und freigeben**: Der Text gilt sofort, mit Ihrem Namen als Freigabe. **Als Vorschlag
   speichern** zeigt ihn vorher jemand anderem.

*Einen Text korrigieren:* Öffnen Sie das Dokument und wählen Sie **Bearbeiten**. Über **Angaben ändern** benennen Sie es
um oder ordnen es einem anderen Schritt zu, **Dokument löschen** steht unter dem Text. Hat jemand eine Rückfrage zu Ihrem
Vorschlag, führt **Vorschlag ändern** wieder zu Ihrem Text, und die Korrektur kommt in denselben Vorschlag.

*Ein Entwurf statt einer leeren Seite:* Wo Ihr Admin es eingeschaltet hat, schreibt **Mit KI entwerfen** aus Ihren Dateien einen ersten Text, und
**Mit KI überarbeiten** passt einen an einen geänderten Schritt an ([Anweisungen und Testfälle von der KI entwerfen lassen](ai-drafts.md)).

Klappt das Freigeben nicht, etwa weil sich `main` gerade geändert hat, geht Ihr Text nicht verloren: Er wartet als Vorschlag,
und der Dialog nennt den Grund. Ein Experte speichert einen Text direkt; dann steht **Übernommen von … am …** darüber, bis Ihre
Abteilung ihn bestätigt.

Was Sie noch nicht gespeichert haben, bleibt als Entwurf in diesem Browser, bis Sie sich abmelden: Dabei wird es gelöscht. Hat inzwischen jemand anders den Text
geändert, zeigt C4visual beide Fassungen, und Sie entscheiden, welche gilt.

::: tip Ein Testfall braucht eine Tabelle
Schritte links, erwartetes Ergebnis rechts. Fehlt sie, sagt es der Editor. Speichern können Sie trotzdem.
:::

## Eine Anleitung freigeben

Schlägt jemand anders einen Text für Ihre Abteilung vor, ein Experte oder eine Kollegin, entscheiden Sie, ob er stimmt.

1. Wählen Sie in **Mein Bereich** unter **Zu erledigen** **Prüfen und freigeben**. Oder öffnen Sie **Prüfung** in der Navigation: Vorschläge, die nichts als Dokumente ändern, tragen **nur Dokumente**; **Nur
   Dokumente** unter **Inhalt** zeigt nur diese.
2. Öffnen Sie den Vorschlag. **Geänderte Dokumente** zeigt den Text zum Lesen: Neues ist unterstrichen, Entferntes
   durchgestrichen, und ein neues Bild steht neben dem alten. **Ganzer Text** zeigt alles.
3. Stimmt er? **Freigeben**. Die neue Fassung gilt sofort. Ist ein Satz unklar, wählen Sie **Rückfrage** und schreiben Ihre
   Frage. **Ablehnen** schließt den Vorschlag und fragt nach dem Grund.

**Freigeben** fehlt, wenn der Vorschlag auch etwas anderes ändert, zum Beispiel einen Schritt des Prozesses. Eine Zeile unter
dem Titel sagt, wer dann entscheidet.

### Was eine Freigabe sagt

Mit **Freigeben** oder **Speichern und freigeben** sagen Sie: *Dieser Text stimmt für den Schritt, wie er heute ist.* Von da
an stehen Ihr Name und das Datum über dem Text, für alle, die ihn lesen, und auf jedem Ausdruck. Eine Freigabe läuft nicht ab.

- *Sie dürfen Ihren eigenen Text freigeben.* C4visual hält fest, wer ihn geschrieben und wer ihn freigegeben hat, und sagt es,
  wenn das dieselbe Person war.
- *Wäre ein Fehler teuer oder gefährlich?* Dann lassen Sie eine zweite Person den Text lesen. Wählen Sie **Als Vorschlag
  speichern**: Das fragt die anderen Key-User Ihrer Abteilung oder, wenn es keinen anderen gibt, die Experten.
- *Auch ein Experte kann einen Text übernehmen.* Dann steht **Übernommen von … am …** darüber: Der Text gilt, aber Ihre
  Abteilung hat noch nicht gesagt, dass er stimmt. Das sagen Sie mit **Gilt weiterhin** über dem Text.

## Bestätigen, dass eine Anleitung noch stimmt

Bekommt ein Schritt ein anderes System, eine andere Rolle oder andere Daten, sagen seine Anleitungen es von selbst: **Schritt
seit der Freigabe geändert** (oder **Schritt seit der Übernahme geändert**). Gesperrt wird nichts, und der Text gilt weiter. Aber jemand aus Ihrer Abteilung sollte ihn ansehen.

1. Wählen Sie unter **Anleitungen** Ihre **Abteilung** und dann **Schritt geändert**. Die Liste zeigt die Texte, die zu
   prüfen sind; **Testfälle** daneben hat ihre eigene.
2. Öffnen Sie einen. Der Kasten über dem Text sagt, was sich geändert hat: **System: vorher … jetzt …**, seit wann und mit
   welchem Vorschlag.
3. *Der Text stimmt noch?* Wählen Sie **Gilt weiterhin**. Danach steht Ihr Name über dem Text, und der Kasten ist weg.
   *Er stimmt nicht mehr?* Wählen Sie **Bearbeiten** und korrigieren Sie ihn. Der neue Text ist dann für den Schritt von
   heute freigegeben.

*Wann ist **Gilt weiterhin** richtig?* Wenn Sie den Text mit dem Schritt verglichen haben und jeder Satz und jedes Bild noch
passt, etwa weil jetzt eine andere Rolle den Schritt macht und der Text keine nennt. Läuft der Schritt in einem anderen System, sind
Knöpfe und Bilder selten dieselben: Dann korrigieren Sie den Text.

Derselbe Knopf steht über einem Text, den ein Experte übernommen hat. Damit geben Sie ihn für Ihre Abteilung frei, auch
wenn sich kein Schritt geändert hat.

Haben sich Text oder Schritt geändert, während Sie gelesen haben, nimmt C4visual den Klick nicht an und zeigt den neuen
Stand. Eine neue Softwareversion eines Systems ändert keinen Schritt und markiert deshalb nichts: Das müssen Sie selbst
wissen. Hat Ihre Abteilung keinen Key-User, bestätigt ein Experte, und der Text bleibt **Übernommen**.

## Die Hinweise der Leser abarbeiten

Leser sagen mit **Stimmt nicht oder fehlt?**, wo eine Anleitung falsch ist oder fehlt, ohne ihren Namen. Hinweise zu den Dokumenten, Prozessen und
Schritten Ihrer Abteilung kommen zu Ihnen. Sie stehen an ihrer Stelle: unter dem Dokument oder neben dem Diagramm unten in **Anleitungen**. Gibt es
ein Dokument nicht mehr, stehen seine Hinweise am Ende der Seite **Anleitungen**.

1. Lesen Sie den Hinweis. Er sagt, an welchem Tag und in welcher Fassung er geschrieben wurde, aber nicht von wem, und
   zurückfragen können Sie nicht.
2. **Dokument korrigieren**, **Dokument schreiben** oder **Prozess bearbeiten** führt direkt zur Änderung. Während Sie ein
   Dokument schreiben, bleibt der Hinweis sichtbar.
3. **Erledigt** schließt ihn ab, **Verwerfen** sagt, dass sich nichts ändern muss. Ist ein Text übernommen, den Sie aus einem Hinweis
   geschrieben haben, fragt C4visual, ob der Hinweis damit erledigt ist. Von selbst schließt es keinen. Nach einer Änderung am Prozess wählen Sie
   selbst **Erledigt**.

Hinter den drei Punkten gibt **Weitergeben …** einen Hinweis an eine andere Abteilung oder an die Experten. **Endgültig löschen …** entfernt ihn
sofort, etwa weil ein Name darin steht. Ein geschlossener Hinweis wird nach 90 Tagen gelöscht.

Geht ein Szenario live oder wird ein Vorschlag übernommen, ziehen die offenen Hinweise mit um. Hinweise zu Systemen, Modulen und Schnittstellen
gehen an die Experten, ebenso die einer Abteilung ohne Key-User.

## Word-Dateien einbringen

Liegen Ihre Anleitungen als Word-Dateien auf einem Laufwerk? C4visual macht aus bis zu 50 auf einmal Dokumente, mit
ihren Bildern. Abtippen müssen Sie nichts. Für ein ganzes Projekt, alte `.doc`-Dateien oder ein neues System lesen Sie zuerst
[Arbeitsanweisungen einbringen](work-instructions.md).

1. Wählen Sie unter **Anleitungen** in der Navigation **Word-Dateien einbringen**. **Die Dokumente kommen in** nennt den
   Stand, `main` oder ein Szenario; ändern Sie ihn, bevor Sie Dateien wählen.
2. **Dateien wählen** und alle markieren, jede höchstens 20 MB groß, wenn Ihr Admin nichts anderes eingestellt hat. C4visual liest eine nach der anderen. Kann es eine Datei nicht lesen, steht der
   Grund dabei, zum Beispiel weil es eine alte `.doc`-Datei ist; die anderen gehen weiter.
3. Sagen Sie, was aus jeder wird: **Name**, **Art** und die Abteilung mit Prozess und Schritt. Betrifft das Dokument die
   ganze Abteilung, lassen Sie **Ohne Prozess** stehen. Für mehrere auf einmal markieren Sie sie und nutzen die Leiste über
   der Tabelle. Experten können für eine Systemanleitung auch ein **System** wählen.
4. **Vorschau** zeigt den Text, wie er erscheinen wird. **Fehlt im Text** listet, was eine Word-Datei enthält und ein
   Dokument nicht, etwa Textfelder oder Fußnoten.
5. Prüfen Sie Texte und Bilder auf Namen, Kundendaten und Passwörter. Aus der Adresse eines Links entfernt C4visual Benutzername und Passwort, und **Fehlt im Text** nennt das; eine Adresse, die als einfacher Text dasteht, bleibt, wie sie ist. Texte bleiben für immer in der Versionsgeschichte.
6. **12 Dokumente vorschlagen**. Für jeden Prozess und jede Abteilung entsteht ein Vorschlag. Sie oder ein anderer Key-User
   der Abteilung [geben sie frei](#eine-anleitung-freigeben), oder ein Experte übernimmt sie. Danach stehen die Dokumente bei
   ihrem Prozess. Systemanleitungen gibt ein Experte frei.

Hat die Abteilung schon ein Dokument mit demselben Namen, sagt es die Zeile: **Text des vorhandenen Dokuments ersetzen**
oder **Als weiteres Dokument anlegen**. Steckt es noch in einem offenen Vorschlag, führt ein Link dorthin.

Was nicht vorgeschlagen werden konnte, bleibt mit dem Grund in der Tabelle. Korrigieren Sie es und senden Sie es noch
einmal. Wenn Sie die Seite verlassen, werden die Dateien in der Tabelle verworfen.

::: tip Einen Text nachträglich korrigieren
Am einfachsten auf der Seite des Dokuments mit **Bearbeiten**
([Eine Anleitung schreiben oder korrigieren](#eine-anleitung-schreiben-oder-korrigieren)). Bringen Sie die Word-Datei
noch einmal ein, ersetzt sie den Text.
:::

## Eine Anleitung verknüpfen, die in einem anderen System liegt

Ihre Anleitungen können bleiben, wo sie sind, zum Beispiel in Ihrer Dokumentenablage. C4visual zeigt sie dann beim
richtigen Prozess und öffnet sie dort. Sobald Ihre Abteilung die erste Arbeitsanweisung hat, sagt Ihnen **Mein Bereich**
unter **Zu prüfen**, welchen ihrer Prozesse auf einem Wertstrom noch eine fehlt. Ihr Admin kann das ändern
([Warnungen bei fehlenden Arbeitsanweisungen](../operate/customization.md#warnungen-bei-fehlenden-arbeitsanweisungen)).

1. Wählen Sie **Vorhandenes Dokument verknüpfen**: unter **Anleitungen** in der Navigation, auf der Seite eines
   Prozesses neben dem Diagramm oder bei der Warnung in **Mein Bereich**.
2. Füllen Sie **Name** und **Adresse im anderen System** aus. Kopieren Sie die Adresse aus Ihrem Browser.
3. Wählen Sie die **Art**, den **Prozess** und, wenn das Dokument nur einen Schritt betrifft, den **Schritt**.
4. **Vorschlag senden**. Sobald ihn ein Key-User der Abteilung freigibt oder ein Experte übernimmt, steht das Dokument beim Prozess, und eine
   Warnung dazu ist weg.

## Einen Prozess löschen

Ein Prozess, den Ihre Abteilung nicht mehr haben will, ein Test, ein Versehen oder ein Duplikat,
wird auf seiner Seite gelöscht:

1. Öffnen Sie den Prozess unter **Prozesse** oder **Meine Prozesse** und wählen Sie
   **Weitere Aktionen** (⋯) › **Prozess löschen**.
2. Der Dialog nennt den Prozess und listet **Was den Prozess noch nennt**: andere Prozesse, die
   ihn als Nachfolger nennen, die Übergabe an ihn abgelehnt haben oder einen ihrer Schritte mit ihm
   verknüpfen.
   - Die Ihrer eigenen Abteilung werden mitgelöscht, solange **Diese Verweise in <Abteilung>
     mitlöschen** angehakt ist. Ohne sie lässt sich der Prozess nicht löschen: Die Verweise
     zeigten danach ins Leere. Ein Schritt, der mit ihm verknüpft war, bleibt und verliert nur die
     Verknüpfung.
   - Die einer anderen Abteilung stehen bei dieser Abteilung. Sie entfernt sie selbst; solange sie
     stehen, wird das Löschen abgelehnt, und der Dialog sagt, warum.
3. **Was mit dem Prozess endet** zeigt, was mit ihm geht: sein Diagramm, die Fähigkeiten, die er
   unterstützt, sein Platz im Wertstrom und die Zuordnung seiner Dokumente. Gehört ein Dokument zu nichts anderem,
   entscheiden Sie, ob Sie es **Für die Abteilung behalten** oder **Löschen**; C4visual wählt nicht für Sie.
4. Prüfen Sie die **Änderung** und den **Titel des Vorschlags**, dann **Vorschlag senden**.
   Ein Experte löscht den Prozess, wenn er den Vorschlag übernimmt; die Prüfung listet das
   Diagramm als gelöschte Datei.

Experten und Admins können das Löschen auch sofort **Speichern**. In der Versionsgeschichte und in jedem
Snapshot, der vorher entstanden ist, bleibt der Prozess erhalten.

## Einen Prozess archivieren und wiederherstellen

Einen Prozess, den Ihre Abteilung nicht mehr ausführt, dessen Schritte und Geschichte Sie aber
behalten wollen, archivieren Sie, statt ihn zu löschen:

1. Öffnen Sie den Prozess und wählen Sie **Weitere Aktionen** (⋯) › **Prozess archivieren**.
2. **Was das bedeutet** sagt, was geschieht: Der Prozess behält seine Schritte, sein Diagramm und
   seine Geschichte, verlässt aber die Prozessliste, die Prozesslandkarte und die Übergaben.
   Prozesse, die ihn noch als Nachfolger nennen, stehen dort; sie bekommen danach eine Warnung,
   und ihre Abteilung entfernt den Nachfolger oder nennt einen anderen. Prozesse mit einem Schritt,
   der mit ihm verknüpft ist, stehen ebenfalls dort; auch sie bekommen eine Warnung, und ihre Abteilung
   verknüpft den Schritt mit einem anderen Prozess oder entfernt die Verknüpfung. Ein System,
   das nur dieser Prozess nennt, gilt danach als nicht genutzt, und die IT bekommt einen Hinweis dazu.
3. Prüfen Sie die **Änderung** und den **Titel des Vorschlags**, dann **Vorschlag senden**.
   Experten und Admins können auch sofort **Speichern**.

Ein archivierter Prozess behält seine Seite, gekennzeichnet mit **Archiviert**, und bleibt in der
Suche. Unter **Prozesse** listet **Archiviert** unter der Prozesslandkarte Ihre archivierten
Prozesse; **Wiederherstellen** darunter oder **Weitere Aktionen** (⋯) › **Prozess wiederherstellen** auf
seiner Seite holt ihn auf demselben Weg zurück. In den Dateien trägt ein archivierter Prozess
`lifecycle "end_of_life"` ([Die Sprache .c4v](../model/language.md#prozesse-und-bpmn)).

## Festhalten, wie weit ein Prozess abgestimmt ist

Jeder Prozess hat einen Status: wie weit seine Modellierung ist, nicht ob er läuft.

| Status | Bedeutet |
|---|---|
| **Entwurf** | Aufgeschrieben, noch nicht besprochen; ein Prozess, den das Interview anlegt, beginnt hier |
| **In Abstimmung** | Wird mit der Abteilung und der IT besprochen |
| **Abgestimmt** | Abgestimmt; die Beschreibung entspricht der Arbeit der Abteilung |
| **Überarbeitung nötig** | Besprochen, und etwas muss sich ändern |

Ein Prozess ohne Status zeigt **ohne Status**; er gilt nie als abgestimmt.

1. Öffnen Sie den Prozess. Der Status steht im Kopf neben den übrigen Kennzeichen des Prozesses.
2. Klicken Sie darauf (oder erreichen Sie ihn mit <kbd>Tab</kbd> und drücken <kbd>Enter</kbd>) und
   wählen Sie einen Status oder **Status entfernen**.
3. Der Status wird sofort gespeichert, ohne Vorschlag, wenn Sie Key-User der Abteilung des
   Prozesses, Experte oder Admin sind. Eine kurze Zeile bestätigt es; **Rückgängig** setzt ihn
   innerhalb von 10 Sekunden zurück. Wählen Sie auf `main` **Abgestimmt**, während der Prozess noch offene
   Kommentare hat, fragt die App zuerst, ob Sie trotzdem abstimmen (**Trotzdem abstimmen** oder
   **Abbrechen**).

Sie setzen den Status auf `main` oder in einem Szenario, im Modus **Key-User** oder **Expert**.
Auf einem Snapshot, in einem Vorschlag und im Modus **Management** zeigt der Status ihn nur an.

Das ist die eine Änderung, die ein Key-User ohne Vorschlag speichert: Sie betrifft einen Wert
eines Prozesses der eigenen Abteilung und wird protokolliert. **Statusverlauf** auf der
Prozessseite listet jede Änderung mit Datum, Person und altem und neuem Status, für alle, die den
Prozess lesen dürfen. Ein archivierter Prozess bekommt keinen Status. Die Prozessliste zeigt den
Status jedes Prozesses und filtert danach, und die Prozesslandkarte kann ihre Karten danach
einfärben ([Die Prozesslandkarte lesen](process-map.md#die-karte-nach-status-lebenszyklus-oder-abteilung-einfärben)).
In den Dateien heißt der Status `review_status` ([Die Sprache .c4v](../model/language.md#prozesse-und-bpmn)).

## Angeben, wer für einen Prozess verantwortlich ist

Die Seite eines Prozesses sagt unter dem Namen, wer fachlich verantwortlich ist: eine Rolle oder Funktion wie *Leitung Einkauf*. Wer eine Frage hat oder
etwas ändern möchte, weiß dann, an wen man sich wendet, und der [Reifegrad](process-map.md#den-reifegrad-lesen) zählt es mit.

1. Öffnen Sie den Prozess, und wählen Sie **Angeben** oder **Ändern** neben **Fachlich verantwortlich:**.
2. Tragen Sie die Rolle oder Funktion ein. Das Feld schlägt die vor, die andere Prozesse schon nennen, damit eine Rolle nicht zwei Namen bekommt.
   Tragen Sie keinen Namen einer Person ein: Menschen wechseln, und ein Name bleibt für immer in der Historie.
3. Als Key-User senden Sie es als Vorschlag; Experten und Admins können auch sofort **Speichern**. Ein leeres Feld entfernt die Angabe.

Key-User tun das für die Prozesse der eigenen Abteilung, im Modus **Key-User** auf `main` oder in einem Szenario.
Bei welchen Prozessen die Angabe noch fehlt, zeigt die Tabelle **Wo die Prozesse stehen** auf der Prozesslandkarte ([Sehen, was als Nächstes hilft](process-map.md#sehen-was-als-nächstes-hilft)).
In den Dateien ist es die Eigenschaft `business_owner` ([Die Sprache .c4v](../model/language.md#prozesse-und-bpmn)).

## Dateien hochladen

Schreiben Sie die Dateien Ihrer Abteilung selbst (`.c4v`, `.bpmn` und die `.md`-Texte von
Dokumenten), können Sie sie hochladen. Die meisten Key-User brauchen das nicht: Die Formulare decken
die üblichen Änderungen ab.

1. **Hochladen** steht oben auf **Landschaft**, **Diagnosen** und **Prüfung**; in der Befehlspalette
   heißt es **Dateien hochladen**.
2. **Dateien auswählen**: einzelne `.c4v`-, `.bpmn`- und `.md`-Dateien oder ein Zip-Archiv des
   Workspace. Bei einzelnen Dateien geben Sie unter **Ordner im Workspace** den Ordner Ihrer Abteilung
   ein, etwa `departments/vertrieb`, oder einen Ordner darunter. Ein Zip-Archiv bringt seine eigenen
   Pfade mit.
3. **Prüfen** zeigt die **Dateien**, die **Änderungen am Modell** und die **Diagnosen**.
4. Geben Sie einen **Titel des Vorschlags** und bei Bedarf eine **Beschreibung (optional)** ein, dann
   **Vorschlag senden**. **Andere Dateien** führt zurück zur Auswahl.

| Ein Upload … | |
|---|---|
| Bleibt in Ihren Abteilungen | Sie laden nur Dateien unter `departments/<Ihre Abteilung>/` hoch. Liegt eine Datei woanders, etwa unter `catalog/`, lehnt der Server den ganzen Upload ab. |
| Ist nur Text | Jede Datei muss eine UTF-8-Textdatei sein. Dateien außerhalb des Workspace stehen unter **Ignoriert (außerhalb des Workspace)** und werden nicht übernommen. |
| Lässt ein Dokument weg, das sich nicht speichern lässt | Der `.md`-Text eines Dokuments, der nicht UTF-8 ist, größer als 1 MiB ist oder einen Namen hat, der sich nicht speichern lässt, wird weggelassen und mit dem Grund genannt. Dazu zählt ein Name, der sich von einer anderen Datei nur in Groß- und Kleinschreibung unterscheidet. Die anderen Dateien werden trotzdem übernommen; gibt es keine, wird der Upload mit der Liste abgelehnt. |
| Hat eine Größengrenze | Höchstens 20 MB und 2000 Dateien, wenn Ihr Administrator nichts anderes eingestellt hat |
| Bringt keine neuen Fehler | Sonst lässt er sich nicht senden: Korrigieren Sie die Dateien und prüfen Sie erneut. |

## Ihre Vorschläge verfolgen

**Meine Vorschläge** zeigt Ihre letzten Vorschläge, jeden mit einem Status:

| Status | Bedeutet |
|---|---|
| **in Prüfung bei der IT** | Die IT hat noch nicht entschieden |
| *wartet auf Freigabe durch Vertrieb* | Er ändert nur Dokumente, und die Key-User dieser Abteilung können ihn freigeben |
| **Rückfrage** | Die IT oder ein Key-User der Abteilung hat eine Frage an Sie ([Eine Rückfrage beantworten](#eine-rückfrage-beantworten)) |
| **übernommen** | Die Änderung gilt jetzt; jede Ansicht zeigt sie |
| **abgelehnt** | Die IT oder ein Key-User der Abteilung hat ihn geschlossen; der Grund steht am Vorschlag |
| **zurückgezogen** | Sie haben ihn selbst geschlossen |

Klicken Sie auf einen Vorschlag: Seine Seite zeigt **Was sich ändert**, das **Prüfergebnis**, das
**Gespräch** und den **Verlauf**. **Alle in Prüfung** öffnet **Prüfung** mit jedem Vorschlag, den Sie
lesen dürfen; **Meine** unter **Auswahl** zeigt nur Ihre eigenen.

Was Sie mit Ihren eigenen offenen Vorschlägen tun können:

- **Aktualisieren**: Hat sich `main` seit dem Senden geändert, bietet ein Hinweis es an. Es holt den
  neuen Stand in Ihren Vorschlag, und die IT prüft ihn auf diesem Stand. Haben beide Seiten dieselbe
  Stelle geändert, zeigt er **Konflikt**: Den löst die IT, Sie müssen nichts tun.
- **Vorschlag ändern** öffnet Mein Bereich so, wie es in Ihrem Vorschlag ist. Was Sie dort ändern,
  geht mit **Zum Vorschlag hinzufügen** in denselben Vorschlag, statt einen neuen anzulegen; **Neuer
  Prozess**, der Prozess-Editor und der Upload arbeiten genauso darauf.
- **Titel bearbeiten** ändert Titel und Beschreibung, etwa nach einem Tippfehler. Was der Vorschlag
  ändert, bleibt gleich.
- **Zurückziehen** schließt den Vorschlag, ohne ihn zu übernehmen. Das lässt sich nicht rückgängig
  machen; für eine neue Fassung senden Sie einen neuen Vorschlag.

Ändern, aktualisieren, umbenennen und zurückziehen können Sie nur Ihre eigenen Vorschläge. Einen
Vorschlag aus einem Abteilungsinterview ergänzt nur die IT; dort antworten Sie im Gespräch.

## Eine Rückfrage beantworten

Hat ein Experte oder ein Key-User der Abteilung eine Frage zu Ihrem Vorschlag, markiert er seinen Kommentar als Rückfrage, eine Bitte
um Änderung.

1. In **Meine Vorschläge** trägt der Vorschlag dann **Rückfrage** und darunter, wer gefragt hat. Eine
   offene Rückfrage bleibt in der Liste, auch wenn Sie seitdem neuere Vorschläge gesendet haben. Hat
   Ihre IT E-Mail eingerichtet, bekommen Sie auch eine Mail; diese Mails schalten Sie im Kontomenü
   (Ihre Initialen, oben rechts) unter **Benachrichtigungen** ab.
2. Öffnen Sie den Vorschlag. Unter dem Titel steht, wer gefragt hat, mit zwei Knöpfen:
   - **Antworten** öffnet das Antwortfeld unter dem **Gespräch**. Schreiben Sie und klicken Sie auf
     **Senden**.
   - **Vorschlag ändern**, wenn die Rückfrage um eine Korrektur bittet.
3. Ihre Antwort, eine Änderung oder eine Aktualisierung erledigt die Rückfrage: Der Vorschlag wartet
   wieder auf seine Prüfung.

Im **Gespräch** können Sie jederzeit kommentieren: Text schreiben, unter **Bezieht sich auf** **Den
ganzen Vorschlag** oder ein geändertes Element wählen, dann **Kommentieren**. **Bearbeiten** und
**Löschen** ändern oder entfernen Ihre eigenen Kommentare. Ein geschlossener Vorschlag nimmt keine
Kommentare mehr an.

## Eine Kennzahl oder einen Bericht vorschlagen

**Kennzahlen und Berichte** in **Mein Bereich** listet die Kennzahlen und Berichte Ihrer Abteilung;
jeder Name öffnet seine Seite, und **Zu den Kennzahlen** öffnet die Kennzahlenliste für Ihre
Abteilung. Jede Kennzahl und jeder Bericht gehört einer Abteilung; eine Kennzahl, die das ganze
Unternehmen liest, liegt beim Controlling oder der Geschäftsführung.

1. Klicken Sie bei **Kennzahlen und Berichte** auf **Kennzahl vorschlagen** oder **Bericht
   vorschlagen**, oder wählen Sie das Formular unter **Änderung vorschlagen**.
2. Für eine Kennzahl ist **Name** das einzige Pflichtfeld. Ergänzen Sie die **Definition** (was die
   Zahl misst und wie sie berechnet wird), die **Einheit**, die **Richtung**, das **Ziel** und, je
   Zeile ein Eintrag, **Andere Namen**, **Hinweise** und **Beispielfragen**.
3. Für einen Bericht: **Name**, das **Werkzeug**, in dem er gebaut ist (ein IT-System oder ein eigenes
   Werkzeug wie eine Excel-Liste), **Kennzahlen** (**Kennzahl hinzufügen**: Kennzahlen jeder
   Abteilung), **Empfänger** (**Empfänger hinzufügen**: Rollen, externe Akteure, Abteilungen) und
   den **Rhythmus**, etwa monatlich, 3. Arbeitstag.
4. Die Vorschau zeigt, was sich ändert, und die Befunde, etwa eine Kennzahl ohne Definition.
   **Vorschlag senden**.

::: tip Was eine Kennzahl vom ersten Tag an nützlich macht
- *Eine abgestimmte Definition*, so wie die Geschäftsführung die Zahl liest: was zählt, was nicht
  (Gutschriften, Umsätze zwischen Konzerngesellschaften) und über welchen Zeitraum. Eine Kennzahl
  ohne Definition ist ein Befund.
- *Die anderen Namen.* Sagen die Leute zu Ihrem Nettoumsatz auch Umsatz, tragen Sie Umsatz unter
  **Andere Namen** ein: Die Suche findet die Kennzahl darüber, und eine zweite Kennzahl dieses Namens
  in einer anderen Abteilung erscheint als Befund, damit sich beide auf eine einigen.
- *Ein Bericht auf einem eigenen Werkzeug ist in Ordnung.* Ein in einer Excel-Liste gebauter Bericht
  wird als solcher erfasst; das ist eine Tatsache, kein Fehler.
:::

Die Definition einer vorhandenen Kennzahl oder die Beschreibung eines Berichts korrigieren Sie mit
[Eine Beschreibung korrigieren](#eine-beschreibung-korrigieren). Für alles andere, etwa das Ziel einer
Kennzahl, schreiben Sie der IT im **Gespräch** eines Vorschlags.

Für viele Kennzahlen auf einmal laden Sie mit **Kennzahlenhandbuch herunterladen (.xlsx)** oben auf
**Kennzahlen** das Kennzahlenhandbuch herunter, füllen je Kennzahl eine Zeile aus und geben die Datei
der IT. Ein Experte importiert sie.

## Felder vorschlagen und beschreiben

**Unsere Daten** listet die Stammdatengruppen, die Ihre Abteilung pflegt, und die Bewegungsdaten, die
ihre Prozessschritte schreiben, jeweils mit ihren Feldern. Für diese Daten schlagen Sie neue Felder
vor und beschreiben vorhandene. Typ, Schlüssel, Verweise und führendes System hält die IT; das
Formular zeigt sie nur.

1. Klicken Sie bei **Unsere Daten** oder unter **Felder** auf der Seite der Daten auf **Feld
   vorschlagen** oder **Feld beschreiben**, oder wählen Sie **Feld vorschlagen / beschreiben** unter
   **Änderung vorschlagen**.
2. Wählen Sie unter **Daten** die Gruppe oder die Bewegungsdaten.
3. Für ein neues Feld ist **Name** das einzige Pflichtfeld. Ergänzen Sie die **Bedeutung**, die
   **Werte** (je Zeile einer, etwa `MB = Maschinenbau`, oder nur der Code), **Andere Namen** und
   **Hinweise**.
4. Für ein vorhandenes Feld wählen Sie **Vorhandenes Feld beschreiben** und das **Feld**. Bedeutung,
   Werte, andere Namen und Hinweise stehen schon im Formular; ändern Sie, was falsch ist. Ein Wert,
   den Sie leeren, wird entfernt. Vorgeschlagen wird nur, was Sie ändern. Eine Liste, die das
   Formular nicht unverändert zeigen kann (etwa ein Code mit einem `=`), steht schreibgeschützt da;
   die IT ändert sie im Editor.
5. **Vorschlag senden**.

Legen Sie ein Feld an, wo eine Kennzahl, ein Bericht oder eine Schnittstelle es braucht, nicht für
jede Spalte eines Systems. Zeigt eine Gruppe noch nur ihre Attribute, wandelt ein Experte sie zuerst
in Felder um; dann beschreiben Sie sie.

## Was die IT übernimmt

Manches ändern Key-User bewusst nicht selbst; das macht die IT:

- die Systeme, Schnittstellen und Stammdaten des Katalogs, das führende System einer Datengruppe, Typ,
  Schlüssel und Verweise eines Felds und wem ein System gehört;
- die Felder von Daten, die Ihre Abteilung weder pflegt noch schreibt;
- wie eine Kennzahl aus Daten berechnet wird (das Feld, das sie summiert, ihr Datum, ihre
  Aufgliederung, ihr Filter oder ihre Formel). Beschreiben Sie es in der **Definition**; ein Experte
  verknüpft die Kennzahl mit den Daten, und ihre Seite zeigt dann **Woher kommt die Zahl?**;
- den Import des Kennzahlenhandbuchs und von Feldlisten aus einer Tabelle;
- ob ein eigenes Werkzeug in den Katalog kommt oder einem vorhandenen System zugeordnet wird;
- Konflikte zwischen einem Vorschlag und dem neuen Stand von `main`;
- das Übernehmen und Ablehnen von Vorschlägen.

Fehlt Ihnen etwas davon, schreiben Sie es als **Nachricht an die IT (optional)** an einen Vorschlag
oder als Kommentar ins **Gespräch**.

## Wie es weitergeht

- [Das Abteilungsinterview](interview.md): die Abteilung im Gespräch beschreiben statt in
  Formularen.
- [Kennzahlen und woher die Zahlen kommen](kpis.md): wie Ihre Kennzahlen erscheinen, sobald die IT
  sie verknüpft hat.
- [Prüfen und entscheiden](review-and-decide.md): was die IT mit Ihrem Vorschlag macht.
