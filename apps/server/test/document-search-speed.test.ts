// How long a search in many documents takes (#566), over REST, in the database of the tests and, with C4V_TEST_DATABASE_URL, in a real PostgreSQL (as
// test/postgres.test.ts). Machines differ by three times, those of CI too, so nothing is said in milliseconds: a search is compared with a plain look through the same
// texts on the same machine at the same time (#893). That counts on PostgreSQL alone, which CI always has: in the database of the tests, a PostgreSQL in WebAssembly,
// the proportions depend on the processor. So without C4V_TEST_DATABASE_URL nobody sees here that the search has become slower.
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocumentSearchResponse } from "@c4visual/api-contract";
import { type SQL, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from "vitest";
import { buildApp, connectDatabase, migrateDatabase } from "../src/index.ts";
import { createBareRepository, type SeedCommit, writeCommits } from "./git-seed.ts";
import { FAST_SCRYPT, sessionFor, testConfig, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";
import { createOwnedPostgresDatabase, dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const DOCUMENTS = 250;
const SIZE = 20 * 1024;
const ROUNDS = 5;
/**
 * So often a question is measured that takes too long, before it counts as slow: the best one counts (#988). Work beside the test only ever makes one of the two
 * sides slower for a moment, on a busy machine of CI by a third and more; a search that has become slow is slow each time.
 */
const TRIES = 3;
/**
 * On PostgreSQL, how many times as long as the plain look the search may take in the texts, in the middle between its state before #886, which was too slow, and the one
 * after it; and the whole answer, with a part that does not grow with the texts. That was 5.5 at most.
 */
const TIMES_MAX = { texts: 3.6, answer: 12 };
/** For the case that everything has become slow together. */
const LIMIT_MS = 5000;
const QUERIES = [
  "material",
  "Wareneingang zum Lieferschein buchen",
  "ORA-10042",
  // The worst there is: letters that stand in every text inside other words, and nowhere for themselves, so each place is looked for in vain.
  "LAG MAT BUC erfassen",
];
const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const startServer = useTestServer({ warm: true, compiles: true });

const PARTS = (
  "bestell waren eingang ausgang lager liefer schein rechnungs prüf auftrags kunden material stamm daten buchungs " +
  "beleg fertigungs stück listen arbeits plan werk platz chargen mengen termin einkaufs kosten stellen meldung maske"
).split(" ");
const SMALL =
  "der die das und oder in mit dem ein eine auf wird öffnen wählen speichern danach nicht".split(
    " ",
  );

/** Texts of words as a German company writes them, always the same ones. */
function textOf(index: number): string {
  let state = index + 1;
  const pick = (words: readonly string[]) => {
    state = (state * 48271) % 2147483647;
    return words[state % words.length] as string;
  };
  let text = `# Anleitung ${index}\n\nFehler ORA-${10000 + index} im Dialog.\n\n`;
  while (text.length < SIZE)
    text += `${pick(SMALL)} ${pick(PARTS)}${pick(PARTS)}${state % 11 === 0 ? ".\n\n" : " "}`;
  return text;
}

let repoPath: string;
beforeAll(async () => {
  repoPath = await mkdtemp(join(tmpdir(), "c4v-test-search-"));
  const ids = Array.from({ length: DOCUMENTS }, (_, index) => index);
  const main: SeedCommit = {
    ref: "main",
    parent: null,
    files: {
      "c4visual.json": WORKSPACE_CONFIG,
      "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
      "departments/lager/lager.c4v": `department lager "Lager" {\n${ids
        .map(
          (id) =>
            `  document d${id} "Text ${id}" {\n    kind work_instruction\n    file "d${id}.md"\n  }\n`,
        )
        .join("")}}\n`,
      ...Object.fromEntries(ids.map((id) => [`departments/lager/d${id}.md`, textOf(id)])),
    },
  };
  await createBareRepository(repoPath);
  await writeCommits(repoPath, [main]);
});
afterAll(() => rm(repoPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const middleOf = (numbers: readonly number[]) =>
  [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)] as number;

const timeOf = async <T>(work: () => Promise<T>): Promise<readonly [ms: number, answer: T]> => {
  const started = performance.now();
  const answer = await work();
  return [performance.now() - started, answer];
};

/** Each query against the plain look, round after round, once the texts are in the index: what slows the machine down for a while slows down both. */
async function measure(
  app: FastifyInstance,
  execute: (query: SQL) => PromiseLike<unknown>,
  cookie: string,
  where: "test database" | "PostgreSQL",
): Promise<void> {
  const search = async (query: string) => {
    const answer = await app.inject({
      method: "POST",
      url: "/api/v1/refs/main/documents/search",
      headers: { cookie },
      payload: { query },
    });
    expect(answer.statusCode, answer.body).toBe(200);
    return DocumentSearchResponse.parse(answer.json());
  };
  // Every text unpacked once and looked through for five words that stand nowhere: nothing of the search itself is in it.
  const nowhere = ["zzz", "yyy", "xxx", "qqq", "jjj"].map(
    (word) => sql`strpos(t.words, ${word}) > 0`,
  );
  const look = async () =>
    execute(sql`
      select count(*) from (select words || '' as words from document_texts offset 0) t where ${sql.join(nowhere, sql` or `)}`);
  await app.documentSearch.sweep();
  expect((await search("ORA-10042")).hits.map(({ document }) => document)).toEqual([
    "document:lager.d42",
  ]);
  const { documentSearch } = app;
  const match = documentSearch.match.bind(documentSearch);
  let inTexts = Number.NaN;
  const spy = vi.spyOn(documentSearch, "match").mockImplementation(async (...of) => {
    const [ms, answer] = await timeOf(() => match(...of));
    inTexts = ms;
    return answer;
  });
  onTestFinished(() => spy.mockRestore());
  const looks: number[] = [];
  const timesOf = async (queries: readonly string[]) => {
    const found = queries.map((query) => ({
      query,
      ms: [] as number[],
      texts: [] as number[],
      answer: [] as number[],
    }));
    // The first round only warms up.
    for (let round = 0; round <= ROUNDS; round++) {
      const [plain] = await timeOf(look);
      if (round > 0) looks.push(plain);
      for (const one of found) {
        const [ms] = await timeOf(() => search(one.query));
        if (round === 0) continue;
        one.ms.push(ms);
        one.texts.push(inTexts / plain);
        one.answer.push(ms / plain);
      }
    }
    return found.map(({ query, ms, texts, answer }) => ({
      query,
      ...{ ms: middleOf(ms), texts: middleOf(texts), answer: middleOf(answer) },
    }));
  };
  type Times = Awaited<ReturnType<typeof timesOf>>[number];
  const isSlow = ({ ms, texts, answer }: Times) =>
    ms >= LIMIT_MS ||
    (where === "PostgreSQL" && (texts >= TIMES_MAX.texts || answer >= TIMES_MAX.answer));
  const results: Times[] = [];
  for (let best of await timesOf(QUERIES)) {
    const { query } = best;
    for (let tries = 1; isSlow(best) && tries < TRIES; tries++) {
      const [again] = (await timesOf([query])) as [Times];
      process.stderr.write(
        `document search, ${where}, ${query}: in the texts ${best.texts.toFixed(2)} times the plain look, measured again: ${again.texts.toFixed(2)}\n`,
      );
      best = {
        query,
        ms: Math.min(best.ms, again.ms),
        texts: Math.min(best.texts, again.texts),
        answer: Math.min(best.answer, again.answer),
      };
    }
    results.push(best);
  }
  // Past Vitest, which shows nothing of a test that passes.
  if (process.env.C4V_SEARCH_TIMES || process.env.CI) {
    const lines = [
      `plain look: ${Math.round(middleOf(looks))} ms`,
      ...results.map(
        ({ query, ms, texts, answer }) =>
          `${query}: ${Math.round(ms)} ms, ${answer.toFixed(1)} times the plain look, in the texts ${texts.toFixed(1)} times`,
      ),
    ];
    process.stderr.write(lines.map((line) => `document search, ${where}, ${line}\n`).join(""));
  }
  for (const { query, ms, texts, answer } of results) {
    expect(ms, `${query}: ms`).toBeLessThan(LIMIT_MS);
    if (where !== "PostgreSQL") continue;
    expect(texts, `${query}: in the texts, times the plain look`).toBeLessThan(TIMES_MAX.texts);
    expect(answer, `${query}: times the plain look`).toBeLessThan(TIMES_MAX.answer);
  }
}

test("a search answers right and in some seconds at most", {
  timeout: 30_000,
}, async () => {
  const server = await startServer({ config: { repoPath } });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  await measure(server.app, (query) => server.db.execute(query), cookie, "test database");
});

test.skipIf(!adminUrl)(
  "on PostgreSQL it takes no more than some plain looks through all texts",
  { timeout: 30_000 },
  async () => {
    const url = new URL(adminUrl as string);
    const name = `c4v_search_${randomBytes(6).toString("hex")}`;
    await createOwnedPostgresDatabase(adminUrl as string, name);
    url.pathname = `/${name}`;
    const connection = connectDatabase(url.toString());
    try {
      await migrateDatabase(connection.db);
      const app = await buildApp(testConfig({ repoPath }), {
        db: connection.db,
        scryptParams: FAST_SCRYPT,
        logStream: { write: () => {} },
      });
      try {
        await app.ready();
        const server = { db: connection.db, app } as unknown as Parameters<typeof sessionFor>[0];
        const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
        await measure(app, (query) => connection.db.execute(query), cookie, "PostgreSQL");
      } finally {
        await app.close();
      }
    } finally {
      await connection.close();
      await dropOwnedPostgresDatabase(adminUrl as string, name);
    }
  },
);
