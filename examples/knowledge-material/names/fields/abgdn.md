# ABGDN: Abgangsgrund

Das Feld sagt, warum Ware das Lager verlassen hat. Es steht in jeder Bewegungstabelle und in allen Archivtabellen dazu.

| Wert | Grund |
|---|---|
| `01` | Verbrauch in der Fertigung |
| `02` | Lieferung an Kunden |
| `05` | Verschrottung |
| `09` | Muster, ohne Berechnung |

Werte ab `50` darf jede Firma selbst vergeben. Bei `05` verlangt das ERP zusätzlich eine Kostenstelle. Ein leeres Feld bedeutet: Die Bewegung kam über eine Schnittstelle ohne Grund.
