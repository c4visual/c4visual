// Entry point: `pnpm --filter @c4visual/server dev` (watch) or `start`. Reads apps/server/.env if
// present (see apps/server/.env.example; compose passes the root .env, see .env.example), opens
// (or creates) the company repository, checks git (2.38 or newer), removes ref lock files a
// killed git left, waits for the database (bounded retries), migrates it on a connection of its
// own (refusing a database a newer version migrated) and listens (the proposal reconcile runs on
// ready). Run with
// `--import ./src/resolve-hooks.ts` (the scripts do) so Node can load the TypeScript sources of
// the workspace packages. A refused configuration prints `configErrorReport`.

import { buildApp } from "./app.ts";
import { type Config, ConfigError, configErrorReport, loadConfig } from "./config.ts";
import { connectDatabase } from "./db/client.ts";
import { databaseStartupHint } from "./db/errors.ts";
import { migrateDatabase } from "./db/migrate.ts";
import { waitForDatabase } from "./db/wait.ts";
import { LoadMonitor } from "./load-monitor.ts";
import {
  openRepository,
  removeStaleRepositoryLocks,
  requireSupportedGit,
} from "./model/repository.ts";

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(configErrorReport(error));
      process.exit(1);
    }
    throw error;
  }
}

const config = readConfig();
const workspace = await openRepository(config.repoPath).catch((error: unknown) => {
  const reason = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Cannot open the repository C4V_REPO_PATH=${config.repoPath}: ${reason}\n`);
  return process.exit(1);
});
await requireSupportedGit(workspace).catch((error: unknown) => {
  const reason = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Cannot start: ${reason}\n`);
  return process.exit(1);
});
// Slow answers are logged with the event loop's lag and the pool's waits.
const loadMonitor = new LoadMonitor();
const database = connectDatabase(config.databaseUrl, loadMonitor);
// The pool closes after every close hook of the app, which may still write to the database.
const app = await buildApp(config, {
  db: database.db,
  workspace,
  loadMonitor,
  afterClose: () => database.close(),
});
database.onError((error) => app.log.error({ err: error }, "database connection error"));

try {
  // A git process killed inside a ref update leaves its lock file; nothing else writes
  // the repository before the server listens.
  await removeStaleRepositoryLocks(workspace, app.log);
  // The first connection: a fresh volume's PostgreSQL may not answer yet (initdb), so the
  // migration retries with a bounded backoff. The migrator reads drizzle/ before it connects (a
  // missing folder fails at once) and applies the pending migrations in one transaction, on a
  // connection of its own without the pool's statement timeouts: a migration of a large
  // table may run longer than any request should.
  const migration = connectDatabase(config.databaseUrl, undefined, { statementTimeouts: false });
  migration.onError((error) => app.log.error({ err: error }, "database connection error"));
  try {
    await waitForDatabase(() => migrateDatabase(migration.db), {
      onRetry: (error, attempt, delayMs) =>
        app.log.warn({ err: error, attempt, delayMs }, "database not reachable yet, retrying"),
    });
  } finally {
    await migration.close();
  }
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  // The classic first-install failures in plain words (a refused password, a missing database,
  // an unreachable host), beside the error's code.
  const hint = databaseStartupHint(error, config.databaseUrl);
  app.log.fatal({ err: error }, hint === null ? "startup failed" : `startup failed: ${hint}`);
  await app.close();
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, "shutting down");
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error({ err: error }, "shutdown failed");
        process.exit(1);
      },
    );
  });
}
