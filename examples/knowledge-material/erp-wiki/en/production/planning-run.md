# The planning run (MRP)

**Transaction:** `DISP01` · **Menu:** Production → Planning → Run

The run compares stock, orders and forecasts with the demand and creates proposals: planned orders for parts made in-house, requisitions for parts that are bought.

## Which run to use

| Run | Contents | Duration |
|---|---|---|
| Net change | items with changes since the last run | minutes |
| Regenerative | all items | hours, at night only |

## An item gets no proposal

Check these points in the planning tab of the item:

- The planning type is `ND` (no planning).
- The item is locked or has reached the end of its life.
- A safety stock of zero and no demand within the horizon.
- The demand is covered by an old production order that will never be finished. Close such orders.

## Too many exception messages

Filter by planner group and start with *bring forward*. *Postpone* can wait.
