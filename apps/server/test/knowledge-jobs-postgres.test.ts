// The jobs of the knowledge container when several requests touch one at the same moment, in a real PostgreSQL: the database of the
// other tests runs one transaction after the other and shows neither a race nor a deadlock. Skipped unless C4V_TEST_DATABASE_URL
// points at a server (as test/postgres.test.ts). Each run creates and drops its own database.
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { knowledgeJobs } from "../src/db/schema.ts";
import { connectDatabase, type DatabaseConnection, migrateDatabase } from "../src/index.ts";
import { knowledgeJobHandlers, selfTestAnswer } from "../src/knowledge-jobs/kinds.ts";
import { KnowledgeJobs, KnowledgeRefused } from "../src/knowledge-jobs/service.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_test_${randomBytes(6).toString("hex")}`;
let connection: DatabaseConnection | undefined;
const NEVER = new AbortController().signal;
const ROUNDS = 15;

beforeAll(async () => {
  if (!adminUrl) return;
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`create database ${name}`);
  } finally {
    await client.end();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  connection = connectDatabase(url.toString());
  await migrateDatabase(connection.db);
});

afterAll(async () => {
  if (!adminUrl) return;
  await connection?.close();
  await dropOwnedPostgresDatabase(adminUrl, name);
});

beforeEach(async () => {
  await connection?.db.delete(knowledgeJobs);
});

/** A service that has looked once, so that leases count. */
async function service() {
  const { db } = connection as DatabaseConnection;
  const jobs = new KnowledgeJobs({
    db,
    log: { info() {}, warn() {}, error() {} },
    handlers: knowledgeJobHandlers(db, undefined as never, undefined as never),
  });
  await jobs.watch();
  return jobs;
}

/** A self-test that a run holds, and its first batch. */
async function heldSelfTest(jobs: KnowledgeJobs) {
  await jobs.addSelfTest(null);
  const offer = await jobs.wait("other", NEVER);
  if (offer?.job.kind !== "self-test") throw new Error("no self-test");
  const { challenge } = offer.job.parameters;
  const batch = (number: number) =>
    jobs.addBatch(offer, number, { answer: selfTestAnswer(challenge, number), picture: null });
  return { offer, batch };
}

const jobOf = async () => {
  const [job] = await (connection as DatabaseConnection).db.select().from(knowledgeJobs);
  if (job === undefined) throw new Error("no job");
  return job;
};
/** What may happen to a request that lost a race; anything else, a deadlock above all, fails the test. */
const outcome = (work: Promise<unknown>) =>
  work.then(
    () => "done",
    (error: unknown) => {
      if (error instanceof KnowledgeRefused) return error.refusal;
      throw error;
    },
  );

test.skipIf(!adminUrl)("requests that wait together never get the same job", async () => {
  const [first, second] = await Promise.all([service(), service()]);
  for (let round = 0; round < ROUNDS; round++) {
    await first.addSelfTest(null);
    const gone = new AbortController();
    const waits = [first, second, first, second].map((jobs) => jobs.wait("other", gone.signal));
    const winner = await Promise.any(
      waits.map(async (wait) => (await wait) ?? Promise.reject(new Error("none"))),
    );
    gone.abort();
    const offers = (await Promise.all(waits)).filter((offer) => offer !== null);
    expect(offers).toEqual([winner]);
    expect(await jobOf()).toMatchObject({ status: "running", failures: 0 });
    await (connection as DatabaseConnection).db.delete(knowledgeJobs);
  }
});

test.skipIf(!adminUrl)(
  "a batch that comes several times at once is counted once, beside renewals and looks",
  async () => {
    const jobs = await service();
    const { offer, batch } = await heldSelfTest(jobs);
    for (const number of [1, 2]) {
      const outcomes = await Promise.all([
        ...[1, 2, 3, 4].map(() => outcome(batch(number))),
        outcome(jobs.renew(offer)),
        outcome(jobs.watch()),
        outcome(jobs.heldSubjects()),
      ]);
      expect(new Set(outcomes)).toEqual(new Set(["done"]));
      expect(await jobOf()).toMatchObject({ status: "running", lastBatch: number, failures: 0 });
    }
  },
);

test.skipIf(!adminUrl)("a job that is ended from several sides at once ends once", async () => {
  const jobs = await service();
  const { db } = connection as DatabaseConnection;
  for (let round = 0; round < ROUNDS; round++) {
    const { offer, batch } = await heldSelfTest(jobs);
    const outcomes = await Promise.all([
      outcome(batch(1)),
      outcome(jobs.end(offer, { outcome: "failed", reason: "error" })),
      outcome(jobs.cutOff(offer.id)),
      outcome(jobs.watch()),
      outcome(jobs.renew(offer)),
    ]);
    for (const one of outcomes) expect(["done", "lease-lost"]).toContain(one);
    const job = await jobOf();
    // Given up it waits again, cut off it has failed: whichever was first, nobody holds it any more.
    expect(["waiting", "failed"]).toContain(job.status);
    expect(job).toMatchObject({ lease: null, leaseUntil: null });
    expect(job.failures).toBeLessThanOrEqual(1);
    await db.delete(knowledgeJobs);
  }
});
