# Create a purchase order

**Transaction:** `BEST10` · **Menu:** Purchasing → Purchase Order → Create

A purchase order commits the company to buy goods or a service from a supplier. You can enter it by hand or build it from an approved [purchase requisition](purchase-requisitions.md).

## Steps

1. Enter the supplier. The system proposes currency and terms of payment from the supplier master.
2. Choose the receiving plant. It applies to all line items and is fixed once the order has been saved.
3. Add one line per item with quantity and delivery date. The price comes from the [purchasing data](purchasing-data-of-an-item.md) or from a [framework agreement](framework-agreements.md).
4. Choose **Check**. Messages in red stop the order, yellow ones do not.
5. Choose **Save**. The order receives its number.

## Header and line fields

| Field | Required | Remark |
|---|---|---|
| Supplier | yes | Must be released for the plant, see [EK-2140](error-ek-2140.md) |
| Receiving plant | yes | Fixed after saving |
| Our reference | no | Printed on the order |
| Account assignment | for services | Cost center or project |

An order that is not finished can be kept with **Park**. A parked order has no number yet and is not sent to anyone.
