# Skonto nachträglich gewähren oder zurückfordern

Zahlt ein Kunde nach Ablauf der Frist und zieht trotzdem Skonto ab, bleibt auf der Rechnung ein kleiner Rest offen.

## Den Rest ausbuchen

Bis zur Toleranz von 2 Prozent, höchstens 25 EUR, bucht der Zahlungseingang den Rest von selbst als Skonto. Darüber entscheidet die Buchhaltung in `ZAEI10`:

- **Kulanz:** Haken **Skonto anerkennen** setzen.
- **Nachfordern:** Rest offen lassen. Er läuft in den nächsten Mahnlauf.

## Beim Lieferanten Skonto nicht verlieren

Der Zahlungslauf zahlt so spät wie möglich, aber noch innerhalb der Skontofrist. Dafür muss das Feld **nächster Lauf** stimmen. Steht dort ein zu spätes Datum, zahlt das System heute; steht dort ein zu frühes, geht Skonto verloren.
