# /BEI/LAGPL and other names with slashes

Tables and programs whose name starts with `/BEI/` belong to the add-on package *Warehouse Plus* of the vendor, not to the ERP itself. They exist only where the package has been installed.

- `/BEI/LAGPL`: storage bins with height class and zone. It replaces the table `LAGERPLATZ`, which is no longer updated once the package is active.
- `/BEI/LAGZO`: zones and their temperature.
- `/BEI/LAGPR`: rules for finding a bin.

In a report join `/BEI/LAGPL` over plant and bin. The zone alone is not unique.
