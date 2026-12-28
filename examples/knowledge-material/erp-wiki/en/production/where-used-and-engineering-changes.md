# Where is a part used? Replace it on a date

**Transactions:** `STUE30` where-used list, `STUE50` mass change

## Where-used list

Enter a component and get all assemblies that contain it, on one level or up to the finished product. Expired bills of materials are hidden unless you tick *show history*.

## Replace a component from a certain date on

1. Create a change number with the date from which it applies.
2. Open `STUE50` with the old and the new component.
3. Select the assemblies and run the simulation.
4. Run the change. Before the date the old component is used, afterwards the new one.

## Use up the old stock first

Choose *use up* instead of a fixed date. The planning run switches to the successor as soon as the old part is gone.
