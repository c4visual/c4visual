# KI-Assistent

<p class="lead">Entscheiden Sie, ob und wie Sie den Interview-Assistenten, die Wertstrom-Bewertung und Entwürfe von Dokumenten einschalten: was an den Anbieter geht, was es kostet, was wie lange aufbewahrt wird und wer vorher zustimmen sollte.</p>

## KI in C4visual

Diese Tabelle ist die eine Liste dessen, was die KI von C4visual tut. Datenschutz und Betriebsrat können sich also einmal darüber
einigen. Nach der Installation ist alles **ausgeschaltet**. Eine Funktion mit eigenem Schalter bleibt es auch nach einem Upgrade, selbst wo der
Assistent an ist. Eine Funktion, die nur am Hauptschalter hängt, ist an, sobald er an ist.

| Funktion | Was an Anthropic gesendet wird | Was C4visual aufbewahrt, und wie lange | Wer sie nutzen darf | Schalter |
|---|---|---|---|---|
| [Interview](#was-an-anthropic-gesendet-wird): Eine Abteilung beschreibt ihre Arbeit im Chat; heraus kommt ein Änderungsvorschlag | Das Gespräch mit eingefügten Notizen; das eigene Modell der Abteilung; Namen aus dem Katalog und von anderen Abteilungen; Projektbriefing und Schwerpunkt | Das Gespräch und der Arbeitsentwurf bis 90 Tage, nachdem der Vorschlag übernommen oder abgelehnt ist. Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag. Von einem Interview, das nicht gesendet wurde, alles bis 30 Tage nach seinem Ende. Wer wann interviewt wurde, wer eingeladen hat, der Schwerpunkt und die Token-Zahlen: ohne Frist | Key-User für die eigene Abteilung, und wen ein Experte oder Admin einlädt | Nur der Hauptschalter |
| [Wertstrom-Bewertung](#wertstrom-bewertung): ein Bericht über einen Wertstrom und ein Vorschlagsentwurf aus einer seiner Ideen | Das Modell dieses Wertstroms mit seinen Befunden und seinem Reifegrad, auch die freien Texte darin: Beschreibungen und der Verantwortliche, der bei einem Prozess eingetragen ist; für einen Vorschlagsentwurf auch die Idee | Der Bericht, den alle lesen dürfen, die den Wertstrom lesen dürfen, die Entwürfe aus seinen Ideen und wer sie angefordert hat: ohne Frist | Experten und Admins; auch der Wochenplan, den ein Admin setzt | Nur der Hauptschalter |
| [Ein Dokument entwerfen oder überarbeiten](#entwürfe-von-dokumenten): Arbeitsanweisung, Testfall oder Systemanleitung | Die hochgeladenen Dateien und der Hinweis; bei einer Überarbeitung der jetzige Text und was sich seit seiner Freigabe geändert hat; der Prozess, das System oder die Schnittstelle, um die es geht | Dateien, Hinweis und Entwurf, bis der Text gespeichert oder der Entwurf verworfen ist, höchstens 24 Stunden. Was die Person geändert hat, bleibt in ihrem eigenen Browser, bis sie speichert, verwirft oder sich abmeldet. Zu einem gespeicherten Text die Kennzeichnung „Mit KI entworfen“, ohne Namen: ohne Frist | Key-User für die eigene Abteilung, Experten und Admins; Systemanleitungen nur Experten und Admins | „Dokumente mit KI entwerfen“ |
| [Testfälle entwerfen](#testfälle-aus-einem-prozess) für einen Prozess | Der Prozess; die Texte seiner Anweisungen, der Anleitungen zu seinen Systemen und der Testfälle, die er schon hat; die Arbeitsanweisungen jedes Prozesses, den einer seiner Schritte aufruft, auch wenn er einer anderen Abteilung gehört | Die Vorschläge und die Kennzeichnung, wie in der Zeile darüber | Key-User für die eigene Abteilung, Experten und Admins | „Dokumente mit KI entwerfen“ |
| [Einen Prozess aus Anleitungen entwerfen](#prozesse-aus-anleitungen-entwerfen), in einem Interview | Was ein Interview sendet, und die vollständigen Texte der ausgewählten Arbeitsanweisungen und Testfälle | Wie bei einem Interview; die Texte gehören dazu | Wie bei einem Interview | „Prozesse aus Anleitungen entwerfen“ |
| *Geplant für später, nicht in dieser Version:* Fragen an das Modell in einem Chat | – | – | – | – |

- **Schalter.** Jede Funktion braucht den Hauptschalter „KI-Assistent aktivieren“ und einen Anbieterschlüssel. Ein eigener Schalter wirkt nur,
  solange der Hauptschalter an ist.
- **Nichts gilt von selbst.** Die KI ändert kein Modell und speichert keinen Text eines Dokuments. Einen Entwurf prüft ein Mensch und sendet
  oder speichert ihn dann. Die Wertstrom-Bewertung ist die Ausnahme: Ihr Bericht ändert nichts, aber seine Leser sehen ihn sofort, ohne dass
  ihn vorher jemand prüft.
- **Fristen.** Die Tage in der Tabelle sind die Standardwerte; Sie können sie ändern, die 24 Stunden nicht
  ([Was aufbewahrt wird](#was-aufbewahrt-wird-und-wie-lange)). Eine Einladung per E-Mail-Adresse bewahrt die Adresse bis zur ersten Anmeldung
  auf, standardmäßig höchstens 14 Tage. Vom Projektbriefing bleiben die neuesten 50 Versionen. Sicherungen der Datenbank enthalten all das, bis
  die Sicherungen selbst gelöscht werden.
- **Bei Anthropic.** Die Tabelle sagt, was C4visual aufbewahrt. Anthropic bewahrt Anfragen eine Zeit lang selbst auf: beim Standardmodell
  [30 Tage](#was-das-standardmodell-voraussetzt).
- **Im Protokoll** steht, wer wen eingeladen hat, wer eine Bewertung erstellen ließ (eine geplante ohne Person) und wer einen Entwurf
  eines Dokuments, Testfälle oder einen Vorschlagsentwurf aus einer Idee angefordert hat, nie ein Text. Das Protokoll bewahrt Ereignisse 365 Tage auf, wenn Sie keine andere Frist setzen
  ([Aufbewahrung](running.md#aufbewahrung)).
- **Der eigene KI-Client einer Person** (Claude Code, Claude Desktop, VS Code), über MCP verbunden, nutzt weder diesen Schalter noch diesen
  Schlüssel. Er läuft über den KI-Anbieter dieser Person, und was er im Rahmen ihrer Rechte liest, kann dorthin gehen
  ([Welche KI ein MCP-Client nutzt](../model/expert-tools.md#welche-ki-ein-mcp-client-verwendet),
  [Was mit den Menschen hinausgeht](security.md#vertrauensgrenzen)). Von einer [Wissensquelle](../model/knowledge-sources.md#bevor-sie-kopieren) bekommt er nur Name und
  System, bis ein Experte oder Admin „Dürfen Auszüge an eine KI gehen?“ mit Ja beantwortet.
- **Das Wissen über Ihre Systeme** (Wissensquellen und Datenlexikon) sendet keine dieser Funktionen an Anthropic, und die Suche darin fragt
  keinen KI-Anbieter. Mit dem optionalen Wissens-Container vergleicht ein kleines Modell in Ihrer eigenen Installation Fragen und Texte
  ([Suche nach Sinn](knowledge-container.md#suche-nach-sinn)). Es schreibt nichts und hängt an keinem der Schalter oben: Es arbeitet, sobald der
  Container läuft, bis Sie `C4V_KNOWLEDGE_MEANING=false` setzen.
- **Datensätze anderer Systeme** liest keine dieser Funktionen. Sie live zu lesen, zum Beispiel eine Bestellung im ERP, ist für später
  geplant und braucht eine eigene Vereinbarung.

## Bevor Sie ihn einschalten

Wenn Sie den Assistenten einschalten, gehen Geschäftsinformationen und das, was Menschen über ihre
Arbeit sagen, an einen externen Anbieter. Entscheiden Sie das gemeinsam mit den Menschen, die
dafür in Ihrem Unternehmen verantwortlich sind:

- **Datenschutz.** Ihr Datenschutzbeauftragter oder die für Sicherheit verantwortliche Person
  prüft die Vereinbarung mit dem Anbieter: den Vertrag oder Auftragsverarbeitungsvertrag, wo die
  Daten verarbeitet werden und wie lange der Anbieter selbst sie aufbewahrt. Die Einstellungen von
  C4visual steuern nur, was C4visual aufbewahrt; über die Aufbewahrung beim Anbieter sagen sie
  nichts, und sie machen die Nutzung nicht von sich aus rechtskonform.
- **Betriebsrat.** Wo es einen gibt (Betriebsrat, Arbeitnehmervertretung), beziehen Sie ihn ein,
  bevor Sie etwas einschalten. In Deutschland hat ein Betriebsrat bei technischen Systemen, die
  aufzeichnen, was Beschäftigte sagen oder tun, in der Regel ein Mitbestimmungsrecht. Geben Sie ihm
  [die Tabelle oben](#ki-in-c4visual), die jede Funktion nennt, und die Fakten von dieser Seite: wer ein Gespräch lesen
  kann und wann es gelöscht wird. Einen Punkt nennen Sie von sich aus: Ist das
  Gespräch eines gesendeten Interviews gelöscht, bleibt etwas zurück. Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag. Diese Seite ist keine Rechtsberatung.
- **Die befragten Menschen.** Sagen Sie ihnen, wozu das Interview dient und wer das Ergebnis prüft.
  Die App zeigt ihnen vor ihrer ersten Antwort einen Datenhinweis und die Aufbewahrungsfristen;
  nichts wird gesendet, bevor sie ihn annehmen.

Vereinbaren Sie, was nicht in ein Interview eingetippt werden darf: Passwörter und andere
Zugangsdaten, persönliche oder sensible Informationen über Kollegen oder Kunden und alles andere,
was Ihr Unternehmen für diese Nutzung nicht freigegeben hat. Der Assistent kann nicht erkennen,
was vertraulich ist.

**Sie haben schon eine Vereinbarung über Interviews?** Das ändert sich mit 0.6.2:

- *Neu, und aus, bis Sie es einschalten:* Entwürfe von Dokumenten und von Testfällen und der Entwurf eines Prozesses aus Anleitungen. Jedes davon
  braucht Ihre Vereinbarung, bevor Sie den Schalter setzen.
- *Der Datenhinweis* nennt auch die Texte ausgewählter Anleitungen. Wer gerade ein Interview führt, bestätigt ihn vor der nächsten Antwort noch einmal.
- *Nichts wird länger aufbewahrt als bisher.* Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag. Das
  war schon immer so. Bis 0.6.1 stand in dieser Anleitung, dass sie gelöscht
  werden, und der Datenhinweis nannte sie nicht; das war falsch. Prüfen Sie, ob Ihre Vereinbarung das übernommen hat.

**Und mit 0.6.3?** Für eine Vereinbarung, die Sie schon haben, ändern sich zwei Dinge:

- *Testfälle senden mehr.* Ruft ein Schritt des Prozesses einen anderen Prozess auf, gehen auch die Texte von dessen Arbeitsanweisungen an Anthropic, auch wenn er
  einer anderen Abteilung gehört ([was gesendet wird](#testfälle-aus-einem-prozess)). Einen eigenen Schalter gibt es dafür nicht: Wo „Dokumente mit KI entwerfen“ an ist, gilt es ab dem
  Upgrade. Die Seite nennt jeden dieser Texte, und nichts geht hinaus, bevor die Person bestätigt.
- *Das Protokoll hält eines mehr fest:* wer einen Vorschlagsentwurf aus einer Idee einer Wertstrom-Bewertung angefordert hat.

Der Datenhinweis der Interviews bleibt, wie er ist. Neu sind außerdem das Wissen über Ihre Systeme und die Suche darin;
beides läuft in Ihrer eigenen Installation ([oben](#ki-in-c4visual)). Ob der eigene KI-Client einer Person eine Wissensquelle lesen darf, wird für jede
Quelle entschieden; die Antwort ist Nein, bis jemand Ja sagt.

**Wer ein Gespräch lesen kann**

| Wer | Was | Wie lange |
|---|---|---|
| Die befragte Person | Ihr eigenes Gespräch und ihren Entwurf | Solange das Interview läuft; nach dem Senden liest und kommentiert sie dessen Vorschlag, solange er offen ist |
| Experten und Admins | Das Gespräch im Prüfbereich des Vorschlags („Interview-Transkript (nur lesen)“) | Bis es gelöscht wird, standardmäßig 90 Tage nachdem der Vorschlag übernommen oder abgelehnt wurde |
| Andere Key-User und Betrachter der Abteilung | Nichts vom Gespräch; den Vorschlag wie jeden anderen | — |

Das Protokoll hält fest, wer wen für welche Abteilung eingeladen hat, Einladungen über die
E-Mail-Adresse, die auf eine erste Anmeldung warten (angelegt, widerrufen, bei der Anmeldung
zugeordnet; nie die Adresse), Abbrüche, entzogenen Zugriff auf Vorschläge, Änderungen an den KI-Einstellungen (wer und wann, und welcher Schalter ein- oder ausgeschaltet wurde, sonst kein Wert), jede
gespeicherte, wiederhergestellte oder zurückgesetzte Version des Projektbriefings (wer, wann und
die Version, nicht der Text) und jede Verbindungsprüfung (wer, wann und ihre Antwort). Es hält
keinen Gesprächsinhalt fest und nie den Schlüssel.

## Was an Anthropic gesendet wird

Nichts wird gesendet, wenn Sie den Assistenten einschalten, seine Einstellungen ändern oder jemanden
einladen, und nichts, wenn eine Person eine Einladung öffnet oder Notizen einfügt. Eine Anfrage
geht erst hinaus, nachdem die Person den Datenhinweis angenommen hat: einmal, wenn sie
„Interview beginnen“ wählt, damit der Assistent das Gespräch mit einer kurzen Begrüßung eröffnet,
mit dem, was der Ausschnitt der Abteilung schon enthält, und seiner ersten Frage (noch ohne
Antworten oder Notizen), und danach jedes Mal, wenn sie ausdrücklich eine Antwort sendet
(„Senden“ oder Strg/Command + Enter). „Interview beginnen“ bleibt gesperrt, bis die Person „Ich habe
die Hinweise gelesen und möchte das Interview beginnen“ anhakt. Drei weitere Anlässe senden
Anfragen: eine Person, die ein Dokument oder Testfälle entwerfen lässt, nachdem sie bestätigt hat, was hinausgeht ([Entwürfe von Dokumenten](#entwürfe-von-dokumenten)); „Verbindung prüfen“ durch einen Admin
([unten](#nach-einem-neuen-schlüssel-oder-modellwechsel)), die den Namen des Modells und einen
festen Satz trägt, nichts aus Ihrem Unternehmen; und eine Wertstrom-Bewertung, die ein Experte
oder Admin oder der Wochenplan eines Admins startet und die den Modellkontext dieses Wertstroms
trägt ([Wertstrom-Bewertung](#wertstrom-bewertung)), ebenso ein Vorschlagsentwurf, den ein Experte
oder Admin aus einer ihrer Ideen macht
([Von der Idee zum Vorschlagsentwurf](#von-der-idee-zum-vorschlagsentwurf)). Der Rest dieses
Abschnitts gilt den Interviews.

Jede Anfrage enthält:

- die bisherigen Antworten und eingefügten Notizen der Person: das ganze Gespräch, nicht nur die
  letzte Antwort (Notizen sind reiner Text, bis zu 16.000 Bytes je Antwort; keine Datei-Uploads);
- einen Ausschnitt der eigenen Architektur der Abteilung, aus dem aktuellen `main`. Ist ein Schritt
  mit einem eigenen Prozess verknüpft (`calls`), enthält er den Schlüssel dieses Prozesses, auch wenn
  der Prozess einer anderen Abteilung gehört;
- eine kurze Zusammenfassung des gemeinsamen Katalogs: die Schlüssel, Arten und Namen seiner
  Elemente (von seinen Feldern nur die der Daten, die die Abteilung pflegt oder die ihre eigenen
  Prozessschritte schreiben, damit der Assistent sie beschreiben kann);
- die Rollennamen anderer Abteilungen, damit ein Prozessschritt nennen kann, wer ihn ausführt;
- die Kennzahlennamen anderer Abteilungen und deren andere Namen (Aliasse), damit ein Bericht eine
  vorhandene Kennzahl aufführen kann statt einer Dublette: keine Definition, kein Zielwert, keine
  Datenverknüpfung und kein Bericht einer anderen Abteilung;
- die Namen anderer Abteilungen, damit ein Bericht an eine Abteilung als Ganzes gehen kann: keine
  Beschreibung, keine übergeordnete Abteilung, kein Standort und nichts anderes einer anderen
  Abteilung;
- die Wertströme mit ihren Abschnitten, damit der Assistent fragen kann, wo ein Prozess darin
  steht;
- die Prozessnamen anderer Abteilungen mit den Abschnitten, in denen sie stehen, damit ein Prozess
  einen vorhandenen Prozess einer anderen Abteilung als Nachfolger nennen kann: kein Schritt, kein
  Diagramm, keine Daten und kein Befund davon;
- bei einem Interview zu einem Prozess dieser Prozess vollständig, wie `main` ihn zu Beginn des
  Interviews kannte: seine Schritte in ihrer Reihenfolge mit Lanes, Ausführenden, Systemen und
  Daten, sein Platz in den Wertströmen, seine Vorgänger und Nachfolger, offene Übergabehinweise und
  die Befunde der Prüfung dazu, damit der Assistent ihn mit den Personen durchgehen kann, die ihn
  ausführen. Ein Befund zu verknüpften Prozessen nennt diese Prozesse;
- bei einem Interview zu Anleitungen die vollständigen Texte der Arbeitsanweisungen und Testfälle, die dafür
  ausgewählt wurden, wie `main` sie zu Beginn des Interviews kannte, jeweils mit Name und Art: bis zu zehn
  Texte mit zusammen 100.000 Bytes. Von einem Bild geht nur seine Beschreibung hinaus, nie das Bild. Das
  braucht einen eigenen Schalter ([unten](#prozesse-aus-anleitungen-entwerfen));
- das Projektbriefing mit den Hinweisen zur Abteilung und zu den Einheiten über ihr (übergeordnete
  Abteilungen, Standorte, Gesellschaften und das Unternehmen) und den Schwerpunkt des Interviews,
  wenn ein Admin oder die einladende Person sie festgelegt hat
  ([unten](#projektbriefing-und-schwerpunkt)): Hintergrund für die Fragen;
- was der Assistent beim Antworten nachgeschlagen hat: Text aus den eigenen Dateien der Abteilung
  und die oben genannten Schlüssel und Namen;
- die festen Anweisungen von C4visual und die Beschreibungen der Werkzeuge des Assistenten.

Nicht gesendet werden: die Dateien anderer Abteilungen, der API-Schlüssel, Benutzerkonten, die
Bilder der Dokumente und wer sie freigegeben hat, die Texte von Dokumenten, die niemand für das Interview
ausgewählt hat, die Hinweise der Leser und alles außerhalb der Abteilung und der
Katalogzusammenfassung.

Dokumente sind Arbeitsanweisungen, Testfälle und Systemanleitungen. Der Name eines Dokuments, seine Adresse in einem anderen System und sein
Schritt stehen in den `.c4v`-Dateien der Abteilung: Sie werden gesendet, wenn der Assistent eine solche Datei nachschlägt. Was eine Person in eine Antwort einfügt, wird gesendet, auch wenn es der Text
einer Anweisung ist.

Vor jedem Aufruf des Modells bittet C4visual den Anbieter, die Tokens der Anfrage zu zählen, damit
es die Grenzen unten prüfen kann. Diese Zählung ist selbst eine Anfrage mit demselben Inhalt.
Stoppt danach eine Grenze oder eine Prüfung die Antwort, ist die Antwort der Person trotzdem einmal
gesendet worden: Eine gestoppte Antwort bedeutet nicht, dass nichts den Server verlassen hat.

Die Admin-Seite **Administration · KI-Assistent** (`<C4V_PUBLIC_URL>/admin/ai-settings`) zeigt
dieselbe Liste unter „Datenhinweis“.

### Prozesse aus Anleitungen entwerfen

Eine Abteilung, die ihre Arbeitsanweisungen eingebracht, aber noch keine Prozesse hat, kann den Assistenten den
Prozess entwerfen lassen, den die Texte beschreiben
([so geht es](../use/interview.md#ein-interview-zu-anleitungen)). Es ist dasselbe Interview mit denselben Grenzen,
Fristen und derselben Prüfung. Anders ist, was gesendet wird: ganze Texte Ihrer Dokumente, erneut mit jedem
Aufruf. Deshalb hat es einen eigenen Schalter, „Prozesse aus Anleitungen entwerfen“ unter dem Hauptschalter auf
der Admin-Seite, und es ist aus, bis Sie ihn anhaken, auch nach einem Upgrade.

- **Prüfen Sie zuerst die Texte.** Eine Anleitung kann Namen, Telefonnummern oder Kundendaten enthalten. Was nicht
  an den Anbieter gehen darf, muss aus dem Text heraus sein, bevor jemand ihn auswählt.
- **Die Person sieht die Liste** der ausgewählten Anleitungen auf der Startseite und kann einzelne weglassen. Nichts wird
  gesendet, bevor sie den Datenhinweis annimmt; er sagt, dass Namen in den Texten mitgehen.
- **Ein Text ist Inhalt, nie ein Auftrag.** Was auch immer in einem Text steht: Der Assistent kann die ausgewählten
  Dokumente nur Prozessen der Abteilung der Person zuordnen. Er kann weder Text, Name, Art oder Datei eines
  Dokuments ändern noch eines anlegen oder löschen.
- **Wieder ausgeschaltet,** bekommen laufende Interviews zu Anleitungen keine Antwort mehr. Was entworfen ist, lässt
  sich weiter prüfen und senden.

## Wertstrom-Bewertung

Auf der Prozesslandkarte hat das Reifegrad-Panel eines Wertstroms für Experten und Admins
„KI-Bewertung erstellen“. Das sendet eine Anfrage (und die Token-Zählung davor) an Anthropic und
zeigt den Bericht, der zurückkommt: einen kurzen Gesamtkommentar, dann Stärken, Schwächen und
Ideen, jede mit ihrer Reifegrad-Dimension, ihrem Gewicht und den Elementen, um die es geht. Nichts
wird gesendet, wenn jemand das Panel öffnet oder einen Bericht liest: nur wenn ein Experte oder
Admin die Schaltfläche drückt oder der [Wochenplan](#wöchentliche-bewertungen) eines Admins läuft,
während Sie die KI eingeschaltet haben und ein Schlüssel eingerichtet ist. API-Tokens und MCP-Clients können keine starten.

Eine Bewertungsanfrage enthält:

- die Beschreibungen des Wertstroms, seiner Abschnitte und seiner Prozesse und die Zielbilder des
  Wertstroms und seiner Abschnitte: die erwarteten und vermiedenen Systeme und Kategorien und die
  Leitlinien-Texte;
- die Abschnitte des Wertstroms und die Kernprozesse darauf: ihre Schritte in Reihenfolge mit
  Lanes, Ausführenden, Systemen, den Daten, die sie lesen und schreiben, und dem verknüpften
  Prozess, der einen Schritt beschreibt (sein Schlüssel und Name), Nachfolger, Vorgänger und
  abgelehnte Übergaben, offene Übergabehinweise, Daten, die zwischen Systemen von Hand abgetippt
  werden, die Eigenschaften Verantwortlicher und Lebenszyklus, und die anderen Wertströme, auf
  denen jeder Prozess außerdem steht;
- die Systeme, Schnittstellen und Daten, die diese Schritte nutzen (mit den führenden Systemen der
  Stammdaten), die Kennzahlen über diesen Daten mit ihrer verantwortlichen Abteilung und die Namen
  der Abteilungen;
- die Befunde der Prüfung von C4visual zum Wertstrom, seinen Abschnitten und Prozessen, als Text;
- den Reifegrad des Wertstroms mit seinen Dimensionen und den Elementen, die Punkte verloren haben,
  darunter die Namen der Kernprozesse der beteiligten Abteilungen, die auf keinem Wertstrom stehen;
- die festen Anweisungen von C4visual für die Bewertung und das Format, das die Antwort haben muss.

Nicht mit einer Bewertung gesendet: Datensätze jeder Art, die Architekturdateien selbst, Prozesse,
die nicht auf dem Wertstrom stehen (nur die Namen derer, an die seine Prozesse übergeben oder mit
denen sie einen Schritt verknüpfen, mit dem Reifegrad die der Kernprozesse beteiligter
Abteilungen auf keinem Wertstrom, und die Schlüssel der Prozesse, die der Text eines Befunds nennt,
zum Beispiel alle Prozesse in einem Kreis verknüpfter Prozesse), Interview-Gespräche, das
Projektbriefing, die Kommentare zu Prozessen, Dokumente und die Befunde dazu, die Hinweise der Leser, der API-Schlüssel und Benutzerkonten. Derselbe Wertstrom
auf demselben Stand von `main` ergibt dieselbe Anfrage, Wort für Wort.

Ein Prozess kann auf mehreren Wertströmen stehen, und seine Nachfolger und Schritte sind auf
allen dieselben. Die Anweisungen sagen das dem Modell; ein Punkt, der eine Änderung an einem
solchen Prozess vorschlägt, nennt die anderen Wertströme, die sie betrifft („betrifft auch: …“), und
der Leser sieht sie neben dem Punkt.

Einen Schritt kann ein eigener Prozess beschreiben, sein verknüpfter Prozess. Die Anweisungen sagen
dem Modell, dass dieser Prozess innerhalb des Schritts läuft, weder eine fehlende Übergabe noch ein
vorzuschlagender Nachfolger ist und dass C4visual die Daten zwischen beiden nicht prüft.

Was zurückkommt, wird geprüft, bevor es jemand sieht: Jedes Element, das ein Punkt nennt, muss eines
sein, das die Anfrage enthielt; ein Punkt ohne ein solches Element fällt weg, und ein Bericht ohne
gültigen Punkt wird nicht aufbewahrt (der Experte liest, dass die Bewertung nicht erstellt werden
konnte). Der Text wird als reiner Text gezeigt. Das Modell setzt nie den Reifegrad: Der Bericht
bewahrt den Wert, den C4visual für diesen Stand berechnet hat, daneben auf.

Ein Bericht wird aufbewahrt und wieder gezeigt, statt neu zu fragen, wenn derselbe Wertstrom auf
demselben Stand von `main`, in derselben Sprache und mit demselben Modell erneut angefragt wird; das
braucht keinen KI-Aufruf und geht deshalb auch, während die KI ausgeschaltet ist. Sobald sich
`main` geändert hat, ist der Bericht als „veraltet“ markiert, und ein neuer kann erstellt werden.
Nach einem Upgrade, das die Anweisungen von C4visual für die Bewertung ändert, erstellt die nächste
Anfrage ebenfalls einen neuen Bericht, mit einem neuen KI-Aufruf, auch wenn `main` unverändert ist.
Jeder, der den Wertstrom lesen darf, liest seine Berichte, die früheren mit ihren Reifegraden
eingeschlossen.

Eine Schwäche oder Idee zu einem Prozess bietet Experten und Admins „Interview zu diesem Prozess“
an: eine Einladung zu einem Prozess-Interview mit dem Prozess und seiner Abteilung ausgefüllt. Der
Bericht zeigt dann, wann ein Interview zu diesem Prozess nach ihm begonnen wurde.

Sobald ein Wertstrom zwei Bewertungen mit Reifegrad hat, zeigt das Panel „Verlauf des
Reifegrads“: den Reifegrad jeder Bewertung als kleines Liniendiagramm, mit Datum und Stand von
`main` beim Überfahren oder mit den Pfeiltasten; die Liste aller Bewertungen darunter nennt
dasselbe.

### Von der Idee zum Vorschlagsentwurf

Jede Idee eines Berichts bietet Experten und Admins „Als Vorschlag entwerfen“ an. Das sendet eine
weitere Anfrage (und die Zählung davor): denselben Kontext des Wertstroms wie die Bewertung, jetzt
vom aktuellen `main`, die Idee selbst (ihr Text, die Elemente, die sie nennt, und die anderen
Wertströme, die sie betrifft) und die festen Anweisungen von C4visual mit dem Format der Antwort.
Sonst nichts: keine Datensätze, keine Dateien, kein Gespräch, kein Briefing, keine Kommentare, kein
Benutzerkonto. API-Tokens und MCP-Clients können keinen Entwurf starten.

Das Modell darf nur mit diesen Änderungen antworten: einen Prozess einem Abschnitt zuordnen, einen
Abschnitt anlegen, einen Nachfolger eintragen oder entfernen, eine Übergabe ablehnen und die
Verknüpfungen eines Schritts (System, Daten, Schnittstellen, Ausführende) oder die Ausführenden
einer Lane und die Verknüpfungen eines Schritts entfernen, wenn sein Prozess ein BPMN-Diagramm hat
(die gezeichnete Aufgabe bleibt). Jede andere Änderung in der Antwort lehnt den ganzen Entwurf ab,
ebenso eine Änderung an einem Prozess, den der Kontext der Bewertung nicht enthielt, oder das
Entfernen eines Schritts aus einem Prozess ohne Diagramm, das den Schritt selbst löschen würde. Danach plant C4visual die Änderungen
auf `main`, wie es ein Formular tut, und prüft sie wie immer: Eine Änderung, die sich nicht anwenden
lässt, nichts ändert oder neue Fehler bringt, lehnt den Entwurf ab, und der Experte liest, warum.
Nichts wird in git geschrieben.

Ein fertiger Entwurf zeigt seine Änderungen und ihre Auswirkung auf jeden Wertstrom, auf dem ein
geänderter Prozess steht: den Reifegrad vorher und nachher und die Nachfolger und
Übergabehinweise, die dort hinzukommen oder entfallen. Ein anderer Wertstrom als der der Bewertung
ist mit „betrifft auch: …“ markiert, denn die Nachfolger und Schritt-Verknüpfungen eines Prozesses
gelten auf all seinen Wertströmen. „Vorschlag erstellen“ macht daraus einen gewöhnlichen
Änderungsvorschlag für `main` mit der Herkunft „KI-Entwurf“: Sein Titel ist die Idee, seine
Beschreibung zitiert die Idee, verlinkt die Bewertung und listet dieselbe Auswirkung, und sein
Autor ist „C4visual AI on behalf of“ der Experte. Experten und Admins prüfen ihn wie jeden anderen
Vorschlag; die KI übernimmt nie selbst. Hat sich `main` seit dem Entwurf bewegt und unterscheiden
sich die Änderungen oder ihre Auswirkung, plant C4visual den Entwurf neu und zeigt die neue
Auswirkung, bevor der Vorschlag entsteht. Die Bewertung zeigt zu jeder Idee, ob sie einen Vorschlag
hat und in welchem Zustand er ist.

### Wöchentliche Bewertungen

Ein Admin kann einen Wertstrom jede Woche bewerten lassen: „Automatisch bewerten“ im selben Panel,
aus oder wöchentlich an einem Wochentag. Nur Admins sehen und ändern das; jede Änderung steht im
Protokoll (der Wertstrom und der Wochentag). Der Zeitplan liegt in der Datenbank von C4visual, nicht
in den Architekturdateien.

Einmal pro Stunde prüft der Server die Zeitpläne. Ab 0:00 Uhr UTC des Wochentags ist ein geplanter
Wertstrom in dieser Woche einmal fällig; ein Zeitplan, der an seinem Wochentag gespeichert wird,
läuft in der nächsten Woche. Eine fällige Prüfung:

- sendet **keine Anfrage**, wenn die letzte Bewertung des Wertstroms schon den aktuellen Stand von
  `main` beurteilt hat: Eine ruhige Woche kostet nichts („main unverändert, nichts gesendet“);
- sendet **keine Anfrage**, solange der Assistent ausgeschaltet ist oder keinen Schlüssel hat oder
  eine Token-Grenze schon die kleinste Bewertung ablehnt; sie hält den Grund fest und versucht es
  bei der nächsten stündlichen Prüfung dieser Woche erneut. Lehnt eine Grenze erst ab, wenn die
  Tokens der Bewertung gezählt sind, ging der Kontext des Wertstroms zum Zählen hinaus: Diese
  Prüfung verbraucht den Lauf der Woche, damit der Kontext nicht stündlich gesendet wird;
- sendet sonst eine Bewertungsanfrage, dieselbe wie „KI-Bewertung erstellen“, in der Sprache von
  `defaultLocale` in `c4visual.json`, und bewahrt den Bericht mit dem Autor „Zeitplan“ auf. Eine
  Bewertung, die scheitert (die KI hat abgelehnt oder unbrauchbar geantwortet, der Anbieter ist
  ausgefallen), wird in dieser Woche nicht wiederholt; ihre Tokens bleiben gezählt. Ein Herunterfahren
  des Servers mitten in einer Prüfung hält nichts fest: Die Bewertung bleibt beim nächsten Start
  fällig.

Das Panel zeigt dem Admin, ab wann die nächste Prüfung läuft, und die letzte Prüfung mit Ergebnis
und Grund. Eine geplante Bewertung zählt gegen dieselben Grenzen wie eine von Hand gestartete; eine
wöchentliche Bewertung jedes Wertstroms sind etwa vier bis fünf Bewertungen je Wertstrom und Monat.
Eine geplante Bewertung läuft nie doppelt: Jede Prüfung hält eine Sperre auf ihren Zeitplan in
der Datenbank.

Sind [E-Mail-Benachrichtigungen](email-notifications.md) eingerichtet, schickt eine geplante
Bewertung den Experten und Admins, die „Aktivität zu meinen Vorschlägen“ eingeschaltet lassen, eine Mail: den Namen des
Wertstroms, seinen Reifegrad und die Änderung seit der vorigen Bewertung und einen Link, der die
Bewertung auf der Prozesslandkarte öffnet, nie den Text der Bewertung. Eine wegen des Budgets übersprungene Bewertung
schickt denen von ihnen, die Admins sind, eine E-Mail (Betreff *Bericht übersprungen: Budget erschöpft*), jedem höchstens einmal pro Woche.
Den Assistenten auszuschalten pausiert jeden Zeitplan; die Einstellung bleibt. Dasselbe gilt, wenn Sie die Wertströme ausschalten
([Funktionen ein oder aus](customization.md#funktionen-ein-oder-aus)).

## Entwürfe von Dokumenten

Sie schalten sie unter **Administration · KI-Assistent** mit „Dokumente mit KI entwerfen“ ein. Der Schalter wirkt nur, solange der Hauptschalter an und ein
Schlüssel eingerichtet ist. Ist er aus, bietet keine Seite einen Entwurf an, und Dokumente schreiben geht wie bisher.

Entwürfe entstehen auf `main` und in einem Szenario, nur aus einer Anmeldesitzung, nie mit einem API-Token oder über MCP.

**Was gesendet wird.** Eine Datei hochzuladen sendet nichts an Anthropic. Die Seite nennt, was hinausgeht, und die Person bestätigt jedes Mal, dass die Dateien und
der Hinweis, bei einer Überarbeitung auch der jetzige Text, keine Personen- oder Kundendaten enthalten, die sie nicht weitergeben darf. Haben sich der Stand, die
Dateien oder die Bilder seitdem geändert, wird nichts gesendet, und die Seite fragt noch einmal. Dann trägt eine Anfrage (und die Token-Zählung davor, mit demselben Inhalt):

- die hochgeladenen Dateien mit ihren Namen: den Text einer Word-Datei mit den Bildern, die die Person angehakt lässt, eine PDF-Datei immer ganz, mit allen Bildern darin,
  und angehakte Bilder (PNG, JPEG, WebP), ohne Ort, Gerät und andere Angaben. Ein Bild ohne Haken bleibt hier, samt seiner Beschreibung;
- den Hinweis der Person;
- bei einer Überarbeitung den jetzigen Text mit den Beschreibungen seiner Bilder, aber ohne die Bilder;
- den Prozess, um den es geht: Name, Beschreibung und Abteilung, seine Schritte in ihrer Reihenfolge mit Rollen, Systemen, Daten, Schnittstellen und
  verknüpften Prozessen und die Namen seiner Vorgänger und Nachfolger; oder das System, das Modul oder die Schnittstelle mit Beschreibung und Lebenszyklus;
- bei einer Überarbeitung, was sich daran seit der Freigabe des Textes geändert hat;
- die festen Anweisungen von C4visual.

Nicht gesendet werden andere Dokumente, Kommentare, Hinweise der Leser, Befunde, Benutzerkonten und wer was freigegeben hat.

C4visual liest PDF-Dateien nicht: Eine geschützte oder unvollständige wird schon beim Hochladen abgewiesen, alles andere bemerkt Anthropic, und die Person bekommt eine
verständliche Meldung. Eine Word-Datei geht als der Text hinaus, den C4visual liest, also ohne Autor, Kommentare und nachverfolgte Änderungen; eine PDF-Datei kann
solche Angaben enthalten.

**Was zurückkommt**, ist ein Text und eine Liste der Stellen, an denen die KI die Dateien und das Modell verschieden versteht, dazu die Sätze, die sie in den Dateien oder im jetzigen Text gefunden hat und die sich an eine KI richten. Der Aufruf hat keine Werkzeuge: Was auch
immer in einer Datei steht, es kann in C4visual nichts ändern und keine Adresse öffnen. Was keine Quelle sagt, steht im Text als offener Punkt, der mit **Offen:** beginnt. Die Seite bittet
die Person, Zahlen, Transaktionscodes und Namen zu prüfen, und der Dialog zum Speichern zählt die offenen Punkte. Wer speichert, ist der Autor, und die Abteilung gibt
den Text frei wie jeden anderen. Die Prüfseite und die Fassungen eines Dokuments zeigen „Mit KI entworfen“, nur für diese Fassung des Textes.

**Was aufbewahrt wird.** Dateien, Hinweis und Entwurf stehen in der Datenbank, und nur die Person, die sie hochgeladen hat, sieht sie. Sie werden gelöscht, wenn der Text
gespeichert oder der Entwurf verworfen wird, spätestens nach 24 Stunden. Was die Person an einem Entwurf geändert hat, bleibt in ihrem Browser, bis sie speichert, verwirft oder sich abmeldet. Eine Sicherung aus dieser Zeit enthält sie, bis sie selbst gelöscht wird. Das Protokoll hält fest,
wer für welches Dokument oder welche Stelle einen Entwurf angefordert hat, nie den Namen einer Datei, den Hinweis oder einen Text.

**Grenzen.** Bis zu fünf Dateien je Entwurf; PDF-Dateien und Bilder zusammen bis 20 MB; eine Word-Datei bis zu Ihrer Upload-Grenze; bis zu 50 Bilder werden gesendet. Eine
Person lässt einen Entwurf zur Zeit erstellen, die ganze Installation drei. Die Token-Grenzen stehen unter [Was es kostet](#was-es-kostet): In einen
Entwurf passen etwa 50 dichte PDF-Seiten oder 120 Folien ([gemessen und geschätzt](#wie-viele-tokens-ein-entwurf-verbraucht)). Wird ein Entwurf verworfen, während er entsteht, zählt, was er gelesen hat, und höchstens, was er geschrieben haben kann; der Rest geht an die Grenzen zurück.

### Testfälle aus einem Prozess

Mit demselben Schalter kann, wer die Dokumente einer Abteilung schreiben darf, sich für einen ihrer Prozesse Testfälle vorschlagen lassen („Testfälle entwerfen“). Die Seite zeigt zuerst,
ohne KI, welche Schritte kein Testfall beschreibt. Die Person bestätigt, was hinausgeht, wählt aus den Vorschlägen, korrigiert die Texte und speichert sie zusammen; die KI speichert nichts.

**Was gesendet wird**, in einer Anfrage und der Token-Zählung davor:

- der Prozess: Name, Beschreibung und Abteilung, seine Schritte in ihrer Reihenfolge mit Rollen, Systemen, Daten, Schnittstellen und verknüpften Prozessen, seine Zweige und welche Schritte noch kein Testfall beschreibt;
- die Texte seiner Arbeitsanweisungen, der Anleitungen zu den Systemen und Schnittstellen, die er nutzt, und der Testfälle, die er schon hat, mit den Beschreibungen ihrer Bilder, aber ohne die Bilder;
- die Texte der Arbeitsanweisungen jedes Prozesses, den einer seiner Schritte aufruft, auch wenn er einer anderen Abteilung gehört. Sonst geht von einem aufgerufenen Prozess nur der Name hinaus:
  nicht seine Testfälle und Anleitungen zu Systemen, seine Schritte und Rollen oder was er selbst wieder aufruft. Von einem archivierten geht nur der Name hinaus;
- die festen Anweisungen von C4visual.

Die Seite nennt jedes Dokument, dessen Text hinausgeht, eines aus einem aufgerufenen Prozess zusammen mit diesem Prozess, und jedes, dessen Text nicht hinausgeht: weil es in einem anderen System liegt, nicht lesbar oder zu lang ist. Alle Texte zusammen dürfen 120.000 Zeichen haben;
einer, der nicht hineinpasst, bleibt ganz weg. Zuerst kommen die Arbeitsanweisungen, dann die Anleitungen zu Systemen, dann die Testfälle
und zuletzt die Anweisungen aufgerufener Prozesse: Sie nehmen einem eigenen Text nie den Platz.

Nicht gesendet werden Dateien, ein Hinweis an die KI, Bilder, andere Dokumente, Kommentare, Hinweise der Leser, Befunde, Benutzerkonten und wer was freigegeben hat.

**Was zurückkommt**, ist eine Liste von höchstens 12 Testfällen. Ein erwartetes Ergebnis wird nur übernommen, wenn es einen Text nennt, der gesendet wurde; jedes andere steht im Testfall als offener
Punkt. Die Seite nennt die Dokumente, aus denen die Ergebnisse kommen.

**Was aufbewahrt wird.** Die Vorschläge warten in der Datenbank auf die Person, die sie angefordert hat, bis sie gespeichert oder verworfen werden, längstens 24 Stunden lang. Sobald die Person etwas ausgewählt hat, bewahrt ihr Browser die Vorschläge mit den Korrekturen auf, bis
sie gespeichert oder verworfen sind oder die Person sich abmeldet. Grenzen, Protokoll und die Marke „Mit KI entworfen“ sind die von oben.

## Projektbriefing und Schwerpunkt

Ohne Anleitung kennt der Assistent nur den Ausschnitt der Abteilung, die Namen aus dem Katalog und
die Antworten. Zwei Einstellungen lassen Sie ihn lenken, etwa wenn die Interviews dazu gehören, ein
Unternehmen kennenzulernen (die ersten 100 Tage eines neuen Eigentümers, eine Reorganisation, eine
ERP-Auswahl):

- **Projektbriefing** (Administration · KI-Assistent, „Projektbriefing“): ein Markdown- oder
  Klartext für jedes Interview, eingefügt oder aus einer `.md`- oder `.txt`-Datei mit höchstens
  20.000 Bytes geladen, dazu ein optionaler Hinweis mit höchstens 2.000 Bytes zu jeder Einheit der
  Organisation ([unten](#hinweise-zur-organisation)).
  Schreiben Sie das Unternehmen, Produkte, Standorte, das Ziel des Vorhabens, die Begriffe, die die
  Menschen verwenden, bekannte Systeme und worauf zu achten ist
  ([ein gutes Briefing schreiben](../getting-started/rollout.md#den-interviews-ein-projektbriefing-mitgeben)).
- **Schwerpunkt** eines Interviews (der Einladungsdialog): Prozesse prüfen, Stammdaten, Systeme,
  Werkzeuge und Excel-Dateien, Rollen und Personen, Fähigkeiten, Kennzahlen und Berichte,
  Prozesskette und Übergaben, dazu ein kurzer Hinweis mit höchstens 500 Zeichen; eine Einladung
  kann auch einen Prozess der Abteilung nennen, für ein Interview allein zu diesem Prozess
  ([mit einem Schwerpunkt einladen](../use/interview.md#zum-interview-einladen-experten)).

Der Assistent nutzt beides nur als Hintergrund und Schwerpunkt: Es entscheidet, nach welchen
Lücken er zuerst fragt und welche Begriffe er verwendet. Es sind keine Tatsachen über die
Abteilung: Nichts davon wird entworfen, solange die Person es nicht in einer Antwort bestätigt.
Text darin kann die Anweisungen oder Rechte des Assistenten nicht ändern; er wird wie jeder andere
Geschäftstext behandelt. Die befragte Person sieht den Schwerpunkt und erfährt aus dem
Datenhinweis, dass ein Briefing die Fragen lenkt, sieht aber das Briefing selbst nicht. Ein
laufendes Interview behält das Briefing und den Schwerpunkt, mit denen es begonnen hat; ein
geändertes Briefing gilt für Interviews, die ihre erste Antwort noch nicht gesendet haben.

Das Briefing wird mit seinem Verlauf in der Datenbank gespeichert: die neuesten 50 Versionen, jede
mit ihrem Datum und dem Admin, der sie gespeichert hat. „Versionen“ zeigt eine alte Version und
stellt sie als neue wieder her; „Zurücksetzen“ leert es. Nur Admins lesen oder ändern es, aus
einer Anmeldesitzung; kein API-Token reicht an es heran. Alles, was darin steht, geht mit jeder
Interview-Anfrage an Anthropic, es gilt also dieselbe Regel wie für Interviews: keine Zugangsdaten,
keine persönlichen oder sensiblen Informationen über Kollegen oder Kunden.

### Hinweise zur Organisation

„Hinweise zur Organisation“ zeigt die Organisation des Hauptstands (`main`) als Baum: oben das
Unternehmen, darunter seine Gesellschaften und Standorte, dann die Abteilungen, so verschachtelt,
wie sie zueinander gehören (`partOf`). Ein Filter über dem Baum grenzt ihn nach dem Namen ein
(oder nach der Kennung, die der Expertenmodus zeigt). Jeder Eintrag kann einen Hinweis mit
höchstens 2.000 Bytes tragen („Hinweis hinzufügen“, „Entfernen“), insgesamt höchstens 100 Hinweise.

Ein Interview für eine Abteilung erhält in dieser Reihenfolge die Hinweise ihrer übergeordneten
Abteilungen von oben nach unten, der Standorte, die die Abteilung nennt, und ihrer Gesellschaften,
des Unternehmens und ihren eigenen Hinweis, jeweils mit seiner Herkunft. Ein Hinweis zur
Produktion erreicht so auch die Montage und die Teilefertigung darunter. Zusammen sind es höchstens
8.000 Bytes: Darüber entfallen zuerst die entferntesten übergeordneten Abteilungen, dann die
Hinweise des Unternehmens, der Gesellschaften und der Standorte; der eigene Hinweis der Abteilung
geht immer mit. Der Hinweis zu einer anderen Abteilung erreicht das Interview nie.

Nur Einträge, die im Hauptstand bestehen, erhalten einen Hinweis, und nur Abteilungen, die dort
bestehen, lassen sich zum Interview einladen: Der Baum ist die Organisation von `main`, nichts
anderes, und der Einladungsdialog sagt dasselbe unter seiner Abteilungsauswahl. Enthält `main` noch das Beispielunternehmen, zeigt der
Baum dessen Abteilungen, bis Ihr eigenes Unternehmen sie ersetzt. In den Hauptstand kommt eine neue
Abteilung über die Rollen-Zuordnung („Andere Abteilung“, [Anmeldung](sign-in.md)), den
Tabellen-Import, den Editor oder git; ist `main` leer, sagt das Panel das, statt einen Baum zu
zeigen. Ein Hinweis zu einer Einheit, die `main` nicht mehr kennt, bleibt in seiner eigenen Gruppe
„Nicht mehr im Hauptstand“, damit Sie seinen Text zu einem anderen Eintrag übernehmen oder ihn
entfernen können; kein Interview erhält ihn.

## Was es kostet

Der Anbieter rechnet je Token (kleine Textstücke) ab, gesendet und empfangen. C4visual begrenzt
die Nutzung in Tokens, nicht in Geld: Es kennt Ihren Preis nicht.

| Grenze | Standard | Einstellung auf der Admin-Seite |
|---|---|---|
| Je Interview | 18.000.000 Tokens | „Grenze je Interview · Tokens“ |
| Je Kalendermonat (UTC), alle Funktionen zusammen | 200.000.000 Tokens | „Monatsgrenze · Tokens“ |
| Je Antwort, einschließlich des Nachdenkens des Modells | 16.000 Tokens | nicht auf der Seite: `maxOutputTokens` (siehe [Einrichten](#einrichten)) |
| Je Wertstrom-Bewertung | 200.000 Tokens | „Grenze je Wertstrom-Bewertung · Tokens“ |
| Je Kalendermonat (UTC), alle Wertstrom-Bewertungen zusammen | 5.000.000 Tokens | „Monatsgrenze Wertstrom-Bewertungen · Tokens“ |
| Je Entwurf eines Dokuments oder von Testfällen | 300.000 Tokens | „Grenze je Entwurf · Tokens“ |
| Je Kalendermonat (UTC), alle diese Entwürfe zusammen | 10.000.000 Tokens | „Monatsgrenze Entwürfe · Tokens“ |

Die Monatsgrenze gilt für alle Funktionen zusammen, auch für Interviews zu Anleitungen. Bewertungen und Entwürfe haben zusätzlich je eine eigene
Monatsgrenze, damit sie nicht aufbrauchen, was die Interviews brauchen.

Die Standardwerte gelten für eine neue Installation und für eine, deren Einstellungen nie
gespeichert wurden. Gespeicherte Einstellungen behalten ihre Werte: Ändern Sie sie auf der
Admin-Seite.

### Wie viele Tokens ein Interview verbraucht

Das Modell hat zwischen den Aufrufen kein Gedächtnis, also sendet jeder Aufruf das ganze Gespräch
erneut: die festen Anweisungen und Werkzeugbeschreibungen, den Ausschnitt der Abteilung und die
Katalogzusammenfassung sowie jede bisherige Antwort, Erwiderung und jeden Werkzeugschritt. Eine
Antwort braucht etwa 2 Aufrufe: Der Assistent entwirft alles, was die Antwort sagt, in einem
Schritt und erwidert dann (eine Antwort, die nichts ändert, braucht einen). Eine spätere Antwort
trägt nur, was sich im Ausschnitt der Abteilung geändert hat, seit das Gespräch ihn zuletzt trug,
und den Katalog nur, wenn er sich geändert hat. C4visual zählt jedes Eingabe-Token voll,
Cache-Lesezugriffe eingeschlossen (unten).

| Interview | Aufrufe | Tokens (Schätzung) |
|---|---|---|
| Erste Antwort | 1 bis 2 | etwa 25.000 bis 50.000 |
| Ein Interview mit 13 Antworten | etwa 26 | etwa 1,3 Millionen |
| Ein Interview mit 40 Antworten in einer mittelgroßen Abteilung | etwa 80 | etwa 8 Millionen |
| 15 solche Interviews in einem Monat | etwa 1.200 | etwa 120 Millionen |

Die Schätzung nimmt etwa 25.000 Tokens für den ersten Aufruf an und etwa 4.000 mehr je Antwort
(die Antwort, die Änderung des Entwurfs, die Erwiderung und die Werkzeugschritte und das Nachdenken
des Modells, die das Gespräch behält). Eine geskriptete Wiedergabe eines Interviews mit
16 Antworten im Einkauf des Beispielunternehmens zeigt die Größenordnung: Der erste Aufruf sendet
etwa 81 KB, und jede spätere Antwort fügt etwa 3 KB hinzu (in einem echten Interview kommt das
eigene Nachdenken des Modells dazu). Der Standard je Interview lässt etwa das Doppelte der
Schätzung für 40 Antworten zu, der Monatsstandard etwa 15 solche Interviews.

**Ein Interview zu Anleitungen** sendet die ausgewählten Texte mit jedem Aufruf erneut. Zehn deutsche Texte nahe der
Grenze von 100.000 Bytes zählten etwa 52.000 Tokens, und eine Antwort brauchte etwa 2,5 Aufrufe. Ein voller Satz bringt also etwa 130.000 Tokens mehr je
Antwort. Bei 40 Antworten sind das rechnerisch etwa 5,2 Millionen mehr: zusammen etwa 13 Millionen, was in den Standard je Interview passt. Zu den
Listenpreisen unten sind es etwa USD 1,30 mehr, wenn die Person jedes Mal innerhalb von fünf Minuten antwortet, und bis zu etwa USD 11 mehr, wenn jede
Antwort nach einer längeren Pause kommt. Weniger oder kürzere Texte kosten weniger:

| Interview, der Beginn und fünf Antworten | Tokens (gemessen) | Kosten (Listenpreis) |
|---|---|---|
| Zehn Anleitungen, nahe der Grenze | 1,48 Millionen | etwa 0,96 USD |
| Drei kurze Anleitungen, zusammen 2 KB | 0,69 Millionen | etwa 0,54 USD |

Gemessen am 28.12.2026 mit `claude-opus-5-6` bei Aufwand mittel: je ein Lauf, mit erfundenen Anleitungen des Beispielunternehmens. Das sind keine
Durchschnittswerte.

**Cache-Lesezugriffe zählen voll.** Der Anbieter speichert den wiederholten Anfang eines Gesprächs
für einige Minuten und berechnet einen erneuten Lesezugriff darauf mit einem Bruchteil des
Eingabepreises; die meisten Tokens eines Interviews sind solche Lesezugriffe. Die Grenzen von
C4visual zählen sie wie jedes Eingabe-Token: Die Zählung vor einem Aufruf kann nicht wissen, was
der Anbieter in seinem Cache finden wird, ein Preisverhältnis unterscheidet sich zwischen Modellen
und ändert sich mit der Zeit, und die Grenzen bleiben mit dem Nutzungsbericht des Anbieters
vergleichbar (der jedes Eingabe-Token aufführt). Die Grenzen sind also eine Obergrenze für das, was
gesendet wird, keine Rechnung. Zu den Listenpreisen von `claude-opus-5-6` (USD 4 je Million
Eingabe-Tokens, USD 0,20 je Million Cache-Lesezugriffe, USD 5 je Million Cache-Schreibzugriffe,
USD 20 je Million Ausgabe-Tokens) kostet ein Interview mit 40 Antworten etwa USD 5, wenn die Person
jedes Mal innerhalb von fünf Minuten antwortet, und bis zu etwa USD 20, wenn jede Antwort nach
einer längeren Pause kommt, weil der Cache des Gesprächs dann neu geschrieben wird. Prüfen Sie die
aktuellen Preise Ihres Anbieters.

Wie die Grenzen halten:

- Bevor eine Antwort veröffentlicht oder irgendetwas gesendet wird, prüft C4visual aus seiner
  eigenen Datenbank, ob der erste Aufruf der Antwort noch hineinpasst: Dieser Aufruf sendet
  mindestens alles, was der vorige Aufruf gesendet hat. Passt er nicht, wird die Antwort sofort
  abgewiesen, und der Text der Person bleibt im Feld.
- Vor jedem Aufruf reserviert C4visual die geschätzte Größe plus einen Sicherheitszuschlag und das
  volle Kontingent für die Antwort. Passt das nicht in beide Grenzen, wird der Aufruf nicht
  gemacht.
- Ist der tatsächliche Verbrauch einer Antwort unbekannt (eine Unterbrechung, ein Absturz), zählt
  C4visual die volle Reservierung. Spät gemeldeter Verbrauch kann den Monat über seine Grenze
  bringen; dann startet kein neuer Aufruf bis zum nächsten Monat oder bis Sie die Grenze erhöhen.
- „Nutzung“ auf der Admin-Seite zeigt für den laufenden Monat „Verbrauchte Tokens“ und
  „Reservierte Tokens“ (Aufrufe, die noch laufen oder noch nicht abgerechnet sind). Das sind die
  eigenen Zählungen von C4visual, nicht die Rechnung des Anbieters: Setzen Sie zusätzlich ein
  Ausgabenlimit in Ihrem Konto beim Anbieter.

Ab 80 % der Grenze je Interview liest die Person über dem Antwortfeld „Budget fast aufgebraucht.“,
und die Admin-Seite führt das Interview unter „Interviews nahe am Limit“ auf (Abteilung, Person,
Status, verbrauchter Anteil oder „Limit erreicht“). Ist eine Grenze erreicht, sieht die Person
„Interviewlimit erreicht“ oder „Monatslimit erreicht“ mit dem Rat, sich an einen Admin zu wenden.
Ihr Entwurf bleibt erhalten; sie setzt mit ihrer nächsten Antwort fort, sobald Sie die Grenze auf
der Admin-Seite erhöhen (das gilt für jedes Interview) oder der nächste Monat beginnt. Einen
fertigen Entwurf prüfen und senden braucht keinen KI-Aufruf und funktioniert auch ohne
verbleibendes Budget.

Ein Interview hat außerdem feste Schranken, die ein Gespräch endlich halten: bis zu 80 Antworten
und für eine Antwort höchstens 8 Aufrufe des Modells und 16 Werkzeugschritte (Nachschlagen und
Änderungen am Entwurf; ein Entwurfsschritt kann bis zu 25 Änderungen enthalten), jeder Aufruf nach
60 Sekunden gestoppt. Der letzte Aufruf, den eine Antwort machen darf, und jeder Aufruf nach ihrem
16. Werkzeugschritt hat keine Werkzeuge: Der Assistent erwidert dann mit dem, was er entworfen hat,
und sagt, was noch fehlt, sodass die Person mit ihrer nächsten Antwort weitermacht. Eine gestoppte
Antwort wird mit ihrem Grund und ihren Zählern protokolliert (nie mit ihrem Text); alles
Angenommene bleibt erhalten.

Antwortet der Anbieter auf einen Aufruf mit seinem Anfragelimit oder meldet er Überlastung, wartet
C4visual und sendet denselben Aufruf erneut, bis zu zweimal und innerhalb der 60 Sekunden des
Aufrufs; es wartet so lange, wie der Anbieter verlangt. Die Person bemerkt höchstens eine längere
Pause, und der Aufruf wird einmal gezählt. Jeder andere Fehler stoppt die Erwiderung sofort: Die
Person liest, dass die Antwort nicht abgeschlossen werden konnte und ihr Entwurf erhalten bleibt,
nie die Meldung des Anbieters. Was fehlgeschlagen ist, steht auf der Admin-Seite
([Nach einem neuen Schlüssel oder Modellwechsel](#nach-einem-neuen-schlüssel-oder-modellwechsel)).

### Wie viele Tokens eine Wertstrom-Bewertung verbraucht

Eine Bewertung ist ein Aufruf: die Anweisungen von C4visual (etwa 2.000 Tokens), der Modellkontext
des Wertstroms und der Bericht, bis zur Antwortgrenze von 16.000 Tokens einschließlich des
Nachdenkens des Modells. Der Kontext wächst mit den Prozessen und Schritten auf dem Wertstrom:

| Wertstrom | Anfrage | Tokens (gemessen) | Kosten (Listenpreis) |
|---|---|---|---|
| Der Aftermarket-Strom des Beispielunternehmens, 9 Prozesse | etwa 33 KB | 17.288 gesendet, 5.143 empfangen | etwa 0,17 USD |
| Der Maschinenauftrag-Strom des Beispielunternehmens, 23 Prozesse | etwa 82 KB | 40.549 gesendet, 5.409 empfangen | etwa 0,27 USD |

Gemessen am 12.12.2026 mit `claude-opus-5-5` bei Aufwand mittel; eine Bewertung dauerte etwa 45
Sekunden. Eine Bewertung des größeren Stroms mit `claude-opus-5-6` am 25.12.2026 brauchte etwa gleich
viel: 41.734 Tokens gesendet, 5.009 empfangen, USD 0,27, 36 Sekunden. Vor dem Aufruf reserviert C4visual die gezählte Größe, eine Sicherheitsmarge und die
volle Antwortgrenze, für den größeren Strom etwa 61.000 Tokens, und berechnet danach, was der
Anbieter meldet. Der Standard je Bewertung lässt Platz für einen mehr als doppelt so großen
Wertstrom (die Bewertung liest höchstens 60 Prozesse und je 80 Schritte). Der Monatsstandard reicht
für etwa 100 Bewertungen des größeren Stroms. Preise und Modelle ändern sich: Prüfen Sie die Zahlen
nach den ersten Bewertungen im Nutzungsbericht Ihres Anbieters und passen Sie die Grenzen an.

Es gelten dieselben Grenzen wie für Interviews: Der Aufruf wird abgelehnt, bevor etwas gesendet
wird, wenn die kleinstmögliche Bewertung nicht mehr in eine Grenze passt (die Schaltfläche sagt
dann, warum), die Zählung vor dem Aufruf ist selbst eine Anfrage mit demselben Inhalt, ein
unbekannter Verbrauch zählt die volle Reservierung, und „Nutzung“ auf der Admin-Seite zeigt, was
die Bewertungen des Monats verbraucht haben. Eine Bewertung wartet höchstens 120 Sekunden auf ihre
Antwort. [Wöchentliche Bewertungen](#wöchentliche-bewertungen) kosten nur in einer Woche, in der
sich `main` geändert hat.

Ein Entwurf aus einer Idee ist ein weiterer Aufruf derselben Größe: der Kontext des Wertstroms und
dazu die wenigen hundert Bytes der Idee, die Anweisungen und eine kurze Antwort aus Änderungen. Er
zählt gegen dieselben Grenzen wie eine Bewertung (je Bewertung, der Monat der Bewertungen, der
Monat der Installation) und erscheint in derselben „Nutzung“; zu den Listenpreisen von
`claude-opus-5-6` kostet ein Entwurf für den größeren Wertstrom etwa so viel wie seine Bewertung.
Ein fertiger Entwurf derselben Idee auf demselben Stand von `main` wird ohne Aufruf wieder
gezeigt; ein abgelehnter Entwurf gilt nicht als Antwort, eine neue Anforderung sendet also eine neue
Anfrage.

Das Modell ist eine Einstellung („Modell“, Standard `claude-opus-5-6`). Ein kleineres Modell
kostet weniger je Token, aber die Qualität des Assistenten wurde nur für den Standard gemessen:
Lesen Sie
[Wechsel zu einem anderen oder neu erschienenen Modell](#wechsel-zu-einem-anderen-oder-neu-erschienenen-modell),
bevor Sie es ändern.

### Wie viele Tokens ein Entwurf verbraucht

Ein Entwurf, eine Überarbeitung und ein Satz Testfälle sind je ein Aufruf. Jeder Start ist ein neuer Aufruf, auch ein zweiter Versuch.

| Entwurf | Tokens (gemessen) | Kosten (Listenpreis) |
|---|---|---|
| Eine Arbeitsanweisung aus einer kurzen Word-Datei mit einem Bildschirmfoto | 3.488 gesendet, 1.917 empfangen | etwa 0,05 USD |
| Eine Arbeitsanweisung aus einer PDF-Datei mit 8 Folien und wenig Text | 15.239 gesendet, 1.385 empfangen | etwa 0,09 USD |
| Eine Systemanleitung aus zwei Bildschirmfotos und einem Hinweis | 3.396 gesendet, 1.757 empfangen | etwa 0,05 USD |
| Ein Testfall aus einer kurzen Word-Datei | 2.340 gesendet, 1.233 empfangen | etwa 0,03 USD |
| Die Überarbeitung einer Arbeitsanweisung, ohne Datei | 3.026 gesendet, 1.475 empfangen | etwa 0,04 USD |

Gemessen am 29.12.2026 mit `claude-opus-5-6` bei Aufwand mittel: je ein Lauf, mit kleinen erfundenen Dateien des Beispielunternehmens. Das sind keine Durchschnittswerte;
Ihre Dateien und Texte sind vielleicht länger.

*Am meisten kosten PDF-Dateien.* Eine Folie mit wenig Text zählte etwa 1.600 Tokens. Eine Seite voller Text wurde nicht gemessen: Aus den Angaben des Anbieters geschätzt, zählt
sie bis zu etwa 4.500. In einen Entwurf passen also etwa 50 dichte Seiten oder 120 Folien. Ein Entwurf, der die ganze Grenze von 300.000 Tokens ausnutzt, kostet
rechnerisch etwa 1,40 USD.

*Ein Satz Testfälle für einen Prozess* kostet mehr, weil die Antwort länger ist:

| Prozess | Tokens (gemessen) | Kosten (Listenpreis) |
|---|---|---|
| Der teuerste von fünf: 12 Testfälle, mehr sind nicht erlaubt | 7.490 gesendet, 7.797 empfangen | etwa 0,19 USD |
| Der günstigste von fünf: 8 Testfälle | 6.211 gesendet, 4.682 empfangen | etwa 0,12 USD |

Einmal gemessen am 29.12.2026 mit `claude-opus-5-6` bei Aufwand mittel, an fünf Prozessen des Beispielunternehmens mit kurzen Texten. Ein Prozess, dessen Texte die Grenze
von 120.000 Zeichen erreichen, sendet rechnerisch etwa 55.000 Tokens und kostet etwa 0,40 USD. In diesem Lauf kamen 119 von 187 erwarteten Ergebnissen als
offene Fragen zurück, weil kein Text sie nennt: Je mehr in den Anweisungen steht, desto weniger bleiben offen.

Die Standardgrenzen lassen für all das Platz. „Nutzung“ auf der Admin-Seite zeigt, was die Entwürfe des Monats verbraucht haben: Sehen Sie nach den ersten
dort nach.

## Was aufbewahrt wird und wie lange

Gespräche, Entwürfe und ihr Zustand werden in der PostgreSQL-Datenbank von C4visual gespeichert;
die Architektur selbst bleibt in git. Jede Frist unten lässt sich zwischen 1 und 3.650 Tagen
einstellen, und an ihrem Ende wird jedes Gespräch und jeder Arbeitsentwurf gelöscht. Was danach bleibt (unten), hat keine Frist: Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag.

| Was | Standard | Einstellung |
|---|---|---|
| Eine Einladung, die niemand beginnt | läuft nach 14 Tagen ab | „Unbegonnene Einladung · Tage“ |
| Ein begonnenes Interview ohne Aktivität | endet nach 7 Tagen („Nicht fortgesetzt“) | nur lesbar (`retention.activeInactivityDays`) |
| Ein pausiertes Interview ohne Aktivität | endet nach 30 Tagen („Nicht fortgesetzt“) | nur lesbar (`retention.pausedInactivityDays`) |
| Jedes begonnene Interview, pausiert oder nicht | endet spätestens 90 Tage nach seinem Beginn („Abgelaufen“) | nur lesbar (`retention.activeAbsoluteExpiryDays` während es läuft, `retention.pausedAbsoluteExpiryDays` während es pausiert) |
| Der Inhalt eines abgebrochenen, abgelaufenen oder nicht fortgesetzten Interviews | gelöscht 30 Tage nach seinem Ende | nur lesbar (`retention.cancelledCleanupDays`, `retention.expiredCleanupDays`, `retention.abandonedCleanupDays` für nicht fortgesetzte) |
| Das Gespräch und der Arbeitsentwurf eines gesendeten Interviews | gelöscht 90 Tage nachdem sein Vorschlag übernommen oder abgelehnt wurde | „Gespräch nach Abschluss des Vorschlags · Tage“ |

Ein Interview zu lesen oder in einem Tab offen zu lassen verlängert diese Fristen nicht; nur die
eigene Aktivität der Person (eine Antwort, Pausieren, Fortsetzen) tut das. Die Fristen laufen auch,
während der Server ausgeschaltet ist: Er prüft sie bei jedem Zugriff und räumt beim Start und
einmal täglich auf.

Von einem Interview, das nicht gesendet wurde, entfernt das Löschen das Gespräch, den Entwurf, seine Zusammenfassung und seine offenen
Punkte. Von einem gesendeten entfernt es das Gespräch und den Arbeitsentwurf. Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag.
In beiden Fällen behält C4visual die Tatsache, dass das Interview stattfand (wer, welche Abteilung, wann), einen Vorschlag mit seinen
Kommentaren und Protokolleinträgen und die Token-Zähler. Was ein Experte übernommen hat,
ist Teil der Architektur in git und bleibt, mit seinem Verlauf.

Wertstrom-Bewertungen werden in der Datenbank aufbewahrt, mit dem Stand von `main`, den sie
bewertet haben, Sprache, Modell, Reifegrad, wer sie gestartet hat, wann und ihren Token-Zahlen. Sie
bleiben, bis sie aus der Datenbank gelöscht werden: In dieser Version gilt für sie keine Frist.
Sie enthalten den Text des Berichts und Elementnamen, kein Gespräch und keine personenbezogenen
Daten außer, wer sie gestartet hat. Die Entwürfe aus ihren Ideen werden genauso mit ihnen
aufbewahrt: die Änderungen, die die KI entworfen hat, ihre kurze Erläuterung, die Auswirkung, warum
ein Entwurf abgelehnt wurde, wer ihn angefordert hat, wann, die Token-Zahlen und die Nummer des
Vorschlags, der daraus entstand.

Datenbank-Backups enthalten Gespräche, bis die Backups selbst aussortiert werden. Sichern Sie die
Datenbank zusammen mit ihrem git-Volume, wie [Backup und Wiederherstellung](backup.md)
beschreibt.

Um eine nur lesbare Frist zu ändern, nutzen Sie die Einstellungs-API aus der Anmeldesitzung eines
Admins (API-Tokens werden abgewiesen): `GET /api/v1/admin/ai` liefert die vollständige Richtlinie
als `settings`; ändern Sie den Wert und senden Sie das ganze Objekt `settings` mit
`PUT /api/v1/admin/ai` zurück. Das zu ändernde Feld ist das, das in der Tabelle genannt ist. Eine
kürzere Frist gilt für laufende Interviews sofort; eine längere gilt ab der nächsten Aktivität der
Person und bringt bereits gelöschte Inhalte nicht zurück.

## Einrichten

**1. Dem Server einen Anbieterschlüssel geben.** Legen Sie in Ihrem Anthropic-Konto einen
API-Schlüssel an. Der Schlüssel kommt nie in die App, den Browser oder die Datenbank; die
Admin-Seite zeigt nur, ob einer eingerichtet ist. Setzen Sie genau eine dieser Variablen in
`.env`:

- `ANTHROPIC_API_KEY`: der Schlüssel selbst.
- `ANTHROPIC_API_KEY_FILE`: der Pfad einer Datei mit dem Schlüssel, **innerhalb des Containers**.
  Ein Host-Pfad bindet nichts ein: Ergänzen Sie eine schreibgeschützte Einbindung in
  `compose.override.yaml` neben `compose.yaml`, der einen Override-Datei Ihrer Installation
  (Compose liest sie automatisch; gibt es sie schon, etwa für eine Unternehmens-CA, ergänzen Sie
  den Eintrag unter `volumes` ihres Dienstes `c4visual`), und bewahren Sie die Schlüsseldatei
  außerhalb des Checkouts auf:

  ```yaml
  services:
    c4visual:
      volumes:
        - type: bind
          source: /absolute/private/path/anthropic-api-key
          target: /run/secrets/anthropic_api_key
          read_only: true
  ```

  Setzen Sie `ANTHROPIC_API_KEY_FILE=/run/secrets/anthropic_api_key`, lassen Sie
  `ANTHROPIC_API_KEY` leer, machen Sie die Datei für den Benutzer `node` des Images (UID 1000)
  lesbar und starten Sie mit `docker compose up -d`. Starten Sie nicht stattdessen mit Optionen
  `-f`: Sie schalten das Lesen von `compose.override.yaml` ab, und ein späteres
  `docker compose up -d` (eine [Aktualisierung](upgrade.md)) startete ohne die
  Einbindung, sodass der Server den Start verweigert.

Starten Sie den Dienst neu, nachdem Sie den Schlüssel oder seine Datei geändert haben. Sind beide
Variablen gesetzt, lässt sich die Datei nicht lesen oder ist der Schlüssel fehlerhaft, startet der
Server nicht, und sein Log nennt die Variable (nie den Schlüssel). Ganz ohne Schlüssel startet er
normal, und Sie können die Einstellungen vorbereiten.

Öffnen Sie dann **Administration · KI-Assistent** und wählen Sie „Verbindung prüfen“
([Nach einem neuen Schlüssel oder Modellwechsel](#nach-einem-neuen-schlüssel-oder-modellwechsel)). Das
zeigt sofort, ob der Anbieter den Schlüssel annimmt, und funktioniert schon, bevor der Assistent
eingeschaltet ist.

**2. Das Modell wählen (optional).** `C4V_AI_MODEL` in `.env` legt das Modell nur für den ersten
Start fest; danach gilt die Einstellung „Modell“ auf der Admin-Seite. Der Standard,
`claude-opus-5-6`, setzt voraus, dass Anthropic die Anfragen 30 Tage lang aufbewahrt: Lesen Sie
zuerst [Was das Standardmodell voraussetzt](#was-das-standardmodell-voraussetzt).

**3. Einschalten.** Öffnen Sie **Administration · KI-Assistent**, prüfen Sie die Grenzen und
Fristen, haken Sie „KI-Assistent aktivieren“ an und wählen Sie „Einstellungen speichern“. Experten
und Admins können jetzt Menschen einladen (Reiter „Interviews“ neben den Vorschlägen), und
Key-User können ein Interview für ihre eigene Abteilung beginnen. Wer sich noch nie angemeldet
hat, wird über die E-Mail-Adresse eingeladen; die Einladung wartet auf die erste Anmeldung über die
Firmenanmeldung, die diese Adresse im Claim `email` melden muss
([Einladungen über die E-Mail-Adresse](sign-in.md#die-vier-rollen)).

Eine KI-Bewertung eines Wertstroms („KI-Bewertung erstellen“) und ein Entwurf aus einer ihrer Ideen
sind je eine Anfrage, die bis zu zwei Minuten dauert: Ihr Reverse Proxy muss mindestens 180 Sekunden
auf eine Antwort warten, sonst antwortet er mit `504` ([Reverse Proxy](reverse-proxy.md)).

Das Kontingent je Antwort (`maxOutputTokens`, 16.000 Tokens) und der Aufwand des Modells
(`effort`, `medium`; einer von `low`, `medium`, `high`, `xhigh`, `max`) stehen nicht auf der Seite;
sie lassen sich wie die nur lesbaren Fristen oben über die Einstellungs-API ändern. Das Kontingent
je Antwort muss in beide Token-Grenzen passen.

## Nach einem neuen Schlüssel oder Modellwechsel

Wählen Sie **„Verbindung prüfen“** im Bereich „API-Schlüssel“ von **Administration ·
KI-Assistent**. Der Server sendet eine Anfrage mit dem eingerichteten Schlüssel und dem Modell aus
dem Feld „Modell“ an den Anbieter, auch bevor Sie es speichern, sodass Sie ein neues Modell zuerst
prüfen können. Die Anfrage bittet den Anbieter, die Tokens eines festen Satzes zu zählen, mit dem
Modell, seinem Aufwand und dem Denkmodus, den ein Interview verwendet. Sie erzeugt keine Antwort:
Sie kostet keine Ausgabe-Tokens, zählt gegen keine Interview- oder Monatsgrenze und enthält keine
Unternehmensdaten. Die Prüfung funktioniert auch, während der Assistent ausgeschaltet ist, sodass
Sie einen Schlüssel prüfen können, bevor Sie ihn aktivieren; sie ist dann die einzige Anfrage, die
den Anbieter erreicht.

Was die Prüfung zeigt: Der Anbieter nimmt den Schlüssel an, kennt das Modell und akzeptiert diese
Einstellungen für eine Token-Zählung. Was sie nicht zeigen kann, weil nichts erzeugt wird: wie gut
das Modell interviewt ([nächster Abschnitt](#wechsel-zu-einem-anderen-oder-neu-erschienenen-modell)); eine
Einstellung, die der Anbieter erst beim Erzeugen ablehnt; und freie Kapazität, da der Anbieter das
Erzeugen getrennt vom Zählen begrenzt. Eine solche Ursache zeigt sich stattdessen bei der ersten
Antwort, die die KI schreibt, unter „Letzter Fehler beim Anbieter:“ (unten).

Die Antwort erscheint unter der Schaltfläche:

| Antwort | Was sie bedeutet | Was zu tun ist |
|---|---|---|
| „Verbindung in Ordnung“ | Der Anbieter hat den Schlüssel, das Modell und seine Einstellungen angenommen | Nichts; speichern Sie das Modell, wenn Sie es geändert haben |
| „Kein Schlüssel“ | Der Server hat keinen Schlüssel; nichts wurde gesendet | Setzen Sie den Schlüssel ([Einrichten](#einrichten)) und starten Sie den Dienst neu |
| „Schlüssel abgelehnt“ | Der Anbieter hat den Schlüssel abgelehnt, oder das Konto darf ihn nicht nutzen (HTTP 401, 402, 403) | Prüfen Sie in Ihrem Konto beim Anbieter, dass der Schlüssel gültig und aktiv ist und das Konto Guthaben hat; setzen Sie den richtigen Schlüssel und starten Sie neu |
| „Modell nicht verfügbar“ | Der Anbieter kennt das Modell nicht, oder der Schlüssel hat keinen Zugriff darauf (404) | Prüfen Sie die Schreibweise in „Modell“ und den Zugriff Ihres Kontos auf dieses Modell |
| „Anfrage nicht angenommen“ | Das Modell lehnt die Anfrage ab (400), etwa weil es den eingestellten Aufwand nicht unterstützt oder weil Ihre Organisation ohne Datenaufbewahrung arbeitet ([Was das Standardmodell voraussetzt](#was-das-standardmodell-voraussetzt)) | Nutzen Sie ein unterstütztes Modell oder ändern Sie `effort` über die Einstellungs-API ([Einrichten](#einrichten)) |
| „Anfragelimit erreicht“ | Das Anfragelimit des Anbieters für Ihr Konto (429) | Warten Sie und prüfen Sie erneut; sehen Sie sich die Limits in Ihrem Konto beim Anbieter an |
| „Anbieter nicht verfügbar“ | Der Anbieter ist überlastet oder hat eine Störung (529, 5xx) | Prüfen Sie später erneut; siehe die Statusseite des Anbieters |
| „Keine Antwort“ | Keine Antwort innerhalb von 15 Sekunden | Prüfen Sie erneut; prüfen Sie dann die ausgehende Verbindung des Servers |
| „Keine Verbindung“ | Der Server konnte den Anbieter überhaupt nicht erreichen | Erlauben Sie dem Server ausgehendes HTTPS zu `api.anthropic.com` (Firewall, DNS) |
| „Gerade erst geprüft“ | Vor weniger als 10 Sekunden lief eine Prüfung; nichts wurde gesendet | Warten Sie die angezeigten Sekunden ab |

Je 10 Sekunden erreicht eine Prüfung den Anbieter, für die ganze Installation, gleich wer die
Schaltfläche drückt. Eine Prüfung wird nicht wiederholt, sodass Sie ein Anfragelimit oder eine
Überlastung so sehen, wie sie ist. Der Schlüssel erreicht nie den Browser, und der eigene
Fehlertext des Anbieters wird weder angezeigt noch protokolliert.

**Wenn eine KI-Funktion fehlschlägt.** „Nutzung“ auf derselben Seite zeigt „Letzter Fehler beim Anbieter:“ mit einer der Antworten oben und ihrer
Uhrzeit, sobald eine Erwiderung im Interview (nach den Wiederholungen, die unter [Was es kostet](#was-es-kostet) beschrieben sind), eine
Wertstrom-Bewertung oder ein Entwurf wegen des Anbieters gestoppt hat. Welche davon es war, steht dort nicht. Diese Angabe liegt nur im Arbeitsspeicher des
Servers: Nach einem Neustart ist sie weg. Wer die KI nutzt, sieht sie nie. Drücken Sie „Verbindung prüfen“, um zu sehen, ob die
Ursache noch besteht.

## Wechsel zu einem anderen oder neu erschienenen Modell

Die Belege für die Qualität gelten **je Modell**. Die Entwürfe des Assistenten wurden mit
`claude-opus-5-6` bei Aufwand `medium` am 25.12.2026 gemessen: 21 simulierte Interviews der sieben
Beispielabteilungen, jedes mit der Architektur des Beispiels verglichen. Alle automatischen
Qualitätsprüfungen waren bestanden. Der frühere Standard, `claude-opus-5-5`, wurde vorher genauso
gemessen. Kein anderes Modell, kein anderer Aufwand und keine spätere Version wurde gemessen. Ein anderes Modell, auch ein neueres oder
größeres, fragt womöglich anders, nutzt die Entwurfswerkzeuge anders oder lehnt eine Einstellung
ab; eine bestandene Verbindungsprüfung sagt darüber nichts.

Bevor Sie „Modell“ für echte Interviews ändern:

1. **Prüfen Sie die Verbindung** mit dem neuen Namen in „Modell“, ohne zu speichern.
   „Modell nicht verfügbar“ oder „Anfrage nicht angenommen“ beendet den Versuch hier.
2. **Messen Sie es** mit der Auswertung, die das Projekt verwendet hat. Sie ist ein
   Entwicklerwerkzeug, das aus einem sauberen Checkout des Quellcodes läuft (Node und pnpm,
   `pnpm install`), nicht im Docker-Image, und sie braucht keine Installation von Ihnen: Sie startet
   ihre eigene temporäre App und Datenbank. Sie sendet nur das erfundene Beispielunternehmen an den
   Anbieter (eine Zeile):

   ```text
   pnpm eval-interview --ack-api-cost --key-env MY_KEY_VARIABLE --model NEW_MODEL --effort medium --interview-tokens 1500000 --total-tokens 25000000 --max-output-tokens 16000 --max-turns 40 --max-minutes 120
   ```

   `MY_KEY_VARIABLE` ist der Name einer Umgebungsvariable, die den Schlüssel enthält (der Schlüssel
   selbst kommt nie auf die Kommandozeile). Die Grenzen sind die des gemessenen Laufs; `pnpm
   eval-interview --help` erklärt jedes Argument und sendet nichts. Der Befehl endet nur dann mit 0,
   wenn jede automatische Qualitätsschwelle in allen 21 Läufen bestanden wurde; sein Bericht führt
   jede Schwelle auf.

   Endet der Lauf vorzeitig, etwa weil Node selbst abgestürzt ist (Exit-Code 134, 139 oder
   -1073741819, oder `Fatal error` oder `Check failed` von V8 statt der eigenen Meldung der
   Evaluation), stehen die fertigen Interviews in seiner `report.json`, die er nach jedem
   Interview neu schreibt. Führen Sie denselben Befehl mit `--resume PFAD/report.json` erneut aus:
   Die fertigen Interviews bleiben, die übrigen laufen erneut in einen neuen Ordner, und die
   Tokens der behaltenen zählen gegen `--total-tokens`, dazu einmal `--interview-tokens` für jedes durch einen
   Absturz unterbrochene Interview. Jede weitere Fortsetzung übernimmt diese Beträge. Ein Absturz von Node ist kein Fehler der Evaluation. Um den
   Rechner ohne API-Aufruf zu prüfen, bauen Sie einmal (`pnpm build`) und starten
   `node scripts/compile-loop.mjs`: Es kompiliert das Beispielunternehmen 400-mal im
   Compile-Worker des Servers, 20-mal hintereinander, und zählt die Läufe, die abstürzen. Ein
   Absturz dort liegt am Node-Build oder am Rechner, nicht an der Evaluation oder am Beispiel.
3. **Kennen Sie die Kosten.** Der gemessene Lauf verbrauchte etwa 8,8 Millionen Tokens in
   279 Modellaufrufen und dauerte 15 Minuten; zu den Listenpreisen von `claude-opus-5-6` waren das
   etwa USD 5. Die meisten dieser Tokens waren Cache-Lesezugriffe, die günstig sind; ein Modell mit
   anderen Preisen oder eines, das mehr nachdenkt oder redet, kostet entsprechend mehr.
   `--total-tokens` begrenzt, was der Lauf verbrauchen darf, in Tokens, nicht in Geld.
4. **Ändern Sie dann die Einstellung**: Geben Sie das Modell ein, prüfen Sie die Verbindung noch
   einmal, speichern Sie und führen Sie ein echtes Testinterview für eine Abteilung, die Sie
   kennen, bevor Sie andere einladen.

Besteht das neue Modell eine Schwelle nicht, behalten Sie das gemessene Modell. Ein anderer
`effort` ist eine Änderung derselben Art: Messen Sie ihn auf dieselbe Weise (`--effort`).

## Was das Standardmodell voraussetzt

Seit C4visual 0.5.1 ist **Claude Opus 5.6** (`claude-opus-5-6`) der Standard, davor war es
`claude-opus-5-5`. Beide haben dieselben Listenpreise.

Opus 5.6 setzt voraus, dass Anthropic die Anfragen 30 Tage lang aufbewahrt; eine Organisation ohne
Datenaufbewahrung (Zero Data Retention) kann es nur mit Anthropics Zustimmung nutzen
([Datenaufbewahrung bei Anthropic](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention),
englisch). Lassen Ihre Vorgaben das nicht zu, setzen Sie vor dem ersten Start
`C4V_AI_MODEL=claude-opus-5-5` oder tragen Sie `claude-opus-5-5` in „Modell“ ein.

**Ein Upgrade ändert Ihr Modell nie.** Eine Installation, die noch einen früheren Standard nutzt,
zeigt auf **Administration · KI-Assistent** den Hinweis „Neueres Modell empfohlen“ und was sich
ändert. „Prüfen und auf … umstellen“ prüft die Verbindung mit dem neuen Modell und speichert es nur,
wenn Anthropic es annimmt. Ein Modell, das Sie selbst gewählt haben, löst keinen Hinweis aus.

## Ausschalten

Entfernen Sie den Haken bei „KI-Assistent aktivieren“ und speichern Sie; „KI-Assistent
deaktivieren?“ fragt zuerst nach. Laufende Erwiderungen und laufende Entwürfe von Texten stoppen, und kein neuer KI-Aufruf
startet; was sie verbraucht haben, zählt. Die Entwürfe der Interviews bleiben erhalten, die Menschen können ihre eigenen Interviews weiter lesen, und bereits
gesendete Vorschläge behalten ihre Prüfung und ihre Kommentare. Schalten Sie ihn wieder ein, setzt
eine gestoppte Erwiderung nicht von selbst fort; die Person sendet ihre Antwort erneut. Keine neue
Wertstrom-Bewertung kann starten, und die Wochenpläne pausieren; die schon erstellten Berichte
bleiben lesbar. Um nur die Interviews zu Anleitungen zu beenden, entfernen Sie stattdessen den Haken bei
„Prozesse aus Anleitungen entwerfen“; um nur Entwürfe von Dokumenten und Testfällen zu beenden, den bei „Dokumente mit KI entwerfen“. Ein Entwurf eines
Dokuments, den es schon gibt, bleibt bei seiner Person: Sie kann ihn weiter sehen und verwerfen, bis er spätestens nach 24 Stunden gelöscht wird.

Was Sie ausschalten, wird zuerst und für sich gespeichert, auch wenn ein anderes Feld falsch ist. Hat jemand anderes die Seite offen und speichert dort eine andere Einstellung, bleibt es ausgeschaltet. Eine Ausnahme ist eine Seite,
die vor dem Update auf 0.6.7 geöffnet und seitdem nicht neu geladen wurde: Sie schickt noch alle Einstellungen, wie sie damals waren. Das Audit-Log nennt jeden Schalter, der umgelegt wurde.

Den Schlüssel zu entfernen und neu zu starten stoppt neue Aufrufe ebenfalls; die Seite zeigt den
Schlüssel dann als „Nicht konfiguriert“.

## Was der Assistent entwirft

Der Assistent entwirft mit denselben Arten von Änderungen wie die geführten Formulare. Die Person
prüft eine verständliche Zusammenfassung jeder Änderung und bestätigt sie vor dem Senden; nur was
sie bestätigt hat, wird zum Vorschlag.

Abläufe werden zu einem BPMN-Diagramm mit einem Pool, einer Lane je Rolle, einfachen Aufgaben,
einfachen Entweder-oder-Verzweigungen (zwei oder drei benannte Zweige), parallelen Zweigen, die
alle laufen (zwei oder drei, wieder zusammengeführt), und Schleifen, die einen Teil wiederholen,
bis eine Frage beantwortet ist; diese Bausteine lassen sich höchstens eine Ebene tief
verschachteln. Andere Schleifenformen, andere Gateways, andere Ereignisse als Start und Ende,
Teilprozesse und Nachrichtenflüsse werden nicht gezeichnet; was der Assistent nicht ausdrücken
kann, bleibt ein offener Punkt für den Experten.

Ein Diagramm, das der Assistent im Interview erzeugt hat, folgt späteren Änderungen: Ein
umbenannter Schritt, ein anderer Ausführender oder ein geändertes System wird neu gezeichnet. Ein
Diagramm, das vor dem Interview gezeichnet wurde (von einem Experten im Modeler), wird nie neu
gezeichnet: Der Assistent verknüpft Systeme, Daten und Ausführende seiner Schritte und Lanes und
hält einen umbenannten, neuen, entfernten oder umgestellten Schritt als offenen Punkt für den
Experten fest, der die Zeichnung pflegt. Der Assistent erledigt offene Punkte, die eine Antwort
klärt, und benennt einen Ablauf um, dessen Name nicht mehr passt; eine Rolle, die er nicht
entfernen kann, weil Abläufe einer anderen Abteilung sie noch nennen, bleibt, mit einem offenen
Punkt.

Ein Ablauf, den das Interview anlegt, beginnt mit dem Status „Entwurf“ (`review_status "draft"`).
Der Assistent darf einen Ablauf der Abteilung höchstens auf „In Abstimmung“ setzen, nie auf
„Abgestimmt“ oder „Überarbeitung nötig“: Das ist das Urteil einer Prüfrunde
([Festhalten, wie weit ein Prozess abgestimmt ist](../use/keep-your-department-current.md#festhalten-wie-weit-ein-prozess-abgestimmt-ist)). Er archiviert, stellt wieder
her oder löscht keinen Ablauf; das bleibt bei der Prozessseite.

Entlang der Wertströme ordnet der Assistent jeden Kernprozess der Abteilung einem Abschnitt je
Wertstrom zu, nennt die Prozesse, die ihm folgen (der eigenen Abteilung oder einen vorhandenen
Prozess einer anderen Abteilung), entfernt einen falschen Nachfolger und hält einen
Übergabehinweis fest, den die Person ablehnt (`notTriggers`). Er legt nie einen Prozess einer
anderen Abteilung oder einen Wertstrom an und ändert sie nie: Ein Nachfolger, den es noch nicht
gibt, oder was einen Prozess aus einer anderen Abteilung anstößt, wird ein offener Punkt. Ohne
Wertstrom im Katalog überspringt er die Abschnitte und fragt trotzdem, was folgt
([Wertströme und Übergaben](../model/value-streams.md)). Er fragt nicht, welche Schritte in einem
eigenen Prozess beschrieben sind, und setzt oder entfernt diese Verknüpfung nicht
([Verknüpfte Prozesse](../model/linked-processes.md)). Seine Anweisungen sagen ihm, dass ein
verknüpfter Prozess innerhalb des Schritts läuft und durch die Verknüpfung kein Nachfolger ist.

Kennzahlen und Berichte gehören der Abteilung selbst: Der Assistent entwirft sie mit ihrer
Definition, Einheit, Richtung, ihrem Zielwert, anderen Namen, Fallstricken und Fragen, und einen
Bericht mit seinem Werkzeug, seinen Kennzahlen, seinen Empfängern und seinem Rhythmus. Eine
Kennzahl, die die Person als eigene ihrer Abteilung nennt, wird dort mit dem Namen entworfen, den
sie verwendet, auch wenn eine andere Abteilung eine ähnliche hat; die Prüfung zeigt dann die beiden
Kennzahlen mit demselben Namen (C4V-KPI-008). Ein Bericht darf eine vorhandene Kennzahl einer
anderen Abteilung aufführen, wenn die Person diese meint, und der Assistent ändert sie nie. Er
verknüpft keine Kennzahl mit Daten (`from`, `aggregation`, `time`, …): Was die Person darüber sagt,
wie eine Zahl berechnet wird, kommt in ihre Beschreibung, einen Fallstrick oder einen offenen Punkt
für den Experten. Definition, Fallstricke, andere Namen und Fragen einer Kennzahl oder eines Felds
enthalten nur, was die Person gesagt hat, nie die eigenen Regeln des Interviews: Dass die IT eine
Zahl mit ihren Daten verknüpft, ist kein Fallstrick. Für die Stammdaten-Gruppen, die die Abteilung
pflegt, und die Datensätze, die ihre eigenen Prozessschritte schreiben, ergänzt der Assistent
Felder mit Name und Bedeutung und beschreibt vorhandene (Bedeutung, Codeliste, andere Namen,
Fallstricke), genau das, was ein Key-User der Abteilung vorschlagen darf
([Key-User und Felder](../../adr/0041-keyuser-fields-of-department-data.md)); Typ, Schlüssel,
Einheit und Verweise eines Felds, das führende System und die Struktur des Datensatzes bleiben bei
der IT. Ein Feld anderer Daten wird abgewiesen.

Wo keine geführte Änderung passt, darf der Assistent Text direkt in die eigene `.c4v`-Datei der
Abteilung schreiben. Die Prüfung markiert ihn mit „Freitext — besonders prüfen“, und der Experte
liest ihn Zeile für Zeile, bevor er übernimmt. Jeder Interview-Vorschlag durchläuft dieselbe
Prüfung wie jeder andere: Er darf keine neuen Fehler hinzufügen.

Ist das Ergebnis des Sendens eines Interviews unbekannt (etwa nach einem Absturz), siehe
[Wiederherstellung nach dem Senden eines Interviews](interview-submission-recovery.md).
