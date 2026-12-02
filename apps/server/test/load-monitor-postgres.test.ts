// Opt-in, real PostgreSQL (C4V_TEST_DATABASE_URL, as test/postgres.test.ts): the slow-request log
// on node-postgres's own pool. GET /api/v1/identity waits while every connection of the
// pool is held, and its entry names that wait and the holders. Creates and drops its own database.
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { Client } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { POOL_SIZE } from "../src/db/client.ts";
import {
  buildApp,
  connectDatabase,
  type DatabaseConnection,
  migrateDatabase,
} from "../src/index.ts";
import { LoadMonitor } from "../src/load-monitor.ts";
import { FAST_SCRYPT, login, testConfig } from "./helpers.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_load_${randomBytes(6).toString("hex")}`;
const HOLD_MS = 400;
let connection: DatabaseConnection | undefined;
let app: FastifyInstance | undefined;
// The app's own repository (its ready hook creates it), removed after the file.
let repoPath: string | undefined;
const lines: { readonly msg: string; readonly [key: string]: unknown }[] = [];

async function admin(statement: string): Promise<void> {
  if (!/^c4v_load_[0-9a-f]{12}$/.test(name)) throw new Error("Invalid owned database name");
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
  const monitor = new LoadMonitor({ slowMs: HOLD_MS / 2 });
  connection = connectDatabase(url.toString(), monitor);
  await migrateDatabase(connection.db);
  repoPath = await mkdtemp(join(tmpdir(), "c4v-test-load-"));
  app = await buildApp(testConfig({ logLevel: "info", repoPath }), {
    db: connection.db,
    scryptParams: FAST_SCRYPT,
    loadMonitor: monitor,
    logStream: { write: (line) => lines.push(JSON.parse(line)) },
  });
  await app.ready();
});

afterAll(async () => {
  if (!adminUrl) return;
  await app?.close();
  await connection?.close();
  if (repoPath)
    await rm(repoPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await dropOwnedPostgresDatabase(adminUrl, name);
});

test.skipIf(!adminUrl)("the identity request names its wait for a used-up pool", async () => {
  if (!connection || !app) throw new Error("no connection");
  const { db } = connection;
  const cookie = await login(app);
  // Every connection of the pool, held outside a request.
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let holding = 0;
  const holders = Array.from({ length: POOL_SIZE }, () =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select 1`);
      holding += 1;
      await released;
    }),
  );
  while (holding < POOL_SIZE) await new Promise((resolve) => setTimeout(resolve, 5));
  const identity = app.inject({ method: "GET", url: "/api/v1/identity", headers: { cookie } });
  await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
  release();
  await Promise.all(holders);
  expect((await identity).statusCode).toBe(200);

  const entries = lines.filter(
    (line) => line.msg === "slow request" && line.route === "GET /api/v1/identity",
  );
  expect(entries).toHaveLength(1);
  const entry = entries[0] as unknown as {
    readonly responseTimeMs: number;
    readonly poolWaitMs: { readonly total: number; readonly max: number };
    readonly poolAcquires: number;
    readonly poolUsedUp: { readonly longest: readonly { readonly route: string }[] };
  };
  expect(entry).toMatchObject({
    statusCode: 200,
    pool: { size: POOL_SIZE },
    poolUsedUp: { holders: POOL_SIZE, longest: expect.any(Array) },
  });
  const wait = entry.poolWaitMs;
  // The wait is most of the answer's time, and longer than the hold minus the timer's slack.
  expect(wait.max).toBeGreaterThanOrEqual(HOLD_MS - 50);
  expect(wait.total * 2).toBeGreaterThanOrEqual(entry.responseTimeMs);
  expect(entry.poolAcquires).toBeGreaterThanOrEqual(1);
  const { longest } = entry.poolUsedUp;
  expect(new Set(longest.map((holder) => holder.route))).toEqual(new Set(["background"]));
});
