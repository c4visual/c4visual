// The jobs of the knowledge container (ADR-0053 §3) on their own: leases, batches and what every kind of stop leaves
// behind. Who may ask is tested in knowledge-job-routes.test.ts.
import { KNOWLEDGE_TIMES, type KnowledgeJobOffer } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { knowledgeJobs } from "../src/db/schema.ts";
import { type KnowledgeJobHandler, selfTest } from "../src/knowledge-jobs/kinds.ts";
import {
  KNOWLEDGE_WATCH_MS,
  KnowledgeJobs,
  type KnowledgeRefused,
} from "../src/knowledge-jobs/service.ts";
import { type TestDatabase, useTestDatabases } from "./helpers.ts";

const newDatabase = useTestDatabases();
const START = Date.parse("2026-12-28T08:00:00Z");
const NEVER = new AbortController().signal;

/** A kind that takes every batch and writes down what happens to it. */
function recorder(database: TestDatabase, overrides: Partial<KnowledgeJobHandler> = {}) {
  const stored: number[] = [];
  const events: string[] = [];
  const handler: KnowledgeJobHandler = {
    ...selfTest(database.db),
    maxWaitMs: Number.MAX_SAFE_INTEGER / 1e6,
    limits: () => ({ batches: 100, pictures: 2 }),
    addPicture: async () => ({ answer: { hash: "a".repeat(64) } }),
    addBatch: async (_job, number, _body, counted) => {
      await database.db.transaction(counted);
      stored.push(number);
      return "stored";
    },
    end: async (_job, how, settled) => {
      await database.db.transaction(settled);
      events.push(how);
      return true;
    },
    ...overrides,
  };
  return { handler, stored, events };
}

/** One server process on `database`; the clock is shared between processes. */
function process(
  { db }: Pick<TestDatabase, "db">,
  clock: { now: number },
  handler: KnowledgeJobHandler,
) {
  return new KnowledgeJobs({
    db,
    log: { info() {}, warn() {}, error() {} },
    now: () => new Date(clock.now),
    handlers: { "self-test": handler, file: handler, "site-look": handler, site: handler },
  });
}

async function setUp(overrides: Partial<KnowledgeJobHandler> = {}) {
  const database = await newDatabase();
  const clock = { now: START };
  const { handler, stored, events } = recorder(database, overrides);
  const jobs = process(database, clock, handler);
  await jobs.watch();
  /** Time passes while the server watches. */
  const pass = async (ms: number, watching = jobs) => {
    const until = clock.now + ms;
    while (clock.now < until) {
      clock.now = Math.min(until, clock.now + KNOWLEDGE_WATCH_MS * 4);
      await watching.watch();
    }
  };
  const take = async (from = jobs): Promise<KnowledgeJobOffer> => {
    const offer = await from.wait("other", NEVER);
    if (offer === null) throw new Error("no job");
    return offer;
  };
  const row = async () => {
    const [job] = await database.db.select().from(knowledgeJobs);
    if (job === undefined) throw new Error("no row");
    return job;
  };
  const restarted = () => process(database, clock, handler);
  return { database, handler, clock, jobs, stored, events, pass, take, row, restarted };
}

const refused = (refusal: string) =>
  expect.objectContaining({ name: "KnowledgeRefused", refusal }) as KnowledgeRefused;

const LEASE_OVER = KNOWLEDGE_TIMES.lease + 2 * KNOWLEDGE_WATCH_MS * 4;

