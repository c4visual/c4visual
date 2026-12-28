# Open and close posting periods

**Transaction:** `PERI10` · **Menu:** Finance → Settings → Posting Periods

**Message:** *FB-5005: Posting period is not open*

The posting date of a document decides its period. If the period is closed, nothing can be posted into it, in no module.

## What to do as a user

Change the posting date to a day in the current month. The document date may remain in the past. If the posting really belongs to the old month, ask accounting to open it.

## What to do as an accountant

`PERI10` has one interval for everybody and a second one for a group of authorized people. During the closing leave the old month open in the second interval only.

## Calendar

A new fiscal year needs its periods and number ranges before the first posting. The job `FB_YEAR_OPEN` creates both; run it in December.
