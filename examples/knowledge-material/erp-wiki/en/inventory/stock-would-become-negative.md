# Stock would become negative

**Message:** LA-2010

The system refuses a goods issue when the storage location holds less than the quantity to be withdrawn.

## Usual causes

- The goods are on the shelf, but their receipt has not been posted.
- The parts lie at another storage location according to the system. `BEST_UEB` in the menu *Inventory → Stock Overview* shows all locations of an item.
- Parts were taken without a document, and the book stock is wrong. A [count](stocktaking.md) of the single item corrects it.
- Backflushing at the confirmation of a production order takes the quantity from the bill of materials, and the bill of materials is wrong.

## Allow it for a while

An administrator can allow negative stock per storage location. The stock value is not reliable during that time, so the vendor advises against it.
