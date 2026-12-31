## Starting point

Test system of the WMS with handheld scanner, signed in as Goods Receiving. Purchase order 4500012866 is released and open.

## Test data

Delivery note LS-88214, line 10: LA-6208, 200 pieces ordered, 120 pieces delivered.

## Steps

![Handheld scanner before and after posting 120 of the 200 pieces ordered](picture:73e0155676d3d2081a563309d454daf0b6ecba666fe33e256b7a6b87bc1d677b)

| Step | Expected result |
|---|---|
| Scan the delivery note | Purchase order 4500012866 appears with open lines |
| Open line 10, enter 120 | The field **Remainder** appears |
| Choose Expect remaining delivery and post | The goods receipt is posted for 120 pieces, a label is printed |
| Open the purchase order in the ERP | Line 10 is partially delivered, 80 pieces are open |
| Scan the delivery note once more | The WMS reports that it has been posted already |
