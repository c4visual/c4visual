## Ausgangslage

Testsystem des LVS mit Handscanner, angemeldet als Wareneingang. Die Bestellung 4500012866 ist freigegeben und offen.

## Testdaten

Lieferschein LS-88214, Position 10: LA-6208, bestellt 200 Stück, geliefert 120 Stück.

## Schritte

![Handscanner vor und nach der Buchung von 120 der 200 bestellten Stück](picture:e887b375b026263624cfd281cda0ee99416620922363bf3cdb9584b729cd76e7)

| Schritt | Erwartetes Ergebnis |
|---|---|
| Lieferschein scannen | Die Bestellung 4500012866 erscheint mit offenen Positionen |
| Position 10 öffnen, 120 eintragen | Das Feld **Rest** erscheint |
| Nachlieferung erwarten wählen und buchen | Der Wareneingang ist über 120 Stück gebucht, ein Etikett wird gedruckt |
| Bestellung im ERP öffnen | Position 10 ist teilweise geliefert, 80 Stück sind offen |
| Den Lieferschein noch einmal scannen | Das LVS meldet, dass er schon gebucht ist |
