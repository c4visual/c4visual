# Exchange rates

**Transaction:** `KURS10` · **Menu:** Finance → Settings → Exchange Rates

The system knows three types of rate: `M` average rate for postings, `B` bank buying rate and `P` planning rate, fixed for a year.

## Load rates every day

The job `KURS_IMPORT` reads a file with the rates of the day. If the file is missing, the last rate stays valid, and the job ends with a warning. No posting is stopped for that reason.

## A document has an old rate

The rate is fixed when the document is entered. In a purchase order the flag *fixed rate* carries it on to the invoice. Without the flag the invoice uses the rate of its own day, and the difference is posted to the account for exchange rate gains and losses.

## Revaluation at the end of the month

`KURS50` values open items in foreign currency at the rate of the closing day.
