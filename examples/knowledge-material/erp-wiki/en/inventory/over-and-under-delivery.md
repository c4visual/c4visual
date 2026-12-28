# Too much or too little delivered

**Message:** WE-1240

Each order line has two tolerances in percent, one for more and one for less than ordered. The standard is 0 percent for more and 10 percent for less.

## The supplier sent more than ordered

When the counted quantity exceeds the upper tolerance, message WE-1240 stops the posting. Choose one of these ways:

- Keep the surplus: purchasing raises the quantity in the order, then post the receipt.
- Send it back: post the ordered quantity only and enter the rest as **return without receipt**.

## The supplier sent less than ordered

Post what you counted. If the missing part lies within the lower tolerance, the line is closed automatically. If it is larger, the line stays open and the rest is expected later. To close it anyway, set *Delivery completed*.
