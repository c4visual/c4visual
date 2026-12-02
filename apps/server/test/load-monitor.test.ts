// The slow-request log: what an answer slower than the threshold waited for. A fake clock
// and a fake pool; test/load-monitor-postgres.test.ts runs node-postgres's real pool.
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, expect, test } from "vitest";
import { LoadMonitor } from "../src/load-monitor.ts";

interface Line {
  readonly msg: string;
  readonly [key: string]: unknown;
}

/** A pool of `max` connections whose acquires the test grants by hand. */
class FakePool extends EventEmitter {
  totalCount = 0;
  idleCount = 0;
  waitingCount = 0;
  private readonly queue: ((client: object) => void)[] = [];
  private next = 0;
  connect(callback?: (error: undefined, client: object, release: () => void) => void) {
    this.waitingCount += 1;
    const granted = new Promise<object>((resolve) => this.queue.push(resolve));
    if (callback === undefined) return granted;
    void granted.then((client) => callback(undefined, client, () => this.release(client)));
    return undefined;
  }
  /** Hands the oldest waiter a connection. */
  grant(): void {
    const resolve = this.queue.shift();
    if (resolve === undefined) throw new Error("nobody waits");
    this.waitingCount -= 1;
    this.totalCount = Math.max(this.totalCount, 1);
    resolve({ id: this.next++ });
  }
  release(client: object): void {
    this.emit("release", undefined, client);
  }
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function setup(options: { pool?: FakePool; max?: number } = {}) {
  const clock = { now: 1000 };
  const lines: Line[] = [];
  const monitor = new LoadMonitor({ slowMs: 100, sampleMs: 10, now: () => clock.now });
  if (options.pool) monitor.watchPool(options.pool as unknown as Pool, options.max ?? 1);
  const server = fastify({
    logger: { level: "info", stream: { write: (line: string) => lines.push(JSON.parse(line)) } },
  });
  monitor.register(server);
  app = server;
  const slow = () => lines.filter((line) => line.msg === "slow request");
  return { clock, monitor, server, slow };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("a slow answer names the event loop's lag while it ran", async () => {
  const { clock, monitor, server, slow } = setup();
  server.get("/busy/:id", async () => {
    monitor.sample(clock.now); // whatever came before
    clock.now += 10;
    monitor.sample(clock.now); // on time: no lag
    clock.now += 50;
    monitor.sample(clock.now); // 40 ms late
    clock.now += 300; // a block that ends with the answer, not sampled yet
    return { ok: true };
  });
  server.get("/fast", async () => {
    clock.now += 99;
    return { ok: true };
  });
  await server.ready();
  expect((await server.inject({ method: "GET", url: "/fast" })).statusCode).toBe(200);
  expect(slow()).toEqual([]);
  expect((await server.inject({ method: "GET", url: "/busy/secret-id" })).statusCode).toBe(200);
  expect(slow()).toHaveLength(1);
  expect(slow()[0]).toMatchObject({
    level: 30,
    route: "GET /busy/:id",
    statusCode: 200,
    responseTimeMs: 360,
    // 40 sampled, 290 overdue (300 since the last sample, minus the interval).
    eventLoopLagMs: { total: 330, max: 290 },
    poolWaitMs: { total: 0, max: 0 },
    poolAcquires: 0,
    poolHeldMs: 0,
    childProcesses: { count: 0, ms: 0 },
  });
  // The route pattern only, never the request's path or its parameters.
  expect(JSON.stringify(slow()[0])).not.toContain("secret-id");
  expect(slow()[0]).not.toHaveProperty("pool");
});

test("a slow answer names the child processes it waited for", async () => {
  const { clock, server, slow } = setup();
  server.get("/git", async () => {
    const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    clock.now += 300;
    await once(child, "close");
    return { ok: true };
  });
  expect((await server.inject({ method: "GET", url: "/git" })).statusCode).toBe(200);
  expect(slow()[0]).toMatchObject({
    route: "GET /git",
    responseTimeMs: 300,
    childProcesses: { count: 1, ms: 300 },
  });
});

test("a request whose client gave up is logged as aborted, once", async () => {
  const { clock, server, slow } = setup();
  const started: string[] = [];
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let finished!: () => void;
  const handled = new Promise<void>((resolve) => {
    finished = resolve;
  });
  let count = 0;
  server.get("/identity/:id", async (request) => {
    started.push(request.url);
    await answered;
    clock.now += 50;
    if (++count === 2) setImmediate(finished);
    return { ok: true };
  });
  await server.listen({ host: "127.0.0.1", port: 0 });
  const { port } = server.server.address() as AddressInfo;
  const wait = async (until: () => boolean) => {
    for (let i = 0; i < 200 && !until(); i++) await new Promise((r) => setTimeout(r, 5));
  };
  const ask = async (path: string, ranMs: number) => {
    const client = httpRequest({ host: "127.0.0.1", port, path });
    client.on("error", () => undefined);
    client.end();
    const before = started.length;
    await wait(() => started.length > before);
    clock.now += ranMs;
    client.destroy();
  };

  // Gave up after 300 ms: over the threshold, logged with what it gathered until then.
  await ask("/identity/secret-id", 300);
  await wait(() => slow().length > 0);
  expect(slow()).toHaveLength(1);
  expect(slow()[0]).toMatchObject({
    route: "GET /identity/:id",
    statusCode: null,
    aborted: true,
    responseTimeMs: 300,
    poolAcquires: 0,
    childProcesses: { count: 0, ms: 0 },
  });
  expect(JSON.stringify(slow()[0])).not.toContain("secret-id");

  // Gave up after 20 ms: under the threshold, not a slow request.
  await ask("/identity/other", 20);
  await new Promise((r) => setTimeout(r, 50));
  expect(slow()).toHaveLength(1);

  // The answers written after their clients left do not log either request a second time.
  answer();
  await handled;
  await new Promise((r) => setTimeout(r, 50));
  expect(slow()).toHaveLength(1);
});

test("an event stream is not a slow answer", async () => {
  const { clock, server, slow } = setup();
  server.get("/stream", async (_request, reply) => {
    clock.now += 5000;
    return reply.type("text/event-stream").send("data: done\n\n");
  });
  expect((await server.inject({ method: "GET", url: "/stream" })).statusCode).toBe(200);
  expect(slow()).toEqual([]);
});

test("a request waiting for a used-up pool names the wait and who held the connections", async () => {
  const pool = new FakePool();
  const { clock, server, slow } = setup({ pool });
  const watched = pool as unknown as Pool;
  // Outside a request: the background's connection.
  const background = watched.connect();
  pool.grant();
  const held = await background;
  clock.now += 100;
  server.post("/query", async () => {
    const client = await watched.connect();
    clock.now += 50;
    pool.release(client);
    return { ok: true };
  });
  // The callback form, which pg's own pool.query uses.
  server.get("/callback", async () => {
    await new Promise<void>((resolve) =>
      watched.connect((error, _client, release) => {
        expect(error).toBeUndefined();
        clock.now += 30;
        release();
        resolve();
      }),
    );
    return { ok: true };
  });
  await server.ready();
  // A parsed body: the handler runs in the request's context again (preValidation).
  const answer = server.inject({ method: "POST", url: "/query", payload: { a: 1 } });
  for (let i = 0; i < 20 && pool.waitingCount === 0; i++) await tick();
  expect(pool.waitingCount).toBe(1);
  clock.now += 400;
  pool.release(held);
  pool.grant();
  expect((await answer).statusCode).toBe(200);
  const callback = server.inject({ method: "GET", url: "/callback" });
  for (let i = 0; i < 20 && pool.waitingCount === 0; i++) await tick();
  clock.now += 200;
  pool.grant();
  expect((await callback).statusCode).toBe(200);

  const [query, viaCallback] = slow();
  expect(query).toMatchObject({
    route: "POST /query",
    responseTimeMs: 450,
    poolWaitMs: { total: 400, max: 400 },
    poolAcquires: 1,
    poolHeldMs: 50,
    pool: { size: 1, total: 1, idle: 0, waiting: 0 },
    // The background's connection, held for 100 ms when the request asked.
    poolUsedUp: { holders: 1, longest: [{ route: "background", heldMs: 100 }] },
  });
  expect(viaCallback).toMatchObject({
    route: "GET /callback",
    responseTimeMs: 230,
    poolWaitMs: { total: 200, max: 200 },
    poolAcquires: 1,
    poolHeldMs: 30,
  });
});

test("a pool that is still opening connections is not used up", async () => {
  const pool = new FakePool();
  const { clock, server, slow } = setup({ pool, max: 2 });
  const watched = pool as unknown as Pool;
  const background = watched.connect();
  pool.grant();
  await background;
  server.get("/query", async () => {
    const client = await watched.connect();
    pool.release(client);
    return { ok: true };
  });
  await server.ready();
  const answer = server.inject({ method: "GET", url: "/query" });
  for (let i = 0; i < 20 && pool.waitingCount === 0; i++) await tick();
  // A waiter, but one of two connections open: node-postgres opens the second.
  expect(pool.waitingCount).toBe(1);
  clock.now += 200;
  pool.grant();
  expect((await answer).statusCode).toBe(200);
  expect(slow()).toHaveLength(1);
  expect(slow()[0]).toMatchObject({ route: "GET /query", poolWaitMs: { total: 200 } });
  expect(slow()[0]).not.toHaveProperty("poolUsedUp");
});
