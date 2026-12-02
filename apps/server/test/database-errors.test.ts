// A database that does not answer: the pool's timeouts, a request's 503 instead of a 500
// or a hang, the health check's own deadline, and the startup's plain words for the classic
// first-install failures. No error text of the server and no password ever reaches a log line.

import { DrizzleQueryError } from "drizzle-orm";
import { DatabaseError } from "pg";
import { expect, test, vi } from "vitest";
import { DATABASE_TIMEOUTS } from "../src/db/client.ts";
import {
  databaseStartupHint,
  findErrorCode,
  isConnectTimeoutError,
  isDatabaseUnavailableError,
  isTransientDatabaseError,
  TRANSIENT_CODES,
} from "../src/db/errors.ts";
import { waitForDatabase } from "../src/db/wait.ts";
import { serializeError } from "../src/logging.ts";
import { addRoute } from "../src/routes/descriptors.ts";
import { HEALTH_DATABASE_TIMEOUT_MS } from "../src/routes/health.ts";
import { useTestServer } from "./helpers.ts";

const startServer = useTestServer();

const withCode = (code: string, message = code) => Object.assign(new Error(message), { code });

/** A SQLSTATE error as node-postgres raises it, wrapped as Drizzle wraps a failed query. */
function sqlState(code: string, message = "server text that never reaches a log"): Error {
  const cause = new DatabaseError(message, 0, "error");
  cause.code = code;
  return new DrizzleQueryError("select 1 -- sql text that never reaches a log", [], cause);
}

/** A refused connection as node-postgres raises it for a host with two addresses. */
function refused(): Error {
  const members = [withCode("ECONNREFUSED"), withCode("ECONNREFUSED")];
  const aggregate = Object.assign(new AggregateError(members, ""), { code: "ECONNREFUSED" });
  return new DrizzleQueryError("select 1", [], aggregate);
}

/**
 * A host that drops packets, as node-postgres raises it when the pool's connect timeout comes
 * before the operating system's: no code anywhere (pg-pool/index.js), wrapped by Drizzle.
 */
function connectTimeout(): Error {
  const cause = new Error("Connection terminated unexpectedly");
  const timeout = new Error("Connection terminated due to connection timeout", { cause });
  return new DrizzleQueryError("select 1", [], timeout);
}

/** What Fastify hands the error handler when a client hangs up inside its request body. */
const aborted = () => Object.assign(new Error("aborted"), { code: "ECONNRESET", statusCode: 400 });

const URL = "postgres://c4visual:s3cr3t-pw@db.intern:5433/c4visual";

test("the pool's timeouts: connect below the statement's, the statement's below the client's", () => {
  expect(DATABASE_TIMEOUTS).toEqual({
    connectMs: 5_000,
    statementMs: 30_000,
    queryMs: 40_000,
    idleInTransactionMs: 300_000,
  });
  // PostgreSQL cancels first, so the connection stays usable; the client's timeout is for a
  // server that does not answer at all.
  expect(DATABASE_TIMEOUTS.statementMs).toBeLessThan(DATABASE_TIMEOUTS.queryMs);
  // Docker's HEALTHCHECK waits 5 s for the health route.
  expect(HEALTH_DATABASE_TIMEOUT_MS).toBeLessThan(5_000);
});

test("unavailable: connection failures, timeouts and shutdowns, through causes and aggregates", () => {
  for (const code of [...TRANSIENT_CODES, "ENETUNREACH", "EPIPE"]) {
    expect(isDatabaseUnavailableError(withCode(code)), code).toBe(true);
  }
  // statement_timeout, idle-in-transaction timeout, shutdown, crash, too many connections, lost.
  for (const code of ["57014", "25P03", "57P01", "57P02", "53300", "08006", "08003"]) {
    expect(isDatabaseUnavailableError(sqlState(code)), code).toBe(true);
  }
  // node-postgres's and pg-pool's code-less timeouts.
  for (const message of [
    "timeout exceeded when trying to connect",
    "Connection terminated due to connection timeout",
    "Connection terminated unexpectedly",
    "Query read timeout",
  ]) {
    expect(isDatabaseUnavailableError(new Error(message)), message).toBe(true);
    expect(
      isDatabaseUnavailableError(new DrizzleQueryError("select 1", [], new Error(message))),
      message,
    ).toBe(true);
  }
  expect(isDatabaseUnavailableError(refused())).toBe(true);
});

