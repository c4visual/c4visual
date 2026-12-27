# What waits: „Zu erledigen“ (#573)

`features/waiting/`: `WaitingPanel` is the one component for Mein Bereich (`scope` a department) and the tab at „Prüfung“ (`waiting-page.tsx`, `scope`
`experts`). The server decides what is in it ([its note](../../server/notes/what-waits.md)); the panel only words it and links to where each entry is settled.

- **Who sees it** (`queries.ts`): `seesWaiting`, `seesExpertsWaiting`, both only where `showsEditEntries(audience)`. The page of the tab follows the role.
- **Fresh:** both queries lie under `PROPOSALS_QUERY_KEY`, so every change of a proposal asks again. „Gilt weiterhin“ (`refreshStandings`) and what is done with a report
  call `refreshWaiting`. The list's key holds the commit of the page, and it is never taken from memory without asking. While `complete` is `false` it is asked for again soon.
- **The number** at „Mein Bereich“ (`useWaitingCount`) has the badge of „Prüfung“ and its interval, and is asked for again after each list, so the two agree.
- **The unconfirmed texts** link to „Anleitungen“ by `places`: one list and one state each, so a link shows as many as it says.
- The page shows one department, the number and the mail count all of the viewer: `OtherDepartment` names the others.
- Several buttons read the same, so each one's accessible name ends with its entry.
- After „Gilt weiterhin“ the row goes and the focus moves to the heading (`useFocusAfterCard`).
- „Zu prüfen“ in Mein Bereich groups by `findingGroups` (`my-area-data.ts`): the area of the code.

Tests: `test/waiting.test.tsx`; two people: `e2e/writes/what-waits.spec.ts`.
