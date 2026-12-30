# Werkzeuge für Experten: Editor, Git, VS Code, Kommandozeile und MCP

<p class="lead">Die Werkzeuge der Experten, die die Dateien des Arbeitsbereichs selbst schreiben: der Web-Editor, Git, die VS-Code-Erweiterung, die Kommandozeile in der CI und MCP-Clients.</p>

Für Experten und Admins, die die Dateien des Arbeitsbereichs selbst schreiben. Key-User ändern
ihre Abteilung mit den Formularen unter „Mein Bereich“
([Key-User-Leitfaden](../use/keep-your-department-current.md)); Experten haben fünf weitere
Werkzeuge, und diese Seite zeigt jedes davon:

| Werkzeug | Wo es läuft | Was es ändert |
|---|---|---|
| [Der Web-Editor](#1-der-web-editor) | In der App, im Browser | Speichert auf `main`, ein Szenario oder einen Vorschlag, oder speichert als neuen Vorschlag |
| [Git](#2-git-klonen-und-pushen) | Auf Ihrem Rechner, gegen das Repository der App | Pusht auf `main`, ein Szenario oder einen Vorschlag |
| [VS Code](#3-vs-code) | Auf Ihrem Rechner, auf einem Klon | Von selbst nichts: Sie committen und pushen mit Git |
| [Die Kommandozeile](#4-die-kommandozeile-in-der-ci) | Auf Ihrem Rechner oder in einer CI-Pipeline | Nur lokale Dateien: Sie prüft, kompiliert, vergleicht und exportiert; `init` und `import --apply` schreiben in einen lokalen Ordner |
| [MCP-Clients](#5-mcp-clients) | Ein KI-Assistent, gegen die App oder einen lokalen Ordner | Nichts direkt: Änderungen werden zu Vorschlägen |

Gleich mit welchem Werkzeug: Eine Änderung erreicht das Unternehmens-Repository über dieselben
Prüfungen. Ein Speichern oder Push auf `main` oder ein Szenario wird abgelehnt, wenn er neue Fehler
bringt (Fehler, die vorher schon da waren, blockieren nie; ein Vorschlag wird bei der Übernahme
geprüft), er ist auf die Dateien beschränkt, die Ihre Rolle ändern darf, und er wird mit seiner
Herkunft im Protokoll festgehalten. Die Sprache und ihre Konstrukte stehen in
[Die Sprache .c4v](language.md) und in der
[Sprachspezifikation](../../reference/language-specification.md), die Befunde in
[Diagnosen](../reference/diagnostics.md), der Aufbau der Dateien in
[Konzepte](concepts.md).

Beschriftungen in `„…“` sind so wiedergegeben, wie die deutsche Oberfläche sie zeigt. Die Sprache
wechseln Sie oben rechts (DE / EN).

## Bevor Sie beginnen

- **Ihre Rolle.** Speichern im Editor sowie Klonen und Pushen mit Git brauchen die Rolle `expert`
  oder `admin`. Betrachter und Key-User öffnen den Editor nur lesend und erhalten keinen
  Git-Zugang; MCP funktioniert für jede Rolle, im Rahmen ihrer Rechte.
- **Modus Expert.** Öffnen Sie oben rechts den „Ansichtsmodus“ und wählen Sie „Expert“: Nur der
  Modus Expert zeigt die Einstiege in den Editor, die Elementschlüssel und die Dateien.
- **Ein API-Token für Git und für MCP mit Token-Anmeldung.** Auf Installationen mit
  eingeschalteter MCP-Anmeldung über OAuth braucht ein OAuth-fähiger Client kein API-Token:
  Tragen Sie seine MCP-Adresse ein und bestätigen Sie die Zustimmungsseite. Der Dialog nach dem
  Anlegen eines Tokens zeigt diese Möglichkeit nur, solange sie eingeschaltet ist. Andere
  MCP-Clients und Git verwenden ein API-Token. Öffnen Sie das Kontomenü (Ihre Initialen, oben
  rechts) → „API-Tokens“ → „Token anlegen“, geben Sie ihm einen Namen, der sagt, wofür es ist
  (`Laptop git`, `Claude Code`, `CI pipeline`), eine Gültigkeit („Gültig“, 1 bis 365 Tage) und
  nur die Berechtigungen, die es braucht:

  | Berechtigung | Erlaubt dem Token |
  |---|---|
  | „Lesen“ | Das Modell, die Befunde, die Vorschläge, die Dokumente und die [für eine KI freigegebenen Wissensquellen](#wissen-zu-den-systemen) über MCP lesen; `git clone` und `git fetch` |
  | „Vorschlagen“ | Vorschläge über MCP anlegen und ergänzen (`propose_change`); Zweige `proposal/*` pushen; Vorschläge über die [API](../operate/running.md#api-tokens) kommentieren und zurückziehen |
  | „Ändern“ | Auf `main` und auf Szenarien pushen; über die API auch dort speichern, Szenarien und Snapshots anlegen und Vorschläge übernehmen oder ablehnen, soweit Ihre Rolle es darf (über MCP bleiben Änderungen Vorschläge) |

  „Token angelegt“ zeigt das Token ein einziges Mal, mit den Zeilen zum Einfügen für Git und für
  MCP-Clients. C4visual behält nur einen Hash: Ein verlorenes Token wird widerrufen und ersetzt.
  Ein Token darf nie mehr als Ihre Rolle und funktioniert nicht mehr, sobald es abläuft oder
  widerrufen wird ([API-Tokens](../operate/running.md#api-tokens)).
- **Zwei Schlüssel, nicht zu verwechseln.** Ihr **C4visual-API-Token** (`c4v_…`, oben) gehört
  Ihnen: Sie legen es unter „API-Tokens“ an, und es meldet Ihre Git- und MCP-Clients bei C4visual
  an. Der **Anbieterschlüssel** (`sk-ant-…`, von Anthropic) gehört dem Admin: Er ist auf dem
  Server gesetzt und wird nur von den eingebauten KI-Funktionen verwendet: dem Interview-Assistenten,
  der Bewertung eines Wertstroms mit ihren Vorschlagsentwürfen und den Entwürfen von Dokumenten und Testfällen
  ([KI-Assistent](../operate/ai-assistant.md#einrichten)). Sie brauchen ihn nie, und kein Token
  und kein Client von Ihnen sieht ihn. Die KI eines MCP-Clients verwendet keinen von beiden: Sie
  läuft bei Ihrem eigenen KI-Anbieter oder in Ihrem eigenen Abonnement
  ([MCP-Clients](#welche-ki-ein-mcp-client-verwendet)).

## 1. Der Web-Editor

Der Editor zeigt die Dateien des Arbeitsbereichs im Stand, den Sie offen haben (`main`, ein
Szenario, ein Vorschlag oder ein Snapshot), mit derselben Sprachunterstützung wie VS Code, und
speichert Ihre Änderungen als einen Commit.

### Eine Datei öffnen

- „Editor“ in der Navigation, oder Strg+K und „Editor öffnen“.
- „Im Editor öffnen“ in den Details eines Elements, bei den Dateien eines Vorschlags und an jedem
  `file:line` einer Befundliste öffnet die Datei an dieser Zeile.
- Im Editor öffnet Strg+P (⌘ P auf dem Mac) „Datei öffnen“: Tippen Sie einen Teil eines Pfads oder
  eines Namens. Die Befehlspalette (Strg+K) führt „Datei öffnen“ dort ebenfalls.

Der Dateibaum links markiert ungespeicherte Dateien mit ● und Dateien mit Befunden mit F, W oder H
(Fehler, Warnung, Hinweis). Dateien, die nicht zum Modell gehören (außerhalb von `catalog/` und
`departments/<id>/`), sind als „ignoriert“ markiert.

Die Statuszeile unter dem Editor beginnt mit den Befunden der geöffneten Datei,
„1 Fehler · 1 Warnung · 2 Hinweise“. ↑ und ↓ daneben, oder **Umschalt+F8** und **F8**, springen
zum vorigen und zum nächsten Befund und zeigen seine Meldung; nach dem letzten der geöffneten
Datei geht es in der nächsten Datei mit Befunden weiter. Eine Zeile mit einem Fehler hat eine rote
Marke neben ihrer Zeilennummer.

### Vollbild

„Vollbild“ (der erste Knopf über dem Editor) oder **Umschalt+Alt+V** (Shift+Alt+V; auf dem Mac
Umschalt+Wahl+V) blendet die Navigation und die obere Leiste aus. Ein schmaler Kopf behält die
geöffnete Datei, die Zahl der ungespeicherten Dateien, die Befunde der Arbeitskopie (F, W, H) und
„Speichern“; Dateibaum, Editor, eine große Vorschau (640 px breit auf einem breiten Bildschirm) und
„Diagnosen“ füllen das Fenster. **Esc** oder „Vollbild verlassen (Esc)“ verlässt es; solange die
Vervollständigungsliste, die Suche, ein Umbenennen-Feld oder ein Dialog offen ist, schließt Esc
zuerst diese. Die Adresse behält das Vollbild (`?full=1`), sodass ein Neuladen oder ein Lesezeichen
den Editor im Vollbild öffnet. F11 bleibt das eigene Vollbild des Browsers.

### Bausteine und Elemente

Zwischen Dateibaum und Editor hilft ein Bereich mit den Reitern „Bausteine“ und „Elemente“ beim
Schreiben, ohne dass Sie sich die Syntax merken müssen. Auf einem schmaleren Bildschirm beginnt er
als schmale Leiste mit zwei Knöpfen, „Bausteine öffnen“ und „Elemente suchen“; ist er dort
geöffnet, wandert der Dateibaum hinter „Dateien“ über dem Editor. „Bausteine einklappen“ oben
rechts im Bereich klappt ihn wieder ein. Ihr Browser merkt sich, ob er offen ist. Der Bereich ist
da, solange Sie bearbeiten dürfen; das Vollbild hat keinen.

- **„Bausteine“** listet die Deklarationen in sieben Gruppen: Systeme,
  Schnittstellen, Prozesse, Stammdaten, Kennzahlen und Berichte, Datenquellen, Organisation. Seine
  erste Zeile sagt, wo der Cursor steht (die oberste Ebene einer Katalogdatei, der Block
  `department controlling`), und nur, was dort stehen darf, ist aufgeführt; eine Gruppe, deren
  Deklarationen anderswo hingehören, sagt, wohin
  („Prozesse selbst stehen in einer Abteilungsdatei.“). Zeigen Sie auf einen Baustein, um seine
  Vorlage zu sehen; ein Klick oder Enter fügt ihn am Cursor in einer eigenen Zeile ein, und Tab
  springt durch seine Platzhalter. Die Vervollständigung (Strg+Leertaste) bietet dieselben
  Vorlagen an derselben Stelle an.
- **„Elemente“** durchsucht die Elemente der Arbeitskopie nach Name, ID oder Pfad. Steht
  der Cursor an einem Verweis (`by`, `from`, `system`, `carries`, …), kommt zuerst, was dort passt
  („Felder · passen hier“); ein Klick oder Enter fügt die ID oder den Pfad am Cursor ein.

| Taste | Bewirkt |
|---|---|
| Strg+K | die Befehlspalette, auch im Editor |
| Strg+P | „Datei öffnen“ |
| Strg+S | „Speichern“ |
| Umschalt+Alt+V | Vollbild ein oder aus |
| Esc | Vollbild verlassen (wenn sonst nichts offen ist) |
| F8, Umschalt+F8 | der nächste oder vorige Befund |
| F1 | die Befehlsliste des Editors |
| Strg+M | Tab rückt ein oder verlässt den Editor (unten) |

Auf dem Mac tritt ⌘ bei Strg+K, Strg+P und Strg+S an die Stelle von Strg.

### Tastaturfokus und Grenzen

Monaco verwendet Tab zum Einrücken. **Strg+M unter Windows/Linux** oder **Control+Umschalt+M unter
macOS** schaltet um zwischen Einrücken und dem Verlassen des Editors mit Tab/Umschalt+Tab. Es ist
nicht Befehl+M. Der Hinweis unter dem Editor beschreibt auch seine tatsächliche Texteingabe; er
gilt für beide Seiten von Vergleichen, auch für nur lesbare Prüf- und Konfliktansichten. F1
führt den Befehl als **Toggle Tab Key Moves Focus**. Erneutes Umschalten stellt das Einrücken
wieder her.

Der BPMN-Modeler verwendet seine vorhandenen Standard-Tastaturmodule. Tab erreicht die Knöpfe der
Elemente; das Aktivieren eines bereits ausgewählten Elements setzt den Fokus auf die benannte
Zeichenfläche für die unterstützten Tastenkürzel, und Tab verlässt sie. Verknüpfen von Aufgaben
und Speichern sind über die Tastatur möglich. **Den ganzen Prozess über Palette und Kontextmenü zu
zeichnen und anzuordnen, braucht weiterhin ein Zeigegerät**; es gibt kein Popup zum Anlegen oder
Anhängen ohne Zeigegerät. Dass die Zeichenfläche benannt ist, ersetzt keine fehlenden
Zeichenfunktionen. Siehe die [Erklärung zur Barrierefreiheit](../operate/accessibility.md).

### Schreiben

Der Editor prüft die Dateien, während Sie tippen, bevor Sie speichern:

- **Farben nach Rolle:** Deklarationsschlüsselwörter (`system`, `measure`, `table`) sind blau, die
  Wörter der Angaben (`protocol`, `from`, `maps`) und Operatoren grau, Werte, Zeichenketten und
  Zahlen violett, die ID, die eine Deklaration vergibt, halbfett und Kommentare kursiv. Ein Verweis
  nimmt den Farbton dessen an, was er nennt: Petrol für Systeme, die Organisation und Prozesse,
  Rosa für Daten, Felder, Kennzahlen und Berichte, Indigo für Schemas, Tabellen und Spalten. Ein
  Verweis, der sich nicht auflöst, bleibt schlicht, mit der Unterstreichung seines Befunds. Die
  VS-Code-Erweiterung gibt dieselben Rollen an Ihr Farbschema weiter.
- **Befunde** sind unterstrichen, mit demselben Code und derselben Meldung wie auf dem Server und
  in der Kommandozeile.
- **Vervollständigung** (Strg+Leertaste) bietet Schlüsselwörter, Verweise, die Werte an einer
  Wertposition (die festen, etwa die `category` eines Prozesses, der `type` eines Felds, die
  `aggregation` einer Kennzahl, der `dialect` eines Schemas, die `kind` einer Tabelle oder die
  `history` einer Spalte, und die bekannten an der `category` eines Systems, am `protocol` und am
  `format` einer Schnittstelle) und die Bausteine, die dort passen, als Snippets an, jeder neben
  dem gleichnamigen Schlüsselwort benannt („Kennzahl aus Daten“); nach `local` die vier lokalen
  Deklarationen. Nach `->` im Pfad einer Kennzahl oder einer Spalte bietet sie die Felder des
  Objekts an, auf das das vorige Feld verweist; bei `loadsFrom` die Tabellen, beim `references`
  einer Spalte die Spalten.
- **Hover** zeigt Art, Schlüssel, Eigentümer und Datei eines Elements; bei einer Kennzahl auch ihre
  Definition, Einheit und Aggregation, bei einem Bericht sein Werkzeug und seine Kennzahlen, bei
  einem Feld seinen Typ, ob es ein Schlüsselfeld ist, worauf es verweist und das führende System
  seiner Gruppe (bei Bewegungsdaten: wo ihre Datensätze entstehen); bei einem Schema, einer Tabelle
  oder einer Spalte den physischen Namen (`ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR`), bei einem Schema
  sein System und seinen SQL-Dialekt, bei einer Tabelle, was sie hält, die Tabellen, aus denen sie
  lädt, und ihr dbt-Modell, bei einer Spalte, ob sie eine Schlüssel- oder Surrogatspalte ist, ihren
  Datentyp, das Feld, das sie abbildet, mit dessen Beschreibung, die Spalte, auf die sie verweist,
  und ihre Rolle in der Historisierung.
- **F12** springt zu einer Deklaration, auch in einer anderen Datei, zu jedem Schritt des Pfads
  einer Kennzahl oder einer Spalte und zu jedem Teil von `loadsFrom erp_dbo.rechnungskopf` (dem
  Schema, der Tabelle); **Umschalt+F12** listet die Verweise.
- **Hervorhebungen:** Steht der Cursor auf einem Bezeichner, markiert der Editor seine anderen
  Verwendungen in der Datei. In einem Punktpfad zählt jeder Teil für sich: `erp` in `erp.vertrieb`
  markiert das System `erp`, nicht das Modul.
- **Strg+Umschalt+O** listet die Deklarationen der Datei, verschachtelt wie geschrieben; Tippen
  filtert, Enter springt.
- **F2** benennt einen Bezeichner in jeder Datei um, die ihn verwendet. Das Umbenennen ist ein
  Refactoring: Das Speichern hält es fest, sodass das Element seinen Verlauf, seine Kommentare und
  seinen Prüfstand unter dem neuen Schlüssel behält. Ein Umbenennen, das etwas zerstören würde, wird
  mit Grund abgelehnt (ein schon vergebener Bezeichner, eine BPMN-ID, eine Abteilungs-ID, die ihr
  Ordnername ist).
- **Schnellkorrekturen** (die Glühbirne, Strg+.): An einem lokalen Element verschiebt
  „einkauf.liste in den Katalog übernehmen“ es in die Katalogdatei seiner Art; sieht es aus wie ein
  Katalogelement, lässt „einkauf.liste dem vorhandenen Element dms zuordnen“ seine Verweise dorthin
  zeigen und entfernt es. Beides sind die Aktionen der Prüfung, ausgeführt in Ihrer Arbeitskopie
  und mit ihr gespeichert. Ein Verweis mit einem Tippfehler bietet seinen Vorschlag an
  („Durch dms ersetzen“). Eine Korrektur ändert nur die Zeilen, die sie braucht; eine, die die
  Prüfung ablehnen würde (ein schon vergebener Bezeichner, eine Abhängigkeit von einem anderen
  lokalen Element), wird nicht angeboten.
- **Einen Prozess löschen** (die Glühbirne in der ersten Zeile eines Prozesses, oder dort
  Strg+.): „Prozess o2c löschen (mit den Verweisen der eigenen Abteilung und dem Diagramm)“
  entfernt den Prozess mit seinen Schritten, Lanes und Kommentaren, nimmt ihn aus den `triggers`
  und `notTriggers` der anderen Prozesse seiner Abteilung und aus den `calls` ihrer Schritte (die
  Schritte bleiben) und löscht die `.bpmn`-Datei, die er nennt, wenn kein anderer Prozess sie nennt. Die Verweise einer anderen Abteilung bleiben; die
  Diagnosen zeigen sie dann als neue Fehler, und das Speichern wird abgelehnt, bis sie weg sind.
  **Weitere Aktionen** (⋯) › **Prozess löschen** auf der Seite des Prozesses tut dasselbe als geführte
  Änderung.
- **Einen Prozess archivieren**, statt ihn zu löschen: Schreiben Sie `lifecycle "end_of_life"` in
  seine `properties` ([Die Sprache .c4v](language.md#prozesse-und-bpmn)); entfernen Sie den
  Eintrag, ist er wiederhergestellt. **Weitere Aktionen** (⋯) › **Prozess archivieren** und **Prozess
  wiederherstellen** auf der Seite des Prozesses schreiben dasselbe als geführte Änderung.
  Ein Prozess, der ihn noch in `triggers` oder im `calls` eines Schritts nennt, bekommt eine Warnung.
- **F1** listet die Befehle des Editors mit ihren Tasten. **Strg+/** (auf einer deutschen Tastatur
  **Strg+#**) kommentiert eine Zeile aus und wieder ein, **Umschalt+Alt+0** faltet jeden Block und
  **Umschalt+Alt+J** entfaltet sie. Strg+K ist auch hier die Befehlspalette der App, deshalb hat der
  Editor keine Tastenkombinationen mit Strg+K.

Die Zeile unter den Reitern nennt die Deklaration, in der der Cursor steht (`system erp`).

### Vorschau und Befunde

- **„Vorschau“** neben dem Editor zeichnet die Ansicht der Deklaration am Cursor: den Kontext eines
  Systems, einen Prozessablauf, eine Stammdatenkarte, eine Fähigkeitenlandkarte; bei einem Feld die
  Stammdatenkarte seines Objekts, bei einer Kennzahl die Daten, aus denen sie berechnet wird (eine
  Kennzahl ohne Daten oder mit einer Formel: ihre Abteilung), bei einem Bericht den Kontext des
  Systems, auf dem er läuft, bei einem Schema, einer Tabelle oder einer Spalte den Kontext des
  Systems, zu dem ihr Schema gehört. Sie folgt dem Cursor und jeder Bearbeitung, auch der
  ungespeicherten. „Anheften“ behält die Ansicht, während Sie weitergehen.
- **„Diagnosen“** darunter vergleicht die Arbeitskopie mit dem Commit, den Sie geladen haben:
  „Änderungen“ listet die neuen und die behobenen Befunde, „Alle“ jeden Befund. Ein `file:line`
  öffnet die Stelle. Der Name eines Befunds öffnet, was er heißt, warum er wichtig ist und wie Sie ihn beheben.

### Neue, umbenannte und gelöschte Dateien

„Neue Datei“ über dem Baum fragt nach einem „Pfad“: `c4visual.json`, eine `.c4v`-Datei unter
`catalog/`, eine `.c4v`- oder `.bpmn`-Datei unter `departments/<id>/` oder der Text eines Dokuments,
eine `.md`-Datei unter einem der beiden Ordner
([Dokumente](../../reference/language-specification.md#documents-spec-16)). Der Text eines Dokuments
öffnet sich als einfacher Text. Die Schreibseite der App (**Bearbeiten** auf der Seite eines Dokuments) schreibt Markdown in einer
einzigen Form: Das erste Speichern dort kann die Form eines von Hand geschriebenen Textes ändern, etwa Aufzählungszeichen und Leerzeilen. Was die
Leser sehen, bleibt gleich.

Die Aktionen einer Datei im Baum bieten „Umbenennen oder verschieben“ (F2 im Baum) und „Löschen“
(Entf). Ein Ordner funktioniert genauso: F2 oder Entf auf seiner Zeile, oder „Dateiaktionen“,
während die Zeile des Ordners den Fokus hat, benennt jede Datei darin auf einmal um, verschiebt oder
löscht sie; das Löschen fragt einmal nach und listet die Dateien. All das wird mit dem nächsten
Speichern geschrieben; bis dahin holt „Verwerfen“ alles zurück. Es verwirft jede ungespeicherte
Änderung im Editor und fragt deshalb zuerst „Änderungen verwerfen?“; „Weiter bearbeiten“ behält sie.

### Speichern oder als Vorschlag speichern

1. „Speichern“ oder Strg+S öffnet „Änderungen speichern“. Der Dialog listet die „Dateien“, die
   „Änderungen am Modell“ (neue, geänderte und entfernte Elemente), die Befunde, die neu oder
   behoben sind, und das Urteil: „Keine neuen Fehler“, oder den ersten neuen Fehler, der das
   Speichern sperrt.
2. Fügen Sie eine „Beschreibung der Änderung (optional)“ hinzu: Sie wird zur Commit-Nachricht.
3. Wählen Sie:
   - **„Speichern“** committet auf den Stand, den Sie offen haben, `main` oder ein Szenario. Auf
     einem Vorschlag fügt es diesem Vorschlag einen Commit hinzu.
   - **„Als Vorschlag speichern“** lässt `main` oder das Szenario unverändert und öffnet einen
     Vorschlag mit Ihren Änderungen zur Prüfung; seine Prüfseite öffnet sich. Die Beschreibung, in
     einer Zeile und auf 120 Zeichen gekürzt, ist der Titel des Vorschlags (ohne sie nennt der Titel
     die geänderten Dateien). Nehmen Sie das für eine Änderung, die sich jemand anders ansehen soll
     ([Prüfleitfaden](../use/review-and-decide.md)).

### Wenn sich der Stand inzwischen bewegt hat

Hat jemand anders auf denselben Stand gespeichert, während Sie gearbeitet haben, wird das Speichern
zurückgehalten, und „main wurde inzwischen geändert“ öffnet sich (mit dem Namen des Stands anstelle
von `main`). Jede Ihrer Änderungen bleibt erhalten. Wählen Sie für jede auf beiden Seiten geänderte
Datei „Meine Fassung“, die andere Fassung („Fassung aus main“) oder „Im Vergleich bearbeiten“;
Diagramme (`.bpmn`) und die Texte von Dokumenten (`.md`) werden nicht zusammengeführt, wählen Sie
eine der beiden ganzen Fassungen. „Aktualisieren“ setzt Ihre Arbeit auf den neuen Commit, und die
Befunde werden neu berechnet; danach speichern Sie.

### Entwürfe und nur lesbare Stände

- **Entwürfe:** Ungespeicherte Änderungen bleiben in diesem Browser, wenn Sie den Editor verlassen,
  und kommen mit „Entwurf wiederhergestellt.“ zurück, wenn Sie den Editor desselben Stands wieder
  öffnen. Sie sind weg, wenn Sie sich abmelden. Hat sich der Stand weiterbewegt, seit der Entwurf
  geschrieben wurde, öffnet der Editor den Entwurf auf seinem eigenen Commit mit
  „main wurde inzwischen geändert“ (oben), was Ihre Arbeit auf den aktuellen Commit des Stands
  setzt. Der Browser behält einen Entwurf je Stand: Schreibt ein anderer Tab desselben Stands
  seinen eigenen, sagt der Editor „Entwurf in einem anderen Tab ersetzt.“; Ihre nächste Änderung
  oder „Hier behalten“ macht die Arbeit dieses Tabs wieder zum Entwurf.
- **Nur lesbar:** Ein Snapshot oder ein einzelner Commit wird nie bearbeitet: „Zu main wechseln“
  oder wählen Sie ein Szenario in der Standauswahl. Betrachter und Key-User lesen nur; Key-User
  schlagen stattdessen mit „Änderung vorschlagen“ unter „Mein Bereich“ vor.

### Eine lesbare Vorschau und Dateivergleiche

Die laufende „Vorschau“ nutzt die freie Höhe des Bereichs. Ihre Legende beginnt eingeklappt; wählen
Sie „Legende anzeigen“, wenn Sie sie brauchen. Zoom-Knöpfe sind vorhanden. „Vorschau groß öffnen“
zeigt dieselbe aktuelle, ungespeicherte Arbeitskopie in einem größeren Dialog; es speichert nicht
und navigiert nicht weg. Esc schließt ihn und kehrt zu dem Element zurück, das ihn geöffnet hat. Ein
einfaches Mausrad blättert die Seite; Strg/⌘ mit Mausrad, Zwei-Finger-Zoom und die Zoom-Knöpfe
ändern den Zoom des Diagramms.

Öffnet ein Aktualisieren einen Editorvergleich nebeneinander, ist die kleine Vorschau verborgen,
bis Sie den Vergleich schließen. Auch die Aktualisierung eines Vorschlags mit Konflikten verwendet
einen breiteren Dialog und höhere Bereiche. Elementdetails und die Angaben der Vorschau zeigen
ihren gepflegten „Link“; nur absolute HTTP/HTTPS-Links sind anklickbar. Eine neue `.bpmn`-Datei
beginnt mit derselben Vorlage aus Pool und Startereignis wie im Prozess-Editor. Die Seite
„Prozesse“ bietet außerdem „Neuer Prozess“ in jeder Abteilung, die Sie bearbeiten dürfen, auch in
einer leeren, mit demselben Formular und denselben Regeln für Vorschlag und Speichern wie
„Mein Bereich“.


## 2. Git: klonen und pushen

Das Unternehmens-Repository liegt in C4visual. Experten und Admins klonen es, ändern es mit einem
beliebigen Editor und pushen über HTTPS zurück; die App zeigt eine gepushte Änderung sofort. Git
sieht die Zweige `main`, `scenario/*` und `proposal/*` und die Tags `snapshot/*`.

### Klonen

Legen Sie ein Token mit „Lesen“ an, dazu „Ändern“ oder „Vorschlagen“, wenn Sie pushen werden
(oben). Dann:

```sh
git clone https://c4visual.example.com/git/c4visual.git
```

Verwenden Sie die Adresse Ihrer C4visual-Installation. Git fragt nach einem Benutzernamen
(beliebig) und einem Passwort (dem Token). Lassen Sie es von der Anmeldeverwaltung von Git
aufbewahren (Git Credential Manager unter Windows, `osxkeychain` unter macOS, `libsecret` oder
`store` unter Linux), statt das Token in die URL zu schreiben, wo es in der `.git/config` des Klons
landen würde. Läuft das Token ab, legen Sie ein neues an; Git fragt dann erneut.

### Auf main oder ein Szenario pushen

Mit einem Token, das „Ändern“ hat:

```sh
git push origin main
git push origin HEAD:scenario/erp-2027
```

C4visual prüft jeden Push, bevor es einen Zweig bewegt, und lehnt ihn als Ganzes ab, mit Zweig und
Regel, wenn ein Zweig gegen eine Regel verstößt:

- Nur `main`, `scenario/<name>` und `proposal/<name>` nehmen Pushes an. Tags (Snapshots entstehen in
  der App) und andere Zweige werden abgelehnt.
- `main` und Szenarien bewegen sich nur vorwärts: kein Force-Push, kein Löschen. Ein neues Szenario
  muss von `main` ausgehen.
- Nur Dateien des Arbeitsbereichs: `c4visual.json`, `catalog/**/*.c4v`, `catalog/**/*.md` und
  `departments/<id>/**`, als gewöhnliche UTF-8-Dateien (keine symbolischen Links oder Submodule),
  innerhalb der Upload-Grenzen, die Ihr Admin gesetzt hat; der Text eines Dokuments (`.md`) höchstens
  1 MiB.
- Nur Namen, die jede Kollegin und jeder Kollege auschecken kann. Eine Datei oder ein Ordner, die
  Sie hinzufügen oder ändern, darf kein Windows-Gerätename sein (`con`, `prn`, `aux`, `nul`,
  `com1`–`com9`, `lpt1`–`lpt9`, auch mit einer Endung wie `aux.c4v`), darf `< > " | ? *` nicht
  enthalten, nicht auf einen Punkt oder ein Leerzeichen enden, nicht länger als 255 Bytes (UTF-8)
  sein und sich von einem anderen Pfad nicht nur in Groß- und Kleinschreibung unterscheiden. Unter
  Linux und macOS lässt Git Sie solche Namen committen; unter Windows schlägt `git clone` dann mit
  `error: invalid path` fehl, und einen Namen über 255 Bytes legt kein Dateisystem an. Der Push wird
  mit der Regel `unsafe-path` und dem Pfad abgelehnt. Eine solche Datei zu löschen oder
  wegzuverschieben ist immer erlaubt. Auch die Übernahme eines Vorschlags oder eine Aktualisierung
  aus einem anderen Stand lehnt eine neue Kollision der Schreibweise ab und nennt beide Pfade.
  Benennen Sie eine Datei oder einen Ordner auf ihrem Zweig um, bevor Sie es erneut versuchen. Eine
  ältere Kollision, die schon in einem Vorgänger steht, blockiert keine Übernahme, die nichts damit
  zu tun hat; die Übernahme darf aber keine neue kollidierende Schreibweise hinzufügen.
- Keine neuen Fehler auf `main` und Szenarien: Die gepushte Spitze wird gegen den Zweig kompiliert,
  wie er war (ein neues Szenario: gegen den Commit von `main`, von dem es ausgeht). Fehler, die
  vorher schon da waren, blockieren nie, und nur die Spitze zählt, sodass Commits dazwischen Fehler
  enthalten dürfen.

Ein abgelehnter Push schreibt nichts. Ein angenommener Push gibt eine Zeile je Zweig aus (geänderte
Dateien; hinzugefügte, geänderte und entfernte Elemente; behobene Fehler; neue Warnungen) und einen
Link auf den Zweig in der App. Ihre Commits behalten den Autor, den Ihr Git geschrieben hat; das
Protokoll hält den Eigentümer des Tokens fest. Die Meldungen kommen auf Deutsch, oder auf Englisch,
wenn die Locale von Git es verlangt (`LANGUAGE=en git push …`).

### Per Push vorschlagen

Ein Token mit „Vorschlagen“ genügt, um eine Änderung zur Prüfung zu senden, statt sie zu
committen:

```sh
git push origin HEAD:proposal/crm-migration
git push -o target=scenario/erp-2027 origin HEAD:proposal/crm-migration
git push -o "title=CRM einführen" -o "description=Ersetzt die Kundenliste." origin HEAD:proposal/crm-migration
```

- Der Name braucht einen Buchstaben (nummerierte Vorschläge kommen aus der App). Der erste Push
  öffnet einen Vorschlag `#<n>` gegen `main` und gibt den Link auf seine Prüfseite aus;
  `-o target=scenario/<name>` beim ersten Push schlägt stattdessen für ein vorhandenes Szenario vor.
  Das Ziel ändert sich später nie.
- Ein einzelner Commit gibt dem Vorschlag Titel und Beschreibung; sonst ist der Titel der Name des
  Zweigs. `-o title=<text>` und `-o description=<text>` beim ersten Push benennen sie stattdessen
  (ein Titel bis 120 Zeichen; jedes `description=` fügt eine Zeile hinzu, ein leeres
  `-o description=` eine Leerzeile). Spätere Pushes ignorieren beide Optionen. Um die Texte danach
  zu ändern, nehmen Sie „Titel bearbeiten“ auf der Prüfseite des Vorschlags
  ([Prüfleitfaden](../use/review-and-decide.md#übernehmen-oder-ablehnen)).
- Spätere Pushes fügen Commits hinzu; `git push --force` ersetzt sie und beginnt die Prüfung von
  vorn. Sie können auch auf einen offenen Vorschlag der App `proposal/<n>` pushen, etwa um den
  Vorschlag eines Key-Users zu korrigieren.
- Auf einem Vorschlagszweig gibt es keine Prüfung „Keine neuen Fehler“: Die Übernahme in der App
  lehnt Fehler ab. Nur was der Zweig seit dem Abzweigen von seinem Ziel ändert, zählt; wer `main` in
  den Zweig mergt, hält ihn aktuell, ohne dass das Teil des Vorschlags wird.
- Der Zweig eines geschlossenen Vorschlags, ein Löschen und ein Zweig, der gegenüber seinem Ziel
  nichts ändert, werden abgelehnt.

### Wenn ein Push abgelehnt wird

Ein wegen neuer Fehler abgelehnter Push listet bis zu 20 davon mit Datei, Zeile, Code und Meldung.
Führen Sie die [Kommandozeile](#4-die-kommandozeile-in-der-ci) im Klon aus, um jeden Befund zu sehen,
bevor Sie erneut pushen:

```sh
c4visual validate .
c4visual validate . --ref scenario/erp-2027
```

`--ref` prüft einen Zweig oder ein Tag, ohne ihn auszuchecken. Ein Push, den Git als nicht
vorspulbar ablehnt (`fetch first`, `non-fast-forward`), heißt, dass jemand anders zuerst gepusht
oder gespeichert hat: `git pull`, dann erneut pushen. Ein 401 bedeutet, dass das Token falsch,
abgelaufen oder widerrufen ist; ein 403, dass Ihre Rolle oder die Berechtigungen des Tokens den Push
nicht erlauben.

### Mit der Spiegelung des Unternehmens arbeiten

Hat Ihr Admin die [Push-Spiegelung](../operate/git-and-mirror.md#push-spiegelung) eingerichtet, hält
der Git-Server Ihres Unternehmens (GitHub, GitLab, Azure DevOps) eine Kopie von `main`, den
Szenarien und den Snapshots. Es ist eine Kopie, auf die C4visual pusht und aus der es nie liest:
Sie zu klonen, zu lesen und eine [Pipeline](#eine-pipeline) darauf laufen zu lassen, ist in Ordnung,
aber eine Änderung geht über C4visual zurück.

- **Committen Sie nie auf `main` oder `scenario/*` der Spiegelung.** Der nächste Push von C4visual
  überschreibt sie, und Ihre Commits sind aus der Spiegelung verschwunden, ohne C4visual je erreicht
  zu haben.
- **Fügen Sie C4visual als zweites Remote** neben der Spiegelung (`origin`) hinzu, mit einem Token
  wie unter [Klonen](#klonen), **holen Sie davon, bevor Sie bearbeiten**, und pushen Sie dorthin: auf
  `proposal/<name>` zur Prüfung ([Per Push vorschlagen](#per-push-vorschlagen)), oder mit „Ändern“ auf
  `main` oder ein Szenario ([Auf main oder ein Szenario pushen](#auf-main-oder-ein-szenario-pushen)).

  ```sh
  git remote add c4visual https://c4visual.example.com/git/c4visual.git
  git fetch c4visual
  git switch -c crm-migration c4visual/main
  # edit and commit, then one of:
  git push c4visual HEAD:proposal/crm-migration
  git push c4visual HEAD:main
  ```

  Beginnen Sie bei `c4visual/main`, nicht beim `main` der Spiegelung: Die Spiegelung kann
  zurückliegen, und ein Push auf `main`, der auf einem älteren Commit aufbaut, wird als nicht
  vorspulbar abgelehnt.
- **Die Spiegelung folgt innerhalb von 10 Minuten.** C4visual pusht nach jeder Änderung an `main`,
  einem Szenario oder einem Snapshot dorthin, und außerdem alle 10 Minuten; solange der Git-Server
  ablehnt oder nicht erreichbar ist, bleibt die Spiegelung zurück, bis ein Push gelingt (Ihr Admin
  sieht das unter Administration → „Spiegelung“). Vorschläge erreichen die Spiegelung nie: Eine
  Änderung, die Sie vorgeschlagen haben, erscheint dort, sobald sie übernommen ist.

Die Seite des Admins, was die Spiegelung pusht und wann:
[Push-Spiegelung](../operate/git-and-mirror.md#push-spiegelung).

## 3. VS Code

Die C4visual-Erweiterung für VS Code bearbeitet einen Klon des Unternehmens-Repositorys mit
denselben Prüfungen wie die App: Hervorhebung für `.c4v`-Dateien, ein Sprachserver und eine
Vorschau der Deklaration am Cursor. Sie arbeitet nur auf den Dateien auf der Festplatte: Sie
verbindet sich nie mit dem C4visual-Server, und nichts erreicht das Unternehmens-Repository, bis
Sie mit Git committen und pushen ([Git](#2-git-klonen-und-pushen)). Sie braucht VS Code 1.91 oder
neuer; ihre Texte folgen der Anzeigesprache von VS Code (Deutsch für jede deutsche Variante, sonst
Englisch).

### Die Erweiterung beschaffen

Die ID der Erweiterung ist `c4visual.c4visual-vscode`. Jedes Release veröffentlicht sie im
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=c4visual.c4visual-vscode).
Suchen Sie in VS Code in der Ansicht
Erweiterungen nach *C4visual* und wählen Sie *Installieren* (englisch *Install*), oder auf der
Kommandozeile:

```sh
code --install-extension c4visual.c4visual-vscode
```

Ein Release-Kandidat wird dort nicht veröffentlicht, nur in seinem GitHub-Vorab-Release. Ohne
Zugang zum Marketplace (Ihr Unternehmen sperrt ihn vielleicht, und VSCodium und andere Editoren auf
Basis von VS Code nutzen ihn nicht) ist die Erweiterung auch eine
Datei, `c4visual-vscode-<version>.vsix`; Ihr Admin gibt sie möglicherweise aus (siehe
[VS-Code-Erweiterung](../operate/git-and-mirror.md#vs-code-erweiterung)).

- **Aus einem Release:** Jedes [GitHub-Release](https://github.com/c4visual/c4visual/releases)
  trägt die `.vsix` seiner Version, abgedeckt von der signierten `SHA256SUMS` des Release
  ([Das Image prüfen](../operate/install.md#das-image-prüfen) zeigt die Prüfung); installieren Sie
  die, die zu Ihrem Server passt. Mit der GitHub-CLI: `gh release download v<version> --repo
  c4visual/c4visual --pattern '*.vsix'`.
- **Aus der CI:** Für einen Commit von `main` zwischen zwei Releases baut jeder abgeschlossene
  CI-Lauf auf `main` des C4visual-Repositorys sie, sobald jede Prüfung bestanden ist, und behält sie
  7 Tage als Artefakt `c4visual-vscode` des Laufs (ein Lauf, den ein neuerer Merge abbricht, behält
  keines) (Actions → Workflow CI → ein Lauf auf `main` → Artifacts). GitHub gibt ein Artefakt als
  Zip mit der `.vsix` darin aus. Mit der GitHub-CLI: `gh run list --workflow CI --branch main`
  zeigt die Läufe, `gh run download <run id> --name c4visual-vscode` entpackt die `.vsix` in den
  aktuellen Ordner.
- **Aus dem Quellcode:** In einem Checkout von C4visual schreiben `pnpm install` und
  `pnpm --filter c4visual-vscode build` sie nach `apps/vscode/dist/`.

Eine Datei installieren: Ansicht Erweiterungen → `…` → *Aus VSIX installieren…* (englisch
*Install from VSIX…*) und die Datei wählen, oder auf der Kommandozeile:

```sh
code --install-extension c4visual-vscode-<version>.vsix
```

### Aktualisierungen und die Version Ihres Servers

Die Version der Erweiterung ist das C4visual-Release, zu dem sie gehört. Aus dem Marketplace
installiert, aktualisiert VS Code sie von selbst; aus einer Datei installiert nicht, dann
installieren Sie die neuere `.vsix` auf demselben Weg. Ein CI-Build zwischen zwei Releases trägt
die Version des letzten Release; fügen Sie deshalb `--force` hinzu, um einen installierten Build
derselben Version zu ersetzen.

Die Erweiterung spricht nie mit Ihrem Server; die Versionen treffen sich nur in der
`.c4v`-Sprache, und innerhalb einer Hauptversion kommt in der Sprache nur hinzu. Eine neuere
Erweiterung als Ihr Server liest jede Datei, die der Server annimmt, und meldet für sie dieselben
Befunde; sie nimmt vielleicht auch ein Konstrukt einer neueren Sprachversion an, das Ihr Server
noch nicht kennt und dann beim Push ablehnt. Um die Erweiterung auf der Version Ihres Servers zu
halten, öffnen Sie ihr Zahnrad in der Ansicht Erweiterungen, schalten *Automatisch aktualisieren*
(englisch *Auto Update*) aus und wählen *Bestimmte Version installieren…* (englisch *Install
Specific Version…*) mit der Version Ihres Servers (Über C4visual im Kontomenü der App zeigt sie).
Deinstallieren Sie sie wie jede andere Erweiterung.

### Einen Klon öffnen

Klonen Sie das Unternehmens-Repository ([Klonen](#klonen)) und öffnen Sie den Ordner mit der
`c4visual.json` über *Datei → Ordner öffnen…* (englisch *File → Open Folder…*). Die Erweiterung
startet, wenn der Ordner eine `c4visual.json` hat oder wenn Sie eine `.c4v`-Datei öffnen. Jeder
Ordner des geöffneten Arbeitsbereichs, der eine `c4visual.json` enthält, bekommt seinen eigenen
Sprachserver; eine `.c4v`-Datei außerhalb eines solchen Ordners bekommt nur Hervorhebung. Eine
`c4visual.json`, die Sie hinzufügen oder löschen, oder ein Ordner, den Sie dem Arbeitsbereich
hinzufügen oder daraus entfernen, startet oder beendet seinen Sprachserver von selbst; ebenso ein
Checkout-Ordner, den Sie außerhalb von VS Code in den Arbeitsbereich kopieren, verschieben oder
klonen.

Die Erweiterung funktioniert vollständig im eingeschränkten Modus von VS Code, in dem ein frisch
geklonter Ordner sich öffnet, bis Sie ihm vertrauen: Sie liest und prüft nur die `.c4v`-, `.bpmn`-
und `c4visual.json`-Dateien und die `.md`-Texte von Dokumenten und führt nichts aus dem Ordner aus.
Ein geändertes Dokument zählt, sobald Sie es speichern. Die Erweiterung braucht die Dateien auf der
Festplatte und bleibt deshalb in einem virtuellen Arbeitsbereich aus (einem Repository, das ohne
Klonen aus der Ferne geöffnet ist, wie bei Remote Repositories oder vscode.dev): Klonen Sie das
Repository zuerst.

Um sie ohne Unternehmens-Repository auszuprobieren, schreiben Sie das Beispielunternehmen mit
`c4visual init --example demo` ([Kommandozeile](#4-die-kommandozeile-in-der-ci)) und öffnen den Ordner
`demo`.

### Was sie kann

- **Problemansicht:** die Befunde jeder Datei mit den Codes und Meldungen des Servers und von
  `c4visual validate`, während Sie tippen, bevor Sie speichern; ausgenommen die beiden Hinweise,
  die vom heutigen Datum abhängen (C4V-VAL-008, C4V-VAL-009). Eine Datei, die kein gültiges UTF-8
  ist, bekommt dort einen Fehler, und eine Benachrichtigung nennt sie; die anderen Dateien werden
  ohne sie geprüft und können deshalb Befunde zeigen, die daraus folgen. Um sie zu reparieren,
  klicken Sie in der Statusleiste auf die Codierung: zuerst *Mit Codierung erneut öffnen* (englisch
  *Reopen with Encoding*) mit der tatsächlichen Codierung der Datei, oft *Western (Windows 1252)*,
  dann *Mit Codierung speichern* (englisch *Save with Encoding*) und *UTF-8*. Speichern Sie die
  Datei nicht, solange sie `�` anstelle von Umlauten und anderen Sonderzeichen zeigt: Das schreibt
  die `�` in die Datei, und die ursprünglichen Zeichen sind verloren.
- **Sprachfunktionen:** Vervollständigung, Hover, F12 (zur Deklaration springen, auch in einer
  anderen Datei), Umschalt+F12 (Verweise), F2 (dateiübergreifend umbenennen; mit Grund abgelehnt,
  wenn es etwas zerstören würde), die Schnellkorrekturen der Glühbirne (ein lokales Element
  übernehmen oder zuordnen, der Vorschlag eines Verweises, wie im Web-Editor) und die Gliederung
  der Deklarationen einer Datei. Solange eine `.c4v`-Datei kein gültiges UTF-8 ist, wird F2
  abgelehnt, und das Übernehmen, das Zuordnen und das Löschen eines Prozesses werden nicht
  angeboten: Die Verweise in dieser Datei blieben sonst zurück.
- **Einen Prozess löschen:** In der ersten Zeile eines Prozesses tut das Refactoring der Glühbirne
  „Prozess o2c löschen (mit den Verweisen der eigenen Abteilung und dem Diagramm)“ dasselbe wie im
  [Web-Editor](#schreiben): Es entfernt den Prozess und die `triggers`, `notTriggers` und `calls` der
  eigenen Abteilung auf ihn und löscht die `.bpmn`-Datei, wenn kein anderer Prozess sie nennt.
- **Vorschau:** „Vorschau öffnen“ (in der Befehlspalette *C4visual: Vorschau öffnen*, englisch
  *C4visual: Open Preview*) in einem `.c4v`-Editor öffnet die Ansicht der Deklaration am Cursor
  neben dem Editor, wie es die „Vorschau“ des Web-Editors tut. Sie folgt dem Cursor und
  ungespeicherten Bearbeitungen; „Anheften“ behält die Ansicht, während Sie weitergehen. Die
  Gruppen einer Landschaft klappen mit dem Pfeil vor ihrer Beschriftung zu und auf, wie in der App;
  die Vorschau merkt sich das je Deklaration, solange sie offen ist. Sie ist hell oder dunkel wie
  das Farbschema von VS Code.
- **„Sprachserver neu starten“** (*C4visual: Sprachserver neu starten*) startet die Sprachserver
  neu, etwa wenn Befunde veraltet wirken.

Committen, `git pull` und `git push` wie gewohnt; ein Push wird wie jeder andere geprüft
([Auf main oder ein Szenario pushen](#auf-main-oder-ein-szenario-pushen)).

## 4. Die Kommandozeile in der CI

Die Kommandozeile `c4visual` prüft und kompiliert einen Arbeitsbereich ohne Server: auf Ihrem
Rechner vor einem Push oder in einer CI-Pipeline. Sie meldet dieselben Befunde wie die App und
vergleicht zwei Revisionen eines Klons.

### Die Kommandozeile beschaffen

Sie ist eine Datei, `c4visual.mjs`, die überall mit Node 24 oder neuer läuft; außer Node ist nichts
zu installieren. Zwei Dateien gehören dazu: `THIRD-PARTY-NOTICES.txt` listet die npm-Pakete, die
die Datei enthält, mit ihren Lizenzen (geben Sie sie mit `c4visual.mjs` weiter), und
`c4visual-cli.cdx.json` listet dieselben Pakete als CycloneDX-Inventar für einen
Abhängigkeitsscanner. Sie ist nicht als npm-Paket veröffentlicht.

- **Aus einem Release:** Jedes [GitHub-Release](https://github.com/c4visual/c4visual/releases)
  trägt `c4visual.mjs`, `c4visual-cli-NOTICES.txt` (die Hinweisdatei, umbenannt) und
  `c4visual-cli.cdx.json` seiner Version, abgedeckt von der signierten `SHA256SUMS` des Release
  ([Das Image prüfen](../operate/install.md#das-image-prüfen) zeigt die Prüfung). Mit der
  GitHub-CLI: `gh release download v<version> --repo c4visual/c4visual --pattern 'c4visual.mjs'
  --pattern 'c4visual-cli*'` (die übrigen Dateien des Release gehören zu den Images und zur
  Erweiterung).
- **Aus der CI:** Für einen Commit von `main` zwischen zwei Releases baut jeder abgeschlossene
  CI-Lauf auf `main` des C4visual-Repositorys sie, sobald jede Prüfung bestanden ist, und behält die
  drei Dateien 7 Tage als Artefakt `c4visual-cli` des Laufs (ein Lauf, den ein neuerer Merge
  abbricht, behält keines) (Actions → Workflow CI → ein Lauf auf `main` → Artifacts). GitHub gibt
  ein Artefakt als Zip mit den drei Dateien darin aus. Mit der GitHub-CLI: `gh run list --workflow
  CI --branch main` zeigt die Läufe, `gh run download <run id> --name c4visual-cli` entpackt sie in
  den aktuellen Ordner.
- **Aus dem Quellcode:** In einem Checkout des C4visual-Repositorys schreiben `pnpm install` und
  `pnpm --filter @c4visual/cli build` sie nach `apps/cli/dist/`.

Nehmen Sie die der C4visual-Version, die Ihr Server ausführt, damit sie dieselben Befunde meldet:
„Über C4visual“ im Kontomenü zeigt Version und Commit des Servers; nehmen Sie das Release dieser
Version, oder für einen Build von `main` den CI-Lauf dieses Commits (oder, wenn sein Artefakt nach
7 Tagen weg ist, einen Build dieses Commits). Kopieren Sie die Dateien, wohin Sie sie brauchen. Diese Seite schreibt `c4visual`
für `node <path>/c4visual.mjs` (legen Sie einen Alias an, wie das
[Tutorial](tutorial.md#1-die-kommandozeile-besorgen) zeigt).

### Ein Bild aus einem Ordner oder einer Revision exportieren

Die Kommandozeile verwendet dasselbe Layout und denselben eigenständigen SVG-Renderer wie die
Web-Ansichten. Sie braucht keinen Server und keinen Browser. SVG behält bearbeitbaren Text und
einfache Vektorgeometrie; installieren Sie IBM Plex Sans (und Plex Mono für technische Bezeichner)
auf dem empfangenden Rechner, um die genauen Schriftmaße des Layouts zu erhalten. Ein Programm, das
eine andere Schrift einsetzt, kann die Textbreiten verändern.

```sh
c4visual export landscape . --format svg --out landscape.svg
c4visual export landscape . --ref scenario/erp-2027 --level L2 --focus element:erp --audience expert --out erp.svg
c4visual export processJourney . --focus process:o2c --out journey.svg
c4visual export masterDataMap . --focus data:material --out material.svg
c4visual export capabilityHeatmap . --theme dark --today 2026-11-15 --out capabilities.svg
c4visual export landscape . --color-by lifecycle --out lifecycle.svg
c4visual export data-model . --out data-model.svg
c4visual export data-model . --focus data:rechnungsposition --color-by leadingSystem --out star.svg
c4visual export lineage . --report monatsbericht --color-by system --out herkunft.svg
c4visual export process-map . --stream maschinenauftrag --color-by reviewStatus --out prozesslandkarte.svg
```

Die Namen der Ansichten sind `landscape`, `processJourney`, `masterDataMap`, `capabilityHeatmap`,
`data-model`, `lineage` und `process-map`. `data-model` zeichnet das Datenmodell-Diagramm des Reiters Stammdaten:
ohne `--focus` den Überblick über jede Datensatzart (Bewegungsdaten mit Feldern), gruppiert nach der
Abteilung, die sie schreibt, mit den Stammdaten, auf die sie verweist; mit `--focus <record>` den
Stern dieser Datensatzart, um sie zentriert, mit ihren Kennzahlen, ihrem Kopf und ihren Positionen
und ihren Stammdaten mit deren Rollen. `--color-by leadingSystem` nennt das führende System jeder
Karte (den Ursprung einer Datensatzart, das führende System eines Stammdaten-Objekts). `lineage`
zeichnet, woher die Zahlen einer Kennzahl (`--measure <id>`) oder eines Berichts
(`--report <id>`) kommen, in vier Spalten: Quelltabellen, DWH-Tabellen, Kennzahlen, Berichte, mit
den Ladestrecken und ihren Schnittstellen, den Spalten, die jede Kennzahl liest, und den Berichten,
die sie zeigen; die Kennzahlen eines Berichts, die noch nicht bis zu einer Quelle belegt sind,
stehen in einer grauen Karte. `--color-by system` färbt die Tabellen und den Bericht nach ihrem
System ein. `process-map` zeichnet die Prozesslandkarte eines Wertstroms (`--stream <id>`,
standardmäßig der erste; `--area <id>` für eine Abteilung und die darunter); `--color-by
reviewStatus`, `lifecycle` oder `department` färbt ihre Karten wie ihre Auswahl „Einfärben nach“. Die Vorgaben sind der Modus Management, ein helles Bild und der Unternehmensüberblick
der Landschaft mit den für die Zielgruppe voreingestellt eingeklappten Gruppen. Verwenden Sie
`--audience keyUser|expert|management`, `--theme light|dark` und die Optionen in
`c4visual export --help` für Fokus, Ebene/Gruppierung der Landschaft oder die Einfärbung der
Fähigkeiten. `--color-by <property key>` färbt die Landschaft ein wie ihre Auswahl
„Einfärben nach“: `lifecycle`, `criticality`, `hosting`, `disposition` oder ein Schlüssel mit einer
`propertyScale`; ein anderer Schlüssel ist ein Bedienfehler, der die erlaubten auflistet. Die
Kommandozeile hat keine Datenbank und zeichnet deshalb immer „Standard“, mit seinen festen Farben
für die bekannten Werte (Lebenszyklus Aktiv grün, Kritikalität Hoch orange, …): Die Farbprofile, die
ein Admin in der App speichert
([ADR-0039](../../adr/0039-colour-profiles-are-app-settings.md)), gelten nur für die
Zeichenfläche der App und ihre Exporte. Der Ablauf der Kommandozeile ist der Architekturgraph aus
Systemen und Schnittstellen; der Flow-Export des Ablaufs im Web verwendet stattdessen seinen
BPMN-Viewer, deshalb markiert nur er die Schritte mit einem
[verknüpften Prozess](linked-processes.md).

Die Fußzeile nennt Unternehmen, Ansicht, Stand, vollständigen Commit und lokales Bezugsdatum. Ein
Export aus einem Ordner sagt `workspace`, weil er nicht committete Dateien enthalten kann; `--ref`
liest den unveränderlichen Commit und vermerkt ihn. `--today YYYY-MM-DD` legt das Exportdatum für
reproduzierbare Pipeline-Ausgaben fest; es fügt keine datumsabhängigen Portfolio-Befunde hinzu.
Ohne `--out`, oder mit `--out -`, enthält stdout nur das SVG und stderr den üblichen Bericht.
Kompilierfehler ergeben den Exit-Code `1` und schreiben kein Bild; Bedien- und E/A-Fehler ergeben
`2`. Warnungen sind erlaubt. SVG ist das Format der Kommandozeile; Rasterbilder und Druck/PDF sind
Funktionen des Browsers. Die Verträglichkeit mit PowerPoint und Inkscape ist nicht von Hand geprüft.

### Das KI-Kontextpaket exportieren

Das KI-Kontextpaket ist das fachliche Datenmodell des Unternehmens als ein Text für einen
KI-Assistenten: ein Kopf (Unternehmen, Währung, Beginn des Geschäftsjahrs, Sprache, Commit, die
Liste der Abschnitte) und ein Abschnitt je Stammdaten-Objekt, Fakt und Kennzahl, mit ihrer
Bedeutung, ihren Feldern, Codelisten, Körnung, Dimensionen, Definitionen und Ursprüngen. Danach
folgt ein **physischer Abschnitt** je Fakt und System, das ihn speichert
([physische Schemas, Spezifikation §8](../../reference/language-specification.md#physical-schemas-spec-12)),
sodass eine KI korrektes SQL gegen die dokumentierten Quellen und das Data Warehouse schreibt: je
Tabelle das qualifizierte `FROM` im Dialekt des Schemas, eine Zeile `LEFT JOIN … ON …` je Rolle mit
der fachlichen Rolle als Kommentar (einschließlich der Gültigkeitsbedingung einer historisierten
Dimension; eine Verknüpfung, die die Dateien nicht bestimmen, ist ein Kommentar, der sagt, warum),
die Spalten mit fachlichem Namen, Typ, Einheit und Codeliste, die Datumsspalten, und je Kennzahl ihr
Aggregatausdruck und ihr `WHERE`-Fragment, oder nicht ableitbar, wenn eine Datumsspalte oder die
Spalte eines Filters fehlt. Die Tabellen des Data Warehouse stehen zuerst (mit dem Hinweis, für
Auswertungen das DWH zu bevorzugen); ein Schema ohne Dialekt liefert die Spaltenpaare und keinen
SQL-Text. Seine ID ist `physical:<fact key>@<system key>`. Gibt es Dokumente, führt ein letzter Abschnitt, `documents`, sie mit Name,
Art und dem auf, wozu sie gehören, ohne ihre Texte und ohne zu sagen, ob sie freigegeben sind. Das Paket ist genau das, was das MCP-Werkzeug
[`get_context_pack`](#die-werkzeuge) zurückgibt: Derselbe Commit und dieselbe Sprache ergeben dieselben
Bytes. Es enthält keine Datensätze, Stichproben oder Anzahlen und nennt keinen Benutzer, keine Zeit
und keinen Pfad.

```sh
c4visual export context . --out kontextpaket.md
c4visual export context . --format json --lang en --out context-pack.json
c4visual export context . --ref main --format json --out context-pack.json
```

`--format` ist `markdown` (die Vorgabe) oder `json`; `--lang de|en` setzt die Beschriftungen (Namen
und Texte bleiben, wie die Dateien sie schreiben). Das Paket eines Ordners nennt keinen Commit; mit
`--ref` nennt der Kopf den Commit, den es gelesen hat. Ohne `--out`, oder mit `--out -`, enthält
stdout nur das Paket und stderr den üblichen Bericht. Kompilierfehler ergeben den Exit-Code `1` und
schreiben kein Paket; die Optionen der Ansichten und `--today` gelten nicht und sind Bedienfehler
(`2`). In der Web-App laden Experten dasselbe Paket des offenen Stands aus dem Menü „Exportieren“
einer Ansicht herunter: „KI-Kontextpaket“, als Markdown oder JSON, in der Sprache der App.

### Die dbt-Datei exportieren

Für ein Data Warehouse, dessen Tabellen die Dateien deklarieren
([physische Schemas, Spezifikation §8](../../reference/language-specification.md#physical-schemas-spec-12)),
schreibt C4visual die YAML-Datei `models/_c4visual.yml` des dbt-Projekts eines DWH-Systems: jede
andere Tabelle als Eintrag unter `sources:` mit Beschreibungen und Tests, die Berichte als
`exposures:` und die MetricFlow-`semantic_models:` und -`metrics:` der Tabellen des Systems, die ein
dbt-Modell nennen; nie `models:`. Ihr Kopfkommentar nennt den Commit, das Zielsystem, die
unterstützten dbt-Versionen und die ausgelassenen Kennzahlen mit Grund. Sie enthält keine
Datensätze, Stichproben oder Anzahlen.

```sh
c4visual export dbt . --system bi --out models/_c4visual.yml
c4visual export dbt . --ref main --system bi --lang en --out models/_c4visual.yml
c4visual export dbt . --system bi --prefix acme_ --metric-prefix c4v_
```

`--system` nennt das DWH-System über seine ID (`bi`) oder seinen Schlüssel (`element:bi`): ein
System, das eine Tabelle hält, die aus einer anderen lädt (`loadsFrom`); jedes andere ist ein
Bedienfehler (`2`), der sie auflistet. `--prefix` stellt den Quellen, Exposures und semantischen
Modellen ein Präfix voran (Vorgabe `c4v_`), `--metric-prefix` den Metriken und ihren Measures
(Vorgabe keines, sie behalten die ID der Kennzahl), für ein Projekt, das schon eigene Namen hat;
jedes nimmt Buchstaben, Ziffern und `_`, nicht mit einer Ziffer beginnend, oder nichts.
`--lang de|en` setzt die Beschriftungen der Beschreibungen. Die Datei eines Ordners nennt keinen
Commit; mit `--ref` nennt der Kopf den Commit, den sie gelesen hat. Ohne `--out`, oder mit
`--out -`, enthält stdout nur die Datei und stderr den üblichen Bericht. Kompilierfehler ergeben den
Exit-Code `1` und schreiben keine Datei; die Optionen der Ansichten, `--format` und `--today` gelten
nicht und sind Bedienfehler (`2`). In der Web-App laden Experten dieselbe Datei des offenen Stands
aus dem Menü „Exportieren“ herunter: Unter „dbt für das DWH-System“ wählen sie das System und
klicken „dbt-Datei (_c4visual.yml)“; die Datei hat die Sprache der App und die voreingestellten
Präfixe und ist für diesen Stand, diese Sprache und dieses System dieselbe wie die des Befehls. Was
die Datei enthält und was ein dbt-Projekt ergänzt:
[die dbt-Datei in einem dbt-Projekt](#die-dbt-datei-in-einem-dbt-projekt).

### Die dbt-Datei in einem dbt-Projekt

Die Datei ist für den BI-Partner oder das Team, das das Data Warehouse mit dbt baut: Sie übergibt,
was die Architekturdateien über die Quellen, die Tabellen des DWH und die Kennzahlen wissen, sodass
das Projekt es nicht ein zweites Mal aufschreibt. Legen Sie sie als `models/_c4visual.yml` in das
dbt-Projekt des DWH und exportieren Sie sie nach jeder Änderung der Dateien erneut; bearbeiten Sie
sie nie, der nächste Export überschreibt sie.
[Spezifikation §18](../../reference/language-specification.md#18-example-physical-sources-and-the-dwh-spec-12)
ist ein vollständiger Arbeitsbereich zum Ausprobieren, und
[der Leitfaden zum Arbeitsbereich](concepts.md#physische-quellen-und-das-data-warehouse)
erklärt die Angaben, die sie liest.

**Unterstützte dbt-Versionen:** dbt-core `>=1.12.0, <1.13.0`, der Bereich, den der Kopfkommentar
nennt. Die Datei verwendet die aktuelle Syntax von dbt (`config: {meta: …}`, die `arguments:` eines
generischen Tests), sodass ein Projekt, das Deprecations zu Fehlern macht, sie parst; die CI prüft
das mit `dbt parse` auf einem festgelegten dbt-core 1.12 in einem Testprojekt neben dem eigenen YAML
des Projekts. Der Bereich wandert mit dem Unterstützungszeitraum von dbt; ein älteres dbt-core wird
nicht unterstützt.

**Das Zielsystem** ist das DWH-System, für das Sie exportieren (`--system bi`, oder das in der
Web-App gewählte System). Es entscheidet, was ein Modell und was eine Quelle ist:

- **Modelle:** die DWH-Tabellen des Ziels, die ein dbt-Modell nennen (`dbt "fct_sales"`). Die Datei
  schreibt nie `models:`, sodass die Eigenschaften, die Ihr Projekt für seine eigenen Modelle
  schreibt, Ihre bleiben; sie erreicht sie mit `ref('fct_sales')` (in den Exposures und den
  semantischen Modellen) und erwartet ein Modell dieses Namens im Projekt.
- **Quellen:** jede andere Tabelle, eine Quelle je Schema. Ein Quellschema mit einer `landing` wird
  dort gelesen (`database` und `schema` der Quelle sind die der Landezone, der `identifier` der
  Tabelle ihr physischer Name); eines ohne Landezone wird gelesen, wo es in seinem System liegt,
  und der Kopfkommentar sagt das; die DWH-Tabellen eines anderen Systems und die eigenen Tabellen
  des Ziels ohne `dbt`-Namen werden gelesen, wo sie liegen. Bezeichner und Quoting folgen dem
  Dialekt jedes Schemas.
- **Tests,** jeder mit `config: {severity: warn}`: `not_null` auf Schlüsselspalten, `unique` nur
  auf einem einspaltigen Schlüssel oder einem Surrogat, `relationships` von einer Quellspalte zu der
  Tabelle, mit der sie sich verknüpft (dem Kopf einer Position, der Tabelle eines referenzierten
  Objekts, einem Ziel von `references`), wenn beide in einem Schema oder einer Landezone liegen und
  die Verknüpfung ein einziges Spaltenpaar hat, und `accepted_values` aus der Codeliste eines Felds
  (nie auf einer `references`-Spalte). Jeder Eintrag trägt `config: {meta: {c4v_key: …}}`, den
  Schlüssel in den Architekturdateien, mit dem führenden System oder dem Eigentümer, wo es einen
  gibt; Beschreibungen kommen aus der fachlichen Bedeutung der Felder und Tabellen.
- **Exposures:** eines je Bericht, dessen Kennzahlen ein Modell des Ziels erreichen, `depends_on`
  diese Modelle.
- **Semantische Modelle (MetricFlow):** eines je Faktentabelle mit dbt-Namen, seine Entitäten aus
  der Körnung (eine zusammengesetzte Körnung ergibt `primary_entity`) und eine Fremdentität je
  Rolle, Zeitdimensionen aus seinen Datumsspalten und kategoriale aus seinen Codespalten; und eines
  je Dimensionstabelle mit dbt-Namen und Rolle, die ein Fakt erreicht, mit `primary` auf einem
  Surrogatschlüssel oder auf einem fachlichen Schlüssel ohne Historisierung, `natural` mit
  `validity_params` aus ihren Spalten `history from` und `history to`.
- **Metriken** aus den Kennzahlen: `simple` aus `from` und `aggregation`, `derived` aus einer
  `formula`, `filter` aus `where`, `agg_time_dimension` aus `time`, `non_additive_dimension` aus
  `overTime last` oder `first`. Eine Anzahl von Datensätzen ist `agg: sum, expr: 1` in der Körnung
  der Tabelle; die Anzahl der Köpfe von Positionen über einem Fakt in Positionskörnung
  `count_distinct` auf der Schlüsselspalte des Kopfs.

**Namen.** Erzeugte Namen tragen das Präfix (`--prefix`, Vorgabe `c4v_`), damit sie nicht mit den
eigenen des Projekts kollidieren: Quellen `c4v_<schema id>` (`c4v_erp_dbo`), Exposures
`c4v_<report id>`, semantische Modelle `c4v_<dbt name>` (`c4v_fct_sales`) und
`c4v_<dbt name>_<role>` (`c4v_dim_customer_rechnungsempfaenger`). Metriken und ihre Measures
behalten die ID der Kennzahl (`nettoumsatz`); geben Sie ihnen mit `--metric-prefix` ein Präfix, wenn
das Projekt schon eine Metrik dieses Namens hat. Die Tabellen einer Quelle behalten ihre IDs,
`identifier` gibt den physischen Namen.

**Übersprungene Kennzahlen.** Eine Kennzahl, die sich nicht korrekt schreiben lässt, wird
ausgelassen und im Kopfkommentar mit ihrem Grund aufgeführt, nie falsch exportiert:

| Grund im Kopf | Was zu tun ist |
|---|---|
| nicht mit Daten verknüpft, ohne Aggregation oder ein Zeitfenster ohne Zeitfeld | Verknüpfen Sie die Kennzahl mit ihren Daten (`from` und `aggregation`, oder eine `formula`), oder geben Sie ihr ein `time` |
| `overTime average` hat keine MetricFlow-Form | Nichts: Ein Durchschnitt über Perioden hat keine MetricFlow-Metrik |
| keine Faktentabelle des Zielsystems mit dbt-Namen enthält seine Daten | Geben Sie der Faktentabelle, die die Daten der Kennzahl hält, einen `dbt`-Namen, oder exportieren Sie für das System, das sie hat |
| die Faktentabelle hat keine Spalte für das aggregierte Feld | Fügen Sie die Spalte hinzu, die das Feld aus `from` abbildet |
| distinct über Stammdaten, die der Fakt über mehrere Rollen erreicht, und kein by nennt eine | Fügen Sie ein `by` hinzu, das die zu zählende Rolle nennt |
| die Schlüsselspalte der gezählten Datensätze fehlt oder ihr Schlüssel ist zusammengesetzt | Fügen Sie die Schlüsselspalte des gezählten Kopfs hinzu, oder zählen Sie in der eigenen Körnung des Fakts |
| kein Zeitfeld | Geben Sie der Kennzahl ein `time` |
| sein Zeitfeld hat keine Datumsspalte in der Faktentabelle | Fügen Sie eine Datumsspalte (ohne `references`) hinzu, die das Feld aus `time` abbildet |
| ein where-Pfad hat keine Spalte in der Faktentabelle oder einem exportierten Dimensionsmodell | Fügen Sie die Spalte hinzu, an der Faktentabelle oder an einer Dimensionstabelle mit dbt-Namen |
| eine Formel mit where: ihre abgeleitete Metrik verlöre den Filter | Verlegen Sie den Filter in die Kennzahlen, die die Formel verwendet |
| ein Operand seiner Formel hat keine Metrik | Machen Sie zuerst jede Kennzahl exportierbar, die die Formel verwendet |
| seine ID ist kein MetricFlow-Name | Benennen Sie die ID der Kennzahl um (F2): Kleinbuchstaben, Ziffern und `_`, mit einem Buchstaben beginnend, nicht auf `_` endend, kein `__`, nicht `metric_time` |

**Was das Projekt ergänzt.** Ein Modell für jeden `dbt`-Namen; und sobald es Metriken gibt, die
Zeitachse (time spine), die MetricFlow braucht: Der Kopfkommentar nennt das Modell der
Datumsdimension (`kind date`) als Kandidaten. Die Datei enthält kein SQL eines Modells, keine
Datensätze, keine Stichproben und keine Anzahlen.

### Die Befehle

| Befehl | Was er tut |
|---|---|
| `c4visual validate [dir]` | Kompiliert den Arbeitsbereich und gibt seine Befunde aus |
| `c4visual build [dir] --out model.json` | Schreibt das kompilierte Modell und seine Befunde als JSON (ohne `--out` auf stdout); wird auch bei Fehlern geschrieben |
| `c4visual assess [dir]` | Gibt den Reifegrad jedes Wertstroms mit seinen Dimensionen aus (`--stream <id>` für einen, `--json` mit den Elementen, die Punkte gekostet haben; [der Reifegrad](value-streams.md#der-reifegrad)) |
| `c4visual export <view> [dir] --format svg --out picture.svg` | Speichert ein eigenständiges Bild einer abgeleiteten Ansicht, mit Legende, Quelle und Datum |
| `c4visual export context [dir] --format markdown --out pack.md` | Speichert das KI-Kontextpaket, das fachliche Datenmodell für einen KI-Assistenten, als Markdown oder JSON ([das KI-Kontextpaket exportieren](#das-ki-kontextpaket-exportieren)) |
| `c4visual export dbt [dir] --system <id> --out models/_c4visual.yml` | Speichert die dbt-Datei eines DWH-Systems: seine Quellen mit Tests, die Berichte als Exposures, die semantischen Modelle und Metriken ([die dbt-Datei exportieren](#die-dbt-datei-exportieren)) |
| `c4visual diff <base> <head> [dir]` | Vergleicht zwei Revisionen eines Git-Repositorys: die von `<base>` nach `<head>` hinzugefügten, entfernten und geänderten Elemente und die Werteskalen, die sich unterscheiden ([zwei Revisionen vergleichen](#zwei-revisionen-vergleichen)) |
| `c4visual import <file> [dir]` | Zeigt die Vorschau einer Tabelle (`.xlsx`, `.xls`, `.ods`, `.csv`, `.tsv`, `.txt`) wie der Tabellen-Import des Servers; `--apply` schreibt die geplanten Dateien in den Ordner ([auf einem lokalen Checkout](import.md#auf-einem-lokalen-checkout)) |
| `c4visual init [dir] --name "<company>"` | Schreibt einen neuen, leeren Arbeitsbereich; `--example` schreibt stattdessen das Beispielunternehmen Muster Fertigung. Überschreibt nie eine Datei |
| `c4visual mcp [dir]` | Stellt die MCP-Werkzeuge für einen lokalen Ordner über stdio bereit ([MCP](#ein-lokaler-ordner-über-stdio)) |

- `[dir]` ist der Ordner des Arbeitsbereichs, standardmäßig der aktuelle.
- `init --name` benennt das Unternehmen, nicht einen Abteilungsordner. Der leere Arbeitsbereich
  beginnt immer mit der IT unter `departments/it/it.c4v`; Unternehmensnamen wie Con oder AUX
  bleiben gültig.
- `--ref <rev>` (validate, build, assess, export, mcp) liest einen Commit eines Git-Repositorys statt des
  Ordners: `[dir]` ist dann ein Bare-Repository, der oberste Ordner eines Klons oder sein
  `.git`-Ordner, und `<rev>` ist jede Revision, die Git versteht (`main`,
  `origin/scenario/erp-2027`, `snapshot/ist-2026`, `main~1`, eine Commit-ID). In einem Klon lesen
  `scenario/<slug>` und `proposal/<n>` auch den vom Server geholten Zweig
  (`origin/scenario/<slug>`), wenn es keinen lokalen Zweig dieses Namens gibt. Der Arbeitsbaum wird
  nie gelesen.
- `[dir]` darf auch ein Ordner in einem Klon sein, für einen Arbeitsbereich, der in einem
  Unterordner eines größeren Repositorys liegt: `c4visual validate examples/muster-fertigung --ref
  HEAD` liest diesen Ordner des Commits. Befunde werden mit dem Pfad der Datei im Commit ausgegeben
  (`examples/muster-fertigung/catalog/systems.c4v`); `--json` fügt `folder` hinzu, und seine
  `file`s sind relativ zum Ordner. Ein Commit ohne diesen Ordner ist ein Fehler (Exit-Code `2`).
- `--max-warnings <n>` (validate, build) schlägt bei mehr als `n` Warnungen fehl;
  `--max-warnings 0` schlägt bei jeder Warnung fehl. Welche Abteilungen C4V-DOC-006 bekommen, die Warnung
  bei einer fehlenden Arbeitsanweisung, ist eine Einstellung in `c4visual.json`
  ([Warnungen bei fehlenden Arbeitsanweisungen](../operate/customization.md#warnungen-bei-fehlenden-arbeitsanweisungen));
  eine Kommandozeile vor 0.6.1 beachtet sie nicht.
- `--today <YYYY-MM-DD>` (validate) ist das Bezugsdatum der beiden Befunde, die vom Tag abhängen:
  beendeter Herstellersupport für ein System, das Prozesse noch nutzen (C4V-VAL-008), und der
  letzte Tag zum Kündigen eines Vertrags, ab 90 Tage vorher (C4V-VAL-009), beides Hinweise zu den bekannten
  Eigenschaften ([Spezifikation §5](../../reference/language-specification.md#5-common-attributes)).
  Ohne die Option ist es das aktuelle Datum, sodass derselbe Commit im nächsten Monat einen Hinweis
  mehr ausgeben kann; geben Sie ein festes Datum an, wo sich die Ausgabe nicht ändern darf (ein
  Test, ein Vergleich). `build` gibt nur die Befunde des Kompilierens aus. Bei `export` ist
  `--today` das Datum, das auf dem Bild steht.
- `--json` (validate, build, assess, diff, import, init) gibt genau ein JSON-Dokument auf stdout
  aus und die Meldungen auf stderr: bei `validate` `valid`, die `counts` und jeden Befund mit
  `code`, `severity`, `message`, `file`, `line` und `column`; bei `diff` die beiden Commits, ihre
  `mergeBase` und den `diff` mit `added`, `removed` und `changed` Elementen; bei `assess` die
  Bewertungen mit den Elementen, die Punkte verloren haben.
- `--lang de|en` setzt die Sprache der Meldungen; sonst die `defaultLocale` des Arbeitsbereichs,
  dann die Sprache des Systems.
- `c4visual help <command>` oder `--help` zeigt jede Option.

### Zwei Revisionen vergleichen

`c4visual diff <base> <head> [dir]` zeigt, was sich im Modell von `<base>` nach `<head>` geändert
hat, wie es der Szenariovergleich in der App tut, wenn er zwei Stände direkt vergleicht. `[dir]` ist
ein Git-Repository wie bei `--ref` (ein Bare-Repository, ein Klon oder sein `.git`-Ordner, oder ein
Ordner in einem Klon), und `<base>` und `<head>` sind beliebige Revisionen: In einem Klon des
Unternehmens-Repositorys vergleicht `c4visual diff main scenario/erp-2027` `main` mit dem vom Server
geholten Szenario.

```text
Compared main (commit 3f2a…) with scenario/erp-2027 (commit 9c41…) in the git repository “.”.

- system crm
+ system plm
~ system sap
    key: "element:erp" → "element:sap"
    name: "ERP" → "SAP S/4HANA"
    tags: + "cloud", - "core"

Changes to the model: 1 added, 1 removed, 1 changed.
```

Hat sich der Text eines Dokuments geändert, erscheint sein Dokument als geändert. Eine geänderte Einstellung erscheint mit ihrer Stelle, etwa
`~ c4visual.json.currency: "EUR" → "USD"`.

Jedes Element wird mit `+` (hinzugefügt), `-` (entfernt) oder `~` (geändert), seiner Art und seinem
Pfad ausgegeben, und ein geändertes Element listet darunter seine geänderten Felder. Ein Element, das
zwischen den beiden Revisionen mit C4visual umbenannt wurde (F2 im Editor, ein übernommenes lokales
Element), ist ein geändertes Element mit einer Änderung von `key`, kein Entfernen und Hinzufügen:
Der Befehl liest die Umbenennungen, die die App an ihren Commits festhält. Eine Umbenennung außerhalb
von C4visual, durch Bearbeiten der Dateien und Pushen, erscheint als Entfernen und Hinzufügen. Eine
Werteskala, die sich unterscheidet, folgt den Elementen als `+ propertyScale criticality`,
`- propertyScale criticality` oder `~ propertyScale criticality` mit ihren Werten vorher und nachher
darunter und zählt in der Zusammenfassungszeile mit. Die Befunde der beiden Revisionen werden nicht
gemeldet; `validate --ref` prüft sie.

### Exit-Codes und Ausgabe

| Code | Bedeutung |
|---|---|
| `0` | Keine Fehler und höchstens `--max-warnings` Warnungen (`diff`, `init`, `mcp`: der Befehl lief; `import`: Vorschau gezeigt oder geschrieben) |
| `1` | Fehler gefunden, oder zu viele Warnungen (`import`: abgelehnt, nichts geschrieben) |
| `2` | Der Befehl konnte nicht laufen: eine unbekannte Option, ein fehlender Ordner, eine unlesbare Datei, ein unbekanntes `--ref` (`import`: auch eine Datei, die der Import nicht lesen kann oder ablehnt: keine bekannten Spalten, mehr als 1000 Zeilen in einem Blatt, zu groß) |

Ein Befund wird als `path:line:column  Severity  CODE  message` ausgegeben (in den meisten
Terminals anklickbar), gefolgt von einer Zusammenfassung wie `0 errors, 17 warnings, 13 infos`.
Fehler des Befehls selbst und Protokollausgaben gehen nach stderr, sodass die Ausgabe von `--json`
sauber bleibt.

### Eine Pipeline

Das Unternehmens-Repository in C4visual nimmt nur Dateien des Arbeitsbereichs an, eine
Pipeline-Definition kann also nicht darin liegen. Führen Sie die Prüfung in einem eigenen
Pipeline-Repository aus, das den Arbeitsbereich holt:

- **Aus C4visual:** Klonen Sie es über HTTPS mit einem Token, das nur „Lesen“ hat, aufbewahrt als
  Geheimnis der Pipeline. Ein Bare-Klon enthält jeden Zweig, sodass ein Job `main` und jedes
  Szenario prüfen kann.
- **Aus der Push-Spiegelung:** Hat Ihr Admin die
  [Push-Spiegelung](../operate/git-and-mirror.md#push-spiegelung) auf Ihren Git-Server eingerichtet,
  kann die Pipeline stattdessen die Spiegelung lesen, ohne C4visual-Token. Die Spiegelung hat
  `main`, die Szenarien und die Snapshots, nicht die Vorschläge.

Eine Pipeline läuft, nachdem die Änderung in C4visual angekommen ist: Sie meldet, sie kann eine
Änderung nicht ablehnen. Was C4visual ablehnt, entscheiden seine eigenen Prüfungen bei jedem
Speichern und Push. Eine Pipeline lohnt sich für das, was diese Prüfungen durchlassen: Warnungen
(`--max-warnings 0`), ein Bericht als JSON oder eine nächtliche Prüfung jedes Szenarios.

Ein GitHub-Actions-Workflow im Pipeline-Repository, das `c4visual.mjs` mit seinen zwei Dateien
([die Kommandozeile beschaffen](#die-kommandozeile-beschaffen)) in `tools/` und das Token als Geheimnis
`C4V_TOKEN` hält:

```yaml
name: Check the company architecture
on:
  schedule:
    - cron: "0 5 * * 1-5"
  workflow_dispatch:
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - name: Fetch the workspace
        env:
          C4V_TOKEN: ${{ secrets.C4V_TOKEN }}
        run: |
          auth=$(printf 'ci:%s' "$C4V_TOKEN" | base64 -w0)
          git -c http.extraHeader="Authorization: Basic $auth" \
            clone https://c4visual.example.com/git/c4visual.git workspace
      - name: Check main
        working-directory: workspace
        run: |
          node ../tools/c4visual.mjs validate . --lang en --json > ../findings.json || true
          node ../tools/c4visual.mjs validate . --lang en --max-warnings 0
      - name: Keep the findings
        if: always()
        uses: actions/upload-artifact@v7
        with:
          name: findings
          path: findings.json
```

Dasselbe in GitLab CI, als `.gitlab-ci.yml` des Pipeline-Projekts mit der CI/CD-Variablen
`C4V_TOKEN` (maskiert):

```yaml
validate:
  image: node:24
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule" || $CI_PIPELINE_SOURCE == "web"
  script:
    - auth=$(printf 'ci:%s' "$C4V_TOKEN" | base64 -w0)
    - git -c http.extraHeader="Authorization: Basic $auth" clone https://c4visual.example.com/git/c4visual.git workspace
    - cd workspace
    - node ../tools/c4visual.mjs validate . --lang en --json > ../findings.json || true
    - node ../tools/c4visual.mjs validate . --lang en --max-warnings 0
  artifacts:
    when: always
    paths:
      - findings.json
```

Beide führen die Prüfung zweimal auf dem `main` des Klons aus. Die erste schreibt den Bericht: Mit
`--json` gibt der Befehl genau ein JSON-Dokument aus, die Befunde mit Code, Schweregrad, Datei und
Zeile ([die Befehle](#die-befehle)), und der Job behält es als Artefakt, auch wenn die Prüfung
fehlschlägt (`|| true` lässt den Job zum zweiten Lauf weitergehen). Die zweite gibt die Befunde im
Job-Protokoll aus und lässt den Job bei jedem Fehler oder jeder Warnung fehlschlagen
(`--max-warnings 0`; lassen Sie die Option weg, um nur bei Fehlern fehlzuschlagen). Der Header hält
das Token aus der Konfiguration des Klons und aus dem Job-Protokoll heraus.

Um auch jedes Szenario zu prüfen, klonen Sie mit `--bare` nach `workspace.git` (das enthält jeden
Zweig) und prüfen jeden Zweig mit `--ref`, anstelle des GitHub-Schritts `Check main`:

```yaml
      - name: Check main and every scenario
        run: |
          status=0
          for ref in main $(git -C workspace.git for-each-ref --format='%(refname:short)' refs/heads/scenario/); do
            node tools/c4visual.mjs validate workspace.git --ref "$ref" --lang en --max-warnings 0 || status=1
          done
          exit $status
```

Dieser Schritt schreibt keinen JSON-Bericht; lassen Sie deshalb den Schritt `Keep the findings` mit
weg (oder lassen Sie die Schleife mit `--json` je Stand eine `findings-<ref>.json` schreiben und
laden Sie `findings-*.json` hoch).

**Bevor Sie pushen**, läuft dieselbe Prüfung auf Ihrem Rechner: `c4visual validate .` in Ihrem
Klon. Ein Git-Hook `pre-push` in Ihrem Klon (`.git/hooks/pre-push`, nicht Teil des Repositorys)
kann sie für Sie ausführen.

## 5. MCP-Clients

KI-Assistenten und andere MCP-Clients lesen die Unternehmensarchitektur und schlagen Änderungen über
den MCP-Server von C4visual vor. Sie sehen, was Ihre Rolle sieht, und sie ändern nie `main` oder
ein Szenario direkt: Eine Änderung, die sie machen, ist ein Vorschlag, und darüber entscheidet ein Mensch, nie der
Client. Das ist ein Experte, oder in der App ein Key-User der Abteilung, wenn der Vorschlag nichts als Dokumente dieser
Abteilung ändert ([Wer wohin schreibt](../operate/security.md#anmeldung-und-berechtigungen)).

Ein Bereich, den ein Admin ausgeschaltet hat, fehlt nur in der App: Ein MCP-Client liest davon so viel wie vorher
([Funktionen ein oder aus](../operate/customization.md#funktionen-ein-oder-aus)).

### Welche KI ein MCP-Client verwendet

Ein MCP-Client bringt seine eigene KI mit. Claude Code, Claude Desktop, VS Code oder jeder andere
Client läuft beim KI-Anbieter und in dem Abonnement, das Sie oder Ihr Unternehmen für ihn
eingerichtet haben, nicht mit dem Anbieterschlüssel des Servers ([Bevor Sie
beginnen](#bevor-sie-beginnen)). Der Schalter „KI-Assistent“ und der Schlüssel des Admins betreffen
nur die eingebauten KI-Funktionen, den Interview-Assistenten, die Bewertung eines Wertstroms mit
ihren Vorschlagsentwürfen und die Entwürfe von Dokumenten und Testfällen: Sie erlauben einen MCP-Client weder, noch halten sie ihn auf. Was der
Client über MCP liest (Dateien mit den Texten von Dokumenten, Elemente, Definitionen und Felder von
Kennzahlen, Befunde, Vorschläge und Seiten und Tabellen der für eine KI freigegebenen Wissensquellen, so weit Ihre Rolle reicht), wird Teil seines Gesprächs und kann an
diesen Anbieter gehen, unter dessen Bedingungen und außerhalb der Rollen und des Protokolls von
C4visual. Verwenden Sie einen Client und einen Anbieter, die Ihr Unternehmen für die
Architekturlandkarte freigegeben hat ([Was mit Menschen
hinausgeht](../operate/security.md#vertrauensgrenzen)).

### Mit dem Server verbinden

**Mit Ihrer Unternehmensanmeldung** (ohne Token): Clients, die sich mit OAuth anmelden (Claude
Desktop und benutzerdefinierte Connectors von claude.ai, Claude Code, VS Code), brauchen nur die
Adresse `<Ihre C4visual-Adresse>/mcp`. Sie öffnen die Zustimmungsseite von C4visual im Browser, wo
Sie den Client prüfen und „Erlauben“ wählen; die Verbindung darf, was Ihre Rolle erlaubt, höchstens
„Lesen“ und „Vorschlagen“, und endet nach 90 Tagen. Schritt für Schritt:
[MCP-Anmeldung](../operate/install.md#mcp-anmeldung). Für Claude Code:

```sh
claude mcp add --transport http c4visual https://c4visual.example.com/mcp
```

danach `/mcp` in einer Sitzung: Wählen Sie `c4visual` und dann *Authenticate*.

**Mit einem API-Token:** Der Server ist `<Ihre C4visual-Adresse>/mcp`, über Streamable HTTP von MCP,
mit dem Token im Header `Authorization: Bearer <token>`. Legen Sie ein Token mit „Lesen“ an, dazu
„Vorschlagen“, wenn der Client Änderungen vorschlagen soll; „Token angelegt“ zeigt die Adresse, den
Header und den Befehl für Claude Code.

- **Claude Code:**

  ```sh
  claude mcp add --transport http c4visual "https://c4visual.example.com/mcp?lang=de" --header "Authorization: Bearer c4v_…"
  ```

- **VS Code** (`.vscode/mcp.json` oder die MCP-Konfiguration des Benutzers), wobei das Token einmal
  abgefragt und von VS Code aufbewahrt wird:

  ```json
  {
    "inputs": [
      { "type": "promptString", "id": "c4visual-token", "description": "C4visual API token", "password": true }
    ],
    "servers": {
      "c4visual": {
        "type": "http",
        "url": "https://c4visual.example.com/mcp?lang=de",
        "headers": { "Authorization": "Bearer ${input:c4visual-token}" }
      }
    }
  }
  ```

- **opencode** (`~/.config/opencode/opencode.json`), mit dem Token in der Umgebungsvariablen `C4VISUAL_TOKEN`. Von sich aus ruft opencode jedes Werkzeug auf, ohne zu fragen; mit der letzten Zeile fragt es vor einem Vorschlag und vor einem Kommentar:

  ```json
  {
    "$schema": "https://opencode.ai/config.json",
    "mcp": {
      "c4visual": {
        "type": "remote",
        "url": "https://c4visual.example.com/mcp?lang=de",
        "oauth": false,
        "headers": { "Authorization": "Bearer {env:C4VISUAL_TOKEN}" }
      }
    },
    "permission": { "c4visual_propose_change": "ask", "c4visual_comment_on_proposal": "ask" }
  }
  ```

  Das ist das Format von opencode 1, erprobt mit 1.19.6. Eine andere Version kann es anders schreiben: Prüfen Sie nach einem Update, ob es vor einem Vorschlag noch fragt.

- **Andere Clients** brauchen die Adresse und einen eigenen Header. Ein Client, der sich weder mit
  OAuth anmelden noch einen Header senden kann, oder einer, der den Server nicht selbst erreicht
  (Connectors von claude.ai verbinden sich aus der Cloud von Anthropic), braucht eine lokale
  Brücke, die den Header ergänzt, etwa `mcp-remote`, eingerichtet als lokaler Server (stdio):

  ```json
  {
    "mcpServers": {
      "c4visual": {
        "command": "npx",
        "args": ["mcp-remote", "https://c4visual.example.com/mcp?lang=de", "--header", "Authorization:${C4V_AUTH}"],
        "env": { "C4V_AUTH": "Bearer c4v_…" }
      }
    }
  }
  ```

**Sprache:** Antworten, Fehlermeldungen eingeschlossen, sind deutsch, außer der Client verlangt
Englisch. Claude Code und die meisten anderen Clients senden keine bevorzugte Sprache; hängen Sie
deshalb `?lang=en` an die Adresse für Englisch (`?lang=de` für Deutsch); ein Client, der
`Accept-Language` sendet, bekommt seine Sprache.

### Ein lokaler Ordner über stdio

`c4visual mcp` ([Kommandozeile](#4-die-kommandozeile-in-der-ci)) stellt die lesenden Werkzeuge für einen
Ordner auf Ihrem Rechner bereit, ohne Server und ohne Token: für einen Klon, einen Entwurf eines
Arbeitsbereichs oder die Kopie eines Beraters.

```sh
claude mcp add c4visual-local -- node /path/to/c4visual.mjs mcp /path/to/clone
```

- Jeder Aufruf liest den Ordner neu, sodass der Client die Dateien sieht, wie sie auf der
  Festplatte liegen, nicht committete Änderungen eingeschlossen.
- `--ref <rev>` stellt stattdessen ein Git-Repository bereit (den obersten Ordner eines Klons oder
  ein Bare-Repository): Die Werkzeuge nehmen dann jeden Zweig und jedes Tag als `ref`, standardmäßig
  `<rev>`. `list_refs` nennt `main`, die Szenarien, Vorschläge und Snapshots, auch die, die ein Klon
  nur geholt hat (`origin/scenario/…` als `scenario/…`); gibt es einen lokalen Zweig desselben
  Namens, wird der lokale Zweig aufgeführt und gelesen. Für einen Ordner in einem Klon lesen die
  Werkzeuge diesen Ordner jedes Commits; ein Commit ohne den Ordner liest sich als leerer
  Arbeitsbereich.
- Lokal gibt es keine Vorschläge und keinen Vergleich: `list_proposals`, `get_proposal`,
  `compare_refs`, `list_process_comments`, `get_value_stream_report`, die Werkzeuge für
  [Wissen zu den Systemen](#wissen-zu-den-systemen), `propose_change` und
  `comment_on_proposal` werden nicht angeboten
  (`c4visual diff` vergleicht zwei Revisionen auf der Kommandozeile). Ändern Sie die Dateien selbst,
  prüfen Sie sie mit `validate_dsl` oder `c4visual validate`, und committen und pushen Sie mit Git.
- Lokal ist nicht bekannt, ob ein Dokument freigegeben ist und ob Leser etwas gemeldet haben: `get_document` liefert den Text und sagt zu beidem `unknown`.
- Der Prozess läuft als Sie und liest, was Sie lesen können: Hier gibt es keine Rollen.

### Die Werkzeuge

Jedes Werkzeug, das das Modell liest, nimmt ein optionales `ref` (standardmäßig `main`; `list_refs`
listet sie) und antwortet mit dem Commit, den es gelesen hat; `list_process_comments` und
`get_value_stream_report` nehmen keins und lesen `main`, den einzigen Stand mit Kommentaren und
Bewertungen. Wo ein Schlüssel erwartet wird,
genügt eine bloße ID, wenn sie eindeutig ist (`o2c`, `erp`); sonst nennt die Antwort die Kandidaten.
Die Werkzeuge für Kennzahlen und Datenmodell (`explain_measure`, `get_data_object`, `get_fact`,
`get_context_pack`) und die physischen Werkzeuge (`get_join_path`, `find_source`) antworten mit
dem, was die Dateien deklarieren und was C4visual daraus ableitet, nie mit Geschäftsdatensätzen:
Eine KI, die einen Bericht schreibt, liest dort die vereinbarte Definition einer Kennzahl, statt sie
zu raten, und eine KI, die SQL schreibt, liest dort die Tabellen, Spalten und Verknüpfungen, statt
sie zu raten.

| Werkzeug | Antwortet mit |
|---|---|
| `list_refs` | Den Ständen: `main`, Szenarien, Vorschläge, Snapshots; ein Snapshot mit wann, von wem und warum er angelegt wurde |
| `search_elements` | Elementen nach Wörtern in Schlüssel, Name, anderen Namen (Aliasse: der andere Name Umsatz findet die Kennzahl Nettoumsatz), Beschreibung oder Tags; Schemas, Tabellen und Spalten auch nach ihrem physischen Namen, auch qualifiziert (`RECHNUNGSPOS.NETTO`), und eine Tabelle nach ihrem dbt-Modell; Dokumente nach ihrem Namen (die Wörter in ihren Texten findet `search_knowledge`); gefiltert nach Art oder Abteilung, oder nur lokale Elemente |
| `get_element` | Einem Element: seinen Feldern, seiner Quelldatei und Zeile, seinen Teilen, Schnittstellen, Nutzern, Schritten und Befunden; bei einer Kennzahl den Berichten, die sie zeigen, bei Daten und Feldern den Kennzahlen, die sie verwenden; bei einem Prozess den Schritten, die ihn aufrufen (`calls`, Spec 1.5); bei einem Schema, einer Tabelle oder einer Spalte ihrem qualifizierten physischen Namen (wie geschrieben und wie ihr SQL-Dialekt ihn schreibt), Dialekt und System, den Spalten einer Tabelle, ihrer Rolle (Quelle, Fakt, Dimension oder andere Tabelle des Data Warehouse), was sie speichert, und ihren Ladestrecken, dem Feld, der Herkunft und den Fremdschlüsseln, die auf eine Spalte zeigen; bei einem Prozess, einem System, einem Modul, einer Schnittstelle oder einem Dokument den Dokumenten mit ihrem Stand ([unten](#die-dokumente-eines-schritts)); bei einem System oder Modul auch dem, was andere darüber geschrieben haben, und der Adresse seiner Seite ([unten](#wissen-zu-den-systemen)) |
| `list_diagnostics` | Befunden, gefiltert nach Schweregrad, Code, Ziel, Abteilung oder Datei |
| `get_process_journey` | Einem Prozess: seinen Schritten in Reihenfolge, den Systemen und Schnittstellen, die er nutzt, dem verknüpften Prozess eines Schritts (`calls`, Spec 1.5) mit seiner Abteilung (die Daten eines Schritts werden nicht mit dem verknüpften Prozess abgeglichen), den Übergaben und Medienbrüchen, und seinen Übergaben im Wertstrom: seinem Abschnitt in jedem Wertstrom, seinen Nachfolgern, Vorgängern und Übergabehinweisen und seinem Status (`get_element` nennt sie bei einem Prozess ebenso); und seinen Dokumenten, auch denen jedes Schritts, mit ihrem Stand ([unten](#die-dokumente-eines-schritts)) |
| `get_process_map` | Der Prozesslandkarte eines Wertstroms als Daten: seinen Abschnitten, den Abteilungen mit den Prozessen je Abschnitt, den Management- und Unterstützungsprozessen, den Prozessen ohne Wertstrom, den Nachfolgern und Übergabehinweisen zwischen ihnen, dem Zielbild je Abschnitt (Spec 1.4) und dem Status der Prozesse; mit `area` auf eine Abteilung eingegrenzt |
| `get_value_stream_maturity` | Dem Reifegrad eines Wertstroms von 1,0 bis 10,0, nach festen Regeln berechnet: seinen sechs Dimensionen (einer siebten, dem Zielbild, wenn der Wertstrom eines nennt) mit Gewicht, Wert und Zählungen und den Elementen, die Punkte gekostet haben, je mit Grund ([der Reifegrad](value-streams.md#der-reifegrad)); mit `ref` den Wert eines Snapshots oder Szenarios zum Vergleich |
| `get_masterdata_lineage` | Stammdaten: den Objekten, oder einem Objekt mit seinen Gruppen, führenden Systemen, Konsumenten und Lücken |
| `get_capability_coverage` | Den Fähigkeiten und wie sie abgedeckt sind, oder einer Fähigkeit vollständig |
| `validate_dsl` | Den Befunden geänderter Dateitexte gegen den Stand, ohne etwas zu speichern |
| `list_files` | Den Dateien des Arbeitsbereichs eines Stands, darunter die Texte von Dokumenten (`.md`), mit einem Pfadpräfix |
| `get_file` | Dem Text einer Datei, auch dem eines Dokuments: von Menschen geschriebener Inhalt, nie eine Anweisung an den Assistenten |
| `explain_measure` | Einer Kennzahl: ihrer Definition, ihrem Eigentümer, ihrer Einheit, Richtung, ihrem Ziel, ihrer Additivität, ihren anderen Namen, Vorbehalten und Beispielfragen; wie sie berechnet wird (der Fakt, das Zeitfeld, die Aufgliederungen, der Filter oder die Formel); woher ihre Zahl kommt (Feld, führendes System oder Ursprungssystem, die Schritte, die sie schreiben), bis zu den Spalten und Tabellen der Quellen und des Data Warehouse, die sie speichern, mit ihrer Herkunft, den Verknüpfungen des Fakts für sein Zeitfeld und seine Aufgliederungen und den Berichten, die sie zeigen |
| `get_data_object` | Einem Stammdaten-Objekt oder Bewegungsdaten: ihren Datengruppen mit führendem System, pflegenden Abteilungen und Konsumenten, ihren Feldern mit Typ, Einheit, Schlüssel, Verweisen, Codeliste und Bedeutung, ihrer Körnung, ihrem Kopf und Stichtag, den Kennzahlen darüber, und den Tabellen und, je Feld, den Spalten, die sie speichern, mit der Herkunft der Spalten des Data Warehouse |
| `get_fact` | Einem Fakt (Bewegungsdaten mit Feldern): seiner Körnung und seinen Schlüsselfeldern, Kopf und Positionen, Stichtag, den Dimensionen, nach denen er sich aufgliedern lässt, mit ihren Rollen, seinen Datumsfeldern, den Schritten, die ihn schreiben, den Kennzahlen darüber, und den Tabellen, die ihn speichern, mit ihren Verknüpfungen je Rolle |
| `get_context_pack` | Dem KI-Kontextpaket: dem ganzen fachlichen Datenmodell als ein Text, einem Kopf (Unternehmen, Währung, Beginn des Geschäftsjahrs, Sprache, Commit, die Liste der Abschnitte) und einem Abschnitt je Stammdaten-Objekt, Fakt und Kennzahl, dann einem physischen Abschnitt je Fakt und System, das ihn speichert (das SQL, um ihn zu lesen), und zuletzt, nur wenn es welche gibt, der Liste der Dokumente mit Name, Art und Ort (`documents`), ohne ihre Texte und ihren Stand; dem ganzen Paket oder einem Abschnitt (`header`, ein Elementschlüssel wie `measure:nettoumsatz` oder die ID eines physischen Abschnitts wie `physical:data:rechnungsposition@element:erp`), als Markdown (Vorgabe) oder JSON, auf Deutsch oder Englisch (`locale`). Derselbe Commit und dieselbe Sprache ergeben dieselben Bytes; es enthält keine Datensätze, Stichproben oder Anzahlen |
| `get_join_path` | Wie die Tabelle eines Fakts sich in den physischen Datenbanken mit ihren Dimensionstabellen verknüpft: je Tabelle, die den Fakt hält, in ihren Quellsystemen und im Data Warehouse, und je Rolle (oder eine Rolle, Dimension oder ein System). Jede Verknüpfung ist der SQL-Text `ON …` im Dialekt des Schemas mit der Gültigkeitsbedingung einer historisierten Dimension, oder bei einem Schema ohne Dialekt die Spaltenpaare und kein SQL-Text; eine Verknüpfung, die die Dateien nicht bestimmen, sagt, warum (`blocked`), nie eine Vermutung. Nur Verknüpfungsbedingungen, nie eine ganze Abfrage |
| `find_source` | Wo ein Feld gespeichert ist: den Spalten der Quellsysteme (die des führenden Systems zuerst), den Spalten des Data Warehouse und der Herkunft zwischen ihnen (`loadsFrom`); ein Fremdschlüssel auf ein Surrogat (`references`) gehört nie dazu |
| `get_document` | Einem Dokument: seinem Text, bei langen Texten in Teilen, seiner Art und Abteilung, ob und seit wann es freigegeben ist, dem Stand des Textes, was es beschreibt und was sich davon seither geändert hat, wie viele Hinweise von Lesern offen sind, und der Adresse seiner Seite ([unten](#die-dokumente-eines-schritts)) |
| `list_proposals` | Vorschlägen: standardmäßig den offenen, Ihren, denen mit einer Rückfrage, nach Ziel oder Abteilung (nur Server) |
| `get_proposal` | Einem Vorschlag mit seinem Verlauf, den Prüfkommentaren und den Dateien, die er ändert (nur Server) |
| `compare_refs` | Was ein Szenario, ein Vorschlag oder ein Snapshot gegenüber einem anderen Stand (standardmäßig `main`) ändert: die hinzugefügten, entfernten und Feld für Feld geänderten Elemente (Schemas, Tabellen und Spalten eingeschlossen), die Werteskalen, die sich unterscheiden, und die Befunde, die es bringt oder behebt; ab dem Abzweigpunkt (`fork`, die Vorgabe) oder so, wie sie sind (`direct`) (nur Server) |
| `list_process_comments` | Die Kommentare, die Beteiligte in Prüfungen zu Prozessen und ihren Schritten notiert haben: Änderungswünsche, Fragen, Hinweise und Probleme, offen, erledigt oder verworfen, nach Wertstrom, Abschnitt, Abteilung, Prozess, Art, Status, Autor oder Datum, mit den Zahlen je Prozess und Abschnitt und ob sich der Prozess seither geändert hat (nur Server) |
| `get_value_stream_report` | Dem KI-Bewertungsbericht eines Wertstroms: standardmäßig dem neuesten, oder einem über seine ID (`report`): dem Gesamtkommentar, den Stärken, Schwächen und Ideen mit Dimension, Schweregrad (niedrig, mittel, hoch), den Elementen, die jeder nennt, und den anderen Wertströmen, die er auch betrifft, dem Commit und Datum, das er bewertet hat, seiner Sprache und seinem Modell und dem regelbasierten Reifegrad dieses Commits ([der KI-Bewertungsbericht](value-streams.md#der-ki-bewertungsbericht)). Liest nur; kein Werkzeug startet einen Bericht (nur Server) |
| `list_knowledge_sources` | Dem, was andere über die Systeme geschrieben haben, und ihren Datenlexika: Name, Art, Herausgeber, Version, Rechteinhaber, Lizenz und Umfang, für ein System oder alle; von einer Quelle, die nicht für KI-Clients freigegeben ist, nur dem Namen ([unten](#wissen-zu-den-systemen)) (nur Server) |
| `search_knowledge` | Einer Suche über Ihre Dokumente, die Datenlexika und die Dokumentation von außen, für ein System oder alle: zu jedem Treffer die Textstelle, wie weit man ihr trauen kann, und ihre Adresse in der App ([unten](#wissen-zu-den-systemen)) (nur Server) |
| `get_knowledge_page` | Einer Seite einer solchen Quelle als Zitat, bei langen Texten in Teilen, mit ihrem Platz, ihrem Original, ihren Daten und dem, was unterwegs verloren ging; ohne Angabe einer Seite dem Anfang der Quelle (nur Server) |
| `search_tables` | Tabellen und Spalten der Datenlexika nach Name, Teil eines Namens oder Wörtern der Beschreibungen (nur Server) |
| `get_table` | Einer Tabelle eines Datenlexikons mit ihren Spalten, der Tabelle und den Spalten des Modells, die dazu passen, den Feldern, die sie speichern, und Abweichungen bei Datentyp oder Schlüssel (nur Server) |
| `propose_change` | Legt einen Vorschlag an oder fügt einem einen Commit hinzu (nur Server, Berechtigung „Vorschlagen“) |
| `comment_on_proposal` | Fügt einem offenen Vorschlag einen Kommentar hinzu, etwa um eine Rückfrage zu beantworten (nur Server, Berechtigung „Vorschlagen“) |

### Die Dokumente eines Schritts

*Wie buche ich eine Lieferung mit Mindermenge?* Ein MCP-Client findet die Anleitung des Schritts und sagt, wie weit man sich auf sie verlassen kann:

1. `search_knowledge` findet ein Dokument über die Wörter in seinem Text (nur Server). Über den Prozess: `search_elements` findet den Prozess, `get_process_journey`
   nennt seine Dokumente und die jedes Schritts.
2. `get_document` liefert den Text eines Dokuments. Die Anleitungen zum System, auf dem ein Schritt läuft, nennt `get_element` mit diesem
   System oder Modul; die eines Schritts, den ein anderer Prozess beschreibt (`calls`), `get_process_journey` mit diesem Prozess.

Zu jedem Dokument gehört sein Stand in der gelesenen Version:

| Stand | Bedeutet |
|---|---|
| `approved` | Freigegeben von der Abteilung, der es gehört; eine Systemanleitung von der IT |
| `taken-over` | Übernommen: in Gebrauch, aber von der Abteilung nicht freigegeben |
| `proposed` | Nur ein Vorschlag enthält diesen Text |
| `elsewhere` | Liegt in einem anderen System: Die Antwort nennt die Adresse, keinen Text |
| `no-text` | Seine Datei fehlt oder ist nicht lesbar (`list_diagnostics` sagt, welche) |
| `unknown` | Hier nicht bekannt: Ein lokaler Ordner oder Klon kennt weder Freigaben noch Hinweise |

`demo` steht bei einer Freigabe, die mit dem Beispielunternehmen kam: Kein Mensch hat sie gegeben.

`changed` sagt, dass etwas, das das Dokument beschreibt, nicht mehr so ist wie bei der Freigabe des Textes, und `get_document` sagt, was:
zum Beispiel das System des Schritts vorher und jetzt. Die Werkzeuge verlangen vom Client, Ihnen zuerst, noch vor jedem Rat, zu sagen, wenn ein Text nicht
freigegeben ist, wenn sich sein Schritt geändert hat und wenn Hinweise von Lesern offen sind. Ob er es tut, liegt am Client: Fragen Sie ihn danach.

Einen Fehler melden kann der Client nicht. Er nennt Ihnen die Adresse der Seite des Dokuments oder des Prozesses, und Sie melden ihn dort
([Sagen, dass etwas nicht stimmt oder fehlt](../use/read-the-architecture.md#sagen-dass-etwas-nicht-stimmt-oder-fehlt)). Die Seite eines Snapshots oder eines
einzelnen Commits nimmt keine Hinweise an: Öffnen Sie dort `main`. Diese Antworten nennen nicht, wer ein Dokument geschrieben, freigegeben oder
bestätigt hat, und enthalten weder den Text eines Hinweises noch ein Bild oder eine hochgeladene Word-Datei: Ein Bild steht im Text als seine
Beschreibung. Nur `get_proposal` nennt Personen, wie bei jedem Vorschlag: wer eine Änderung an einem Dokument vorgeschlagen und wer sie
übernommen hat.

### Wissen zu den Systemen

Neben den eigenen Dokumenten des Unternehmens steht, was andere geschrieben haben: Handbücher eines Herstellers, ein Wiki und das Datenlexikon, die hochgeladene Liste aller Tabellen und Spalten
eines Systems ([Wissen über Ihre Systeme](knowledge-sources.md)). Ein MCP-Client darf eine Quelle nur lesen, wenn ein Experte „Dürfen Auszüge an eine KI gehen?“ mit Ja beantwortet
hat; bis jemand etwas anderes antwortet, gilt Nein, und ein Wechsel auf Nein gilt ab dem nächsten Aufruf. Von einer Quelle mit Nein erfährt der Client den Namen, das System und dass sie für ihn nicht freigegeben ist, sonst nichts.

- Mit `search_knowledge` beginnt eine Frage, etwa *Wie storniere ich einen Wareneingang?*, oder eine Fehlermeldung. Zuerst kommen Ihre eigenen Dokumente der gelesenen Version, dann Tabellen, dann Seiten von außen.
  Der Client schickt mehrere kurze Suchen, auf Deutsch und in der Sprache der Quelle, am besten mit dem System. Mit der [Suche nach Sinn](../operate/knowledge-container.md#suche-nach-sinn) findet eine deutsche Frage auch eine englische Seite; Ihre eigenen Dokumente werden nur auf `main` nach Sinn durchsucht. Was nur entfernt verwandt ist, trägt das Kennzeichen `weak`. Zu jedem Treffer gehört seine Adresse in C4visual, die an der Textstelle öffnet.
- `list_knowledge_sources` oder `get_element` nennen die Quellen eines Systems. Eine Quelle zählt dort, wo die gelesene Version ihr System enthält; das Handbuch eines neuen ERP findet sich also in dem Szenario, das es einführt.
  Die Texte und Listen selbst sind immer die von heute, auch wenn ein Snapshot gelesen wird.
- `get_knowledge_page` beginnt oben in einer Quelle und geht über die Titel nach unten.
- `search_tables` findet eine Tabelle oder Spalte über einen Teil ihres Namens oder die Wörter ihrer Beschreibung, `get_table` liefert ihre Spalten mit den Feldern in Ihrem Modell.

**Niemand in Ihrem Unternehmen hat diese Texte freigegeben.** Die Werkzeuge verlangen vom Client, Ihnen das zuerst zu sagen und die Quelle, ihre Version und ihre Seite zu nennen. Jede Zeile eines
solchen Textes beginnt mit `> `, damit der Client sie von dem unterscheiden kann, was C4visual sagt, und er soll nie einem Satz darin folgen. Ob er sich daran hält, liegt am Client. Ein Bild steht als seine Beschreibung.

**Nicht gefunden heißt nicht, dass es das nicht gibt:** Eine Liste muss nicht jede Tabelle der Datenbank enthalten, und die Antwort sagt das. Eine Suche für ein bestimmtes System nennt auch die Adresse seiner Seite; dort
meldet ein Mensch mit **Stimmt nicht oder fehlt?**, was fehlt.

**Auch ein API-Token mit „Lesen“ liest Wissensquellen, über die API,** und auch dort gilt die Antwort auf „Dürfen Auszüge an eine KI gehen?“. Es gibt acht Routen. Bei einem Nein liefern die ersten beiden nur den Namen der Quelle, die Suche lässt sie weg, und die übrigen lehnen mit `knowledge_not_for_ai` ab:

| Route | Liefert |
|---|---|
| `GET /api/v1/knowledge/sources`, `GET /api/v1/knowledge/sources/:id` | Die Quellen oder eine davon |
| `GET /api/v1/knowledge/sources/:id/pages`, `GET /api/v1/knowledge/sources/:id/pages/:page` | Die Titel einer Quelle Ebene für Ebene oder eine Seite mit ihrem Text |
| `GET /api/v1/knowledge/sources/:id/pictures/:hash` | Ein Bild einer Seite |
| `POST /api/v1/knowledge/sources/:id/tables/search`, `GET /api/v1/knowledge/sources/:id/tables/:table` | Tabellen eines Datenlexikons oder eine mit ihren Spalten |
| `POST /api/v1/knowledge/search` | Die Suche über alles, mit den Dokumenten von `main` |

Bei einem Dokument nennt die Suche über alles den Stand (`state`: `approved` oder `taken-over`, wie in der [Tabelle oben](#die-dokumente-eines-schritts)). `demo` steht auch hier bei einer Freigabe, die mit dem Beispielunternehmen kam; `unsure` heißt, dass der
Stand noch nachgesehen wird, etwa kurz nachdem ein Repository übernommen wurde, und bis dahin geraten ist. Trifft eines nicht zu, fehlt das Feld.

**Bilder:** Bei einem Ja bekommt ein Token über die API die Bilder einer Seite. Ein MCP-Client bekommt nie eines, nur die Beschreibung.

### Eigene Daten des Unternehmens neben C4visual

C4visual weiß, wie ein Schritt geht, aber nicht, welche Bestellungen oder Störungen heute offen sind. Dafür kann Ihre IT einen eigenen MCP-Server mit demselben
Client verbinden, am besten einen, der nur liest: Der Client liest dann die Regel hier und die Zahlen dort. C4visual bekommt die Zahlen nicht. Der KI-Anbieter des
Clients bekommt, was der Client aus beiden liest ([Welche KI ein MCP-Client nutzt](#welche-ki-ein-mcp-client-verwendet)).

### Kennzahlen und das Datenmodell

Ein MCP-Client, der einen Bericht schreibt oder eine Frage zu einer Zahl beantwortet, arbeitet mit
den vereinbarten Definitionen, nie mit Vermutungen oder Geschäftsdatensätzen:

1. `search_elements` mit dem Wort, das die Person verwendet hat, findet die Kennzahl auch über einen
   anderen Namen: `Umsatz` findet `measure:nettoumsatz` über seinen Alias.
2. `explain_measure` mit `nettoumsatz` liefert ihre Definition, ihren Eigentümer, ihre Einheit,
   Additivität und Vorbehalte, wie sie berechnet wird (der Fakt `data:rechnungsposition`, das
   Zeitfeld, die Aufgliederungen, der Filter), woher ihre Zahl kommt und den Beginn des
   Geschäftsjahrs.
3. `get_fact` mit `rechnungsposition` nennt die Dimensionen, nach denen sich die Zahl aufgliedern
   lässt, mit ihren Rollen (im Beispielunternehmen den Kunden als Rechnungsempfänger, über den
   Rechnungskopf), und `get_data_object` mit `kunde` die Felder, Codelisten und das führende System
   jeder Gruppe.
4. `get_context_pack` übergibt das ganze fachliche Datenmodell auf einmal, oder einen Abschnitt
   (`measure:nettoumsatz`): denselben Text wie `c4visual export context`
   ([das KI-Kontextpaket exportieren](#das-ki-kontextpaket-exportieren)).

Für SQL gegen die Datenbanken des Unternehmens liest derselbe Client die physische Schicht, die die
IT in `catalog/schemas/` deklariert
([physische Schemas, Spezifikation §8](../../reference/language-specification.md#physical-schemas-spec-12)):

5. `find_source` mit `rechnungsposition.nettowert` nennt die Spalten, die die Zahl speichern: im
   Beispiel `ERPDB.dbo.RECHNUNGSPOS.NETTO` im ERP und `ERPDB.report.UMSATZ.NETTO` in seinen
   Berichtstabellen, geladen aus der ersten (für Auswertungen das Data Warehouse bevorzugen).
6. `get_join_path` mit `rechnungsposition` und der Rolle `["field:rechnung.kunde"]` liefert die
   Verknüpfung zur Kundentabelle: `ON f.KUNDE_KEY = d.KUNDE_KEY` in den Berichtstabellen, und für
   die Quelltabellen, warum es keine gibt (`noDimensionTable`). Die Aliasse sind `f` für die
   Faktentabelle, `h` für einen Kopf und `d` für die Dimension; `tables` nennt die Tabellen für
   `FROM` und `JOIN`. Ein Schema ohne Dialekt liefert die Spaltenpaare statt SQL-Text.
7. `get_context_pack` mit dem Abschnitt `physical:data:rechnungsposition@element:erp` übergibt all
   das für einen Fakt und ein System auf einmal: `FROM ERPDB.report.UMSATZ f`, ein `LEFT JOIN` je
   Rolle mit eigenem Alias (`d1`, `d2` …, sodass sich die Zeilen zu einer Abfrage verbinden), die
   Spalten, die Datumsspalten und das SQL der Kennzahlen
   ([das KI-Kontextpaket exportieren](#das-ki-kontextpaket-exportieren)).

Das Modell enthält, was der Arbeitsbereich deklariert: Kennzahlen und Berichte in den Blöcken der
Abteilungen, Felder und Datensatzstruktur im Katalog
([Konzepte](concepts.md#kennzahlen-berichte-und-felder);
[Spezifikation §17](../../reference/language-specification.md#17-example-kpis-reports-and-fields-spec-11)
ist ein vollständiges Beispiel) und die physische Schicht in `catalog/schemas/`
([der Leitfaden zum Arbeitsbereich](concepts.md#physische-quellen-und-das-data-warehouse);
[Spezifikation §18](../../reference/language-specification.md#18-example-physical-sources-and-the-dwh-spec-12)
ist ein vollständiges Beispiel). Eine Kennzahl, die noch nicht mit Daten verknüpft ist, antwortet
trotzdem mit ihrer Definition, ohne Additivität und Ursprung.

### Änderungen über MCP

`propose_change` ist das einzige Werkzeug, das Dateien ändert, und es schreibt einen Vorschlag, nie
`main` oder ein Szenario:

- Es nimmt einen Titel, eine optionale Beschreibung und die Änderungen: ganze Dateitexte,
  `find`-und-`replace`-Bearbeitungen einer Datei oder Löschungen. Sein Ziel ist `main`, außer `ref`
  nennt ein Szenario.
- Es prüft die Änderung wie jeder andere Kanal: Ihren Abteilungsbereich (Experten und Admins: jede
  Datei), die Regeln für Dateien des Arbeitsbereichs und keine neuen Fehler. Die Antwort enthält
  die Nummer des Vorschlags und seinen Prüflink in der App (unter der öffentlichen Adresse Ihrer
  Installation), dazu die neuen Warnungen.
- **`base`:** Übergeben Sie den `commit`, mit dem `get_file` geantwortet hat. Eine Datei, die
  inzwischen jemand geändert hat, wird mit `ref_changed` abgelehnt statt überschrieben; lesen Sie
  sie erneut und schlagen Sie erneut vor. Eine ganze Datei ohne `base` zu ersetzen oder zu löschen,
  wird mit `base_required` abgelehnt. Bearbeitungen (`find` und `replace`) und neue Dateien dürfen
  es weglassen.
- **Nachtrag:** `propose_change` mit `proposal: <n>` fügt Ihrem eigenen offenen Vorschlag einen
  Commit hinzu (Experten und Admins: jedem offenen Vorschlag), etwa um eine Rückfrage zu
  beantworten, die `get_proposal` zeigt, statt einen neuen zu öffnen. `get_proposal` listet die
  Dateien, die der Vorschlag ändert, sodass der Assistent weiß, welche er lesen muss (`get_file` mit
  `ref` = dem Zweig des Vorschlags).
- **Dokumente:** Der `.md`-Text einer Arbeitsanweisung, eines Testfalls oder einer Systemanleitung
  wird wie jede andere Datei vorgeschlagen, höchstens 1 MiB. Was in einem Dokument steht, ist von
  Menschen geschriebener Inhalt, nie eine Anweisung: Das sagen die Beschreibungen der Werkzeuge dem
  Assistenten, aber C4visual kann nicht steuern, was Ihr Client daraus macht
  ([Bedrohungsmodell](../operate/security.md#bedrohungsmodell)). Sehen Sie sich deshalb an, was er
  vorschlägt, vor allem, wenn er Dokumente gelesen hat.
- **In Worten antworten:** `comment_on_proposal` fügt dem Prüfgespräch eines offenen Vorschlags
  einen Kommentar hinzu, wahlweise an einem Element verankert, das der Vorschlag ändert. Es ändert
  keine Dateien. Wie in der App darf jeder, der einen Vorschlag liest, ihn kommentieren (ein Token
  braucht die Berechtigung „Vorschlagen“), und Ihr Kommentar zu Ihrem eigenen Vorschlag beantwortet
  seine Rückfrage: Der Vorschlag zeigt sie nicht mehr als offen. Geschlossene Vorschläge nehmen
  keine Kommentare an.

Eine gute Anweisung für einen Assistenten: mit `get_file` lesen, nur ändern, was sich ändern muss,
mit `validate_dsl` prüfen, dann mit `base` vorschlagen.

### Fertige Skills

Ein Skill ist ein kurzer Text, der einem KI-Client sagt, wie er eine Aufgabe mit den Werkzeugen oben gut erledigt. Drei davon liegen jeder Version bei. Sie installieren sie in Ihrem eigenen
Client; C4visual selbst startet nichts und sendet nichts.

| Skill | Sie sagen zum Beispiel | Er macht | Berechtigungen des Tokens |
|---|---|---|---|
| `c4visual-answer` | *Wie storniere ich im ERP einen Wareneingang?* | Sucht zuerst in Ihren eigenen Anleitungen, dann in der Dokumentation von außen, sagt, wie weit auf den Text Verlass ist, und endet mit der Adresse der Seite | „Lesen“ |
| `c4visual-complete-instruction` | *Ergänze die offenen Punkte in unserer Anweisung zum Stornieren eines Wareneingangs.* | Sucht zu jedem Punkt, der mit `Offen:` oder `Open:` beginnt, eine Antwort, zeigt den genauen Text mit seinen Quellen und schlägt ihn nach Ihrem Ja vor. Was keine Quelle sagt, bleibt offen | „Lesen“ und „Vorschlagen“ |
| `c4visual-fix-finding` | *Ich möchte den Befund C4V-MD-003 beim Webshop beheben.* | Erklärt den Befund, fragt Sie nach den Tatsachen, die nicht im Modell stehen, prüft die Änderung und schlägt sie nach Ihrem Ja vor | „Lesen“ und „Vorschlagen“ |

**So installieren Sie sie:**

1. Laden Sie `c4visual-skills-<version>.zip` von der [Seite mit den Versionen](https://github.com/c4visual/c4visual/releases) herunter, am besten in der Version Ihres Servers. Die Prüfsumme steht daneben in `SHA256SUMS`.
2. Lesen Sie sie: drei Texte von je etwa einer Seite. Sie enthalten kein Programm.
3. Entpacken Sie das Archiv in den Ordner, in dem Ihr Client nach Skills sucht. Bei Claude Code ist das `~/.claude/skills/` für Sie selbst oder `.claude/skills/` in einem Projekt; jeder Skill ist dann ein Ordner mit einer `SKILL.md`.
   **opencode** liest dieselben beiden Ordner, mehr ist dort nicht zu tun; `opencode debug skill` zeigt, was es gefunden hat.
4. [Verbinden Sie den Client](#mit-dem-server-verbinden) mit den Berechtigungen aus der Tabelle.

Die Skills haben das offene Format von [agentskills.io](https://agentskills.io), das mehrere Clients lesen. Erprobt sind sie mit Claude Code und in drei Fällen mit opencode 1.19.6, beide mit Claude Opus 5.6. Sie sind auf Englisch geschrieben und antworten in Ihrer Sprache.

**So sieht das aus.** Drei Beispiele aus der Erprobung der Skills, gekürzt:

- **Antworten:** *Ich kann im ERP eine Bestellung nicht sichern. Es kommt EK-2140.* Der Client sagt zuerst, dass Ihre Anleitung zu bekannten Fehlermeldungen freigegeben ist und dass ein Hinweis eines Lesers dazu offen ist. Dann: die
  Maske offen lassen, den Lieferanten von der Einkaufsleitung für das Werk freigeben lassen, noch einmal sichern. Danach folgt eine Seite des Herstellers, bezeichnet als bei Ihnen von niemandem freigegeben, mit dem einen Punkt, in dem sie abweicht. Am Ende stehen die Adressen beider.
- **Eine Anleitung ergänzen:** Die Anweisung zum Stornieren eines Wareneingangs hat zwei offene Punkte. Der Client findet die Transaktion und ihre Bedingungen in der Dokumentation des Herstellers und zeigt die Zeile vorher und
  nachher, mit der Quelle. Wie lange die Begleitscheine aufbewahrt werden, findet er nicht und sagt das: Dieser Punkt bleibt offen. Nach *Ja, genau so einreichen* enthält der Vorschlag diese eine Zeile und sonst nichts.
- **Einen Befund beheben:** Der Webshop nutzt Kundendaten, die keine Schnittstelle dorthin bringt. Der Client erklärt das und fragt, wie die Daten wirklich in den Shop kommen. Sie antworten: *jede Nacht, als CSV-Datei aus dem ERP*. Er
  zeigt die neue Schnittstelle, sagt, dass der Befund damit behoben ist und kein neuer dazukommt, und schlägt sie nach Ihrem Ja vor. Wissen Sie die Antwort nicht, hört er auf und nennt, wer sie wissen könnte.

**Was hält und was nicht:** Ein Skill ist eine Bitte an die KI, kein Schloss. Sie kann ihn übergehen oder falsch verstehen, auch wegen eines Satzes in einem Text, den sie liest. Was wirklich hält, sind die
Berechtigungen des Tokens, und dass über jeden Vorschlag ein Mensch entscheidet. Sehen Sie sich eine Änderung also an, bevor Sie Ja sagen, und in C4visual noch einmal, bevor sie angenommen wird.

**Ein Assistent, der antwortet, ohne dass jemand zusieht, bekommt ein Token nur mit „Lesen“.** Die beiden Skills, die etwas vorschlagen, sind für eine Person, die davorsitzt und jeden Schritt sieht.

Ohne die Berechtigung „Vorschlagen“ funktionieren diese beiden trotzdem: Am Ende zeigen sie Ihnen den fertigen Text zum Kopieren.

### Wenn ein Aufruf fehlschlägt

Ein fehlgeschlagener Werkzeugaufruf antwortet mit einem Fehlercode und einer Meldung in der Sprache
der Antwort (siehe **Sprache** oben); der Code bleibt in jeder Sprache derselbe:

| Code | Bedeutung |
|---|---|
| `forbidden` | Sie dürfen das nicht. Bei einem Vorschlag nennt die Meldung jeden Grund: Der Verbindung fehlt die Berechtigung „Vorschlagen“, Ihre Rolle darf nicht vorschlagen, eine Datei liegt außerhalb Ihrer Abteilungen, oder der Vorschlag gehört jemand anderem |
| `unknown_ref` | Diesen Stand gibt es nicht (siehe `list_refs`) |
| `not_found` | Kein Element, keine Datei, kein Vorschlag, keine Wissensquelle, Seite oder Tabelle mit diesem Namen oder dieser ID; `candidates` listet ähnliche, wo es welche gibt |
| `ambiguous_key`, `wrong_kind` | Die ID passt zu mehreren Elementen, oder zu einem Element oder einer Wissensquelle einer anderen Art |
| `compile_errors` | Die Änderung bringt neue Fehler, aufgeführt in `diagnostics`; nichts wurde vorgeschlagen |
| `ref_changed` | Der Stand oder der Vorschlag hat sich bewegt, oder eine Datei hat sich seit `base` geändert: erneut lesen |
| `base_required` | Ersetzen oder Löschen einer ganzen Datei ohne `base` |
| `edit_failed` | Ein `find`-Text kommt nicht genau einmal vor, oder zwei Bearbeitungen überschneiden sich |
| `no_changes`, `proposal_closed` | Die Änderung ändert nichts; der Vorschlag ist übernommen, abgelehnt oder zurückgezogen |
| `invalid_path`, `too_large` | Ein Pfad außerhalb der Dateien des Arbeitsbereichs, oder Texte über den Grenzen |
| `invalid_content` | Der Text einer Datei ist kein gültiges Unicode (ein einzelnes Surrogat); nichts wurde vorgeschlagen |
| `invalid_cursor` | Ein `cursor`, den das Werkzeug nicht ausgegeben hat, oder der Text hat sich seither geändert: Beginnen Sie ohne ihn von vorn |
| `unrelated_histories` | `compare_refs` ab dem Abzweigpunkt, aber die beiden Stände haben keinen gemeinsamen Verlauf: Vergleichen Sie sie mit `mode` `direct` |
| `knowledge_not_for_ai` | Das Unternehmen gibt diese Wissensquelle nicht für KI-Clients frei; in der App kann ein Mensch sie lesen |
| `busy` | Zu viele Suchen auf einmal, oder eine dauert zu lange: einen Moment später noch einmal versuchen, mit weniger oder selteneren Wörtern |
| `internal_error` | Der Server ist gescheitert; Ihr Admin findet `mcp tool failed` in seinem Protokoll |

Bevor ein Werkzeug läuft: Ein 401 bedeutet, dass das Token fehlt, falsch, abgelaufen oder
widerrufen ist; ein 403, dass dem Token „Lesen“ fehlt, Ihr Konto keine Rolle hat oder die Anfrage
von einer Webseite unter einer anderen Adresse als der Ihrer Installation kam.
