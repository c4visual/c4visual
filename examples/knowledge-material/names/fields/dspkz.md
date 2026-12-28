# DSPKZ: planning indicator

`DSPKZ` stands in almost every table that carries an item, but only the planning run reads it. Everywhere else it is a copy for reports.

| Value | Meaning |
|---|---|
| `A` | planned by orders |
| `V` | planned by consumption |
| `K` | kanban, not planned at all |
| blank | taken from the material group |

Change it in the planning tab of the item only. A value written directly into another table is overwritten in the next night. When the copies differ, start the job `DSP_SYNC`.
