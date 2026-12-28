# Change or withdraw a purchase order

**Transaction:** `BEST20` · **Menu:** Purchasing → Purchase Order → Change

Quantities, dates and prices can be changed as long as the line has not been received in full.

## What happens after a change

- The order returns to the status *in approval* when its net value rises by more than the tolerance of the release strategy.
- The supplier receives an amendment that lists only the changed lines.
- The supplier and the receiving plant cannot be changed. Set the deletion flag on all lines and enter a new order instead.

## Close a line that will never arrive

When the supplier delivers less and the rest is no longer needed, set **Delivery completed** on the line. The open quantity disappears from the [planning run](../production/planning-run.md) and from the list of late deliveries.

## Withdraw the whole order

Use **Edit → Deletion flag**. This is only possible while nothing has been received and no invoice has been entered. The number stays in the system and is not used again.
