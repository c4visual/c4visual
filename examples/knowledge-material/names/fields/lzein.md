# LZEIN: unit of the lead time

The number in a lead time field means nothing without `LZEIN`: `T` calendar days, `A` working days, `W` weeks, `S` hours.

The most frequent mistake after an import: `LZEIN` is empty, and the system then assumes **working days**. Ten calendar days become two weeks. Check it with the report `LZ_CHECK`, which lists items whose unit differs from that of their supplier.
