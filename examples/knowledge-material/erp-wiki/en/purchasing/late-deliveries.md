# Chase late deliveries

**Transaction:** `LIEV20` · **Menu:** Purchasing → Monitoring → Late Deliveries

The list shows all order lines whose confirmed delivery date has passed and that have not been received in full.

## Send reminders

Select the lines and choose **Send reminder**. The system writes one e-mail per supplier with all its lines, in the language of the supplier master. There are three levels; the text of each level is a template.

## Remind automatically

Schedule the job `EK_REMIND` for every working day. It reminds two days before the date, on the date and five days after it. A supplier can be excluded with the flag *no reminders* in its master data.

## Record a new date

When the supplier names a new date, enter it as *confirmed date* and leave the original date as it is. The supplier rating compares the two.
