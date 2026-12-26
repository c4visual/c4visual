import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  CompilePool,
  CompilePoolError,
  MAX_WAITING_PER_SESSION,
} from "../src/model/compile-pool.ts";
import { CompileGate } from "./fixtures/compile-gate.ts";
import type { FixtureWorkerData } from "./fixtures/compile-worker.ts";

const workerUrl = new URL("./fixtures/compile-worker.ts", import.meta.url);
const pools: CompilePool[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});
function fixture(
  size = 1,
  options: {
    maxInterviewTasks?: number;
    maxQueuedInteractive?: number;
    queueWaitMs?: number;
    executionMs?: number;
  } = {},
) {
  const gate = new CompileGate();
  const workerData: FixtureWorkerData = { gate: gate.buffer };
  const pool = new CompilePool({ size, workerUrl, workerData, ...options });
  pools.push(pool);
  return { pool, gate };
}
const command = (value: string) => new Map([["command", value]]);
const interview = (pool: CompilePool, session: string, value = "echo", signal?: AbortSignal) =>
  pool.applyInterviewOperations(session, command(value), [], {}, signal);
/** A participant preview's admission: it waits for its session key instead of refusing. */
const waitFor = (pool: CompilePool, session: string, value = "echo", signal?: AbortSignal) =>
  pool.applyInterviewOperations(session, command(value), [], {}, signal, "wait");
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (error: unknown) => error,
  );

interface Echo {
  readonly threadId: number;
  readonly paths: string[];
}
const echo = async (pool: CompilePool) => (await pool.compile(command("echo"))) as unknown as Echo;

