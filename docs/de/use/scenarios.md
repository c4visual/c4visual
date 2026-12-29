# Szenarien: Ist und Soll

<p class="lead">Für Experten und Admins: einen Soll-Stand in einem Szenario planen, einen Stand in einem Snapshot festhalten, beide vergleichen, ein Szenario mit main Schritt halten lassen und es als Änderungsvorschlag nach main bringen. Lesen dürfen Szenarien und Snapshots alle.</p>

Wie Lesende sie finden und lesen, steht in
[Die Unternehmensarchitektur lesen](read-the-architecture.md#den-plan-oder-einen-früheren-stand-ansehen).

## Was sie sind

| Stand | Was er ist | Ändert sich? |
|---|---|---|
| `main` | Der heutige Stand, das Ist: die Unternehmensarchitektur, wie sie ist | Ja, mit jedem Speichern auf `main` und jedem übernommenen Vorschlag |
| `scenario/<name>` | Ein Soll-Stand, der von `main` oder einem Snapshot ausgeht, etwa `scenario/erp-abloesung-2028` für eine ERP-Ablösung. `main` bleibt, wie es ist, während Sie darin arbeiten. | Ja, mit jedem Speichern im Szenario. Nach `main` kommt es nur über einen Vorschlag. |
| `snapshot/<name>` | Ein festgehaltener Stand mit Datum, Autor und optionaler Notiz, etwa `snapshot/ist-2026-q3` zum Quartalsende | Nie: Ein Snapshot lässt sich weder ändern noch verschieben noch löschen |

Jeder davon ist ein vollständiges Modell. Jede Ansicht, jede Zahl und jeder Befund arbeitet auf dem
Stand, den Sie offen haben, und jede Adresse trägt den Stand, sodass ein Link auf die Landschaft eines
Szenarios ein Link auf dieses Szenario bleibt.

## Bevor Sie beginnen

| | |
|---|---|
| *Ihre Rolle* | Szenarien und Snapshots anlegen, ein Szenario archivieren, es aus `main` aktualisieren und für `main` vorschlagen brauchen die Rolle Experte oder Admin. Betrachter und Key-User lesen und vergleichen jedes Szenario und jeden Snapshot, und Key-User schlagen in einem Szenario Änderungen vor wie auf `main`; ihr Vorschlag zielt dann auf das Szenario. |
| *Modus Expert* | Wählen Sie unter **Ansichtsmodus** **Expert**. Die Aktionen der Standliste stehen in jedem Modus, aber **Aus main aktualisieren** nur im Modus **Expert**, und nur dieser Modus zeigt Elementschlüssel und die verglichenen Commits. |
| *Die Standliste* | Der Knopf oben links nennt den Stand, den Sie offen haben, etwa `main` · **Ist-Stand** oder `scenario/soll-2027` · **Soll**. Er öffnet **Stand wählen** mit den Gruppen **Ist-Stand**, **Szenarien**, **Snapshots** und **Vorschläge** (und **Demo**, wenn das Beispielunternehmen daneben geladen ist); ein Eintrag öffnet dieselbe Seite in diesem Stand. |

## Ein Szenario anlegen

1. Öffnen Sie die Standliste und wählen Sie unten **Szenario anlegen**.
2. Geben Sie einen **Name** ein, etwa *ERP-Ablösung 2028*. Die Zeile darunter zeigt den Namen, der
   daraus wird: *Endgültiger Name: scenario/erp-abloesung-2028*. Umlaute werden umschrieben, jede
   andere Folge von Zeichen wird ein Bindestrich. **Diesen Namen gibt es schon.** heißt, das Szenario
   ist schon da: Wählen Sie einen anderen Namen.
3. Wählen Sie den **Ausgangsstand**: `main` (Standard) oder **Snapshot** und einen Snapshot. Ein
   Szenario aus einem Snapshot beginnt bei diesem früheren Stand, etwa um vom Stand des letzten
   Quartals aus neu zu planen.
4. **Anlegen**. Das Szenario öffnet sich, mit demselben Inhalt wie sein Ausgangsstand.

Die Zeile eines Snapshots in der Standliste bietet dasselbe mit **Szenario daraus anlegen**. Um vom
heutigen Stand eines anderen Szenarios auszugehen, legen Sie zuerst einen Snapshot dieses Szenarios
an und gehen vom Snapshot aus. Mit Git-Zugang können Sie auch einen neuen Zweig `scenario/<name>`
pushen, der von `main` abstammt
([Git, VS Code und Spiegelung](../operate/git-and-mirror.md#was-git-sieht-und-abweist)).

## In einem Szenario arbeiten

Ein Szenario wird bearbeitet wie `main`. Ist das Szenario offen, geht jedes Speichern in das
Szenario, nie nach `main`:

- *Direktes Speichern*: Der **Editor**, die geführten Formulare, der Prozess-Editor und **Upload**
  schreiben nach der üblichen Prüfung **Keine neuen Fehler** einen Commit in das Szenario.
- *Vorschläge*: **Als Vorschlag speichern**, und jeder Vorschlag, den ein Key-User bei offenem
  Szenario macht, zielt auf das Szenario. Die Prüfliste zeigt das Szenario als **Ziel**, und die
  Übernahme geht in das Szenario ([Übernehmen oder ablehnen](review-and-decide.md#übernehmen-oder-ablehnen)).
- *Lokale Elemente* werden auf dem Szenario übernommen oder zugeordnet wie auf `main`
  ([Lokale Elemente übernehmen oder zuordnen](review-and-decide.md#lokale-elemente-übernehmen-oder-zuordnen)).

Zwei Dinge sind anders als auf `main`:

- *`main` geht weiter.* Kolleginnen und Kollegen speichern weiter auf `main`. Unter dem Seitenkopf
  sagt das Szenario dann etwa *main hat sich seit dem Abzweig geändert (3 Commits).* Das Szenario
  behält seinen eigenen Stand, bis Sie `main` hereinholen ([weiter unten](#ein-szenario-aus-main-aktualisieren)).
- *Nichts erreicht `main` von selbst.* Die Änderungen des Szenarios kommen nur über einen Vorschlag
  und seine Prüfung nach `main` ([weiter unten](#ein-szenario-für-main-vorschlagen)).

## Einen Snapshot anlegen

Ein Snapshot hält einen Stand für immer fest, etwa das Ende eines Quartals oder den Stand vor einer
Migration.

1. Öffnen Sie den Stand, den Sie festhalten wollen: `main` oder ein Szenario. Ein Snapshot oder ein
   Vorschlag lässt sich nicht noch einmal festhalten.
2. Öffnen Sie die Standliste und wählen Sie **Snapshot anlegen**.
3. Geben Sie einen **Name** ein, etwa *Ist 2026 Q3*; die Zeile darunter zeigt
   *snapshot/ist-2026-q3*. Ergänzen Sie eine **Notiz (optional)**, die sagt, warum Sie ihn anlegen.
4. Lesen Sie den Hinweis **Ein Snapshot kann nicht geändert oder gelöscht werden.** Er hält den
   Stand fest, wie er jetzt ist, mit dem heutigen Datum und Ihrem Namen.
5. **Anlegen**. Der Snapshot öffnet sich; seine Zeile in der Standliste zeigt Datum, Ihren Namen und
   die Notiz.

Ein Snapshot ist überall nur lesbar. Der Editor und der Prozess-Editor sagen es und bieten **Zu main
wechseln**; Git lehnt Pushes darauf ab. Um vom Stand eines Snapshots aus etwas zu ändern, legen Sie
ein Szenario daraus an.

## Vergleichen

### Was ein Szenario ändert

Auf jeder Seite eines Szenarios zeigt die obere Leiste einen Chip wie *Szenario · 5 Änderungen
gegenüber main*. Er zählt vom Abzweig, dem letzten Commit, den das Szenario mit `main` teilt, bis
zum heutigen Stand des Szenarios. So zeigt er nur, was das Szenario ändert, auch nachdem `main`
weitergegangen ist.

1. Schalten Sie auf der Landschaft **Änderungen zeigen** ein. Neue Elemente sind getönt, geänderte
   tragen einen neutralen Chip, entfernte erscheinen gestrichelt; die Farben sind nie die der
   Befunde. Ein Prozessablauf und die Stammdatenkarte eines Objekts haben denselben Schalter; die
   Matrizen und die Fähigkeitenlandkarte zeigen keine Änderungen.
2. In einem Ablauf markiert der Schalter **Systemweg** und **Ablauf** zugleich: Jede neue oder
   geänderte Aufgabe trägt einen Chip (**neu**, **umbenannt**, **Typ geändert**, **verschoben**,
   **neu verknüpft**) und einen dunklen Rand, die Zeilen unter dem Diagramm nennen die entfernten
   Aufgaben und geänderten Flüsse, und die Legende sagt, womit verglichen wird. Auf einem nur
   lesbaren Stand oder bei einem Prozess ohne BPMN-Diagramm zeigt der Ablauf einen kurzen Hinweis
   statt Markierungen.
3. Klicken Sie auf den Chip: Die Liste **Änderungen** öffnet sich neben der Landschaft mit **Neu**,
   **Geändert** und **Entfernt** und einer Zeile je geändertem Feld. Im Modus **Expert** nennt sie die
   Elementschlüssel und die verglichenen Commits. Eine geänderte Reihenfolge der Werte einer
   Eigenschaft steht unter **Werteskalen**. Unter der Liste zeigt *Änderungen im Ablauf* jede
   geänderte Zeichnung nur lesbar, mit Zoom und Einpassen; **Zum Ablauf: …** öffnet ihren Ablauf mit
   beibehaltenem Vergleich. **Liste schließen** schließt sie.

Was zählt:

- Eine Änderung der Zeichnung zählt ihren Prozess einmal: eine hinzugefügte, entfernte oder
  umgeleitete Aufgabe oder ein solcher Fluss. Layout oder Formatierung allein zählen nicht. Eine
  Zeichnung, die sich nicht lesen oder vergleichen lässt, zählt einmal, mit einem Hinweis; es werden
  keine Markierungen erfunden.
- Ein umbenanntes Element zählt als eine Änderung, wenn es in der App umbenannt wurde (F2 im Editor
  oder ein Formular). Eine mit Git gepushte Umbenennung erscheint als Entfernen und Hinzufügen,
  ebenso eine, deren Protokolleintrag abgelaufen ist.

### Zwei beliebige Stände

**Vergleichen mit** oben in der Liste wählt, womit der offene Stand verglichen wird:

| Wahl | Vergleicht |
|---|---|
| **main · Abzweig (Standard)** | Die eigenen Änderungen des Szenarios, wie oben; die Zeile darunter nennt das Datum |
| **main · aktueller Stand** | Direkt mit `main`, wie es jetzt ist, sodass auch die neueren Änderungen von `main` erscheinen |
| Ein Snapshot oder ein anderes Szenario | Direkt mit diesem Stand, etwa *snapshot/ist-2026-q3 → main* |

**Vergleichen** in der Zeile eines Snapshots vergleicht den offenen Stand mit diesem Snapshot, und
auf dem Snapshot selbst `main` mit ihm: Die Landschaft öffnet sich mit eingeschaltetem **Änderungen
zeigen** und offener Liste. So zeigen Sie, was sich seit dem Ende des letzten Quartals geändert hat.

![Vergleichen auf dem Snapshot von Q3: die Landschaft mit eingeschalteten Änderungen und der Liste der Änderungen mit der neuen Schnittstelle](../../img/compare-snapshot-de.png "Der heutige Stand im Vergleich mit dem Ende von Q3.")

Der Vergleich bleibt in der Adresse, folgt Ihnen also auf die anderen Seiten, und ein kopierter Link
öffnet denselben Vergleich. Zwei Stände ohne gemeinsame Geschichte lassen sich nicht vom Abzweig aus
vergleichen; die Liste bittet dann um einen direkten Vergleich.

### Welche Anleitungen betroffen sind

Ändert sich ein System, ein Schritt oder eine Schnittstelle, zeigt **Betroffene Dokumente**, welche Arbeitsanweisungen,
Testfälle und Systemanleitungen das trifft und welche schon fertig sind. Die Liste öffnet sich an drei Stellen:

- in der Liste der Änderungen auf der Landschaft,
- auf der Seite eines offenen Vorschlags,
- in **Mein Bereich**, solange ein Szenario offen ist. Dann ist Ihre Abteilung schon ausgewählt.

![Die Seite Betroffene Dokumente zum Szenario des Beispielunternehmens: Arbeitsanweisung und Testfall zu Bestellung anlegen sind nicht überarbeitet, weil der Schritt in einem neuen ERP läuft](../../img/affected-documents-de.png "Was das Szenario des Beispielunternehmens betrifft.")

Jede Zeile nennt das Dokument, den Grund und den Stand. Was noch zu tun ist, steht oben:

| Stand | Bedeutung |
|---|---|
| **Fehlt** | Der Prozess steht auf einem Wertstrom und hat keine Arbeitsanweisung, und er ist neu, seine Schritte haben sich geändert oder sie fehlt erst seit dieser Änderung. |
| **Nicht überarbeitet** | Der Schritt ist anders als bei der Freigabe, der Text ist noch der alte. Auch ein Text, der fehlt oder sich nicht lesen lässt, steht hier. |
| **Schritt seither geändert** | Der Text wurde bearbeitet oder bestätigt, danach hat sich der Schritt noch einmal geändert. Bei einer Systemanleitung heißt es **System seither geändert**. |
| **Wartet auf Freigabe** | Ein offener Vorschlag ändert das Dokument. |
| **Übernommen** | Der Text ist da, aber die Abteilung hat ihn noch nicht freigegeben. |
| **Liegt woanders** | Das Dokument ist ein Link in ein anderes System. C4visual kann es nicht beurteilen. |
| **Fertig** | Freigegeben, und der Schritt ist noch so wie bei der Freigabe. |

Ein Dokument, das es nicht mehr gibt, steht am Ende ohne Stand. Hat inzwischen auch jemand auf `main` denselben Text
geändert, sagt die Zeile das, und **Texte vergleichen** stellt beide Fassungen nebeneinander.

Darunter stehen die geänderten Prozesse: ob es Testfälle gibt, ob alle fertig sind, und der Status des Prozesses.
**Exportieren** speichert die Liste als Excel oder CSV. Die Liste ist eine Hilfe. Sie hält keinen Vorschlag auf.

## Ein Szenario aus main aktualisieren

**Aus main aktualisieren** holt die neueren Commits von `main` in das Szenario, sodass es auf dem
heutigen Stand plant. Es schreibt einen Merge-Commit auf das Szenario und schreibt es nie um: Die
Commits des Szenarios, seine Vergleiche und die daraus angelegten Snapshots bleiben, wie sie sind.

Der Knopf steht am Ende des Hinweises *main hat sich seit dem Abzweig geändert (3 Commits).*, für
Experten und Admins im Modus **Expert**. Andere lesen stattdessen **Ein Experte muss das Szenario
aktualisieren.**; der Modus **Management** zeigt nur den Hinweis. Der Hinweis steht nur da, solange
`main` Commits hat, die dem Szenario fehlen.

- *Ohne Konflikt* läuft die Aktualisierung sofort. Der Hinweis verschwindet, und der Chip zählt
  weiter nur die eigenen Änderungen des Szenarios.
- *Mit Konflikt* öffnet sich der Dialog *Szenario soll-2027 aus main aktualisieren*. Er listet die
  Dateien unter **auf beiden Seiten geändert** (zusammengeführt), **nur im Szenario geändert**
  (behalten) und **nur in main geändert** (übernommen).

So lösen Sie einen Konflikt:

1. Wählen Sie für jede auf beiden Seiten geänderte Datei **Fassung des Szenarios**, **Fassung aus
   main** oder **Im Vergleich bearbeiten** (Standard, außer bei Diagrammen und Dokumenten), wo Sie
   beide von Hand zusammenführen.
2. Im Vergleich behalten Sie, was beide Seiten hinzugefügt haben, und entfernen jede Konfliktmarke
   (die Zeilen mit `<<<<<<<`, `|||||||` oder `>>>>>>>`). Ein Text, der noch Marken enthält, wird nie
   gespeichert.
3. Ein BPMN-Diagramm wird nicht als Text zusammengeführt: **Diagramme werden nicht zusammengeführt:
   Wählen Sie eine Fassung.** Nehmen Sie eine Seite und zeichnen Sie die Änderung der anderen im
   Prozess-Editor nach. Eine Binärdatei, ein symbolischer Link oder eine Datei über 1 MiB wird
   ebenfalls nicht zusammengeführt.
4. Der Text eines Dokuments (eine `.md`-Datei, etwa eine Arbeitsanweisung) wird nie zusammengeführt,
   auch wenn die beiden Änderungen in verschiedenen Absätzen stehen: Sie nehmen einen der beiden
   ganzen Texte. Der eigene Text des Szenarios ist schon ausgewählt, denn er wurde für den Stand
   geschrieben, den das Szenario plant; für den anderen wählen Sie **Fassung aus main**. Was Sie aus
   dem nicht gewählten Text noch brauchen, schreiben Sie danach in das Dokument.
5. Prüfen Sie die Zeile *Ergebnis geprüft gegen main*: **Keine neuen Fehler**, oder die Fehler, die
   das Ergebnis brächte. Ein Fehler sperrt die Aktualisierung nur, wenn er gegenüber dem Szenario und
   `main` neu ist.
6. **Aktualisieren** schreibt den Merge-Commit. **Abbrechen** lässt das Szenario, wie es war.

Wird die Aktualisierung abgelehnt, sagt der Hinweis, warum:

| Hinweis | Was zu tun ist |
|---|---|
| **Schon aktuell.** | Nichts: Das Szenario enthält `main` schon. |
| **Inzwischen gibt es einen Konflikt mit main.** | Jemand hat inzwischen auf `main` gespeichert: erneut aktualisieren und die Konflikte lösen. |
| **Das Szenario oder main hat sich inzwischen geändert.** | Den Hinweis neu lesen und erneut aktualisieren. |
| **Die Konflikte haben sich geändert.** | **Konflikte neu laden** und erneut entscheiden. |
| *Die Aktualisierung brächte 1 neuen Fehler.* | Der Fehler entsteht erst aus der Kombination; der Hinweis listet ihn. **Dateien im Vergleich bearbeiten** öffnet den Dialog mit den Dateien, auf die die Fehler zeigen, auch Dateien ohne Konflikt: Beheben Sie dort das zusammengeführte Ergebnis. Oder beheben Sie ihn zuerst im Szenario oder auf `main`, dann aktualisieren. |
| **Keine gemeinsame Geschichte mit main.** | Das Szenario lässt sich nicht aus `main` aktualisieren. |

Vorschläge, die auf das Szenario zielen, werden nach der Aktualisierung **veraltet**; aktualisieren
Sie sie auf der Prüfseite
([Einen Vorschlag aktualisieren](review-and-decide.md#einen-vorschlag-aktualisieren-und-konflikte-lösen)).

### Aus einem anderen Szenario aktualisieren

*Aktualisieren aus …* in der Zeile eines Szenarios in der Standliste holt die Änderungen eines anderen
Szenarios herein, etwa wenn ein Werksszenario die neuen Systeme des ERP-Szenarios braucht, bevor eines
von beiden `main` erreicht. Experten und Admins sehen es in jedem Modus. Der Dialog fragt nach der
**Quelle**: `main` oder ein anderes Szenario. **Aktualisieren** arbeitet dann wie die Aktualisierung
aus `main`, mit *Fassung aus scenario/…* statt **Fassung aus main**; ein Fehler sperrt nur, wenn er
gegenüber beiden Szenarien neu ist. Das Quellszenario ändert sich nicht.

## Ein Szenario für main vorschlagen

**Als Vorschlag für main** macht aus dem Szenario einen Änderungsvorschlag für `main`, den ein
Experte prüft und übernimmt wie jeden anderen.

1. Öffnen Sie die Standliste. Die Zeile des Szenarios bietet **Als Vorschlag für main** neben
   **Archivieren**.
2. Der Dialog fragt nach einem **Titel**, vorbelegt mit *Szenario soll-2027*, und einer
   **Beschreibung** für die Prüfung.
3. Lesen Sie die Zeile darunter, etwa *12 Änderungen aus scenario/soll-2027, Commit 8c1d2e4. Das
   Szenario bleibt.* Die Zahl ist die des Chips.
4. Zielen Vorschläge auf das Szenario, sagt ein Hinweis es: Sie sind nicht enthalten. Übernehmen oder
   lehnen Sie sie zuerst ab, wenn ihre Änderungen in den Vorschlag gehören.
5. **Vorschlag anlegen**. Die Prüfseite des neuen Vorschlags öffnet sich.

**Vorschlag anlegen** ist gesperrt, mit dem Grund daneben, wenn das Szenario schon einen offenen
Vorschlag für `main` hat (einer je Szenario hält die Prüfung an einem Ort) oder wenn es gegenüber
seinem Abzweig nichts ändert. Ändert sich das Szenario, nachdem der Dialog geöffnet wurde, entsteht
nichts; der Dialog lädt Zahl und Commit neu, und Sie legen erneut an.

### In der Prüfung

Der Vorschlag hat die **Herkunft** **Szenario**, und sein Kopf sagt *aus scenario/soll-2027*.
Prüfen Sie ihn wie in [Prüfen und entscheiden](review-and-decide.md): Der Vergleich zählt vom Abzweig
des Szenarios, zeigt also die Änderungen des Szenarios, nicht die neueren von `main`. Beim Anlegen
wird nichts geprüft; die Prüfung zeigt die Befunde gegenüber `main`, und die Übernahme lehnt neue
Fehler ab.

### Eine Kopie, keine Verknüpfung

Nach **Vorschlag anlegen** gehen Vorschlag und Szenario getrennte Wege:

- Korrekturen nach einer Rückfrage kommen auf den Vorschlag
  ([Einen Vorschlag selbst ändern](review-and-decide.md#einen-vorschlag-selbst-ändern)); sie
  erreichen das Szenario nicht.
- Spätere Arbeit im Szenario bleibt dort, bis Sie den Vorschlag nachziehen oder erneut vorschlagen,
  sobald dieser Vorschlag übernommen oder abgelehnt ist.

Unter dem Hinweis des Szenarios sehen alle Lesenden, dass ein Vorschlag für `main` offen ist, mit
**Vorschlag öffnen**.

**Vorschlag nachziehen**: Hat das Szenario Änderungen, die dem Vorschlag fehlen, lesen Experten und
Admins im Modus **Expert** **Das Szenario hat Änderungen, die der Vorschlag noch nicht enthält.** mit
diesem Knopf. Er setzt den Vorschlag auf den neuesten Stand des Szenarios, als wären die neuen Commits
des Szenarios hinzugefügt worden. Das geht nur, solange der Vorschlag keine eigenen Commits hat; sonst
sagt der Hinweis, dass er sich nicht nachziehen lässt, und Sie fügen die spätere Arbeit von Hand
hinzu oder schlagen später erneut vor.

## Nach der Übernahme

Die Übernahme schreibt einen Merge-Commit auf `main`, und die Ansichten von `main` zeigen die
Änderungen des Szenarios sofort. Das Szenario bleibt, wie es war:

1. Unter seinem Hinweis sagt nun eine Notiz, dass es nach `main` übernommen wurde, mit der Nummer
   des Vorschlags. Experten und Admins finden dort auch **Archivieren**.
2. `main` hat nun Commits, die dem Szenario fehlen (die Übernahme, die Korrekturen am Vorschlag,
   was `main` inzwischen gewonnen hat), also erscheint der Hinweis wieder. **Aus main
   aktualisieren** holt sie herein; danach zählt der Chip nur, was das Szenario nach dem Anlegen des
   Vorschlags geändert hat.
3. Dann entscheiden Sie: *fertig*, archivieren Sie es direkt aus der Notiz; oder *nächste Stufe*,
   arbeiten Sie weiter und schlagen Sie den nächsten Teil vor, wenn er fertig ist.

Ein abgelehnter oder zurückgezogener Vorschlag lässt das Szenario unberührt: Ändern Sie es und
schlagen Sie es erneut vor.

## Ein Szenario archivieren

Archivieren Sie ein Szenario, wenn es fertig ist oder nicht mehr gebraucht wird.

1. Wählen Sie **Archivieren** in der Zeile des Szenarios in der Standliste oder in der Notiz nach
   seiner Übernahme.
2. Der Dialog **Szenario archivieren?** sagt, dass das Szenario später nur lesbar geöffnet oder unter
   seinem ursprünglichen Namen wiederhergestellt werden kann, wenn dieser frei ist. **Archivieren**
   bestätigt.
3. Zielen Vorschläge auf das Szenario, listet der Dialog sie auf, und **Archivieren** ist gesperrt.
   Übernehmen, lehnen Sie sie ab oder ziehen Sie sie zuerst zurück.

Ein Vorschlag *aus* dem Szenario für `main` hindert das Archivieren nicht. Archivieren löscht nichts:
Die Commits des Szenarios und die daraus angelegten Snapshots bleiben, und sein Name ist wieder frei.
Auch die Wissensquelle eines Systems, das es nur in diesem Szenario gibt, bleibt. Sie steht dann aber unter **Zu erledigen** als Quelle ohne System
([Prüfen und entscheiden](review-and-decide.md#finden-was-auf-sie-wartet)). Ein archiviertes Szenario verschwindet auch aus der Push-Spiegelung und aus Git-Klonen
([Push-Spiegelung](../operate/git-and-mirror.md#push-spiegelung)).

### Ein archiviertes Szenario öffnen oder wiederherstellen

Experten und Admins finden *Archiviert · n*, zusammengeklappt, in der Gruppe **Szenarien** der
Standliste. Jeder Eintrag nennt den ursprünglichen Namen und das Archivierungsdatum; ein altes Archiv
ohne Datum sagt **Archivierungsdatum unbekannt**. Wer denselben Stand zweimal archiviert, behält zwei
Einträge.

- Wählen Sie einen Eintrag, um ihn nur lesbar auf derselben Seite zu öffnen. Ein Link darauf öffnet
  ihn für alle, die das Modell lesen dürfen.
- **Wiederherstellen** legt `scenario/<name>` auf diesem Stand wieder an und öffnet es; der
  Archiveintrag bleibt. Ist der Name belegt, wird das Wiederherstellen abgelehnt: Archivieren Sie
  zuerst das aktive Szenario, wenn Sie es ersetzen wollen. Ein Wiederherstellen überschreibt nie ein
  Szenario und nimmt nie einen anderen Namen.

Betrachter und Key-User sehen das Archiv nicht. Ein Link auf ein Szenario, das es nicht mehr gibt,
sagt das und bietet **Zu main wechseln**.

## Wer was darf

| Aktion | Betrachter | Key-User | Experte, Admin |
|---|:-:|:-:|:-:|
| Szenarien und Snapshots öffnen, Änderungen zeigen, vergleichen | ✓ | ✓ | ✓ |
| In einem Szenario Änderungen vorschlagen | | Eigene Abteilung | ✓ |
| Direkt in einem Szenario speichern | | Nur den Status eines Prozesses und Dokumente mit **Speichern und freigeben**, eigene Abteilung | ✓ |
| Ein Szenario oder einen Snapshot anlegen, ein Szenario archivieren oder wiederherstellen | | | ✓ |
| Aus `main` aktualisieren | | | ✓ (im Modus **Expert**) |
| Aus einem anderen Szenario aktualisieren | | | ✓ |
| Für `main` vorschlagen, diesen Vorschlag prüfen und übernehmen | | | ✓ |

Der Server setzt diese Regeln durch, was auch immer der Ansichtsmodus zeigt. MCP-Clients und der
KI-Assistent legen nie ein Szenario an oder archivieren es, aktualisieren es nicht und schlagen es
nicht für `main` vor; ein Änderungsvorschlag über MCP darf trotzdem wie jeder andere auf ein Szenario
zielen.

## Wie es weitergeht

- [Prüfen und entscheiden](review-and-decide.md): den Vorschlag prüfen, zu dem ein Szenario wird.
- [Die Unternehmensarchitektur lesen](read-the-architecture.md#den-plan-oder-einen-früheren-stand-ansehen):
  wie alle anderen Szenarien und Snapshots sehen.
