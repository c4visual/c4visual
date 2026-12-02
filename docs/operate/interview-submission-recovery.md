# Interview submission recovery

<p class="lead">What happens when the answer to „Send proposal“ in an interview never arrives, and what IT does about it.</p>

When a department head sends an interview's draft, C4visual records what they confirmed before
it writes anything. If the connection drops, the browser closes or the server restarts in the
middle, the submission is not lost and not sent twice: C4visual finishes it, or puts it back for
review, on its own.

Sending needs no AI: it works with the assistant switched off, without a key and over budget.

## What the person sees

| Message | Means | They do |
|---|---|---|
| „Submission is being checked. Do not create another proposal.“ | C4visual is finishing or checking the submission | Wait, and open the interview again later |
| „The response was interrupted. Check the submission status before taking another action.“ | The answer did not arrive; the outcome is unknown | Open the same interview again and send the same draft again. It is never sent twice. |
| „Proposal sent“ with its number | The submission went through | Nothing |
| The review summary again | Nothing was written; the accepted draft is kept | Review the summary and confirm it again |
| „The submission could not be verified. IT must check this attempt. No successful submission is claimed.“ | C4visual could not prove what happened | Tell IT |

## What C4visual does by itself

At startup and then once a minute, C4visual looks at every submission that did not finish:

- **Nothing was written yet:** it lets the person send again. Their accepted draft stays; they
  review and confirm it once more.
- **The change was written, but its proposal is incomplete:** it checks that the written change is
  exactly the confirmed one and finishes the proposal. The person sees it as sent.
- **It was already complete:** it shows the same proposal again. It never creates a second one,
  and never gives a proposal number twice.
- **It cannot prove the outcome** (the content is missing, differs or comes from somewhere else):
  it leaves it alone, keeps it private and, after the cleanup period, marks it as unresolved and
  removes the interview's text.

It never repairs content it cannot verify, never changes `main` and sends nothing to the AI
provider.

## What IT does with an unresolved submission

1. **Keep both stores as they are.** Take a [backup](backup.md#take-a-backup) of the repository and
   the database together before you look further.
2. **Do not force a retry.** Do not delete submission rows, turns or usage, and do not mark a
   submission complete in the database: that breaks the record of what the person confirmed.
3. **Check the department's open proposals** in the app. If the change arrived as a proposal, an
   Expert reviews it as usual. If it did not, ask the person to start a new interview, or to make
   the change with the forms in **My area**.
4. **After a restore**, restore the repository and the database as one matching pair: see
   [Interview recovery after restore](backup.md#interview-recovery-after-restore).
