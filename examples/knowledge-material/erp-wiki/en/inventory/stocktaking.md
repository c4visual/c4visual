# Stocktaking

**Transaction:** `INVE10` · **Menu:** Inventory → Stocktaking → Create Count List

## Procedure

1. Create the count lists by storage location. Choose **Freeze book stock**, so that postings during the count do not distort the result.
2. Print the lists. They show item and bin, but not the expected quantity.
3. Enter the counted quantities in `INVE20`.
4. Check the differences in `INVE30`. Order a second count for large ones.
5. Post the differences. This needs the role `LA_MANAGER`.

## Message LA-2210

*LA-2210: Item is frozen for stocktaking.* Someone tries to move an item whose count is not finished. Finish or cancel the count list. The message shows its number.

## Cycle counting

Instead of one count at the end of the year, items can be counted during the year: A items four times, B items twice, C items once.
