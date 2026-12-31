# Sicherheits- und Datenflussübersicht

<p class="lead">Für Sicherheitsbeauftragte und IT-Leitungen, die C4visual bewerten: wie es aufgebaut ist, was es wo speichert, was die Installation verlässt und wie Sie es härten, auf einer Seite.</p>

Jeder Abschnitt nennt die Administrationsseite mit den Einzelheiten und die Architekturentscheidung (ADR) dahinter.

C4visual hält die Architekturlandkarte eines Unternehmens: seine Systeme, Schnittstellen, Stammdaten und
Verbindungen in die Fertigung (Shopfloor). Diese Landkarte ist auch für Angreifer nützlich; schützen Sie
sie daher wie die Systeme, die sie beschreibt.

## Kurz gefasst

- **Selbst betrieben, eine Installation je Unternehmen**, auf Ihrer eigenen Infrastruktur: ein
  Anwendungscontainer, eine PostgreSQL-Datenbank, zwei Volumes. Kein Dienst des Projekts ist am
  Betrieb beteiligt ([ADR-0001](../../adr/0001-self-hosted-single-tenant.md)). Ein optionaler zweiter Container liest Dokumentation über Ihre
  Systeme; er ist nach der Installation aus und hat keinen Schlüssel zum Rest ([Der Wissens-Container](#der-wissens-container)).
- **Standardmäßig keine ausgehende Verbindung.** Der Server kann sich mit vier externen Systemen
  verbinden, jeweils erst, nachdem Sie die Verbindung konfiguriert haben: Ihrem Identitätsanbieter,
  einem Git-Host für den Push-Mirror, dem KI-Anbieter und Ihrem Mailserver. Der optionale Wissens-Container kann Seiten von
  Websites lesen, deren Hosts Sie nennen ([Ausgehende Verbindungen](#ausgehende-verbindungen)).
- **Keine Telemetrie**, keine Updateprüfung, keine Nutzungsstatistik ([Keine Telemetrie](#keine-telemetrie)).
- **Kein anonymer Zugriff auf das Modell.** Lesen erfordert eine Anmeldung und eine Rolle (eine
  Interview-Einladung öffnet das Interview für eine Abteilung, sonst nichts); was eine Person ändern
  darf, entscheidet der Server, nie der Browser
  ([Anmeldung und Berechtigungen](#anmeldung-und-berechtigungen)). Die einzige Ausnahme ist eine
  Installation, die Sie als [öffentliche Demo](public-demo.md) starten; sie enthält
  das Beispielunternehmen und sonst nichts.
- **Ein Schreibweg.** Jede Änderung, gleich aus welchem Kanal, durchläuft dieselbe Autorisierung,
  dieselbe Prüfung und dasselbe Audit-Log ([ADR-0021](../../adr/0021-one-write-path.md)).
- **KI ist nach der Installation aus**, und eingeschaltet entwirft sie nur: Ihr Ergebnis ist ein
  Änderungsvorschlag, den eine Person bestätigt und ein Experte prüft
  ([ADR-0017](../../adr/0017-interview-assistant.md)).

Die Hilfe unter `/help/` ist die Dokumentationssite, die aus den Benutzerdokumenten in dieses Image
gebaut wird, öffentlich und statisch wie die App-Hülle: Sie enthält kein Modell der Installation,
keine Interviewantworten, keine Zugangsdaten und keine dynamischen API-Daten. Eingebaut sind nur die
Benutzerdokumente und ihre Bilder, und der Server liefert nur die Dateien aus, die der Build auflistet.
Interne Projektunterlagen, Anweisungen für KI-Agenten und beliebige Dateien des Arbeitsbereichs sind
ausgeschlossen. Das Lesen der Hilfe braucht keine externe Verbindung; externe Referenzlinks und Links
auf eine Projektunterlage bei GitHub sind ausdrückliche Navigation der Benutzer.
Unbekannte oder unsichere Namen in der Hilfe erhalten ein echtes 404 statt der SPA. Es gelten dieselben
Sicherheitsheader.

## Architektur

```mermaid
flowchart LR
  subgraph clients["People and their tools"]
    browser["Browser<br/>the web app"]
    tools["git · MCP clients<br/>API token or MCP sign-in"]
  end
  proxy["Reverse proxy (yours)<br/>terminates TLS"]
  subgraph install["C4visual install (your host, Docker)"]
    app["c4visual container<br/>server · web app · /mcp · /git"]
    db[("PostgreSQL<br/>app data")]
    repo[("repo volume<br/>company git repository")]
    knowledge["Knowledge container<br/>optional, off by default"]
  end
  idp["Identity provider (OIDC)<br/>optional, off until configured"]
  mirror["Git host (push mirror)<br/>optional, off by default"]
  ai["AI provider (Anthropic API)<br/>optional, off by default"]
  mail["Mail server (SMTP)<br/>optional, off by default"]
  wiki["Wikis on the internet<br/>optional, off by default"]

  browser -->|HTTPS| proxy
  tools -->|HTTPS| proxy
  proxy -->|"HTTP, 127.0.0.1:3000"| app
  app --> db
  app --> repo
  knowledge -.->|"HTTP, asks for work"| app
  app -.->|HTTPS| idp
  app -.->|"HTTPS, push only"| mirror
  app -.->|HTTPS| ai
  app -.->|SMTP| mail
  knowledge -.->|"HTTPS, reads only"| wiki
```

| Teil | Was es ist | Einzelheiten |
|---|---|---|
| Browser | Die Web-App, geladen von der eigenen Adresse der Installation; sie spricht nur mit dieser Adresse | [Transport, Cookies und Header](#transport-cookies-und-header) |
| Git- und MCP-Clients | Der Git-Client eines Experten; KI-Assistenten, die das Modell lesen und über `/mcp` Änderungen vorschlagen | [Git-Zugriff](git-and-mirror.md#git-zugriff), [MCP-Clients](running.md#mcp-clients) |
| Reverse Proxy | Ihr eigener (Caddy, Traefik, nginx, IIS): Er terminiert TLS und leitet an den Container weiter | [Reverse Proxy](reverse-proxy.md) |
| Container `c4visual` | Ein Image: der Server, die Dateien der Web-App, der MCP-Endpunkt und der Git-Endpunkt. Läuft als nicht privilegierter Benutzer mit schreibgeschütztem Root-Dateisystem | [Bereitstellung](install.md) |
| PostgreSQL | App-Daten: Personen, Rollen, Sitzungen, Vorschläge, Kommentare, das Audit-Log, Interviews, Caches | [Was wo gespeichert ist](#was-wo-gespeichert-ist) |
| Volume `repo` | Das Git-Repository des Unternehmens: der einzige Ort, der Architekturinhalte enthält | [ADR-0004](../../adr/0004-app-managed-git-repository.md) |
| Wissens-Container | Optional, standardmäßig aus: ein eigenes Image, das Dateien mit Dokumentation über Ihre Systeme liest. Kein Port, kein Volume, keine Datenbank, kein Repository, kein KI-Schlüssel | [Der Wissens-Container](knowledge-container.md) |
| Identitätsanbieter | Ihr OIDC-Anbieter (Entra ID, Keycloak, AD FS oder ein anderer) | [Anmeldung und Rollen](sign-in.md) |
| Git-Host | Eine optionale Kopie des Repositorys in Ihrem GitHub, GitLab oder Azure DevOps | [Push-Mirror](git-and-mirror.md#push-spiegelung) |
| KI-Anbieter | Die API von Anthropic, für die optionalen KI-Funktionen | [KI in C4visual](ai-assistant.md#ki-in-c4visual) |
| Mailserver | Ihr SMTP-Server, für die optionalen Mails: Benachrichtigungen zu Änderungsvorschlägen, eine wöchentliche Zusammenfassung dessen, was wartet, Interview-Einladungen und geplante Wertstrom-Bewertungen | [E-Mail-Benachrichtigungen](email-notifications.md) |

Die Kommandozeile (`c4visual`) und die VS-Code-Erweiterung sind nicht im Bild: Beide arbeiten mit
Dateien auf dem eigenen Rechner der Person und öffnen keine Netzwerkverbindung. Was sie ändern,
erreicht die Installation über Git oder einen Upload, wie jede andere Änderung. Aus dem Visual
Studio Marketplace installiert, aktualisiert VS Code die Erweiterung und fragt dafür den
Marketplace nach neuen Versionen, wie bei jeder Erweiterung; das steuern die Richtlinien von
VS Code ([VS-Code-Erweiterung](git-and-mirror.md#vs-code-erweiterung)).

## Vertrauensgrenzen

- **Internet oder Firmennetz → Reverse Proxy.** TLS, sein Zertifikat und HSTS gehören zum Proxy,
  also zu Ihnen. C4visual terminiert TLS nie selbst.
- **Reverse Proxy → Container.** Unverschlüsseltes HTTP. `compose.yaml` veröffentlicht den Port nur
  auf `127.0.0.1`; läuft der Proxy auf einem anderen Host, muss eine Firewall Port 3000 auf ihn
  beschränken ([Installation, Schritt 6](install.md#installieren)). Beschränkungen des
  Netzwerkzugriffs gehören in diese Firewall; die Client-Adressen sind außerdem der Schlüssel für die
  Drosselung der lokalen Passwortanmeldung und für die Grenzen der öffentlichen Demo, nie für die
  Rollen oder Rechte einer Person.
- **Container → PostgreSQL und das Volume `repo`.** PostgreSQL ist nur innerhalb des
  Compose-Netzwerks erreichbar und wird nicht veröffentlicht; auf [Kubernetes](kubernetes.md)
  ist sein Service clusterintern, und eine NetworkPolicy lässt nur den Pod des Servers zu, wo das
  Netzwerk-Plugin Policies durchsetzt. Die Verbindung ist nicht verschlüsselt.
  Mit Compose verlässt sie den Host nicht; auf Kubernetes läuft sie über das Pod-Netz des Clusters
  und geht zwischen Knoten, wenn die beiden Pods auf verschiedenen laufen, es sei denn, das
  Netzwerk-Plugin verschlüsselt den Pod-Verkehr. Wer den Host oder auf Kubernetes die Knoten und
  Volumes des Clusters (oder ihre Sicherungen) hat, hat alles: Die App verschlüsselt ruhende
  Daten nicht ([Bekannte Grenzen](#bekannte-grenzen)).
- **Wissens-Container → Server.** Optional und ab Werk aus
  ([ADR-0053](../../adr/0053-knowledge-base-about-the-systems.md)). Ein zweiter Container liest Dateien und Seiten von
  außen und wird deshalb wie ein Fremder behandelt: Er teilt ein Netz nur mit dem Server, nicht mit PostgreSQL, und hat ein
  einziges Geheimnis von C4visual, `C4V_KNOWLEDGE_TOKEN`. Es öffnet die Pfade unter `/internal/knowledge/` und sonst nichts, und
  keine Sitzung und kein API-Token öffnet diese. **Schützen Sie es wie ein Passwort:** Mit der [Suche nach Sinn](knowledge-container.md#suche-nach-sinn)
  kann, wer es hat und diese Pfade erreicht, Texte von Dokumenten und Wissensquellen bekommen und die Fragen, die gestellt werden. Der Container fragt nach
  Aufträgen, der Server ruft ihn nie auf. Mehr als 16 KB einer Anfrage liest der Server nur, solange der Container einen Auftrag hat, prüft sie wie jede fremde Eingabe und bereinigt
  Bilder wie bei jedem Hochladen. Der Container erreicht den Port des Servers auch direkt, an Ihrem Reverse Proxy vorbei: Er
  sieht die Anmeldeseite wie jeder Rechner in Ihrem Netz. `C4V_TRUST_PROXY` nennt deshalb nur Ihren Proxy und nie einen
  weiten Bereich, in dem auch das Netz des Containers liegt; sonst könnte er Client-Adressen erfinden.
- **Server → außen.** Nur die vier optionalen Verbindungen aus
  [Ausgehende Verbindungen](#ausgehende-verbindungen), jede zu einem Ziel aus der Umgebung des Servers.
  Keine Einstellung in der App und keine Anfrage kann den Server auf einen anderen Host richten: Er
  ruft keine Adresse ab, die ein Benutzer angibt.
- **Innerhalb der App.** Rollen und der Abteilungsbereich werden auf dem Server für jede Route, jedes
  MCP-Werkzeug, jeden Git-Push und jedes Interview durchgesetzt. Die Ansichtsmodi (Management,
  Key-User, Expert) sind eine Darstellung und schalten nichts frei
  ([ADR-0008](../../adr/0008-roles-department-scope-oidc.md)).
  Besucher der öffentlichen Demo durchlaufen dieselben Prüfungen mit den Nur-Lese-Rechten des
  gemeinsamen Viewers ([Öffentlicher Demo-Modus](public-demo.md),
  [ADR-0037](../../adr/0037-public-read-only-demo.md)).
- **Gespeicherte Ansichten und Tabellen.** Wer das Modell liest, darf Bilder als SVG, PNG und
  Druck-PDF sowie aktuelle Tabellen speichern; sie entstehen im Browser dieser Person, ohne
  ausgehenden Exportdienst. Der Browser liest für Raster- und Druckausgabe nur vorhandene Schriften
  desselben Ursprungs. Die bestehende Route der Katalogvorlage mit Lese-Scope liefert außerdem die
  Katalogexporte als Excel/CSV ab der Rolle Viewer; die Schreibrechte des Imports bleiben unverändert.
  Gespeicherte Dateien liegen außerhalb der Rollen- und Aufbewahrungsregeln von C4visual, wie eine
  heruntergeladene Quelldatei.
- **Dem Identitätsanbieter wird vertraut.** Wer sich beim IdP als eine Person anmelden oder eine
  Person in eine zugeordnete Gruppe aufnehmen kann, erhält die Rolle dieser Person in C4visual.
- **Was mit Personen hinausgeht.** Ein Git-Klon, ein MCP-Client, ein heruntergeladenes
  KI-Kontextpaket oder eine heruntergeladene dbt-Datei und der Push-Mirror halten jeweils die
  Landkarte oder einen Teil davon außerhalb der Rollen und des Audit-Logs von C4visual. Ein Klon
  enthält `main`, die Szenarien, die offenen Vorschläge und die Snapshots mit ihrer Historie; ein
  MCP-Client liest mit den Rechten seiner Person
  (das Modell mit seinen Wertströmen und Übergaben (`get_process_map`) und deren Reifegrad (`get_value_stream_maturity`) mit den KI-Bewertungen (`get_value_stream_report`), die Kommentare an Prozessen mit den Namen ihrer Verfasser (`list_process_comments`), seine Befunde und Dateien mit den Texten der Dokumente, die Vorschläge, die Kennzahldefinitionen, Felder mit ihren
  Codelisten und die abgeleiteten Fakten und Dimensionen sowie die physischen Namen der Datenbanken
  des Unternehmens: Schemas, Tabellen und Spalten mit ihren Datentypen und Schlüsseln, wo jedes Feld
  gespeichert ist und woher es geladen wird, und die Join-Bedingungen, die C4visual ableitet
  (`get_join_path`, `find_source`); nie Geschäftsdatensätze, Stichproben oder Zeilenzahlen)
  und darf das Gelesene an seinen eigenen KI-Anbieter weitergeben; der Mirror macht die Landkarte
  allen zugänglich, die das externe Repository lesen können.
- **Texte von Wissensquellen gehen mit einem MCP-Client oder einem API-Token hinaus** (`search_knowledge`, `get_knowledge_page`, `search_tables`, `get_table`), aber nur von Quellen, bei denen ein Experte Auszüge an eine KI
  erlaubt hat, von den anderen nur Name und System; bis dahin gilt Nein, auch für eine angemeldete Sitzung an `/mcp`. Bilder gehen nie mit einem MCP-Client hinaus; ein API-Token bekommt die einer Quelle mit Ja. Was ein Client vor einem Wechsel auf Nein gelesen hat, ist draußen.
- **Die Texte von Dokumenten gehen auf denselben Wegen hinaus,** mit einem Klon, dem Mirror und einem
  MCP-Client (`get_document`, `search_knowledge`, `list_files`, `get_file`). Arbeitsanweisungen, Testfälle und Systemanleitungen sind
  freier Text: Sie können alles enthalten, was jemand hineingeschrieben hat, auch Namen und Beispiele
  aus echten Aufträgen. Die Zusage oben, *nie Geschäftsdatensätze, Stichproben oder Zeilenzahlen*, gilt
  für das Modell und nicht für sie. Zu einem Text liest ein MCP-Client auch, ob und wann er freigegeben wurde, was sich an seinem Schritt
  seither geändert hat, und wie viele Hinweise von Lesern offen sind, mit dem Tag des letzten. Dabei liest er nicht, wer ihn geschrieben,
  freigegeben oder bestätigt hat, und weder den Text eines Hinweises noch ein Bild oder ein hochgeladenes Original; ein Vorschlag nennt, wer ihn
  gemacht und wer ihn übernommen hat (`get_proposal`), auch einer, der ein Dokument ändert.

### Der Wissens-Container

Dateien mit Dokumentation über Ihre Systeme sind die gefährlichste Eingabe, die C4visual bekommt; deshalb liest sie ein optionaler eigener Container
([ADR-0053](../../adr/0053-knowledge-base-about-the-systems.md)). Ohne `COMPOSE_PROFILES=knowledge` gibt es ihn nicht: kein zweites Image, kein Container, keine Verbindung.

**Was er sieht.** Die Dateien und Seiten, an denen er gerade arbeitet (höchstens eine Website und ein anderer Auftrag zugleich), seine Zugangsdaten und die Anmeldung an Ihrem Proxy, wenn `C4V_KNOWLEDGE_PROXY` eine enthält. Mit der [Suche nach Sinn](knowledge-container.md#suche-nach-sinn) (von Anfang an ein, `C4V_KNOWLEDGE_MEANING`) auch, wenige
auf einmal, **den Text jedes veröffentlichten Dokuments und jeder Wissensquelle, auch der nicht für KI freigegebenen, und jede Frage, die jemand in der Suche stellt**, ohne den Namen der Person. Von all dem behält er
nichts. Er hat **nicht** das Datenbankpasswort, das Sitzungsgeheimnis, das Repository, den KI-Schlüssel oder Daten einer Person über das hinaus, was in diesen Texten steht.

**Was ihn hält.** Ein eigener Benutzer ohne Sonderrechte, ein schreibgeschütztes Root-Dateisystem mit 64 MB für temporäre Dateien, keine Capabilities, keine neuen Rechte, Grenzen für Speicher,
Prozessoren und Prozesse, kein veröffentlichter Port, kein Volume und ein internes Docker-Netz mit dem Server, in dem PostgreSQL nicht ist; ein zweites Netz ist sein Weg ins Internet. Mit jeder Anfrage nennt er seine Version, und eine andere als die des Servers bekommt keine Aufträge. Der Server
prüft alles, was zurückkommt: bekannte Felder, Größen, den Auftrag, zu dem es gehört; Bilder bereinigt er selbst.

**Was das nicht verspricht:**

- **Ein Container ist keine vollkommene Wand.** Ein Fehler in Node, in einem Leseprogramm oder im Kernel kann sie durchbrechen.
- **Docker hält ihn nicht vom Firmennetz fern.** Ohne eine Regel von Ihnen erreicht er jeden Rechner, den der Host erreicht. C4visual lehnt private Adressen ab, doch das bindet nur Code, der noch
  gehorcht. [Die Firewall-Regel](knowledge-container.md#die-firewall-regel) bindet den Container selbst: hinaus nur zum Server, zu den DNS-Servern, die Sie nennen, zu Port 443 auf
  öffentlichen Adressen und zu einem Proxy oder Port, den Sie nennen. Auf Kubernetes tut eine NetworkPolicy dasselbe, wo das Netzwerk-Plugin sie durchsetzt.
- **Beides hindert ihn nicht daran, etwas ins Internet zu schicken,** über Port 443 oder versteckt in den Namen, nach denen er einen DNS-Server fragt.
- **Eine schädliche Datei, die ihn übernommen hat,** könnte hinausschicken, woran der Container arbeitet, also Dateien und Seiten und mit der Suche nach Sinn auch Dokumente und Fragen, andere Rechner versuchen, wo keine Regel sie aufhält, falsche Inhalte zurückgeben und die Reihenfolge der Treffer verfälschen. Ohne die Suche nach Sinn bekommt er weder Dokumente noch Fragen. Die Datenbank, das Repository
  und den KI-Schlüssel erreicht sie nicht: Dorthin führt nur ein Fehler, der den Container selbst durchbricht, zum Beispiel im Kernel. Die Anmeldeseite des Servers erreicht sie am Reverse Proxy vorbei, wie
  jeder Computer in Ihrem Netz; die Versuche dort sind je Adresse begrenzt.

**Ins Internet** baut er eine Verbindung nur auf, wenn `C4V_KNOWLEDGE_HOSTS` einen Host nennt, nur mit `https` und nur zu einem Host dieser Liste; er vergleicht mit seiner eigenen Kopie, nicht mit dem, was der Server sagt.
Den Namen löst er selbst auf, lehnt ihn ab, wenn eine seiner Adressen privat ist, und verbindet sich mit genau der Adresse, die er geprüft hat. Weiterleitungen prüft er ebenso.
Er sendet keine Cookies und keine Anmeldung. Mit `C4V_KNOWLEDGE_PROXY` muss Ihr Proxy private Adressen ablehnen, weil der Container sie nicht mehr sieht. Seiten liest er wie eine Datei
in einem eigenen Prozess; die kleinen Dateien, die sagen, was gelesen werden darf (`robots.txt`, `tdmrep.json`), die Übersichten einer Website und die Listen eines Wikis liest das Programm selbst, in festen Größen.

## Was wo gespeichert ist

Die Tabelle ist die Übersicht. Zu einem Ort mit Link steht darunter alles.

| Ort | Was | Wie lange |
|---|---|---|
| [Git (Volume `repo`)](#git-volume-repo) | Die Architekturdateien und die Texte von Dokumenten mit ihrer vollständigen Historie; Name und E-Mail-Adresse jedes Autors | Dauerhaft; die Historie wird nie umgeschrieben |
| [PostgreSQL: Personen](#postgresql-personen) | Name, E-Mail-Adresse, Gruppen, Rollen und Einstellungen aller, die sich einmal angemeldet haben; bei einem lokalen Konto ein Hash seines Passworts | Bis zur Entfernung in der Datenbank |
| PostgreSQL: Sitzungen | Ein Hash des Sitzungstokens, sein Ablauf und bei einer OIDC-Anmeldung das ID-Token des IdP (für die Abmeldung beim IdP) | Bis zur Abmeldung; eine abgelaufene Sitzung (standardmäßig nach 12 Stunden) wird bei einer späteren Anmeldung entfernt |
| PostgreSQL: API-Tokens und MCP-Verbindungen | Ein Hash jedes Tokens, sein Name, seine Berechtigungen, sein Ablauf und seine letzte Verwendung; die registrierten MCP-Clients | 90 Tage nach Ablauf gelöscht, oder sofort beim Widerruf ([Lebensdauer](running.md#lebensdauer)) |
| PostgreSQL: Vorschläge | Titel, Beschreibung, Verlauf, Kommentare, Lesemarkierungen, die gespeicherten Bearbeitungsoperationen und Zusammenfassungen. Der Inhalt selbst liegt in Git | Dauerhaft; ein Admin kann Texte schwärzen und Kommentare löschen ([Personenbezogene Daten](running.md#personenbezogene-daten)) |
| PostgreSQL: Audit-Log | Wer was wann über welchen Kanal geändert hat. Keine IP-Adressen, keine Dateiinhalte | Standardmäßig 365 Tage ([Audit-Log](#audit-log)) |
| [PostgreSQL: Interviews](#postgresql-interviews) | Einladungen, mit der E-Mail-Adresse einer Person, die sich noch nicht angemeldet hat; das Gespräch, der Entwurf, seine Zusammenfassung und offenen Punkte; das Projektbriefing der Admins | Gespräch und Entwurf: standardmäßig 90 Tage nach der Entscheidung, oder 30 Tage nach dem Ende, wenn nichts gesendet wurde. Zusammenfassung und offene Punkte: ohne Frist |
| [PostgreSQL: Wertstrom-Bewertungen](#postgresql-wertstrom-bewertungen) | Die Berichte der KI zu Wertströmen, die Entwürfe aus ihren Ideen, wer sie angefordert hat und wann; der Wochenplan | Bis zur Löschung aus der Datenbank; der Wochenplan, bis ein Admin ihn ausschaltet |
| [PostgreSQL: Mail-Ausgang](#postgresql-mail-ausgang) | Welche Benachrichtigung auf welche Person wartet und wem Bescheid gesagt wurde. Keine Adresse und kein Text | Gesendet: einen Tag, nach einer geplanten Bewertung acht. Wartend: 24 Stunden nach der Fälligkeit |
| [PostgreSQL: Prozesskommentare](#postgresql-prozesskommentare) | Die Kommentare und Antworten zu Prozessen und Schritten, mit Autor und Zeitpunkt | Bis zur Löschung; kein automatisches Ablaufen |
| [PostgreSQL: Hinweise von Lesern](#postgresql-hinweise-von-lesern) | Was Leser melden, mit dem Tag. **Nicht, wer es gemeldet hat** | Bis zum endgültigen Löschen; ein geschlossener 90 Tage |
| PostgreSQL: Farbprofile | Die Namen und Farben der Farbprofile, die ein Admin gespeichert hat, und welches davon der Unternehmensstandard ist ([Farben](customization.md#farben)). Keine personenbezogenen Daten | Bis ein Admin sie löscht |
| PostgreSQL: ausgeschaltete Bereiche | Welche Bereiche ein Admin ausgeschaltet hat und seit wann ([Funktionen ein oder aus](customization.md#funktionen-ein-oder-aus)). Keine personenbezogenen Daten | Bis ein Admin sie einschaltet |
| [PostgreSQL: Aufträge des Wissens-Containers](#postgresql-aufträge-des-wissens-containers) | Was der Container tun sollte, für wen und wie es ausging. Keine Datei, kein Text einer Seite, kein Bild | 30 Tage nach dem Ende eines Auftrags |
| [PostgreSQL: Lesen von Websites](#postgresql-lesen-von-websites) | Die Adressen der Seiten einer Website, solange sie gelesen wird | Bis alles gelesen oder der vorbereitete Stand weg ist |
| [PostgreSQL: Word-Dateien beim Übernehmen](#postgresql-word-dateien-beim-übernehmen) | Die Dateien, wie sie sind, mit Autoren und Kommentaren, und was daraus gelesen wurde. Nur diese Person kann sie öffnen | Bis gespeichert oder verworfen, höchstens 24 Stunden |
| [PostgreSQL: Entwürfe von Dokumenten durch die KI](#postgresql-entwürfe-von-dokumenten-durch-die-ki) | Die Dateien, wie sie sind, oder ihr Text und ihre Bilder, der Hinweis der Person und der Entwurf. Nur diese Person kann sie öffnen | Bis gespeichert oder verworfen, höchstens 24 Stunden |
| PostgreSQL: Texte aus einem KI-Entwurf | Der Schlüssel eines Dokuments und die Inhaltskennung eines Textes, der aus einem solchen Entwurf kam, und wann: die Marke „Mit KI entworfen“. Kein Text und keine Person | Keine Frist; eine Wiederherstellung ohne Datenbank verliert die Marke |
| [PostgreSQL: Bilder von Dokumenten](#postgresql-bilder-von-dokumenten) | Die Bilder ohne Ort, Gerät, Zeit und Autor; wer sie zuerst hochgeladen hat. Was ein Bild *zeigt*, bleibt | Bis ein Admin sie löscht oder aufräumt; Hash, Typ, Größe und Zeitpunkte bleiben |
| [PostgreSQL: Wissensquellen](#postgresql-wissensquellen) | Seiten, Bilder und Listen von Tabellen, die andere geschrieben haben; wer für die Kopie und die Nutzung durch eine KI geantwortet hat. Nie Zeilen aus der Datenbank eines Systems | Bis ein Experte die Quelle löscht oder einen neuen Stand verwendet |
| [PostgreSQL: Freigaben von Dokumenten](#postgresql-freigaben-von-dokumenten) | Wer welchen Text geschrieben, gemergt, freigegeben, übernommen oder bestätigt hat, mit dem damaligen Namen, und worauf der Text beruht | Dauerhaft, anders als das Audit-Log |
| [PostgreSQL: Caches](#postgresql-caches) | Kompilierte Modelle und für die Suche aufbereitete Texte; bei Bedarf neu gebaut | Stündlich bereinigt; der Text eines Dokuments bleibt bis einen Tag nach der letzten Version, die ihn enthält |
| Der Browser jeder Person | Was jemand geschrieben und noch nicht gespeichert hat, im Editor der Dateien und in dem der Dokumente, und Auswahlen wie die Abteilung unter „Anleitungen“ | Bis es gespeichert oder verworfen ist; das Abmelden entfernt die ungespeicherte Arbeit der Person. Endet die Sitzung von selbst, bleibt sie, und die Auswahlen bleiben immer |
| Arbeitsspeicher des Servers | Uploads, die auf ihre Bestätigung warten, der Status des Mirrors und der Mail, die letzten Warnungen und Fehler für die [Support-Datei](#support-datei), und die Antworten auf das, was jede Person zuletzt angelegt oder gespeichert hat, falls eine unterwegs verloren ging: ein Commit, ein Vorschlag mit Titel und Notiz, ein Kommentar mit seinem Text, eine Quelle, ein Szenario. Nie ein Hinweis eines Lesers, ein API-Token, ein Passwort oder eine Einladung zum Interview | Bis sie verwendet werden oder ablaufen, oder bis zum nächsten Neustart; die Antworten 10 Minuten lang, höchstens 20 je Person |
| `.env` und Secret-Dateien auf dem Host | Das Sitzungsgeheimnis, das Datenbankpasswort, der Passwort-Hash des lokalen Admins, das OIDC-Client-Secret, das Mirror-Token, der KI-Schlüssel, die SMTP-Anmeldedaten, die Zugangsdaten des Wissens-Containers und die Anmeldung an seinem Proxy | Von Ihnen aufzubewahren und zu rotieren |
| [Serverprotokoll (Ausgabe des Containers)](#serverprotokoll-ausgabe-des-containers) | Benutzer-IDs, die verbindende Adresse und welche Seite oder welches Dokument jemand geöffnet hat. Nie Namen, Passwörter, Tokens, Modellinhalte oder wonach jemand sucht | Ihre Log-Rotation |

Geheimnisse werden aus der Umgebung gelesen (das Mirror-Token, der KI-Schlüssel, die Zugangsdaten des Wissens-Containers und die SMTP-Adresse
mit ihren Anmeldedaten auch aus einer Datei) und nie in die Datenbank geschrieben, an den Browser
gesendet oder protokolliert. Tokens, die C4visual ausgibt (Sitzungen, API-Tokens, MCP-Verbindungen),
werden nur als SHA-256-Hashes gespeichert: Ein Datenbank-Dump enthält kein Token, das C4visual
akzeptiert.

### Die Einzelheiten

#### Git (Volume `repo`)

**Was:** Die Architekturdateien (`.c4v`, `.bpmn`, `c4visual.json`) und die Texte von Dokumenten (`.md`) mit ihrer vollständigen Historie: `main`, Szenarien, offene und geschlossene Vorschläge, Snapshots. Ein Name in einem Dokument bleibt in dieser Historie, auch wenn der Text geändert wird. Commits tragen Namen und E-Mail-Adresse des Autors; neue Archivvermerke von Szenarien bewahren außerdem die Signatur der archivierenden Person und das Archivierungsdatum.

**Wie lange:** Dauerhaft. Die Historie wird nie umgeschrieben ([Git bewahrt seine Historie](running.md#git-behält-seine-historie)).

#### PostgreSQL: Personen

**Was:** Für alle, die sich einmal angemeldet haben: der Subject-Wert des IdP, Anzeigename, E-Mail-Adresse, die Gruppen der letzten Anmeldung und deren Zeitpunkt; Rollenzuordnungen und direkte Rollen; Ansichtsmodus, Sprache, Farbschema und Farbprofil jeder Person. Für ein [lokales Konto](sign-in.md#ohne-firmen-login): sein Benutzername, Name, eine optionale E-Mail-Adresse und ein scrypt-Hash seines Passworts, nie das Passwort.

**Wie lange:** Bis zur Entfernung in der Datenbank; die App hat keine Aktion, die eine Person löscht, außer bei einem lokalen Konto, das sich nie angemeldet hat.

#### PostgreSQL: Interviews

**Was:** Einladungen mit dem Schwerpunkt der einladenden Person und den Schlüsseln der Dokumente, von denen sie ausgehen; für eine Person, die sich noch nicht angemeldet hat, die E-Mail-Adresse, auf die die Einladung wartet; das Gespräch, der Entwurf, die Zusammenfassung der Änderungen, die offenen Punkte, der akzeptierte Datenhinweis, Token-Zählungen; das Projektbriefing der Admins mit seinen Hinweisen zur Organisation und seinem Versionsverlauf (die neuesten 50 Versionen, jede mit dem Admin, der sie gespeichert hat).

**Wie lange:** Das Gespräch und der Arbeitsentwurf werden immer nach einer festgelegten Frist gelöscht: bei einem gesendeten Interview standardmäßig 90 Tage, nachdem der Vorschlag übernommen oder abgelehnt ist, bei einem nicht gesendeten 30 Tage nach seinem Ende. Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag. ([Was aufbewahrt wird und wie lange](ai-assistant.md#was-aufbewahrt-wird-und-wie-lange)).

#### PostgreSQL: Wertstrom-Bewertungen

**Was:** Jeder KI-Bewertungsbericht eines Wertstroms: der bewertete Stand von `main`, Sprache, Modell, der regelbasierte Reifegrad, der Text des Berichts mit den Elementschlüsseln, die er nennt, wer ihn gestartet hat (eine Person oder der Wochenplan), wann, und seine Token-Zahlen; jeder Vorschlagsentwurf aus einer seiner Ideen: die entworfenen Änderungen, die Erläuterung der KI, die Auswirkung, warum er abgelehnt wurde, wer ihn angefordert hat, wann, seine Token-Zahlen und der Vorschlag, der daraus entstand; je geplantem Wertstrom sein Wochentag und seine letzte Prüfung.

**Wie lange:** Bis zur Löschung aus der Datenbank; ein Zeitplan, bis ein Admin ihn ausschaltet ([Was aufbewahrt wird](ai-assistant.md#was-aufbewahrt-wird-und-wie-lange)).

#### PostgreSQL: Mail-Ausgang

**Was:** Bei konfigurierter Mail je wartender Benachrichtigung: die Benutzer-ID der Person, die Nummer des Vorschlags, die Art des Ereignisses und wer an der Reihe ist; je offenem Vorschlag, wem Bescheid gesagt wurde; je Person der Montag der letzten wöchentlichen Zusammenfassung mit kurzen Prüfsummen dessen, was wartete; je wartender Interview-Einladung per E-Mail: welche Einladung und der Name der Abteilung; je Mail zu einer geplanten Wertstrom-Bewertung: die Benutzer-ID der Person, Schlüssel und Name des Wertstroms, die Bewertung mit ihrem Reifegrad und dem davor oder die Budgetgrenze, die sie übersprungen hat. Keine Adresse und kein Text. Die zwei Mail-Schalter jeder Person liegen bei ihren Einstellungen.

**Wie lange:** Ein gesendeter Eintrag wird nach einem Tag gelöscht (einer zu einer geplanten Bewertung nach acht Tagen); ein wartender wird gesendet oder 24 Stunden nach seiner Fälligkeit verworfen ([E-Mail-Benachrichtigungen](email-notifications.md#personenbezogene-daten-und-das-protokoll)).

#### PostgreSQL: Prozesskommentare

**Was:** Die Kommentare zu Prozessen und ihren Schritten aus den Prüfungen ([ADR-0044](../../adr/0044-comments-on-processes-are-app-data.md)): Prozessschlüssel und Schritt, Art, Status, der Text und seine Antworten, die Benutzer-IDs und Zeiten von Autor und Erlediger, der Commit von `main` und ein Fingerabdruck des Prozesses zu diesem Zeitpunkt.

**Wie lange:** Bis zur Löschung: Der Autor löscht einen Kommentar, solange er keine Antwort hat, ein Admin jeden (mit seinen Antworten); der Text wird sofort geleert, die Zeile bleibt ohne ihn. Höchstens 500 Kommentare je Prozess und 100 Antworten je Kommentar. Kein automatisches Ablaufen.

#### PostgreSQL: Hinweise von Lesern

**Was:** Was Leser mit „Stimmt nicht oder fehlt?“ melden ([ADR-0052](../../adr/0052-readers-report-mistakes-without-a-name.md)): die Art, der Text, das Element oder der Schritt, die gelesene Version, **der Tag ohne Uhrzeit**, die zuständige Abteilung, der Status und der Vorschlag oder Commit, der daraus entstand. **Nicht, wer einen Hinweis gegeben, geschlossen oder weitergegeben hat.** Dazu Text und Link „Wo gibt es Hilfe?“.

**Wie lange:** Bis zum endgültigen Löschen; ein geschlossener verschwindet nach 90 Tagen.

#### PostgreSQL: Aufträge des Wissens-Containers

**Was:** Nur mit dem [Container](../../reference/configuration.md#knowledge-container): die Art jedes Auftrags, wer ihn gestartet hat, wann, wie weit er kam und warum er fehlschlug, in festen Wörtern; Version und letzter Kontakt des Containers; von einem Blick auf eine Website auch Adresse, Titel und Lizenzlinks. Keine Datei, kein Text einer Seite, kein Bild.

**Wie lange:** 30 Tage nach dem Ende eines Auftrags.

#### PostgreSQL: Lesen von Websites

**Was:** Während eine Website in eine Wissensquelle gelesen wird: die Adresse, von der es ausgeht, die Liste der Adressen ihrer Seiten und welche davon gelesen sind, ob jemand es angehalten hat und warum die Website nicht mehr gelesen wird.

**Wie lange:** Die Liste verschwindet, wenn alles gelesen oder der vorbereitete Stand weg ist.

#### PostgreSQL: Word-Dateien beim Übernehmen

**Was:** Je offenem Import einer Person: die Word-Dateien, wie sie sind, also auch mit Autoren, Kommentaren und nachverfolgten Änderungen; der Text und die bereinigten Bilder daraus; die Namen der Dateien. Nur diese Person kann sie öffnen, kein Admin und kein API-Token. Nichts davon ist schon ein Dokument, und kein Bild liegt im Bildspeicher.

**Wie lange:** Bis der Import gespeichert oder verworfen wird, spätestens 24 Stunden nach dem Öffnen. Ein angehaltener Server löscht sie beim Start. Ein vierter offener Import einer Person verwirft ihren ältesten.

#### PostgreSQL: Entwürfe von Dokumenten durch die KI

**Was:** Je Entwurf einer Person ([Entwürfe von Dokumenten](ai-assistant.md#entwürfe-von-dokumenten)): die PDF-Dateien, wie sie sind; Text und bereinigte Bilder der Word- und Bilddateien; die Namen der Dateien, der Hinweis der Person, der überarbeitete Text und der Entwurf; bei Testfällen der Prozess, die Namen seiner Schritte, der Dokumente und aufgerufener Prozesse und die Vorschläge. Nur diese Person kann sie öffnen, kein Admin und kein API-Token.

**Wie lange:** Bis der Text oder die Testfälle gespeichert sind oder der Entwurf verworfen ist, spätestens 24 Stunden nach dem Öffnen. Höchstens fünf Entwürfe je Person und 200 MB für alle zusammen.

#### PostgreSQL: Bilder von Dokumenten

**Was:** Die Bilder, die Arbeitsanweisungen, Testfälle und Systemanleitungen zeigen, je Inhalt einmal: die Darstellung ohne Ort, Gerät, Zeit, Autor und andere Angaben, die der Server vor dem Speichern entfernt; die Größe, wer es zuerst hochgeladen hat und wann. Was ein Bild *zeigt*, etwa ein Name auf einem Screenshot, bleibt.

**Wie lange:** Bis ein Admin es löscht: endgültig, überall wo es genannt wird, und der Inhalt wird danach abgewiesen; oder beim Aufräumen von Bildern, die kein Dokument nutzt. Hash, Typ, Größe und Zeitpunkte bleiben; der Inhalt und wer es hochgeladen hat, bleiben nicht.

#### PostgreSQL: Wissensquellen

**Was:** Dokumentation über ein System, die andere geschrieben haben ([ADR-0053](../../adr/0053-knowledge-base-about-the-systems.md)): was ein Experte über die Quelle angibt, auf welcher Grundlage das Unternehmen eine Kopie aufbewahrt und ob Auszüge an eine KI gehen dürfen, jeweils mit der Person, ihrem damaligen Namen und dem Zeitpunkt; die Seiten mit ihren Bildern, dem Weg zum Original und der Version; von einer Seite, die es nicht mehr gibt, ihre Adresse und der Tag, damit ein alter Link das sagt; von der Datenbank eines Systems die Namen, Typen, Schlüssel und Beschreibungen ihrer Tabellen und Spalten, nie Zeilen, Beispiele oder Anzahlen. Keine Autoren, keine Seitenhistorie, keine Kommentare und keine Dateieigenschaften, und nicht die Datei selbst. Von Dateien, die eine Person eingebracht hat: Name, Größe, Titel, Version und Ausgabe, wer sie wann mit welchen Antworten verwendet hat, und für welche davon diese Person die Kopie bestätigt hat, obwohl das PDF sie verbietet. Alle, die das Modell lesen dürfen, lesen den verwendeten Stand; auf welcher Grundlage die Kopie aufbewahrt wird und wer geantwortet hat, sehen nur Experten und Admins.

**Wie lange:** Bis ein Experte die Quelle löscht oder einen neuen Stand verwendet: Ab diesem Moment kann niemand den alten lesen, seine Zeilen und Bilder verlassen die Datenbank kurz danach. Ein vorbereiteter Stand, über den niemand entscheidet, verschwindet 24 Stunden nach seiner letzten Änderung (von einer Person hochgeladene Dateien und Listen) oder nach 30 Tagen. Von einer Seite, die ein Experte endgültig entfernt, bleiben nur ihr Verweis, ihre Nummer im Wiki und ein Fingerabdruck ihres Textes, damit nichts sie für dieses System wieder hereinbringt.

#### PostgreSQL: Freigaben von Dokumenten

**Was:** Zu jedem Text eines Dokuments, der auf `main` oder in ein Szenario kam: wer ihn gemergt, committet oder gepusht hat, mit dem damaligen Namen, wann, mit welchem Commit und auf welchem Weg, und ob die Abteilung ihn freigegeben hat oder er übernommen wurde; und worauf der Text beruht: der Name seines Schritts, wer ihn ausführt, sein System, seine Daten und Schnittstellen, oder Name und Lebenszyklus des beschriebenen Systems. Ab 0.6.1 auch, wer den Text geschrieben hat, mit dem damaligen Namen, und jede Bestätigung mit „Gilt weiterhin“: wer, wann, auf welchem Commit und für welche Fakten. Alle, die das Modell lesen dürfen, sehen es ([ADR-0049](../../adr/0049-documents-belong-to-processes-and-steps.md)).

**Wie lange:** Dauerhaft, anders als das Audit-Log: Ein Ausdruck muss noch sagen, wer freigegeben hat. Der Name bleibt auch, wenn der Datensatz der Person aus der Datenbank entfernt wird.

#### PostgreSQL: Caches

**Was:** Kompilierte Modelle je Commit, die für die Suche aufbereiteten Texte der Dokumente und der Wissensquellen mit den daraus berechneten Zahlen und zu jedem offenen Vorschlag, welche Abteilung ihn freigeben darf; bei Bedarf neu gebaut.

**Wie lange:** Stündlich bereinigt ([Kompilieren](running.md#kompilieren)); ein aufbereiteter Text verschwindet einen Tag nach der letzten Version, die ihn enthält, der einer Wissensquelle mit seiner Seite, seine Wörter innerhalb von Minuten.

#### Serverprotokoll (Ausgabe des Containers)

**Was:** JSON-Zeilen mit Benutzer-IDs und der verbindenden Adresse (der des Proxys, sofern `C4V_TRUST_PROXY` nicht gesetzt ist); nie Namen, Passwörter, Tokens oder Modellinhalte und nie, wonach jemand in Dokumenten oder im Wissen sucht: Die Wörter stehen im Inhalt der Anfrage, nicht in ihrer Adresse. Für die Suche nach Sinn geht die Frage weiter an den Wissens-Container, nur durch den Speicher: Keine Tabelle und kein Protokoll der beiden enthält sie. Die Adresse einer Anfrage nennt die Seite oder das Dokument, das jemand geöffnet hat. Ein gesendeter Hinweis hinterlässt keine Zeile. PostgreSQL zeigt Suchwörter und Hinweise nur, wenn Sie dort das Protokollieren von Anweisungen mit ihren Parametern einschalten ([Logs](running.md#logs)).

**Wie lange:** Ihre Log-Rotation.

#### Support-Datei

**Was:** Ein Admin mit einer Login-Sitzung kann eine Datei für jemanden zusammenstellen, der bei einem Fehler hilft ([Support-Datei](running.md#support-datei)). Dafür behält der Server bis zu 100 verschiedene Warnungen und Fehler im Arbeitsspeicher: seine eigenen festen Meldungen, Codes, das Muster
der Route, Anzahl und Zeit. Nie den Text eines Fehlers, einen Namen, eine Adresse, eine Benutzer-ID oder etwas aus der Architektur. Zu einem Hinweis eines Lesers, der fehlschlug, steht dort der Tag, nicht die Uhrzeit; ein anderer Fehler desselben Tages kann sie eingrenzen. Die Datei selbst entsteht jedes Mal neu aus geschlossenen Listen von Wörtern und aus Zahlen,
ein Text von anderswo kommt also nicht hinein; sie wird nirgends gespeichert und nirgendwohin gesendet. Sie verrät, welche Teile von C4visual genutzt werden, wie groß Speicherplatz und Arbeitsspeicher sind, wie viele E-Mails und Lesevorgänge für Wissensquellen warten und wann etwas fehlgeschlagen ist. Ein API-Token bekommt sie nicht. Das Serverprotokoll sagt, wer eine zusammengestellt hat, außer `C4V_LOG_LEVEL` lässt die Zeilen der Stufe `info` weg
([ADR-0056](../../adr/0056-support-file.md)).

**Wie lange:** Bis zum nächsten Neustart.

## Anmeldung und Berechtigungen

**Anmeldung.** Personen melden sich bei Ihrem Identitätsanbieter mit OpenID Connect an (Authorization
Code mit PKCE; State und Nonce werden geprüft, die Signatur des ID-Tokens wird gegen die Schlüssel des
IdP verifiziert, und der Issuer muss `https` verwenden; unverschlüsseltes http nur für einen IdP auf
localhost in der Entwicklung). C4visual speichert keine Passwörter dieser Personen und hat keine
Selbstregistrierung. Die einzige Ausnahme ist der **lokale Admin** für die Ersteinrichtung und als
Notfallzugang: ein Konto aus der Umgebung des Servers, mit einem Passwort von mindestens 12 Zeichen,
am besten als scrypt-Hash angegeben (`C4V_ADMIN_PASSWORD_HASH`), damit `.env` kein Klartextpasswort
enthält. Sie können ihn abschalten, sobald OIDC funktioniert
([Der lokale Admin](sign-in.md#der-lokale-administrator)).

**Ohne Unternehmensanmeldung** hat eine Installation **lokale Konten**
([ADR-0038](../../adr/0038-local-accounts.md), `C4V_LOCAL_ACCOUNTS`: standardmäßig nur eingeschaltet,
solange kein Identitätsanbieter konfiguriert ist). Ein Admin legt sie in der App an; eine
Selbstregistrierung gibt es weiterhin nicht. Dann speichert C4visual doch Passwort-Hashes: scrypt mit
einem zufälligen Salt je Passwort, in PostgreSQL, nie das Passwort. Der Server erzeugt das erste
Passwort, zeigt es dem Admin einmal und nimmt es nur für einen Zweck an, das Setzen des eigenen
Passworts der Person: Ein Einmalpasswort startet keine Sitzung. Ein neues Passwort braucht mindestens
12 Zeichen und darf weder der Benutzername noch eines der häufigsten Passwörter sein; es gibt keine
Regeln zur Zusammensetzung und keinen erzwungenen Wechsel.
Ein falsches Passwort, ein unbekannter Benutzername und ein deaktiviertes Konto erhalten dieselbe
Antwort, nach demselben Rechenaufwand. Ein deaktiviertes Konto verliert sofort seine Sitzungen,
API-Tokens und MCP-Verbindungen.
Es gibt keinen zweiten Faktor und kein Zurücksetzen per E-Mail (ein Admin setzt zurück): Wo eine
Unternehmensanmeldung vorhanden ist, nutzen Sie sie
([Ohne Unternehmensanmeldung](sign-in.md#ohne-firmen-login)). Der
[Schnellstart](../getting-started/quick-start.md), der zum Ausprobieren von C4visual auf einem
Rechner gedacht und keine Installation ist, hat außerdem je Rolle eine fertige Anmeldung für die
Personen des Beispielunternehmens: Ihre zufälligen Passwörter liegen in seinem Docker-Volume neben dem
des Admins und werden in seinem Log ausgegeben. Nur der Schnellstart übergibt dem Server ihre Liste
(`C4V_QUICKSTART_LOGINS`), und der Server legt sie ohne Einmalpasswort an, nur als letzten Schritt
beim Laden des Beispielunternehmens, protokolliert wie ein „Konto anlegen“ eines Admins; ein
Schnellstart, der sein eigenes Unternehmen enthält, hat keine. Eine Installation aus `compose.yaml`,
der eigene Befehl des Images und eine öffentliche Demo legen kein solches Konto an (eine öffentliche
Demo weist die Variable zurück).

**Rollen.** `viewer` liest, `keyuser` schlägt außerdem Änderungen für die eigenen Abteilungen vor,
`expert` ändert das ganze Modell und prüft Vorschläge, `admin` führt außerdem die Administration.
Rollen kommen aus IdP-Gruppen, die ein Admin in der App zuordnet, oder werden einer Person direkt
gegeben; eine Person ohne Rolle kann sich anmelden, erhält aber keinen Zugriff
([Die vier Rollen](sign-in.md#die-vier-rollen),
[ADR-0008](../../adr/0008-roles-department-scope-oidc.md)). Die Rollen werden bei jeder Anfrage
aufgelöst, sodass eine entfernte Zuordnung oder direkte Rolle sofort wirkt.

**Der Abteilungsbereich** begrenzt, was ein Key-User *ändern* darf (die Dateien seiner Abteilungen),
nicht, was er liest: Alle mit einer Rolle lesen das ganze Modell und jeden Vorschlag.

**Ein ausgeschalteter Bereich ist nicht geschützt.** Ein Admin kann Bereiche ausblenden, die das Unternehmen nicht nutzt ([Funktionen ein oder aus](customization.md#funktionen-ein-oder-aus)). Das räumt die App auf und ändert kein
Recht: Wer etwas vorher lesen konnte, kann es weiterhin. Das Modell bleibt im Editor und über git, die API und MCP erreichbar, Kommentare und Wissensquellen über die API und MCP.
Eine Wissensquelle, die niemand für KI freigegeben hat, bleibt für KI-Clients und API-Tokens gesperrt.

**Wer wohin schreibt.** Experten und Admins committen direkt auf `main` und in Szenarien. Key-User,
MCP-Clients, das Interview und die KI erzeugen immer einen Änderungsvorschlag, den ein Experte
übernimmt oder ablehnt ([ADR-0023](../../adr/0023-change-proposal-workflow.md#permissions)). Zwei
Ausnahmen, beide nur aus einer angemeldeten Sitzung und im Audit-Log: Ein Key-User übernimmt einen Vorschlag, der **nichts als
Dokumente seiner eigenen Abteilung** ändert, lehnt ihn ab oder fragt zurück; übernehmen darf er auch den eigenen.
Das entscheidet der Server jedes Mal, indem er die Dateien vor und nach dem Merge vergleicht, nie nach dem, was der Vorschlag über sich
sagt; eine Änderung an anderer Stelle derselben Datei, auch nur ein Kommentar, braucht einen
Experten ([ADR-0051](../../adr/0051-departments-approve-their-own-documents.md)). Und in der App setzt ein Key-User den Status der Prozesse seiner eigenen Abteilung direkt,
auf `main` oder in einem Szenario; der Server prüft die Abteilung und schreibt jede Änderung ins
Audit-Log ([ADR-0046](../../adr/0046-keyusers-commit-process-review-status.md)). Auch eine Seite der
Administration committet auf `main`: Dort legt ein Admin fest, welche Abteilungen bei fehlenden
Arbeitsanweisungen gewarnt werden. Sie ist für Admins mit einer Anmeldesitzung, nie mit einem API-Token, und
ändert nur diese Einstellung in `c4visual.json`. Experten können die Datei selbst weiterhin ändern
([ADR-0050](../../adr/0050-missing-instruction-warning-follows-the-department.md)). Kein
Schreibvorgang auf `main` oder ein Szenario darf neue Fehler in das Modell bringen, und es gibt keine
Übersteuerung.

**API-Tokens** lassen Git- und MCP-Clients für eine Person handeln. Jedes hat Berechtigungen („Lesen“, „Vorschlagen“,
„Ändern“; höchstens, was die Rolle erlaubt), einen Ablauf von höchstens 365 Tagen und nie mehr Rechte,
als sein Eigentümer in diesem Moment hat. Ein Token kann nie Tokens anlegen oder widerrufen, Rollen
ändern, das Audit-Log lesen oder Einstellungen ändern: Dafür braucht es eine Anmeldesitzung. Admins
sehen und widerrufen jedes Token
([API-Tokens](running.md#api-tokens), [ADR-0024](../../adr/0024-api-tokens-and-git-access.md)).

**MCP-Anmeldung.** MCP-Clients können sich mit der Unternehmensanmeldung statt mit einem eingefügten
Token verbinden: C4visual ist der OAuth-2.1-Autorisierungsserver seines eigenen Endpunkts `/mcp`.
Eine Person genehmigt jede Verbindung auf einer Zustimmungsseite; die Verbindung liest und schlägt
höchstens vor, committet nie, gilt 90 Tage und wird wie ein Token aufgelistet und widerrufen
([MCP-Anmeldung](install.md#mcp-anmeldung), [ADR-0034](../../adr/0034-mcp-oauth.md)).

**Git über HTTPS** ist für Experten und Admins, mit einem API-Token als Passwort; Browsersitzungen
werden dort ignoriert
([Was Git sieht und abweist](git-and-mirror.md#was-git-sieht-und-abweist)).

**Interview-Einladungen.** Ein Experte oder Admin kann eine Person ohne Rolle (eine
Abteilungsleitung) zu einem Interview einladen. Die Einladung erlaubt ihr, für diese eine Abteilung
nur über das Interview vorzuschlagen, und endet mit ihm
([ADR-0017](../../adr/0017-interview-assistant.md)). Wer sich noch nie angemeldet hat, wird über
die E-Mail-Adresse eingeladen: Die Einladung wartet auf eine Anmeldung, deren Claim `email` dieser
Adresse entspricht, nie auf eine als unbestätigt markierte, und die Adresse wird dann gelöscht,
ebenso beim Widerruf oder wenn die Einladung abläuft. Der Abgleich vertraut dem Claim `email` des
IdP ([Einladungen über die E-Mail-Adresse](sign-in.md#die-vier-rollen)).

**Was keine Anmeldung braucht:** die eigenen Dateien der Web-App und die Anmeldeseite, die
Zustandsprüfung (`/api/v1/health`: Status, Version, Commit, Bereitschaft und Zugriff des Repositorys
sowie aggregierte Kompilierzähler; keine Modellinhalte), das Branding des Unternehmens (Name, Logo,
Akzentfarbe) und die Endpunkte der MCP-Anmeldung (Metadaten, Client-Registrierung, Token-Austausch).
`/mcp` und `/git` antworten ohne Zugangsdaten mit 401.

Die öffentliche Build-Kennung der Zustandsprüfung erlaubt einem nicht angemeldeten Aufrufer bewusst,
die installierte Version zu erkennen (Fingerprinting). Dieser Kompromiss lässt den Betrieb ein Upgrade
prüfen, bevor sich jemand anmeldet. Sie fügt keine Informationen über Rechner, Konten oder
Arbeitsbereich hinzu. Die öffentlichen Dateien `/LICENSE.txt` und `/THIRD-PARTY-NOTICES.txt` enthalten
nur Lizenztexte der Software.

**Öffentlicher Demo-Modus.** `C4V_PUBLIC_DEMO=true` ist standardmäßig aus und für eine eigene
Installation gedacht: Anonyme Besucher lesen das Modell dann als ein gemeinsamer `viewer` mit einer
einstündigen Sitzung, und der Server verweigert ihnen jede Route für Änderungen, Tokens, MCP, Git,
Interviews und Administration. Der Server startet in diesem Modus nur, wenn das Repository das
mitgelieferte Beispielunternehmen und sonst nichts enthält und die Datenbank keinen
Änderungsvorschlag, keinen Kommentar zu einem Prozess, keinen Hinweis eines Lesers, keine Bestätigung eines Dokuments, keinen KI-Bewertungsbericht eines
Wertstroms, keine Wissensquelle und kein Bild eines Dokuments enthält, das nicht zum Beispielunternehmen gehört, und nie zusammen mit OIDC, einem Push-Mirror, einem KI-Schlüssel, einem
Mailserver, dem Wissens-Container, Git über HTTPS, der MCP-Anmeldung oder `C4V_LOCAL_ACCOUNTS=true`. Schalten Sie ihn nie in einer Installation mit
Unternehmensdaten ein
([Öffentlicher Demo-Modus](public-demo.md), [ADR-0037](../../adr/0037-public-read-only-demo.md)).

## Ausgehende Verbindungen

Mit den Standardwerten aus `.env.example` verbindet sich der Server mit PostgreSQL und mit nichts sonst.

| Verbindung | Hergestellt, wenn | Was dorthin geht | Wie Sie sie abschalten |
|---|---|---|---|
| Identitätsanbieter | `C4V_OIDC_PROVIDER` ist gesetzt: Der Server liest Konfiguration und Schlüssel des Anbieters, tauscht bei jeder Anmeldung den Code ein und fragt, wenn das ID-Token keine Gruppen enthält, den Userinfo-Endpunkt des Anbieters | Client-ID und Secret sowie der Code der Anmeldung. Nichts über das Modell | `C4V_OIDC_PROVIDER` leer lassen (Standard); der lokale Admin funktioniert weiter ([Anmeldung und Rollen](sign-in.md)) |
| Push-Mirror | `C4V_MIRROR_URL` und ein Token sind gesetzt: nach jeder Änderung an einer gespiegelten Ref, beim Start und alle 10 Minuten | `main`, die Szenarien und die Snapshots mit ihrer Historie, einschließlich der Commit-Autoren. Nie Vorschläge, das Archiv oder die Demo | `C4V_MIRROR_URL` leer lassen (Standard) ([Push-Mirror](git-and-mirror.md#push-spiegelung), [ADR-0031](../../adr/0031-push-mirror.md)) |
| Mailserver | `C4V_SMTP_URL` (oder `C4V_SMTP_URL_FILE`) und `C4V_MAIL_FROM` sind gesetzt: wenn ein Vorschlag angelegt, kommentiert, übernommen, abgelehnt oder aktualisiert wird, höchstens eine Mail je Person und Vorschlag in 10 Minuten (die Vorschläge eines Word-Imports zählen als einer), und wenn ein Admin „Testmail an mich senden“ wählt; wenn ein Experte oder Admin jemanden zu einem Interview einlädt, eine Mail, solange die Einladung noch wartet; mit dem Wochenplan eines Wertstroms, wenn eine geplante Bewertung entsteht oder wegen des Budgets übersprungen wird; montags, wenn für eine Person etwas Neues wartet | An die Adresse, die die Anmeldung einer Person mitgebracht hat: wer was getan hat, Nummer und Titel des Vorschlags, die ersten 200 Zeichen eines Kommentars und ein Link. Keine Architekturinhalte, kein Diff. Nur an Personen, die den Vorschlag öffnen dürfen; an Teilnehmende eines Interviews erst nach ihrer Zustimmung. Eine Einladung geht an die Adresse des Kontos der eingeladenen Person oder an die Adresse, auf die eine Einladung wartet, wenn sich die Person noch nicht angemeldet hat: wer eingeladen hat, die Abteilung, der Schwerpunkt, die ersten 200 Zeichen des Hinweises, bis wann sie gilt und ein Link. Die Mail einer geplanten Bewertung geht an Experten und Admins mit dem Namen des Wertstroms, dem Reifegrad und seiner Änderung und einem Link, nie dem Text der Bewertung; eine Mail über das Überspringen an Admins, höchstens einmal pro Woche. Die wöchentliche Zusammenfassung enthält Zahlen und einen Link, nie einen Titel, einen Text, einen Hinweis oder einen Namen | `C4V_SMTP_URL` und `C4V_MAIL_FROM` leer lassen (Standard); jede Person schaltet ihre Mails im Kontomenü ab, außer der Interview-Einladung, für die es keinen Schalter gibt ([E-Mail-Benachrichtigungen](email-notifications.md), [ADR-0036](../../adr/0036-email-notifications.md)) |
| Websites mit Dokumentation | Vom Wissens-Container hergestellt, nie vom Server: Der Container ist an, `C4V_KNOWLEDGE_HOSTS` nennt einen Host, und ein Experte oder Admin sieht eine Website an, startet das Lesen oder hat für eine Quelle eingestellt, dass sie jede Woche oder jeden Monat wieder gelesen wird (aus, bis es jemand wählt); dann Seite für Seite, bis alles gelesen oder angehalten ist, auch nach einem Neustart | Die Adressen der Seiten, auf Wunsch ihrer Bilder, der `robots.txt`, der Übersicht und der `tdmrep.json` und an ein MediaWiki die Fragen nach seiner Liste, seinen Artikeln und den Lizenzen ihrer Bilder; der Name `C4visual` mit der Version und `C4V_KNOWLEDGE_CONTACT`, wenn Sie es setzen. Nichts über das Unternehmen oder sein Modell. Die Website sieht Ihre Adresse im Internet und was gelesen wird | `C4V_KNOWLEDGE_HOSTS` leer lassen (Standard) ([Ein Wiki im Internet lesen](knowledge-container.md#ein-wiki-im-internet-lesen), [ADR-0053](../../adr/0053-knowledge-base-about-the-systems.md)) |
| KI-Anbieter | Ein Schlüssel ist konfiguriert, und entweder hat ein Admin den Assistenten aktiviert und eine Person, die den Datenhinweis akzeptiert hat, wählt „Interview beginnen“ (die Eröffnungsantwort des Assistenten) oder sendet eine Interviewantwort, oder ein Admin hat ihn aktiviert und ein Experte oder Admin wählt „KI-Bewertung erstellen“ für einen Wertstrom oder der Wochenplan, den ein Admin für einen Wertstrom gesetzt hat, startet eine Bewertung (höchstens einmal pro Woche, nur wenn sich `main` seit der letzten Bewertung geändert hat) oder ein Experte oder Admin wählt „Als Vorschlag entwerfen“ an einer Idee einer Bewertung, oder ein Admin hat auch Entwürfe von Dokumenten eingeschaltet und eine Person, die ein Dokument schreiben darf, bestätigt, was gesendet wird, und wählt „Entwurf erstellen“ oder „Testfälle vorschlagen lassen“, oder ein Admin wählt „Verbindung prüfen“ (auch während der Assistent aus ist) | Siehe [Was die KI-Funktion sendet](#was-die-ki-funktion-sendet) | Nach der Installation aus. Entfernen Sie das Häkchen bei „KI-Assistent aktivieren“, um die Anfragen aller KI-Funktionen zu beenden; ohne Schlüssel wird nichts gesendet, auch die Prüfung nicht ([Abschalten](ai-assistant.md#ausschalten)) |

- **Die Ziele kommen nur aus der Umgebung.** Der Issuer des IdP und die URL des Mirrors sind
  `https`-Adressen in `.env`; die Adresse des KI-Anbieters ist fest (`https://api.anthropic.com`);
  der Mailserver ist die eine Adresse `smtp://` oder `smtps://` in `.env`, und keine Seite und keine
  Anfrage kann einen anderen Server oder eine Empfängeradresse nennen.
  Der Mirror prüft TLS (es gibt keine Einstellung, die das abschaltet), folgt keinen Weiterleitungen
  und führt nie einen Fetch aus. Sein optionaler ausgehender Proxy ist `C4V_MIRROR_PROXY`.
- **Mail:** standardmäßig aus. `smtps://` verschlüsselt ab dem ersten Byte; `smtp://` wechselt mit
  STARTTLS zur Verschlüsselung, wenn der Server es anbietet, und mit einem Passwort in der Adresse
  sendet der Server erst nach STARTTLS, sodass die Anmeldung das Netz nie im Klartext überquert (die
  Ausnahme ist ein Mailserver auf demselben Rechner). Die Mails liegen dann in Ihrem Mailsystem und in
  den Postfächern der Empfänger, außerhalb der Rollen, Schwärzungen und Aufbewahrungsregeln von
  C4visual ([Verschlüsselung und die Anmeldung](email-notifications.md#verschlüsselung-und-die-anmeldedaten)).
  Die Benachrichtigungen in der App funktionieren mit und ohne Mail.
- **Beim Installieren** lädt der Host das veröffentlichte Image von `ghcr.io` und PostgreSQL von
  Docker Hub; ein Host, der das Image aus dem Quellcode baut, braucht Docker Hub,
  `registry.npmjs.org` und `deb.debian.org`, für das Image des Wissens-Containers auch `github.com` ([Plattformen](install.md#plattformen)). Der laufende
  Server braucht keinen davon.
- **Eine Unternehmens-CA ist zusätzliches Vertrauen.** Hinter einem Proxy, der TLS aufbricht, kann
  der Server angewiesen werden, neben den öffentlichen CAs der CA Ihres Unternehmens zu vertrauen:
  `NODE_EXTRA_CA_CERTS` mit einer schreibgeschützt eingebundenen Datei für seine eigenen Verbindungen
  (Identitätsanbieter, KI-Anbieter, Mailserver) und `C4V_MIRROR_CA_FILE` für das Git des Mirrors, das
  dann dieser Datei statt den öffentlichen CAs vertraut. Jedes Zertifikat, das diese CA signiert, wird
  dann für diese Verbindungen akzeptiert, und der prüfende Proxy sieht im Klartext, was über sie
  läuft: die Codes und Tokens des IdP, Interviewinhalte und den KI-Schlüssel, die Mail-Anmeldedaten,
  das Mirror-Token und die Landkarte. Binden Sie nur die CA ein, die Ihr Netzwerkteam nennt, und
  schützen Sie ihren privaten Schlüssel und den Proxy so gut wie die Installation. Die CA, die ein
  Build verwendet, bleibt in seinem Download-Schritt: Das Image enthält sie nicht
  ([Hinter einem Proxy, der TLS aufbricht](install.md#hinter-einem-tls-prüfenden-proxy)).
- **Eingehend aus einer Cloud:** Claude Desktop und claude.ai erreichen einen benutzerdefinierten
  MCP-Connector aus der Cloud von Anthropic; sie funktionieren daher nur, wenn die Installation aus
  dem Internet erreichbar ist. Halten Sie die Installation im Firmennetz, sofern Sie das nicht wollen
  ([MCP-Anmeldung](install.md#mcp-anmeldung)).

## Was die KI-Funktion sendet

Welche KI-Funktionen es gibt, was jede sendet und aufbewahrt, wer sie nutzen darf und an welchem Schalter sie hängt, steht in einer Tabelle:
[KI in C4visual](ai-assistant.md#ki-in-c4visual). Dieser Abschnitt sagt, wann etwas die Installation verlässt, was nie hinausgeht und was die KI tun kann.

Alles ist aus, bis ein Admin es aktiviert und ein Anbieterschlüssel konfiguriert ist, und von einem Interview wird nichts gesendet, bevor eine Person
den Datenhinweis akzeptiert und „Interview beginnen“ gewählt hat: Dann eröffnet der Assistent das
Gespräch (noch ohne Antworten), und danach geht jede Antwort hinaus, wenn die Person sie ausdrücklich
sendet. Vier weitere Anlässe senden Anfragen: ein Entwurf eines Dokuments oder von Testfällen, den eine Person erstellen lässt, nachdem sie bestätigt hat, was hinausgeht; eine Wertstrom-Bewertung, die ein Experte oder Admin
startet oder der Wochenplan eines Admins startet (der Wochenplan nur, wenn sich `main` seit der letzten Bewertung des Wertstroms geändert hat); ein Entwurf, den ein Experte oder Admin mit
„Als Vorschlag entwerfen“ aus einer Idee einer Bewertung macht; und „Verbindung prüfen“
durch einen Admin auf der Administrationsseite des Assistenten
([Nach dem Hinzufügen eines Schlüssels oder einem Modellwechsel](ai-assistant.md#nach-einem-neuen-schlüssel-oder-modellwechsel)):
Sie bittet den Anbieter, die Tokens eines festen Satzes für das gewählte Modell zu zählen, enthält
nichts aus Ihrem Unternehmen und erzeugt keine Antwort. Sie braucht einen Schlüssel, aber keinen
aktivierten Assistenten, sodass sich ein Schlüssel prüfen lässt, bevor der Assistent eingeschaltet
wird.

Testfälle können einen Text einer anderen Abteilung mitnehmen: Ruft ein Schritt des Prozesses einen anderen Prozess auf, gehen auch dessen Arbeitsanweisungen hinaus.
Der Hinweis nennt jede mit ihrem Prozess, bevor die Person bestätigt ([Testfälle aus einem Prozess](ai-assistant.md#testfälle-aus-einem-prozess)).

**Nie gesendet** bei einem Interview: die Dateien anderer Abteilungen, der API-Schlüssel (er authentifiziert die Anfrage
und steht in keinem Inhalt), Benutzerkonten, die Kommentare zu Prozessen
([ADR-0044](../../adr/0044-comments-on-processes-are-app-data.md)), die Bilder der Dokumente und wer sie freigegeben hat, die Texte von Dokumenten, die niemand für das Interview ausgewählt hat, die Hinweise der Leser und alles außerhalb der
Abteilung und der Katalogzusammenfassung. Eine Token-Zählung vor jedem Aufruf jeder Funktion ist selbst eine Anfrage mit demselben
Inhalt. Was die anderen Funktionen weglassen, steht bei jeder von ihnen: [Wertstrom-Bewertung](ai-assistant.md#wertstrom-bewertung),
[Entwürfe von Dokumenten](ai-assistant.md#entwürfe-von-dokumenten), [Testfälle](ai-assistant.md#testfälle-aus-einem-prozess). Keine liest Datensätze
eines anderen Systems.

**Was die KI tun kann**, ist auf dem Server begrenzt, nicht durch den Prompt: In einem Interview schlägt sie nur in den
eigenen Dateien der Abteilung nach, entwirft nur in die Dateien dieser einen Abteilung (und, wie es
ein Key-User der Abteilung darf, in deren Pflege von Stammdatengruppen und in die Felder ihrer eigenen
Daten im Katalog, [ADR-0026](../../adr/0026-keyuser-maintained-by.md) und
[ADR-0041](../../adr/0041-keyuser-fields-of-department-data.md)), hat kein Netzwerk- oder
Shell-Werkzeug, und ihr Ergebnis ist ein Entwurf, den die Person bestätigt und der zu einem
Änderungsvorschlag für einen Experten wird. Sie committet nie
([ADR-0017](../../adr/0017-interview-assistant.md),
[ADR-0013](../../adr/0013-mcp-server-and-ai-assistance.md)). Eine Wertstrom-Bewertung hat gar keine
Werkzeuge und ändert nichts; ein Entwurf aus ihrer Idee hat ebenfalls keine Werkzeuge und wird
erst zum Vorschlag, wenn ein Experte ihn erstellt. Die Antwort einer Bewertung wird geprüft: Jedes Element, das sie nennt, muss in der Anfrage gestanden haben. Ein Entwurf aus einer Idee darf nur
eine feste Menge von Änderungen enthalten und wird wie die Änderung eines Formulars geplant und geprüft
([ADR-0045](../../adr/0045-value-stream-ai-review-report.md)). Ein Entwurf eines Dokuments oder von Testfällen hat keine Werkzeuge: Was auch immer in
einer hochgeladenen Datei steht, es kann nichts ändern und keine Adresse öffnen, und erst wenn die Person speichert, wird ein Text daraus. Token-Grenzen je
Interview, je Bewertung, je Entwurf und je Monat begrenzen die Nutzung.

**Das KI-Kontextpaket** ist keine KI-Funktion des Servers: Es sendet nichts an einen KI-Anbieter.
Es ist das Geschäftsdatenmodell des Unternehmens als ein Text (Markdown oder JSON) für einen
KI-Assistenten nach Wahl der Person, damit eine Berichtserstellerin, ein Berichtsersteller oder ein
Assistent die vereinbarte Bedeutung liest, statt sie zu erraten. Es enthält einen Kopf (Name des
Unternehmens, Währung, Beginn des Geschäftsjahres, Sprache des Pakets und, für einen Stand des
Repositorys, dessen Commit) und einen Teil je Stammdaten-Objekt, Fakt (Bewegungsdaten mit Feldern)
und Kennzahl: ihre Namen und anderen Namen, Bedeutungen, Gruppen und führenden Systeme, Felder mit
ihren Codelisten, Körnung, Dimensionen, die Schritte, die sie schreiben, Kennzahldefinitionen und die
Berichte, die sie zeigen; und je Fakt und System, das ihn speichert, die physischen Namen seiner
Tabellen und Spalten mit Datentypen und Schlüsseln und das SQL, das C4visual daraus ableitet (das
`FROM`, die Join-Bedingungen sowie Aggregat und Filter jeder Kennzahl), nie eine ganze Abfrage; und einen Teil, der die Dokumente mit Name, Art und dem aufführt, wozu sie gehören, nie ihre Texte. Es
enthält **keine Datensätze**, keine Stichproben, Zählungen oder Befunde und keinen Benutzernamen,
keinen Zeitpunkt und keine Adresse der Installation. Es verlässt die Installation nur, wenn eine
Person es herunterlädt („Exportieren“ → „KI-Kontextpaket“ eines Experten in einer Ansicht, im Browser
aus dem Modell gebaut, das diese Person ohnehin liest) oder ein MCP-Client, den die Person verbunden
hat, es anfordert (`get_context_pack`); `c4visual export context` schreibt es aus einem Checkout,
außerhalb der Installation. Wohin die Datei dann geht, entscheidet diese Person, wie bei jedem Export
([ADR-0013](../../adr/0013-mcp-server-and-ai-assistance.md)).

**Die dbt-Datei** ist ebenfalls keine KI-Funktion und sendet nichts irgendwohin. Sie ist die
YAML-Datei `models/_c4visual.yml` für das dbt-Projekt eines DWH-Systems
([ADR-0042](../../adr/0042-physical-sources-and-dwh.md)): ein Kopfkommentar (von C4visual erzeugt,
der Commit eines Repository-Stands, Name und Schlüssel des Zielsystems, die unterstützten
dbt-Versionen, die ausgelassenen Kennzahlen und warum, wo jede Quelle gelesen wird), die physischen
Namen der Datenbanken, Schemas, Tabellen und Spalten des Unternehmens mit ihren fachlichen
Beschreibungen, Schlüsseln, Codelisten als Tests, dem führenden System und dem Verantwortlichen von
jedem, die Berichte mit ihren Werkzeugen und zuständigen Abteilungen und die Definitionen der
Kennzahlen als Semantic Models und Metrics mit ihren Filtern. Sie enthält
**keine Datensätze**, keine Stichproben oder Zählungen und keinen Benutzernamen, keinen Zeitpunkt und
keine Adresse der Installation. Sie verlässt die Installation nur, wenn ein Experte sie herunterlädt
(„Exportieren“ → „dbt für das DWH-System“, im Browser aus dem Modell gebaut, das diese Person ohnehin
liest); `c4visual export dbt` schreibt dieselbe Datei aus einem Checkout, außerhalb der Installation.

Den Umgang des Anbieters mit den Daten (Vertrag, Region, Aufbewahrung) regelt nicht C4visual:
Entscheiden Sie ihn mit Ihrem Datenschutzbeauftragten und, wo vorhanden, dem Betriebsrat
([Bevor Sie ihn einschalten](ai-assistant.md#bevor-sie-ihn-einschalten)).

## Keine Telemetrie

C4visual meldet nichts an das Projekt oder an sonst jemanden: keine Nutzungsstatistik, keine
Absturzberichte, keine Updateprüfung, keine Lizenzprüfung. So wird das sichergestellt:

- **Der Server** hat neben seiner Datenbankverbindung genau vier der oben genannten ausgehenden
  Clients: Identitätsanbieter, Push-Mirror, Mailserver und KI-Anbieter. Der KI-Client ist an eine Adresse und zwei Anfragepfade gebunden, sendet nur die Header,
  die die Anfrage braucht, und hat das Tracing des SDK abgeschaltet.
- **Der Wissens-Container** hat sein Suchmodell im Image und lädt dafür nichts herunter. Die Bibliothek, die das Modell ausführt (ONNX Runtime),
  würde ihrem Hersteller Microsoft Nutzungsdaten senden; der Container startet sie so, dass das abgeschaltet ist (`ORT_DISABLE_TELEMETRY=1`), und ein
  Test in der CI prüft, dass nichts hinausgeht.
- **Die Web-App** wird mit einer Content-Security-Policy ausgeliefert, die dem Browser Verbindungen
  nur zur eigenen Adresse der Installation erlaubt, sodass ein Skript nicht nach Hause telefonieren
  könnte, selbst wenn es das versuchte ([unten](#transport-cookies-und-header)). Schriften sind
  mitgeliefert und laden von der Installation; der Build schlägt bei einer Schriftadresse eines
  anderen Ursprungs fehl ([ADR-0019](../../adr/0019-ofl-font-files.md)).
- **Abhängigkeiten:** Die Telemetrie, die die mitgelieferten Schriftpakete bei der Installation
  senden würden, ist aus dem Abhängigkeitsbaum entfernt, und die Lizenz jeder Abhängigkeit wird in
  der CI geprüft ([ADR-0014](../../adr/0014-mit-license-dependency-policy.md)).
- **Links**, die die App verlassen, sind gewöhnliche Links, die eine Person anklickt: die Leitfäden
  auf GitHub von zwei Administrationsseiten, das bpmn.io-Zeichen auf Prozessdiagrammen (seine
  Lizenz verlangt es), die Adressen, die Personen bei Elementen eingetragen haben, die Links in den
  Texten von Dokumenten und von Wissensquellen und das Original einer Seite einer Wissensquelle („Zum
  Original“). Der Browser sendet mit ihnen keinen Referrer, und keiner öffnet sich von selbst.

## Transport, Cookies und Header

- **TLS** endet an Ihrem Reverse Proxy; HSTS wird dort gesetzt
  ([Sicherheitsheader](reverse-proxy.md#sicherheits-header)). `C4V_PUBLIC_URL` muss die
  `https`-Adresse sein, die die Personen verwenden.
- **Das Sitzungscookie** enthält ein zufälliges 256-Bit-Token, signiert mit `C4V_SESSION_SECRET`. Es
  ist `HttpOnly` und `SameSite=Lax` und bei einer öffentlichen `https`-URL außerdem `Secure` mit dem
  Präfix `__Host-`. Eine Sitzung endet nach einer festen Zeit ab der Anmeldung
  (`C4V_SESSION_TTL_HOURS`, standardmäßig 12 Stunden), nicht nach Inaktivität; jede Anmeldung startet
  eine neue Sitzung ([Sitzungen](customization.md#sitzungen)).
- **Websiteübergreifende Anfragen.** Browser senden ein `SameSite=Lax`-Cookie nicht mit dem `POST`,
  `PUT`, `PATCH` oder `DELETE` einer anderen Site. Einen anderen Ursprung derselben Site (eine
  benachbarte Subdomain der Unternehmensdomain, ein anderer Port des Hosts) weist der Server ab: Eine
  Änderung mit einem Sitzungscookie, deren `Origin` weder der von `C4V_PUBLIC_URL` noch der Host ist,
  an den die Anfrage ging, wird mit 403 beantwortet, bevor irgendetwas läuft. Die Anmelderouten
  (Anmelden, Abmelden, die Besuchersitzung der öffentlichen Demo) erhalten dieselbe Prüfung auch ohne
  Cookie, da sie es setzen oder löschen; eine Abmeldung löscht nur ein Cookie, das die Anfrage
  mitbrachte. Nur die OAuth-Endpunkte, an die MCP-Clients senden (`/oauth/register`, `/oauth/token`,
  `/oauth/revoke`), nehmen andere Ursprünge an. Es gibt kein separates CSRF-Token. `/git` ignoriert
  Cookies vollständig, und `/mcp` weist eine Anfrage ab, deren `Origin` nicht der der Installation
  selbst ist.
- **Header bei jeder Antwort:** eine Content-Security-Policy, `X-Content-Type-Options: nosniff` und
  `Referrer-Policy: same-origin`, damit die Adressen der App, die Systeme und Prozesse nennen, nie
  eine andere Site erreichen. Ergänzen oder ersetzen Sie sie nicht am Proxy
  ([Die Header prüfen](reverse-proxy.md#die-header-prüfen)).

**Die Content-Security-Policy in Worten:**

| Direktive | Bedeutung |
|---|---|
| `default-src 'self'` | Skripte und alles, was unten nicht genannt ist, laden nur von der eigenen Adresse der Installation. Kein Inline-Skript und kein `eval` |
| `connect-src 'self'` | Die App ruft nur ihren eigenen Server auf |
| `worker-src 'self'`, `font-src 'self'` | Worker und Schriften sind die eigenen Dateien der App |
| `img-src 'self' data:` | Bilder von der Installation, dazu kleine eingebettete Symbole des Prozessbetrachters |
| `style-src 'self' 'unsafe-inline'` | Stile von der Installation; Inline-Stile sind erlaubt, weil Dialoge und Menüs sie brauchen. Stile können keinen Code ausführen |
| `frame-ancestors 'none'` | Keine andere Seite kann die App einbetten (Clickjacking) |
| `script-src 'self' 'sha256-…'` | Nur die Seiten der Hilfe (`/help/`): ihre Skripte von der Installation, dazu die zwei kleinen Inline-Skripte der Dokumentationssite (das helle oder dunkle Design, bevor die Seite gezeichnet wird, und eine Plattformklasse), jedes über seinen Hash erlaubt. Nie `'unsafe-inline'` |
| `base-uri 'self'`, `object-src 'none'`, `form-action 'self'` | Keine fremde Basisadresse, keine Plugins, Formulare senden nur an die Installation |

Das Firmenlogo wird unter einer strengeren Richtlinie ausgeliefert, die einem Bild nichts erlaubt:
kein Skript, kein Nachladen, in einer Sandbox ([Die Logodatei](customization.md#die-logodatei)).

## Grenzen für eingehende Daten

Alles, was hereinkommt, ist in der Größe begrenzt und wird geparst, nie ausgeführt.

| Eingabe | Grenzen | Einzelheiten |
|---|---|---|
| Upload (Ordner oder Zip) | `C4V_UPLOAD_MAX_MB` (20 MB Arbeitsbereichsdateien, unkomprimiert; höchstens 200) und `C4V_UPLOAD_MAX_FILES` (2000 Einträge). Pfade müssen im Arbeitsbereich bleiben; nur `.c4v`, `.bpmn`, `c4visual.json` und die `.md`-Texte von Dokumenten werden behalten, als UTF-8-Text; der Text eines Dokuments höchstens 1 MiB, und einer, der sich nicht speichern lässt, wird weggelassen und genannt | [Uploads](customization.md#uploads) |
| BPMN-Dateien | Als XML ohne Dokumenttyp geparst: Eine Datei, die einen deklariert, wird abgewiesen, und Entitäten werden nie aufgelöst | [Sicherheitshinweise](../../architecture/overview.md#10-security-notes) |
| Tabellenimport | Die Datei innerhalb von `C4V_UPLOAD_MAX_MB`, auch nach dem Entpacken; 1000 Zeilen je Blatt; 500 Änderungen je Import. Gelesen in einem Worker-Thread neben dem Server, eine Datei nach der anderen, mit einer Zeit- und einer Speichergrenze (30 Sekunden und 512 MB bei der voreingestellten Upload-Größe). Eine beschädigte Datei wird abgewiesen. Formeln werden nie ausgewertet, und nichts in der Datei wird ausgeführt; ein Import ergänzt und ändert nur, er löscht nie | [Import-Leitfaden](../model/import.md#6-was-ein-import-nie-tut), [ADR-0032](../../adr/0032-spreadsheet-import.md) |
| Formulare und Interviews | 50 Änderungen je Absenden eines Formulars, 200 je Interview; eine Interviewantwort nimmt bis zu 16.000 Bytes eingefügter Notizen und keine Dateien | [ADR-0022](../../adr/0022-semantic-edit-operations.md) |
| Git-Push | `C4V_GIT_MAX_PUSH_MB` (100 MB), wie gesendet; jedes Objekt wird geprüft; die geänderten Dateien innerhalb der Upload-Grenzen, an ihrer Größe geprüft, bevor eine gelesen wird | [Grenzen](git-and-mirror.md#grenzen-der-ausschalter-und-der-reverse-proxy) |
| Kompilieren | Läuft in Worker-Threads neben dem Server: höchstens 30 Sekunden Wartezeit und 60 Sekunden Laufzeit, mit einer optionalen Speichergrenze je Worker (`C4V_COMPILE_WORKER_MEMORY_MB`) | [Kompilieren](running.md#kompilieren) |
| Firmenlogo | SVG oder PNG nach Inhalt, höchstens 200 KB, nur aus der Umgebung des Servers | [Die Logodatei](customization.md#die-logodatei) |
| Word-Datei | Ein Key-User, Experte oder Admin mit einer Anmeldesitzung, nie ein API-Token. Nur `.docx`, erkannt am Inhalt; eine `.doc`-Datei, eine Vorlage und Dateien mit Makros, mit Passwort oder mit Schäden werden abgewiesen, nie teilweise gelesen. Die Datei innerhalb von `C4V_UPLOAD_MAX_MB`, entpackt höchstens das Zehnfache, 64 MB Textteile und 1 MB Text, der herauskommt; ein Bild innerhalb von `C4V_PICTURE_MAX_MB`. Gelesen im selben Worker wie eine Tabelle, mit denselben Grenzen für Zeit und Speicher. Nichts in der Datei wird ausgeführt und nichts von außen geladen; Links führen nur zu `http`, `https` und `mailto`. Höchstens 50 Dateien und 500 MB je Import, 1000 MB für die offenen Importe einer Person, 2000 MB für alle zusammen | Diese Seite |
| Datei für einen KI-Entwurf | Ein Key-User, Experte oder Admin mit einer Anmeldesitzung, der dieses Dokument schreiben darf, nie ein API-Token, und nur solange Entwürfe eingeschaltet sind. Word, PDF, PNG, JPEG und WebP, erkannt am Inhalt; eine geschützte oder unvollständige PDF-Datei wird abgewiesen. Word-Dateien und Bilder wie in den Zeilen darüber und darunter; eine PDF-Datei wird gespeichert und an den KI-Anbieter gesendet, hier nie geöffnet. Höchstens fünf Dateien je Entwurf, PDF-Dateien und Bilder zusammen 20 MB. Text in einer Datei ist für die KI Inhalt, nie eine Anweisung, und der Aufruf hat keine Werkzeuge: Zurück kommt ein Text, den eine Person liest, bevor er gespeichert wird | [Entwürfe von Dokumenten](ai-assistant.md#entwürfe-von-dokumenten) |
| Bild eines Dokuments | Ein Key-User, Experte oder Admin mit einer Anmeldesitzung, nie ein API-Token. PNG, JPEG oder WebP nach dem Inhalt, höchstens `C4V_PICTURE_MAX_MB` (10 MB) und 100 Millionen Pixel; alle zusammen höchstens `C4V_DOCUMENT_PICTURES_MAX_MB` (2000 MB). Die Datei wird zerlegt, und nur die Teile, die das Bild zeichnen, werden behalten; nichts Verstecktes davor, dazwischen oder dahinter wird ausgeliefert. Nur für Personen, die das Modell lesen dürfen, mit einer Richtlinie, die nichts ausführt | [Bilder von Dokumenten](customization.md#bilder-von-dokumenten) |
| Wissens-Container | Seine Zugangsdaten und ein Auftrag, den er hat; ein Paket von höchstens 4 MB, ein Bild von höchstens `C4V_PICTURE_MAX_MB`; höchstens 8 solche Anfragen zugleich und 6, die auf einen Auftrag oder einen Text warten. Fehler sind feste Codes, nie ein Text | [Konfiguration](../../reference/configuration.md#knowledge-container) |
| Seite einer Wissensquelle | Von einer Website im Internet: höchstens 10 MB je Seite, Bild und Übersicht, wie sie ankommen und ausgepackt. Wer auch immer einen neuen Stand vorbereitet, er wird wie eine fremde Eingabe geprüft: nur bekannte Felder, höchstens 1 MB Text je Seite, die geschlossene Markdown-Auswahl, keine unsichtbaren Zeichen, Bilder wie in der Zeile darüber. Geprüft wird in einem eigenen Thread mit 5 Sekunden je Seite. Was ein Stand und alle Quellen enthalten dürfen: `C4V_KNOWLEDGE_*`. Ein API-Token liest eine Quelle nur, wenn festgelegt wurde, dass Auszüge an eine KI gehen dürfen | [Wissensquellen](customization.md#wissensquellen) |
| Datei auf dem Weg in den Wissens-Container | Eine Datei für eine Wissensquelle oder eine Liste der Tabellen und Spalten, siehe die beiden Zeilen darunter. Eine zur gleichen Zeit in der ganzen Installation, durchgereicht und auf dem Server nirgends behalten; eine Datei für eine Quelle höchstens `C4V_KNOWLEDGE_FILE_MAX_MB` (100), eine Liste höchstens `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` (100). Abgebrochen nach 30 Sekunden Stille, unter 64 KB je Sekunde im Mittel oder wenn sie nicht so lang ist wie angekündigt. Nur ein Experte oder Admin in einer Anmeldesitzung, nie ein API-Token. Im Container wird jede Datei in einem eigenen Prozess gelesen, ohne den Zugangsschlüssel und mit Grenzen für Zeit und Speicher | [Wissensquellen](customization.md#wissensquellen) |
| Datei einer Wissensquelle | Ein Experte oder Admin in einer Anmeldesitzung, nie ein API-Token; höchstens `C4V_KNOWLEDGE_FILES_MAX` (200) in einer Quelle, eine nach der anderen gelesen. PDF, PowerPoint, Word oder eine Zip-Datei mit HTML- und Markdown-Seiten: Der Inhalt entscheidet, was es ist, nicht der Name. Abgewiesen werden beschädigte Dateien, Dateien mit Kennwort oder Makros, PDF-, PowerPoint- und Word-Dateien mit mehr als 5000 Seiten, Folien oder Kapiteln und solche, die mehr enthalten als erlaubt (`C4V_KNOWLEDGE_ZIP_*`), geprüft, bevor etwas entpackt wird. Ebenso eine Zip-Datei mit einem Pfad aus ihrem Ordner heraus, einem absoluten Pfad, einer Verknüpfung, einer weiteren Zip-Datei oder zwei Dateien über denselben Bytes. Ein PDF, das das Kopieren seines Textes verbietet, wird erst gelesen, wenn die Person für diese Datei bestätigt hat, dass eine Lizenz oder ein Vertrag es erlaubt. Nichts darin wird ausgeführt, geöffnet oder aufgerufen, und das Lesen löst keine Anfrage aus. Text, den im Original niemand sieht, wird weggelassen und gezählt, wo C4visual ihn erkennt; verlassen darf sich darauf niemand: Ein Name, den eine Form auf einer Folie nur zum Teil verdeckt oder über dem ein Bild liegt, kommt mit einem Hinweis mit, aus Word kommt alles Verdeckte ohne Hinweis mit, und auf einer gescannten Seite eines PDF können Namen herauskommen, die unscharf oder gerastert gemacht oder nicht ganz bedeckt sind ([was aus einer Datei wird](customization.md#wissensquellen)). Was herauskommt, wird geprüft wie eine Seite oben. Eine Datei, die scheitert, hinterlässt nichts | [Wissensquellen](customization.md#wissensquellen) |
| Liste der Tabellen und Spalten eines Systems | Ein Experte oder Admin in einer angemeldeten Sitzung, nie ein API-Token. Die Datei geht durch den Server in den Wissens-Container und wird nirgends aufbewahrt; aus dem Prozess, der sie liest, kommen nur bekannte Spalten heraus. Der Server prüft jeden Teil wie eine fremde Eingabe: nur bekannte Felder, keine unsichtbaren Zeichen, keine Tabelle und keine Spalte doppelt, höchstens 10.000 Spalten je Tabelle. Es zählt, was ausgepackt herauskommt, nicht was geschickt wurde: höchstens 512 MB. `C4V_KNOWLEDGE_DICTIONARY_*` begrenzt Datei und Spalten | [Wissensquellen](customization.md#wissensquellen) |
| Hinweis eines Lesers | Alle, die lesen dürfen, mit einer Anmeldesitzung, nie ein API-Token. Ein Text bis 2000 Zeichen. Höchstens 30 Hinweise je Person in einer Stunde, 30 offene an einer Stelle und 500 in einem Stand. Wie viele eine Person gesendet hat, steht nur im Arbeitsspeicher, also sagt nichts Gespeichertes, von wem einer ist | [ADR-0052](../../adr/0052-readers-report-mistakes-without-a-name.md) |

Lokale Passwortanmeldungen und Prüfungen des aktuellen Passworts teilen sich eine Operation zur Zeit
und eine Grenze von 10 Fehlversuchen in 10 Minuten je Client-Adresse (IPv6: je /64). Das Hashen neuer Passwörter
(erste Anmeldung, eigene Änderung, Anlegen und Zurücksetzen eines Kontos) teilt sich dieselbe
Warteschlange mit acht Plätzen ([Der lokale Admin](sign-in.md#der-lokale-administrator)). Es gibt
keine Grenze für die Zahl anderer Anfragen je Client: siehe [Bekannte Grenzen](#bekannte-grenzen). Zwei Dinge werden
auch gezählt: die Hinweise der Leser (oben) und im
[öffentlichen Demo-Modus](public-demo.md#grenzen) Anfragen, die seiner Besucher und
jeden Anmeldeversuch des lokalen Admins.

## Audit-Log

Jede Änderung einer Ref (ein Commit, ein Merge, ein Push, ein neues Szenario oder ein neuer
Snapshot), gleich über welchen Kanal, ist ein Ereignis: wer, mit welchem API-Token, falls vorhanden,
über welchen Transport (REST, MCP, Git, Interview), welche Ref, die Commits davor und danach und die
geänderten Pfade. Ebenso das Anlegen und Widerrufen von Tokens, Rollenzuordnungen und direkte Rollen,
Anmeldungen und fehlgeschlagene lokale Anmeldungen (eine Zählung je Minute, kein versuchter Name und
keine Adresse), beendete Sitzungen, lokale Konten (angelegt, Passwort zurückgesetzt, deaktiviert,
aktiviert, gelöscht, Passwort geändert; nie ein Passwort), Interview-Einladungen (auch solche, die auf eine erste Anmeldung warten, ohne ihre Adresse), Änderungen der
KI-Einstellungen und des Projektbriefings der Interviews (Aktion und Version, nie sein Text), jedes
„Verbindung prüfen“ beim KI-Anbieter mit seiner Antwort, jede Wertstrom-Bewertung, die die KI
erstellt hat (der Bericht, sein Wertstrom und Stand, nie sein Text; eine geplante ohne Person),
jeder Entwurf eines Dokuments oder von Testfällen, den jemand von der KI angefordert hat (das Dokument oder der Prozess mit Schritt
und der Stand, nie der Name einer Datei, der Hinweis oder ein Text), jeder Vorschlagsentwurf, den jemand aus einer Idee einer Bewertung von der KI angefordert hat (der Wertstrom
und der Stand, nie die Idee oder der Entwurf), jede Änderung des Zeitplans eines Wertstroms (der Wertstrom und der Wochentag), Schwärzungen, jedes „Jetzt spiegeln“ des
Mirrors, jede für eine Person eingereihte Benachrichtigungsmail (ihre Art, der Vorschlag und der
Empfänger, nie die Adresse oder der Text), jede Testmail, jede Änderung eines Farbprofils (sein
Name, nie seine Farben), jeder aus- oder eingeschaltete Bereich, jeder gelöschte Kommentar zu einem Prozess (seine ID, der Prozess und die
Antwort, nie der Text), jede Änderung des Status eines Prozesses (der Schlüssel des
Prozesses, alter und neuer Status, die Rolle der Person und der Commit), jedes Bild eines
Dokuments, das ein Admin gelöscht oder wieder erlaubt hat (sein Hash), jede Bestätigung, dass der Text eines Dokuments
noch gilt (der Schlüssel des Dokuments, die Version und wie der Text seitdem heißt, nie der Text), jede Änderung einer Wissensquelle (angelegt, geändert, verschoben, gelöscht, ihre zwei
Antworten, das Lesen einer Website oder dessen Zeitplan, ein neuer Stand verwendet oder abgelehnt, eine Seite endgültig entfernt; Name und System der Quelle, nie welche Seite), jede
Änderung von Titel oder Beschreibung eines offenen Vorschlags (nie der Text), jede Änderung von „Wo gibt es Hilfe?“ und jeder endgültig gelöschte Hinweis eines Lesers (seine Stelle, nie
der Text; dass jemand einen Hinweis gab, steht nirgends)
([Was es aufzeichnet](running.md#was-es-festhält), [ADR-0021](../../adr/0021-one-write-path.md)).

- **Wer es liest:** nur Admins, aus einer Anmeldesitzung; ein API-Token kann es nicht. Eine
  Ausnahme: Der „Statusverlauf“ auf der Prozessseite zeigt allen, die einen Prozess lesen dürfen,
  wer seinen Status wann geändert hat, aus diesen Ereignissen und aus den Autoren der Commits in
  der Git-Historie, die jeder Leser des Modells ohnehin sieht
  ([ADR-0046](../../adr/0046-keyusers-commit-process-review-status.md)).
- **Was es auslässt:** IP-Adressen, Dateiinhalte, Texte von Kommentaren und Gesprächen.
- **Aufbewahrung:** `C4V_AUDIT_RETENTION_DAYS`, standardmäßig 365 Tage, `0` bewahrt Ereignisse für
  immer ([Aufbewahrung](running.md#aufbewahrung)).
- **Betriebsrat:** Das Log zeichnet die Handlungen namentlich bekannter Beschäftigter auf. Stimmen Sie
  es in Deutschland vor dem Produktivstart mit dem Betriebsrat ab
  ([Betriebsrat](running.md#betriebsrat)).

Das Log ist eine Aufzeichnung zur Nachvollziehbarkeit, kein manipulationssicheres Register: siehe
[Bekannte Grenzen](#bekannte-grenzen).

## Sicherung und Wiederherstellung

Sichern Sie die beiden Speicher als zusammengehöriges Paar, täglich, und bewahren Sie die Dateien
außerhalb des Hosts auf ([Sicherung und Wiederherstellung](backup.md)):

- **Das Repository** als `git bundle` mit jeder Ref. Nichts kann es ersetzen: Es ist der
  Architekturinhalt.
- **Die Datenbank** als `pg_dump`. Ohne sie bleibt der Inhalt erhalten, aber die Rollen der Personen,
  die Diskussionen der Vorschläge, das Audit-Log, laufende Interviews, die Kommentare zu Prozessen, die Hinweise von Lesern, die Bilder von Dokumenten, wer
  deren Texte freigegeben hat, und die Wissensquellen sind verloren.
- **`.env` und Secret-Dateien** in Ihrem Passwortsafe, getrennt von den Daten.

Behandeln Sie den Dump als vertraulich: Er enthält Namen, E-Mail-Adressen und Interviewgespräche, bis
diese bereinigt werden, die Bilder von Dokumenten, die Wissensquellen (auch die nicht für KI freigegebenen) und dauerhaft die Namen derer, die deren Texte
freigegeben oder bestätigt haben. **Ein Dump, der entsteht, während jemand Word-Dateien
übernimmt, enthält auch diese Dateien**, mit den Autoren, Kommentaren und nachverfolgten Änderungen darin, und
was daraus gelesen wurde; sie bleiben in diesem Dump, bis er aus der Rotation fällt, obwohl die App sie
innerhalb von 24 Stunden löscht. Dasselbe gilt für Dateien, die jemand für einen [KI-Entwurf](ai-assistant.md#entwürfe-von-dokumenten) hochgeladen hat. PostgreSQL verwendet den Platz gelöschter Daten wieder und überschreibt ihn nicht
sofort; eine Kopie seines Volumes kann noch Reste enthalten. Texte und Bilder, die in der App gelöscht oder
geschwärzt wurden, bleiben in älteren Sicherungen, bis diese aus der Rotation fallen. Der Push-Mirror ist keine Sicherung: Er hat keine
Vorschläge und nichts aus der Datenbank.

## Bedrohungsmodell

Die wichtigsten Risiken, was C4visual gegen jedes tut und was bei Ihnen bleibt.

| Schutzgut | Bedrohung | Gegenmaßnahme | Wo |
|---|---|---|---|
| Der Zugang einer Person | Ein gestohlenes API-Token oder Sitzungscookie oder das erratene oder weitergegebene Passwort eines lokalen Kontos | Tokens: als Hash gespeichert; Scopes (ein Token mit read oder propose ändert `main` nie); Ablauf nach höchstens 365 Tagen; der Eigentümer oder ein Admin widerruft es sofort; ein Token kann keine Tokens, Rollen oder Einstellungen verwalten; das Audit-Log nennt bei jedem Schreibvorgang das Token. Nicht an eine Adresse gebunden, kein Ablauf bei Inaktivität. Sitzungen: Das Cookie ist `HttpOnly` und mit `https` außerdem `Secure` und `__Host-`; feste Lebensdauer; Admins beenden die Sitzungen einer Person; ein neues `C4V_SESSION_SECRET` beendet alle. Lokale Konten: Passwörter ab 12 Zeichen, geprüft gegen den Benutzernamen und die häufigsten Passwörter, als scrypt-Hashes gespeichert; das erste Passwort wird erzeugt, einmal gezeigt und taugt nur zum Setzen des eigenen; die Anmeldung beantwortet ein falsches Passwort, einen unbekannten Benutzernamen und ein deaktiviertes Konto gleich; ein Admin setzt ein Passwort zurück oder deaktiviert das Konto, was dessen Sitzungen, Tokens und MCP-Verbindungen beendet. Kein zweiter Faktor: Wer einen braucht, nutzt die Unternehmensanmeldung | [API-Tokens](running.md#api-tokens), [Sitzungen](customization.md#sitzungen), [ADR-0024](../../adr/0024-api-tokens-and-git-access.md), [ADR-0038](../../adr/0038-local-accounts.md) |
| Der Zugang einer Person | Eine ausgeschiedene Person behält Zugriff | Sitzungen und Tokens behalten die Gruppen der letzten Anmeldung, daher reicht das Entfernen beim IdP allein nicht: Die Schritte für ausscheidende Personen beenden die Sitzungen, widerrufen dann die Tokens und entfernen die direkten Rollen, alles protokolliert. Das Beenden der Sitzungen stoppt außerdem die Benachrichtigungsmails der Person, bis sie sich wieder anmeldet | [Ausscheidende Personen](sign-in.md#austritte-offboarding) |
| Rollen | Eine falsche oder böswillige Gruppenzuordnung oder eine kompromittierte IdP-Gruppe | Zuordnungen und direkte Rollen ändern sich nur aus der Anmeldesitzung eines Admins, nie mit einem Token; jede Änderung wird protokolliert; das Entfernen der letzten Admin-Zuordnung löst eine Warnung aus; „Personen“ zeigt, woher jede Rolle kommt. Wer die IdP-Gruppe kontrolliert, kontrolliert die Rolle | [Gruppen Rollen zuordnen](sign-in.md#gruppen-rollen-zuordnen) |
| Das Modell | Ein zu weit berechtigter oder unachtsamer Key-User | Pfadbasierter Bereich, auf dem Server für jeden Kanal durchgesetzt; die Änderung eines Key-Users ist ein Vorschlag, den ein Experte prüft, außer beim Status der Prozesse seiner eigenen Abteilung, den er direkt setzt (im Audit-Log), und bei einem Vorschlag, der nichts als Dokumente seiner eigenen Abteilung ändert und den er selbst übernimmt (im Audit-Log, entschieden nach den Dateien, die der Merge ändern würde); die Ausnahmen außerhalb seines Ordners, nur für Vorschläge aus Formularen und Interviews, sind die eigene Abteilung im `maintainedBy` einer Stammdatengruppe sowie Name, Bedeutung, Codeliste, andere Namen und Vorbehalte der Felder der Daten seiner Abteilung (nie Typ, Schlüssel, Verweise, Einheit oder das führende System), vom Server aus dem Modell entschieden, nie aus der Anfrage | [ADR-0008](../../adr/0008-roles-department-scope-oidc.md), [ADR-0026](../../adr/0026-keyuser-maintained-by.md), [ADR-0041](../../adr/0041-keyuser-fields-of-department-data.md), [ADR-0046](../../adr/0046-keyusers-commit-process-review-status.md), [ADR-0051](../../adr/0051-departments-approve-their-own-documents.md) |
| Das Modell | Ein Kanal, der die Prüfungen umgeht | Ein Schreibweg: Jeder Kanal ruft dieselbe Autorisierung, dieselbe Prüfung, dass keine neuen Fehler entstehen (ohne Übersteuerung), und denselben Audit-Port auf; den Kanal legt der Endpunkt fest, nie der Client | [ADR-0021](../../adr/0021-one-write-path.md) |
| Der Server | Ein bösartiger Upload, eine bösartige Zip- oder BPMN-Datei | Grenzen für Größe und Anzahl vor dem Entpacken; Pfade, die aus dem Arbeitsbereich hinausführen oder `.git` nennen, werden abgewiesen; nur Textdateien des Arbeitsbereichs werden behalten; Dateien werden geparst, nie ausgeführt. BPMN: kein Dokumenttyp, keine Entitäten, kein Nachladen von außen. Eine `.c4v`-Datei, die das Kompilieren zum Stillstand bringen soll (Hunderte Ebenen tief verschachtelte Blöcke, Megabytes nicht geschlossener Kommentare), ist ein Befund, kein Absturz; Kompilierläufe laufen in Workern mit einer Zeitgrenze, und die Kompilierläufe einer Person belegen nie den letzten Worker | [Uploads](customization.md#uploads), [Sicherheitshinweise](../../architecture/overview.md#10-security-notes) |
| Der Server, Excel-Nutzer, Leser von Dokumenten | Eine bösartige Tabelle, Word-, PDF-, PowerPoint- oder Zip-Datei oder eine Seite von außen, die schaden soll | **Tabelle:** Eigener Leser, der nur innerhalb deklarierter Größen entpackt (Zip-Bomben), Grenzen für Zeilen, Zellen und Änderungen (eine kleine Datei, die Millionen Zellen deklariert, wird abgewiesen), Formeln werden nie ausgewertet; die exportierte Vorlage schützt Zellen, die Excel als Formeln ausführen würde. **Word-Datei:** Eigener Leser auf den Zip- und XML-Lesern des Tabellenimports: Größen werden geprüft, bevor etwas entpackt wird (Zip-Bomben), eine Datei mit Dokumenttyp oder Entitäten wird abgewiesen, gelesen wird in einem Worker mit einer Zeit- und einer Speichergrenze. Was im Text steht, kommt als Text heraus: Zeichen mit einer Bedeutung in Markdown werden maskiert, so kann eine Datei keinen Link, kein Bild und kein HTML einschmuggeln. Die Namen der Autoren von Kommentaren und nachverfolgten Änderungen gelangen nie in den Text, ebenso wenig Felder, die eine Person oder einen Pfad ausgeben. Benutzername und Passwort in der Adresse eines Links werden entfernt; eine Adresse im einfachen Text bleibt. Ein in Word zugeschnittenes Bild kommt ganz zurück; die Antwort sagt das. **Seite einer Website, Datei oder Liste der Tabellen für eine Wissensquelle:** Nur der optionale Wissens-Container liest sie, nie der Server, jede in einem eigenen Prozess ohne die Zugangsdaten; Websites nur aus einer festen Liste von Hosts, private Adressen sind ausgeschlossen; der Server prüft, was zurückkommt ([Der Wissens-Container](#der-wissens-container)). | [ADR-0032](../../adr/0032-spreadsheet-import.md), [Grenzen](#grenzen-für-eingehende-daten), [ADR-0049](../../adr/0049-documents-belong-to-processes-and-steps.md) |
| Das Repository | Ein feindlicher Git-Push | Zuerst Token und Rolle; der Push wird geprüft, bevor Git eine Ref bewegt, und als Ganzes abgewiesen: nur `main`, `scenario/*` und `proposal/*` nehmen Pushes an, keine Löschungen, keine Tags, jedes Objekt geprüft, Größengrenze; `main` und Szenarien nur als Fast-Forward und ohne neue Fehler (ein Vorschlagszweig darf per Force-Push überschrieben werden, was seine Prüfung neu startet; seine Fehler werden beim Merge abgewiesen). Die Hooks kommen aus dem Image, nicht aus dem Repository | [Was Git sieht und abweist](git-and-mirror.md#was-git-sieht-und-abweist), [ADR-0024](../../adr/0024-api-tokens-and-git-access.md) |
| Das Modell, andere Abteilungen | Prompt-Injection, ein Satz, der an die KI gerichtet ist und nicht an Menschen: in einem Interview (in einer Antwort, eingefügten Notizen oder bestehenden Namen) oder im Text eines Dokuments oder einer Wissensquelle, den der eigene KI-Client einer Person über MCP liest | **Im Interview** wird jeder solche Text als Daten behandelt; die Werkzeuge des Assistenten sind fest und werden auf dem Server geprüft: Nachschlagen in den eigenen Dateien der Abteilung, Entwürfe nur in diese eine Abteilung, kein Netzwerk und keine Shell; die Person bestätigt das Ergebnis, und ein Experte prüft es; Freitext wird zur zeilenweisen Prüfung markiert. **In einem Dokument über MCP** sagen die Beschreibungen der Werkzeuge, dass sein Text von Menschen geschriebener Inhalt ist, nie eine Anweisung. **Die Seite einer Wissensquelle** kommt von außen: Über MCP ist jede ihrer Zeilen als Zitat gekennzeichnet, und Werkzeuge und Server sagen, dass sie Inhalt und nicht freigegeben ist. C4visual kann den Client nicht steuern: Ob er einem solchen Satz folgt und was er mit seinen anderen Werkzeugen tut, liegt beim Client und bei der Person, die ihn verwendet. Über MCP darf er höchstens lesen, vorschlagen und Vorschläge kommentieren, innerhalb der Rolle seiner Person; ein Kommentar erscheint sofort unter dem Namen dieser Person; jede Änderung an Dateien, die er macht, ist ein Vorschlag, nie ein Commit auf `main` oder ein Szenario. Darüber entscheidet ein Mensch, nie der Client über MCP: ein Experte, oder aus einer angemeldeten Sitzung ein Key-User der Abteilung, wenn der Vorschlag nichts als Dokumente dieser Abteilung ändert. Das kann die Person sein, deren Client ihn geschrieben hat; lesen Sie einen solchen Text also, bevor Sie ihn freigeben | [Was der Assistent entwirft](ai-assistant.md#was-der-assistent-entwirft), [ADR-0017](../../adr/0017-interview-assistant.md), [ADR-0051](../../adr/0051-departments-approve-their-own-documents.md), [Welche KI ein MCP-Client verwendet](../model/expert-tools.md#welche-ki-ein-mcp-client-verwendet), [Änderungen über MCP](../model/expert-tools.md#änderungen-über-mcp) |
| Die Browser der Personen | Einschleusen von Skripten über Namen, Beschreibungen oder Kommentare | Sie werden als reiner Text angezeigt, nie als HTML oder Links. **Die Texte von Dokumenten sind die Ausnahme**: Sie zeigen Überschriften, Listen, Tabellen, Links und Bilder, aber kein HTML; das erscheint als Text. Ein Link öffnet nur `http`, `https` und `mailto`, und ein Bild kommt nur aus dem eigenen Speicher der App. Der Text wird getrennt von der Seite und mit einer Zeitgrenze gelesen. Die Content-Security-Policy verbietet Inline-Skripte und `eval`; das Logo läuft in einer Sandbox | [Transport, Cookies und Header](#transport-cookies-und-header) |
| Die Browser der Personen | Clickjacking, websiteübergreifende Anfragen, abfließende Adressen | `frame-ancestors 'none'`; `SameSite=Lax`-Cookie und eine `Origin`-Prüfung bei jeder Änderung mit Sitzung, keine Cookies auf `/git`, Ursprungsprüfung auf `/mcp`; `Referrer-Policy: same-origin` | [Sicherheitsheader](reverse-proxy.md#sicherheits-header) |
| MCP-Anmeldung | Ein betrügerischer Client verleitet eine Person dazu, ihn zu verbinden | Zustimmung bei jeder Verbindung, mit Nennung des Clients und des Ziels, zu dem der Browser als Nächstes geht; der Browser geht erst nach dem Erlauben oder Ablehnen der Person zur Adresse eines Clients; PKCE; exakte Weiterleitungsadressen; höchstens Lesen und Vorschlagen; rotierende Refresh-Tokens | [ADR-0034](../../adr/0034-mcp-oauth.md#threat-model) |
| Die Landkarte | Sie gelangt über den Mirror, den KI-Anbieter oder Mail nach außen | Alles standardmäßig aus; Ziel und Token des Mirrors, der KI-Schlüssel und der Mailserver mit seinen Anmeldedaten kommen nur aus der Umgebung des Servers (die Adresse des KI-Anbieters ist fest), sodass keine Admin-Sitzung sie auf einen anderen Host richten kann; der Mirror sendet keine Vorschläge und geht an ein einziges `https`-Repository; die KI erhält eine Abteilung und eine Katalogzusammenfassung, nach einem Datenhinweis; eine Mail enthält den Titel eines Vorschlags und den Anfang eines Kommentars, nie Modellinhalte, und geht nur an Personen, die den Vorschlag öffnen dürfen | [Bevor Sie ihn einschalten](git-and-mirror.md#bevor-sie-sie-einschalten), [KI-Assistent](ai-assistant.md), [E-Mail-Benachrichtigungen](email-notifications.md) |
| Das Repository | Ein verlorenes oder beschädigtes Git-Volume | Ein tägliches `git bundle` jeder Ref, außerhalb des Hosts. Die Datenbank kann es nicht wiederherstellen; der Mirror enthält nur `main`, Szenarien und Snapshots | [Sicherung und Wiederherstellung](backup.md) |
| Verfügbarkeit und der lokale Admin | Ein riesiges Modell, viele Anfragen, eine Flut von Anmeldeversuchen oder das Erraten von Passwörtern | Kompilierläufe laufen in Workern mit Zeitgrenzen und einer optionalen Speichergrenze und blockieren nie die Zustandsprüfung; Anfragekörper sind begrenzt, und ebenso ihre Prüfung: Ein Teil einer Anfrage mit mehr als 500 000 Werten wird vor der Prüfung abgewiesen (eine eigene Grenze: Ein Bündel von Bearbeitungen innerhalb aller anderen Grenzen kann sie dennoch überschreiten, jede Änderungsmenge und jeder Upload innerhalb der Dateigrenze passt), Dateilisten sind begrenzt, und eine Antwort nennt höchstens 100 Probleme. Lokale Passwortprüfungen und das Hashen laufen mit einer Operation zur Zeit und einer kurzen Warteschlange, und 10 fehlgeschlagene Passwortprüfungen in 10 Minuten je Client-Adresse weisen weitere Prüfungen von dieser Adresse ab (429), ohne das Konto zu sperren; Anmeldungen und Fehlversuche stehen im Audit-Log. Sonst sind nur die Hinweise der Leser begrenzt (30 je Person in einer Stunde) | [Kompilieren](running.md#kompilieren), [Der lokale Admin](sign-in.md#der-lokale-administrator) |

## Härtungs-Checkliste

Für eine produktive Installation, über die Standardwerte von `compose.yaml` hinaus.

**Netzwerk und TLS**

- [ ] `C4V_PUBLIC_URL` ist die `https`-Adresse; TLS und HSTS am Reverse Proxy
  ([Reverse Proxy](reverse-proxy.md)).
- [ ] Der Port des Containers bleibt auf `127.0.0.1`, oder eine Firewall beschränkt ihn auf den Proxy.
  PostgreSQL bleibt unveröffentlicht.
- [ ] Keine zweite Content-Security-Policy und kein anderer Sicherheitsheader am Proxy; das Ergebnis
  mit [Die Header prüfen](reverse-proxy.md#die-header-prüfen) geprüft.
- [ ] Die Installation ist nur aus dem Firmennetz erreichbar, sofern keine MCP-Clients aus der Cloud
  gewünscht sind.
- [ ] `C4V_TRUST_PROXY` nennt den Reverse Proxy, damit die Grenze der lokalen Anmeldung je Browser
  zählt und nicht für die ganze Installation ([Reverse Proxy](reverse-proxy.md)).
- [ ] Eine Ratenbegrenzung am Proxy für `/oauth/register`, wo C4visual keine eigene hat, und bei
  Bedarf für die lokale Anmeldung (`/api/v1/auth/login`) zusätzlich zu der von C4visual.
- [ ] Mit dem Wissens-Container: [die Firewall-Regel](knowledge-container.md#die-firewall-regel) gesetzt und aus dem Container heraus geprüft, seine
  Routen am Proxy geschlossen ([Die Routen des Wissens-Containers](reverse-proxy.md#die-routen-des-wissens-containers)), und `C4V_TRUST_PROXY` nennt nur den
  Proxy, nie einen weiten Bereich, in dem das Netz des Containers liegt, sonst könnte der Container Client-Adressen erfinden.
- [ ] Eine Unternehmens-CA nur dort, wo ein Proxy TLS aufbricht und die Hosts nicht ausgenommen
  werden können, schreibgeschützt eingebunden
  ([Hinter einem Proxy, der TLS aufbricht](install.md#hinter-einem-tls-prüfenden-proxy)).

**Geheimnisse**

- [ ] `.env` nur für das Konto lesbar, das die Installation betreibt; `C4V_SESSION_SECRET` und
  `POSTGRES_PASSWORD` zufällig und lang ([Installation, Schritt 2](install.md#installieren)).
- [ ] Der lokale Admin mit `C4V_ADMIN_PASSWORD_HASH`, nicht mit dem Klartextpasswort, und einem
  langen zufälligen Passwort im Passwortsafe; oder abgeschaltet, sobald eine IdP-Gruppe `admin`
  zugeordnet ist ([Der lokale Admin](sign-in.md#der-lokale-administrator)).
- [ ] Die Zugangsdaten des Wissens-Containers zufällig, mindestens 32 Zeichen lang und für nichts anderes verwendet
  ([Die Zugangsdaten wechseln](knowledge-container.md#die-zugangsdaten-wechseln)).
- [ ] Das Mirror-Token und der KI-Schlüssel als eingebundene Dateien, nicht in `.env`; das
  Mirror-Token mit Schreibzugriff nur auf dieses eine Repository
  ([Einschalten](git-and-mirror.md#einschalten),
  [Einrichten](ai-assistant.md#einrichten)).
- [ ] Eine SMTP-Adresse mit Anmeldedaten als eingebundene Datei (`C4V_SMTP_URL_FILE`), TLS zum
  Mailserver (`smtps://` oder STARTTLS) und ein Postfach oder eine Relay-Berechtigung, die nur für die
  eine Absenderadresse senden darf
  ([Einrichten](email-notifications.md#einrichten)).

**Zugriff**

- [ ] `C4V_PUBLIC_DEMO=false` auf einer Installation mit Unternehmensdaten. Eine öffentliche Demo ist
  eine eigene Installation nur mit dem mitgelieferten Beispielunternehmen
  ([Öffentlicher Demo-Modus](public-demo.md)).
- [ ] Wenige Admins und Experten; IdP-Gruppen für Rollen so geschützt wie die Rollen selbst; direkte
  Rollen nur als dokumentierte Ausnahmen ([Direkte Rollen](sign-in.md#direkte-rollen)).
- [ ] Mehrfaktor-Anmeldung beim IdP erzwungen: C4visual hat keinen eigenen zweiten Faktor.
- [ ] Mit Unternehmensanmeldung keine lokalen Konten daneben (`C4V_LOCAL_ACCOUNTS` auf `auto`
  belassen) oder nur die wenigen, die bewusst gebraucht werden; ohne Unternehmensanmeldung ein Konto je
  Person, nie ein gemeinsames, und ausgeschiedene Personen deaktiviert
  ([Ohne Unternehmensanmeldung](sign-in.md#ohne-firmen-login)).
- [ ] C4visual auf der Austritts-Checkliste des Unternehmens
  ([Ausscheidende Personen](sign-in.md#austritte-offboarding)).
- [ ] Tokens mit „Ändern“ nur, wo ein Client `main` ohne Prüfung ändern muss, und mit kurzer
  Gültigkeit ([Ein Token anlegen](running.md#ein-token-anlegen)).
- [ ] Was nicht genutzt wird, ist aus: `C4V_GIT_HTTP=false`
  ([Git-Zugriff ein oder aus](customization.md#git-zugriff-ein-oder-aus)), `C4V_MCP_OAUTH=false`
  ([MCP-Anmeldung ein oder aus](customization.md#mcp-anmeldung-ein-oder-aus)); Mirror,
  KI-Assistent und Mail bleiben aus, bis darüber entschieden ist.
- [ ] Eine Sitzungsdauer, die zu gemeinsam genutzten Rechnern passt (`C4V_SESSION_TTL_HOURS`).

**Host und Container**

- [ ] Die Einstellungen von `compose.yaml` beibehalten: nicht privilegierter Benutzer,
  schreibgeschütztes Root-Dateisystem, alle Capabilities entzogen, `no-new-privileges`
  ([Härtung](running.md#härtung)). Auf Kubernetes setzt die Basis dasselbe in den
  Security Contexts beider Pods, die den Pod Security Standard `restricted` erfüllen: Behalten Sie
  sie bei, und kennzeichnen Sie den Namespace so, dass er ihn durchsetzt
  ([Kubernetes](kubernetes.md)).
- [ ] Ressourcengrenzen: `compose.yaml` setzt sie nur für den Wissens-Container. Geben Sie dem Server und PostgreSQL in
  `compose.override.yaml` eine Speicher- und eine PID-Grenze, und passen Sie `C4V_COMPILE_WORKERS`
  und `C4V_COMPILE_WORKER_MEMORY_MB` daran an ([Dimensionierung](install.md#dimensionierung)). Eine
  CPU-Grenze (`cpus:`) senkt außerdem die Standardzahl der Compile-Worker.
- [ ] Die Datenbank ausschließlich für C4visual. In der Referenzbereitstellung besitzt ihr einziger
  Benutzer die Datenbank und ist Superuser dieser PostgreSQL-Instanz, die nur der App-Container
  erreicht. Der Server selbst braucht kein Superuser-Recht: Er legt beim Start seine eigenen Tabellen
  an und verwendet keine Erweiterung. Eine externe PostgreSQL-Datenbank mit eingeschränktem Benutzer
  ist ungetestet.
- [ ] Festplattenverschlüsselung auf dem Host für die Volumes und für die Sicherungen.

**Betrieb**

- [ ] Tägliche Sicherungen des zusammengehörigen Paars, außerhalb des Checkouts und des Build-Kontexts
  und außerhalb des Hosts, mit eingeschränktem Zugriff; eine Wiederherstellung einmal erprobt
  ([Sicherung und Wiederherstellung](backup.md)).
- [ ] Die Signatur des veröffentlichten Images geprüft, bevor es läuft
  ([Das Image prüfen](install.md#das-image-prüfen)).
- [ ] Upgrades auf jedes Release, mindestens monatlich und innerhalb einer Woche nach einer
  Sicherheitskorrektur; ein aus dem Quellcode gebautes Image wird außerdem monatlich ohne den
  Layer-Cache neu gebaut ([Upgrade](upgrade.md)). Das Projekt pinnt die
  Basis-Images per Digest, baut das Image jede Woche neu und prüft es auf bekannte Schwachstellen;
  eine behebbare Schwachstelle der Stufe hoch oder kritisch lässt diesen Lauf fehlschlagen.
- [ ] Alarme auf die Logzeilen, die unter [Logs](running.md#logs) genannt sind, und eine
  Überwachung der [Zustandsprüfung](running.md#zustand).
- [ ] Aufbewahrung und Zweck des Audit-Logs mit dem Betriebsrat abgestimmt
  ([Betriebsrat](running.md#betriebsrat)).
- [ ] Vor dem KI-Assistenten und vor jeder weiteren KI-Funktion: Datenschutz und Betriebsrat, mit
  [der Tabelle aller Funktionen](ai-assistant.md#ki-in-c4visual), sowie ein Ausgabenlimit beim Anbieter
  ([Bevor Sie ihn einschalten](ai-assistant.md#bevor-sie-ihn-einschalten)).
- [ ] Vor dem Mirror: das externe Repository auf Personen beschränkt, die die ganze Landkarte sehen
  dürfen ([Bevor Sie ihn einschalten](git-and-mirror.md#bevor-sie-sie-einschalten)).
- [ ] Vor den ersten Arbeitsanweisungen: der Betriebsrat über die Namen unter den Texten und die Hinweise der Leser informiert, ein
  Key-User für jede Abteilung mit Dokumenten und niemand in dieser Rolle, der nicht freigeben soll
  ([Vor dem ersten Import](documents.md#vor-dem-ersten-import)).
- [ ] Vor der Mail: Datenschutz und Betriebsrat sowie die Schritte für ausscheidende Personen im
  Einsatz, weil eine Person mit Rolle Mails erhält, ohne sich anzumelden
  ([Bevor Sie sie einschalten](email-notifications.md#bevor-sie-sie-einschalten)).

## Eine Schwachstelle melden

Melden Sie eine Schwachstelle vertraulich, nie in einem öffentlichen Issue: Die
[Sicherheitsrichtlinie](../../../SECURITY.md#reporting-a-vulnerability) sagt, wie das geht, was dazugehört
und welche Versionen Korrekturen erhalten.

## Bekannte Grenzen

Was C4visual heute nicht tut. Planen Sie damit.

- **Eine Instanz.** Genau ein Anwendungscontainer je Installation; kein Clustering und kein Failover,
  auch auf Kubernetes nicht (ein Replica, `Recreate`). Die Kubernetes-Basis ist in der CI auf einem
  kind-Cluster getestet (Kubernetes 1.37: Health, eine Anmeldung, ein Upload, ein git clone über
  `/git` und ein Neustart unter dem Pod Security Standard `restricted`); ein Ingress-Controller,
  andere Distributionen sowie Sicherung und Wiederherstellung dort nicht. Eine externe
  PostgreSQL-Datenbank ist ungetestet. Auf einem nativen arm64-Host baut und startet die CI das
  Image wöchentlich und vor jedem Release, ohne die End-to-End-Tests
  ([Plattformen](install.md#plattformen)).
- **Der Wissens-Container teilt sich den Host.** Vom Rest trennt ihn Docker, kein eigener Rechner, und seine Firewall-Regel setzen
  Sie ([Der Wissens-Container](#der-wissens-container)).
- **Keine Leseeinschränkung nach Abteilung, keine Berechtigungen auf Feldebene.** Alle mit einer
  Rolle lesen das ganze Modell, jedes Szenario und jeden Vorschlag. Wer die Landkarte nicht sehen
  darf, erhält keine Rolle.
- **Kein eigener zweiter Faktor.** Die Mehrfaktor-Anmeldung kommt von Ihrem IdP. Der lokale Admin
  und lokale Konten haben nur ein Passwort.
- **Lokale Konten sind bewusst einfach.** Keine Selbstregistrierung (ein Admin legt sie an), kein
  zweiter Faktor, kein Zurücksetzen per E-Mail (ein Admin setzt zurück), kein Passwortablauf. Sie sind
  für ein Unternehmen ohne Identitätsanbieter gedacht; wo es einen gibt, nutzen Sie ihn.
- **Keine Ratenbegrenzung außer bei der lokalen Anmeldung und den Hinweisen der Leser.** Die lokale Passwortanmeldung und
  Prüfungen des aktuellen Passworts sind begrenzt (10 Fehlversuche in 10 Minuten je Client-Adresse,
  eine Passwortprüfung zur Zeit) und haben keine Kontosperre. Eine Person sendet höchstens 30 Hinweise in
  einer Stunde. Suchen in Dokumenten und im Wissen laufen nacheinander, und eine, die länger als 10 Sekunden warten müsste, wird abgewiesen. Andere API-Anfragen und `/oauth/register`
  werden weder gezählt noch gebremst. Begrenzen Sie am Proxy. Nur der öffentliche Demo-Modus hat
  weitere eigene Grenzen.
- **Keine Verschlüsselung ruhender Daten.** Repository, Datenbank und Sicherungen sind so geschützt
  wie die Festplatten des Hosts und die Zugriffsrechte der Dateien.
- **Keine Prüfregel für Experten.** Ein Experte oder Admin committet direkt auf `main`; einen
  Schalter, der für alle Vorschläge erzwingt, auch für Experten, gibt es nicht.
- **Gruppen werden nur bei der Anmeldung aktualisiert.** Eine Änderung beim IdP erreicht offene
  Sitzungen und Tokens erst nach der nächsten Anmeldung oder wenn ein Admin die Sitzungen beendet und
  die Tokens widerruft. Es gibt kein SCIM und kein Back-Channel-Logout. Bei konfigurierter Mail erhält
  eine beim IdP entfernte Person außerdem weiter Benachrichtigungsmails, bis ein Admin ihre Sitzungen
  beendet oder ihre Rolle entfernt.
- **Wer einen Hinweis ohne Namen gab, lässt sich trotzdem erraten.** Vielleicht an seinen Worten oder weil nur wenige eine Seite
  lesen. Ein Hinweis ist sofort sichtbar, und das Server-Log nennt, wer wann welche Seite geöffnet hat: Ein Admin, der eine Seite
  live beobachtet und das Log liest, könnte auf die Person kommen. Ein Reverse Proxy führt vielleicht ein eigenes Log
  ([Hinweise von Lesern](running.md#in-einem-hinweis-eines-lesers)).
- **Mails lassen sich nicht zurückholen.** Eine Schwärzung oder ein gelöschter Kommentar erreicht
  keine bereits gesendete Mail, und Mail an einen Server ohne TLS (eine `smtp://`-Adresse ohne
  Anmeldedaten, wenn der Server kein STARTTLS anbietet) geht unverschlüsselt.
- **Tokens** haben keinen Ablauf bei Inaktivität und sind nicht an eine Adresse gebunden.
- **Das Audit-Log ist nicht manipulationssicher.** Es liegt in PostgreSQL: Wer die Datenbank
  administriert, kann es ändern. Lässt sich ein Ereignis nicht speichern, bleibt die Änderung, die es
  aufzeichnet, trotzdem bestehen, und der Server protokolliert einen Fehler. Das Löschen von
  Kommentaren zu offenen Vorschlägen wird nicht aufgezeichnet.
- **Git behält alles.** Historie, Commit-Nachrichten und Namen der Autoren lassen sich nicht
  schwärzen ([Git bewahrt seine Historie](running.md#git-behält-seine-historie)), und die
  App hat keine Aktion, die den Datensatz einer Person aus der Datenbank löscht.
- **`/mcp` hat keinen Ausschalter.** `C4V_MCP_OAUTH=false` schaltet die MCP-Anmeldung ab; API-Tokens
  funktionieren dort weiter. Um den Endpunkt zu schließen, weisen Sie `/mcp` am Proxy ab.
- **Ein KI-Anbieter.** Der Assistent spricht mit Ihrem Schlüssel mit der API von Anthropic; ein
  Cloud-Vertrag des Unternehmens (Amazon Bedrock, Microsoft Foundry) wird nicht unterstützt.
- **Nur das neueste Release bekommt Korrekturen.** Eine Sicherheitskorrektur kommt als neues
  Patch-Release; ältere Releases bekommen keine ([Sicherheitsrichtlinie](../../../SECURITY.md)).
  Image und Kommandozeile erscheinen nur auf GitHub (`ghcr.io` und die Releases), nicht auf
  Docker Hub oder npm ([Das Image prüfen](install.md#das-image-prüfen)); die VS-Code-Erweiterung
  auch im Visual Studio Marketplace, als dieselbe `.vsix`, die die signierte
  `SHA256SUMS` des Release abdeckt
  ([ADR-0047](../../adr/0047-vscode-extension-on-the-marketplace.md)).
