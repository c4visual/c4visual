# Anweisungen und Testfälle von der KI entwerfen lassen

<p class="lead">Für Key-User und Projektteams: aus Ihren Dateien einen ersten Text bekommen, einen Text überarbeiten, wenn sich sein Schritt geändert hat, Testfälle vorschlagen lassen und wissen, was Sie vor der Freigabe prüfen.</p>

Die KI schreibt einen Entwurf. Sie prüfen, korrigieren und speichern ihn. Ist er freigegeben, steht Ihr Name darüber. Bevor Sie speichern, ändert sich nichts.

Die Schaltflächen auf dieser Seite sehen Sie nur, wenn Ihr Admin die Entwürfe eingeschaltet hat. Key-User bekommen Entwürfe für ihre eigene
Abteilung, Experten und Admins für jede. Anleitungen zu Systemen sind nur für Experten und Admins.

## Wissen, was Ihr Unternehmen verlässt

Eine Datei hochzuladen sendet noch nichts. Vor jedem Entwurf nennt die Seite, was an den KI-Anbieter Anthropic geht, und Sie bestätigen es.

- *Nehmen Sie Namen und Kundendaten vorher heraus*, aus Texten und aus Bildern. Bei einer Überarbeitung gilt das auch für den jetzigen Text: Er wird
  mitgesendet. Steht so etwas auf einem Bild, nehmen Sie das Häkchen weg: Dann
  wird es nicht gesendet.
- *Eine PDF-Datei geht immer ganz hinaus*, mit allen Bildern darin. Darf eine Seite davon nicht hinaus, laden Sie die Datei nicht hoch.
- *Bei Testfällen gehen alle Texte hinaus, die die Seite nennt,* auch die einer anderen Abteilung. Einzelne weglassen können Sie nicht. Darf einer davon nicht hinaus,
  starten Sie nicht, und bitten Sie seine Abteilung, ihn zuerst zu korrigieren.
- *Nur Sie sehen Ihre Dateien und den Entwurf.* Der Server löscht sie, wenn Sie speichern oder verwerfen, spätestens nach 24 Stunden. Was Sie
  korrigiert haben, bleibt in diesem Browser, bis Sie speichern, verwerfen oder sich abmelden.
- *Anthropic bewahrt Anfragen eine Zeit lang selbst auf.* Dass der Entwurf hier gelöscht wird, verkürzt das nicht.
- *Die [Wissensquellen](../model/knowledge-sources.md) eines Systems liest die KI nicht.* Sie hat nur, was die Seite nennt.