test("not unavailable: a failed statement, a wrong password, anything else", () => {
  // Constraint, syntax, undefined column, serialization failure, wrong password, missing database.
  for (const code of ["23505", "23514", "42601", "42703", "40001", "28P01", "3D000"]) {
    expect(isDatabaseUnavailableError(sqlState(code)), code).toBe(false);
  }
  expect(isDatabaseUnavailableError(new Error("timeout"))).toBe(false);
  expect(isDatabaseUnavailableError(new Error("PGlite is closed"))).toBe(false);
  expect(isDatabaseUnavailableError("ECONNREFUSED")).toBe(false);
  expect(isDatabaseUnavailableError(undefined)).toBe(false);
  const loop: { cause?: unknown } = {};
  loop.cause = loop;
  expect(isDatabaseUnavailableError(loop)).toBe(false);
  // The startup's retries keep their narrower list.
  expect(isTransientDatabaseError(sqlState("57014"))).toBe(false);
  expect(findErrorCode(refused(), TRANSIENT_CODES)).toBe("ECONNREFUSED");
});

test("a host that does not answer within the connect timeout: retried at startup, named in the log and the hint", async () => {
  for (const message of [
    "Connection terminated due to connection timeout",
    "timeout exceeded when trying to connect",
    "timeout expired",
  ]) {
    expect(isConnectTimeoutError(new Error(message)), message).toBe(true);
    expect(isTransientDatabaseError(new Error(message)), message).toBe(true);
    expect(isDatabaseUnavailableError(new Error(message)), message).toBe(true);
  }
  expect(isTransientDatabaseError(connectTimeout())).toBe(true);
  // A connection lost later, a query that timed out or any other text is not "not there yet".
  for (const message of ["Connection terminated unexpectedly", "Query read timeout", "timeout"]) {
    expect(isConnectTimeoutError(new Error(message)), message).toBe(false);
    expect(isTransientDatabaseError(new Error(message)), message).toBe(false);
  }

  // The startup's bounded backoff covers it: retried, then thrown after the last pause.
  const retries: number[] = [];
  let attempts = 0;
  await waitForDatabase(
    async () => {
      attempts++;
      if (attempts < 3) throw connectTimeout();
    },
    { delaysMs: [1, 2], sleep: async () => {}, onRetry: (_, attempt) => retries.push(attempt) },
  );
  expect([attempts, retries]).toEqual([3, [1, 2]]);
  await expect(
    waitForDatabase(
      async () => {
        throw connectTimeout();
      },
      { delaysMs: [1], sleep: async () => {} },
    ),
  ).rejects.toThrow(DrizzleQueryError);

  // The log line: a fixed token, since the error has no code; never the message.
  expect(serializeError(connectTimeout())).toEqual({
    type: "DatabaseError",
    message: "Database operation failed",
    stack: "[redacted]",
    code: "ETIMEDOUT",
  });
  // A real code in the graph wins over the token.
  const reset = new DrizzleQueryError(
    "select 1",
    [],
    new Error("Connection terminated due to connection timeout", { cause: withCode("ECONNRESET") }),
  );
  expect(serializeError(reset).code).toBe("ECONNRESET");

  const hint = databaseStartupHint(connectTimeout(), URL);
  expect(hint).toBe(
    "PostgreSQL at db.intern:5433 did not answer within 5 s (connect timeout): check the host and the port in DATABASE_URL and any firewall in their way.",
  );
  expect(hint).not.toContain("s3cr3t-pw");
  expect(databaseStartupHint(new Error("timeout expired"), "not a url")).toBe(
    "PostgreSQL did not answer within 5 s (connect timeout): check the host and the port in DATABASE_URL and any firewall in their way.",
  );
  // A code says more than the timeout: the refused connection is named as such.
  expect(databaseStartupHint(reset, URL)).toContain("is not reachable at db.intern:5433");
});

test("a request that meets an unavailable database answers 503 and logs it; any other error stays 500", async () => {
  const failures: Record<string, () => Error> = {
    refused,
    "statement-timeout": () => sqlState("57014"),
    "pool-timeout": () => new Error("timeout exceeded when trying to connect"),
    constraint: () => sqlState("23505"),
    aborted,
  };
  const server = await startServer({
    routes: (app) => {
      for (const [kind, failure] of Object.entries(failures)) {
        const url = `/api/v1/test/database/${kind}`;
        addRoute(app, { method: "GET", url, role: "public", tokenScope: "none" }, async () => {
          throw failure();
        });
      }
    },
  });
  for (const kind of ["refused", "statement-timeout", "pool-timeout"]) {
    const response = await server.app.inject(`/api/v1/test/database/${kind}`);
    expect(response.statusCode, kind).toBe(503);
    expect(response.json(), kind).toEqual({
      code: "service_unavailable",
      message: "Database unavailable",
      details: { dependency: "database" },
    });
  }
  const response = await server.app.inject("/api/v1/test/database/constraint");
  expect(response.statusCode).toBe(500);
  expect(response.json()).toEqual({ code: "internal_error", message: "Internal server error" });
  // A client that hung up inside its body carries a connection code too, but it is Fastify's own
  // request error (4xx): the client's 400, no database alarm, no error line.
  const hungUp = await server.app.inject("/api/v1/test/database/aborted");
  expect(hungUp.statusCode).toBe(400);
  expect(hungUp.json()).toEqual({ code: "bad_request", message: "aborted" });

  const entries = server.logs.map(
    (line) => JSON.parse(line) as { level: number; msg: string; err?: Record<string, unknown> },
  );
  const unavailable = entries.filter((entry) => entry.msg === "database unavailable");
  expect(unavailable.map((entry) => [entry.level, entry.err?.code])).toEqual([
    [50, "ECONNREFUSED"],
    [50, "57014"],
    [50, undefined],
  ]);
  // The constraint violation is the one "request failed"; the hung-up client logs no error.
  expect(entries.filter((entry) => entry.level >= 50).map((entry) => entry.msg)).toEqual([
    "database unavailable",
    "database unavailable",
    "database unavailable",
    "request failed",
  ]);
  expect(JSON.stringify(entries)).not.toContain("never reaches a log");
});

