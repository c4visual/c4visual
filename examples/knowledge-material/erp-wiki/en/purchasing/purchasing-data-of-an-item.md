# Purchasing data of an item

**Transaction:** `EKDA10` · **Menu:** Purchasing → Master Data → Purchasing Data

Purchasing data connect an item with a supplier: price, minimum quantity, order unit and planned lead time in days.

## Message EK-3075

*EK-3075: Item has no purchasing data* stops an order when the item was created without this tab. Add at least supplier, price, order unit and lead time and save the order again.

## Several suppliers for one item

Mark one of them as **preferred**. The [planning run](../production/planning-run.md) proposes this one. With quotas (`EKDA40`) you can split the demand, for example 70 to 30.

## The proposed date lies in the past

The system calculates today plus lead time. If the lead time is empty it takes zero days, and the check of the calendar then moves the date backwards to the last working day. Maintain the lead time to solve this.
