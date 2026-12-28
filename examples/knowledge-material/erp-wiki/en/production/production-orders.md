# Create and release a production order

**Transaction:** `FAUF10` · **Menu:** Production → Order → Create

When an order is created, the system copies the bill of materials and the routing of that day. Later changes of the master data do not reach the order. To take them over, choose **Read master data again** while the order is not released.

## Message PP-4010

*PP-4010: No valid routing found.* The item has no routing for the plant, the lot size or the date. Check *valid from* and the lot size range of the routing.

## Release

At the release the system checks materials and tools and prints the shop papers. An order with missing material can be released, but it carries the flag `MF`. See the [list of missing parts](missing-parts.md).

## Send to shop floor

Released orders go to the manufacturing execution system within five minutes.
