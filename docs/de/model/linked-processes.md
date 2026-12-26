# Verknüpfte Prozesse

<p class="lead">Wie Sie festhalten, dass ein eigener Prozess einen Schritt vollständig beschreibt, in .c4v und in den Formularen: wann Sie einen Schritt verknüpfen, wann eine Rolle, ein Teilprozess oder ein Nachfolger besser passt, wie tief Sie gehen und was C4visual über die Verknüpfung hinweg nicht prüft.</p>

Manchmal steht ein Schritt eines Prozesses für einen ganzen Ablauf. Der Wareneingang lässt die Ware
prüfen, und diese Prüfung beschreibt das Qualitätsmanagement selbst. Statt sie zweimal zu
beschreiben, nennt der Schritt den Prozess, der sie beschreibt. Das ist ein **verknüpfter Prozess**:
Er läuft *innerhalb* des Schritts, danach geht der erste Prozess weiter.

Die Beispiele stammen aus dem Beispielunternehmen Muster Antriebstechnik.

## Der Wareneingang als Beispiel

Das Lager nimmt die Ware an, lässt sie prüfen und lagert sie ein. Die Prüfung gehört dem
Qualitätsmanagement, das sie in einem eigenen Prozess beschreibt, `wareneingangspruefung`:

```c4v
// departments/logistik/logistik.c4v
department logistik {
  process wareneingang "Wareneingang buchen und einlagern" {
    category core

    step annehmen "Lieferung annehmen und gegen die Bestellung prüfen" {
      system wms
      reads bestellung
      writes wareneingang
      via erp_wms
      role wareneingang
    }
    step pruefung "Ware prüfen lassen" {
      system wms
      reads pruefbefund
      via qms_wms
      role wareneingang
      calls wareneingangspruefung
    }
    step einlagern "Ware einlagern" {
      system wms
      reads wareneingang
      via wms_akl
      role lager
    }
  }
}
```

- `calls` nennt einen Prozess mit seiner Kennung, aus der eigenen oder einer anderen Abteilung. Der
  Prozess der anderen Abteilung wird nur gelesen, nie geändert.
- **Der Schritt behält sein eigenes System, seine Daten und seine Rolle.** Sie sagen, was der
  Schritt übergibt und was er zurückbekommt: Hier braucht das Lager den Prüfbefund (`pruefbefund`)
  in seinem eigenen System.
- Mehrere Schritte dürfen denselben Prozess nennen. Im Beispielunternehmen sind zwei Prozesse mit
  dem Wareneingang selbst verknüpft: der Beschaffungsprozess des Einkaufs und die Lohnarbeit der
  Arbeitsvorbereitung.
- Ein Schritt nennt höchstens einen Prozess. Braucht er zwei, sind es zwei Schritte.
- Im verknüpften Prozess ist nichts einzutragen. Seine Seite listet unter „Genutzt von“ die
  Schritte, die mit ihm verknüpft sind.

![Der Wareneingang im Modus Key-User: der Schritt Ware prüfen lassen, markiert mit dem Prozess Wareneingangsprüfung, und in den Schritt-Details der verknüpfte Prozess mit Abteilung, Status, Systemen und Daten](../../img/linked-step-de.png "Der Schritt Ware prüfen lassen und der Prozess, der ihn beschreibt.")

## Was passt wann

Fragen Sie zuerst: Wartet dieser Prozess auf die andere Arbeit und geht danach weiter? Wenn nein,
ist der andere Prozess ein Nachfolger (die letzte Zeile). Wenn ja, passt eine der ersten drei Zeilen:

| Ihr Fall | Verwenden Sie | Sie schreiben |
|---|---|---|
| Eine andere Abteilung macht den Schritt, und mit dem Schritt ist alles gesagt | Die Rolle dieser Abteilung am Schritt | `role logistik.wareneingang` |
| Der Schritt steht für einen Ablauf, der einer anderen Abteilung gehört, den mehrere Prozesse brauchen oder der das Diagramm schwer lesbar machen würde | Einen verknüpften Prozess | `calls wareneingangspruefung` |
| Die Einzelheiten gehören nur zu diesem Prozess, und Sie wollen sie in der Zeichnung nur zusammenfassen | Einen Teilprozess im selben BPMN-Diagramm | Nichts weiter: Seine Aufgaben bleiben Schritte dieses Prozesses |
| Der andere Prozess beginnt, wenn dieser fertig ist, und dieser wartet nicht auf ihn | Einen Nachfolger | `triggers materialbereitstellung` |

- **Oft genügt eine Rolle.** Bucht jemand aus einer anderen Abteilung einen Vorgang in einem System,
  ist das ein Schritt mit dessen Rolle, kein Prozess.
