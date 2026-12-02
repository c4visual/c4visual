// What a database error says about the database itself, by its codes: "not reachable
// yet" for the startup's retries (db/wait.ts), "unavailable" for a request's 503 (app.ts) and the
// plain startup message of the classic first-install failures (main.ts). Only codes and
// node-postgres's own fixed messages are read, never a server message, SQL text or a value.

import { DATABASE_TIMEOUTS } from "./client.ts";

/**
 * Error codes of a database that is not reachable yet: a refused, reset or timed-out connection,
 * a host that does not resolve yet (a container network still starting), and SQLSTATE 57P03
 * `cannot_connect_now` (starting up, shutting down, in recovery). Anything else, a wrong password
 * or a missing database for instance, fails at once.
 */
export const TRANSIENT_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "57P03",
]);

/**
 * Codes of a database that does not answer a running server: the transient ones, a network that
 * is gone, and the SQLSTATEs of a statement cancelled by `statement_timeout` (57014), a session
 * ended by `idle_in_transaction_session_timeout` (25P03) or by the server's shutdown or crash
 * (57P01, 57P02), too many connections (53300) and the connection exceptions (class 08).
 */
const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  ...TRANSIENT_CODES,
  "ENETUNREACH",
  "EPIPE",
  "57014",
  "25P03",
  "57P01",
  "57P02",
  "53300",
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
]);

/**
 * node-postgres's and pg-pool's own messages for a connection that was not there within
 * `connectionTimeoutMillis` (pg 8: pg-pool/index.js for a new connection and for the wait for
 * one of the pool's, lib/client.js for a client of its own). These errors carry no code: the
 * pool's timeout comes before the operating system's `ETIMEDOUT`, so this is what a host that
 * drops packets (a firewall, a paused VM) looks like.
 */
export const CONNECT_TIMEOUT_MESSAGES: ReadonlySet<string> = new Set([
  "Connection terminated due to connection timeout",
  "timeout exceeded when trying to connect",
  "timeout expired",
]);

/**
 * node-postgres's and pg-pool's own messages for a connection that timed out or broke; these
 * errors carry no code (pg 8: lib/client.js, pg-pool/index.js).
 */
const UNAVAILABLE_MESSAGES: ReadonlySet<string> = new Set([
  ...CONNECT_TIMEOUT_MESSAGES,
  "Connection terminated unexpectedly",
  "Connection terminated",
  "Query read timeout",
  "Client has encountered a connection error and is not queryable",
]);

interface ErrorFacts {
  readonly code?: unknown;
  readonly message?: unknown;
}

/**
 * The first match in an error graph: the error, its `cause` chain (Drizzle wraps driver errors)
 * and the `errors` of an AggregateError (node-postgres tries every address of a host), each
 * object once.
 */
function findInErrorGraph<T>(
  error: unknown,
  matches: (value: ErrorFacts) => T | undefined,
): T | undefined {
  const seen = new Set<unknown>();
  const visit = (value: unknown): T | undefined => {
    if (typeof value !== "object" || value === null || seen.has(value)) return undefined;
    seen.add(value);
    const found = matches(value as ErrorFacts);
    if (found !== undefined) return found;
    const { cause, errors } = value as { cause?: unknown; errors?: unknown };
    if (Array.isArray(errors)) {
      for (const member of errors) {
        const inMember = visit(member);
        if (inMember !== undefined) return inMember;
      }
    }
    return visit(cause);
  };
  return visit(error);
}

/** The first code of `codes` anywhere in the error graph of `error`, else `undefined`. */
export function findErrorCode(error: unknown, codes: ReadonlySet<string>): string | undefined {
  return findInErrorGraph(error, ({ code }) =>
    typeof code === "string" && codes.has(code) ? code : undefined,
  );
}

/** Whether the error graph holds one of {@link CONNECT_TIMEOUT_MESSAGES}. */
export function isConnectTimeoutError(error: unknown): boolean {
  const found = findInErrorGraph(error, ({ message }) =>
    typeof message === "string" && CONNECT_TIMEOUT_MESSAGES.has(message) ? true : undefined,
  );
  return found === true;
}

/**
 * Whether `error` means "not reachable yet": one of {@link TRANSIENT_CODES}, or a connection
 * that was not there within the pool's connect timeout ({@link CONNECT_TIMEOUT_MESSAGES}). Looks
 * through `cause` (Drizzle wraps driver errors) and the `errors` of an AggregateError
 * (node-postgres tries every address of a host).
 */
