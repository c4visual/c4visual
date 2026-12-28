# Record is being edited by another user

**Message:** *SY-9015: Record is locked by user …*

While someone changes a document, it is locked for everyone else. You can display it, but not change it.

## What helps

1. The message names the user. Ask the person to save or leave the screen.
2. If the person has already gone home, the lock ends when the session ends, at the latest after 90 minutes without input.
3. After a crash of the program the lock can remain. An administrator deletes it in `SPER10` (*System → Administration → Locks*).

## Before deleting a lock

Make sure that the session really has ended. If two people write to the same document, the changes of one of them are lost.

## You lock yourself

This happens when the same document is open in two windows. Look at the task bar.
