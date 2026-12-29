# Was ist C4visual

<p class="lead">C4visual führt zusammen, was jede Abteilung über ihre Arbeit weiß, zu einer Unternehmensarchitektur: Systeme, Prozesse, Stammdaten, Schnittstellen und der Shopfloor. Es findet die Lücken und zeichnet dasselbe Modell für die Geschäftsführung, die Fachbereiche und die IT.</p>

Heute lebt die Architektur eines Fertigungsunternehmens in Visio-Dateien, Excel-Listen und Köpfen.
Niemand kann sicher sagen, welches System den Kundenstamm führt. Die Excel-Liste, die einen Auftrag
vom Vertrieb in die Fertigung trägt, und die Werkzeuge, die sich eine Abteilung selbst gebaut hat,
bleiben unsichtbar, bis etwas schiefgeht.

C4visual ist für Fertigungsunternehmen mit etwa 200 bis 1500 Beschäftigten und dem ERP in der Mitte
gemacht: Maschinenbauer, Komponentenhersteller, Lohnfertiger. Es läuft auf Ihrem eigenen Server, eine
Installation je Unternehmen, und ist Open Source unter der MIT-Lizenz.

![Die Unternehmenslandschaft des Beispielunternehmens: die Systeme, gruppiert nach ISA-95-Ebene](../../img/landscape-de.png "Die Unternehmenslandschaft des Beispielunternehmens.")

## Was Sie bekommen

| | |
|---|---|
| *Jeden Medienbruch in einem Prozess* | Jeder Prozess zeigt das System, in dem jeder Schritt arbeitet, und markiert, wo Daten von Hand das System wechseln: der Auftrag, der im ERP des Montagewerks neu eingetippt wird, die Preisliste, die jeden Monat in den Webshop exportiert wird. |
| *Die Prozesskette über die Abteilungen* | Die Prozesslandkarte reiht die Prozesse aller Abteilungen entlang eines Wertstroms wie Order-to-Cash auf, Abschnitt für Abschnitt: wer an wen übergibt und welche Übergaben die Datenflüsse nahelegen, die aber niemand eingetragen hat. Ein Reifegrad von 1 bis 10 sagt, wie vollständig die Kette beschrieben ist; eine optionale KI-Bewertung ergänzt Stärken, Schwächen und Ideen. |
| *Prozesse, in Prüfrunden abgestimmt* | Jeder Prozess trägt seinen Status, vom Entwurf bis abgestimmt. Alle, die ihn lesen, halten Anmerkungen, Fragen und Änderungswünsche zum Prozess oder zu einem einzelnen Schritt fest, die Abteilung und IT dann klären. |
| *Das führende System aller Stammdaten* | Material-, Kunden- und Lieferantenstamm, aufgeteilt in Attributgruppen, jede mit genau einem führenden System, den Abteilungen, die sie pflegen, und den Systemen, die sie nutzen. |
| *Woher jede Zahl kommt* | Jede Kennzahl mit ihrem Eigentümer, ihrer Definition und dem Weg ihrer Zahl von der Quelltabelle über das Data Warehouse bis in den Bericht. |
| *Fachbereiche halten ihren Teil selbst aktuell* | Ein Key-User schlägt eine Änderung in einem geführten Formular, im Prozess-Editor oder in einem Interview mit einem optionalen KI-Assistenten vor. Die IT sieht, was sie im Modell ändern würde, bevor sie sie übernimmt, wie bei einem Pull Request. |
| *Arbeitsanweisungen dort, wo gearbeitet wird* | Anweisungen und Testfälle stehen beim Schritt des Prozesses, Systemanleitungen beim System. Sie kommen aus Word-Dateien oder werden in der App geschrieben, und die Abteilung gibt sie frei. Ein QR-Code auf dem Ausdruck öffnet die heute gültige Fassung, und alle Leser können sagen, dass etwas nicht stimmt oder fehlt. |
| *Was andere über Ihre Systeme geschrieben haben* | Handbücher und Wiki eines Herstellers und die Liste der Tabellen einer Datenbank stehen beim System, unter Ihren eigenen Dokumenten und als nicht freigegeben gekennzeichnet. Eine Suche geht durch alles. |
| *Den Soll-Stand neben dem heutigen* | Ein Szenario ändert eine Kopie des Modells, und die Landschaft zeigt, was es hinzufügt, ändert und entfernt. Ein Snapshot hält einen früheren Stand für spätere Vergleiche fest. |
| *Ihre Daten bleiben bei Ihnen* | Ihr eigener Server, das Modell in einem Git-Repository darin, Anmeldung über Ihre Unternehmensanmeldung, keine Telemetrie. |