describe("batches", () => {
  test("a batch sent twice is stored once, also when both arrive together", async () => {
    const { jobs, stored, take, row } = await setUp();
    await jobs.addSelfTest(null);
    const held = await take();
    expect(held.next).toBe(1);
    await jobs.addBatch(held, 1, {});
    await jobs.addBatch(held, 1, {});
    await Promise.all([jobs.addBatch(held, 2, {}), jobs.addBatch(held, 2, {})]);
    await jobs.addBatch(held, 1, {});
    expect(stored).toEqual([1, 2]);
    expect((await row()).lastBatch).toBe(2);
  });

  test("a gap, a batch too many and one the kind does not take are refused", async () => {
    const { handler, jobs, stored, take } = await setUp({
      limits: () => ({ batches: 1, pictures: 0 }),
    });
    const { addBatch } = handler;
    Object.assign(handler, {
      addBatch: (...args: Parameters<typeof addBatch>) =>
        args[2] === "good" ? addBatch(...args) : Promise.resolve("refused"),
    });
    await jobs.addSelfTest(null);
    const held = await take();
    await expect(jobs.addBatch(held, 2, "good")).rejects.toEqual(refused("gap"));
    await expect(jobs.addBatch(held, 1, "bad")).rejects.toEqual(refused("batch"));
    await jobs.addBatch(held, 1, "good");
    await expect(jobs.addBatch(held, 2, "good")).rejects.toEqual(refused("limit"));
    await expect(jobs.addPicture(held, Buffer.from("x"))).rejects.toEqual(refused("limit"));
    expect(stored).toEqual([1]);
  });

  test("a failing store counts nothing: the same batch can come again", async () => {
    let broken = true;
    const { database, handler, jobs, take, row } = await setUp();
    Object.assign(handler, {
      addBatch: async (...[, , , counted]: Parameters<KnowledgeJobHandler["addBatch"]>) => {
        await database.db.transaction(async (tx) => {
          await counted(tx);
          if (broken) throw new Error("disk full");
        });
        return "stored";
      },
    });
    await jobs.addSelfTest(null);
    const held = await take();
    await expect(jobs.addBatch(held, 1, {})).rejects.toThrow("disk full");
    expect((await row()).lastBatch).toBe(0);
    broken = false;
    await jobs.addBatch(held, 1, {});
    expect((await row()).lastBatch).toBe(1);
  });
});

test.each(["batch", "picture"])("a limit met with a %s ends the job for good", async (what) => {
  const { jobs, take, row, events } = await setUp({
    addBatch: async () => "ended",
    addPicture: async () => "ended",
  });
  await jobs.addSelfTest(null);
  const held = await take();
  const sent =
    what === "batch" ? jobs.addBatch(held, 1, {}) : jobs.addPicture(held, Buffer.from("x"));
  await expect(sent).rejects.toEqual(refused("limit"));
  expect(await row()).toMatchObject({ status: "failed", reason: "limit", failures: 0 });
  expect(events).toEqual(["failed"]);
});

describe("the container stops", () => {
  test("a job goes on after its last stored batch, and the old run may send nothing more", async () => {
    const { jobs, pass, take, stored, row } = await setUp();
    await jobs.addSelfTest(null);
    const first = await take();
    await jobs.addBatch(first, 1, {});
    await pass(LEASE_OVER);
    expect(await row()).toMatchObject({ status: "waiting", failures: 1, lease: null });
    await expect(jobs.addBatch(first, 2, {})).rejects.toEqual(refused("lease-lost"));
    const second = await take();
    expect(second).toMatchObject({ id: first.id, next: 2 });
    await expect(jobs.addBatch(first, 2, {})).rejects.toEqual(refused("lease-lost"));
    await expect(jobs.addPicture(first, Buffer.from("x"))).rejects.toEqual(refused("lease-lost"));
    await expect(jobs.renew(first)).rejects.toEqual(refused("lease-lost"));
    await expect(jobs.end(first, { outcome: "done" })).rejects.toEqual(refused("lease-lost"));
    await jobs.addBatch(second, 2, {});
    expect(stored).toEqual([1, 2]);
  });

  test("a job survives five restarts with a batch between each", async () => {
    const { jobs, pass, take, row } = await setUp();
    await jobs.addSelfTest(null);
    for (let number = 1; number <= 5; number++) {
      const held = await take();
      expect(held.next).toBe(number);
      await jobs.addBatch(held, number, {});
      await pass(LEASE_OVER);
    }
    const held = await take();
    await jobs.addBatch(held, 6, {});
    await jobs.end(held, { outcome: "done" });
    expect(await row()).toMatchObject({ status: "done", lastBatch: 6, failures: 0 });
  });

  test("three failures in a row without a new batch end it with the reason", async () => {
    const { jobs, pass, take, row, events } = await setUp();
    await jobs.addSelfTest(null);
    await take();
    await pass(LEASE_OVER);
    await jobs.end(await take(), { outcome: "failed", reason: "error" });
    expect(await row()).toMatchObject({ status: "waiting", failures: 2 });
    expect(events).toEqual([]);
    await take();
    await pass(LEASE_OVER);
    expect(await row()).toMatchObject({ status: "failed", reason: "unreachable" });
    expect(events).toEqual(["failed"]);
    expect((await jobs.list()).selfTest).toMatchObject({ status: "failed", reason: "unreachable" });
  });

  test("a run that renews but does not get on loses the job", async () => {
    const { jobs, clock, take, row } = await setUp();
    await jobs.addSelfTest(null);
    const held = await take();
    const until = clock.now + KNOWLEDGE_TIMES.stall;
    while (clock.now < until - KNOWLEDGE_TIMES.renew) {
      clock.now += KNOWLEDGE_TIMES.renew;
      await jobs.renew(held);
      await jobs.watch();
    }
    clock.now = until;
    await expect(jobs.renew(held)).rejects.toEqual(refused("lease-lost"));
    for (let i = 0; i < 6; i++) {
      clock.now += KNOWLEDGE_TIMES.renew;
      await jobs.watch();
    }
    expect(await row()).toMatchObject({ status: "waiting", failures: 1, reason: "stalled" });
  });
});

