# Jobs of the knowledge container (ADR-0053 §3)

`knowledge-jobs/`, `routes/knowledge-jobs.ts` (what the container asks) and `routes/knowledge-container.ts` (what an
admin sees). The container is `apps/knowledge`; the shapes are in `packages/api-contract/src/knowledge-jobs.ts`.

**The container asks, the server never calls it.** A request for a job stays open for up to 25 s per lane (`wiki`,
`other`); a new job wakes it. Everything else names a job and its lease.

**Who may ask** (`guard.ts`, called by `auth/access.ts` before anything else). The routes below `/internal/knowledge` carry
`credential: "knowledge"`; the server does not start when a route below the prefix lacks it or one elsewhere has it. No cookie,
API token or OAuth token is looked at there, and the credential is an unknown token everywhere else. The order: credential,
version, a place among the requests of the moment, the lease; only then is a body read. So the credential alone gets nothing
expensive done.

**Leases** (`service.ts`, the one writer of `knowledge_jobs`):

- A run holds its job by the random `lease`. Only `watch()` takes it back, never the time by itself: `watch` knows whether
  anybody could have renewed it. After a gap in its own looks (a start, a database that was away) every run gets a full new
  lease, so a stop of the server is no failure of the container.
- A lease that ran out, or a job given up, counts one failure; a new batch sets the count to 0; the third in a row ends the
  job. A run that renews but sends nothing for 10 minutes loses the job (`stalled`), so nobody holds a lane for ever. One
  picture too many is no progress. A slow reader therefore sends a batch by time as well as by size (every 5 minutes at the latest),
  however few pages it holds; the renewal carries no counter, because the server could not check it. Without a credential on the server nobody looks after the jobs, so the start ends all open ones.
- **A file that passes through** (`passesInput`) is kept nowhere, so its job is never given out again: a stop on either side
  ends it with `file-needed-again`. At the start all of them end, the waiting ones, too.
- A job given to a request that has gone meanwhile goes back without a failure.

