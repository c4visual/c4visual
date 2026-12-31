import { REPEAT_HEADER, type RouteDescriptor } from "@c4visual/api-contract";
import { GitCommandError, WorkspaceError } from "@c4visual/workspace";
import { DrizzleQueryError } from "drizzle-orm";
import { DatabaseError } from "pg";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { ApiProblem } from "../src/errors.ts";
import { CompilePoolError } from "../src/model/compile-pool.ts";
import { addContractRoute } from "../src/routes/descriptors.ts";
import { sessionFor, useTestServer } from "./helpers.ts";

// What each kind of error becomes (`errorAnswerOf`), and that a failed save is told a second time with the status and code of
// the first (#1011): by the same request again, and by the question how it ended.

const SECRET = "text of a foreign error";
const withCode = (code: string, more = {}) => Object.assign(new Error(SECRET), { code, ...more });
const sql = (cause: Error) => new DrizzleQueryError(`select '${SECRET}'`, [SECRET], cause);
const sqlState = (code: string) =>
  sql(Object.assign(new DatabaseError(SECRET, 0, "error"), { code }));

const KINDS: readonly (readonly [string, () => unknown, number, string])[] = [
  [
    "a refusal of its own",
    () => new ApiProblem("ref_changed", "moved", { a: 1 }),
    409,
    "ref_changed",
  ],
  [
    "one of its own that says unavailable",
    () => new ApiProblem("service_unavailable", "off"),
    503,
    "service_unavailable",
  ],
  // Named by its contract nowhere: 500 in tests and `pnpm dev`.
  [
    "a refusal the route does not declare",
    () => new ApiProblem("oidc_disabled", "no"),
    500,
    "internal_error",
  ],
  ["the compiler is busy", () => new CompilePoolError("overloaded"), 503, "service_unavailable"],
  [
    "the compiler takes too long",
    () => new CompilePoolError("execution_timeout"),
    503,
    "service_unavailable",
  ],
  ["the database is away", () => sql(withCode("ECONNREFUSED")), 503, "service_unavailable"],
  [
    "the database is away, without a query",
    () => withCode("ECONNREFUSED"),
    503,
    "service_unavailable",
  ],
  ["a statement took too long", () => sqlState("57014"), 503, "service_unavailable"],
  ["the database refuses a row", () => sqlState("23505"), 500, "internal_error"],
  ["git fails", () => new GitCommandError(["push"], 128, SECRET), 503, "service_unavailable"],
  [
    "a file nobody can read",
    () => new WorkspaceError("invalid-encoding", SECRET, { path: "catalog/a.c4v" }),
    500,
    "internal_error",
  ],
  [
    "another error of the repository",
    () => new WorkspaceError("unresolved-conflict", SECRET),
    500,
    "internal_error",
  ],
  ["a fault in the code", () => new TypeError(SECRET), 500, "internal_error"],
  ["something that is no error", () => SECRET, 500, "internal_error"],
  [
    "a foreign error with a status of its own",
    () => withCode("X", { statusCode: 404 }),
    404,
    "not_found",
  ],
  [
    "a foreign error with an odd status",
    () => withCode("X", { statusCode: 418 }),
    418,
    "request_failed",
  ],
  [
    "a foreign error that names a 5xx",
    () => withCode("X", { statusCode: 502 }),
    500,
    "internal_error",
  ],
];

const route = (path: `/api/v1/${string}`) =>
  ({
    ...{ method: "POST", path, role: "viewer", tokenScope: "none", once: true, status: 200 },
    ...{ response: z.unknown(), errors: ["ref_changed", "service_unavailable"] },
  }) as const satisfies RouteDescriptor;
const startServer = useTestServer({ warm: true });
let thrown: () => unknown;
let runs = 0;

async function world() {
  const fail = async () => {
    runs++;
    throw thrown();
  };
  const server = await startServer({
    routes: (app) => {
      addContractRoute(app, route("/api/v1/trial"), fail);
      // Where a failed query names another store.
      addContractRoute(app, route("/api/v1/interviews/trial/save"), fail);
    },
  });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  let ids = 0;
  return {
    server,
    /** The answers to one save: the first, the same sent again, and what the question says. */
    told: async (url: string) => {
      const id = `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
      const send = async () => {
        const headers = { cookie, [REPEAT_HEADER]: id };
        const answer = await server.app.inject({ method: "POST", url, headers });
        return { status: answer.statusCode, body: answer.json() };
      };
      const [first, again] = [await send(), await send()];
      const asked = await server.app.inject({ url: `/api/v1/requests/${id}`, headers: { cookie } });
      return { first, again, asked: asked.json() };
    },
  };
}

describe("a save that failed is told the same way again", () => {
  test("whatever made it fail", async () => {
    const { told } = await world();
    for (const [kind, error, status, code] of KINDS) {
      thrown = error;
      runs = 0;
      const { first, again, asked } = await told("/api/v1/trial");
      expect([first.status, first.body.code], kind).toEqual([status, code]);
      expect([again.status, again.body.code], kind).toEqual([status, code]);
      expect(asked, kind).toEqual({ state: "ended", ...again });
      expect(again.body.details, kind).toEqual(first.body.details);
      expect(JSON.stringify([again, asked]), kind).not.toContain(SECRET);
      expect(runs, kind).toBe(1);
    }
  });

  test("a failed query about an interview names no query and no person", async () => {
    const { told } = await world();
    thrown = () => sqlState("23505");
    const { first, again, asked } = await told("/api/v1/interviews/trial/save");
    expect(first).toEqual({
      status: 503,
      body: {
        code: "service_unavailable",
        message: "Interview state storage is unavailable",
        details: { dependency: "interview_storage" },
      },
    });
    expect(again).toEqual(first);
    expect(asked).toEqual({ state: "ended", ...first });
  });

  test("the cause stands in the log once, not with every answer", async () => {
    const { told, server } = await world();
    thrown = () => sql(withCode("ECONNREFUSED"));
    const before = server.logs.length;
    await told("/api/v1/trial");
    const lines = server.logs.slice(before).filter((line) => line.includes("database unavailable"));
    expect(lines).toHaveLength(1);
  });
});