describe("compile pool interview scheduling", () => {
  test("a queued interactive timeout releases admission while the worker is still occupied", async () => {
    const { pool, gate } = fixture(1, {
      maxQueuedInteractive: 1,
      queueWaitMs: 100,
      executionMs: 10_000,
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const running = pool.compile(command("hold"));
    await gate.waitForStarted(1);
    const queued = outcome(echo(pool));
    await expect(echo(pool)).rejects.toMatchObject({ reason: "overloaded" });
    await vi.advanceTimersByTimeAsync(100);
    expect(await queued).toMatchObject({ reason: "queue_timeout" });
    const retry = echo(pool);
    expect(pool.stats.queued.interactive).toBe(1);
    gate.release();
    await Promise.all([running, retry]);
  });
  test("one worker serves interactive work first under three-session saturation, overload and timeout", async () => {
    const { pool, gate } = fixture(1, { maxInterviewTasks: 3, executionMs: 100 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = outcome(interview(pool, "one", "hold"));
    await gate.waitForStarted(1);
    const order: string[] = [];
    const second = interview(pool, "two").then(() => order.push("two"));
    const third = interview(pool, "three").then(() => order.push("three"));
    await expect(interview(pool, "four")).rejects.toMatchObject({
      reason: "overloaded",
      retryable: true,
    });
    await expect(interview(pool, "one")).rejects.toMatchObject({
      reason: "session_busy",
      retryable: true,
    });
    const interactive = pool.compile(command("echo")).then(() => order.push("interactive"));
    expect(pool.stats).toMatchObject({
      running: { interactive: 0, interview: 1 },
      queued: { interactive: 1, interview: 2 },
      overloaded: 1,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toMatchObject({ reason: "execution_timeout" });
    // No gate release: the timed-out interview cannot keep occupying the only worker.
    await Promise.all([second, third, interactive]);
    expect(order).toEqual(["interactive", "two", "three"]);
    expect(pool.stats).toMatchObject({
      completed: 3,
      failed: 1,
      executionTimeouts: 1,
      running: { interactive: 0, interview: 0 },
      queued: { interactive: 0, interview: 0 },
    });
  });

  test.each([2, 3])(
    "%i workers reserve one slot for interactive work even while interview backlog remains",
    async (size) => {
      const { pool, gate } = fixture(size);
      const held = Array.from({ length: size - 1 }, (_, i) =>
        interview(pool, `running-${i}`, "hold"),
      );
      await gate.waitForStarted(size - 1);
      const queued = interview(pool, "waiting");
      const interactive = await echo(pool);
      expect(interactive.threadId).toBeGreaterThan(0);
      expect(gate.started).toBe(size);
      expect(pool.stats).toMatchObject({
        running: { interview: size - 1 },
        queued: { interview: 1 },
      });
      gate.release();
      await Promise.all([...held, queued]);
    },
  );

  test("queued cancellation and revocation remove only the owned draft; the session can retry when authorized", async () => {
    const { pool, gate } = fixture();
    const running = pool.compile(command("hold"));
    await gate.waitForStarted(1);
    const controller = new AbortController();
    const cancelled = outcome(interview(pool, "cancelled", "echo", controller.signal));
    const revoked = outcome(interview(pool, "revoked"));
    controller.abort();
    expect(pool.cancelInterviewSession("revoked")).toBe(true);
    expect(pool.cancelInterviewSession("unknown")).toBe(false);
    expect(pool.cancelInterviewSession("revoked")).toBe(false);
    expect(await cancelled).toMatchObject({ reason: "cancelled", retryable: false });
    expect(await revoked).toMatchObject({ reason: "cancelled", retryable: false });
    expect(pool.stats).toMatchObject({ queued: { interview: 0 }, cancelled: 2 });
    const retry = interview(pool, "cancelled");
    gate.release();
    await Promise.all([running, retry]);
    expect(gate.started).toBe(2);
  });

  test("a queue deadline refuses the waiting draft without terminating an unrelated worker", async () => {
    const { pool, gate } = fixture(1, { queueWaitMs: 100, executionMs: 10_000 });
    const worker = await echo(pool);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const running = pool.compile(command("hold"));
    await gate.waitForStarted(2);
    const waiting = outcome(interview(pool, "waiting"));
    await vi.advanceTimersByTimeAsync(100);
    expect(await waiting).toMatchObject({ reason: "queue_timeout", retryable: true });
    expect(pool.stats).toMatchObject({
      queueTimeouts: 1,
      executionTimeouts: 0,
      queued: { interview: 0 },
    });
    gate.release();
    await running;
    expect((await echo(pool)).threadId).toBe(worker.threadId);
  });

  test("execution timeout kills a runaway real worker and the queued interactive request runs on its replacement", async () => {
    const { pool, gate } = fixture(1, { executionMs: 100, queueWaitMs: 10_000 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const original = await echo(pool);
    const runaway = outcome(interview(pool, "runaway", "hold"));
    await gate.waitForStarted(2);
    const replacement = echo(pool);
    await vi.advanceTimersByTimeAsync(100);
    expect(await runaway).toBeInstanceOf(CompilePoolError);
    expect(await runaway).toMatchObject({ reason: "execution_timeout", retryable: false });
    // Never release the gate: promise rejection alone cannot make this next answer arrive.
    expect((await replacement).threadId).not.toBe(original.threadId);
    expect(pool.stats).toMatchObject({
      executionTimeouts: 1,
      running: { interview: 0 },
      completed: 2,
      // The pool terminated the runaway worker: no crash.
      crashes: 0,
    });
  });

  test("aborting a running draft really terminates it, ignores stale work and frees its session", async () => {
    const { pool, gate } = fixture();
    const original = await echo(pool);
    const controller = new AbortController();
    const running = outcome(interview(pool, "draft", "hold", controller.signal));
    await gate.waitForStarted(2);
    controller.abort();
    expect(await running).toMatchObject({ reason: "cancelled", retryable: false });
    await expect(interview(pool, "draft")).rejects.toMatchObject({ reason: "session_busy" });
    expect((await echo(pool)).threadId).not.toBe(original.threadId);
    await interview(pool, "draft");
    expect(pool.stats).toMatchObject({ cancelled: 1, running: { interview: 0 } });
  });

  test("retiring workers retain physical reservation, global admission and session lock until exit", async () => {
    const { pool, gate } = fixture(4, { maxInterviewTasks: 4 });
    const controller = new AbortController();
    const original = outcome(interview(pool, "original", "hold", controller.signal));
    await gate.waitForStarted(1);
    const terminate = Worker.prototype.terminate;
    let finishTermination: (() => void) | undefined;
    let exited: Promise<number> | undefined;
    vi.spyOn(Worker.prototype, "terminate").mockImplementationOnce(function (this: Worker) {
      return new Promise<number>((resolve, reject) => {
        finishTermination = () => {
          exited = terminate.call(this);
          void exited.then(resolve, reject);
        };
      });
    });
    controller.abort();
    expect(await original).toMatchObject({ reason: "cancelled" });
    await expect(interview(pool, "original")).rejects.toMatchObject({ reason: "session_busy" });
    const next = ["two", "three", "four"].map((id) => interview(pool, id, "hold"));
    await gate.waitForStarted(3);
    await expect(interview(pool, "five")).rejects.toMatchObject({ reason: "overloaded" });
    // The dead-but-not-exited interview still occupies its original slot and class quota.
    // Only two new interviews start; the fourth physical worker is available to a user's read.
    await echo(pool);
    expect(gate.started).toBe(4);
    expect(pool.stats).toMatchObject({
      workers: 4,
      terminating: 1,
      running: { interview: 3 },
      queued: { interview: 1 },
    });
    expect(finishTermination).toBeTypeOf("function");
    finishTermination?.();
    gate.release();
    await exited;
    await Promise.all(next);
    await interview(pool, "original");
  });

  test("draft compiles share the same session lock and global admission as draft applies", async () => {
    const { pool, gate } = fixture(1, { maxInterviewTasks: 1 });
    const applying = interview(pool, "same", "hold");
    await gate.waitForStarted(1);
    await expect(pool.compileInterview("same", command("echo"), [])).rejects.toMatchObject({
      reason: "session_busy",
    });
    await expect(pool.compileInterview("other", command("echo"), [])).rejects.toMatchObject({
      reason: "overloaded",
    });
    gate.release();
    await applying;
    await pool.compileInterview("same", command("echo"), []);
  });

  test("invalid scheduler configuration and empty session ids never admit work", async () => {
    for (const value of [0, -1, 0.5, NaN, Infinity, 2_147_483_648]) {
      for (const name of ["size", "maxInterviewTasks", "queueWaitMs", "executionMs"] as const) {
        expect(() => new CompilePool({ size: 1, [name]: value })).toThrow(RangeError);
      }
    }
    const { pool } = fixture();
    await expect(interview(pool, "")).rejects.toThrow(RangeError);
    await expect(interview(pool, " ")).rejects.toThrow(RangeError);
    await expect(interview(pool, "x".repeat(257))).rejects.toThrow(RangeError);
    expect(pool.workers).toBe(0);
  });

  test("request clone failures release a live worker and the same session admission", async () => {
    const { pool } = fixture();
    const original = await echo(pool);
    const badFiles = new Map([["uncloneable", () => undefined]]) as never;
    await expect(pool.applyInterviewOperations("draft", badFiles, [])).rejects.toMatchObject({
      name: "DataCloneError",
    });
    await interview(pool, "draft");
    expect((await echo(pool)).threadId).toBe(original.threadId);
    expect(pool.stats).toMatchObject({ failed: 1, completed: 3 });
  });

  test.each(["exit", "crash"])(
    "%s releases retiring admission and reentrant queues progress on a replacement",
    async (failure) => {
      const { pool } = fixture();
      const original = await echo(pool);
      const failed = outcome(interview(pool, "failing", failure));
      const queued = interview(pool, "queued");
      expect(await failed).toBeInstanceOf(Error);
      await queued;
      await interview(pool, "failing");
      expect((await echo(pool)).threadId).not.toBe(original.threadId);
    },
  );

  test("close also stops an already retiring worker and clears physical/session occupancy", async () => {
    const { pool, gate } = fixture();
    const controller = new AbortController();
    const running = outcome(interview(pool, "draft", "hold", controller.signal));
    await gate.waitForStarted(1);
    // Delay the first terminate call, then let close use the real termination path.
    vi.spyOn(Worker.prototype, "terminate").mockImplementationOnce(
      () => new Promise<number>(() => {}),
    );
    controller.abort();
    expect(await running).toMatchObject({ reason: "cancelled" });
    expect(pool.stats).toMatchObject({ terminating: 1, running: { interview: 1 } });
    await pool.close();
    expect(pool.stats).toMatchObject({
      workers: 0,
      terminating: 0,
      running: { interview: 0 },
      queued: { interview: 0 },
    });
    await expect(interview(pool, "draft")).rejects.toMatchObject({ reason: "closed" });
  });

  test("an already aborted signal never admits work; close rejects and cleans queued and running work", async () => {
    const { pool, gate } = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(interview(pool, "cancelled", "echo", controller.signal)).rejects.toMatchObject({
      reason: "cancelled",
    });
    expect(pool.workers).toBe(0);
    const running = outcome(interview(pool, "running", "hold"));
    await gate.waitForStarted(1);
    const waiting = outcome(interview(pool, "waiting"));
    await pool.close();
    expect(await running).toMatchObject({ reason: "closed" });
    expect(await waiting).toMatchObject({ reason: "closed" });
    expect(pool.stats).toMatchObject({
      workers: 0,
      queued: { interview: 0 },
      running: { interview: 0 },
    });
  });
});

// Two previews of one interview session share a key. A second one waits for the first
// instead of being refused, so the participant's draft panel never shows a `session_busy` error.
describe("compile pool waiting session admission", () => {
  test("a waiting task runs after its session's running task, FIFO; a refusing one still gets session_busy", async () => {
    const { pool, gate } = fixture();
    const order: string[] = [];
    const first = waitFor(pool, "same", "hold").then(() => order.push("first"));
    await gate.waitForStarted(1);
    await expect(interview(pool, "same")).rejects.toMatchObject({ reason: "session_busy" });
    const second = waitFor(pool, "same").then(() => order.push("second"));
    const third = pool
      .compileInterview("same", command("echo"), [], undefined, "wait")
      .then(() => order.push("third"));
    expect(pool.stats).toMatchObject({ running: { interview: 1 }, queued: { interview: 2 } });
    gate.release();
    await Promise.all([first, second, third]);
    expect(order).toEqual(["first", "second", "third"]);
    expect(gate.started).toBe(3);
  });

  test("a task waiting behind a cancelled one starts only once that worker has exited", async () => {
    // Three workers allow two running interviews: only the session key holds the waiting task.
    const { pool, gate } = fixture(3);
    const controller = new AbortController();
    const cancelled = outcome(waitFor(pool, "same", "hold", controller.signal));
    await gate.waitForStarted(1);
    const next = waitFor(pool, "same");
    const terminate = Worker.prototype.terminate;
    let finishTermination: (() => void) | undefined;
    let exited: Promise<number> | undefined;
    vi.spyOn(Worker.prototype, "terminate").mockImplementationOnce(function (this: Worker) {
      return new Promise<number>((resolve, reject) => {
        finishTermination = () => {
          exited = terminate.call(this);
          void exited.then(resolve, reject);
        };
      });
    });
    controller.abort();
    expect(await cancelled).toMatchObject({ reason: "cancelled" });
    // A user's read still runs on another worker; the waiting task has not started.
    await echo(pool);
    expect(gate.started).toBe(2);
    expect(pool.stats).toMatchObject({ terminating: 1, queued: { interview: 1 } });
    finishTermination?.();
    await exited;
    await next;
    expect(gate.started).toBe(3);
  });

  test("waiting tasks count against the global cap and leave on abort and queue deadline", async () => {
    const { pool, gate } = fixture(1, { maxInterviewTasks: 2, queueWaitMs: 100 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const running = outcome(waitFor(pool, "same", "hold"));
    await gate.waitForStarted(1);
    const controller = new AbortController();
    const aborted = outcome(waitFor(pool, "same", "echo", controller.signal));
    await expect(interview(pool, "other")).rejects.toMatchObject({ reason: "overloaded" });
    controller.abort();
    expect(await aborted).toMatchObject({ reason: "cancelled", retryable: false });
    const late = outcome(waitFor(pool, "same"));
    await vi.advanceTimersByTimeAsync(100);
    expect(await late).toMatchObject({ reason: "queue_timeout", retryable: true });
    expect(pool.stats).toMatchObject({ queued: { interview: 0 }, queueTimeouts: 1 });
    gate.release();
    expect(await running).toBe("ok");
    expect(gate.started).toBe(1);
  });

  test("at most two tasks wait per key; a further one gets session_busy and other sessions keep their slots", async () => {
    const { pool, gate } = fixture(1, { maxInterviewTasks: 8 });
    expect(MAX_WAITING_PER_SESSION).toBe(2);
    const running = outcome(waitFor(pool, "same:preview", "hold"));
    await gate.waitForStarted(1);
    const waiting = [
      outcome(waitFor(pool, "same:preview")),
      outcome(waitFor(pool, "same:preview")),
    ];
    await expect(waitFor(pool, "same:preview")).rejects.toMatchObject({
      reason: "session_busy",
      retryable: true,
    });
    expect(pool.stats).toMatchObject({ queued: { interview: 2 }, overloaded: 0 });
    // The writer's turn and another session are still admitted beside the bounded previews.
    const writer = outcome(interview(pool, "same"));
    const other = outcome(interview(pool, "other"));
    expect(pool.stats).toMatchObject({ queued: { interview: 4 } });
    gate.release();
    expect(await running).toBe("ok");
    expect(await Promise.all([...waiting, writer, other])).toEqual(["ok", "ok", "ok", "ok"]);
    expect(gate.started).toBe(5);
  });

  test("cancelling the session also cancels its waiting tasks; close rejects them", async () => {
    const { pool, gate } = fixture();
    const running = outcome(waitFor(pool, "same", "hold"));
    await gate.waitForStarted(1);
    const waiting = outcome(waitFor(pool, "same"));
    const other = waitFor(pool, "other");
    expect(pool.cancelInterviewSession("same")).toBe(true);
    expect(await waiting).toMatchObject({ reason: "cancelled" });
    expect(await running).toMatchObject({ reason: "cancelled" });
    await other;
    const holding = outcome(waitFor(pool, "same", "hold"));
    await gate.waitForStarted(3);
    const closed = outcome(waitFor(pool, "same"));
    await pool.close();
    expect(await closed).toMatchObject({ reason: "closed" });
    expect(await holding).toMatchObject({ reason: "closed" });
    expect(pool.stats).toMatchObject({ queued: { interview: 0 }, running: { interview: 0 } });
  });
});
