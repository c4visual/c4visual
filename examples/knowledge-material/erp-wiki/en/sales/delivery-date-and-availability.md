# Delivery date and availability check

**Message:** *VK-0520: Requested date cannot be confirmed*

For each line the system looks for free stock, planned receipts and, if there is neither, the replenishment lead time. The result is the confirmed date.

## Read the result

`AUFT35` explains line by line how the date came about: stock, reserved quantity, receipts, lead time.

## Get an earlier date

- Take a quantity that is reserved for a less urgent order: **Reassign** in `AUFT35`. The other order loses its date, and its clerk receives a notification.
- Split the line and deliver a first part.
- Ask planning to bring the production order forward, then choose **Check again**.

## Fix the date

With **Fix date** later planning runs leave the confirmed date alone. Otherwise it is recalculated every night.
