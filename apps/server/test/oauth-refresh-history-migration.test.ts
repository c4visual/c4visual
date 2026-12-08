// Migration 0048 (ADR-0034, update 2026-12-08): the history of replaced refresh tokens is new and
// starts empty, so a connection from before it still ends on its one previous refresh token
// (`api_tokens.previous_refresh_token_hash`), and its next refresh starts its history.

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { refreshConnection } from "../src/auth/oauth.ts";
import { hashToken } from "../src/auth/sessions.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { apiTokens, oauthRefreshHistory } from "../src/db/schema.ts";
import { databaseBefore, insertUserBefore, type TestDatabase } from "./helpers.ts";

const SERVER = { issuer: "http://localhost:3000", resource: "http://localhost:3000/mcp" };
const CLIENT = "c".repeat(22);
const refreshToken = (fill: string) => `c4vr_${fill.repeat(43)}`;

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0048_oauth_refresh_history");
});
afterAll(async () => {
  await database?.client.close();
});

test("upgrading from 0047 keeps a connection, which still ends on its previous refresh token", async () => {
  const { db } = database;
  const now = new Date();
  const ends = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  await db.execute(
    sql`insert into oauth_clients (id, name, redirect_uris) values (${CLIENT}, 'Claude', array['https://claude.ai/api/mcp/auth_callback'])`,
  );
  const connect = async (subject: string, current: string, previous: string) => {
    const userId = await insertUserBefore(db, { provider: "test", subject });
    await db.execute(sql`
      insert into api_tokens (user_id, name, token_hash, scopes, expires_at, oauth_client_id, access_expires_at, refresh_token_hash, previous_refresh_token_hash)
      values (${userId}, 'Claude (OAuth)', ${`access-${subject}`}, array['read'], ${ends}, ${CLIENT}, ${ends}, ${hashToken(refreshToken(current))}, ${hashToken(refreshToken(previous))})
    `);
    return userId;
  };
  const replayed = await connect("replayed", "b", "a");
  const kept = await connect("kept", "d", "c");

  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  expect(await db.select().from(oauthRefreshHistory)).toEqual([]);
  expect(await db.select().from(apiTokens)).toHaveLength(2);

  // The token replaced before the upgrade, presented after it: the connection ends.
  const replay = await refreshConnection(
    db,
    { refreshToken: refreshToken("a"), clientId: CLIENT, resource: undefined },
    SERVER,
    now,
  );
  expect(replay).toMatchObject({ reason: "replay", revoked: { userId: replayed } });

  // The other connection refreshes as before and starts its history.
  const refreshed = await refreshConnection(
    db,
    { refreshToken: refreshToken("d"), clientId: CLIENT, resource: undefined },
    SERVER,
    now,
  );
  expect(refreshed).toHaveProperty("tokens");
  expect(await db.select({ userId: apiTokens.userId }).from(apiTokens)).toEqual([{ userId: kept }]);
  expect((await db.select().from(oauthRefreshHistory)).map((row) => row.refreshTokenHash)).toEqual([
    hashToken(refreshToken("d")),
  ]);
});
