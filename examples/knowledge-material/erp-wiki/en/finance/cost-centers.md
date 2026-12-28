# Cost centers

**Transaction:** `KOST10` · **Menu:** Controlling → Cost Centers → Maintain

**Message:** *KR-6100: Cost center is locked for postings on this date*

A cost center has a period of validity and a lock per type of posting: actual costs, plan costs, commitments. The message names the one that failed.

## Solutions

- The department was dissolved: post to its successor. The field *successor* in `KOST10` names it.
- The posting date lies before the start of the cost center: correct the date or extend the validity to the beginning of the fiscal year.
- The lock was forgotten after the closing: controlling removes it.

## Distribute costs

`KOST40` distributes the costs of a service department, for example IT or canteen, by a key such as headcount or square metres. A distribution can be cancelled and repeated within the same period.
