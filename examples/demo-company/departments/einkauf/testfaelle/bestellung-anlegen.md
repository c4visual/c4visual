## Ausgangslage

Testsystem des ERP, angemeldet als Einkäufer/in. Der Lieferant 70125 ist für das Stammwerk freigegeben, der Lieferant 70288 nicht für das Montagewerk.

## Testdaten

| Feld | Wert |
|---|---|
| Lieferant | 70125 Musterlager GmbH |
| Lieferwerk | Stammwerk |
| Position 10 | LA-6208, 200 Stück |
| Position 20 | LA-6310, 80 Stück |

## Schritte

![Ausgefüllte Maske „Bestellung anlegen“ mit einem Nettowert von 1.882,00 EUR](picture:9d700f3a19c51c67ccd9f2771bb55b48d9f5bb4e6dd871e4c5979b43b4c8ac6c)

| Schritt | Erwartetes Ergebnis |
|---|---|
| Bestellung mit den Testdaten erfassen | Das ERP schlägt beide Preise vor, der Nettowert ist 1.882,00 EUR |
| Sichern | Eine Bestellnummer wird vergeben |
| Bestellung erneut öffnen | Das Lieferwerk ist gesperrt, beide Positionen sind da |
| Zweite Bestellung: Lieferant 70288, Lieferwerk Montagewerk, sichern | Die Meldung EK-2140 erscheint, nichts wird gesichert |
| Menge der Position 10 auf 2.000 ändern, sichern | Der Nettowert liegt über 5.000 EUR, die Bestellung wartet auf die Freigabe |
