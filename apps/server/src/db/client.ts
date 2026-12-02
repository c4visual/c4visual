import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import type { LoadMonitor } from "../load-monitor.ts";

/** Connections of the pool at most. */
export const POOL_SIZE = 10;

/**
 * The pool's timeouts, so a database that hangs (a full disk, a lock, a frozen VM) turns
 * into errors, 503s (`isDatabaseUnavailableError`), instead of requests that never answer:
 * - `connectMs`: a new connection, and the wait for one of the pool's `POOL_SIZE`.
 * - `statementMs`: PostgreSQL cancels a statement that runs longer (`statement_timeout`), which
 *   also ends its wait for a lock; the connection stays usable.
 * - `queryMs`: node-postgres gives up on a query the server never answered (`query_timeout`).
 *   Longer than `statementMs`, so a server that still answers cancels first.
 * - `idleInTransactionMs`: PostgreSQL ends a session that leaves a transaction open that long
 *   (`idle_in_transaction_session_timeout`), so a stuck request cannot hold its locks for good.
 *   Longer than the interview provider's 120 s deadline: no transaction spans a provider call, and
 *   one that ever did would not be cut by this.
 */
export const DATABASE_TIMEOUTS = {
  connectMs: 5_000,
  statementMs: 30_000,
  queryMs: 40_000,
  idleInTransactionMs: 300_000,
} as const;

/** Any Drizzle PostgreSQL database: node-postgres in production, PGlite in tests. */
export type Database = PgDatabase<PgQueryResultHKT>;

export interface DatabaseConnection {
  readonly db: NodePgDatabase;
  /** Called for errors of idle pooled connections (e.g. a database restart). */
  onError(listener: (error: Error) => void): void;
  close(): Promise<void>;
}

export interface ConnectDatabaseOptions {
  /**
   * `false` for the startup's migration (main.ts): one connection without statement, query and
   * idle timeouts, since a migration of a large table may run longer than any request should.
   * The connect timeout stays.
   */
  readonly statementTimeouts?: boolean;
}

/**
 * Creates a connection pool with {@link DATABASE_TIMEOUTS}. Connects lazily, on the first query.
 * A `monitor` counts each request's waits for a connection and the time it holds one.
 */
export function connectDatabase(
  url: string,
  monitor?: LoadMonitor,
  options: ConnectDatabaseOptions = {},
): DatabaseConnection {
  const bounded = options.statementTimeouts !== false;
  const pool = new Pool({
    connectionString: url,
    max: bounded ? POOL_SIZE : 1,
    connectionTimeoutMillis: DATABASE_TIMEOUTS.connectMs,
    ...(bounded
      ? {
          statement_timeout: DATABASE_TIMEOUTS.statementMs,
          query_timeout: DATABASE_TIMEOUTS.queryMs,
          idle_in_transaction_session_timeout: DATABASE_TIMEOUTS.idleInTransactionMs,
        }
      : {}),
  });
  monitor?.watchPool(pool, POOL_SIZE);
  return {
    db: drizzle({ client: pool }),
    onError: (listener) => {
      pool.on("error", listener);
    },
    close: () => pool.end(),
  };
}
