## What it is for

The customer's purchase order becomes a sales order in the ERP. Production, shipping and the invoice depend on it.

## Before you start

- The purchase order matches the quotation. If it differs, clarify it with Sales first.
- The customer has been created.

## Steps

![“Create sales order” screen with order type, customer's purchase order, requested date and two lines](picture:3b97bf2c4ee93b3b7f92f99605c06dd98b99f1463dc36f35a6957a523b9d77be)

1. Open **Create sales order** with reference to the quotation and choose the **Order type**: single order, series order with call-off schedule or spare parts order.
2. Enter the customer's purchase order number under **Customer's PO**. Without it, some customers reject the invoice.
3. Enter the customer's **Requested date**, not your own suggestion. The ERP calculates the delivery date.
4. Compare type codes and quantities with the purchase order, then press **Save**.

## If something does not work

- **VK-0410** when saving: the credit limit is exceeded. The order is saved but blocked; accounts receivable decides.
- The type code is unknown: the variant is not in the modular system yet. Pass it on to Engineering.
