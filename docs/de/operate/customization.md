# C4visual anpassen

<p class="lead">Legen Sie fest, wie C4visual in Ihrem Unternehmen aussieht und sich verhält: wer was darf, Ansichtsmodi und Sprachen, Grenzen, Sitzungen und das Protokoll, Git und die MCP-Anmeldung, womit der Arbeitsbereich beginnt, Farben und das Erscheinungsbild Ihres Unternehmens.</p>

Die Installation selbst steht unter [C4visual installieren](install.md), die
Anmeldung unter [Anmeldung und Rollen](sign-in.md), jede Variable unter
[Konfiguration](../../reference/configuration.md).

Beschriftungen der Oberfläche stehen in `„…“`, so wie die deutsche Oberfläche sie zeigt.

## Wo die Einstellungen liegen

Drei Arten von Einstellungen, drei Orte:

- **Die Umgebung des Servers**, in `.env` neben `compose.yaml`. Jede Variable ist in
  [`.env.example`](../../../.env.example) erklärt; ein leerer Wert gilt als nicht gesetzt, es gilt
  also die Voreinstellung. Der Server liest die Variablen beim Start und prüft jede: Ein ungültiger
  Wert hält ihn an, mit einer Meldung, die die Variable nennt (`docker compose logs c4visual`, die
  Zeilen unter `Invalid configuration:`). Die Zeilen danach sagen, wo Sie es beheben: `.env` für
  Compose, `apps/server/.env` für die lokale Entwicklung und diese Seite für einen Wert
  `C4V_BRAND_*`.
- **Die App**, für das, was ein Admin dort vergibt (Rollen-Zuordnungen, direkte Rollen, die
  eingeschalteten Bereiche und die Farbprofile), und für das, was jede Person für sich selbst wählt (Ansichtsmodus, Sprache,
  Farbschema, Farbprofil).
