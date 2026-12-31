## What it is for

A requirement becomes a purchase order, which the supplier receives and against which the goods receipt is posted.

## Before you start

- The supplier has been created in the ERP and is released for the receiving plant.
- The item has purchasing data: price, source of supply, lead time.

## Steps

![“Create purchase order” screen in the ERP with supplier, receiving plant, two lines and the Save button](picture:cadaa8d786fdeef9ed789e4079793e2cdab3f7e5298a2de608c4a63e8c0faed0)

1. In the ERP, open **Purchasing → Create purchase order** and choose the **Supplier**.
2. Choose the **Receiving plant**: main plant or assembly plant. It cannot be changed after saving.
3. For each line, enter **Item**, **Quantity** and **Delivery date**. The ERP suggests the price; if it differs from the quotation, clarify it with the supplier first.
4. **Save**. The ERP assigns the purchase order number.
5. For a net value of EUR 5,000 or more, print the approval sheet and submit it for signature. Below that, the purchase order goes to the supplier by EDI at once.

## If something does not work

- **EK-2140** when saving: the supplier is not released for the receiving plant. The system guide “ERP: known error messages” explains what to do.
- The suggested date is in the past: the lead time is missing in the purchasing data. Enter the date by hand and complete the purchasing data.
