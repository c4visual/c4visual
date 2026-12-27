## Wofür

Aus einem Bedarf wird eine Bestellung, die der Lieferant erhält und gegen die der Wareneingang bucht.

## Voraussetzungen

- Der Lieferant ist im ERP angelegt und für das Lieferwerk freigegeben.
- Das Material hat Einkaufsdaten: Preis, Bezugsquelle, Lieferzeit.

## Schritte

![Maske „Bestellung anlegen“ im ERP mit Lieferant, Lieferwerk, zwei Positionen und der Schaltfläche Sichern](picture:9d700f3a19c51c67ccd9f2771bb55b48d9f5bb4e6dd871e4c5979b43b4c8ac6c)

1. Im ERP **Einkauf → Bestellung anlegen** öffnen und den **Lieferanten** wählen.
2. **Lieferwerk** wählen: Stammwerk oder Montagewerk. Es lässt sich nach dem Sichern nicht mehr ändern.
3. Je Position **Material**, **Menge** und **Liefertermin** eintragen. Den Preis schlägt das ERP vor; weicht er vom Angebot ab, erst mit dem Lieferanten klären.
4. **Sichern**. Das ERP vergibt die Bestellnummer.
5. Ab 5.000 EUR Nettowert das Freigabeblatt drucken und zur Unterschrift geben. Darunter geht die Bestellung sofort per EDI an den Lieferanten.

## Wenn etwas nicht klappt

- **EK-2140** beim Sichern: Der Lieferant ist für das Lieferwerk nicht freigegeben. Was hilft, steht in der Systemanleitung „ERP: bekannte Fehlermeldungen“.
- Der vorgeschlagene Termin liegt in der Vergangenheit: Die Lieferzeit in den Einkaufsdaten fehlt. Termin von Hand eintragen und die Einkaufsdaten ergänzen.