- **Der Arbeitsbereich**, im Unternehmens-Repository: `c4visual.json` enthält die Sprache des
  Arbeitsbereichs (`defaultLocale`), seine Währung, den Beginn des Geschäftsjahrs und wer bei fehlenden
  Arbeitsanweisungen gewarnt wird
  ([Settings in the workspace](../../reference/configuration.md#settings-in-the-workspace)).

### Auf einen Blick

| Einstellung | Wo | Voreinstellung | Abschnitt |
|---|---|---|---|
| Rollen und Abteilungsbereich | Die App: Administration, aus IdP-Gruppen | Keine Rolle, kein Zugriff | [Rollen und Abteilungsbereich](#rollen-und-abteilungsbereich) |
| Ansichtsmodus | Jede Person, in der oberen Leiste | Aus der Rolle | [Ansichtsmodi](#ansichtsmodi) |
| Funktionen ein oder aus | Die App: Administration → „Funktionen“ | Alles ist an | [Funktionen ein oder aus](#funktionen-ein-oder-aus) |
| Sprache | Jede Person (App); `--lang` (Kommandozeile); die Anzeigesprache (VS Code) | Die Sprache des Browsers, sonst die des Arbeitsbereichs (`defaultLocale`), sonst Deutsch | [Sprachen](#sprachen) |
| Grenzen für Uploads | `C4V_UPLOAD_MAX_MB`, `C4V_UPLOAD_MAX_FILES` | 20 MB, 2000 Dateien | [Uploads](#uploads) |
| Grenzen für Bilder | `C4V_PICTURE_MAX_MB`, `C4V_DOCUMENT_PICTURES_MAX_MB` | Je 10 MB, zusammen 2000 MB | [Bilder von Dokumenten](#bilder-von-dokumenten) |
| Grenzen für Wissensquellen | `C4V_KNOWLEDGE_MAX_PAGES`, `C4V_KNOWLEDGE_TEXT_MAX_MB`, `C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB`, `C4V_KNOWLEDGE_PICTURES_MAX_MB`, `C4V_KNOWLEDGE_FILE_MAX_MB`, `C4V_KNOWLEDGE_FILES_MAX`, `C4V_KNOWLEDGE_ZIP_MAX_FILES`, `C4V_KNOWLEDGE_ZIP_MAX_MB`, `C4V_KNOWLEDGE_DICTIONARY_MAX_MB`, `C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS` | 20.000 Seiten und 1000 MB Bilder je Quelle; 250 MB Text und 3000 MB Bilder zusammen; 100 MB je Datei, 200 Dateien je Quelle; 50.000 Dateien und 1024 MB je Zip-Datei; 100 MB und 1.000.000 Spalten je Tabellenliste | [Wissensquellen](#wissensquellen) |
| Grenze für Git-Pushs | `C4V_GIT_MAX_PUSH_MB` | 100 MB | [Git-Pushs](#git-pushs) |
| Kompilieren | `C4V_COMPILE_WORKERS`, `C4V_COMPILE_WORKER_MEMORY_MB`, `C4V_COMPILE_CACHE_KEEP`, `C4V_COMPILE_CACHE_MAX_AGE_DAYS` | CPUs minus eins (1 bis 4), keine Speichergrenze, 100 Zeilen, 7 Tage | [Kompilieren](#kompilieren) |
| Dauer einer Sitzung | `C4V_SESSION_TTL_HOURS` | 12 Stunden | [Sitzungen](#sitzungen) |
| Aufbewahrung des Protokolls | `C4V_AUDIT_RETENTION_DAYS` | 365 Tage | [Aufbewahrung des Protokolls](#aufbewahrung-des-protokolls) |
| Git-Zugriff ein oder aus | `C4V_GIT_HTTP` | Ein | [Git-Zugriff ein oder aus](#git-zugriff-ein-oder-aus) |
| MCP-Anmeldung ein oder aus | `C4V_MCP_OAUTH` | Ein | [MCP-Anmeldung ein oder aus](#mcp-anmeldung-ein-oder-aus) |
| Beginn des Arbeitsbereichs | Die App (Upload, Beispielunternehmen, „Eigenes Unternehmen anlegen“) oder `c4visual init` | Ein leeres Repository | [Womit der Arbeitsbereich beginnt](#womit-der-arbeitsbereich-beginnt) |
| Warnungen bei fehlenden Arbeitsanweisungen | Die App: Administration → „Arbeitsanweisungen“, gespeichert in `c4visual.json` | „Automatisch“: sobald eine Abteilung eine eigene Arbeitsanweisung hat | [Warnungen bei fehlenden Arbeitsanweisungen](#warnungen-bei-fehlenden-arbeitsanweisungen) |
| Wo Leser Hilfe bekommen | Die App: Administration → „Hinweise“ | Nichts: die Zeile fehlt | [Hilfe für Leser](#hilfe-für-leser) |
| Name des Unternehmens | `C4V_BRAND_NAME` | Keiner | [Erscheinungsbild des Unternehmens](#erscheinungsbild-des-unternehmens) |
| Logo des Unternehmens | `C4V_BRAND_LOGO_FILE` | Das Zeichen von C4visual | [Erscheinungsbild des Unternehmens](#erscheinungsbild-des-unternehmens) |
| Akzentfarbe | `C4V_BRAND_ACCENT` | Das Blau von C4visual | [Erscheinungsbild des Unternehmens](#erscheinungsbild-des-unternehmens) |
| Farben von „Einfärben nach“ | Die App: Administration → „Farben“; jede Person wählt ein Profil | „Standard“ | [Farben](#farben) |

### Eine Änderung übernehmen

- **Eine Variable in `.env`:** Ändern Sie sie, dann `docker compose up -d`. Compose legt den
  Container `c4visual` mit der neuen Umgebung neu an; offene Sitzungen bleiben erhalten (sie liegen
  in der Datenbank). Prüfen Sie `docker compose ps` und, wenn der Dienst immer wieder neu startet,
  `docker compose logs c4visual` auf die Variable, die der Server abgelehnt hat.
- **Eine Datei, die der Server beim Start liest** (das Logo): `docker compose restart c4visual`.
  Die Umgebung hat sich nicht geändert, `docker compose up -d` allein würde also den laufenden
  Container behalten.
- **Was die App zeigt** (das Erscheinungsbild): Die App liest es, wenn eine Seite lädt; die Leute
  sehen eine Änderung also, nachdem sie die Seite neu geladen haben.

## Rollen und Abteilungsbereich

Für Rollen gibt es keine Umgebungsvariable: Ein Admin ordnet in der App IdP-Gruppen Rollen zu oder
gibt einer Person direkt eine Rolle. [Anmeldung und Rollen](sign-in.md) enthält den
vollständigen Leitfaden; kurz gefasst:

- **Vier Rollen** ([Die vier Rollen](sign-in.md#die-vier-rollen)): `viewer` liest alles,
  kommentiert und meldet Fehler ohne Namen, `keyuser` schlägt außerdem Änderungen für die eigenen Abteilungen vor, setzt den
  Status ihrer Prozesse und gibt ihre Dokumente direkt frei, `expert` ändert das ganze Modell, prüft Vorschläge und pflegt die Wissensquellen, `admin`
  führt außerdem die Administration (Rollen, lokale Konten, der KI-Assistent, E-Mail, Farbprofile,
  Warnungen bei fehlenden Arbeitsanweisungen, Bilder, Hilfe für Leser, welche Bereiche an sind, der Wissens-Container).
  Die höchste Rolle, die eine Person hat, gilt.
- **Der Abteilungsbereich** gilt nur für Key-User: Ein Key-User schlägt Änderungen an den Dateien
  seiner Abteilungen vor (`departments/<id>/`, wobei `<id>` die ID der Abteilung ist), per
  Formular, Prozess-Editor, Upload oder Interview, und darf seine Abteilung als pflegende Abteilung
  einer Attributgruppe der Stammdaten (`maintainedBy`) hinzufügen oder entfernen und die Felder der
  Daten seiner Abteilung hinzufügen und beschreiben
  ([ADR-0041](../../adr/0041-keyuser-fields-of-department-data.md)); den Status und die
  Kommentarstatus der Prozesse seiner Abteilungen setzt er direkt. Zwei Key-User-Zuordnungen für
  eine Person addieren sich.
- **Das Lesen ist nicht nach Abteilung eingeschränkt.** Jede Person mit einer Rolle liest das ganze
  Unternehmensmodell. Eine Person ohne Rolle landet auf „Meine Interviews“, nur mit ihren eigenen
  Einladungen und ihrem Verlauf; ohne Einträge erklärt die Seite die fehlende Rolle. Ein Link in den
  Arbeitsbereich zeigt die Seite „Kein Zugriff“.
- **Wo Sie sie festlegen:** [Gruppen Rollen zuordnen](sign-in.md#gruppen-rollen-zuordnen)
  für die IdP-Gruppen (welcher Claim sie trägt: `C4V_OIDC_GROUPS_CLAIM`, Voreinstellung `groups`)
  und [Direkte Rollen](sign-in.md#direkte-rollen) für die wenigen Personen außerhalb der
  Gruppen.

## Ansichtsmodi

Der „Ansichtsmodus“ in der oberen Leiste entscheidet, wie viel technisches Detail die Ansichten
zeigen: „Management“ das unternehmensweite Bild ohne IDs oder Protokolle, „Key-User“ die Prozesse,
Systeme und Stammdaten einer Abteilung, „Expert“ alles bis hinunter zur Quelle in den Dateien. Der
[Leitfaden zum Lesen](../use/read-the-architecture.md#wählen-wie-viel-detail-sie-sehen) beschreibt
sie für die Leserinnen und Leser.

- **Ein Modus ist eine Darstellung, keine Berechtigung.** Was eine Person sehen und ändern darf,
  entscheidet ihre Rolle auf dem Server, in jedem Modus gleich; schaltet ein Viewer auf „Expert“,
  sieht er mehr Detail, aber keine Aktion wird freigeschaltet.
- **Der Startmodus folgt der Rolle:** Viewer und Admins beginnen in „Management“, Key-User in
  „Key-User“, Experten in „Expert“. Jede Person wechselt frei; C4visual speichert die Wahl mit
  ihrem Konto (in der Datenbank, `user_preferences`), sodass es nach der Anmeldung in jedem Browser
  ihr Modus ist. Bis sie einen wählt, gilt der Modus der Rolle.
- **Keine Einstellung.** Es gibt keinen unternehmensweiten Standardmodus und keine Möglichkeit, einen
  Modus auszublenden; da ein Modus nichts freigibt, gibt es nichts zu sperren.

## Funktionen ein oder aus

Ihr Unternehmen nutzt einen Bereich von C4visual nicht? Schalten Sie ihn unter **Administration → „Funktionen“** aus. Er
verschwindet dann aus der App, für alle und in jedem Ansichtsmodus. Nach der Installation ist alles an, und ein Upgrade schaltet nichts aus.

| Bereich | Was verschwindet |
|---|---|
| „Wertströme“ | Die Prozesslandkarte mit dem Reifegrad, „Was hilft als Nächstes?“ und der KI-Bewertung. „Prozesse“ zeigt dann die Liste der Prozesse |
| „Kennzahlen und Berichte“ | Die Kennzahlen, die Berichte und die Herkunft ihrer Zahlen |
| „Fähigkeiten“ | Die Fähigkeitenlandkarte |
| „Kommentare an Prozessen“ | Die Kommentare neben einem Prozess, die Liste aller Kommentare und die Rückfrage zu offenen Kommentaren, wenn jemand einen Prozess auf „Abgestimmt“ setzt |
| „Wissen zu Systemen“ | Die Wissensquellen und Datenlexika der Systeme mit ihren Treffern in der Suche und ihren Einträgen unter „Zu erledigen“. Ihre eigenen Dokumente zu einem System bleiben |

- **Es wird nichts gelöscht.** Die Seite zeigt, wie viel es gibt. Schalten Sie den Bereich wieder ein, ist alles da wie vorher.
- **Das räumt auf, es schützt nicht.** Was eine Person lesen darf, entscheidet ihre Rolle. Der Editor, git, die API und
  MCP-Clients geben heraus, was sie vorher herausgegeben haben. Schalten Sie also nie einen Bereich aus, um etwas vor jemandem zu verbergen.
- **Was bleibt:** die Befunde, alle unter „Diagnosen“, und offene Vorschläge. Eine andere Seite kann eine Kennzahl, einen Bericht oder eine Fähigkeit weiter nennen, ohne
  Link. Die Kommandozeile und KI-Clients berechnen den Reifegrad wie bisher.
- **Ein alter Link** sagt, dass der Bereich ausgeschaltet ist und wer ihn einschalten kann.
- **Die wöchentliche KI-Bewertung ruht,** solange die Wertströme aus sind. Ihr Zeitplan bleibt; was inzwischen fällig war, wird nach
  dem Einschalten einmal geprüft, und eine Bewertung entsteht, wenn sich `main` geändert hat. Websites in Wissensquellen werden weiter aktualisiert, weil KI-Clients sie lesen.
- **Ab wann es gilt:** für Sie sofort, für andere, während sie in der App weitergehen; das kann einige Minuten dauern. Eine Seite,
  die jemand offen hat, bleibt offen.
- **Die Demo zeigt alles:** Für das schreibgeschützte Beispielunternehmen und eine öffentliche Demo gelten diese Schalter nicht.
- **Wer das darf:** Admins in der App, nie mit einem API-Token. Jede Änderung steht im Protokoll (Art „Funktionen“).

Die Seite nennt auch die Schalter, die es an anderer Stelle gibt, mit ihrem Zustand: den KI-Assistenten, die Warnungen bei
fehlenden Anleitungen, E-Mail, die Spiegelung, den Wissens-Container und seine Suche nach Sinn.

## Sprachen

C4visual spricht Deutsch und Englisch. Namen und Beschreibungen im Modell (Systeme, Prozesse,
Abteilungen) erscheinen so, wie das Unternehmen sie geschrieben hat; sie werden nie übersetzt.

| Wo | Sprache |
|---|---|
| Die App | Die Wahl der Person („Sprache“: DE / EN in der oberen Leiste), die ihr Browser sich merkt; beim ersten Besuch die erste deutsche oder englische Sprache aus den Einstellungen des Browsers; sonst, nach der Anmeldung, das `defaultLocale` von `c4visual.json` auf `main`; sonst Deutsch |
| Die Kommandozeile (`c4visual`) | `--lang de` oder `--lang en`; sonst das `defaultLocale` der `c4visual.json` des Arbeitsbereichs; sonst `LC_ALL`, `LC_MESSAGES` oder `LANG` (`de…` ist Deutsch, alles andere Englisch); sonst die Sprache des Betriebssystems; sonst Englisch |
| Die VS-Code-Erweiterung | Die Anzeigesprache von VS Code: Deutsch für jede deutsche Variante, sonst Englisch |
| MCP-Clients | `?lang=en` (oder `de`) an der URL des Endpunkts, sonst das `Accept-Language` des Clients, sonst Deutsch ([MCP-Clients](running.md#mcp-clients)) |
| Meldungen beim Git-Push | Deutsch, oder Englisch, wenn die Locale von Git danach fragt (`LANGUAGE=en`) ([Git-Zugriff](git-and-mirror.md#git-zugriff)) |

- **`defaultLocale`** in `c4visual.json` (`"de"` oder `"en"`) ist die Sprache des Arbeitsbereichs:
  Die Kommandozeile verwendet sie, und `c4visual init` schreibt sie („Eigenes Unternehmen anlegen“
  in der App schreibt die Sprache, in der die App gerade angezeigt wird). Die App liest sie nach der
  Anmeldung von `main`, für eine Person, deren Browser weder nach Deutsch noch nach Englisch fragt
  und die keine Sprache gewählt hat; sie wird nicht als deren Wahl gespeichert, eine Änderung auf
  `main` zeigt sich also, wenn die App die Sitzung das nächste Mal liest (spätestens beim Neuladen).
  Die Anmeldeseite kommt vor der Sitzung: Dort ist die Rückfallsprache Deutsch.
- **Keine Einstellung auf dem Server.** Es gibt keine Umgebungsvariable für die Sprache und keine
  Möglichkeit, eine Sprache abzuschalten.

## Grenzen

### Uploads

Ein Upload ist ein Ordner oder ein Zip mit Dateien des Arbeitsbereichs, aus der App („Hochladen“).

- `C4V_UPLOAD_MAX_MB` (1 bis 200, Voreinstellung 20): die gesamte unkomprimierte Größe der Dateien
  `.c4v`, `.bpmn` und `c4visual.json` und der `.md`-Texte von Dokumenten des Uploads, in MB. Der Text
  eines Dokuments darf höchstens 1 MiB groß sein, unabhängig von dieser Grenze. Dieselbe Zahl begrenzt jede Word-Datei, die jemand
  einbringt, und die Datei eines Tabellen-Imports.
- `C4V_UPLOAD_MAX_FILES` (1 bis 100000, Voreinstellung 2000): die Zahl der Dateien oder Zip-Einträge.
- **Der Reverse Proxy** muss Request-Bodys von zweimal `C4V_UPLOAD_MAX_MB` plus 1 MB zulassen (41 MB
  mit der Voreinstellung), siehe [Reverse Proxy](reverse-proxy.md).
- **`/tmp`:** Ein Commit schreibt seine Dateien in das `/tmp`-tmpfs des Containers. Geben Sie ihm
  eine Größenbegrenzung (in `compose.yaml` oder einem Override), muss sie mindestens
  `C4V_UPLOAD_MAX_MB` betragen, sonst schlagen Commits fehl.
- Was ein Upload ändern darf, hängt von der Rolle ab: Der Upload eines Key-Users bleibt innerhalb
  der Ordner seiner eigenen Abteilungen.

### Bilder von Dokumenten

Die Bilder von Arbeitsanweisungen, Testfällen und Systemanleitungen liegen in der Datenbank, je Inhalt
einmal.

- `C4V_PICTURE_MAX_MB` (1 bis 50, Voreinstellung 10): das größte einzelne Bild, in MB. Der Reverse Proxy muss
  Request-Bodys vom 1,4-Fachen dieses Werts plus 1 MB zulassen (15 MB mit der Voreinstellung); die
  voreingestellte Grenze für Uploads deckt das ab.
- `C4V_DOCUMENT_PICTURES_MAX_MB` (1 bis 3500, Voreinstellung 2000): was alle zusammen belegen dürfen, in MB.
  Ist die Grenze erreicht, wird ein neues Bild mit einer klaren Meldung abgewiesen, und alles
  Gespeicherte bleibt. Die Datenbank und jeder Dump wachsen um dieselbe Menge; planen Sie die Platte und
  die Sicherungen danach.
- Angenommen werden PNG, JPEG und WebP, erkannt am Inhalt und nicht am Dateinamen; höchstens 16.384 Pixel
  je Seite und 100 Millionen insgesamt. SVG und animiertes WebP werden abgewiesen.
- Ein Admin sieht unter **Administration → Bilder**, wie voll der Speicher ist, räumt Bilder auf, die kein
  Dokument nutzt, und löscht eines endgültig ([Personenbezogene Daten](running.md#personenbezogene-daten)).

### Wissensquellen

Dokumentation über ein System, die andere geschrieben haben, liegt in der Datenbank, getrennt von den eigenen Dokumenten des
Unternehmens.

Was sich einzubringen lohnt, was Sie vor dem Kopieren klären und wie es geht: [Wissen über Ihre Systeme](../model/knowledge-sources.md). Neue Inhalte brauchen den
[Wissens-Container](knowledge-container.md).

Für die Quellen gelten diese Grenzen. Bei den ersten vier ist die Voreinstellung zugleich der höchste Wert.

- `C4V_KNOWLEDGE_MAX_PAGES` (1 bis 20000, Voreinstellung 20000) und `C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB` (1 bis 1000, Voreinstellung
  1000): was eine Quelle enthalten darf. Ein neuer Stand, der vorbereitet wird, zählt für sich, neben dem verwendeten.
- `C4V_KNOWLEDGE_TEXT_MAX_MB` (1 bis 250, Voreinstellung 250) und `C4V_KNOWLEDGE_PICTURES_MAX_MB` (1 bis 3000, Voreinstellung 3000): was die
  Texte und die Bilder aller Quellen zusammen belegen dürfen, in MB, vorbereitete Stände eingeschlossen. Eine Seite oder ein Bild, das
  gleich bleibt, zählt einmal. Zu den Bildern von Dokumenten zählen sie nicht. Ein einzelnes Bild darf so groß sein, wie `C4V_PICTURE_MAX_MB` erlaubt.
  **Administration → Bilder** zeigt sie unter „Wissensquellen“.
- `C4V_KNOWLEDGE_FILE_MAX_MB` (1 bis 200, Voreinstellung 100): die größte Datei, die jemand einbringen darf. Der Reverse-Proxy muss eine Anfrage
  dieser Größe durchlassen. Eine Datei wird in einem Teil des Speichers des Wissens-Containers gelesen: Erhöhen Sie bei Dateien über 100 MB auch
  `C4V_KNOWLEDGE_MEMORY`.
- `C4V_KNOWLEDGE_FILES_MAX` (1 bis 1000, Voreinstellung 200): wie viele Dateien eine Quelle enthalten darf; die mitgezählt, die bei einer neuen Ausgabe bleiben. Sie werden nacheinander gelesen.
- `C4V_KNOWLEDGE_ZIP_MAX_FILES` (1 bis 200000, Voreinstellung 50000) und `C4V_KNOWLEDGE_ZIP_MAX_MB` (1 bis 4096, Voreinstellung 1024): was eine Zip-Datei mit Webseiten enthalten darf,
  nach Anzahl und entpackt. Geprüft wird das, bevor etwas entpackt wird. Die zweite Grenze gilt auch für PowerPoint- und Word-Dateien, denn die sind innen Zip-Dateien.
- `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` (1 bis 250, Voreinstellung 100) und `C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS` (1 bis 3000000, Voreinstellung 1000000): die Datei mit
  [allen Tabellen und Spalten eines Systems](../model/import.md#alle-tabellen-und-spalten-eines-systems) und was sie enthalten darf. Eine Liste mit mehr Spalten
  wird als Ganzes abgewiesen. Ihre Tabellen zählen zu keiner der Grenzen oben. Der Reverse-Proxy muss die Datei durchlassen; mit gzip gepackt ist sie viel kleiner. Eine
  Liste mit 1.000.000 Spalten belegt in der Datenbank etwa 120 MB, eine mit 3.000.000 etwa 300 MB.
- Ist eine der ersten vier erreicht, endet das Lesen einer Website, und ein Experte entscheidet, ob das Gelesene verwendet wird. Von Dateien fällt nur die weg, die nicht mehr passt, und zwar ganz; die anderen bleiben. Bei den beiden Grenzen für alle
  Quellen schafft es nach etwa einer Minute Platz, eine Quelle zu löschen, die niemand mehr braucht. Die Datenbank und jeder Dump wachsen
  mit den Quellen; planen Sie Speicherplatz und Sicherungen dafür ein.

**Was aus einer PDF-Datei wird.** Überschriften, Listen, Tabellen und Bilder kommen aus den Angaben in der Datei, sonst aus der Anordnung des Textes. Eine Tabelle, die nicht eindeutig ist, bleibt Zeile für Zeile so stehen, wie
sie gedruckt ist. Wo sich die Reihenfolge des Textes auf zwei Arten lesen lässt, sagt es die Seite und nennt die Stelle im Original. Text, den auf der Seite niemand sieht, etwa ein Name unter einem schwarzen Balken, wird weggelassen und gezählt, wo C4visual sicher ist. Im Zweifel bleibt er stehen, mit einem Hinweis, und auf einer gescannten Seite können unkenntlich gemachte Namen trotzdem herauskommen ([was vorher aus der Datei heraus muss](../model/knowledge-sources.md#dateien-einbringen)).
Eine gescannte Seite kommt als Bild; was ein Scanner erkannt hat, steht darunter mit dem Hinweis, dass es falsch sein kann. Die App sagt für jede Datei, wie viele Seiten keinen Text haben und was fehlt.
Ausprobiert haben wir Dateien aus LibreOffice, Browsern, TeX und mehreren PDF-Programmen, nicht aber Dateien, die Microsoft Office selbst gespeichert hat. Eine Tabelle, die über die Breite von zwei Seiten geht, bleibt geteilt:
Auf der zweiten Seite stehen Werte ohne die Namen ihrer Zeilen.

**Was aus den anderen Dateien wird.**

- *PowerPoint* (`.pptx`): eine Seite je Folie mit Titel, Texten, Tabellen, Bildern und Notizen. Eine Folie, die in der Präsentation ausgeblendet ist, ist gekennzeichnet. Was neben der Folie steht, wird weggelassen und gezählt. Ein zugeschnittenes Bild kommt ganz mit, und die App sagt es. Text, dessen Kasten ganz unter einem undurchsichtigen Rechteck oder einer Ellipse liegt, wird weggelassen und gezählt. Ist er nur zum Teil verdeckt, von einem Bild, von einer anderen Form oder in der Vorführung nur zeitweise, kommt er ganz mit, und die App sagt es: Was niemand lesen darf, nehmen Sie vorher aus der Datei. Diagramme, Zeichnungen und Formeln fehlen; die App sagt, wie viele.
- *Word* (`.docx`): eine Seite je Hauptkapitel. Textfelder, Fußnoten und Formeln fehlen und werden gezählt, verborgener Text auch.
- *Zip* mit HTML- oder Markdown-Seiten und ihren Bildern, zum Beispiel ein als Dateien gespeichertes Wiki: Die Ordner werden zum Inhaltsverzeichnis, und Links zwischen den Seiten funktionieren. PDF-, PowerPoint- und Word-Dateien darin werden nicht gelesen; die App nennt ihre Anzahl, und Sie wählen sie direkt.

Kopf- und Fußzeilen von PDF-, PowerPoint- und Word-Dateien werden weggelassen und gezählt, und die App sagt es, wenn ein Vermerk wie *vertraulich* darin steht. Jeden solchen Vermerk findet sie nicht.

Ältere Formate (`.ppt`, `.doc`, `.chm`) und Dateien mit Makros werden abgewiesen, und die App sagt, wie man sie speichert.

### Git-Pushs

`C4V_GIT_MAX_PUSH_MB` (1 bis 10240, Voreinstellung 100) begrenzt die Größe eines Git-Pushs. Git
weist einen größeren Push ab, bevor C4visual ihn prüft, und der Reverse Proxy muss auf `/git`
Request-Bodys dieser Größe zulassen
([Grenzen, der Ausschalter und der Reverse Proxy](git-and-mirror.md#grenzen-der-ausschalter-und-der-reverse-proxy)).

### Kompilieren

Der Server kompiliert jede Version des Modells, die er zeigt, in Worker-Threads und hält die
Ergebnisse in der Datenbank:

- `C4V_COMPILE_WORKERS` (1 bis 32): die Zahl der Compile-Worker. Voreinstellung: die CPUs des
  Containers minus eins (eine `cpus:`-Begrenzung zählt), mindestens 1, höchstens 4. Jeder Worker
  hält einen Compiler im Speicher, mehr Worker brauchen also mehr Speicher
  ([Dimensionierung](install.md#dimensionierung)).
- `C4V_COMPILE_WORKER_MEMORY_MB` (64 bis 65536): die Heap-Grenze jedes Workers in MB. Ein
  Kompiliervorgang, der mehr braucht, schlägt fehl, und sein Worker wird ersetzt, sodass ein sehr
  großer Arbeitsbereich nicht dem ganzen Server den Speicher nehmen kann. Voreinstellung: keine
  (die eigene Grenze des Servers).
- `C4V_COMPILE_CACHE_KEEP` (0 bis 100000, Voreinstellung 100) und `C4V_COMPILE_CACHE_MAX_AGE_DAYS`
  (0 bis 3650, Voreinstellung 7; 0 = keine Altersregel): was der Compile-Cache behält, wenn er
  bereinigt wird, beim Start und stündlich. Die neuesten Zeilen und die Zeilen, die innerhalb der
  Frist geöffnet wurden, bleiben, ebenso die Ergebnisse der Commits, auf die Zweige und Tags
  zeigen. Eine bereinigte Version wird erneut kompiliert, wenn jemand sie öffnet.
  [Kompilieren](running.md#kompilieren) zeigt, wie Sie das beobachten.

## Sitzungen

`C4V_SESSION_TTL_HOURS` (mehr als 0, höchstens 720; Voreinstellung 12): wie lange eine Anmeldung
gilt, gezählt ab der Anmeldung, nicht ab dem letzten Klick. Danach meldet sich die Person erneut an
(mit OIDC meist ohne etwas einzugeben, der IdP kennt sie noch). Eine kürzere Dauer beendet
Sitzungen an gemeinsam genutzten Rechnern früher, und eine Sitzung behält die IdP-Gruppen ihrer
Anmeldung, bis sie endet; eine kürzere Dauer bringt also auch Änderungen an Gruppen früher zur
Wirkung. Eine Änderung gilt für neue Anmeldungen.

Um die Sitzungen einer Person sofort zu beenden, verwenden Sie die Administration (siehe
[Ausscheidende Personen](sign-in.md#austritte-offboarding)). Eine Änderung von
`C4V_SESSION_SECRET` meldet alle ab.

## Aufbewahrung des Protokolls

`C4V_AUDIT_RETENTION_DAYS` (0 bis 3650, Voreinstellung 365; 0 bewahrt Ereignisse unbegrenzt auf):
wie viele Tage das Protokoll ein Ereignis aufbewahrt. Ältere Ereignisse werden beim Start und
täglich gelöscht. Das Protokoll hält die Aktionen namentlich bekannter Beschäftigter fest:
Vereinbaren Sie die Aufbewahrung mit Ihrem Betriebsrat, bevor Sie in Betrieb gehen
([Aufbewahrung](running.md#aufbewahrung),
[Betriebsrat](running.md#betriebsrat)).

## Git-Zugriff ein oder aus

Experten und Admins können das Unternehmens-Repository über HTTPS mit einem API-Token klonen,
abrufen und pushen (`<C4V_PUBLIC_URL>/git/c4visual.git`,
[Git-Zugriff](git-and-mirror.md#git-zugriff)). Er ist in der Voreinstellung
eingeschaltet.

- `C4V_GIT_HTTP=false` schaltet ihn aus: Jeder Pfad unter `/git` antwortet dann mit 404, und ein
  neues API-Token kommt ohne Git-Zeilen. Das Bearbeiten in der App, MCP und die
  [Push-Spiegelung](git-and-mirror.md#push-spiegelung) funktionieren weiter.
- `C4V_GIT_HTTP=true` (oder leer) schaltet ihn wieder ein.

## MCP-Anmeldung ein oder aus

MCP-Clients (Claude, Claude Code, VS Code) können sich mit `<C4V_PUBLIC_URL>/mcp` über die
Unternehmensanmeldung verbinden, statt ein API-Token einzufügen
([MCP-Anmeldung](install.md#mcp-anmeldung)). Sie ist in der Voreinstellung
eingeschaltet.

- `C4V_MCP_OAUTH=false` schaltet sie aus: Die Metadaten der Anmeldung und die Endpunkte unter
  `/oauth/` antworten mit 404, und bestehende Verbindungen funktionieren nicht mehr. API-Tokens auf
  `/mcp` funktionieren weiter.
- `C4V_MCP_OAUTH=true` (oder leer) schaltet sie wieder ein; Verbindungen, die nicht beendet wurden,
  funktionieren wieder.

## Womit der Arbeitsbereich beginnt

Eine neue Installation beginnt mit einem leeren Unternehmens-Repository: Die Landschaft sagt, dass
es noch kein Modell gibt. Drei Wege, es zu füllen:

| Beginnen mit | Wie | Geeignet für |
|---|---|---|
| Ihrem eigenen Unternehmen | `c4visual init <dir> --name "<company>"` auf Ihrem Rechner, dann lädt ein Experte den Ordner hoch („Hochladen“) oder pusht ihn mit Git; oder in der App bei einer leeren Installation „Eigenes Unternehmen anlegen“ in der leeren Landschaft (Experten und Admins), das dieselben Dateien als ersten Stand von `main` committet, standardmäßig mit dem Wertstrom Order-to-Cash als Vorlage | Die Produktivinstallation: ein Arbeitsbereich ohne Befunde, mit dem Unternehmen, einem kommentierten System und der Abteilung IT (mit Order-to-Cash: ein Hinweis je Abschnitt, bis Prozesse darauf stehen) |
| Dem Referenz-Arbeitsbereich | `c4visual init --example <dir>`, auf dieselbe Weise hochgeladen | Die Sprache lernen: Muster Fertigung GmbH mit fast jedem Konstrukt und beabsichtigten Befunden |
| Dem Beispielunternehmen | „Beispielunternehmen laden“ unter dem Text der leeren Landschaft | Eine Testinstallation: Muster Antriebstechnik, ein größeres Unternehmen (20 Abteilungen, 79 Prozesse), mit einem Snapshot eines früheren Stands und einem Soll-Szenario |
| Dem Beispiel neben Ihren Daten | „Beispielunternehmen daneben laden“ am Fuß des Stand-Umschalters | Eine Installation im Einsatz: dasselbe Beispiel schreibgeschützt als `demo/*`, neben Ihren eigenen Refs |

- **Das Beispielunternehmen** ist nur für Admins, und nur solange das Repository keinen Zweig und
  keinen Tag hat. Es wird abgewiesen, solange eine [Push-Spiegelung](git-and-mirror.md#push-spiegelung)
  eingerichtet ist (die Spiegelung würde es veröffentlichen). Seine Commits bleiben für immer in der
  Historie: Eine Testinstallation, die zur Produktivinstallation werden soll, beginnt mit neuen
  Volumes von vorn (Schritt 7 unter [Installieren](install.md#installieren)). Das Image
  bringt das Beispiel mit (`C4V_DEMO_DIR`, vom Image gesetzt: Behalten Sie es).
- **Das Beispiel neben Ihren Daten** ist ebenfalls für Admins, sobald das Repository Refs hat (ein
  leeres wird abgewiesen: Verwenden Sie dort „Beispielunternehmen laden“), und wird einmal geladen.
  Es berührt Ihre Refs nie: `demo/main`, `demo/ist-2026-q3` und `demo/soll-2027` sind
  schreibgeschützt, werden nie geklont und nie gespiegelt, sodass eine eingerichtete Spiegelung es
  nicht abweist. Nur seine Bilder kommen in Ihren Bildspeicher, etwa ein halbes Megabyte
  ([ADR-0035](../../adr/0035-read-only-demo-refs.md)).
- **`c4visual init`** überschreibt nie eine Datei. Wie Sie die Kommandozeile bekommen und die erste
  Abteilung schreiben: [das Tutorial](../model/tutorial.md); die Möglichkeiten im Vergleich:
  [Einen Arbeitsbereich beginnen](../model/concepts.md#einen-arbeitsbereich-beginnen).
- **Die Sprache des Arbeitsbereichs:** `c4visual init` schreibt die Sprache, in der es läuft
  (`--lang`, sonst die Umgebung, siehe [Sprachen](#sprachen)), als `defaultLocale` in
  `c4visual.json`; die des Referenz-Arbeitsbereichs ist Deutsch.

## Warnungen bei fehlenden Arbeitsanweisungen

C4visual kann warnen, wenn ein Prozess auf einem Wertstrom keine Arbeitsanweisung hat. Nicht jede Abteilung
schreibt Arbeitsanweisungen. Deshalb legen Sie fest, wer diese Warnung bekommt:
**Administration → „Arbeitsanweisungen“**.

| Wahl | Was eine Abteilung bekommt |
|---|---|
| „Automatisch“, die Voreinstellung | Die Warnungen, sobald sie eine eigene Arbeitsanweisung hat |
| „Immer“ | Die Warnungen von Anfang an |
| „Nie“ | Keine Warnung |

1. Wählen Sie unter „Ganzes Unternehmen“, was für jede Abteilung gilt.
2. Ändern Sie unter „Abteilungen“ einzelne Abteilungen. „Wie das Unternehmen (Automatisch)“ heißt: keine
   eigene Wahl. Neben jeder Abteilung steht, wie viele Warnungen sie jetzt hat.
3. „Speichern“ sichert alle Änderungen zusammen.

- **Was als Arbeitsanweisung zählt:** ein Text in C4visual oder ein Link in ein anderes System. Ein Testfall
  zählt nicht.
- **Mit der ersten Arbeitsanweisung** bekommt eine Abteilung mit „Automatisch“ auch die Warnungen für ihre
  anderen Prozesse auf Wertströmen. Sagen Sie es der Abteilung vorher, oder wählen Sie für sie „Nie“.
- **Die Seite eines Prozesses** auf einem Wertstrom sagt in jedem Fall, wenn eine Arbeitsanweisung fehlt.
- **Nichts wird gesperrt.** Speichern, Vorschlagen und Übernehmen gehen auch mit diesen Warnungen.
- **Einmal speichern für alles:** Jedes Speichern macht eine neue Version von `main`. Die KI-Bewertungen der
  Wertströme heißen dann „veraltet“, und eine wöchentliche Bewertung läuft erneut und verbraucht Tokens
  ([Wöchentliche Bewertungen](ai-assistant.md#wöchentliche-bewertungen)). Ändern Sie also zuerst alles und speichern Sie
  dann einmal.
- **Szenarien** behalten ihre Wahl. Ein Szenario übernimmt die neue, wenn Sie es aus `main` aktualisieren.
- **Wo es steht:** in `c4visual.json` im Unternehmens-Repository. So zeigen die Kommandozeile und VS Code
  dieselben Warnungen ([Settings in the workspace](../../reference/configuration.md#settings-in-the-workspace)).
  Nutzen Sie beide ab Release 0.6.1: Ältere kennen die Wahl nicht und zeigen jede Warnung.
- **Wer es ändern darf:** Die Seite ist für Admins. Experten können die Datei selbst weiterhin im Editor
  ändern. Jedes Speichern steht im Protokoll und in der Historie von `main`.

## Hilfe für Leser

Mit „Stimmt nicht oder fehlt?“ melden Leser Fehler in Anleitungen. Sie bekommen keine Antwort, darum kann der Dialog sagen,
wo es sofort Hilfe gibt: **Administration → „Hinweise“**. Tragen Sie einen Text ein, etwa die Telefonnummer der IT-Hotline, einen Link oder
beides. Ein Link beginnt mit `https://`, `http://` oder `mailto:`. Ohne Eintrag fehlt die Zeile. Was mit den Hinweisen geschieht,
steht in [Die Hinweise der Leser abarbeiten](../use/keep-your-department-current.md#die-hinweise-der-leser-abarbeiten).

## Farben

„Einfärben nach“ in der Landschaft färbt die Systeme nach einer Eigenschaft ein, und in der
Fähigkeitenlandkarte, dem Datenmodell und dem Herkunftsdiagramm die Kacheln und Karten. Welche Farbe
ein Wert bekommt, kommt aus einem Farbprofil, einer Einstellung der App in der Datenbank und nicht im
Arbeitsbereich: Eine Änderung braucht keinen Vorschlag, und jedes Szenario und jeder Snapshot zeigt
dieselben Farben ([ADR-0039](../../adr/0039-colour-profiles-are-app-settings.md)).

- „Standard“ ist eingebaut und lässt sich weder ändern noch löschen. Es hat feste Farben für die
  Werte der bekannten Eigenschaften: „Lebenszyklus“ Geplant Blau, Aktiv Grün, Auslaufend
  Bernstein, Abgekündigt Grau; „Kritikalität“ Niedrig Grün, Mittel Bernstein, Hoch Orange,
  Kritisch Rot (auch für die deutschen Werte niedrig, mittel, hoch, kritisch im Modell);
  „Hosting“ Im eigenen Haus (On-Premises) Blau, Private Cloud Indigo, SaaS Petrol, Hybrid Violett,
  Externer Betreiber Pink; „Strategie“ Beibehalten Blau, Ausbauen Grün, Ablösen Bernstein,
  Stilllegen Rot. Jeder andere Wert behält die neutrale Darstellung (oder die Abstufung von hell
  bis kräftig einer Eigenschaft mit `propertyScale`). „Farben“ zeigt sie unter „Ansehen“ bei
  „Standard“.
- Administration → „Farben“ → „Neues Profil“ oder „Duplizieren“ an einem Profil speichert ein
  benanntes Profil. „Bearbeiten“ listet die Auswahl von „Einfärben nach“ („Hosting“,
  „Lebenszyklus“, „Kritikalität“, „Strategie“ und jede Eigenschaft mit `propertyScale`) mit ihren
  Werten. Wählen Sie je Wert eine der zehn Farben der Palette, oder „Standard“, um den Wert so zu
  zeigen, wie es „Standard“ tut (seine feste Farbe, daneben genannt, oder die neutrale
  Darstellung), dann „Speichern“. „nicht angegeben“ bleibt immer neutral grau. Die Palette ist fest:
  Jede Farbe ist auf lesbaren Text und einen sichtbaren Rand im hellen und im dunklen Farbschema
  geprüft, sodass kein Profil eine Karte unlesbar machen kann.
  Solange es ungespeicherte Farben gibt, bleibt die Leiste mit „Nicht gespeichert“, „Verwerfen“ und
  „Speichern“ am unteren Rand des Fensters, und das Verlassen der Seite, das Öffnen eines anderen
  Profils oder „Verwerfen“ fragt zuerst nach.
- „Zurücksetzen“ neben einer Eigenschaft setzt ihre Werte auf Standard zurück; „Alles auf Standard
  zurücksetzen“ tut das für das ganze Profil.
- „Als Unternehmensstandard festlegen“ wählt das Profil, das alle sehen. Jede Person kann unter
  „Farbprofil“ neben „Einfärben nach“ ein anderes wählen: eine Vorliebe ihres Kontos, wie der
  Ansichtsmodus, nie eine Berechtigung. Wählt sie dort den Eintrag, der als Unternehmensstandard
  markiert ist, wird keine Wahl gespeichert: Diese Person folgt dem Unternehmensstandard, auch wenn
  er sich später ändert. Wird ein Profil gelöscht, sieht, wer es gewählt hatte, wieder den
  Unternehmensstandard. Sehen Sie selbst ein anderes Profil als den Unternehmensstandard, sagt
  „Farben“ das, mit „Dem Unternehmensstandard folgen“.
- „Einfärben nach“ der Prozesslandkarte (2026-12-12) nutzt dieselben Profile: „Status“ mit den
  Standardfarben Entwurf Blau, In Abstimmung Bernstein, Abgestimmt Grün, Überarbeitung nötig Rot
  („ohne Status“ bleibt neutral), „Lebenszyklus“ wie oben und „Abteilung“, das jeder Abteilung in
  der Reihenfolge der Zeilen der Karte eine eigene Farbe gibt (Blau, Petrol, Violett, Bernstein,
  Grün, Pink, Indigo, Orange). Ein Profil überschreibt jede davon Wert für Wert; die Abteilungen
  stehen unter dem Schlüssel `processDepartment`.
- Die Einfärbungen nach System im Datenmodell und im Herkunftsdiagramm (nach dem führenden System
  oder dem System) färben jede Karte in „Standard“ nach der Art ihres Systems, so wie die
  Landschaft ihre Ebenen zeichnet: Ebene 4 (Geschäft) Blau, Ebene 3 (Betrieb) Petrol, der
  Shopfloor Grün, externe Systeme Grau; die Legende nennt die gezeigten Arten. Ein Profil gibt
  einzelnen Systemen unter „Führendes System (Datenmodell)“ eine eigene Farbe, und die Legende nennt
  sie.
- Die Farben erscheinen in der Landschaft, in ihrer Legende, beim Präsentieren und in jedem Bild,
  das aus der App exportiert wird (SVG, PNG, PDF). `c4visual export` auf der Kommandozeile hat keine
  Datenbank und behält die Standardfarben.
- Jedes neue, geänderte und gelöschte Profil und jede Änderung des Unternehmensstandards ist ein
  Ereignis im Protokoll (Art „Farbprofile“), mit dem Namen des Profils und nie seinen Farben.

## Erscheinungsbild des Unternehmens

Drei optionale Einstellungen bringen den Namen, das Logo und die Akzentfarbe des Unternehmens in die
App. Sie liegen nur in der Umgebung (es gibt keine Admin-Seite dafür), jede wird beim Start geprüft,
und ein ungültiger Wert hält den Server an, mit einer Meldung, die die Variable nennt. Ohne sie sieht
die App aus wie immer.

| Variable | Wert | Beim Start geprüft |
|---|---|---|
| `C4V_BRAND_NAME` | Der Name des Unternehmens, z. B. `Muster Fertigung GmbH` | Eine Zeile, höchstens 80 Zeichen (Leerzeichen an beiden Enden werden entfernt) |
| `C4V_BRAND_LOGO_FILE` | Der Pfad der Logodatei **im Container**, z. B. `/etc/c4visual/logo.svg` | Ein absoluter Pfad zu einer lesbaren Datei von höchstens 200 KB, die ein SVG oder ein PNG ist |
| `C4V_BRAND_ACCENT` | Die Akzentfarbe als `#rrggbb`, in Anführungszeichen: `C4V_BRAND_ACCENT="#005a9c"` | Ein Kontrast von mindestens 4,5:1 gegen die hellen Flächen und gegen die eigene Tönung des Akzents |

**Die Farben der Schweregrade ändern sich nie.** Die Farben von Fehlern, Warnungen, Informationen und
OK bleiben gleich, wie auch immer das Erscheinungsbild ist, sodass ein Befund in jeder Installation
gleich aussieht; ebenso die weiße Schrift auf Schaltflächen in der Akzentfarbe.

### Wo es erscheint

- **Das Logo** steht 24px hoch (höchstens 112px breit) links vom Namen C4visual, anstelle des
  Zeichens von C4visual: im Kopf der Seitenleiste, auf der Anmeldeseite und im Kopf der
  Interviewseite, die eine eingeladene Abteilungsleitung ohne Rolle sieht. Ist das Menü zu seiner
  64px breiten Symbolleiste eingeklappt (auf jeder Seite), zeigt die Leiste das Logo allein (28px
  hoch, höchstens 44px breit). Sein Alternativtext für Screenreader ist der Name des Unternehmens,
  sonst „Firmenlogo“. Ohne Logo erscheint das Zeichen von C4visual.
- **Der Name des Unternehmens** erscheint am Fuß der breiten Seitenleiste und im Browser-Tab, nach
  dem Namen der Seite: `C4visual · <name>` (ohne Namen nur `C4visual`), zum Beispiel
  `Order-to-Cash · C4visual · <name>`. In der Symbolleiste ist der Name der Tooltip des Logos (oder
  des Zeichens), so wie die Einträge der Leiste ihre Namen zeigen, wenn Sie darauf zeigen.
- **Die Akzentfarbe** ersetzt das Blau von C4visual im hellen und im dunklen Farbschema:
  Schaltflächen, Links, den Fokusrahmen, den aktiven Eintrag der Seitenleiste, Chips und Schalter
  und die Tönung dahinter.
- Auch die Anmeldeseite zeigt das Erscheinungsbild: Die App liest es ohne Sitzung.

### Die Logodatei

- **SVG oder PNG, höchstens 200 KB.** Der Server prüft den Typ am **Inhalt** der Datei, nicht an
  ihrem Namen: ein PNG an seiner Signatur, ein SVG als UTF-8-Text, dessen Wurzelelement `<svg>` im
  SVG-Namensraum ist (`xmlns="http://www.w3.org/2000/svg"`). Ein in `.png` umbenanntes JPEG oder ein
  SVG ohne den Namensraum wird abgewiesen.
- **Dieselbe Datei für beide Farbschemata.** Wählen Sie ein Logo mit transparentem Hintergrund, das
  auf der hellen und auf der dunklen Seitenleiste lesbar ist.
- **Form:** Das Logo wird 24px hoch und höchstens 112px breit gezeichnet; ein Logo, das breiter ist
  als etwa das 4,5-Fache seiner Höhe, wird also kleiner gezeichnet. Ein PNG mit mindestens 48px
  Höhe bleibt auf hochauflösenden Bildschirmen scharf.
- **In sich geschlossen:** Der Browser zeigt das SVG als Bild, es lädt also nichts weiter (keine
  Webfonts, keine verlinkten Bilder). Wandeln Sie Text in Pfade um und betten Sie Bilder ein.
- Der Server liefert das Logo von seiner eigenen Adresse aus (`/api/v1/branding/logo`), sodass
  Browser nichts von anderswo laden.

### Die Akzentfarbe und ihr Kontrast

- **Setzen Sie sie in Anführungszeichen.** Schreiben Sie `C4V_BRAND_ACCENT="#005a9c"`. Ohne
  Anführungszeichen kann das `#` in einer `.env`-Datei einen Kommentar beginnen, und der Akzent ist
  stillschweigend nicht gesetzt: Die App behält ihr Blau, und der Server meldet nichts.
- **4,5:1 gegen die hellen Flächen.** Die eingestellte Farbe ist der Akzent des hellen Farbschemas.
  Sie muss einen Kontrast von 4,5:1 (WCAG AA für Text) gegen jede helle Fläche erreichen (die Seite
  `#f5f5f2`, die Seitenleiste `#fbfbf9`, die Karten `#ffffff` und die dezente Fläche `#f7f7f5`) und
  gegen ihre eigene helle Tönung, den Hintergrund des aktiven Eintrags der Seitenleiste: die Farbe,
  gemischt aus 9 Teilen Weiß und 1 Teil Farbe. Die Tönung ist meist die schwierigste davon.
- **Das dunkle Farbschema zeigt eine hellere Variante.** Keine Farbe erreicht 4,5:1 sowohl gegen
  die weißen als auch gegen die graphitfarbenen Flächen; das dunkle Farbschema zeigt die Farbe
  daher mit Weiß gemischt, mindestens zur Hälfte, bis sie 4,5:1 gegen jede dunkle Fläche und die
  dunkle Tönung erreicht. Der dunkle Akzent weicht daher vom eingestellten Hex-Wert ab: `#005a9c`
  erscheint im dunklen Farbschema als `#80adce`. Die dunkle Hover-Farbe und die dunkle Fokuslinie
  werden aus dieser helleren Variante abgeleitet. Die eingestellte Farbe selbst bleibt in beiden
  Farbschemata die Füllung hinter weißer Schrift (Schaltflächen).
- **Nur die helle Prüfung weist ab.** Die dunkle Variante erreicht den Kontrast durch ihre
  Konstruktion. Die Ablehnung nennt den gefundenen Kontrast und die Fläche und verlangt eine
  dunklere Farbe (oder, gegen eine dunkle Fläche, eine hellere). Zum Beispiel
  `C4V_BRAND_ACCENT="#0088cc"`:

  ```text
  Invalid configuration:
    C4V_BRAND_ACCENT: contrast 3.44:1 against the light surface accent-tint (#e6f3fa) is below 4.5:1; choose a darker colour
  Docker (compose.yaml): fix .env next to compose.yaml; .env.example explains every variable, docs/operate/install.md the installation.
  Local development: fix apps/server/.env; apps/server/.env.example explains every variable.
  Branding (C4V_BRAND_*): see docs/operate/customization.md, section Company branding.
  ```

  Eine Farbe kann gegen die Seite bestehen und trotzdem gegen ihre Tönung scheitern: `#2e7d32`
  erreicht gegen die Seite 4,69:1, gegen ihre Tönung aber 4,49:1 und wird abgewiesen. Wählen Sie
  einen dunkleren Ton der Unternehmensfarbe; der Farbton bleibt erkennbar.

### Einrichten

1. **Legen Sie das Logo auf den Host**, in einen eigenen Ordner außerhalb des Checkouts, lesbar für
   den Benutzer `node` des Images (UID 1000), z. B. `/srv/c4visual/branding/logo.svg`.
2. **Binden Sie den Ordner ein**, mit einer `compose.override.yaml` neben `compose.yaml`. Compose
   liest diese Datei bei jedem Befehl automatisch, sodass der Mount beim nächsten
   `docker compose up -d` nicht vergessen werden kann. Haben Sie bereits eine (etwa für eine
   Unternehmens-CA), ergänzen Sie dort das Volume:

   ```yaml
   services:
     c4visual:
       volumes:
         - type: bind
           source: /srv/c4visual/branding
           target: /etc/c4visual/branding
           read_only: true
   ```

   Binden Sie den Ordner ein, nicht die Datei: Ein Datei-Mount zeigt weiter die alte Datei, sobald
   eine neue sie ersetzt. Ein Host-Pfad in `C4V_BRAND_LOGO_FILE` bindet nichts ein: Die Variable
   nennt den Pfad im Container.
3. **Setzen Sie die Variablen** in `.env`, den Akzent in Anführungszeichen:

   ```sh
   C4V_BRAND_NAME=Muster Fertigung GmbH
   C4V_BRAND_LOGO_FILE=/etc/c4visual/branding/logo.svg
   C4V_BRAND_ACCENT="#005a9c"
   ```

   Ein Name mit Leerzeichen braucht keine Anführungszeichen; setzen Sie ihn in Anführungszeichen,
   wenn er ein `#` enthält.
4. **Neu starten:** `docker compose up -d`, dann `docker compose ps`. Startet `c4visual` immer
   wieder neu, nennt `docker compose logs c4visual` die Variable, die er abgelehnt hat; beheben Sie
   sie und führen Sie `docker compose up -d` erneut aus.
5. **Prüfen:** `curl -fsS https://c4visual.example.com/api/v1/branding` antwortet ohne Anmeldung mit
   den drei Werten, z. B.
   `{"name":"Muster Fertigung GmbH","logoUrl":"/api/v1/branding/logo?v=…","accent":"#005a9c"}`; ein
   `null` ist eine Variable, die der Server nicht erhalten hat. Laden Sie dann die App neu.

**Das Logo später ändern:** Ersetzen Sie die Datei im Ordner und führen Sie
`docker compose restart c4visual` aus; Browser laden das neue beim nächsten Neuladen (seine Adresse
ändert sich mit seinem Inhalt). **Das Erscheinungsbild entfernen:** Leeren Sie die Variablen (und
entfernen Sie den Mount), dann `docker compose up -d`.
