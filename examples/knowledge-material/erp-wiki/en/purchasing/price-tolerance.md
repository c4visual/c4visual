# Price differs from the agreed price

**Message:** EK-3310 · **Settings:** Purchasing → Settings → Tolerances (`EKTO10`)

When a buyer overwrites the proposed price, the system compares both values. In the standard a difference of up to 5 percent or 50 EUR per line gives a warning, anything above stops the order with *EK-3310: Price outside the tolerance*.

## Solutions

- The new price is correct and will stay: change the purchasing data first, then take the order out and enter the line again.
- The price applies once only: choose the price type **one-time price** and enter a reason. The line is then released by the purchasing manager.
- The price per 100 pieces was entered as a price per piece: correct the *price unit*. This is the most frequent cause.

The tolerance for supplier invoices is a separate one, see [invoice does not match](../finance/invoice-does-not-match.md).