describe("one of the two is updated after the other", () => {
  test.each([false, true])(
    "a job loses nothing by it (a file passes through: %s)",
    async (passesInput) => {
      const { database, handler, clock, jobs, take, row } = await setUp({ passesInput });
      await jobs.addSelfTest(null);
      const held = await take();
      await jobs.addBatch(held, 1, {});
      await database.db.update(knowledgeJobs).set({ failures: 2 });
      let isUpdating = true;
      const { db } = database;
      const log = { info() {}, warn() {}, error() {} };
      const now = () => new Date(clock.now);
      const updated = new KnowledgeJobs({
        db,
        log,
        now,
        handlers: { "self-test": handler, file: handler, "site-look": handler, site: handler },
        isUpdating: () => isUpdating,
      });
      if (!passesInput) await updated.watch();
      for (let passed = 0; passed < LEASE_OVER; passed += KNOWLEDGE_WATCH_MS * 4) {
        clock.now += KNOWLEDGE_WATCH_MS * 4;
        await updated.watch();
      }
      if (passesInput) {
        // Its file is gone, whatever the reason.
        expect(await row()).toMatchObject({ status: "failed", reason: "file-needed-again" });
        return;
      }
      expect(await row()).toMatchObject({ status: "waiting", failures: 2, lastBatch: 1 });
      isUpdating = false;
      expect(await updated.wait("other", NEVER)).toMatchObject({ id: held.id, next: 2 });
    },
  );
});

