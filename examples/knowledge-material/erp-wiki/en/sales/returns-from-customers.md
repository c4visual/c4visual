# Returns from customers

**Transaction:** `RETO10` · **Menu:** Sales → Returns → Create

## Steps

1. Create the return with reference to the delivery. The system checks that no more comes back than was shipped.
2. Send the return label to the customer. The number of the return is printed as a bar code.
3. When the goods arrive, post them into *returns stock*. They are not available for sale.
4. Quality decides: back to stock, rework or scrap.
5. Depending on the decision create a credit memo or a free replacement.

## Goods without a return number

Post them with `RETO15` to the collective customer and search for the sender by serial number. After 30 days the job `RETO_OPEN` reminds the responsible person.
