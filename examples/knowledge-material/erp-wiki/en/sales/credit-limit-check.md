# Credit limit check

**Transaction:** `KRED40` · **Menu:** Sales → Credit → Blocked Orders

**Message:** *VK-0410: Credit limit exceeded*

The system adds open invoices, delivered goods without an invoice and the open orders of the customer. If the sum is above the limit, the new order is saved with a delivery block.

## Release a blocked order

1. A person with the role `FB_CREDIT` opens `KRED40`.
2. The screen shows limit, exposure and the payment history of the last twelve months.
3. Choose **Release once** for this order, or raise the limit with `KRED20`.

The block also disappears by itself when the customer pays and the nightly job `KRED_REORG` has run.

## Exclude a customer from the check

Set the risk class `0`. Use this for affiliated companies only.
