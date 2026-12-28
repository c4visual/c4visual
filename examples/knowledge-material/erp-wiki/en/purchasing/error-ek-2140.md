# EK-2140: Supplier is not released for the receiving plant

The message appears when you save a purchase order in `BEST10` or `BEST20`.

## Why it appears

The system looks for a valid release of the supplier for the plant in the order header. There is none in one of these cases:

- The supplier is new and still *in review*.
- The release per plant is switched on, and the supplier was released for another plant only.
- The release had an end date that has passed.
- The supplier was blocked by quality management.

## What to do

1. Open **Purchasing → Supplier → Display** and look at the tab *Release*. It lists plant, status and end date.
2. Ask a person with the right to [release suppliers](supplier-release.md) to add the missing plant.
3. Go back to the order and save again. If you have left the screen in the meantime, the order has been [parked](supplier-release.md) and continues by itself.

## Technical details

| Item | Value |
|---|---|
| Table | `LIEFERANT_FREIGABE` |
| Field | `FREIGABE_STATUS`, expected value `20` |
| Raised by | check routine `CHK_SUPPLIER_PLANT` |
