import { AsyncLocalStorage } from "node:async_hooks";
import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { performance } from "node:perf_hooks";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";

/**
 * An answer slower than this is logged at info as `slow request`, with what it waited for:
 * the event loop's lag while it ran, its waits for a pooled database connection, the time it held
 * one, the child processes (git) it waited for, and, when the pool was used up, which routes held
 * its connections. A request whose client gave up (closed the connection before the answer was
 * written) is logged as `aborted` once it has run this long, with the figures gathered until then:
 * a slow answer nobody waited for. Event streams, open for as long as their reader stays, are
 * left out.
 */
export const SLOW_REQUEST_MS = 1000;
/** How often the event loop's lag is sampled. */
export const LAG_SAMPLE_MS = 100;
/** Lag samples kept: the window of the slowest answer this can explain (2.5 minutes). */
const LAG_HISTORY = 1500;
/** Holders named in a used-up pool's entry, the longest first. */
const HOLDERS_LISTED = 10;
/** The route of database work outside a request: schedules, startup, recovery. */
const BACKGROUND = "background";

interface RequestLoad {
  readonly route: string;
  readonly start: number;
  poolWaitMs: number;
  poolWaitMaxMs: number;
  acquires: number;
  /**
   * Summed time between acquiring and releasing a pooled connection: its queries and lock waits,
   * but also any work it does inside an open transaction (git, an outbound call, a compile).
   */
  heldMs: number;
  processes: number;
  /** Summed lifetimes of its child processes: more than its time when they overlapped. */
  processMs: number;
  /** The pool's holders when this request first found it used up. */
  exhausted: { readonly holders: number; readonly longest: readonly PoolHolder[] } | undefined;
}

export interface PoolHolder {
  readonly route: string;
  readonly heldMs: number;
}

export interface LoadMonitorOptions {
  /** Default: {@link SLOW_REQUEST_MS}. */
  readonly slowMs?: number;
  /** Default: {@link LAG_SAMPLE_MS}. */
  readonly sampleMs?: number;
  /** Monotonic milliseconds; default: `performance.now()`. Tests drive their own. */
  readonly now?: () => number;
}

type ConnectCallback = (
  error: Error | undefined,
  client: PoolClient | undefined,
  release: (release?: unknown) => void,
) => void;

/**
 * Explains slow answers: one per process, given to `buildApp` by main.ts with the
 * database pool it watches. Requests, the pool's acquires and releases and the lag samples are
 * kept in memory only; nothing of a request's content is recorded, only its route pattern.
 */
export class LoadMonitor {
  private readonly slowMs: number;
  private readonly sampleMs: number;
  private readonly now: () => number;
  private readonly storage = new AsyncLocalStorage<RequestLoad>();
  private readonly loads = new WeakMap<FastifyRequest, RequestLoad>();
  private readonly holders = new Map<
    PoolClient,
    { readonly since: number; readonly route: string; readonly load: RequestLoad | undefined }
  >();
  private readonly lags: { at: number; ms: number }[] = [];
  private pool: { readonly pool: Pool; readonly max: number } | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private last = 0;
  /** Node's `child_process` channel: each process the request's code spawns, in its context. */
  private readonly spawned = (message: unknown) => {
    const load = this.storage.getStore();
    const child = (message as { process?: ChildProcess }).process;
    if (load === undefined || child === undefined) return;
    const started = this.now();
    load.processes += 1;
    child.once("close", () => {
      load.processMs += this.now() - started;
    });
  };

  constructor(options: LoadMonitorOptions = {}) {
    this.slowMs = options.slowMs ?? SLOW_REQUEST_MS;
    this.sampleMs = options.sampleMs ?? LAG_SAMPLE_MS;
    this.now = options.now ?? (() => performance.now());
  }

