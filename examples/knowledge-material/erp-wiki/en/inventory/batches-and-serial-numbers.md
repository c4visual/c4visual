# Trace batches and serial numbers

**Transaction:** `CHAR30` · **Menu:** Inventory → Traceability → Where Used

Traceability answers two questions after a defect was found:

- **Downwards:** Which raw material went into this product?
- **Upwards:** Which customers received products that contain this batch?

## Start a trace

Enter item and batch, or a serial number, and choose the direction. The result is a tree. **Export affected deliveries** creates a list with customer, delivery note and quantity for a recall.

## Requirements

The trace is complete only when the batch was entered at every goods issue. Lines without a batch are marked with a question mark.

## Block a batch

`CHAR20` sets a batch to *restricted*. It can no longer be picked, reserved or shipped. Stock that has already been picked has to be stopped by hand.
