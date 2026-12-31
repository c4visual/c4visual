# Stopping

`src/stopping.ts` (#1060) is the only place that waits when the server stops. A hung volume, database or mail server must not keep it open until Docker or Kubernetes ends it by force after 30 seconds.

**One timetable** (`STOP_UNTIL`), counted from the beginning, instead of a limit for each wait. So its last number is how long a stop takes at most, whatever hangs and however many services there are.

| Until | What | After that |
|---|---|---|
| 0 s | `stopping.first`: end what open requests hang on (jobs of the knowledge container, AI drafts, reports, interview turns, the check of the AI connection). Nobody waits for these | an error is logged, the others go on |
| 18 s | The saves that run (`RequestMemory`) and all open requests. Then the server closes, and connections without a request end | warning, the connections are cut |
| 22 s | Saves that began meanwhile and whose connection is gone (#1022), 7 s at most | warning |
| 23.5 s | The services, one after the other, the last registered first. Each gets half of what is left, so one that hangs leaves time to the others | warning with the service's name |
| 26 s | Saves that still run, 7 s at most; then none begins any more | warning |
| 27 s | `afterClose`: the database | warning |

- What is not needed is not waited for: a server with nothing to do stops at once, and a service gets the time that the saves did not take.
- **A new service** is stopped with `stopping.onStop(name, stop)`, never with an `onClose` hook of its own. A new kind of open answer (a stream, a long poll) is ended with `stopping.first(end)`, which only aborts.
  `test/stopping.test.ts` refuses a `preClose` or `onClose` hook anywhere else, and compares the last number with the Compose files and the Kubernetes base (three seconds to spare). A new warning goes into `src/support/messages.ts`.
- **Connections:** the server is closed only after the requests are answered. Node's `close` ends every connection it takes for idle, also one whose answer it has whole but has not sent out yet, so a
  large answer over a slow line would arrive cut off. And it waits without a limit for one that a browser opened ahead and never used: `Stopping` ends those. While it waits, a new request gets 503.
  What the server cannot see: the end of a slow download that already lies in the buffers of the system is lost when the container ends, as before (tried in Docker: 1.5 of 3.9 MB arrived).
- **A request that takes longer than 18 seconds** loses its connection: a clone, a push or a download. A save goes on until 26 seconds, but its answer reaches nobody any more.
- **An older Compose file without `stop_grace_period`** gives the server 10 seconds. A normal stop needs far less; with a save that hangs it is killed there, as before.

**What a cut leaves** is what a kill leaves, since the process ends right after:

- **Before the branch moves:** nothing of the save. Its objects belong to no branch and git's own tidying removes them. The row in `direct_commit_intents` stays without effect; each start logs `direct commit intent has no matching Git receipt`.
- **After the branch moved:** the whole save is in git. The next start completes the record of the commit from its receipt, and proposals through the reconcile ([proposals](proposals.md)). The line in the audit log can be missing for a direct save.
- **While git moves the branch:** git's lock file stays, and the next start removes it (`removeStaleRepositoryLocks`).
- **A transaction in the database:** PostgreSQL rolls it back when the connection ends.
- **A service:** its next run after the start does the work again. A mail that went out and was not marked yet goes out a second time, as after a crash ([email notifications](email-notifications.md)).
- **The browser** gets no answer and says that nobody knows whether the save came in ([lost answers](lost-answers.md)).

Between the last limit and the end of the process the save may go on for a moment without services or database. Its error paths then find no database either: the only one that changes git (`commitOrUndo`) needs the database first.

Tests: `test/stopping.test.ts` with a clock of its own (`test/stop-clock.ts`), and one hanging save on the whole server in `test/request-memory.test.ts`.
