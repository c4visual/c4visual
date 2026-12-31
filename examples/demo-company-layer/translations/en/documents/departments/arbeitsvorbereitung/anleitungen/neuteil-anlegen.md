## What it is for

A new part can only be ordered, produced and sold once every department has filled in its fields.

## Mandatory fields

| Who | Tab | Mandatory fields |
|---|---|---|
| Engineering | Basic data (from the PLM) | Part number, designation, unit of measure, material grade, weight |
| Production Engineering | Planning | Procurement type, planner group, planning type, lot size, lead time, storage location |
| Production Engineering | Routing | only for in-house parts: routing |
| Purchasing | Purchasing | only for purchased parts: supplier, price, minimum quantity |
| Shipping and Export | Foreign trade | Commodity code, country of origin |
| Spare Parts Sales | Sales | Spare part indicator, price group |

## Steps

![Planning tab of a new part in the ERP, the mandatory fields are yellow and marked with an asterisk](picture:4c98cf201622792c87f7fef58f69f0cf8bfc8544e426ec92eadcb0172f7a58cc)

1. Engineering releases the item and its bill of materials in the PLM. Shortly afterwards the item is in the ERP, marked **still blocked**.
2. Fill in the **Planning** tab. Mandatory fields are yellow and marked with an asterisk.
3. For in-house parts, assign the routing; for purchased parts, inform Purchasing.
4. Wait until the Foreign trade and Sales tabs are filled in. **Check** shows which fields are still missing.
5. **Release for use**. Only then can the item be used in purchase orders and production orders.

## If something does not work

- The item does not appear in the ERP: check in the PLM whether the item **and** the bill of materials are released.
- **EK-3075** in the purchase order: the purchasing data is still missing.
