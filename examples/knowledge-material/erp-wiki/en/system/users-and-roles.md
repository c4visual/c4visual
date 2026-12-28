# Users, passwords and roles

**Transaction:** `BENU10` · **Menu:** System → Administration → Users

## Password forgotten

After five wrong attempts the user is locked until midnight. An administrator can unlock it at once and set an initial password, which must be changed at the first sign-in. With single sign-on the password is managed outside the ERP.

## Missing right

**Message:** *SY-9040: You are not authorized for this function.* Choose **Help → Last failed check** (`BENU53`) right after the message. The screen names the missing role. Send a screenshot of it to your administrator; without it the search takes much longer.

## Roles

A role bundles functions. Give roles to positions, not to persons, so that a new colleague gets the same rights. Two roles that must never meet in one person, such as creating suppliers and paying them, are listed in `BENU70`.
