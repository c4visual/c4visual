// Opt-in real PostgreSQL lock-order proof: two independent operation connections plus an observer.
// Actual signed-session access control/settings route and canonical cancellation fence; no SDK/Git.
// Only C4V_TEST_DATABASE_URL and this file's random disposable database are used.
import { randomBytes, randomUUID } from "node:crypto";
import cookiePlugin from "@fastify/cookie";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { fenceInterviewSession } from "../src/ai/session-fence.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { registerAccessControl } from "../src/auth/access.ts";
import { sessionCookie } from "../src/auth/cookie.ts";
import { hashToken } from "../src/auth/sessions.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import {
  aiSettings,
  interviewSessions,
  interviews,
  interviewTurns,
  roleAssignments,
  sessions,
  users,
} from "../src/db/schema.ts";
import { registerAiSettingsRoutes } from "../src/routes/ai-settings.ts";
import { createOwnedPostgresDatabase } from "./owned-postgres.ts";
import { eventually } from "./waiting.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_ai_disable_${randomBytes(6).toString("hex")}`;
const NOW = new Date("2026-11-09T00:00:00Z");
const clients: Client[] = [];
const pids: number[] = [];
const waits: { waiter: number; blockers: number[]; query: string }[] = [];
const sqlErrors: string[] = [];
function sqlCode(error: unknown, depth = 0): string | null {
  if (depth > 3 || typeof error !== "object" || error === null) return null;
  const code = Reflect.get(error, "code");
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)
    ? code
    : sqlCode(Reflect.get(error, "cause"), depth + 1);
}
let created = false;
let app: FastifyInstance | undefined;
let observer: Client | undefined;
const disabled = vi.fn<(ids: readonly string[]) => void>();
function client(index: number): Client {
  const found = clients[index];
  if (!found) throw Error("Missing owned PostgreSQL operation connection");
  return found;
}
const db = (index: number) => drizzle({ client: client(index) });
async function admin(statement: string): Promise<void> {
  if (!/^c4v_ai_disable_[0-9a-f]{12}$/.test(name))
    throw Error("Unexpected disposable database name");
  const control = new Client({ connectionString: adminUrl });
  await control.connect();
  try {
    await control.query(statement);
  } finally {
    await control.end();
  }
}
function deferred() {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
async function capture<T>(pending: PromiseLike<T>) {
  try {
    return { ok: true as const, value: await pending };
  } catch (error) {
    return { ok: false as const, error };
  }
}
beforeAll(async () => {
  if (!adminUrl) return;
  await createOwnedPostgresDatabase(adminUrl, name);
  created = true;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  for (let index = 0; index < 2; index++) {
    url.searchParams.set("application_name", `c4visual-ai-disable-1012-op-${index}`);
    const owned = new Client({ connectionString: url.toString() });
    await owned.connect();
    clients.push(owned);
    const identity = await owned.query<{ pid: number; name: string }>(
      "select pg_backend_pid() as pid,current_database() as name",
    );
    expect(identity.rows[0]?.name).toBe(name);
    const pid = identity.rows[0]?.pid;
    if (pid === undefined) throw Error("Missing operation PID");
    pids.push(pid);
  }
  url.searchParams.set("application_name", "c4visual-ai-disable-1012-observer");
  observer = new Client({ connectionString: url.toString() });
  await observer.connect();
  expect(new Set(pids).size).toBe(2);
  await migrateDatabase(db(0));
  app = Fastify({ logger: false });
  app.setErrorHandler((error, _request, reply) => {
    const code = sqlCode(error);
    if (code) sqlErrors.push(code);
    return reply.code(500).send({ code: "fixture_failure" });
  });
  await app.register(cookiePlugin, { secret: "fictional-pg-lock-test-secret-0123456789" });
  registerAccessControl(app, { db: db(0), cookie: sessionCookie(false), now: () => NOW });
  registerAiSettingsRoutes(app, {
    stopping: { first: () => {} },
    db: db(0),
    recordAudit: async () => {},
    keyConfigured: false,
    now: () => NOW,
    disabled,
  });
  await app.ready();
});
beforeEach(async () => {
  if (!adminUrl) return;
  disabled.mockClear();
  await db(0).execute(
    sql`truncate users, interviews, interview_sessions, interview_turns, ai_settings, ai_monthly_usage cascade`,
  );
  await db(0)
    .insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings(), enabled: true } });
});
afterAll(async () => {
  if (!adminUrl || !created) return;
  console.info(`AI_DISABLE_PG_EVIDENCE=${JSON.stringify({ pids, waits, sqlErrors })}`);
  await app?.close();
  await Promise.allSettled([...clients.map((owned) => owned.end()), observer?.end()]);
  await admin(`drop database if exists ${name} with (force)`);
});
describe.skipIf(!adminUrl)("durable AI disable and cancellation use consistent row order", () => {
  test("a cancellation holding the session row cannot deadlock the real settings-disable route", async () => {
    if (!app || !observer) throw Error("Missing disposable app/observer");
    const adminId = randomUUID();
    const token = randomUUID();
    await db(0)
      .insert(users)
      .values({ id: adminId, provider: "pg-test", subject: adminId, lastLoginAt: NOW });
    await db(0).insert(roleAssignments).values({ userId: adminId, role: "admin" });
    await db(0)
      .insert(sessions)
      .values({
        userId: adminId,
        tokenHash: hashToken(token),
        // The cookie path checks session expiry on the injected `NOW`.
        expiresAt: new Date(NOW.getTime() + 86400000),
      });
    const content = {
      ...emptySessionContent(),
      providerHistory: [{ fixture: "private content retained across AI disable" }],
    };
    const identities = [randomUUID(), randomUUID()];
    const turns = [randomUUID(), randomUUID()];
    for (const [index, id] of identities.entries()) {
      await db(0)
        .insert(interviews)
        .values({
          id,
          userId: adminId,
          department: `dept_${index}`,
          status: "active",
          createdAt: NOW,
          updatedAt: NOW,
          expiresAt: new Date(NOW.getTime() + 86400000),
        });
      await db(0)
        .insert(interviewSessions)
        .values({
          interviewId: id,
          firstStartedAt: NOW,
          lastParticipantActivityAt: NOW,
          deadlineKind: "idle",
          noticeVersion: "8",
          noticeAcceptedAt: NOW,
          content,
          generation: 7,
          leaseHash: hashToken(`writer_${index}`),
          leaseExpiresAt: new Date(NOW.getTime() + 60000),
          activeTurnId: turns[index],
        });
      await db(0)
        .insert(interviewTurns)
        .values({
          id: turns[index],
          interviewId: id,
          requestId: randomUUID(),
          inputHash: "1".repeat(64),
          generation: 7,
          revision: 0,
          createdAt: NOW,
        });
    }
    const id = identities[0];
    const other = identities[1];
    if (!id || !other) throw Error("Missing fixture identities");
    const [untouched] = await db(0)
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, other));
    const held = deferred(),
      release = deferred();
    const cancellation = capture(
      db(1).transaction(async (tx) => {
        await tx.select().from(interviews).where(eq(interviews.id, id)).for("update");
        await tx
          .select()
          .from(interviewSessions)
          .where(eq(interviewSessions.interviewId, id))
          .for("update");
        held.release();
        await release.promise;
        // The production cancellation fence takes session -> turn, without a policy lock.
        await fenceInterviewSession(tx, id, NOW, NOW);
        await tx
          .update(interviews)
          .set({ status: "cancelled", updatedAt: NOW })
          .where(eq(interviews.id, id));
      }),
    );
    let update: ReturnType<typeof capture<{ statusCode: number; json(): unknown }>> | undefined;
    try {
      await held.promise;
      update = capture(
        app.inject({
          method: "PUT",
          url: "/api/v1/admin/ai",
          headers: { cookie: `c4v_session=${app.signCookie(token)}` },
          payload: { ...defaultAiSettings(), enabled: false },
        }),
      );
      // Observe the actual settings backend blocked on our cancellation session. No sleeps choose
      // the race, and no deadline but the test's own.
      let row: { pid: number; blockers: number[]; query: string } | undefined;
      await eventually(async () => {
        if (!observer) throw Error("Missing observer");
        const result = await observer.query<{ pid: number; blockers: number[]; query: string }>(
          "select pid,pg_blocking_pids(pid) as blockers,query from pg_stat_activity where pid=$1 and datname=$2 and wait_event_type='Lock'",
          [pids[0], name],
        );
        row = result.rows[0];
        return (
          row !== undefined &&
          pids[1] !== undefined &&
          row.blockers.includes(pids[1]) &&
          /update\s+"?interview_sessions"?/i.test(row.query)
        );
      });
      if (!row) throw Error("Missing blocked settings backend");
      expect(row.blockers).toContain(pids[1]);
      expect(row.query).toMatch(/update\s+"?interview_sessions"?/i);
      waits.push({ waiter: row.pid, blockers: row.blockers, query: row.query });
      release.release();
      const [cancelled, changed] = await Promise.all([cancellation, update]);
      if (!cancelled.ok) {
        const code = sqlCode(cancelled.error);
        if (code) sqlErrors.push(code);
      }
      expect(sqlErrors).toEqual([]);
      expect(cancelled.ok).toBe(true);
      expect(changed.ok).toBe(true);
      if (!changed.ok) throw Error("Settings request failed");
      expect(changed.value.statusCode).toBe(200);
      expect(changed.value.json()).toMatchObject({ settings: { enabled: false } });
      const rows = await db(0).select().from(interviewSessions);
      expect(rows.find((row) => row.interviewId === id)).toMatchObject({
        activeTurnId: null,
        generation: 8,
        leaseHash: null,
        content,
      });
      const remaining = rows.find((row) => row.interviewId === other);
      expect(remaining).toEqual({ ...untouched, activeTurnId: null });
      expect(
        (await db(0).select().from(interviewTurns)).every((turn) => turn.status === "aborted"),
      ).toBe(true);
      expect(disabled).toHaveBeenCalledOnce();
      expect(new Set(disabled.mock.calls[0]?.[0])).toEqual(new Set(turns));
    } finally {
      release.release();
      await Promise.allSettled([cancellation, ...(update ? [update] : [])]);
    }
  });
});
