// Opt-in check against a real PostgreSQL through the production driver (node-postgres) and
// migrator. Skipped unless C4V_TEST_DATABASE_URL points at a server, e.g. compose.dev.yaml:
//   C4V_TEST_DATABASE_URL=postgres://c4visual:c4visual@localhost:5432/postgres
// CI sets it for the job `server`. Each run creates and drops its own database.
// The migrations and the app's first build run once in `beforeAll`, not in the test: on a loaded
// CI machine the two alone took most of the test's five seconds.

import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { Client } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  buildApp,
  connectDatabase,
  type DatabaseConnection,
  migrateDatabase,
} from "../src/index.ts";
import { FAST_SCRYPT, login, testConfig } from "./helpers.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";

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