test("the health check answers 503 when the database does not answer in time", async () => {
  const server = await startServer({ deps: { healthDatabaseTimeoutMs: 50 } });
  await server.app.ready();
  // A database that takes the query and never answers (a frozen server).
  const execute = vi
    .spyOn(server.db, "execute")
    .mockReturnValue(new Promise(() => {}) as ReturnType<typeof server.db.execute>);
  try {
    const response = await server.app.inject("/api/v1/health");
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: "service_unavailable",
      message: "Database unavailable",
    });
    expect(server.logs.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({
        level: 50,
        msg: "health check: database unavailable",
        err: expect.objectContaining({
          message: "The database did not answer the health check in time",
        }),
      }),
    );
  } finally {
    execute.mockRestore();
  }
  expect((await server.app.inject("/api/v1/health")).statusCode).toBe(200);
});

test("the log of a database error names the connection's failure, and nothing else of it", () => {
  expect(serializeError(refused())).toEqual({
    type: "DatabaseError",
    message: "Database operation failed",
    stack: "[redacted]",
    code: "ECONNREFUSED",
  });
  const unresolved = new DrizzleQueryError(
    "select 1",
    [],
    Object.assign(new Error("getaddrinfo ENOTFOUND db.intern"), {
      code: "ENOTFOUND",
      hostname: "db.intern",
    }),
  );
  expect(serializeError(unresolved)).toEqual({
    type: "DatabaseError",
    message: "Database operation failed",
    stack: "[redacted]",
    code: "ENOTFOUND",
  });
  // A SQLSTATE wins; a code off the list never passes.
  expect(serializeError(sqlState("28P01")).code).toBe("28P01");
  const odd = new DrizzleQueryError("select 1", [], withCode("SECRET_VALUE_AS_CODE"));
  expect(serializeError(odd)).not.toHaveProperty("code");
});

test("the startup's plain words: a refused password, a missing database, a host that is not there", () => {
  const password = databaseStartupHint(sqlState("28P01"), URL);
  expect(password).toBe(
    'PostgreSQL refused the password of user "c4visual" (28P01). POSTGRES_PASSWORD takes effect only when the database volume is created; changing it later does not change the database\'s password (see docs/operate/install.md).',
  );
  expect(databaseStartupHint(sqlState("3D000"), URL)).toBe(
    'The database "c4visual" does not exist on the PostgreSQL server at db.intern:5433 (3D000): check the database name in DATABASE_URL (see docs/operate/install.md).',
  );
  expect(databaseStartupHint(sqlState("28000"), URL)).toBe(
    'PostgreSQL refused the login of user "c4visual" (28000): no access rule allows it, or the role may not log in.',
  );
  expect(databaseStartupHint(refused(), URL)).toBe(
    "PostgreSQL is not reachable at db.intern:5433 (ECONNREFUSED): check that the database runs and that DATABASE_URL names its host and port.",
  );
  expect(
    databaseStartupHint(withCode("ENOTFOUND"), "postgres://c4visual:x@postgres/c4visual"),
  ).toBe(
    'The database host "postgres" does not resolve (ENOTFOUND): check the host in DATABASE_URL and the container network.',
  );
  expect(databaseStartupHint(sqlState("57P03"), URL)).toBe(
    "PostgreSQL at db.intern:5433 is still starting up or shutting down (57P03).",
  );
  // Never the password, whatever fails; nothing for an error that is not one of these.
  for (const error of [sqlState("28P01"), sqlState("3D000"), refused(), withCode("ENOTFOUND")]) {
    expect(databaseStartupHint(error, URL)).not.toContain("s3cr3t-pw");
  }
  expect(databaseStartupHint(new Error("no migrations folder"), URL)).toBeNull();
  expect(databaseStartupHint(sqlState("23505"), URL)).toBeNull();
  // A URL that does not parse still gets the words, without names.
  expect(databaseStartupHint(sqlState("28P01"), "not a url")).toContain(
    "PostgreSQL refused the password of the database user (28P01).",
  );
});
