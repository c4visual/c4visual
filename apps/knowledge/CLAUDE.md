# apps/knowledge

The knowledge container ([ADR-0053](../../docs/adr/0053-knowledge-base-about-the-systems.md) §3, §4): an optional second
container that asks the server for jobs, reads what comes from outside and hands back what it read. It is the place where
hostile files are opened, so it holds nothing worth stealing: no database, no repository, no AI key, no open port, no
volume. Its only secret is the credential for its requests, and that opens nothing else.

## Run

```sh
pnpm --filter @c4visual/knowledge build     # dist/knowledge.mjs and dist/health.mjs, notices, list of components
C4V_KNOWLEDGE_SERVER_URL=http://127.0.0.1:3000 C4V_KNOWLEDGE_TOKEN=… node --disable-sigusr1 apps/knowledge/dist/knowledge.mjs
pnpm --filter @c4visual/knowledge test      # builds the bundles once, then runs them against a fake server
```

The server needs the same `C4V_KNOWLEDGE_TOKEN`, and both the same build. In Docker: `COMPOSE_PROFILES=knowledge`.

## Rules

- **It asks, the server never calls it.** Every request goes through `ServerClient` to the one configured address. The
  shapes stand in `packages/api-contract/src/knowledge-jobs.ts`; the server checks everything as foreign input
  ([its side](../server/notes/knowledge-jobs.md)).
- **It never imports `apps/server`,** and gets no variable, mount or route that leads to the company's data.
- **A job gets a `JobContext` and nothing else:** no address, credential or other job. It keeps nothing between two jobs.
- **A file from outside is opened in a process of its own only** (`src/reading/`), never in the program itself: empty environment, Node's
  permission switch, readable is its own program file, no SQLite (which writes files past the switch), a limit on its own working time, whole memory (60 % of the container's) and
  output. What it hands out is foreign input again. A new reader goes into `readers.ts`, and its packages into the notices of the image
  (`vite.config.ts`).
- **The search model runs in a process of its own, too** (`src/meaning/`, [its note](notes/search-model.md)): it needs native code, so it never shares a process with a reader, and it never runs while a file is read.
- **A list of tables and columns is never held whole** (`dictionary.ts`, `packed-text.ts`): it is read twice, first to count the rows of each table, then to hand each out with its last row. A CSV is packed while it arrives, so 3,000,000
  columns take 190 MB. A workbook has to be unpacked in memory and ends at 200,000, an `.ods` at 50,000.
- **The permission switch holds back neither the network nor signals** in Node 24. `closed-off.ts` takes both away in JavaScript, which stops a reader
  that misbehaves, not somebody who has broken out of one. The real wall is the firewall rule of the guide.
- **The program runs with `--disable-sigusr1`** and does not start without it: the signal opens Node's debugger, and whoever reaches that reads the
  credential.
- **When memory runs out the kernel ends the reading process,** not the program: the parent raises its `oom_score_adj`. On Kubernetes the kubelet
  may have the kernel end the whole container instead (`memory.oom.group`); the parent's own look every 50 ms comes first in most cases, and
  otherwise the job ends with `file-needed-again`. One part of its output is limited to 4 MB, because it stands in the program's own memory. `test/fixtures/prober.ts`
  is a process that misbehaves in every way we thought of; it is built for the tests only.
- **To the internet there is one way** (`src/web/`, [notes/reading-a-site.md](notes/reading-a-site.md)): allowed hosts, checked addresses, and what a site
  forbids. Never a second one.
- **Nothing foreign in the log:** codes, numbers and names of errors only. An error's message may quote a file.
- **A server that is away is no failure:** the same batch is sent again until the server takes it or takes the job back.
  Only `lease-lost` drops a job.
- **A slow job sends a batch at least every 5 minutes,** however few pages it has: a site may ask for a long pause between two
  pages, and only batches and pictures count as progress. The renewal alone never does. A site that asks for longer pauses
  than 2 minutes cannot be read this way.
- **The health check asks nobody.** `Pulse` knows until when each loop has to give a sign of life; a new step that may
  take longer says so with `alive`.

- **A reader takes the whole file, once** (`FileInput`): `whole()` for formats that are read from their end, `chunks` for lists far larger than the
  memory. One that stops earlier counts as failed. It awaits each part it hands out: what is faster than the server piles up in the process.

## Map

```
src/main.ts, run.ts  entry: settings, one loop per lane, heartbeat, signals
src/config.ts        the variables, the build's version
src/server-client.ts the requests; Refused (a fixed code) and Unavailable (try again)
src/lane.ts          one loop: wait, work, renew, end
src/jobs/            one file per kind of job (site.ts: the look at a site and its reading, media-wiki.ts: over the interface of a wiki); job.ts is what a job may do
src/reading/         a file from outside in a process of its own: read-file.ts (the parent), reader-process.ts (`reader.mjs`)
src/meaning/         the search model: loop.ts (texts and their numbers), model.ts (the parent), model-process.ts (`model.mjs`)
src/web/             a site on the internet: client.ts (the one way out), connection.ts, site.ts (what it forbids)
src/heartbeat.ts     Pulse and the file in /tmp; health.ts reads it (the image's HEALTHCHECK)
vite.config.ts       the bundles, notices and list of components (ADR-0033)
```

## Adding a kind of job

`KNOWLEDGE_JOB_KINDS` and its schemas (api-contract; the check of `knowledge_jobs.kind` needs a migration) → its handler in the server's
`knowledge-jobs/kinds.ts` → `src/jobs/<kind>.ts` and `work` in `src/lane.ts` → its name on the page for admins (i18n).
