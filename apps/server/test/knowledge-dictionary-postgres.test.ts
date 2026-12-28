// 200,000 columns of a dictionary on a real PostgreSQL (#664): brought in, found by name, replaced and deleted. Skipped unless
// C4V_TEST_DATABASE_URL points at a server (see postgres.test.ts). Every name is invented.
import { randomBytes } from "node:crypto";
import type { DictionaryTable } from "@c4visual/api-contract";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Principal } from "../src/auth/permissions.ts";
import { connectDatabase, type Database, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import { knowledgeSources, knowledgeTables } from "../src/db/schema.ts";
import { KnowledgeEntrance } from "../src/knowledge/entrance.ts";
import { KnowledgeSourceService } from "../src/knowledge/sources.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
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

const TABLES = 10_000;
const PART = 1000;
const expert = {
  userId: "00000000-0000-4000-8000-000000000000",
  role: "expert",
  tokenId: null,
} as Principal;
const reader = { principal: expert };

/** 20 columns: one that every table has, and 19 that stand in one table each. */
const tableAt = (at: number, type = "int"): DictionaryTable => ({
  database: "ERP",
  schema: "dbo",
  name: `T${at}`,
  columns: Array.from({ length: 20 }, (_, column) => ({
    name: column === 0 ? "MANDANT" : `F${at}_${column}`,
    type,
    key: column === 0,
    description: column === 1 ? `Kennzeichen ${at}` : null,
  })),
});

async function seeded(db: Database) {
  const recordAudit = async () => {};
  const entrance = new KnowledgeEntrance({
    db,
    pictures: undefined as never,
    checker: undefined as never,
    limits: { pages: 0, textBytes: 0, pictureBytes: 0, dictionaryColumns: 20 * TABLES },
    recordAudit,
  });
  const sources = new KnowledgeSourceService({
    db,
    model: undefined as never,
    hasRef: async () => true,
    pictures: undefined as never,
    recordAudit,
  });
  const now = new Date();
  const [source] = await db
    .insert(knowledgeSources)
    .values({
      ...{ element: "element:erp", kind: "dictionary", name: "Tabellen", publisher: "own" },
      ...{ basis: "own-database", basisText: "Test", basisAt: now, aiAt: now, createdAt: now },
    })
    .returning();
  const id = source?.id as string;
  /** Brings in all tables, the first `changed` of them with another type. */
  const bringIn = async (changed: number) => {
    const state = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
    for (let part = 0; part * PART < TABLES; part++) {
      const tables = Array.from({ length: PART }, (_, index) => {
        const at = part * PART + index;
        return tableAt(at, at < changed ? "bigint" : "int");
      });
      expect(await entrance.addTables(state, part + 1, { tables })).toBe("stored");
    }
    await entrance.end(state, "complete");
  };
  const use = async () => {
    const seen = await sources.openState(reader, id);
    await entrance.use(expert, "session" as never, id, {
      state: seen.id,
      changedAt: seen.changedAt,
      live: seen.live,
    });
    return seen;
  };
  await bringIn(0);
  await use();
  return { db, sources, id, bringIn, use };
}

describe.skipIf(!adminUrl)("a dictionary of 200,000 columns", () => {
  /** The answer, which must take less than a second. */
  const quick = async <Answer>(work: Promise<Answer>): Promise<Answer> => {
    const begin = performance.now();
    const answer = await work;
    expect(performance.now() - begin).toBeLessThan(1000);
    return answer;
  };

  test("a column is found by its exact name, and a name that stands in every table", async () => {
    const { sources, id } = world as NonNullable<typeof world>;
    const one = await quick(sources.tables(reader, id, { text: "f7777_3" }));
    expect(one).toMatchObject({ total: 1, tables: [{ name: "T7777", match: "column" }] });
    const all = await quick(sources.tables(reader, id, { text: "mandant" }));
    expect(all.total).toBe(TABLES);
    expect(all.tables[0]).toMatchObject({ name: "T0", match: "key" });
    expect(await quick(sources.tables(reader, id, { text: "nowhere" }))).toMatchObject({
      total: 0,
    });
  });

  test("so are a part of a name, 2,000 names that begin alike, and words of a description", async () => {
    const { sources, id } = world as NonNullable<typeof world>;
    const part = await quick(sources.tables(reader, id, { text: "7777_3" }));
    expect(part).toMatchObject({ total: 1, tables: [{ name: "T7777", match: "part" }] });
    const many = await quick(sources.tables(reader, id, { text: "f77" }));
    // T77, T770 to T779, T7700 to T7799, with 19 such names each.
    expect(many).toMatchObject({ total: 111, tables: Array(50).fill({ match: "begins" }) });
    const words = await quick(sources.tables(reader, id, { text: "kennzeichen 7777" }));
    expect(words).toMatchObject({ total: 1, tables: [{ name: "T7777", match: "words" }] });
  });

  test("a new list stores only the tables that changed, and the old ones leave the database", async () => {
    const { db, bringIn, use } = world as NonNullable<typeof world>;
    await bringIn(PART);
    expect(await db.$count(knowledgeTables)).toBe(TABLES + PART);
    expect((await use()).dictionary).toMatchObject({
      changed: { tables: PART, columns: 20 * PART },
      gone: { tables: 0 },
      same: TABLES - PART,
    });
    await new KnowledgeTidy({ db, pictures: { drop: async () => {} } as never }).run();
    expect(await db.$count(knowledgeTables)).toBe(TABLES);
  });
});
