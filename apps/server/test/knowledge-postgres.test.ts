// 20,000 pages of a knowledge source on a real PostgreSQL (#660): brought in, replaced and deleted, while a view stays fast. Skipped
// unless C4V_TEST_DATABASE_URL points at a server (see postgres.test.ts).
import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Principal } from "../src/auth/permissions.ts";
import { connectDatabase, type Database, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import {
  knowledgePages,
  knowledgeSources,
  knowledgeStateFiles,
  knowledgeStatePages,
  knowledgeStatePictures,
  users,
} from "../src/db/schema.ts";
import { KnowledgeEntrance, pageKey } from "../src/knowledge/entrance.ts";
import { KnowledgeFiles } from "../src/knowledge/files.ts";
import { KnowledgeSourceService } from "../src/knowledge/sources.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { batch, page } from "./knowledge-world.ts";
import { createOwnedPostgresDatabase, dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_test_${randomBytes(6).toString("hex")}`;
let connection: DatabaseConnection | undefined;
let world: Awaited<ReturnType<typeof seeded>> | undefined;

beforeAll(async () => {
  if (!adminUrl) return;
  await createOwnedPostgresDatabase(adminUrl, name);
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
    pictures: { drop: async () => {} } as never,
    checker: { check: async (pages) => pages.map(() => ({ pictures: [] })) },
    limits: { pages: PAGES, textBytes: 2 ** 30, pictureBytes: 0, dictionaryColumns: 1000 },
    recordAudit,
  });
  const sources = new KnowledgeSourceService({
    db,
    model: undefined as never,
    hasRef: async () => true,
    // The names of pictures here stand for none that is stored.
    pictures: { describe: async () => new Map() } as never,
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
    insert into knowledge_state_pages (state, key, address, page, parent, below, position, read_at)
    select ${first}, place, place, id, up, up, n, now()
    from made, lateral (select left(encode(sha256(('p' || n)::bytea), 'hex'), 32) as place) placed, lateral (select case when n >= 100
      then left(encode(sha256(('p' || n % 100)::bytea), 'hex'), 32) end as up) parent`);
  await db.execute(sql`update knowledge_states set pages = ${PAGES} where id = ${first}`);
  await entrance.end(first, "complete");
  await use();
  // The statistics know the state in use and nothing of the next one, as they do in an install.
  await db.execute(sql`analyze`);
  const second = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
  await db.execute(sql`
    insert into knowledge_state_pages (state, key, address, page, parent, below, position, read_at)
    select ${second}, key, address, page, parent, below, position, now() from knowledge_state_pages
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

  test("a page taken out for good goes at once, also while batches come in, and none brings it back", async () => {
    const w = its();
    const state = await w.entrance.open(w.id, { kind: "schedule" }, { uploaded: false });
    const start = performance.now();
    let took = 0;
    const [, ...stored] = await Promise.all([
      w.entrance
        .removePage(expert, "rest", w.id, { address: pageKey("p300"), prepared: false })
        .then(() => {
          took = performance.now() - start;
        }),
      (async () => {
        const answers = [];
        for (let number = 1; number <= 5; number++) {
          const pages = [page(`neu${number}`), ...(number === 5 ? [page("p300")] : [])];
          answers.push(await w.entrance.addBatch(state, number, batch(pages)));
        }
        return answers;
      })(),
    ]);
    expect(stored.flat()).toEqual(Array(5).fill({ stored: true, status: "filling" }));
    expect(took).toBeLessThan(4000);
    await w.entrance.end(state, "complete");
    const { report, pages } = await w.sources.openState(reader, w.id);
    expect([report.removed, pages]).toEqual([1, 5]);
    await expect(
      w.sources.page(reader, w.id, pageKey("p300"), { prepared: false }),
    ).rejects.toMatchObject({ code: "knowledge_page_gone" });
    await w.entrance.refuse(expert, "rest", w.id, state);
  });

  test("a state is refused while a batch comes in: neither waits for the other for ever", async () => {
    const { id, entrance } = its();
    for (let round = 0; round < 6; round++) {
      const state = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
      const pages = Array.from({ length: 100 }, (_, at) => page(`r${round}-${at}`));
      const [answer] = await Promise.all([
        entrance.addBatch(state, 1, batch(pages)),
        // At another moment of the batch each time.
        new Promise((resolve) => setTimeout(resolve, 4 * round)).then(() =>
          entrance.refuse(expert, "rest", id, state),
        ),
      ]);
      expect([{ stored: true, status: "filling" }, { refused: { code: "closed" } }]).toContainEqual(
        answer,
      );
    }
  });

  test("a page with many pictures is taken out in one pass, beside the tidying up and the use of another source", async () => {
    const { db, id, entrance, sources, tidy } = its();
    const names = (from: number, to: number) => sql`(
      select array_agg(encode(sha256(('b' || n)::bytea), 'hex')) from generate_series(${from}::int, ${to}::int) n)`;
    await db.execute(
      sql`update knowledge_pages set pictures = ${names(1, 5000)} where reference = 'p400'`,
    );
    await db.execute(
      sql`update knowledge_pages set pictures = ${names(4001, 5000)} where reference = 'p500'`,
    );
    const { liveState } = (await db.select().from(knowledgeSources))[0] as { liveState: string };
    await db.execute(sql`insert into knowledge_state_pictures (state, hash)
      select ${liveState}, unnest(pictures) from knowledge_pages where reference = 'p400'`);
    // A state on its way out has the page as well.
    const copy = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
    await db.execute(sql`insert into knowledge_state_pages (state, key, address, page, position, read_at)
      select ${copy}, key, address, page, position, now() from knowledge_state_pages where state = ${liveState}`);
    await db.execute(sql`update knowledge_states set status = 'gone' where id = ${copy}`);
    // Another source of the system, whose states are locked by both.
    const [first] = await db.select().from(knowledgeSources);
    const { id: _, liveState: __, ...facts } = first as NonNullable<typeof first>;
    const [other] = await db.insert(knowledgeSources).values(facts).returning();
    const otherId = (other as { id: string }).id;
    const start = performance.now();
    await Promise.all([
      entrance
        .removePage(expert, "rest", id, { address: pageKey("p400"), prepared: false })
        .then(() => {
          expect(performance.now() - start).toBeLessThan(4000);
        }),
      tidy.run(),
      (async () => {
        for (let round = 0; round < 4; round++) {
          const state = await entrance.open(otherId, { kind: "schedule" }, { uploaded: false });
          await entrance.addBatch(state, 1, batch([page(`o${round}`)]));
          await entrance.end(state, "complete");
          const { changedAt, live } = await sources.openState(reader, otherId);
          await entrance.use(expert, "rest", otherId, { state, changedAt, live });
        }
      })(),
    ]);
    expect(await db.$count(knowledgePages, eq(knowledgePages.reference, "p400"))).toBe(0);
    expect(await db.$count(knowledgeStatePictures)).toBe(1000);
    await sources.delete(expert, "rest", otherId);
    await db.execute(sql`delete from knowledge_state_pictures`);
  });

  test("a file of many pages is set aside and comes back in a moment, also when several look at it at once", async () => {
    const { db, entrance, sources } = its();
    const files = new KnowledgeFiles({
      ...{ db, entrance, recordAudit: async () => {}, held: async () => new Set<string>() },
      ...{ pictures: { drop: async () => {} } },
      limits: { files: 10, fileBytes: 1, textBytes: 2 ** 40, pictureBytes: 2 ** 30 },
    });
    const [first] = await db.select().from(knowledgeSources);
    const { id: _, liveState: __, ...facts } = first as NonNullable<typeof first>;
    const [made] = await db
      .insert(knowledgeSources)
      .values({ ...facts, kind: "files" })
      .returning();
    const { id } = made as { id: string };
    const person = { ...expert, userId: crypto.randomUUID() } as Principal;
    await db.insert(users).values({ id: person.userId, provider: "local", subject: "eva" });
    const word = { version: null, edition: null, pictures: true };
    await files.open(person, id, {
      ...{ basis: "contract", text: "x", ai: false, rightsHolder: "x", stay: [] },
      files: [{ name: "a.pdf", bytes: 1, title: "a", ...word }],
    });
    const { open } = await files.list(person, id);
    const { state } = open as NonNullable<typeof open>;
    await db.execute(sql`
      with made as (
        insert into knowledge_pages (source, reference, title, text, bytes, original, lost, pictures, fingerprint)
        select ${id}, case n when 0 then 'a.pdf' else 'a.pdf#' || n end, 'Seite ' || n, 'x', 1,
          '{"kind":"file","file":"a.pdf"}', '[]', '{}', 'y' || n
        from generate_series(0, 9999) n returning id, reference
      )
      insert into knowledge_state_pages (state, key, address, page, position, read_at)
      select ${state}, place, place, id, 0, now()
      from made, lateral (select left(encode(sha256(reference::bytea), 'hex'), 32) as place) placed`);
    await db.execute(
      sql`update knowledge_states set pages = 10000, bytes = 10000 where id = ${state}`,
    );
    await db.execute(
      sql`update knowledge_state_files set status = 'read', pages = 9999, total = 9999 where state = ${state}`,
    );
    const places = async () =>
      (
        (await db.execute(
          sql`select md5(string_agg(key || address, ' ' order by key)) as all from knowledge_state_pages where state = ${state}`,
        )) as unknown as { rows: { all: string }[] }
      ).rows;
    const before = await places();
    const file = open?.files[0]?.id ?? "";
    const request = { bytes: 1, pictures: true, copyConfirmed: false };
    const start = performance.now();
    await (await files.sending(person, id, file, request)).begin();
    expect(await places()).not.toEqual(before);
    // Nobody reads it: each look finds that out, and one of them ends it.
    const looks = await Promise.all([1, 2, 3, 4].map(() => files.list(person, id)));
    expect(performance.now() - start).toBeLessThan(5000);
    for (const look of looks)
      expect(look.open?.files).toMatchObject([
        { status: "read", reason: "needed-again", pages: 9999 },
      ]);
    expect(await places()).toEqual(before);
    await sources.delete(person, "rest", id);
  });

  // Three moments each: six in one test took half of its time.
  test.each([
    ["at once or soon", [0, 15, 30]],
    ["a moment later", [45, 60, 75]],
  ])(
    "a file in use is corrected and tidied up %s: neither waits for the other for ever",
    async (_when, moments) => {
      const { db, entrance, tidy, sources } = its();
      const files = new KnowledgeFiles({
        ...{ db, entrance, recordAudit: async () => {}, held: async () => new Set<string>() },
        ...{ pictures: { drop: async () => {} } },
        limits: { files: 10, fileBytes: 1, textBytes: 2 ** 40, pictureBytes: 2 ** 30 },
      });
      const [first] = await db.select().from(knowledgeSources);
      const { id: _, liveState: __, ...facts } = first as NonNullable<typeof first>;
      const [made] = await db
        .insert(knowledgeSources)
        .values({ ...facts, kind: "files" })
        .returning();
      const { id } = made as { id: string };
      const live = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
      await db.execute(sql`
      with made as (
        insert into knowledge_pages (source, reference, title, text, bytes, original, lost, pictures, fingerprint)
        select ${id}, case n when 0 then 'a.pdf' else 'a.pdf#' || n end, 'Seite ' || n, '', 0,
          '{"kind":"file","file":"a.pdf"}', '[]', '{}', 'x' || n
        from generate_series(0, 1999) n returning id, reference
      )
      insert into knowledge_state_pages (state, key, address, page, position, read_at)
      select ${live}, place, place, id, 0, now()
      from made, lateral (select left(encode(sha256(reference::bytea), 'hex'), 32) as place) placed`);
      await db.execute(sql`update knowledge_states set status = 'live' where id = ${live}`);
      await db.execute(sql`update knowledge_sources set live_state = ${live} where id = ${id}`);
      const [file] = await db
        .insert(knowledgeStateFiles)
        .values({
          ...{ state: live, position: 0, name: "a.pdf", bytes: 1, title: "a", pictures: true },
          ...{ status: "read", pages: 1999 },
        })
        .returning();
      let was = { title: "a", version: null as string | null, edition: null };
      for (const [round, moment] of moments.entries()) {
        // The state before it goes and has the same pages, as after every use with a file that stays.
        const gone = await entrance.open(id, { kind: "schedule" }, { uploaded: false });
        await db.execute(sql`insert into knowledge_state_pages (state, key, address, page, position, read_at)
        select ${gone}, key, address, page, position, now() from knowledge_state_pages where state = ${live}`);
        await db.execute(sql`update knowledge_states set status = 'gone' where id = ${gone}`);
        const words = { ...was, title: `Titel ${round}`, version: String(round) };
        await Promise.all([
          files.correct(expert, "rest", id, (file as { id: string }).id, {
            ...{ ...words, leftOut: false, was },
          }),
          // At another moment of the correction each time.
          new Promise((resolve) => setTimeout(resolve, moment)).then(() => tidy.run()),
        ]);
        was = words;
      }
      const versions = await db
        .selectDistinct({ version: knowledgePages.version })
        .from(knowledgeStatePages)
        .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
        .where(eq(knowledgeStatePages.state, live));
      expect(versions).toEqual([{ version: "2" }]);
      await sources.delete(expert, "rest", id);
    },
  );

  test("a deleted source is gone at once, and its rows after it", async () => {
    const { db, id, sources, tidy } = its();
    await sources.delete(expert, "rest", id);
    await expect(sources.tree(reader, id, {})).rejects.toMatchObject({ code: "not_found" });
    await tidy.run();
    expect(await db.$count(knowledgePages)).toBe(0);
  });
});

describe.skipIf(!adminUrl)("an answer and an opening that come together (#997)", () => {
  const PREPARED = { basis: "contract", text: "Wartungsvertrag 12", ai: true } as const;
  const START = Date.now();

  /** A source with „Ja“, and both services with a clock of their own: whoever is second has the earlier time. */
  async function meeting(clocks: { readonly opening: number; readonly answer: number }) {
    if (connection === undefined) throw new Error("no connection");
    const { db } = connection;
    const [user] = await db
      .insert(users)
      .values({
        provider: "test",
        subject: randomBytes(6).toString("hex"),
        displayName: "Eva Beispiel",
      })
      .returning();
    const [source] = await db
      .insert(knowledgeSources)
      .values({
        ...{ element: "element:crm", kind: "dictionary", name: "Liste", publisher: "vendor" },
        ...{ basis: "licence", basisText: "x", basisAt: new Date(START - 10_000) },
        ...{ ai: true, aiAt: new Date(START - 10_000), createdAt: new Date(START) },
      })
      .returning();
    const { id } = source as { id: string };
    const principal = { ...expert, userId: (user as { id: string }).id } as Principal;
    /** The first one stops at the end of its transaction, with its lock, until it may go on. */
    const [reached, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const stop = async () => {
      reached.resolve();
      await goOn.promise;
    };
    let isFirst = true;
    const once = async () => {
      if (!isFirst) return;
      isFirst = false;
      await stop();
    };
    const entrance = new KnowledgeEntrance({
      ...{ db, pictures: { drop: async () => {} } as never, checker: undefined as never },
      limits: { pages: 10, textBytes: 1000, pictureBytes: 0, dictionaryColumns: 10 },
      ...{ recordAudit: async () => {}, now: () => new Date(START + clocks.opening) },
    });
    const sources = new KnowledgeSourceService({
      ...{ db, model: undefined as never, hasRef: async () => true, pictures: {} as never },
      ...{ recordAudit: once, now: () => new Date(START + clocks.answer) },
    });
    const by = { kind: "person", userId: principal.userId } as const;
    const open = () => entrance.open(id, by, { uploaded: true, answers: PREPARED }, once);
    const sayNo = () => sources.setAi(principal, "rest", id, false);
    /** Both, the second one while the first has its lock; answers what holds then. */
    const together = async (first: () => Promise<unknown>, second: () => Promise<unknown>) => {
      const one = first();
      await reached.promise;
      let isDone = false;
      const other = second().then(() => {
        isDone = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(isDone).toBe(false);
      goOn.resolve();
      await Promise.all([one, other]);
      return (await sources.openState({ principal }, id)).answers?.ai;
    };
    return { open, sayNo, together };
  }

  test("a „Nein“ that waited for the opening holds, though its clock is behind", async () => {
    const { open, sayNo, together } = await meeting({ opening: 5000, answer: 0 });
    expect(await together(open, sayNo)).toBe(false);
  });

  test("a state whose opening waited for the „Nein“ comes after it, though its clock is behind", async () => {
    const { open, sayNo, together } = await meeting({ opening: 0, answer: 5000 });
    expect(await together(sayNo, open)).toBe(true);
  });
});
