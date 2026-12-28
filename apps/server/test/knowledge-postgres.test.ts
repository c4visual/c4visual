// 20,000 pages of a knowledge source on a real PostgreSQL (#660): brought in, replaced and deleted, while a view stays fast. Skipped
// unless C4V_TEST_DATABASE_URL points at a server (see postgres.test.ts).
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Principal } from "../src/auth/permissions.ts";
import { connectDatabase, type Database, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import {
  knowledgePages,
  knowledgeSources,
  knowledgeStatePages,
  knowledgeStatePictures,
} from "../src/db/schema.ts";
import { KnowledgeEntrance, pageKey } from "../src/knowledge/entrance.ts";
import { KnowledgeSourceService } from "../src/knowledge/sources.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { batch, page } from "./knowledge-world.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_test_${randomBytes(6).toString("hex")}`;
let connection: DatabaseConnection | undefined;
let world: Awaited<ReturnType<typeof seeded>> | undefined;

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

beforeAll(async () => {
  if (connection) world = await seeded(connection.db);
});

afterAll(async () => {
  if (!adminUrl) return;
  await connection?.close();
  await dropOwnedPostgresDatabase(adminUrl, name);
});

const PAGES = 20_000;
/** So many come in through the entrance; the others the database makes itself, or the test would insert them for seconds. */
const THROUGH = 5000;
const expert = {
  userId: "00000000-0000-4000-8000-000000000000",
  role: "expert",
  tokenId: null,
} as Principal;
const reader = { principal: expert };

/** A source with 20,000 pages in use, 100 chapters of 200, and a second state that has most of them already. */
async function seeded(db: Database) {
  const recordAudit = async () => {};
  const entrance = new KnowledgeEntrance({
    db,
    pictures: undefined as never,
    checker: { check: async (pages) => pages.map(() => ({ pictures: [] })) },
    limits: { pages: PAGES, textBytes: 2 ** 30, pictureBytes: 0, dictionaryColumns: 1000 },
    recordAudit,
  });
  const sources = new KnowledgeSourceService({
    db,
    model: undefined as never,
    hasRef: async () => true,
    pictures: undefined as never,
    recordAudit,
  });
  const [source] = await db
    .insert(knowledgeSources)
    .values({
      element: "element:erp",
      kind: "wiki",
      name: "Wiki",
      publisher: "vendor",
      basis: "licence",
      basisText: "x",
      basisAt: new Date(),
      aiAt: new Date(),
      createdAt: new Date(),
    })
    .returning();
  const { id } = source as { id: string };
  const use = async () => {
    const { id: state, changedAt, live } = await sources.openState(reader, id);
    const start = performance.now();
    await entrance.use(expert, "rest", id, { state, changedAt, live });
    return performance.now() - start;
  };
  const first = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
  await entrance.addBatch(first, 1, batch([page("p0")]));
  await db.execute(sql`
    with made as (
      insert into knowledge_pages (source, reference, title, text, bytes, original, lost, pictures, fingerprint)
      select ${id}, 'p' || n, 'Seite ' || n, repeat('Bestellung freigeben. ', 200), 4400,
        '{"kind":"web","url":"https://wiki.example.com"}', '[]', '{}', 'f' || n
      from generate_series(1, ${PAGES - 1}::int) n returning id, substr(reference, 2)::int as n
    )
    insert into knowledge_state_pages (state, key, page, parent, below, position, read_at)
    select ${first}, left(encode(sha256(('p' || n)::bytea), 'hex'), 32), id, up, up, n, now()
    from made, lateral (select case when n >= 100
      then left(encode(sha256(('p' || n % 100)::bytea), 'hex'), 32) end as up) parent`);
  await db.execute(sql`update knowledge_states set pages = ${PAGES} where id = ${first}`);
  await entrance.end(first, "complete");
  await use();
  // The statistics know the state in use and nothing of the next one, as they do in an install.
  await db.execute(sql`analyze`);
  const second = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
  await db.execute(sql`
    insert into knowledge_state_pages (state, key, page, parent, below, position, read_at)
    select ${second}, key, page, parent, below, position, now() from knowledge_state_pages
    where state = ${first} and position >= ${THROUGH}`);
  await db.execute(
    sql`update knowledge_states set pages = ${PAGES - THROUGH} where id = ${second}`,
  );
  const tidy = new KnowledgeTidy({
    db,
    pictures: { drop: async () => {} },
    rest: () => new Promise((resolve) => setTimeout(resolve, 5)),
  });
  /** The slowest look at a level and a page while `work` runs. */
  const whileReading = async (work: Promise<unknown>) => {
    let done = false;
    let slowest = 0;
    let looks = 0;
    const ended = work.finally(() => {
      done = true;
    });
    while (!done) {
      const start = performance.now();
      const level = await sources.tree(reader, id, { parent: pageKey("p7") });
      await sources.page(reader, id, pageKey("p107"), { prepared: false });
      slowest = Math.max(slowest, performance.now() - start);
      expect(level.pages).toHaveLength(199);
      looks++;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await ended;
    expect(looks).toBeGreaterThan(1);
    return slowest;
  };
  return { db, id, entrance, sources, second, use, tidy, whileReading };
}

describe.skipIf(!adminUrl)("20,000 pages, while a view stays fast", () => {
  const its = () => {
    if (world === undefined) throw new Error("no connection");
    return world;
  };

  test("a new state is filled beside the one in use and replaces it in one step", async () => {
    const { id, entrance, sources, second, use, whileReading } = its();
    const fill = async () => {
      for (let at = 0; at < THROUGH; at += 1000) {
        const stays = Array.from({ length: 1000 }, (_, n) => ({ reference: `p${at + n}` }));
        const pages = at === 0 ? [page("p0", { text: "neu" })] : [];
        const rest = { stays: at === 0 ? stays.slice(1) : stays };
        expect(await entrance.addBatch(second, at / 1000 + 1, batch(pages, rest))).toMatchObject({
          stored: true,
        });
      }
      const start = performance.now();
      await entrance.end(second, "complete");
      expect(performance.now() - start).toBeLessThan(1000);
    };
    expect(await whileReading(fill())).toBeLessThan(1000);
    const { pages, report } = await sources.openState(reader, id);
    expect(pages).toBe(PAGES);
    expect(report).toMatchObject({ same: THROUGH - 1, changed: 1, gone: 0 });
    expect(await use()).toBeLessThan(1000);
  });

  test("pages that stay bring any number of pictures along", async () => {
    const { db, id, entrance } = its();
    // More than one statement of PostgreSQL takes: 32,767 rows of two values.
    await db.execute(sql`
      update knowledge_pages set pictures = (
        select array_agg(encode(sha256(n::text::bytea), 'hex')) from generate_series(1, 34000) n
      ) where reference = 'p1'`);
    const state = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
    expect(
      await entrance.addBatch(state, 1, batch([], { stays: [{ reference: "p1" }] })),
    ).toMatchObject({
      stored: true,
    });
    expect(await db.$count(knowledgeStatePictures)).toBe(34_000);
    // Not for the tidying up of the next test: it would take its time.
    for (const table of ["knowledge_state_pictures", "knowledge_state_pages"])
      await db.execute(sql`delete from ${sql.identifier(table)} where state = ${state}`);
    await db.execute(sql`delete from knowledge_states where id = ${state}`);
  });

  test("the replaced state leaves the database", async () => {
    const { db, tidy, whileReading } = its();
    expect(await whileReading(tidy.run())).toBeLessThan(1000);
    expect(await db.$count(knowledgeStatePages)).toBe(PAGES);
    expect(await db.$count(knowledgePages)).toBe(PAGES);
  });

  test("a deleted source is gone at once, and its rows after it", async () => {
    const { db, id, sources, tidy } = its();
    await sources.delete(expert, "rest", id);
    await expect(sources.tree(reader, id, {})).rejects.toMatchObject({ code: "not_found" });
    await tidy.run();
    expect(await db.$count(knowledgePages)).toBe(0);
  });
});
