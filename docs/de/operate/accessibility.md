# Erklärung zur Barrierefreiheit

<p class="lead">Was C4visual für die Barrierefreiheit tut, was getestet wurde, die bekannten Grenzen und wie Sie ein Problem melden.</p>

C4visual strebt [WCAG 2.2](https://www.w3.org/TR/WCAG22/) Stufe AA an. Diese Seite sagt, was
getestet wurde, welche Grenzen bekannt sind und wie Sie ein Problem melden. Sie ist keine
zertifizierte Konformitätsbewertung nach WCAG, BITV oder EN 301 549.

Die Oberfläche gibt es auf Deutsch und Englisch, in einem hellen und einem dunklen Farbschema. Die
Anwendung und diese Hilfe laufen in Ihrer Installation; sie zu lesen kontaktiert keinen externen
Dienst.

## Was getestet wurde

- **Automatische Seitenprüfungen:** Im November 2026 hat axe-core 4.10 30 Seiten für jede Rolle
  geprüft, im hellen und im dunklen Farbschema, in Chromium. Was es gefunden hat, ist behoben.
  Im Dezember 2026 hat es auch die Listen mit Suchfeld im Formular, das einen Schritt verknüpft
  (System, Rolle, Daten und Prozess), im geöffneten Zustand geprüft, in beiden Farbschemata, ohne
  Verstoß.
- **Tastatur:** Die Befehlspalette, die Navigation, Filter, Formulare und Dialoge, der Weg von einem
  Element zu seinen Schnittstellen, der Editor sowie Auswahl, Verknüpfen und Speichern im
  Prozess-Editor funktionieren ohne Maus. Browsertests prüfen eine Auswahl dieser Wege bei jeder
  Änderung.
- **Farbschemata und Farben:** beide Farbschemata, einschließlich der Ränder von Formularelementen
  (3:1 oder besser gegen jede Standardfläche), und der ausgewählte Zustand im Hochkontrastmodus
  (erzwungene Farben) des Betriebssystems.
- **Schmale Fenster und Zoom:** das Layout in Smartphone-Breite (390 px) und in dem Platz, den ein
  Laptop-Bildschirm bei 200 % Zoom lässt.

Die Seiten der Dokumente und der Editor, in dem man sie schreibt, kamen nach der automatischen Prüfung dazu und wurden damit noch nicht geprüft. Browsertests
schreiben und korrigieren einen Text und verschieben ein vergrößertes Bild mit der Tastatur.

Eine Prüfung mit einem Screenreader (NVDA, JAWS oder VoiceOver) wurde noch nicht durchgeführt.

## Tastaturwege

- **Strg+K** (Befehlstaste+K auf macOS) öffnet die Befehlspalette. Links, Formulare und Dialoge
  verwenden ihre Standardtasten; Esc schließt einen Dialog und setzt den Fokus dorthin zurück, wo
  er geöffnet wurde.
- Ab 780px klappt **Strg+B** (Befehlstaste+B auf macOS) die Navigation ein oder aus, außer während
  der Fokus in einem Textfeld, im Editor oder im Prozess-Editor steht; die Schaltfläche „Menü
  einklappen“ am Fuß der Navigation und der Eintrag in der Befehlspalette tun dasselbe.
- Im Editor rückt Tab ein. **Strg+M** unter Windows und Linux (**Control+Umschalt+M** auf macOS,
  nicht Befehlstaste+M) schaltet Tab auf das Verschieben des Fokus um, sodass Tab und Umschalt+Tab
  den Editor verlassen; F1 listet den Befehl als `Toggle Tab Key Moves Focus`. Dasselbe gilt für
  beide Seiten eines Dateivergleichs.
- Im Editor eines Dokuments geht Tab durch Listen und Tabellen. **Escape** und dann Tab verlässt den Text. Enter geht in einer Tabelle eine
  Zeile nach unten. Ein vergrößertes Bild bewegen die Pfeiltasten.
- In einem Diagramm lassen sich die Karten mit der Tastatur auswählen, und die Zoom-Steuerelemente
  sind Schaltflächen. Die Details eines Elements listen seine Schnittstellen als Links auf, sodass
  keine Linie des Diagramms angeklickt werden muss.
- In der Landschaft sind die Winkelpfeile („… aufklappen“ und „… zuklappen“, mit ihrem
  aufgeklappten Zustand) und die Öffnen-Schaltflächen („… öffnen“) eigene Schaltflächen neben den
  Karten, nicht in ihnen, da eine Karte selbst eine Schaltfläche ist. Geprüft im
  Barrierefreiheitsbaum von Chromium und mit der axe-Regel `nested-interactive`; ein Ergebnis mit
  einem Screenreader wird für sie nicht behauptet.
- Im Prozess-Editor lassen sich Aufgaben mit der Tastatur auswählen und mit Systemen und Daten
  verknüpfen, und der Prozess lässt sich speichern.

## Bekannte Grenzen

- **Einen Prozess zu zeichnen braucht ein Zeigegerät.** Die Formen einer BPMN-Zeichnung anzulegen
  und anzuordnen ist allein mit der Tastatur nicht möglich.
- **Die Tab-Taste des Editors rückt ein**, bis Strg+M (Control+Umschalt+M auf macOS) sie
  umschaltet, wie oben beschrieben.
- **Ein Bild ist so gut wie seine Beschreibung.** C4visual fragt zu jedem Bild in einem Dokument nach ein paar Worten, besteht aber nicht darauf: Ohne sie
  hat das Bild keinen Text für jemanden, der es nicht sieht.
- **Diagramme brauchen das Sehen.** Tabellen, Elementdetails, Befunde und Prozessbeschreibungen
  geben ihre Information als Text wieder, aber nicht jede Beziehung, die ein Diagramm zeichnet, hat
  eine Entsprechung als Text.
- **Keine Sprache je Feld.** Namen und Beschreibungen tragen keine eigene Sprache. Die Details eines
  Elements kennzeichnen sie mit der Sprache des Arbeitsbereichs (`defaultLocale` in
  `c4visual.json`); anderswo übernehmen sie die Sprache der Oberfläche, sodass ein Screenreader sie
  womöglich nach den falschen Regeln ausspricht.
- **Nur Felder haben den stärkeren Rand.** Textfelder, Auswahllisten, Textbereiche und die Auswahlen,
  die so aussehen, haben einen Rand von 3:1 oder besser gegen ihre Fläche, hell und dunkel.
  Schaltflächen, Karten, Dialoge und Diagrammkarten behalten den helleren Rand des freigegebenen
  Designs und sind an ihrer Beschriftung zu erkennen.

Inhalte, die Ihr Unternehmen hinzufügt (Namen, importierte Daten, Ihr Logo und Ihre Akzentfarbe),
und die Anmeldeseite Ihres Identity Providers liegen außerhalb dessen, was C4visual testen kann;
beziehen Sie sie in Ihre eigene Prüfung ein.

## Ein Problem melden

Nennen Sie der Administration Ihrer Installation die Seite, was Sie getan haben (Tastatur, Maus,
Screenreader) und was passiert ist, sowie die Version, die unter „Über C4visual“ steht. Lassen Sie
Passwörter, Tokens und private Daten weg. Die Administration meldet Probleme in C4visual selbst im
[Issue-Tracker](https://github.com/c4visual/c4visual/issues).