## Wie es funktioniert

1. *Beschreiben.* Die IT pflegt den Katalog: Systeme, Schnittstellen, Stammdaten mit ihren führenden
   Systemen, Fähigkeiten und den Shopfloor. Jede Abteilung beschreibt ihre Rollen, ihre Prozesse (als
   BPMN-Diagramme) und die Systeme und Werkzeuge, die sie nutzt, auch die Excel-Listen, die die IT
   nicht kennt, und ergänzt ihre Arbeitsanweisungen und Testfälle. Die IT ergänzt Anleitungen zu den Systemen.
2. *Zusammenführen und prüfen.* C4visual führt alles zu einem Unternehmensmodell zusammen, versioniert
   in Git: `main` ist der heutige Stand, Szenarien halten geplante Stände, Snapshots frühere. Es
   findet die Lücken: Medienbrüche, Stammdaten ohne führendes System, Schatten-IT, die auf Prüfung
   wartet, Maschinen, die am MES vorbei schreiben.
3. *Zeigen.* Dasselbe Modell, für alle Lesenden gezeichnet. Der Modus **Management** zeigt die
   Landschaft, die Risiken und die Fähigkeitenlandkarte; der Modus **Key-User** die Prozesse, Systeme
   und Stammdaten einer Abteilung; der Modus **Expert** die Schnittstellen, die Datenherkunft, die
   Befunde und den Weg vom Kontext eines Systems hinunter zu seinen Modulen.
4. *Ändern, geprüft.* Änderungen kommen über geführte Formulare, den Prozess-Editor, das
   Abteilungsinterview, den Dokument-Editor, Word-Dateien, den Editor, einen Tabellen-Import, Git oder, als Vorschläge, Ihren eigenen KI-Client über MCP. Jede wird gegen das ganze Modell
   geprüft, und die Änderung eines Key-Users wartet als Vorschlag, bis die IT sie übernimmt.
   Ihre eigenen Dokumente gibt eine Abteilung selbst frei.

## Wer was tut

| Rolle | Tut |
|---|---|
| Geschäftsführung, Betrachter | Lesen die Landschaft, die Prozesse, die Anleitungen, die Kennzahlen und die Befunde; sagen, wenn eine Anleitung nicht stimmt oder fehlt |
| Key-User | Halten Prozesse, Rollen, Werkzeuge und Stammdaten ihrer Abteilung aktuell, als Vorschläge; den Status eines Prozesses setzen sie direkt, und die Anleitungen ihrer Abteilung schreiben sie und geben sie frei |
| Abteilungsleitungen | Beschreiben ihre Abteilung in einem Interview, wenn ein Experte oder ein Admin sie einlädt |
| Experten | Pflegen den Katalog, prüfen und übernehmen die Vorschläge, planen Szenarien |
| Admins | Installieren und betreiben C4visual, verwalten Anmeldung und Rollen |

## Was es nicht ist

C4visual beschreibt, wie Systeme, Prozesse und Daten zusammenpassen; es betreibt sie nicht. Es ist
kein ERP, keine CMDB oder IT-Inventarisierung, keine Process Engine und kein Process-Mining-Werkzeug. Es ist auch keine Dokumentenlenkung: Gelenkte Dokumente
bleiben, wo sie sind, und C4visual verlinkt sie.

Anders als eine Suite für Unternehmensarchitektur bringt es ein Modell für die Fertigung mit
(Stammdaten mit führenden Systemen, ISA-95-Ebenen vom ERP bis zur Maschine, Medienbrüche, Schatten-IT)
statt eines Metamodells, das man erst einrichten muss. Die Fachbereiche halten ihren Teil selbst
aktuell, und es gibt keine Lizenz je Benutzer.

C4visual greift die Idee des [C4-Modells](https://c4model.com/) und von
[Structurizr](https://structurizr.com/) auf, ein Modell und viele Ansichten, mit Zoomstufen vom
Kontext eines Systems bis zu seinen Teilen. Seine eigene Sprache beschreibt ein Unternehmen statt
eines einzelnen Softwaresystems. Es ist vom C4-Modell inspiriert, nicht mit ihm verbunden.

## Wie es weitergeht

- [In 5 Minuten ausprobieren](quick-start.md) auf dem eigenen Rechner.
- [Rundgang mit dem Beispielunternehmen](tour.md): dreißig Minuten durch jede Rolle.
- [Die Unternehmensarchitektur lesen](../use/read-the-architecture.md): wie Sie die Ansichten lesen.
