# Lohnbearbeitung mit Beistellung

**Transaktion:** `LOHN10` · **Menü:** Einkauf → Lohnbearbeitung → Bestellung anlegen

Bei der Lohnbearbeitung schickt man eigene Teile zu einem Betrieb, der daran arbeitet, zum Beispiel härtet oder beschichtet, und bekommt sie verändert zurück.

## Ablauf

1. Bestellung mit dem Positionstyp `L` anlegen. Das fertige Teil ist die Position, die beigestellten Teile stehen darunter.
2. Mit `LOHN20` den Versand der Beistellung buchen. Der Bestand gehört weiter uns, liegt aber beim Lieferanten.
3. Beim Wareneingang des fertigen Teils bucht das System die Beistellung automatisch aus.

## Beim Lohnbearbeiter liegt mehr, als dort sein dürfte

`LOHN30` zeigt die Beistellbestände je Lieferant. Ausschuss meldet der Lieferant; buchen Sie ihn mit `LOHN40` nach.
