# PVKZN: flag for price agreements

`X` means that the price of the line comes from an agreement and must not be changed by hand. `R` means that the agreement has ended, but the price was kept because the order is older. Blank: no agreement.

The flag is set by the system. If a buyer needs another price for a line with `X`, the line has to be deleted and entered again without the number of the agreement.
