# ZZ_LIEFPR: append field for the supplier check

Fields that start with `ZZ_` are appended by the company to a table of the vendor. `ZZ_LIEFPR` in the supplier table holds the date of the last check against the sanctions lists.

If it is older than 180 days, the nightly job sets the supplier to *in review*, and new orders stop. Purchasing repeats the check and the job enters the new date. Never enter the date by hand: the auditors compare it with the log.
