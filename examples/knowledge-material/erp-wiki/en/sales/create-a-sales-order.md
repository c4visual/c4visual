# Create a sales order

**Transaction:** `AUFT10` · **Menu:** Sales → Order → Create

## Steps

1. Enter the customer. Delivery address, currency and terms come from the customer master.
2. Choose the order type: `NO` normal order, `SE` series order with a schedule, `ER` spare parts, `KO` consignment.
3. Enter the number of the customer's own order. It is printed on every document.
4. Add the items. For configured items the configurator opens.
5. Save. The system then checks [credit](credit-limit-check.md) and [availability](delivery-date-and-availability.md).

## Copy instead of typing

**Create with reference** takes over a quotation, an older order or an invoice. Prices are determined again unless you tick *keep prices*.

## An item cannot be found

The search shows only items with the sales flag. Ask the people who maintain the item to fill in its sales tab.
