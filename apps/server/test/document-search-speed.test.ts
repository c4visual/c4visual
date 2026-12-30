// How long a search in many documents takes (#566): 500 texts of 20 KB answer within one second, over REST, in the
// database of the tests and, with C4V_TEST_DATABASE_URL, in a real PostgreSQL (as test/postgres.test.ts).
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocumentSearchResponse } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, test } from "vitest";
import { buildApp, connectDatabase, migrateDatabase } from "../src/index.ts";
import { createBareRepository, type SeedCommit, writeCommits } from "./git-seed.ts";
import { FAST_SCRYPT, sessionFor, testConfig, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";
import { createOwnedPostgresDatabase, dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const DOCUMENTS = 500;
const SIZE = 20 * 1024;
const LIMIT_MS = 1000;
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

/** The median of three answers to each query, once the texts are in the index. */
async function measure(app: FastifyInstance, cookie: string): Promise<void> {
  const search = async (query: string) => {
    const started = performance.now();
    const answer = await app.inject({
      method: "POST",
      url: "/api/v1/refs/main/documents/search",
      headers: { cookie },
      payload: { query },
    });
    const ms = performance.now() - started;
    expect(answer.statusCode, answer.body).toBe(200);
    return { ms, found: DocumentSearchResponse.parse(answer.json()) };
  };
  await app.documentSearch.sweep();
  expect((await search("ORA-10042")).found.hits.map(({ document }) => document)).toEqual([
    "document:lager.d42",
  ]);
  for (const query of [
    "material",
    "Bestellungen anlegen",
    "Wareneingang zum Lieferschein buchen",
    "ORA-10042",
    // Inside „Lager“ in every text, and nowhere for itself: each place is looked for in vain.
    "LAG Material buchen",
  ]) {
    const times: number[] = [];
    for (let round = 0; round < 3; round++) times.push((await search(query)).ms);
    const median = times.sort((a, b) => a - b)[1] as number;
    // Past Vitest, which shows nothing of a test that passes: in CI the log says how near the limit a slow machine comes.
    if (process.env.C4V_SEARCH_TIMES || process.env.CI)
      process.stderr.write(`document search, ${query}: ${Math.round(median)} ms\n`);
    expect(median, query).toBeLessThan(LIMIT_MS);
  }
}

test("500 documents of 20 KB answer within one second", { timeout: 30_000 }, async () => {
  const server = await startServer({ config: { repoPath } });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  await measure(server.app, cookie);
});

test.skipIf(!adminUrl)("and so they do on PostgreSQL", { timeout: 30_000 }, async () => {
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
      await measure(app, cookie);
    } finally {
      await app.close();
    }
  } finally {
    await connection.close();
    await dropOwnedPostgresDatabase(adminUrl as string, name);
  }
});
