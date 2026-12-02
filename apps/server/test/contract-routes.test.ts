// The contract lists only routes the server serves: no descriptor without a handler. The
// view route left the contract for this reason (apps/server/CLAUDE.md, "No view route").
import { ROUTES as API, NoContent, type RouteDescriptor } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { expect, test } from "vitest";
import { ApiProblem } from "../src/errors.ts";
import { addContractRoute } from "../src/routes/descriptors.ts";
import { useTestServer } from "./helpers.ts";

const startServer = useTestServer();

test("the app serves every route of the contract, at its method and path", async () => {
  const { app } = await startServer();
  await app.ready();
  const unserved = Object.entries(API)
    .filter(([, route]) => !app.hasRoute({ method: route.method, url: route.path }))
    .map(([name, route]) => `${name}: ${route.method} ${route.path}`);
  expect(unserved).toEqual([]);
  expect(app.hasRoute({ method: "GET", url: "/api/v1/refs/:ref/views/:type" })).toBe(false);
});

// A contract route answers only the error codes it declares (`routeErrorCodes`).
const THROWS = {
  method: "GET",
  path: "/api/v1/test/throws/:code",
  role: "public",
  tokenScope: "none",
  status: 204,
  response: NoContent,
  errors: ["conflict"],
} as const satisfies RouteDescriptor;

function throwsRoute(app: FastifyInstance): void {
  addContractRoute(app, THROWS, async (_input, request) => {
    const { code } = request.params as { code: "conflict" | "ref_changed" | "bad_request" };
    throw new ApiProblem(code, `Thrown ${code}`);
  });
}

test("a declared error code is answered as thrown, the common ones too", async () => {
  const { app, logs } = await startServer({ routes: throwsRoute });
  const declared = await app.inject({ method: "GET", url: "/api/v1/test/throws/conflict" });
  expect(declared.statusCode).toBe(409);
  expect(declared.json()).toEqual({ code: "conflict", message: "Thrown conflict" });
  const common = await app.inject({ method: "GET", url: "/api/v1/test/throws/bad_request" });
  expect(common.statusCode).toBe(400);
  expect(logs.join("")).not.toContain("does not declare");
});

test("an undeclared error code fails in tests and dev mode: 500 naming it, logged", async () => {
  const { app, logs } = await startServer({ routes: throwsRoute });
  const response = await app.inject({ method: "GET", url: "/api/v1/test/throws/ref_changed" });
  expect(response.statusCode).toBe(500);
  const message =
    "GET /api/v1/test/throws/:code answered the error code ref_changed, which its contract does not declare";
  expect(response.json()).toEqual({
    code: "internal_error",
    message,
    details: { undeclared: "ref_changed" },
  });
  const logged = logs.map((line) => JSON.parse(line)).find((line) => line.msg === message);
  expect(logged).toMatchObject({ level: 50, code: "ref_changed" });
});

test("in production (log) an undeclared error code is logged at warn and answered as thrown", async () => {
  const { app, logs } = await startServer({
    config: { undeclaredErrors: "log" },
    routes: throwsRoute,
  });
  const response = await app.inject({ method: "GET", url: "/api/v1/test/throws/ref_changed" });
  expect(response.statusCode).toBe(409);
  expect(response.json()).toMatchObject({ code: "ref_changed" });
  const logged = logs
    .map((line) => JSON.parse(line))
    .find((line) => String(line.msg).includes("does not declare"));
  expect(logged).toMatchObject({ level: 40, code: "ref_changed" });
});