- **Ein verknüpfter Prozess ist kein Nachfolger.** Keiner der beiden Prozesse wird Vorgänger oder
  Nachfolger des anderen. [Wertströme und Übergaben](value-streams.md#die-nachfolgenden-prozesse-eintragen)
  erklärt die Nachfolger.
- Ein Prozess kann auch beides sein: Er läuft in einem Schritt und beginnt danach noch einmal. Dann
  schreiben Sie beide Zeilen.

## Wie tief Sie gehen

Geben Sie einem Schritt einen eigenen Prozess, wenn mindestens eines davon gilt:

- Er hat **einen anderen Eigentümer**, der die Beschreibung aktuell hält.
- Er wird **an mehr als einer Stelle gebraucht**.
- Er macht das **Diagramm schwer lesbar**.

Hören Sie dort auf, wo eine Rolle den Schritt in einem Zug in einem System erledigt.

Was darunter kommt, ist eine **Arbeitsanweisung**: welche Maske, welches Feld, welcher Knopf. Sie ist
kein Prozess. Ab Release 0.6.0 kann sie als Text mit Bildern direkt am Schritt in C4visual stehen. Oder
sie bleibt, wo Sie Ihre Dokumente heute ablegen, und der Schritt zeigt einen Link darauf
([Dokumente in der Sprachspezifikation](../../reference/language-specification.md#documents-spec-16)).
Eine Abteilung beschreibt die Schritte ihrer eigenen Prozesse: Die Anweisung für einen verknüpften
Prozess steht bei diesem Prozess.

## Einen Schritt verknüpfen

### In den Formularen

Die Key-User der Abteilung des Prozesses, Experten und Admins setzen die Verknüpfung im Feld
„Beschrieben in Prozess“:

- im Prozess-Editor unter „Verknüpfung“, nach den Daten der Aufgabe;
- bei einem Prozess ohne Diagramm im Formular, das „Verknüpfung bearbeiten“ in den Schritt-Details
  öffnet.

Öffnen Sie die Liste und suchen Sie nach Prozess oder Abteilung. Sie bietet die anderen
aktiven Prozesse aller Abteilungen an; ein Prozess kann nicht Teil seines eigenen Schritts sein.
„Kein Prozess“ entfernt die Verknüpfung. Den verknüpften Prozess muss es schon
geben; das Formular legt ihn nicht an. [Den eigenen Bereich
pflegen](../use/keep-your-department-current.md#einen-schritt-mit-dem-prozess-verknüpfen-der-ihn-beschreibt)
geht es Schritt für Schritt durch.

### In der .c4v-Datei

Schreiben Sie `calls <process>` in den Schritt (Spec 1.5). Das geht mit und ohne BPMN-Datei. Ein
Name, den es nicht gibt, ist ein Fehler; ein zweites `calls` im selben Schritt zählt nicht und
ergibt eine Warnung.

Das [Interview](../use/interview.md) fragt nicht nach verknüpften Prozessen und hält sie nicht fest,
und kein KI-Entwurf setzt die Verknüpfung.

### Im Diagramm

Im Prozess-Editor wird eine Aufgabe, die Sie verknüpfen, als BPMN-Aufrufaktivität gezeichnet: mit
dickem Rand und einem kleinen Pluszeichen. Name, Größe, Pfeile und die übrigen Verknüpfungen des
Schritts bleiben. „Diagramm erzeugen“ zeichnet die verknüpften Schritte eines Prozesses ohne Diagramm
genauso.

Entfernen Sie die Verknüpfung noch vor dem Speichern, bekommt die Aufgabe ihren früheren Typ zurück.
War die Verknüpfung beim Öffnen des Editors schon gespeichert, wird daraus eine einfache Aufgabe:
Setzen Sie den Typ neu, wenn Sie ihn brauchen.

- Wird eine Aufgabe umgezeichnet, ändert das Speichern auch die `.bpmn`-Datei. In einer von Hand
  geschriebenen Datei gehen beim ersten Mal Kommentare und Formatierung verloren; die IDs bleiben.
- Technische Angaben, für die der neue Typ keinen Platz hat, werden beim Speichern aus der Datei
  entfernt, etwa das Skript einer Skriptaufgabe oder die Implementierung oder das Formular einer
  Benutzeraufgabe. C4visual liest sie nicht, ein Werkzeug, das das Diagramm ausführt, braucht sie
  aber vielleicht.
- Rückgängig auf der Zeichenfläche nimmt nur die Zeichnung zurück. Die Verknüpfung bleibt, bis Sie
  „Kein Prozess“ wählen.
- Ereignisse, Gateways, Teilprozesse und eine Aufgabe direkt nach einem ereignisbasierten Gateway
  behalten ihr Aussehen. Das gilt auch für einen gezeichneten Schritt, dessen Verknüpfung in der `.c4v`-Datei
  eingetragen wurde.
- Die Zeichnung allein ist keine Verknüpfung: Den Prozess, den eine Aufrufaktivität in der
  `.bpmn`-Datei nennt, liest C4visual nicht. Wählen Sie den Prozess im Formular oder schreiben Sie
  `calls`.

## Was C4visual nicht prüft

**Daten werden nicht in den verknüpften Prozess verfolgt.** Die Verknüpfung sagt, wo der Schritt
beschrieben ist, mehr nicht:

- C4visual prüft nicht, ob der verknüpfte Prozess liefert, was Ihr Schritt liest.
- Einen Medienbruch zwischen einem Schritt des einen und einem Schritt des anderen Prozesses findet
  es nicht.
- Die eigenen Lücken eines Schritts bleiben sichtbar. Eine Verknüpfung verdeckt nie ein fehlendes
  System oder einen Medienbruch.

Halten Sie deshalb die Daten des Schritts selbst vollständig, und stimmen Sie sie mit der anderen
Abteilung ab: Was übergeben Sie, und was brauchen Sie zurück?

## Was die Verknüpfung ändert

- **Übergabehinweise.** Ist ein Schritt des einen Prozesses mit dem anderen verknüpft, ist der
  Hinweis C4V-VS-004 zwischen beiden beantwortet, in beide Richtungen.
- **Platz im Wertstrom.** Der verknüpfte Prozess braucht in der Regel keinen Abschnitt: Er läuft in
  dem des aufrufenden Prozesses. Die Info C4V-VS-006 (ein Kernprozess in keinem Wertstrom)
  entfällt für ihn, wenn der aufrufende Prozess einen Abschnitt hat. Die Prozesslandkarte listet ihn
  weiter unter „Nicht zugeordnet“.
- **Nur direkte Verknüpfungen.** Ist A mit B verknüpft und B mit C, sagt das nichts über A und C.
- **Der Reifegrad.** Ein beantworteter Hinweis zählt nicht mehr als offen. Ein verknüpfter Prozess ohne
  Abschnitt zählt nicht als fehlend, wenn der aufrufende Prozess einen hat. Die übrigen Kriterien
  ändern sich nicht.

Zwei Befunde betreffen die Verknüpfungen. Beide sind Warnungen und verhindern kein Speichern:

| Code | Befund | Was Sie tun |
|---|---|---|
| C4V-PR-010 | Ein Prozess ist mit sich selbst verknüpft, direkt oder über andere Prozesse | Entfernen Sie eine der Verknüpfungen. Beginnt der Prozess danach von vorn, verwenden Sie `triggers`. |
| C4V-PR-011 | Ein Schritt ist mit einem archivierten Prozess verknüpft | Verknüpfen Sie einen anderen Prozess, entfernen Sie die Verknüpfung oder stellen Sie den archivierten wieder her |

Das **Löschen** eines verknüpften Prozesses wird abgelehnt, solange ein Schritt einer anderen
Abteilung mit ihm verknüpft ist. **Archivieren** lässt er sich; die Schritte, die mit ihm verknüpft
sind, bekommen dann C4V-PR-011.

## Wo es sich zeigt

- Die Prozessseite markiert den Schritt im Diagramm und nennt den verknüpften Prozess in den
  Schritt-Details; die Seite des verknüpften Prozesses hat „Genutzt von“
  ([Die Unternehmensarchitektur lesen](../use/read-the-architecture.md#wenn-ein-schritt-einen-eigenen-prozess-hat)).
- Die Präsentation und das Bild des Ablaufs unter „Exportieren“ zeigen die Markierung ebenfalls. Das
  Bild des Systemwegs und `c4visual export` zeichnen Systeme, keine Schritte, und zeigen sie nicht.
- KI-Clients lesen sie über MCP mit `get_process_journey` und `get_element`
  ([Editor, Git, VS Code und MCP](expert-tools.md)).

## Wie es weitergeht

- [Wertströme und Übergaben](value-streams.md): Abschnitte, Nachfolger und Hinweise.
- [Die Sprache .c4v](language.md#prozesse-und-bpmn): Prozesse, Schritte und ihre Daten.
- [Sprachspezifikation](../../reference/language-specification.md#linked-processes-spec-15): jede
  Regel und ein [vollständiges Beispiel](../../reference/language-specification.md#20-example-linked-processes-spec-15).
