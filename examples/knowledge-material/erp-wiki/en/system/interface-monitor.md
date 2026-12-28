# Interface monitor

**Transaction:** `SCHN10` · **Menu:** System → Administration → Interfaces

**Message:** *SY-9210: Message queue is stopped*

All data exchanged with other systems pass through queues. The monitor shows one line per partner system and direction, with the number of waiting messages.

## A queue is stopped

Queues work strictly in order. One faulty message at the front holds back everything behind it.

1. Open the queue and look at the first message in red.
2. Read its error text. Often a master record is missing on the receiving side.
3. Correct the cause and choose **Process again**.
4. Choose **Skip** only if the message is not needed. It cannot be brought back.

## Nothing arrives, but no error is shown

Look at the time of the last message. If the partner system sends nothing, the fault lies there.