export function isTransientDatabaseError(error: unknown): boolean {
  return findErrorCode(error, TRANSIENT_CODES) !== undefined || isConnectTimeoutError(error);
}

/**
 * Whether `error` means the database does not answer now, so a request answers 503
 * `service_unavailable` ("retry") instead of 500: a connection that is refused, lost or timed out
 * (also the wait for one of the pool's), a statement the server cancelled for its timeout, a
 * server that shuts down. A constraint violation, a syntax error or any other failed statement
 * is not.
 */
export function isDatabaseUnavailableError(error: unknown): boolean {
  const found = findInErrorGraph(error, ({ code, message }) =>
    (typeof code === "string" && UNAVAILABLE_CODES.has(code)) ||
    (typeof message === "string" && UNAVAILABLE_MESSAGES.has(message))
      ? true
      : undefined,
  );
  return found === true;
}

/** The parts of `DATABASE_URL` a log line may name: never the password. */
interface DatabaseTarget {
  readonly user: string;
  /** The host name alone, and with its port (5432 when the URL names none). */
  readonly hostname: string;
  readonly host: string;
  readonly database: string;
}

function targetOf(databaseUrl: string): DatabaseTarget | null {
  try {
    const url = new URL(databaseUrl);
    if (url.hostname === "") return null;
    return {
      user: decodeURIComponent(url.username),
      hostname: url.hostname,
      host: `${url.hostname}:${url.port === "" ? "5432" : url.port}`,
      database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    };
  } catch {
    return null;
  }
}

const REFUSED_CODES: ReadonlySet<string> = new Set(["28P01", "28000", "3D000"]);
const UNREACHABLE_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);
const UNRESOLVED_CODES: ReadonlySet<string> = new Set(["ENOTFOUND", "EAI_AGAIN"]);
const STARTING_CODES: ReadonlySet<string> = new Set(["57P03"]);

/**
 * A plain sentence for the startup failures an admin can act on, from the error's code
 * and the user, host and database name of `DATABASE_URL` (never its password, never the server's
 * message): a refused password (28P01), a refused login (28000), a missing database (3D000), a
 * host that is not reachable, does not answer within the connect timeout or does not resolve, a
 * server still starting. `null` for anything else: its log line has the error itself.
 */
export function databaseStartupHint(error: unknown, databaseUrl: string): string | null {
  const target = targetOf(databaseUrl);
  const user =
    target === null || target.user === "" ? "the database user" : `user "${target.user}"`;
  const at = target === null ? "" : ` at ${target.host}`;
  const docs = "see docs/operate/install.md";
  const refused = findErrorCode(error, REFUSED_CODES);
  if (refused === "28P01") {
    return `PostgreSQL refused the password of ${user} (28P01). POSTGRES_PASSWORD takes effect only when the database volume is created; changing it later does not change the database's password (${docs}).`;
  }
  if (refused === "28000") {
    return `PostgreSQL refused the login of ${user} (28000): no access rule allows it, or the role may not log in.`;
  }
  if (refused === "3D000") {
    const name =
      target === null || target.database === ""
        ? "The database"
        : `The database "${target.database}"`;
    return `${name} does not exist on the PostgreSQL server${at} (3D000): check the database name in DATABASE_URL (${docs}).`;
  }
  const unresolved = findErrorCode(error, UNRESOLVED_CODES);
  if (unresolved !== undefined) {
    const host = target === null ? "The database host" : `The database host "${target.hostname}"`;
    return `${host} does not resolve (${unresolved}): check the host in DATABASE_URL and the container network.`;
  }
  const unreachable = findErrorCode(error, UNREACHABLE_CODES);
  if (unreachable !== undefined) {
    return `PostgreSQL is not reachable${at} (${unreachable}): check that the database runs and that DATABASE_URL names its host and port.`;
  }
  if (findErrorCode(error, STARTING_CODES) !== undefined) {
    return `PostgreSQL${at} is still starting up or shutting down (57P03).`;
  }
  // No code: the pool's connect timeout came before the operating system's.
  if (isConnectTimeoutError(error)) {
    const seconds = DATABASE_TIMEOUTS.connectMs / 1000;
    return `PostgreSQL${at} did not answer within ${seconds} s (connect timeout): check the host and the port in DATABASE_URL and any firewall in their way.`;
  }
  return null;
}
