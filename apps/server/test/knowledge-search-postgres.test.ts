// The search of the knowledge base (#665) on a real PostgreSQL: one second for each search. The times with real pages stand in notes/knowledge-search.md. Skipped
// unless C4V_TEST_DATABASE_URL points at a server (see postgres.test.ts). The database makes the passages itself, which takes a fifth of the time.
import { randomBytes } from "node:crypto";
import { KNOWLEDGE_QUERY_LENGTH_MAX } from "@c4visual/api-contract";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";
import { connectDatabase, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import { KnowledgeSearch } from "../src/search/knowledge-search.ts";
import { PASSAGE_FORMAT, PassageIndex } from "../src/search/passage-index.ts";
import { createOwnedPostgresDatabase, dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_test_${randomBytes(6).toString("hex")}`;
let connection: DatabaseConnection | undefined;

beforeAll(async () => {
  if (!adminUrl) return;
  await createOwnedPostgresDatabase(adminUrl, name);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  connection = connectDatabase(url.toString());
  await migrateDatabase(connection.db);
});

const WORDS_ONLY = {
  state: "off" as const,
  ask: async () => null,
  nearest: async () => null,
  warm: () => {},
};
const PASSAGES = 20_000;

/** Pages of 10 passages. A passage has about 40 words, the commonest in every second one, and a code of its own. */
beforeAll(async () => {
  if (!connection) return;
  const { db } = connection;
  for (const step of [
    // Filled first and sorted in afterwards, which takes a fifth of the time.
    sql`drop index search_passages_terms_idx`,
    sql`insert into knowledge_sources (element, kind, name, publisher, created_at) values ('element:erp', 'files', 'Handbuch', 'vendor', now())`,
    sql`insert into knowledge_states (source, status, prepared_kind, uploaded, report, created_at, changed_at)
      select id, 'live', 'schedule', false, '{}', now(), now() from knowledge_sources`,
    sql`update knowledge_sources s set live_state = (select id from knowledge_states where source = s.id)`,
    sql`insert into knowledge_pages (source, reference, title, text, bytes, original, lost, pictures, fingerprint)
      select s.id, n, 'Seite ' || n, '', 0, '{"kind":"file","file":"a.pdf"}', '[]', '{}', n from knowledge_sources s, generate_series(1, ${PASSAGES / 10}::int) n`,
    sql`insert into knowledge_state_pages (state, key, address, page, position, read_at)
      select s.live_state, md5(p.reference), md5(p.reference), p.id, 0, now() from knowledge_pages p join knowledge_sources s on s.id = p.source`,
    sql`with words as (
        select g, array_agg(distinct 'x' || translate(floor(4000 * power(random(), 2))::int::text, '0123456789', 'abcdefghij') || 'q') as terms
        from generate_series(0, 499) g, generate_series(1, 40) group by g)
      insert into search_passages (page, format, number, path, heading, text, length, terms, times)
      select p.id, ${PASSAGE_FORMAT}, n, array[p.title], 0, 'Im Lager wird gebucht.', 40,
        array_append(w.terms, 'ek-' || p.id * 10 + n), array_fill(1, array[cardinality(w.terms) + 1])
      from knowledge_pages p cross join generate_series(0, 9) n join words w on w.g = (p.id * 10 + n) % 500`,
    sql`create index search_passages_terms_idx on search_passages using gin (terms) with (fastupdate = off)`,
    sql`insert into search_terms select term, count(*) from search_passages, unnest(terms) as term group by term`,
    sql`insert into search_totals values (1, ${PASSAGES}, ${PASSAGES * 40})`,
    sql`analyze`,
  ])
    await db.execute(step);
});

afterAll(async () => {
  if (!adminUrl) return;
  await connection?.close();
  await dropOwnedPostgresDatabase(adminUrl, name);
});

describe.skipIf(!adminUrl)("20,000 passages", () => {
  test("a code, a few words and a whole question are answered within a second", async () => {
    const { db } = connection as DatabaseConnection;
    const models = () => ({ getCompiled: async () => null }) as never;
    const index = new PassageIndex({ db, models, log: { error: () => {} } });
    const search = new KnowledgeSearch({
      db,
      models,
      index,
      meaning: WORDS_ONLY,
      statesOnMain: async () => [],
      isDemo: async () => false,
    });
    const reader = { principal: { userId: "a", role: "viewer", tokenId: null } } as const;
    const ask = async (query: string) => {
      const begin = performance.now();
      const answer = await search.search(reader, { queries: [query], limit: 20 }, "a");
      expect(performance.now() - begin, query).toBeLessThan(1000);
      return answer;
    };
    /** No word inside another one, as in a language most are not. */
    const word = (at: number) =>
      `x${[...String(at)].map((digit) => "abcdefghij"[Number(digit)]).join("")}q`;
    // Looks once whether every page has its passages.
    await ask(word(1));
    const [code] = (await ask("ek-10011")).pages.hits;
    expect(code?.title).toBe("Seite 1001");
    expect((await ask([0, 1, 2].map(word).join(" "))).pages.hits).toHaveLength(20);
    const question = Array.from({ length: 25 }, (_, at) => word(at * at)).join(" ");
    expect((await ask(`${question} ek-10011`)).pages.hits[0]?.title).toBe("Seite 1001");
    // As much as fits into one search, all of it there: nobody holds up the others with it.
    const full = (of: (at: number) => string) => {
      let text = "";
      for (let at = 0; text.length + 12 < KNOWLEDGE_QUERY_LENGTH_MAX; at++) text += `${of(at)} `;
      return text;
    };
    await ask(full(word));
    await ask(full((at) => `ek-${10010 + at}`));
  });

  test("how far the index is, which an open page asks for again and again, is counted within a second", async () => {
    const { db } = connection as DatabaseConnection;
    const index = new PassageIndex({ db, models: () => ({}) as never, log: { error: () => {} } });
    const begin = performance.now();
    expect(await index.progress(null)).toEqual({ passages: PASSAGES, vectors: 0, complete: true });
    expect(performance.now() - begin).toBeLessThan(1000);
  });

  // The last ones: they add pages. Whoever writes first gets the lower number of a transaction, and either may end first.
  test.each(["correction", "batch"] as const)(
    "a page whose transaction ends after a later number was seen is found by the next search (the %s began first)",
    async (first) => {
      const { db } = connection as DatabaseConnection;
      const index = new PassageIndex({ db, models: () => ({}) as never, log: { error: () => {} } });
      type On = Pick<typeof db, "execute">;
      /** A transaction of its own that has written something, as the app's have when they store a page: they lock a row before. */
      const begin = async () => {
        let end = () => {};
        const isOver = new Promise<void>((resolve) => {
          end = resolve;
        });
        let begun: (tx: On) => void = () => {};
        const tx = new Promise<On>((resolve) => {
          begun = resolve;
        });
        // Also when the test fails on the way: an open one would hold up the end of the file.
        onTestFinished(() => end());
        const all = db.transaction(async (one) => {
          await one.execute(sql`select id from knowledge_sources for share`);
          begun(one);
          await isOver;
        });
        return {
          tx: await tx,
          commit: () => {
            end();
            return all;
          },
        };
      };
      /** Stores a page as the reader of a file does, and answers its number. */
      const store = async (on: On, title: string) => {
        const { rows } = (await on.execute(sql`
          insert into knowledge_pages (source, reference, title, text, bytes, original, lost, pictures, fingerprint)
          select id, ${title}, ${title}, 'Ein Text', 0, '{"kind":"file","file":"a.pdf"}', '[]', '{}', ${title} from knowledge_sources
          returning id`)) as unknown as { rows: { id: string }[] };
        return Number(rows[0]?.id);
      };
      const passagesOf = async (page: number) => {
        const { rows } = (await db.execute(
          sql`select count(*) as count from search_passages where page = ${page}`,
        )) as unknown as { rows: { count: string }[] };
        return Number(rows[0]?.count);
      };
      expect(await index.fill(null)).toBe(true);

      const one = await begin();
      const other = await begin();
      const [correction, batch] = first === "correction" ? [one, other] : [other, one];
      // A corrected title puts a new page into the state in use …
      const corrected = await store(correction.tx, `Neuer Titel, ${first}`);
      await correction.tx.execute(sql`
        update knowledge_state_pages set page = ${corrected}
        where key = md5('1') and state = (select live_state from knowledge_sources)`);
      // … a prepared state gets one with a higher number and is through first, and somebody searches: twice, since the second one goes by what the first remembered.
      expect(await store(batch.tx, `Vorbereitet, ${first}`)).toBeGreaterThan(corrected);
      await batch.commit();
      expect(await index.fill(null)).toBe(true);
      expect(await index.fill(null)).toBe(true);
      expect(await passagesOf(corrected)).toBe(0);
      await correction.commit();
      expect(await index.fill(null)).toBe(true);
      expect(await passagesOf(corrected)).toBe(1);
    },
  );
});
