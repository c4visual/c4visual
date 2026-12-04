import fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, test } from "vitest";
import { CompileCallers } from "../src/model/compile-callers.ts";
import { CompilePool, defaultRunningPerCaller } from "../src/model/compile-pool.ts";
import { CompileGate } from "./fixtures/compile-gate.ts";
import type { FixtureWorkerData } from "./fixtures/compile-worker.ts";

// One caller's compiles hold only some of the pool's workers: a user who starts slow
// compiles (hostile uploads, each up to the execution deadline) never keeps every worker from
// the other users. The pool learns the caller from `CompileCallers`, per request.

const workerUrl = new URL("./fixtures/compile-worker.ts", import.meta.url);
const pools: CompilePool[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

/** A pool of fixture workers whose caller is whatever `as` set last. */
function fixture(
  size: number,
  options: { maxRunningPerCaller?: number; maxQueuedInteractive?: number } = {},
) {
  const gate = new CompileGate();
  const workerData: FixtureWorkerData = { gate: gate.buffer };
  let caller: string | undefined;
  const pool = new CompilePool({ size, workerUrl, workerData, caller: () => caller, ...options });
  pools.push(pool);
  const command = (value: string) => new Map([["command", value]]);
  /** Starts a compile as `user` (`undefined`: nobody). */
  const as = (user: string | undefined, value = "echo") => {
    caller = user;
    const result = pool.compile(command(value)).then(() => "ok");
    caller = undefined;
    return result;
  };
  return { pool, gate, as };
}

describe("compile pool: one caller's share of the workers", () => {
  test("a full interactive queue rejects additional waiting work and preserves the reserved worker", async () => {
    const { pool, gate, as } = fixture(2, { maxQueuedInteractive: 1 });
    const held = as("first", "hold");
    await gate.waitForStarted(1);
    const waiting = as("first");
    await expect(as("first")).rejects.toMatchObject({ reason: "overloaded", retryable: true });
    expect(await as("second")).toBe("ok");
    expect(pool.stats).toMatchObject({ queued: { interactive: 1 }, overloaded: 1 });
    gate.release();
    expect(await Promise.all([held, waiting])).toEqual(["ok", "ok"]);
    expect(await as("first")).toBe("ok");
  });
  test("the default leaves one worker to the other callers, when there is more than one", () => {
    expect([1, 2, 3, 4].map(defaultRunningPerCaller)).toEqual([1, 1, 2, 3]);
  });

  test("a caller's third compile waits while another caller's passes it; nothing is refused", async () => {
    const { pool, gate, as } = fixture(3);
    const held = [as("a", "hold"), as("a", "hold")];
    await gate.waitForStarted(2);
    const third = as("a", "hold");
    // Two of three workers are a's: the third stays free for anyone else.
    expect(pool.stats).toMatchObject({
      running: { interactive: 2 },
      queued: { interactive: 1 },
      workers: 2,
    });
    // b arrived after a's queued compile and still runs first, on the free worker.
    expect(await as("b")).toBe("ok");
    expect(gate.started).toBe(3);
    expect(pool.stats).toMatchObject({ running: { interactive: 2 }, queued: { interactive: 1 } });
    gate.release();
    expect(await Promise.all([...held, third])).toEqual(["ok", "ok", "ok"]);
    expect(gate.started).toBe(4);
    expect(pool.stats).toMatchObject({ completed: 4, failed: 0, overloaded: 0 });
  });

  test("the waiting compile starts as soon as one of its caller's own has finished", async () => {
    const { pool, gate, as } = fixture(2);
    const first = as("a", "hold");
    await gate.waitForStarted(1);
    const second = as("a");
    expect(pool.stats).toMatchObject({ running: { interactive: 1 }, queued: { interactive: 1 } });
    gate.release();
    expect(await Promise.all([first, second])).toEqual(["ok", "ok"]);
  });

  test("work of nobody (a schedule, startup) is never held back", async () => {
    const { pool, gate, as } = fixture(2);
    const held = [as(undefined, "hold"), as(undefined, "hold")];
    await gate.waitForStarted(2);
    expect(pool.stats).toMatchObject({ running: { interactive: 2 }, queued: { interactive: 0 } });
    gate.release();
    expect(await Promise.all(held)).toEqual(["ok", "ok"]);
  });

  test("an interview task takes the worker a caller's waiting compiles may not", async () => {
    const { pool, gate, as } = fixture(2);
    const first = as("a", "hold");
    await gate.waitForStarted(1);
    const second = as("a");
    // The interactive queue is not empty, but its one task waits for a's own running compile.
    await pool.applyInterviewOperations("session", new Map([["command", "echo"]]), [], {});
    expect(pool.stats).toMatchObject({ running: { interactive: 1 }, queued: { interactive: 1 } });
    gate.release();
    expect(await Promise.all([first, second])).toEqual(["ok", "ok"]);
  });

  test("the limit is configurable, and must be a positive integer", async () => {
    const { pool, gate, as } = fixture(3, { maxRunningPerCaller: 1 });
    const first = as("a", "hold");
    await gate.waitForStarted(1);
    const second = as("a");
    expect(pool.stats).toMatchObject({ running: { interactive: 1 }, queued: { interactive: 1 } });
    gate.release();
    expect(await Promise.all([first, second])).toEqual(["ok", "ok"]);
    expect(() => new CompilePool({ size: 2, workerUrl, maxRunningPerCaller: 0 })).toThrow(
      RangeError,
    );
  });
});

describe("CompileCallers: the signed-in user of the request a compile is started in", () => {
  /** An app whose routes answer the caller their handler runs for, as the pool would read it. */
  async function app(): Promise<{ app: FastifyInstance; callers: CompileCallers }> {
    const callers = new CompileCallers();
    const instance = fastify();
    apps.push(instance);
    callers.register(instance);
    instance.decorateRequest("auth", null);
    // As the access-control hook: after the callers' hook, and async.
    instance.addHook("onRequest", async (request) => {
      const user = request.headers["x-user"];
      await new Promise((resolve) => setImmediate(resolve));
      if (typeof user === "string") request.auth = { userId: user } as typeof request.auth;
    });
    const answer = async () => {
      // A handler awaits (the repository, the database) before it asks the pool.
      await new Promise((resolve) => setImmediate(resolve));
      return { caller: callers.current() ?? null };
    };
    instance.get("/caller", { config: { role: "public", tokenScope: "none" } }, answer);
    instance.post("/caller", { config: { role: "public", tokenScope: "none" } }, answer);
    await instance.ready();
    return { app: instance, callers };
  }

  test("a handler's caller is its request's user, also after a parsed body and across awaits", async () => {
    const { app: instance } = await app();
    const get = await instance.inject({
      method: "GET",
      url: "/caller",
      headers: { "x-user": "u1" },
    });
    expect(get.json()).toEqual({ caller: "u1" });
    const post = await instance.inject({
      method: "POST",
      url: "/caller",
      headers: { "x-user": "u2" },
      payload: { text: "x".repeat(100_000) },
    });
    expect(post.json()).toEqual({ caller: "u2" });
  });

  test("requests that overlap keep their own callers", async () => {
    const { app: instance } = await app();
    const users = Array.from({ length: 20 }, (_, index) => `user-${index}`);
    const answers = await Promise.all(
      users.map((user) =>
        instance.inject({
          method: "POST",
          url: "/caller",
          headers: { "x-user": user },
          payload: {},
        }),
      ),
    );
    expect(answers.map((answer) => answer.json().caller)).toEqual(users);
  });

  test("no caller without a signed-in user, and none outside a request", async () => {
    const { app: instance, callers } = await app();
    expect((await instance.inject({ method: "GET", url: "/caller" })).json()).toEqual({
      caller: null,
    });
    expect(callers.current()).toBeUndefined();
  });
});