Was im Einzelnen gesendet und aufbewahrt wird, steht für alle Funktionen der KI in einer Tabelle: [KI in C4visual](../operate/ai-assistant.md#ki-in-c4visual).

## Aus Ihren Dateien einen Entwurf bekommen

Sie haben eine alte Word-Datei, Folien aus einer Schulung oder ein paar Bildschirmfotos und wollen daraus eine Anweisung.

1. Wählen Sie **Mit KI entwerfen** auf der Seite des Prozesses: im Bereich neben dem Diagramm, unter **Anleitungen**. Hat der Prozess schon
   Anleitungen, steht es auch auf der Seite **Anleitungen**. Der Prozess ist dann schon eingetragen. Für eine Systemanleitung wählen Experten es oben auf der Seite des Systems.
2. Wählen Sie unter **Worum geht es?** den **Schritt** und die **Art des Dokuments**.
3. Laden Sie Ihre **Dateien** hoch, bis zu fünf: Word, PDF, PNG, JPEG oder WebP, PDF-Dateien und Bilder zusammen bis 20 MB. Bilder kann der Entwurf zeigen, die aus einer PDF-Datei nicht: Laden
   Sie dafür ein Bildschirmfoto hoch.
4. Wenn Sie wollen, sagen Sie der KI unter **Hinweis an die KI**, worauf es ankommt oder was wegbleiben soll.
5. Lesen Sie **Was an Anthropic gesendet wird**, bestätigen Sie und wählen Sie **Entwurf erstellen**. Das dauert einige Minuten. Sie können die Seite
   verlassen: Wählen Sie wieder **Mit KI entwerfen**, dort wartet der Entwurf unter **Ihre Entwürfe**, höchstens 24 Stunden.

Der Entwurf öffnet sich im Editor. Darüber zählt **Entwurf der KI** die offenen Punkte und zeigt, wo Ihre Dateien und das Modell Verschiedenes
sagen. Weiter geht es mit dem, [was Sie prüfen](#einen-entwurf-prüfen-bevor-sie-ihn-freigeben).

*Sie haben eine fertige Word-Anweisung, die stimmt?* Dann brauchen Sie keine KI: [Bringen Sie sie ein, wie sie ist](keep-your-department-current.md#word-dateien-einbringen).

## Einen Text überarbeiten, wenn sich sein Schritt geändert hat

Ein neues System kommt, und die Anweisung beschreibt noch das alte. Aus dem Modell weiß die KI, was sich am Schritt geändert hat.

1. Öffnen Sie im Szenario **Betroffene Dokumente** ([welche Anleitungen betroffen sind](scenarios.md#welche-anleitungen-betroffen-sind)). Suchen Sie nach
   **Nicht überarbeitet**.
2. Wählen Sie in der Zeile **Mit KI überarbeiten**, oder öffnen Sie das Dokument und wählen Sie es dort.
3. *Haben Sie etwas über das neue System?* Eine Schulungsfolie oder ein Bildschirmfoto macht den Entwurf viel besser. Ohne Datei hat die KI nur den alten
   Text und das Modell: welches System, welche Rolle, welche Daten. Menüs und Schaltflächen des neuen Systems kennt sie nicht.
4. Bestätigen Sie, was gesendet wird, und wählen Sie **Entwurf erstellen**.

Die Überarbeitung öffnet sich mit ihren **Änderungen**: Neues ist unterstrichen, Entferntes durchgestrichen. Zum Korrigieren wählen Sie darunter
**Text**. Darüber weist **Entwurf der KI** auf Sätze mit einer Zahl, einem Betrag oder einer Grenze hin, die jetzt fehlen oder anders lauten. Einen Testfall lassen Sie genauso überarbeiten.

![Die überarbeitete Anweisung zum Anlegen einer Bestellung im Editor. Darüber zählt der Bereich Entwurf der KI zwei offene Punkte, zeigt zwei Sätze mit Zahlen, die sich geändert haben, jeweils bisher und im Entwurf, und einen Widerspruch zwischen dem alten Text und dem Modell](../../img/ai-revision-de.png "Eine Überarbeitung für das neue ERP: Zwei Punkte sind offen.")

## Testfälle vorschlagen lassen

Bevor eine Änderung live geht, sollte jemand jeden Schritt ausprobiert haben, und die Ausnahmen auch.

1. Wählen Sie **Testfälle entwerfen**: im Bereich neben dem Diagramm des Prozesses, unter **Anleitungen**, oder in **Betroffene Dokumente** unter
   **Geänderte Prozesse**.
2. **Was noch offen ist** zeigt, welche Schritte kein Testfall beschreibt. Das ermittelt C4visual selbst, ohne KI.
3. Lesen Sie, was gesendet wird: der Prozess, seine Anweisungen, die Anleitungen zu seinen Systemen und seine Testfälle. Ruft ein Schritt einen anderen Prozess auf,
   gehen auch dessen Anweisungen mit; jede steht dort mit ihrem Prozess. Bestätigen Sie und wählen Sie
   **Testfälle vorschlagen lassen**. Die Vorschläge warten auf dieser Seite des Prozesses, nicht unter **Ihre Entwürfe**.
4. Wählen Sie aus, was Sie behalten, und gehen Sie zum Bearbeiten. Ein guter Testfall für eine Ausnahme ist mehr wert als fünf für den Normalfall.
5. Korrigieren Sie die Texte und speichern Sie sie zusammen.

![Die Seite Testfälle entwerfen für Procure-to-Pay: Die KI schlägt einen Testfall für eine gestörte Übergabe zwischen den beiden ERP-Systemen vor, ein Ergebnis ist offen](../../img/ai-test-cases-de.png "Ein Vorschlag für eine Ausnahme. Eines seiner Ergebnisse ist offen.")

::: tip Viele Ergebnisse sind offen?

Das ist kein Fehler. Die KI darf ein erwartetes Ergebnis nur eintragen, wenn sie einen Ihrer Texte als Quelle nennt. Vergleichen Sie beides
selbst, C4visual tut das nicht. Gibt es keinen solchen Text, also keine Anweisung, keine Systemanleitung, keinen Testfall und auch keine Anweisung eines Prozesses, den ein Schritt aufruft, sind alle Ergebnisse offen. Schreiben Sie zuerst die Anweisungen, oder tragen Sie die Ergebnisse selbst ein.
:::

## Einen Prozess aus Anweisungen entwerfen lassen

Sie haben Anweisungen, aber keinen Prozess dazu? Die KI kann den Prozess daraus entwerfen, in einem Interview, wenn Ihr Admin das eingeschaltet
hat. Wie es geht: [Ein Interview zu Anleitungen](interview.md#ein-interview-zu-anleitungen).

## Einen Entwurf prüfen, bevor Sie ihn freigeben

Die KI kann sich irren und trotzdem sicher klingen. Lesen Sie den Entwurf deshalb neben der echten Maske, nicht nur am Schreibtisch.

| Prüfen Sie | Warum |
|---|---|
| *Offene Punkte* | Sie beginnen mit *Offen:*. Dafür hat die KI keine Quelle gefunden. Schreiben Sie die Antwort an die Stelle der Zeile, oder nehmen Sie die Zeile heraus. Der Dialog zum Speichern zählt, was übrig ist |
| *Zahlen*: Grenzen, Beträge, Fristen | Eine falsche Ziffer liest sich so gut wie die richtige |
| **Sätze mit Zahlen haben sich geändert**, bei einer Überarbeitung | C4visual vergleicht selbst, ohne KI, und zeigt Sätze mit einer Zahl, die fehlen oder anders lauten: bisher und jetzt. Gilt die Regel noch, und ist sie noch vollständig? Nicht jede Änderung wird gefunden, und nie eine Regel ohne Zahl, zum Beispiel *immer zu zweit*: Vergleichen Sie die Grenzen auch selbst, auch wenn dort nichts steht |
| *Transaktionscodes, Menüs, Schaltflächen, Meldungen* | Sie müssen so heißen wie in der Maske. Nach einem Systemwechsel ist keine der alten mehr sicher |
| *Sätze, die einleuchten* | Die KI ergänzt Schlüsse, die in keiner Ihrer Dateien stehen, zum Beispiel einen weiteren Schritt in einem Testfall. Lassen Sie sie nur stehen, wenn sie stimmen |
| *Namen von Personen* | Sie gehören nicht in eine Anweisung. Schreiben Sie die Rolle |
| **Widersprüche zum Modell** | Entweder ist die Datei veraltet oder das Modell. Finden Sie heraus, was von beiden, und korrigieren Sie auch das |
| **Sätze, die sich an eine KI richten** | Jemand hat sie in die Datei geschrieben, damit eine KI etwas anderes tut. Die KI soll ihnen nicht folgen. Prüfen Sie den Entwurf besonders genau, und fragen Sie, woher die Datei kommt. Steht der Hinweis nicht da, heißt das nicht, dass die Datei harmlos ist |
| *Bilder* | Zeigt das Bild die heutige Maske? Eine Überarbeitung lässt das alte vielleicht weg: Fügen Sie ein neues ein |
| *Den Schritt, zu dem er gehört*, bei einem Testfall | Prüft er wirklich diese Schritte, und sagt jedes erwartete Ergebnis, was man sehen kann? Teilen Sie einen Fall, der zwei Dinge auf einmal prüft |

Dann **Speichern …** und **Speichern und freigeben**. Damit sagen Sie: *Dieser Text stimmt für den Schritt, wie er heute ist*
([Was eine Freigabe aussagt](keep-your-department-current.md#was-eine-freigabe-sagt)). Sind Sie nicht sicher, speichern Sie ihn als Vorschlag, dann
liest ihn eine zweite Person. Wer ihn prüft, sieht **Mit KI entworfen**.

## Ein Beispiel: Der Einkauf bekommt ein neues ERP

Im Szenario `scenario/soll-2027` des Beispielunternehmens legt der Einkauf seine Bestellungen in einem neuen ERP an. Die Anweisung *Bestellung anlegen* und
ihr Testfall beschreiben noch das alte. Ein Key-User des Einkaufs lässt beide überarbeiten, ohne Datei. Aus dem Modell entnimmt die KI, dass das neue
ERP jede Bestellung an das heutige weitergibt. Den Rest lässt sie offen:

| Der Entwurf ließ offen | Der Einkauf schrieb |
|---|---|
| *Heißt der Menüpunkt im neuen ERP auch Bestellung anlegen?* | *Im neuen ERP heißt der Menüpunkt Neue Bestellung.* |
| *Welche Meldung zeigt das neue ERP, wenn der Lieferant nicht freigegeben ist?* | *Ist der Lieferant nicht freigegeben, meldet das neue ERP, dass er für dieses Werk gesperrt ist.* |

Dann lässt sich der Key-User einen Testfall für eine Ausnahme vorschlagen: Die Übergabe zwischen den beiden Systemen ist gestört. Woran der Einkauf das
merkt, ist ebenfalls offen, und das Projektteam muss es herausfinden. Nach der Freigabe stehen alle drei in **Betroffene Dokumente** auf **Fertig**.

Im Beispielunternehmen hat die Texte noch niemand überarbeitet. Wo die Entwürfe eingeschaltet sind, können Sie es selbst ausprobieren.
Die Texte hier sind ein Beispiel: Ihr Entwurf wird anders lauten und vielleicht andere Punkte offen lassen.

## Wie es weitergeht

- [Arbeitsanweisungen einbringen](work-instructions.md): das ganze Projekt, vom Laufwerk bis zum Go-live.
- [Eine Anweisung schreiben, die hilft](write-instructions.md): wie ein guter Text aussieht.
- [KI-Assistent](../operate/ai-assistant.md): für Admins: Schalter, Grenzen, Kosten und was vorher zu vereinbaren ist.
