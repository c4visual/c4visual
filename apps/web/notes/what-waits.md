# What waits: „Zu erledigen“ (#573)

`features/waiting/`: `WaitingPanel` is the one component for Mein Bereich (`scope` a department) and the tab at „Prüfung“ (`waiting-page.tsx`, `scope`
`experts`). The server decides what is in it ([its note](../../server/notes/what-waits.md)); the panel only words it and links to where each entry is settled.

- **Who sees it** (`queries.ts`): `seesWaiting`, `seesExpertsWaiting`, both only where `showsEditEntries(audience)`. The page of the tab follows the role.
- **Fresh:** both queries lie under `PROPOSALS_QUERY_KEY`, so every change of a proposal asks again. „Gilt weiterhin“ (`refreshStandings`) and what is done with a report
  call `refreshWaiting`. The list's key holds the commit of the page, and it is never taken from memory without asking. While `complete` is `false` it is asked for again soon.
- **The number** at „Mein Bereich“ (`useWaitingCount`) has the badge of „Prüfung“ and its interval, and is asked for again after each list, so the two agree.
- **`unread`** (#959): versions whose texts or reports the server could not read. The open one gets a sentence instead of „Nichts wartet.“, the others share one line. No 0 stands in the title while something is not known.
- **The unconfirmed texts** link to „Anleitungen“ by `places`, one list and one state each. The links have no number: the page shows confirmed and approved
  texts of that state as well.
- **A report** leads to `?rail=instructions` on a process page: its rail is collapsed in most browsers, and the reports stand at its foot. Whether only the step is gone
  decides the place, never the model of the list's version.
- **A knowledge source without a system** (#660) is settled in the row itself (`features/knowledge/homeless-source.tsx`): moved to a system or module of the open version,
  or deleted. The buttons stay busy until the row is gone.
- **A knowledge source to look after** (#663) leads to the page of its system, where its panel has the buttons („Hinweis schließen“ for a failed update); when the open
  version does not have the system, in the version the server names, and the row says which.
- In Management mode a KeyUser of the department gets one line with a button (`WaitingHiddenNote`), since the weekly mail leads there.
- The page shows one department, the number and the mail count all of the viewer: `OtherDepartment` names the others.
- Several buttons read the same, so each one's accessible name ends with its entry.
- **„Gilt weiterhin“ holds for the text somebody has seen** (#1046). The list loads itself again every minute and names only a person and a day, so a text that was changed twice on one day looks the same. `seen-standing.ts` keeps the seal
  the list showed first, or that of the text on its page (`StandingNote`), as long as the page of the browser is open. With another seal the row says so and offers only „Lesen“; read, it can be confirmed again.
  A text that is loaded over the one being read is not counted as read, nor over one that stood there from an earlier visit: its page says that it changed, and „Neuen Stand gelesen“ comes before „Gilt weiterhin“.
- After „Gilt weiterhin“ the row goes and the focus moves to the heading (`useFocusAfterCard`).
- „Zu prüfen“ in Mein Bereich groups by `findingGroups` (`my-area-data.ts`): the area of the code.

Tests: `test/waiting.test.tsx`; two people: `e2e/writes/what-waits.spec.ts`.
