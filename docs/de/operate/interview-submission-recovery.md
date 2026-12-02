# Wiederherstellung von Interview-Übermittlungen

<p class="lead">Was geschieht, wenn die Antwort auf „Vorschlag senden“ in einem Interview nie ankommt, und was die IT dann tut.</p>

Wenn eine Abteilungsleitung den Entwurf eines Interviews sendet, hält C4visual fest, was sie
bestätigt hat, bevor es irgendetwas schreibt. Bricht mittendrin die Verbindung ab, wird der Browser
geschlossen oder startet der Server neu, geht die Übermittlung nicht verloren und wird nicht
doppelt gesendet: C4visual schließt sie von selbst ab oder legt sie wieder zur Durchsicht vor.

Das Senden braucht keine KI: Es funktioniert bei ausgeschaltetem Assistenten, ohne Schlüssel und
über dem Budget.

## Was die Person sieht

| Meldung | Bedeutet | Die Person tut |
|---|---|---|
| „Die Übermittlung wird geprüft. Erstellen Sie keinen weiteren Vorschlag.“ | C4visual schließt die Übermittlung ab oder prüft sie | Warten und das Interview später wieder öffnen |
| „Die Antwort wurde unterbrochen. Prüfen Sie den Status, bevor Sie eine weitere Aktion ausführen.“ | Die Antwort ist nicht angekommen; der Ausgang ist unbekannt | Dasselbe Interview wieder öffnen und denselben Entwurf erneut senden. Er wird nie doppelt gesendet. |
| „Vorschlag gesendet“ mit seiner Nummer | Die Übermittlung ist durchgegangen | Nichts |
| Wieder die Zusammenfassung zur Durchsicht | Es wurde nichts geschrieben; der angenommene Entwurf bleibt erhalten | Die Zusammenfassung durchsehen und erneut bestätigen |
| „Die Übermittlung konnte nicht bestätigt werden. Die IT muss diesen Versuch prüfen. Ein erfolgreicher Versand ist nicht bestätigt.“ | C4visual konnte nicht belegen, was geschehen ist | Der IT Bescheid geben |

## Was C4visual von selbst tut

Beim Start und danach einmal pro Minute sieht sich C4visual jede Übermittlung an, die nicht
abgeschlossen wurde:

- **Es wurde noch nichts geschrieben:** Die Person kann erneut senden. Ihr angenommener Entwurf
  bleibt; sie sieht ihn durch und bestätigt ihn noch einmal.
- **Die Änderung wurde geschrieben, aber ihr Vorschlag ist unvollständig:** C4visual prüft, dass
  die geschriebene Änderung genau die bestätigte ist, und vervollständigt den Vorschlag. Die Person
  sieht ihn als gesendet.
- **Sie war bereits abgeschlossen:** C4visual zeigt wieder denselben Vorschlag. Es legt nie einen
  zweiten an und vergibt eine Vorschlagsnummer nie zweimal.
- **Der Ausgang lässt sich nicht belegen** (der Inhalt fehlt, weicht ab oder stammt von woanders):
  C4visual lässt die Übermittlung unangetastet, hält sie privat, markiert sie nach der
  Aufbewahrungsfrist als ungeklärt und entfernt den Text des Interviews.

C4visual repariert nie Inhalte, die es nicht prüfen kann, ändert nie `main` und sendet nichts an
den KI-Anbieter.

## Was die IT mit einer ungeklärten Übermittlung tut

1. **Lassen Sie beide Speicher, wie sie sind.** Erstellen Sie eine
   [Sicherung](backup.md#eine-sicherung-erstellen) von Repository und Datenbank gemeinsam, bevor
   Sie weiter nachsehen.
2. **Erzwingen Sie keinen neuen Versuch.** Löschen Sie keine Übermittlungszeilen, Gesprächsschritte
   oder Verbrauchsdaten, und markieren Sie eine Übermittlung nicht in der Datenbank als
   abgeschlossen: Das zerstört den Nachweis dessen, was die Person bestätigt hat.
3. **Sehen Sie sich die offenen Vorschläge der Abteilung** in der App an. Ist die Änderung als
   Vorschlag angekommen, prüft ihn ein Experte wie gewohnt. Ist sie es nicht, bitten Sie die Person,
   ein neues Interview zu beginnen oder die Änderung mit den Formularen unter „Mein Bereich“
   vorzunehmen.
4. **Nach einer Wiederherstellung** stellen Sie Repository und Datenbank als zusammengehöriges Paar
   wieder her: siehe
   [Interviews nach einer Wiederherstellung](backup.md#interviews-nach-einer-wiederherstellung).
