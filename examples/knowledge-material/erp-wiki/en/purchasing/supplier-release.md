# Supplier release

**Transaction:** `LIFR30` · **Menu:** Purchasing → Supplier → Release

A new supplier starts with the status *in review*. Nobody can order from it until it has been released.

## The standard process

1. Purchasing fills in the general data, the bank details and the terms of delivery.
2. Any buyer with the role `EK_BUYER` opens `LIFR30` and sets the release. No second person is needed in the standard.
3. One release is valid for **all plants**. The release per plant is an option in the settings (*Purchasing → Settings → Release per plant*).

In the standard an order for a supplier in review is not lost: when the buyer leaves the screen it is parked automatically, and it continues by itself on the evening of the day the supplier is released.

## Take a release back

Set the status *blocked* and enter a reason. Orders that already exist stay valid and can still be received. New orders end with message [EK-2140](error-ek-2140.md).

> Companies often tighten this process. Ask your own purchasing department which rule applies.