describe("the server stops", () => {
  test("a stop of the server, however long, is no failure: the run goes on with its lease", async () => {
    const { jobs, clock, take, row, restarted } = await setUp();
    await jobs.addSelfTest(null);
    const held = await take();
    await jobs.addBatch(held, 1, {});
    clock.now += 3 * 60 * 60_000;
    const next = restarted();
    await next.watch();
    await next.addBatch(held, 2, {});
    expect(await row()).toMatchObject({ status: "running", lastBatch: 2, failures: 0 });
  });

  test("nor is a database that was away while the server ran: every look failed meanwhile", async () => {
    const { database, handler, clock, jobs, take, row } = await setUp();
    await jobs.addSelfTest(null);
    const held = await take();
    let away = false;
    const db = new Proxy(database.db, {
      get(target, name) {
        if (away) throw new Error("connection refused");
        const value = Reflect.get(target, name);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const server = process({ db }, clock, handler);
    await server.watch();
    away = true;
    for (let passed = 0; passed < 5 * KNOWLEDGE_TIMES.lease; passed += KNOWLEDGE_WATCH_MS) {
      clock.now += KNOWLEDGE_WATCH_MS;
      await expect(server.watch()).rejects.toThrow("connection refused");
    }
    away = false;
    clock.now += KNOWLEDGE_WATCH_MS;
    await server.watch();
    await server.addBatch(held, 1, {});
    expect(await row()).toMatchObject({ status: "running", failures: 0, lastBatch: 1 });
  });

  test("a server that starts without a credential ends what is open, or it would stay so for ever", async () => {
    const { jobs, take, row, events } = await setUp();
    await jobs.addSelfTest(null);
    await take();
    await jobs.endAll();
    expect(await row()).toMatchObject({ status: "failed", reason: "unreachable", lease: null });
    expect(events).toEqual(["failed"]);
    expect(await jobs.heldSubjects()).toEqual(new Set());
  });

  test("a waiting request is answered at once and no job is given out any more", async () => {
    const { jobs, row } = await setUp();
    const waiting = jobs.wait("other", NEVER);
    jobs.close();
    expect(await waiting).toBeNull();
    await jobs.addSelfTest(null);
    expect(await jobs.wait("other", NEVER)).toBeNull();
    expect((await row()).status).toBe("waiting");
  });
});

describe("a file that passes through", () => {
  const passing = { passesInput: true };

  test("is never given out again when the container stops", async () => {
    const { jobs, pass, take, row, events } = await setUp(passing);
    await jobs.addSelfTest(null);
    const held = await take();
    await jobs.addBatch(held, 1, {});
    await pass(LEASE_OVER);
    expect(await row()).toMatchObject({ status: "failed", reason: "file-needed-again" });
    expect(events).toEqual(["failed"]);
  });

  test.each(["waiting", "running"])(
    "ends when the server stops while its job is %s",
    async (at) => {
      const { jobs, take, row, events, restarted } = await setUp(passing);
      await jobs.addSelfTest(null);
      if (at === "running") await take();
      await restarted().watch();
      expect(await row()).toMatchObject({ status: "failed", reason: "file-needed-again" });
      expect(events).toEqual(["failed"]);
    },
  );

  test("what the container says about the file is kept as the reason", async () => {
    const { jobs, take, row } = await setUp(passing);
    await jobs.addSelfTest(null);
    await jobs.end(await take(), { outcome: "failed", reason: "error" });
    expect(await row()).toMatchObject({ status: "failed", reason: "error" });
  });
});

test("a self-test that ends for its age keeps the reason of its last run", async () => {
  const { jobs, clock, take, row } = await setUp({ maxWaitMs: 60_000 });
  await jobs.addSelfTest(null);
  const held = await take();
  for (let passed = 0; passed < KNOWLEDGE_TIMES.stall; passed += KNOWLEDGE_TIMES.renew) {
    clock.now += KNOWLEDGE_TIMES.renew;
    await jobs.renew(held).catch(() => {});
    await jobs.watch();
  }
  for (let i = 0; i < 6; i++) {
    clock.now += KNOWLEDGE_TIMES.renew;
    await jobs.watch();
  }
  expect(await row()).toMatchObject({ status: "failed", reason: "stalled" });
});

test("a job that cannot be ended does not keep the watch from the others", async () => {
  const { database, handler, jobs, clock, take } = await setUp();
  await jobs.addSelfTest(null);
  const broken = await take();
  await database.db.update(knowledgeJobs).set({ failures: 2 });
  await database.client.exec("drop index knowledge_jobs_self_test_idx");
  try {
    await database.db.insert(knowledgeJobs).values({
      kind: "self-test",
      lane: "wiki",
      parameters: { challenge: "0".repeat(64), batches: 1 },
      createdAt: new Date(clock.now + 1),
    });
    const other = await jobs.wait("wiki", NEVER);
    Object.assign(handler, {
      end: async () => {
        throw new Error("cannot be ended");
      },
    });
    for (let i = 0; i < 5; i++) {
      clock.now += KNOWLEDGE_TIMES.renew + 1000;
      await jobs.watch();
    }
    const rows = await database.db.select().from(knowledgeJobs);
    const statusOf = (id: string | undefined) => rows.find((job) => job.id === id)?.status;
    expect([statusOf(broken.id), statusOf(other?.id)]).toEqual(["running", "waiting"]);
  } finally {
    await database.client.exec("delete from knowledge_jobs");
    await database.client.exec(
      `create unique index knowledge_jobs_self_test_idx on knowledge_jobs (kind) where kind = 'self-test' and status in ('waiting', 'running')`,
    );
  }
});

describe("the line", () => {
  test("a new job wakes the waiting request; each lane runs one job at a time", async () => {
    const { jobs, database, clock, take } = await setUp();
    const waiting = jobs.wait("other", NEVER);
    await jobs.addSelfTest(null);
    const held = await waiting;
    expect(held).toMatchObject({ next: 1, job: { kind: "self-test" } });
    // A second one of the same lane waits for its turn, one of the other lane does not.
    const other = {
      kind: "self-test",
      parameters: held?.job.parameters,
      status: "waiting",
    } as const;
    await database.db.update(knowledgeJobs).set({ kind: "self-test" });
    await database.client.exec("drop index knowledge_jobs_self_test_idx");
    try {
      await database.db.insert(knowledgeJobs).values([
        { ...other, lane: "other", createdAt: new Date(clock.now) },
        { ...other, lane: "wiki", createdAt: new Date(clock.now) },
      ]);
      expect(await jobs.wait("wiki", NEVER)).not.toBeNull();
      const gone = new AbortController();
      const second = jobs.wait("other", gone.signal);
      await jobs.watch();
      gone.abort();
      expect(await second).toBeNull();
      if (held !== null) await jobs.end(held, { outcome: "done" });
      expect((await take()).id).not.toBe(held?.id);
    } finally {
      await database.client.exec("delete from knowledge_jobs");
      await database.client.exec(
        `create unique index knowledge_jobs_self_test_idx on knowledge_jobs (kind) where kind = 'self-test' and status in ('waiting', 'running')`,
      );
    }
  });

  test("a job given to a request that has gone meanwhile goes back without a failure", async () => {
    const gone = new AbortController();
    const { jobs, row } = await setUp({
      offer: () => {
        gone.abort();
        return { kind: "self-test", parameters: { challenge: "0".repeat(64), batches: 1 } };
      },
    });
    await jobs.addSelfTest(null);
    expect(await jobs.wait("other", gone.signal)).toBeNull();
    expect(await row()).toMatchObject({ status: "waiting", failures: 0, lease: null });
  });

  test("one self-test at a time; one that finds no container ends after some minutes", async () => {
    const { jobs, database, pass, row } = await setUp({ maxWaitMs: 60_000 });
    await jobs.addSelfTest(null);
    await jobs.addSelfTest(null);
    expect(await database.db.select().from(knowledgeJobs)).toHaveLength(1);
    await pass(90_000);
    expect(await row()).toMatchObject({ status: "failed", reason: "unreachable" });
  });

  test("a state is held while a job that fills it waits or runs", async () => {
    const { jobs, take } = await setUp();
    const subject = "11111111-1111-4111-8111-111111111111";
    const parameters = { challenge: "0".repeat(64), batches: 1 };
    await jobs.add({ kind: "self-test", parameters, subject, createdBy: null });
    expect(await jobs.heldSubjects()).toEqual(new Set([subject]));
    const held = await take();
    expect(await jobs.heldSubjects()).toEqual(new Set([subject]));
    await jobs.end(held, { outcome: "done" });
    expect(await jobs.heldSubjects()).toEqual(new Set());
  });

  test("ended jobs are deleted after 30 days, open ones never", async () => {
    const { jobs, database, clock, take } = await setUp();
    await jobs.addSelfTest(null);
    const held = await take();
    await jobs.end(held, { outcome: "done" });
    await jobs.addSelfTest(null);
    clock.now += 31 * 24 * 60 * 60_000;
    await jobs.watch();
    const left = await database.db.select().from(knowledgeJobs);
    expect(left).toHaveLength(1);
    expect(left[0]?.id).not.toBe(held.id);
    await database.db.delete(knowledgeJobs).where(eq(knowledgeJobs.id, left[0]?.id ?? ""));
  });
});
