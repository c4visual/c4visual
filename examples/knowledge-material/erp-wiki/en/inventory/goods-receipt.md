# Goods receipt for a purchase order

**Transaction:** `WEIN10` · **Menu:** Inventory → Goods Receipt → For Purchase Order

The goods receipt raises the stock and tells accounting that the supplier may be paid.

## Steps

1. Enter the order number or scan the delivery note.
2. The system proposes all open lines. Untick what has not arrived.
3. Enter the counted quantity and the storage location.
4. Post. The system prints labels when the item is managed in batches.

## Messages

- **WE-1120:** *Purchase order is not released.* The goods arrived before the approval. Put them into the blocked area. The receipt can be posted as soon as the order has been released.
- **WE-1240:** *Quantity is larger than ordered*, see [too much or too little delivered](over-and-under-delivery.md).
- **WE-1310:** *Delivery note number has already been used.* The same delivery was probably posted before.

## Stock in quality inspection

Items with the inspection flag go to inspection stock. They cannot be used for production before the inspection has been closed.