  /** Samples the event loop's lag until {@link stop}; the timer keeps no process alive. */
  start(): void {
    if (this.timer !== undefined) return;
    this.last = this.now();
    this.timer = setInterval(() => this.sample(), this.sampleMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One lag sample: how much later than its interval the timer ran. Public for tests. */
  sample(at = this.now()): void {
    const lag = at - this.last - this.sampleMs;
    this.last = at;
    if (lag <= 0) return;
    this.lags.push({ at, ms: lag });
    if (this.lags.length > LAG_HISTORY) this.lags.shift();
  }

  /** Counts each connection a request waits for and holds; `max` is the pool's size. */
  watchPool(pool: Pool, max: number): void {
    this.pool = { pool, max };
    const connect = pool.connect.bind(pool) as (callback?: ConnectCallback) => unknown;
    const watched = (callback?: ConnectCallback) => {
      const load = this.storage.getStore();
      const started = this.now();
      if (load !== undefined && load.exhausted === undefined && this.usedUp())
        load.exhausted = this.holderList(started);
      const acquired = (client: PoolClient | undefined) => {
        const at = this.now();
        if (load !== undefined) {
          const waited = at - started;
          load.acquires += 1;
          load.poolWaitMs += waited;
          load.poolWaitMaxMs = Math.max(load.poolWaitMaxMs, waited);
        }
        if (client !== undefined)
          this.holders.set(client, { since: at, route: load?.route ?? BACKGROUND, load });
      };
      if (callback === undefined)
        return (connect() as Promise<PoolClient>).then((client) => {
          acquired(client);
          return client;
        });
      connect((error, client, release) => {
        acquired(error === undefined ? client : undefined);
        callback(error, client, release);
      });
      return undefined;
    };
    pool.connect = watched as Pool["connect"];
    pool.on("release", (_error: Error | undefined, client: PoolClient) => {
      const held = this.holders.get(client);
      if (held === undefined) return;
      this.holders.delete(client);
      if (held.load !== undefined) held.load.heldMs += this.now() - held.since;
    });
    pool.on("remove", (client) => {
      this.holders.delete(client as PoolClient);
    });
  }

  /** The hooks of every route; registered before any other, so the auth's queries count too. */
  register(app: FastifyInstance): void {
    app.addHook("onRequest", (request, reply, done) => {
      const load: RequestLoad = {
        // Another request's line may name who held the connections: never that somebody just called an anonymous route.
        route:
          request.routeOptions.config.anonymous === true
            ? BACKGROUND
            : `${request.method} ${request.routeOptions.url ?? "(no route)"}`,
        start: this.now(),
        poolWaitMs: 0,
        poolWaitMaxMs: 0,
        acquires: 0,
        heldMs: 0,
        processes: 0,
        processMs: 0,
        exhausted: undefined,
      };
      this.loads.set(request, load);
      // The client gave up: the socket closed before the answer was written. onResponse does not
      // run then (Fastify runs it on the response's `finish` or `error`), and Fastify's
      // onRequestAbort misses a GET whose request was read completely. An answer written later
      // finds its entry gone and is not logged twice.
      reply.raw.once("close", () => {
        if (!reply.raw.writableFinished) this.finish(request, reply, true);
      });
      this.storage.run(load, done);
    });
    // A request body is parsed in the socket's context: the handler runs in the request's again.
    app.addHook("preValidation", (request, _reply, done) => {
      const load = this.loads.get(request);
      if (load === undefined) done();
      else this.storage.run(load, done);
    });
    app.addHook("onResponse", (request, reply, done) => {
      this.finish(request, reply);
      done();
    });
    app.addHook("onReady", (done) => {
      this.start();
      subscribe("child_process", this.spawned);
      done();
    });
    app.addHook("onClose", (_instance, done) => {
      this.stop();
      unsubscribe("child_process", this.spawned);
      done();
    });
  }

  private finish(request: FastifyRequest, reply: FastifyReply, aborted = false): void {
    const load = this.loads.get(request);
    if (load === undefined) return;
    this.loads.delete(request);
    const end = this.now();
    const elapsed = end - load.start;
    if (elapsed < this.slowMs) return;
    if (String(reply.getHeader("content-type") ?? "").startsWith("text/event-stream")) return;
    // A block that ended just now is not sampled yet: the timer is overdue by it.
    const overdue = this.timer === undefined ? 0 : Math.max(0, end - this.last - this.sampleMs);
    let lagTotal = overdue,
      lagMax = overdue;
    for (const { at, ms } of this.lags) {
      if (at <= load.start || at > end) continue;
      lagTotal += ms;
      lagMax = Math.max(lagMax, ms);
    }
    const pool = this.pool?.pool;
    request.log.info(
      {
        route: load.route,
        // An aborted request has no answer yet: its status code would be Fastify's default.
        statusCode: aborted ? null : reply.statusCode,
        ...(aborted ? { aborted: true } : {}),
        responseTimeMs: Math.round(elapsed),
        eventLoopLagMs: { total: Math.round(lagTotal), max: Math.round(lagMax) },
        poolWaitMs: { total: Math.round(load.poolWaitMs), max: Math.round(load.poolWaitMaxMs) },
        poolAcquires: load.acquires,
        poolHeldMs: Math.round(load.heldMs),
        childProcesses: { count: load.processes, ms: Math.round(load.processMs) },
        ...(pool === undefined
          ? {}
          : {
              pool: {
                size: this.pool?.max,
                total: pool.totalCount,
                idle: pool.idleCount,
                waiting: pool.waitingCount,
              },
            }),
        ...(load.exhausted === undefined ? {} : { poolUsedUp: load.exhausted }),
      },
      "slow request",
    );
  }

  /**
   * Every connection open and none idle. Not a waiter alone: node-postgres queues every acquire,
   * also one it answers by opening a new connection, so a growing pool has waiters too.
   */
  private usedUp(): boolean {
    if (this.pool === undefined) return false;
    const { pool, max } = this.pool;
    return pool.idleCount === 0 && pool.totalCount >= max;
  }

  private holderList(at: number): { holders: number; longest: PoolHolder[] } {
    const longest = [...this.holders.values()]
      .map(({ since, route }) => ({ route, heldMs: Math.round(at - since) }))
      .sort((a, b) => b.heldMs - a.heldMs || a.route.localeCompare(b.route))
      .slice(0, HOLDERS_LISTED);
    return { holders: this.holders.size, longest };
  }
}
