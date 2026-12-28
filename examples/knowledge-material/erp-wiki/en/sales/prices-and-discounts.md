# How the sales price is found

**Transaction:** `PREI10` · **Menu:** Sales → Master Data → Prices

The system searches from the special to the general and stops at the first hit:

1. price for this customer and this item
2. price for the customer group
3. price list in the currency of the order
4. general list price

Discounts are then subtracted in the order in which they stand in the pricing schema.

## Why did the customer get this price?

In the order line choose **Price analysis**. It shows each step, the records it found and the ones it skipped.

## Discount for a limited time

Enter a customer price or discount with *valid from* and *valid to*. The date of the order decides, not the date of the delivery. For shipments across the turn of the year set *price date = delivery date*.
