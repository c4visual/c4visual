# Supplier invoice does not match

**Transaction:** `REPR10` · **Menu:** Finance → Payables → Invoice Verification

**Message:** *FB-5230: Invoice blocked for payment, difference in quantity or price*

The system compares three documents: purchase order, goods receipt and invoice.

| Block | Meaning | Who solves it |
|---|---|---|
| `M` | quantity: more was invoiced than received | warehouse |
| `P` | price: higher than in the order | buyer |
| `T` | date: invoice before the agreed date | buyer |

## Release

`REPR40` shows all blocked invoices. A quantity block disappears by itself when the missing receipt is posted. A price block has to be released by the buyer, or the supplier sends a credit memo.

## Small differences

Differences up to 10 EUR are posted to a separate account without a block.
