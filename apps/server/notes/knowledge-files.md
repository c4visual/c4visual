# The states of a file in an upload

What becomes of each file of an upload (`knowledge/files.ts`, `knowledge/aside.ts`, the page's `file-queue.ts` and `file-state.ts`). The rest of an upload is in [knowledge.md](knowledge.md), the way of the
bytes in [knowledge-jobs.md](knowledge-jobs.md).

**Only a file read to its end replaces the one read last** (#934). Everything else changes what is to come or what went wrong. Three things are kept apart: what is there (server), what is to come (page, then server), and why the last one was not taken.

| | What is there | What is to come | Row on the server |
|---|---|---|---|
| **W** | nothing | not sent | `waiting` |
| **R** | nothing | is being read | `reading` |
| **G** | read, or kept from the state in use | nothing | `read` |
| **F** | nothing | nothing | `failed` with a `reason` |
| **L** | nothing | nothing | `left-out` |
| **G+W** | read | another one waits in the page, or the same one for another reading | `read` |
| **G+R** | read, set aside | is being read | `reading`, with `before.old` |
| **G+F** | read | nothing | `read` with a `reason` |

"=": nothing changes. "–": cannot happen.

| | W | R | G | F | L | G+W | G+R | G+F |
|---|---|---|---|---|---|---|---|---|
| Another one chosen | W | R, then sent | G+W | W | L | G+W | G+R, then sent | G+W |
| The same one chosen | = | = | = | `needed-again`: W | = | = | = | `needed-again`: G+W |
| Sent again by a button | W | – | G+W | W | W | G+W | – | G+W |
| Taken back | – | – | – | – | – | G or G+F | – | – |
| Left out | L | refused | L | L | = | L | refused | L |
| Bytes begin | R | – | – | – | – | G+R | – | – |
| Breaks off, or cannot be read | – | F | – | – | – | – | G+F | – |
| Read to its end | – | G | – | – | – | – | G, the new one | – |
| State used | left behind | refused | in use | left behind | left behind | refused | refused | in use, and the question names it |
| Server stopped | = | F | = | = | = | = | G+F | = |

- **Set aside** (`aside.ts`): a name stands once in a state, so the pages of the file before get a mark before key, address, `parent` and `below` when the bytes of the next one begin. They stay rows of the state: whatever lets go of pages finds them (taking one out for good, a deleted source, the tidying). What the row
  said goes into `before.old`, and `end` reads that under the lock, since a correction or a page taken out for good may have changed it meanwhile. Success deletes them, failure takes the mark off, each in one transaction with the row, so a stop of the server leaves one of the two.
- **Nobody sees or counts them.** The numbers of the state are without them from `begin` on. Whoever reads `knowledge_state_pages` of a prepared state asks whether a file may be read meanwhile and then takes `notAside`; so far that is the tree and `count`. An address with the mark is none that a request may name.
  A state is used only while no row says `reading`, so none comes into use with such a page.
- **Limits:** pages, texts and the pictures of one state count as if the old file had gone (`textsSetAside`, `before.old.pictureBytes`), so what fitted before fits still; the database holds one file more for a moment. What is set aside is counted when a limit is reached and not remembered, since a page may be taken out for good meanwhile (#1001). A picture both files show costs the new one nothing when it comes, so the pictures are counted once more at its end (`isOverPictures`). The pictures of the whole install (`limit-all-pictures`) count both: that limit is the disk's.
- **A look at the files ends what a stop left behind** (`tidied`): a row that says `reading` while nobody fills the state. It is asked again under the lock of the state, so two looks do it once. „Nobody fills it“ needs three questions, in this order (`isBeingFilled`): the demo (`fillHere`), a file on its way (its job is made only after the row), a job.
- **A place for a file that is read bars „use“** (#946, `expected`), also from another window. One that waits in a page without a place is known to that page alone: it shows no button, and when the state is decided on elsewhere it names the files that were not sent (`unsent`).
- **`copyConfirmed` of a row is history** (#944): what was said about the file that was sent last. It is never a permission for the next one; the page keeps that with the file itself.