**A file that passes through** (`file-passage.ts`, #661): whoever has one asks for a place first, in a small request, and there
is one in the whole install. A refusal of the large request would not arrive everywhere: a proxy collects a whole upload before it passes any
of it on, and a browser that is still sending may show a broken connection. Then the server connects the sender's stream with the
container's `GET …/input`. The slower side sets the pace, and nothing is kept: 50 files of 100 MB raised the server's memory by 1 MB. The upload ends with
the last byte for the container; reading goes on as the job. A wrong length, 30 s of silence, a sender or container that leaves, and a stop of
the server all end the job at once with `file-needed-again`. A slow line counts as progress, because the server sees the bytes itself. A handler that streams an answer never returns the reply: one whose receiver has left would never settle.

**Every upload uses the same two steps.** Its own small request calls `requirePlace(app.knowledgeFiles, …)` with what the container learns
(`parameters`), the bytes it allows and the person; then the page sends the bytes to the one route `sendKnowledgeFile` (`routes/knowledge-uploads.ts`), which
knows nothing of what they are for. `subject` may be a function: it opens the prepared state when the file begins to come, and what it throws is the
answer. On the server each reader has an entry of its own in `fileJob` (`FileReaderHandler`).

**A kind of job** is a `KnowledgeJobHandler` (`kinds.ts`). It gets foreign input and answers "stored", "refused" or
"ended" (a limit is reached, so the job ends for good); the container learns a fixed code, never a reason in words. The
handler opens its transactions itself, because a check may take seconds, and runs the function it is handed (`Within`) as
the last step in them: that one counts the batch or ends the job, and throws when the run has lost it. So content and
number cannot drift apart. **Lock order:** first what the job fills, then the job's row. The entrance of #660 has the same
parameter (`within`). The same number again is answered as the first time. The row keeps parameters and a short memory
(`kept`), never a text or picture. `KnowledgeJobs.heldSubjects()` names the prepared states that are still being filled. A job that ended with
`limit` says little to people: the state it filled may still be used as an incomplete one, and the exact reason stands on that
state, so a page shows the state's reason, not the job's.

**Reading a site** (`sites.ts`, #662). Two kinds of job:

- `site-look` (lane `other`, so that nobody waits hours for it) asks what a site says before anybody starts; its answer stands in the job's `kept`. A start names a look, at most an hour old and with a yes, so nobody starts an address without having seen what the site says.
- `site` (lane `wiki`) fills a prepared state. **The server holds the list** (`knowledge_sites`, `knowledge_site_pages`): what is found is added, what is read or left out is done, and `next` gives the first 50 open ones. So a restart of
  either side loses nothing, and the container cannot bring a page the list does not have: `listed` must be on it, and the page's own address must belong to the site (`isPageOfSite`). The list goes with the end of the reading.
- **A MediaWiki over its interface** (`media_wiki` of the reading): only its own list adds articles, with number and revision, and no link does. `is_listed` says that the list is whole; without it no reading ends, or everything behind a list that broke off
  would count as gone. The number of an article is that of the list. A run that begins the list anew (`beginsList`) replaces what an earlier one told. `only_changed` (for #663): when the list is whole, and not before, an article in the very revision of the state in use goes in as `stays` and is never given out. One with pictures is (`keptArticles`, #822): with the
  licences that stand below them (`kept` of `next`, read by `creditsOf`), and the container answers `stays` or brings it anew. Nobody else can say `stays`. When it can bring only a part of the article, it says `without`: the server takes the pictures that have to go out of the text in use, which then looks as if they had not come (`withTextInUse`, `withoutPicturesOf`, #902). That goes in as a page with the pictures the page in use has; the entrance takes those without their being sent. With `unread` it speaks of an article that has changed and was not read (`before` of `next`, #911): counted as not read, and its text keeps the day and the revision it had. An article that lacks pictures which may come another day (`isOpen`) goes in as open: its revision gets a `+` (`openRevision`), so no list names it and the next update reads it once more. Then it rests, whatever came of that: when that update comes into use, and not before, `closeOpen` takes the `+` off in the very row, since it is no change of the page (`fingerprintOf` leaves it out). Only an article that could not be read stays open (`leftOpen`, #924). Pictures that were there and that their licence keeps out by now (`barred`) are counted in the
  report (`picturesGone`), and `knowledgeUpdates` tells them for the state in use.
  All that a look says of a wiki has to lie on the host of the start. Start address, choices and `licence` stay with the state in use, for the next reading.
- **A MediaWiki page by page:** the address of an article is made of its title, so it is the same in both ways. Two articles that claim one title are told by their number: the second keeps the address it was asked for under, or is counted. `skipped` is what is no article here; it is done without a word. An address of the list that led to an article with another one gets its number (`numbers`, #836) and outlives the list: links in texts name it.
- **Without a look** (for #663): `begin` starts for a `Preparer` with what `lastReading` says of the state in use; host and container are checked in it, and the container asks `robots.txt` afresh. The licence is written down in every run (`licence` of a batch, `null` when the site
  names none). `onRest` hears of every rest after its transaction (complete, failed, closed, stopped); what it throws changes nothing.
- **Reading it again** (`site-updates.ts`, #663): `SiteUpdates` begins with `lastReading`, by a click or on the day of the schedule (`update_every`, `update_due_at` of the source; both empty until an Expert chooses). `run` looks every minute. What is due stays due until it has begun
  (`waitsFor`: host, container, an open state, another site), so it runs once afterwards; every start, also by a click, moves the day to a rhythm from now. An update of the schedule that came to a stop goes when the next one is due, unless a person has stopped it or let it go on (then one of its jobs has a person);
  `update_halted_at` keeps since when it comes to nothing, for „Zu erledigen“, until an update is in use or a person acts.
  `KnowledgeEntrance.settleUpdate` uses a complete one by itself or writes down in `held_for` why an Expert decides; `onRest` calls it, and `run` finds what a restart has left. A first reading is no update (`is_update`) and never goes live by itself.
  **Another licence asks for the basis again, whoever began the reading** (#1017): `licencesOf` (`knowledge/entrance.ts`) is the one rule, for `use`, which takes a basis only then (#1000), for `holdsOf`, and for `held` of `knowledgeUpdates`, which the page follows. It needs both states read from a site;
  one that was not told is the same as one without name and address. At one address a name that a reading page by page lacks is no other licence, since only the interface of a MediaWiki tells it; one that the interface tells no more is, as it is for the pictures it covered (`coveredBy`, compared in the container). `putInUse` takes the name of the state before along, so that another one that comes back is seen. `held.isUpdate` says whether the state would have gone live by itself. While a site is read the answer is `settling`, whoever began it: the page must not take it for the last word. In the audit log what the schedule does has no actor.
- What belongs to a reading says `isPageOfReading` (api-contract) on both sides.
- One runs in the whole install (`knowledge_jobs_site_idx`). Start, stop and go on change the reading, its job and the audit event in one transaction or in the lock order above.
- **A reading that stops keeps its state `filling`:** stopped by a person (`by_person`), closed by the site (`closed`) or failed. „Weiterlesen“ adds a new job for the same state, with `hasRead` once it has a page; the same job given out again has it, too. Whether it reads just now says the
  job, never a column. One nobody goes on with goes after 30 days (`tidy.ts`).
- **The tree comes at the end** (`parentsByAddress` in `knowledge/tree.ts`): a page's parent is the nearest one above it by address, and pages come in any order. That holds for an end by a limit as well (`Ending` of the entrance).
- The hosts (`C4V_KNOWLEDGE_HOSTS`) are checked here only to say no early and in words. The container goes by its own list.

**Presence** (`presence.ts`): the last contact in memory, and at most once a minute in `knowledge_container`, so that "not
reachable since" survives a restart. What was only read from there says nothing of now: for `KNOWLEDGE_AWAITED_MS` after the start (`onListen`) the
answer is `awaited`, until somebody asks, and `isHere` counts only what this process has heard (#937). `state` keeps its meaning, since what may start a job goes by it. The version must match exactly, commit included, for builds from a checkout.
**While one of the two is updated** and the other not yet, the page says so without calling it a fault, no job is given out, and one
whose lease runs out meanwhile waits again without counting a failure.
Somebody who asks with a wrong credential, or while the server has none, is mentioned on the page for 10 minutes and only until
the right one is seen; anybody who reaches the port can cause that. The log has one line when it begins and one with the number of
requests when it is over. What a stranger or a container that was taken over can make
the server log or write is held back by `Seldom`. A request counts as over with its answer or its connection (`whenOver`): Node
emits no `close` for an answer that still waited behind another one on the same connection.

**Shutdown:** `preClose` answers the waiting requests at once; without it `app.close()` would wait for them.

The health route of the server knows nothing of the container. The self-test's picture is cleaned like every other one and not stored.
