import {
  API_ERROR_STATUS,
  REPEAT_HEADER,
  ROUTES,
  type RouteDescriptor,
} from "@c4visual/api-contract";
import { type FastifyInstance, fastify } from "fastify";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ApiProblem } from "../src/errors.ts";
import { addContractRoute } from "../src/routes/descriptors.ts";
import { RequestMemory } from "../src/routes/request-memory.ts";
import { registerRequestOutcomeRoute } from "../src/routes/request-outcome.ts";

// The headers of an answer from the memory of saves (#1002), for every route that is `once`: its rule for caches is the one the
// handler said, and nothing else is told again. Stub handlers: what is asked is what stands in front of them.

const once = Object.entries<RouteDescriptor>(ROUTES).filter(([, route]) => route.once === true);
const url = (route: RouteDescriptor) => route.path.replace(/:[A-Za-z]+/g, "1");
let app: FastifyInstance;
let refuses = false;
let held: Promise<unknown> | undefined;
let ids = 0;
const newId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

beforeAll(async () => {
  app = fastify();
  const memory = new RequestMemory();
  app.decorate("requestMemory", memory);
  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (request) => {
    if (request.headers.who === "nobody") throw new ApiProblem("unauthenticated", "Sign in");
    const auth = { userId: "anna", role: "admin", departments: [], scopes: [], tokenId: null };
    Object.assign(request, { auth });
  });
  app.setErrorHandler((error, _request, reply) =>
    error instanceof ApiProblem
      ? reply.code(API_ERROR_STATUS[error.code]).send(error.body)
      : reply.code(500).send(String(error)),
  );
  for (const [name, route] of once)
    addContractRoute(app, { ...route, request: {} }, async (_input, _request, reply) => {
      reply.header("cache-control", `no-store, ${name}`);
      reply.header("set-cookie", "a=secret").header("etag", '"1"').header("x-first", "1");
      await held;
      if (refuses) throw new ApiProblem("conflict", "Refused");
      return { name };
    });
  registerRequestOutcomeRoute(app, memory);
  await app.ready();
});
afterAll(() => app.close());

const send = (route: RouteDescriptor, id: string, payload: object = {}) =>
  app.inject({
    method: route.method as "POST",
    url: url(route),
    headers: { [REPEAT_HEADER]: id },
    payload,
  });
const FIRST_ONLY = ["set-cookie", "etag", "x-first"];

describe("the answer from the memory of saves", () => {
  test.each(once)(
    "%s: the rule for caches as the first time, and no other header",
    async (name, route) => {
      for (const isRefused of [false, true]) {
        refuses = isRefused;
        const id = newId();
        let goOn = () => {};
        held = new Promise<void>((resolve) => {
          goOn = resolve;
        });
        // At once and later.
        const both = [send(route, id), send(route, id)].map(async (one) => one);
        await new Promise((resolve) => setImmediate(resolve));
        goOn();
        const [first, second] = await Promise.all(both);
        const later = await send(route, id);
        expect(first?.headers["x-first"]).toBe("1");
        for (const again of [second, later]) {
          expect(again?.statusCode).toBe(first?.statusCode);
          expect(again?.body).toBe(first?.body);
          expect(again?.headers["cache-control"]).toBe(`no-store, ${name}`);
          for (const header of FIRST_ONLY) expect(again?.headers[header], header).toBeUndefined();
        }
      }
    },
  );

  test("the id with another content is refused, and nothing of it is kept in a cache", async () => {
    refuses = false;
    const [, route] = once[0] as (typeof once)[number];
    const id = newId();
    await send(route, id);
    const other = await send(route, id, { other: true });
    expect(other.statusCode).toBe(409);
    expect(other.headers["cache-control"]).toBe("no-store");
  });

  test("how a save ended is never kept in a cache, whatever the answer", async () => {
    refuses = false;
    const [, route] = once[0] as (typeof once)[number];
    const id = newId();
    await send(route, id);
    const ask = (of: string, headers = {}) =>
      app.inject({ method: "GET", url: `/api/v1/requests/${of}`, headers });
    const all = [
      await ask(id),
      await ask(newId()),
      await ask("1"),
      await ask(id, { who: "nobody" }),
    ];
    expect(all.map((one) => one.statusCode)).toEqual([200, 404, 400, 401]);
    for (const one of all) expect(one.headers["cache-control"]).toBe("no-store");
  });
});
