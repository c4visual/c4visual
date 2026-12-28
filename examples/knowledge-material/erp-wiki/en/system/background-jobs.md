# Background jobs

**Transaction:** `JOBS10` · **Menu:** System → Administration → Jobs

## Schedule

A job consists of a program, a variant with its settings, a start time and a user under whose rights it runs. Choose *repeat* for daily or weekly jobs.

## Message SY-9100

*SY-9100: Job was terminated.* Open the job in `JOBS10` and read its log from the bottom up. Frequent reasons:

- The user of the job was locked or lost a right. Use a technical user that belongs to no person.
- The job before it was still running and held the data.
- The variant contains a fixed date from last year. Use a relative date such as *first day of the month*.

## Restart

Not every job may simply be started again. The column *Restart* says `yes`, `no` or `after clean-up`.
