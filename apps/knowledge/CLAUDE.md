# apps/knowledge

The knowledge container ([ADR-0053](../../docs/adr/0053-knowledge-base-about-the-systems.md) §3, §4): an optional second
container that asks the server for jobs, reads what comes from outside and hands back what it read. It is the place where
hostile files are opened, so it holds nothing worth stealing: no database, no repository, no AI key, no open port, no
volume. Its only secret is the credential for its requests, and that opens nothing else.

## Run

```sh
pnpm --filter @c4visual/knowledge build     # dist/knowledge.mjs and dist/health.mjs, notices, list of components
C4V_KNOWLEDGE_SERVER_URL=http://127.0.0.1:3000 C4V_KNOWLEDGE_TOKEN=… node apps/knowledge/dist/knowledge.mjs
pnpm --filter @c4visual/knowledge test      # builds the bundles once, then runs them against a fake server
```

The server needs the same `C4V_KNOWLEDGE_TOKEN`, and both the same build. In Docker: `COMPOSE_PROFILES=knowledge`.

## Rules

- **It asks, the server never calls it.** Every request goes through `ServerClient` to the one configured address. The
  shapes stand in `packages/api-contract/src/knowledge-jobs.ts`; the server checks everything as foreign input
  ([its side](../server/notes/knowledge-jobs.md)).
- **It never imports `apps/server`,** and gets no variable, mount or route that leads to the company's data.
- **A job gets a `JobContext` and nothing else:** no address, credential or other job. It keeps nothing between two jobs.
- **To the internet there is one way** (`src/web/`, [notes/reading-a-site.md](notes/reading-a-site.md)): allowed hosts, checked addresses, and what a site
  forbids. Never a second one.
- **Nothing foreign in the log:** codes, numbers and names of errors only. An error's message may quote a file.
- **A server that is away is no failure:** the same batch is sent again until the server takes it or takes the job back.
  Only `lease-lost` drops a job.
- **A slow job sends a batch at least every 5 minutes,** however few pages it has: a site may ask for a long pause between two
  pages, and only batches and pictures count as progress. The renewal alone never does. A site that asks for longer pauses
  than that cannot be read this way.
- **The health check asks nobody.** `Pulse` knows until when each loop has to give a sign of life; a new step that may
  take longer says so with `alive`.

## Map

```
src/main.ts          entry: settings, one loop per lane, heartbeat, signals
src/config.ts        the variables, the build's version
src/server-client.ts the requests; Refused (a fixed code) and Unavailable (try again)
src/lane.ts          one loop: wait, work, renew, end
src/jobs/            one file per kind of job; job.ts is what a job may do
src/web/             a site on the internet: client.ts (the one way out), connection.ts, site.ts (what it forbids)
src/heartbeat.ts     Pulse and the file in /tmp; health.ts reads it (the image's HEALTHCHECK)
vite.config.ts       the bundles, notices and list of components (ADR-0033)
```

## Adding a kind of job

`KNOWLEDGE_JOB_KINDS` and its schemas (api-contract; the check of `knowledge_jobs.kind` needs a migration) → its handler in the server's
`knowledge-jobs/kinds.ts` → `src/jobs/<kind>.ts` and `work` in `src/lane.ts` → its name on the page for admins (i18n).
