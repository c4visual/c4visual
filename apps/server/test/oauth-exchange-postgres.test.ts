// Opt-in real PostgreSQL check of the MCP code exchange (ADR-0034): two codes of the same user
// and client redeemed at the same time through two independent production-driver pools leave one
// connection. Like postgres.test.ts, C4V_TEST_DATABASE_URL must point to an explicitly selected
// disposable test server; this file creates and drops its own randomly named database.
import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { connectionLockKey, issueCode, redeemCode, registerClient } from "../src/auth/oauth.ts";
import { connectDatabase, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import { apiTokens, users } from "../src/db/schema.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_oauth_${randomBytes(6).toString("hex")}`;
const APP = "c4visual-oauth-exchange-pool";
const ISSUER = "https://c4visual.example.com";
const SERVER = { issuer: ISSUER, resource: `${ISSUER}/mcp` };
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const NOW = new Date("2026-12-02T12:00:00Z");
const pools: DatabaseConnection[] = [];
let created = false;
let control: Client | undefined;
let observer: Client | undefined;

function pool(index: number): DatabaseConnection {
  const found = pools[index];
  if (!found) throw new Error("No opt-in PostgreSQL pool");
  return found;
}

async function admin(statement: string) {
  if (!/^c4v_oauth_[0-9a-f]{12}$/.test(name)) throw new Error("Invalid owned database name");
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

beforeAll(async () => {
  if (!adminUrl) return;
  await admin(`create database ${name}`);
  created = true;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  for (let index = 0; index < 2; index += 1) {
    url.searchParams.set("application_name", `${APP}-${index}`);
    pools.push(connectDatabase(url.toString()));
  }
  await migrateDatabase(pool(0).db);
  url.searchParams.set("application_name", "c4visual-oauth-exchange-control");
  control = new Client({ connectionString: url.toString() });
  url.searchParams.set("application_name", "c4visual-oauth-exchange-observer");
  observer = new Client({ connectionString: url.toString() });
  await control.connect();
  await observer.connect();
});

afterAll(async () => {
  if (!adminUrl || !created) return;
  await Promise.allSettled([control?.end(), observer?.end(), ...pools.map(({ close }) => close())]);
  await dropOwnedPostgresDatabase(adminUrl, name);
});

describe.skipIf(!adminUrl)("MCP code exchange on real PostgreSQL", () => {
  test("two codes of one user and client exchanged at once leave one connection", async () => {
    const db = pool(0).db;
    const [user] = await db
      .insert(users)
      .values({ provider: "test", subject: `oauth-${randomBytes(4).toString("hex")}` })
      .returning({ id: users.id });
    if (!user) throw new Error("insert returned no user");
    const { client_id: clientId } = await registerClient(
      db,
      { client_name: "Claude", redirect_uris: [REDIRECT] },
      NOW,
    );
    const approvals = [];
    for (let index = 0; index < 2; index += 1) {
      const { verifier, challenge } = pkce();
      const code = await issueCode(
        db,
        {
          clientId,
          userId: user.id,
          redirectUri: REDIRECT,
          codeChallenge: challenge,
          scopes: ["read"],
        },
        NOW,
      );
      if (code === null) throw new Error("no code issued");
      approvals.push({ code, verifier });
    }

    // The barrier: the control connection holds the exchanges' lock, so both exchanges, one per
    // pool, run up to it inside their transactions and wait there together.
    if (!control || !observer) throw new Error("No control connections");
    const key = connectionLockKey(user.id, clientId);
    await control.query("select pg_advisory_lock(hashtextextended($1, 0))", [key]);
    const exchanges = approvals.map(({ code, verifier }, index) =>
      redeemCode(
        pool(index).db,
        { code, clientId, redirectUri: REDIRECT, codeVerifier: verifier, resource: undefined },
        SERVER,
        NOW,
      ),
    );
    const waiting = observer;
    // Both transactions are open at the same time, each waiting for the lock.
    await vi.waitFor(
      async () => {
        const result = await waiting.query<{ application: string }>(
          "select application_name as application from pg_stat_activity where datname = $1 and wait_event_type = 'Lock' and application_name like $2",
          [name, `${APP}-%`],
        );
        expect(result.rows.map((row) => row.application).sort()).toEqual([`${APP}-0`, `${APP}-1`]);
      },
      { timeout: 5000, interval: 20 },
    );
    await control.query("select pg_advisory_unlock(hashtextextended($1, 0))", [key]);
    const results = await Promise.all(exchanges);

    const live = await db
      .select({ id: apiTokens.id })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, user.id), eq(apiTokens.oauthClientId, clientId)));
    expect(live).toHaveLength(1);
    const created = results.map((result) => {
      if (!("created" in result)) throw new Error("an exchange was refused");
      return result;
    });
    const kept = created.find((result) => result.created.tokenId === live[0]?.id);
    const other = created.find((result) => result.created.tokenId !== live[0]?.id);
    // The exchange that came second replaced the first's connection and reports it, which the
    // token route records as its `token-revoke`.
    expect(kept?.replaced.map((event) => event.tokenId)).toEqual([other?.created.tokenId]);
    expect(other?.replaced).toEqual([]);
  });
});
