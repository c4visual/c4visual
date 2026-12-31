# Subcontracting with provided parts

**Transaction:** `LOHN10` · **Menu:** Purchasing → Subcontracting → Create Purchase Order

In subcontracting you send your own parts to a company that works on them, for example hardens or coats them, and get them back changed.

## Steps

1. Create a purchase order with the line type `L`. The finished part is the order line, the provided parts are listed below it.
2. Post the shipment of the provided parts with `LOHN20`. The stock still belongs to us, but it is at the supplier's site.
3. With the goods receipt of the finished part, the system posts the provided parts out of stock automatically.

## The subcontractor holds more than it should

`LOHN30` shows the stocks of provided parts per supplier. The supplier reports scrap; post it afterwards with `LOHN40`.
