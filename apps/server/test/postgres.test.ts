// Opt-in check against a real PostgreSQL through the production driver (node-postgres) and
// migrator. Skipped unless C4V_TEST_DATABASE_URL points at a server, e.g. compose.dev.yaml:
//   C4V_TEST_DATABASE_URL=postgres://c4visual:c4visual@localhost:5432/postgres
// CI sets it for the job `server`. Each run creates and drops its own database.
// The migrations and the app's first build run once in `beforeAll`, not in the test: on a loaded
// CI machine the two alone took most of the test's five seconds.

import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProposalSummary } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { GitWorkspace } from "@c4visual/workspace";
import { asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { proposalEvents, proposals, readerReports } from "../src/db/schema.ts";
import {
  buildApp,
  connectDatabase,
  type DatabaseConnection,
  migrateDatabase,
} from "../src/index.ts";
import { createBareRepository, unflushed, writeCommits } from "./git-seed.ts";
import { FAST_SCRYPT, login, testConfig } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";
import { eventually } from "./waiting.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_test_${randomBytes(6).toString("hex")}`;
let connection: DatabaseConnection | undefined;
let app: FastifyInstance | undefined;
// The app's own repository (its ready hook creates it), removed after the file.
let repoPath: string | undefined;

async function admin(statement: string): Promise<void> {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  if (!adminUrl) return;
  await admin(`create database ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  connection = connectDatabase(url.toString());
  await migrateDatabase(connection.db);
});

beforeAll(async () => {
  if (!connection) return;
  repoPath = await mkdtemp(join(tmpdir(), "c4v-test-postgres-"));
  app = await buildApp(testConfig({ logLevel: "silent", repoPath }), {
    db: connection.db,
    scryptParams: FAST_SCRYPT,
  });
});

afterAll(async () => {
  if (!adminUrl) return;
  await app?.close();
  await connection?.close();
  if (repoPath)
    await rm(repoPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await dropOwnedPostgresDatabase(adminUrl, name);
});

test.skipIf(!adminUrl)("migrates a real PostgreSQL and logs in", async () => {
  if (!connection || !app) throw new Error("no connection");
  // Migrating twice is a no-op.
  await migrateDatabase(connection.db);
  const health = await app.inject({ method: "GET", url: "/api/v1/health" });
  expect(health.json()).toMatchObject({ status: "ok", compilePool: { workers: 0 } });
  const cookie = await login(app);
  const session = await app.inject({
    method: "GET",
    url: "/api/v1/session",
    headers: { cookie },
  });
  expect(session.json()).toMatchObject({ role: "admin" });
  await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { cookie } });
  const after = await app.inject({ method: "GET", url: "/api/v1/session", headers: { cookie } });
  expect(after.statusCode).toBe(401);
});

test.skipIf(!adminUrl)("admins setting different default colour profiles at once", async () => {
  if (!app) throw new Error("no app");
  const server = app;
  const cookie = await login(server);
  const send = (method: "POST" | "PUT", url: string, payload: unknown) =>
    server.inject({
      method,
      url,
      headers: { cookie, "content-type": "application/json" },
      payload: JSON.stringify(payload),
    });
  const ids: string[] = [];
  for (const name of ["Erste", "Zweite", "Dritte", "Vierte"]) {
    const created = await send("POST", "/api/v1/admin/colour-profiles", { name, colours: {} });
    expect(created.statusCode, created.body).toBe(201);
    ids.push(created.json().id);
  }
  // Each round: every profile at once, on the pool's own connections.
  for (let round = 0; round < 5; round++) {
    const answers = await Promise.all(
      ids.map((profile) => send("PUT", "/api/v1/admin/colour-profile-default", { profile })),
    );
    for (const answer of answers) expect(answer.statusCode, answer.body).toBe(200);
    const list = await server.inject({
      method: "GET",
      url: "/api/v1/colour-profiles",
      headers: { cookie },
    });
    expect(ids).toContain(list.json().defaultProfile);
  }
});

// The hourly upkeep writes every row anew (ADR-0052 §3): a change or a deletion at that moment must not find its row gone, and
// nothing deleted may come back.
test.skipIf(!adminUrl)(
  "reports of readers are changed while all of them are written anew",
  async () => {
    if (!app || !connection) throw new Error("no app");
    const server = app;
    const { db } = connection;
    const cookie = await login(server);
    const ids = Array.from({ length: 40 }, () => randomUUID());
    await db.insert(readerReports).values(
      ids.map((id) => ({
        id,
        kind: "wrong" as const,
        text: "Stimmt nicht",
        elementKey: "element:erp",
        readRef: "main",
        ref: "main",
        commit: "a".repeat(40),
        day: "2027-03-03",
      })),
    );
    let running = true;
    const upkeep = (async () => {
      while (running) await server.readerReports.upkeep();
    })();
    const answers = await Promise.all(
      ids.map((id, index) =>
        server.inject({
          method: index % 2 === 0 ? "PUT" : "DELETE",
          url: `/api/v1/reader-reports/${id}${index % 2 === 0 ? "/state" : ""}`,
          headers: { cookie },
          ...(index % 2 === 0 ? { payload: { state: "dismissed" } } : {}),
        }),
      ),
    );
    running = false;
    await upkeep;
    expect(new Set(answers.map(({ statusCode }) => statusCode))).toEqual(new Set([204]));
    const left = await db.select().from(readerReports);
    expect(left.map(({ id }) => id).sort()).toEqual(
      ids.filter((_, index) => index % 2 === 0).sort(),
    );
    expect(new Set(left.map(({ state }) => state))).toEqual(new Set(["dismissed"]));
    // The old rows are gone from the file of the table, not only marked: those of 40 reports fill one page of 8 KB.
    await server.readerReports.upkeep();
    const { rows } = await db.execute<{ dead: number }>(
      sql`select n_dead_tup::int as dead from pg_stat_user_tables where relname = 'reader_reports'`,
    );
    expect(rows[0]?.dead).toBe(0);
    await db.delete(readerReports);
  },
);

// PGlite answers every query on one connection, so only a real pool lets the writes of one server
// meet in the database: the numbers, the events' foreign keys and the closes of proposals.
describe.skipIf(!adminUrl)("proposals written at once", () => {
  let proposalApp: FastifyInstance | undefined;
  let gitDir: string | undefined;
  let main = "";

  beforeAll(async () => {
    if (!connection) return;
    gitDir = join(tmpdir(), `c4v-test-repo-${randomUUID()}`);
    await createBareRepository(gitDir);
    [main = ""] = await writeCommits(gitDir, [
      {
        ref: "main",
        parent: null,
        files: {
          "c4visual.json": WORKSPACE_CONFIG,
          "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
        },
      },
    ]);
    proposalApp = await buildApp(testConfig({ logLevel: "silent", repoPath: gitDir }), {
      applyOperations,
      compile,
      db: connection.db,
      gitRunner: unflushed(),
      scryptParams: FAST_SCRYPT,
    });
    await proposalApp.ready();
  });

  afterAll(async () => {
    await proposalApp?.close();
    if (gitDir) await rm(gitDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test(
    "creates get a number each; merges and declines at once leave one winner per proposal",
    async () => {
      if (!connection || !proposalApp || !gitDir) throw new Error("no app");
      const server = proposalApp;
      const { db } = connection;
      const repository = await GitWorkspace.open(gitDir);
      const cookie = await login(server);
      const post = async (url: string, payload: object) => {
        const response = await server.inject({ method: "POST", url, headers: { cookie }, payload });
        return { status: response.statusCode, body: response.json() };
      };
      const merge = ({ number, head }: ProposalSummary, expectedTargetHead: string) =>
        post(`/api/v1/proposals/${number}/merge`, { expectedHead: head, expectedTargetHead });
      const decline = ({ number }: ProposalSummary) =>
        post(`/api/v1/proposals/${number}/decline`, { reason: "Nicht nötig" });
      const eventsOf = async (number: number) =>
        (
          await db
            .select({ type: proposalEvents.type })
            .from(proposalEvents)
            .where(eq(proposalEvents.number, number))
            .orderBy(asc(proposalEvents.id))
        ).map(({ type }) => type);
      /** The proposal is closed as `status`, once, in the database and in git. */
      const expectClosed = async (number: number, status: "merged" | "declined") => {
        const [row] = await db.select().from(proposals).where(eq(proposals.number, number));
        expect(row?.status, `#${number}`).toBe(status);
        expect(await eventsOf(number), `#${number}`).toEqual(["created", "close_intent", status]);
        expect(await repository.resolve(`refs/heads/proposal/${number}`), `#${number}`).toBeNull();
      };

      // Fewer than one caller's share of the compile pool (3 running and 8 waiting).
      const created = await Promise.all(
        Array.from({ length: 8 }, async (_, index) => {
          const id = `abteilung_${index}`;
          const answer = await post("/api/v1/proposals", {
            title: `Abteilung ${index}`,
            target: "main",
            baseCommit: main,
            origin: "editor",
            changes: {
              upsert: [
                {
                  path: `departments/${id}/${id}.c4v`,
                  content: `department ${id} "Abteilung ${index}" {\n}\n`,
                },
              ],
              delete: [],
            },
          });
          expect(answer.status, JSON.stringify(answer.body)).toBe(201);
          return ProposalSummary.parse(answer.body);
        }),
      );
      expect(new Set(created.map(({ number }) => number)).size).toBe(created.length);
      for (const { number, head } of created) {
        expect(await repository.resolve(`refs/heads/proposal/${number}`)).toBe(head);
      }

      // A merge and a decline at once: whichever comes first closes the proposal, once. One
      // proposal after the other, since closes also share git's `packed-refs.lock`.
      const [last, ...rest] = created as [ProposalSummary, ...ProposalSummary[]];
      for (const proposal of rest.slice(0, 4)) {
        const before = (await repository.resolve("refs/heads/main")) as string;
        const pair = await Promise.all([merge(proposal, before), decline(proposal)]);
        const [merged] = pair;
        expect(pair.map(({ status, body }) => [status, body.code]).sort()).toEqual([
          [200, undefined],
          [409, "proposal_not_open"],
        ]);
        await expectClosed(proposal.number, merged.status === 200 ? "merged" : "declined");
        expect(await repository.resolve("refs/heads/main")).toBe(
          merged.status === 200 ? merged.body.commit : before,
        );
      }

      // Two merges at once, and a decline once one of them has announced its close.
      const target = (await repository.resolve("refs/heads/main")) as string;
      const both = Promise.all([merge(last, target), merge(last, target)]);
      await eventually(async () => (await eventsOf(last.number)).includes("close_intent"));
      const late = await decline(last);
      expect([late.status, late.body.code]).toEqual([409, "proposal_not_open"]);
      const pair = await both;
      expect(pair.map(({ status, body }) => [status, body.code]).sort()).toEqual([
        [200, undefined],
        [409, "proposal_not_open"],
      ]);
      await expectClosed(last.number, "merged");
      const commit = (await repository.resolve("refs/heads/main")) as string;
      expect(pair.map(({ body }) => body.commit)).toContain(commit);
      expect((await repository.readCommit(commit))?.parents).toEqual([target, last.head]);
    },
    UPLOAD_TIMEOUT,
  );
});
