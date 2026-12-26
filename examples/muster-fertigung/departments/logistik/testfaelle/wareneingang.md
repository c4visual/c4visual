## Ausgangslage

Testsystem, angemeldet als Lagermitarbeiter/in. Eine freigegebene Bestellung liegt vor.

## Testdaten

Bestellung 4500001234, Material 100-200, Menge 50.

## Schritte

| Schritt | Erwartetes Ergebnis |
|---|---|
| Lieferschein scannen | Die Bestellung wird mit Menge 50 angezeigt |
| Menge 48 eintragen und buchen | Der Wareneingang hat die Menge 48, die Bestellung bleibt offen |
| Ware einlagern | Der Bestand des Lagerplatzes steigt um 48 |
