# What waits: „Zu erledigen“ (#573)

`waiting/service.ts` and `routes/waiting.ts` (`waiting`, `waitingCount`): the list of a department (`for=org:lager`) or of the Experts
(`for=experts`), the number at „Mein Bereich“, and what the weekly mail counts.

**It decides nothing and records nothing.** Who approves a proposal says `proposals/approval-answers.ts`, how a text stands
`documents/standing.ts`, who answers for a report `reader-reports/owner.ts`, whether a department has a KeyUser
`auth/department-keyusers.ts`. One snapshot of all of it (`read`) serves every question; `foundIn` picks a list from it.

**Whose turn a proposal is** depends on its author as well (`hasOtherKeyUser`): one by the only KeyUser of a department stands in the list of the Experts and
in the department's. For reports and texts a department with one KeyUser has somebody.

**A new kind of entry** is a member of `WaitingEntry` (`packages/api-contract/src/waiting.ts`), its place in `WAITING_KINDS`, a
function beside `proposalsIn`, `reportsIn` and `textsIn`, and a row in the web's `waiting-panel.tsx`; the mail has a text for each kind. `ref` may be
`null`: then it belongs to no version. Never a second list beside this one.

**A knowledge source without a system** (#660) stands in the list of the Experts of every version (`ref: null`). `KnowledgeAnchors.look` says which
([knowledge.md](knowledge.md)); it reads versions, so a request waits `TEXTS_WAIT_MS` for it at most, then shows those last known that nobody has settled since (`still`), and says `complete: false` to the Experts. `elsewhere` and the weekly mail leave
the kind out: it can wait.

**A knowledge source to look after** (#663, kind `update`) stands there too, once for each source: `sourcesToUpdate` (`knowledge/updates.ts`) names those whose update
`failed`, whose reading came to a stop (`halted`), whose new state waits for a decision (`decide`; not in the minutes in which an update settles itself), whose update is `due` for more than a day, or whose last update is longer ago than the source allows (`outdated`), in that order. The time counts from
the last update, not from the edition as on its pages: an old manual that is still the newest gives nobody anything to do. Left out are what a person uploaded (only
that person can look into it), `outdated` and `failed` for a source that has ended, and a source without a system, which has its own entry. `version` names
one that has the system, the open one first (`KnowledgeAnchors.look`), `null` until that is known. A failed one goes with the next attempt, or when an Expert has seen it
(`refuseKnowledgeState`). `isMailed` (`mail/texts.ts`) keeps both kinds out of the mail.

**It compiles nothing inside a request.** `VersionTexts` (`version-texts.ts`) looks at the open versions one after the other, behind the
requests, and keeps what may wait. A request waits at most `TEXTS_WAIT_MS`, then has the older texts and `complete: false`; the client asks again.
- What is kept counts for its head and `DocumentApprovals.recordsAt(head)`: an update of one branch does not make the others old. After a click on „Gilt weiterhin“
  the other versions follow within `ELSEWHERE_MS`.
- A look that failed is no answer (`failed`): `complete` stays `false`, and it is tried again after a minute. After `MAX_FAILURES` in a row the
  version is left out, or one broken scenario would keep every list and mail waiting: older texts, which may help until then, go with it, unless they were read for this very head and
  these records (#948). The list names it (`unread`, #959), or it would say that nothing waits. The weekly mail says no word of it, but is told (`partial`): it keeps what it noted the week before, so nothing old is new once the version can be read. Reports are not left out: an open one stays open whatever the version, only its place may be an older one. One made since is missing meanwhile, so the version is `unread` as well (#967), at once and not only after the third time. When no report could be read at all, three times in a row, every version is.
- A state that is only a guess, right after a repository was adopted (`unsure`, #823), makes the version open as well (#912): `complete` stays `false`, and it is looked at again: the open one once a record was stored or after ten seconds, the others after half a minute. It does not stay so: a sweep that
  fails again and again counts as done after some tries.
- `textsAt` uses `compiledAside` and keeps no history, so twenty scenarios do not push out what the open pages need.

**How long until everything is known** (measured with 500 documents in 11 versions, 50 proposals and 22 reports): 1.4 s after a restart, and the first answer has
all of it. Only a proposal nobody has judged yet takes longer, about 0.25 s each, one after the other. When a target moves the last answers stay in the list meanwhile.

**Reports** come from `ReaderReportService.waiting`, which hands out all open ones: `isIn` is what keeps them to those who answer for them. The text never
leaves the service. A look that takes too long or fails leaves those last known in the list, and no second one starts beside it. A version that cannot be read rests for five minutes with its own last reports; those of the others stay up to date. `Places.at` keeps its answers, so a
poll loads no model. No address names a place.

**„Gilt weiterhin“** has a seal only while the step is as it was when the text came in: a later change is for the document's page to show.

**The ids of the mail** (`Found.ids`) leave the version of a text out, or a new scenario would make every text new.

Tests: `knowledge-updates.test.ts` (sources to look after), `waiting.test.ts` (what is listed and what makes it go, over REST), `waiting-versions.test.ts`, `waiting-speed.test.ts` (500 documents, 50 proposals,
four scenarios, with the answers about the proposals in the database, as an install has them).
