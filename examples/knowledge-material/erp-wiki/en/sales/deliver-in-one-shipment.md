# Customers who want everything in one shipment

**Field:** *Complete delivery* in the order header (`AUFT20`)

If the flag is set, the order appears in the shipping worklist only when all its lines are available. No partial shipment can be created, not even by hand.

## Set the default

Maintain the flag in the customer master, tab *Shipping*. It is copied into new orders. Existing orders do not change.

## One part is missing and the customer needs the rest now

1. Agree on the partial shipment with the customer.
2. Remove the flag in the order header.
3. Create the delivery for the available lines.
4. The missing line stays open and is shipped later, with freight charged again unless you set *free of freight*.
