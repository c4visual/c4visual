# Confirm production quantities

**Transaction:** `RUEM10` · **Menu:** Production → Confirmation → Enter

A confirmation reports good quantity, scrap and times of an operation. The last operation posts the finished goods into stock.

## Message PP-4120

*PP-4120: Confirmed quantity exceeds the order quantity.* The standard allows 10 percent more. Check whether the previous shift has already confirmed the same quantity.

## Correct a wrong confirmation

A confirmation cannot be overwritten. Cancel it with `RUEM90` and enter it again. Material withdrawn by backflushing is returned to stock automatically.

## Final confirmation is missing

As long as nobody sets *final confirmation*, the order stays open and keeps its reserved capacity and material. `RUEM40` lists orders whose full quantity was reported, but which were never closed.
