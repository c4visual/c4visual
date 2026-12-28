# VRSTS: Versandstatus

`VRSTS` läuft nur vorwärts. Zurück geht es allein über das Storno der Lieferung.

| Wert | Bedeutung |
|---|---|
| `10` | noch nicht kommissioniert |
| `20` | kommissioniert |
| `25` | verpackt, Etikett fehlt |
| `30` | verladen |
| `40` | vom Spediteur bestätigt |

Bleibt eine Lieferung auf `25` stehen, hat der Etikettendruck nicht geantwortet. Das Etikett neu drucken, dann springt der Wert von selbst auf `30`.
