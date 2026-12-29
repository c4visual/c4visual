// The reading of a site while a person, the container and the clock touch it at the same moment, in a real PostgreSQL (#662): PGlite has one connection and shows no
// deadlock. Skipped unless C4V_TEST_DATABASE_URL points at a server (see postgres.test.ts).
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Principal } from "../src/auth/permissions.ts";
import { connectDatabase, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import { knowledgeJobs, knowledgeSources, knowledgeStates, users } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { KnowledgeEntrance } from "../src/knowledge/entrance.ts";
import { KnowledgeSourceService } from "../src/knowledge/sources.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { knowledgeJobHandlers } from "../src/knowledge-jobs/kinds.ts";
import { KnowledgeJobs, KnowledgeRefused } from "../src/knowledge-jobs/service.ts";
import { KnowledgeSites } from "../src/knowledge-jobs/sites.ts";
import { page } from "./knowledge-world.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_test_${randomBytes(6).toString("hex")}`;
let connection: DatabaseConnection | undefined;
const START = "https://wiki.example.com/doku/";
const NEVER = new AbortController().signal;
const ROUNDS = 10;

beforeAll(async () => {
  if (!adminUrl) return;
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  await client.query(`create database ${name}`);
  await client.end();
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

async function world() {
  const { db } = connection as DatabaseConnection;
  const recordAudit = async () => {};
  const entrance = new KnowledgeEntrance({
    db,
    pictures: { drop: async () => {} } as never,
    checker: { check: async (pages) => pages.map(() => ({ pictures: [] })) },
    limits: { pages: 1000, textBytes: 2 ** 30, pictureBytes: 0, dictionaryColumns: 0 },
    recordAudit,
  });
  const jobs = new KnowledgeJobs({
    db,
    log: { info() {}, warn() {}, error() {} },
    handlers: knowledgeJobHandlers(db, entrance, undefined as never),
  });
  await jobs.watch();
  const sites = new KnowledgeSites({
    ...{ db, entrance, jobs, recordAudit },
    hosts: ["wiki.example.com:443"],
    mostPages: 1000,
    isConnected: async () => true,
  });
  const [user] = await db
    .insert(users)
    .values({ provider: "test", subject: randomUUID() })
    .returning();
  const expert = { userId: user?.id, role: "expert", tokenId: null } as Principal;
  const [source] = await db
    .insert(knowledgeSources)
    .values({
      ...{ element: "element:erp", kind: "wiki", name: "Wiki", publisher: "vendor" },
      ...{ basis: "licence", basisText: "x" },
      ...{ basisAt: new Date(), aiAt: new Date(), createdAt: new Date() },
    })
    .returning();
  const { id } = source as { id: string };
  const sources = new KnowledgeSourceService({
    ...{ db, recordAudit, model: undefined as never, pictures: undefined as never },
    hasRef: async () => true,
  });
  return { db, entrance, jobs, sites, sources, expert, id };
}

/** A look that said yes, and the job of the reading that follows, held by a run. */
async function reading({ db, jobs, sites, expert, id }: Awaited<ReturnType<typeof world>>) {
  const [look] = await db
    .insert(knowledgeJobs)
    .values({
      ...{ kind: "site-look", lane: "other", status: "done", createdAt: new Date() },
      parameters: { start: START, pictures: false, source: id },
      kept: {
        title: "Wiki",
        pages: null,
        onlyQueries: false,
        licences: [],
        pause: 1,
        reservations: true,
        mediaWiki: null,
      },
      endedAt: new Date(),
    } as never)
    .returning();
  await sites.start(expert, "rest", id, { look: look?.id as string });
  const offer = await jobs.wait("wiki", NEVER);
  if (offer?.job.kind !== "site") throw new Error("no reading");
  return offer;
}

const read = (address: string) => ({
  listed: address,
  page: page(address, { original: { kind: "web", url: address } }),
});

/** What may happen to a request that lost a race; anything else, a deadlock above all, fails the test. */
const outcome = (work: Promise<unknown>) =>
  work.then(
    () => "done",
    (error: unknown) => {
      if (error instanceof KnowledgeRefused) return error.refusal;
      if (error instanceof ApiProblem) return error.code;
      throw error;
    },
  );

test.skipIf(!adminUrl)("no deadlock and nothing left behind, whoever is first", async () => {
  const w = await world();
  const { db, entrance, jobs, sites, sources, expert, id } = w;
  const tidy = new KnowledgeTidy({
    db,
    pictures: { drop: async () => {} },
    rest: async () => {},
  });
  const seen = new Set<string>();
  for (let round = 0; round < ROUNDS; round++) {
    const offer = await reading(w);
    const { id: state } = await sources.openState({ principal: expert }, id);
    const found = Array.from({ length: 50 }, (_, at) => `${START}${at}`);
    const work: (() => Promise<unknown>)[] = [
      () => jobs.addBatch(offer, 1, { pages: [read(START)], unread: [], found }),
      () => jobs.addBatch(offer, 1, { pages: [read(START)], unread: [], found }),
      () => jobs.next(offer),
      () => jobs.renew(offer),
      () => jobs.watch(),
      () => jobs.end(offer, { outcome: "done" }),
      () => sites.pause(id),
      () => sites.goOn(expert, "rest", id),
      () => sites.of(id),
      () => tidy.run(),
      ...(round % 2 === 0 ? [() => entrance.refuse(expert, "rest", id, state)] : []),
    ];
    // Another one is first in each round.
    const turned = [...work.slice(round % work.length), ...work.slice(0, round % work.length)];
    for (const one of await Promise.all(turned.map((start) => outcome(start())))) seen.add(one);

    // Whatever was first: at most one job is open, and only for a state that is still being filled.
    const open = await db
      .select({ subject: knowledgeJobs.subject })
      .from(knowledgeJobs)
      .where(
        and(eq(knowledgeJobs.kind, "site"), inArray(knowledgeJobs.status, ["waiting", "running"])),
      );
    expect(open.length).toBeLessThanOrEqual(1);
    const [now] = await db.select().from(knowledgeStates).where(eq(knowledgeStates.id, state));
    if (now?.status === "filling") {
      const { progress } = await sites.of(id);
      expect(progress?.status).toBe(open.length === 1 ? "reading" : "paused");
      expect(progress?.left).toBe(now.pages === 1 ? 50 : 1);
    }
    await jobs.endAll();
    await db.update(knowledgeStates).set({ status: "gone" }).where(eq(knowledgeStates.id, state));
    await tidy.run();
  }
  // Only refusals that have a name; `outcome` throws at everything else.
  expect(seen).toContain("lease-lost");
});
