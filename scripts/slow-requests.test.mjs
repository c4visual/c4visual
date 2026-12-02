import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { causeOf, slowRequestReport, slowRequestsOf } from "./slow-requests.mjs";

const entry = (fields) =>
  `c4visual-1  | ${JSON.stringify({ level: 30, msg: "slow request", statusCode: 200, ...fields })}`;

const LOG = [
  'c4visual-1  | {"level":30,"msg":"request completed","responseTime":3}',
  entry({
    route: "GET /api/v1/identity",
    responseTimeMs: 15400,
    eventLoopLagMs: { total: 120, max: 80 },
    poolWaitMs: { total: 15000, max: 15000 },
    poolAcquires: 3,
    poolHeldMs: 30,
    childProcesses: { count: 2, ms: 40 },
    pool: { size: 10, total: 10, idle: 0, waiting: 4 },
    poolUsedUp: {
      holders: 10,
      longest: [
        { route: "POST /api/v1/interviews/:id/submit", heldMs: 9000 },
        { route: "POST /api/v1/interviews/:id/submit", heldMs: 8000 },
        { route: "background", heldMs: 10 },
        { route: "GET /api/v1/model", heldMs: 5 },
      ],
    },
  }),
  entry({
    route: "GET /api/v1/views/:view",
    responseTimeMs: 1200,
    eventLoopLagMs: { total: 900, max: 900 },
    poolWaitMs: { total: 0, max: 0 },
    poolAcquires: 1,
    poolHeldMs: 2,
    childProcesses: { count: 0, ms: 0 },
  }),
  entry({
    route: "GET /api/v1/identity",
    statusCode: null,
    aborted: true,
    responseTimeMs: 16000,
    eventLoopLagMs: { total: 10, max: 4 },
    poolWaitMs: { total: 0, max: 0 },
    poolAcquires: 1,
    poolHeldMs: 15500,
    childProcesses: { count: 0, ms: 0 },
  }),
  "c4visual-1  | not json {",
  'c4visual-1  | {"msg":"slow request"}',
].join("\n");

test("reads the server's slow-request entries from compose's log lines", () => {
  expect(slowRequestsOf(LOG).map((found) => found.route)).toEqual([
    "GET /api/v1/identity",
    "GET /api/v1/views/:view",
    "GET /api/v1/identity",
  ]);
  expect(slowRequestsOf(undefined)).toEqual([]);
});

test("names the larger part of each slow answer", () => {
  const [identity, view, aborted] = slowRequestsOf(LOG);
  expect(causeOf(identity)).toBe("pool wait");
  expect(causeOf(view)).toBe("event loop");
  expect(causeOf(aborted)).toBe("held connection");
  expect(causeOf({ responseTimeMs: 2000, poolHeldMs: 1500 })).toBe("held connection");
  expect(causeOf({ responseTimeMs: 2000, childProcesses: { ms: 1200 } })).toBe("git");
  expect(causeOf({ responseTimeMs: 2000, eventLoopLagMs: { total: 900 } })).toBe("other");
});

test("the report: a count per cause and the aborted, then the slowest first with the pool's holders", () => {
  expect(slowRequestReport("nothing slow")).toBeUndefined();
  expect(slowRequestReport(LOG)).toBe(
    [
      "Slow requests (#1255): 3 (event loop 1, held connection 1, pool wait 1; 1 aborted by the client)",
      "  16000 ms GET /api/v1/identity aborted [held connection]: lag 10 (max 4), pool wait 0 (max 0," +
        " 1 acquires), held 15500, git 0 (0 processes);",
      "  15400 ms GET /api/v1/identity 200 [pool wait]: lag 120 (max 80), pool wait 15000 (max 15000," +
        " 3 acquires), held 30, git 40 (2 processes); pool 10/10 open, 0 idle, 4 waiting;" +
        " used up by 10: POST /api/v1/interviews/:id/submit 9000 ms," +
        " POST /api/v1/interviews/:id/submit 8000 ms, background 10 ms",
      "  1200 ms GET /api/v1/views/:view 200 [event loop]: lag 900 (max 900), pool wait 0 (max 0," +
        " 1 acquires), held 2, git 0 (0 processes);",
    ].join("\n"),
  );
});

test("every E2E run prints the server's slow answers, passed or failed", () => {
  const e2e = readFileSync(new URL("./e2e.mjs", import.meta.url), "utf8");
  expect(e2e).toContain('stack.logs({ tail: "all", services: ["c4visual"] })');
  expect(e2e).toContain('slowRequestReport(serverLog) ?? "Slow requests (#1255): none"');
});
