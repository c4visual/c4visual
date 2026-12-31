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
import { ProposalSummary, READER_REPORT_LIMITS } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { GitWorkspace } from "@c4visual/workspace";
import { asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Database } from "../src/db/client.ts";
import {
  pictures,
  proposalEvents,
  proposals,
  readerReports,
  users,
  wordImports,
} from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import {
  buildApp,
  connectDatabase,
  type DatabaseConnection,
  migrateDatabase,
} from "../src/index.ts";
import { cleanPicture } from "../src/pictures/clean.ts";
import { PictureService } from "../src/pictures/service.ts";
import { WordImportService } from "../src/word-imports/service.ts";
import { noAudit } from "../src/write/audit.ts";
import * as pictureFiles from "./fixtures/pictures.ts";
import { createBareRepository, unflushed, writeCommits } from "./git-seed.ts";
import { FAST_SCRYPT, login, testConfig } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";
import { createOwnedPostgresDatabase, dropOwnedPostgresDatabase } from "./owned-postgres.ts";
import { awaitedLater, eventually } from "./waiting.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_test_${randomBytes(6).toString("hex")}`;
let connection: DatabaseConnection | undefined;
let app: FastifyInstance | undefined;
// The app's own repository (its ready hook creates it), removed after the file.
let repoPath: string | undefined;

