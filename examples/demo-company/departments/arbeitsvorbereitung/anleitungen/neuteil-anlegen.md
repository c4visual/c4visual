## Wofür

Ein Neuteil lässt sich erst bestellen, fertigen und verkaufen, wenn jede Abteilung ihre Felder gefüllt hat.

## Pflichtfelder

| Wer | Reiter | Pflichtfelder |
|---|---|---|
| Konstruktion | Grunddaten (aus dem PLM) | Teilenummer, Benennung, Mengeneinheit, Werkstoff, Gewicht |
| Arbeitsvorbereitung | Disposition | Beschaffungsart, Disponentengruppe, Dispositionsart, Losgröße, Lieferzeit, Lagerort |
| Arbeitsvorbereitung | Arbeitsplan | nur bei Eigenfertigung: Arbeitsplan |
| Einkauf | Einkauf | nur bei Kaufteilen: Lieferant, Preis, Mindestmenge |
| Versand und Export | Außenhandel | Warennummer, Ursprungsland |
| Ersatzteilvertrieb | Vertrieb | Ersatzteilkennzeichen, Preisgruppe |

## Schritte

![Reiter Disposition eines Neuteils im ERP, die Pflichtfelder sind gelb und tragen einen Stern](picture:a2eca2de924f8c8bf4aef1585a95cbab24e3941aa4167edee21c07a17d6202c4)

1. Die Konstruktion gibt Material und Stückliste im PLM frei. Kurz darauf steht der Artikel mit dem Vermerk **noch gesperrt** im ERP.
2. Den Reiter **Disposition** füllen. Pflichtfelder sind gelb und tragen einen Stern.
3. Bei Eigenfertigung den Arbeitsplan zuordnen, bei Kaufteilen den Einkauf informieren.
4. Warten, bis Außenhandel und Vertrieb gefüllt sind. **Prüfen** zeigt, welche Felder noch fehlen.
5. **Zur Verwendung freigeben**. Erst jetzt finden Bestellung und Fertigungsauftrag den Artikel.

## Wenn etwas nicht klappt

- Der Artikel erscheint nicht im ERP: Im PLM nachsehen, ob Material **und** Stückliste freigegeben sind.
- **EK-3075** bei der Bestellung: Die Einkaufsdaten fehlen noch.
