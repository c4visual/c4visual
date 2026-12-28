# Move stock between plants

**Transaction:** `UMLG10` · **Menu:** Inventory → Transfer → Between Plants

## One step or two steps

With the **one-step** transfer the stock leaves plant A and arrives in plant B at the same moment. Use it when the plants share one site.

With the **two-step** transfer the sending plant posts the issue, the goods are then *in transit*, and the receiving plant posts the arrival with `UMLG20`. Use it when a truck is on the way for hours or days.

## Goods that never arrive in the system

`UMLG30` lists everything in transit with its age. Entries older than three days usually mean that the arrival was not posted.

## Value

Between plants of the same company the goods move at the standard price. Between two companies the system creates an internal order and an invoice.