/** The file's own database. */
function databaseUrl(): string {
  const url = new URL(adminUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

beforeAll(async () => {
  if (!adminUrl) return;
  await createOwnedPostgresDatabase(adminUrl, name);
  connection = connectDatabase(databaseUrl());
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

test.skipIf(!adminUrl)(
  "two admins saving at once against what both saw: none of it is lost, and the same is written once (#1047)",
  async () => {
    if (!app) throw new Error("no app");
    const server = app;
    const cookie = await login(server);
    const send = async (method: "GET" | "POST" | "PUT", url: string, payload?: unknown) => {
      const answer = await server.inject({
        ...{ method, url },
        headers: {
          cookie,
          ...(payload === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
      });
      return { status: answer.statusCode, body: answer.json() };
    };
    const AI = "/api/v1/admin/ai";
    const HELP = "/api/v1/admin/reader-report-help";
    const { id } = (
      await send("POST", "/api/v1/admin/colour-profiles", { name: "Zugleich", colours: {} })
    ).body;
    const PROFILE = `/api/v1/admin/colour-profiles/${id}`;
    for (let round = 0; round < 5; round++) {
      const seen = (await send("GET", AI)).body.settings;
      const model = `claude-round-${round}`;
      // Off and a limit from an old window: whichever comes first, it is off.
      const on = { ...seen, enabled: true, seen };
      const { settings: isOn } = (await send("PUT", AI, on)).body;
      const answers = await Promise.all([
        send("PUT", AI, { ...isOn, enabled: false, seen: isOn }),
        send("PUT", AI, { ...isOn, model, seen: isOn }),
        send("PUT", AI, { ...isOn, draftTokenLimit: 400_000 + round, seen: isOn }),
      ]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
      expect((await send("GET", AI)).body.settings).toMatchObject({
        ...{ enabled: false, model, draftTokenLimit: 400_000 + round },
      });
      // The very first help, too: there is no row to lock yet.
      const help = (await send("GET", HELP)).body;
      const both = ["Erste", "Zweite"].map((text) =>
        send("PUT", HELP, { text: `${text} ${round}`, link: null, seen: help }),
      );
      expect((await Promise.all(both)).map(({ status }) => status).sort()).toEqual([200, 409]);
      const name = { name: "Zugleich" };
      const colours = [{ hosting: { saas: "red" } }, { criticality: { critical: "blue" } }];
      const empty = { ...name, colours: {} };
      await Promise.all(
        colours.map((one) => send("PUT", PROFILE, { ...name, colours: one, seen: empty })),
      );
      const { profiles } = (await send("GET", "/api/v1/colour-profiles")).body;
      expect(profiles.find((one: { id: string }) => one.id === id).colours).toEqual({
        ...{ hosting: { saas: "red" }, criticality: { critical: "blue" } },
      });
      // Saves beside switches of the default, which take the table and then rows: none waits for the other for ever.
      const switches = [id, "standard", id].map((profile) =>
        send("PUT", "/api/v1/admin/colour-profile-default", { profile }),
      );
      const saves = [1, 2, 3].map(() => send("PUT", PROFILE, empty));
      for (const { status, body } of await Promise.all([...switches, ...saves]))
        expect(status, JSON.stringify(body)).toBe(200);
    }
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
          "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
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

  test("reports at once: a place never holds more open ones than its limit", async () => {
    if (!connection || !proposalApp || !gitDir) throw new Error("no app");
    const server = proposalApp;
    const { db } = connection;
    const cookie = await login(server);
    const commit = await (await GitWorkspace.open(gitDir)).resolve("refs/heads/main");
    const report = async () => {
      const { statusCode } = await server.inject({
        method: "POST",
        url: "/api/v1/refs/main/reader-reports",
        headers: { cookie },
        payload: { kind: "wrong", text: "Stimmt nicht mehr", element: "element:erp", commit },
      });
      return statusCode;
    };
    expect(await report()).toBe(204);
    const [row] = await db.select().from(readerReports);
    if (row === undefined) throw new Error("no report");
    // Room for one more.
    await db.insert(readerReports).values(
      Array.from({ length: READER_REPORT_LIMITS.openPerPlace - 2 }, () => ({
        ...row,
        id: randomUUID(),
      })),
    );
    const answers = await meeting(db, "reader_reports", AT_ONCE, report);
    expect(answers.sort()).toEqual([204, 409, 409, 409]);
    expect(await db.$count(readerReports)).toBe(READER_REPORT_LIMITS.openPerPlace);
  });
});

/** How many writes meet in {@link meeting}; the pool has more connections than that. */
const AT_ONCE = 4;

/**
 * The answers of `count` writes that all stand before their insert into `table` at the same moment: each has read what it
 * wanted to know of the others by then, unless a lock of its own made it wait before. Without that lock all of them would
 * see the same room and take it.
 */
async function meeting<T>(
  db: Database,
  table: string,
  count: number,
  write: (index: number) => Promise<T>,
): Promise<T[]> {
  const holder = new Client({ connectionString: databaseUrl() });
  await holder.connect();
  try {
    await holder.query("begin");
    // Reads go on, writes wait.
    await holder.query(`lock table ${table} in share row exclusive mode`);
    const answers = awaitedLater(
      Promise.all(Array.from({ length: count }, (_, index) => write(index))),
    );
    await eventually(async () => {
      const { rows } = (await db.execute(
        sql`select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
      )) as { rows: { waiting: number }[] };
      return rows[0]?.waiting === count;
    });
    await holder.query("commit");
    return await answers;
  } finally {
    await holder.end();
  }
}

/** `stored`, or the code of the refusal. */
const outcome = (write: Promise<unknown>): Promise<string> =>
  write.then(
    () => "stored",
    (error: unknown) => {
      if (error instanceof ApiProblem) return error.code;
      throw error;
    },
  );

// The totals that several writes share (#631). On PGlite, one after the other, these hold without a lock too.
describe.skipIf(!adminUrl)("a total that several writes share", () => {
  const person = async (db: Database) => {
    const userId = randomUUID();
    await db
      .insert(users)
      .values({ id: userId, provider: "local-account", subject: userId, displayName: "Probe" });
    return { userId };
  };

  test("pictures uploaded at once never pass the total of the store", async () => {
    if (!connection) throw new Error("no connection");
    const { db } = connection;
    const files = [
      pictureFiles.png,
      pictureFiles.jpeg,
      pictureFiles.webp,
      pictureFiles.pngPalette,
    ].map((data) => Buffer.from(data, "base64"));
    const sizes = files.map((file) => cleanPicture(file).bytes.length);
    const store = (maxTotalBytes: number) =>
      new PictureService({
        db,
        maxBytes: 1024 * 1024,
        shelves: {
          document: { maxTotalBytes, uses: async () => new Map() },
          knowledge: { maxTotalBytes: 0, uses: async () => new Map() },
        },
        recordAudit: noAudit,
        log: { info: () => {}, error: () => {} },
      });
    const owner = await person(db);
    // Room for each of them alone, and not for the largest with any other.
    const total = Math.max(...sizes) + Math.min(...sizes) - 1;
    const pictureStore = store(total);
    const answers = await meeting(db, "pictures", files.length, (index) =>
      outcome(pictureStore.add(owner, files[index] as Buffer)),
    );
    expect(new Set(answers)).toEqual(new Set(["stored", "picture_store_full"]));
    const rows = await db.select({ bytes: pictures.bytes }).from(pictures);
    expect(rows).toHaveLength(answers.filter((answer) => answer === "stored").length);
    expect(rows.reduce((sum, { bytes }) => sum + bytes, 0)).toBeLessThanOrEqual(total);
  });

  test("files brought into several imports at once never pass the total of all imports", async () => {
    if (!connection) throw new Error("no connection");
    const { db } = connection;
    const markdown = "Text\n";
    const data = new Uint8Array(1000);
    const size = data.length + Buffer.byteLength(markdown);
    const service = new WordImportService({
      db,
      readWord: async () => ({ markdown, lost: [], pictures: [] }),
      pictures: { refusedOf: async () => new Set(), addCleaned: async () => new Set() },
      uploads: { maxBytes: 10_000, maxFiles: 10 },
      pictureLimits: { maxBytes: 10_000 },
      // Two of them fit.
      limits: { files: 10, bytes: 100_000, personBytes: 100_000, totalBytes: 2.5 * size, open: 3 },
    });
    // Each into an import of its own: files of one import wait for each other at its row anyway.
    const owners = await Promise.all(Array.from({ length: AT_ONCE }, () => person(db)));
    const imports = await Promise.all(
      owners.map(async (owner) => ({ owner, id: (await service.create(owner)).id })),
    );
    const answers = await meeting(db, "word_import_files", AT_ONCE, (index) => {
      const { owner, id } = imports[index] as (typeof imports)[number];
      return outcome(service.addFile(owner, id, { name: `${index}.docx`, data }));
    });
    expect(answers.sort()).toEqual(["stored", "stored", "word_import_full", "word_import_full"]);
    const rows = await db.select({ bytes: wordImports.bytes }).from(wordImports);
    expect(rows.reduce((sum, { bytes }) => sum + bytes, 0)).toBe(2 * size);
  });
});
