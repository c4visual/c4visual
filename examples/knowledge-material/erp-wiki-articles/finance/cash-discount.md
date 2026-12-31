# Grant a cash discount afterwards or claim it back

If a customer pays after the discount period and still deducts the cash discount, a small remainder stays open on the invoice.

## Write off the remainder

Up to the tolerance of 2 percent, at most 25 EUR, posting the incoming payment writes off the remainder as a cash discount automatically. Above that, accounting decides in `ZAEI10`:

- **Goodwill:** tick **Accept cash discount**.
- **Claim it:** leave the remainder open. It goes into the next dunning run.

## Do not miss a supplier's cash discount

The payment run pays as late as possible, but still within the cash discount period. For this the field **next run** must be right. If the date there is too late, the system pays today; if it is too early, the cash discount is lost.
