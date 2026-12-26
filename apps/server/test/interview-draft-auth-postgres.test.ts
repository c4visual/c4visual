// Opt-in independent PostgreSQL proof of the final draft-publication authorization boundary.
// Only C4V_TEST_DATABASE_URL is read; the random database is owned and removed by this file.
import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { InterviewDraftService } from "../src/ai/interview-drafts.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { resumeInterviewSession } from "../src/ai/session-replan.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { hashToken, resolveSessionHash } from "../src/auth/sessions.ts";
import { connectDatabase, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import {
  aiMonthlyUsage,
  aiSettings,
  interviewSessions,
  interviews,
  roleAssignments,
  sessions,
  users,
} from "../src/db/schema.ts";
import { CompilePool } from "../src/model/compile-pool.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";
import { awaitedLater, eventually } from "./waiting.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_draft_auth_${randomBytes(6).toString("hex")}`;
const pools: DatabaseConnection[] = [];
const pids: number[] = [];
const waits: number[][] = [];
let created = false;
let control: Client | undefined;
let observer: Client | undefined;
let workers: CompilePool | undefined;
const NOW = new Date("2026-11-09T00:00:00Z");
const BASE = "a".repeat(40);
const files = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company demo "Demo" {}'],
  ["departments/sales/department.c4v", 'department sales "Sales" {}'],
]);
function connection(index = 0) {
  const pool = pools[index];
  if (!pool) throw Error("Missing disposable PostgreSQL pool");
  return pool;
}
async function admin(statement: string) {
  if (!/^c4v_draft_auth_[0-9a-f]{12}$/.test(name)) throw Error("Invalid owned database name");
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}
async function blocked() {
  let found: number[] = [];
  // No deadline but the test's own timeout.
  await eventually(async () => {
    if (!observer) throw Error("Missing observer");
    const result = await observer.query<{ pid: number }>(
      "select pid from pg_stat_activity where datname=$1 and application_name='c4visual-draft-auth-1011-pool-0' and wait_event_type='Lock'",
      [name],
    );
    found = result.rows.map(({ pid }) => pid);
    return found.length === 1;
  });
  expect(found).toHaveLength(1);
  expect(pids).toContain(found[0]);
  waits.push(found);
}
beforeAll(async () => {
  if (!adminUrl) return;
  await admin(`create database ${name}`);
  created = true;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  for (let index = 0; index < 2; index++) {
    url.searchParams.set("application_name", `c4visual-draft-auth-1011-pool-${index}`);
    pools.push(connectDatabase(url.toString()));
  }
  await migrateDatabase(connection().db);
  url.searchParams.set("application_name", "c4visual-draft-auth-1011-control");
  control = new Client({ connectionString: url.toString() });
  url.searchParams.set("application_name", "c4visual-draft-auth-1011-observer");
  observer = new Client({ connectionString: url.toString() });
  await control.connect();
  await observer.connect();
  for (const { db } of pools) {
    const result = await db.execute(
      sql`select pg_backend_pid() as pid, current_database() as name`,
    );
    expect(result.rows[0]?.name).toBe(name);
    const pid = result.rows[0]?.pid;
    if (typeof pid !== "number") throw Error("Missing backend PID");
    pids.push(pid);
  }
  const otherPids = await Promise.all([
    control.query<{ pid: number }>("select pg_backend_pid() as pid"),
    observer.query<{ pid: number }>("select pg_backend_pid() as pid"),
  ]);
  expect(
    new Set([...pids, ...otherPids.flatMap(({ rows }) => rows.map(({ pid }) => pid))]).size,
  ).toBe(4);
  workers = new CompilePool({ size: 1 });
  // Warm the actual compiler before the bounded race case; no model/provider mock is involved.
  expect((await workers.compile(files)).model.elements["org:sales"]).toBeDefined();
});
beforeEach(async () => {
  if (!adminUrl) return;
  await connection().db.execute(
    sql`truncate users, interviews, interview_sessions, interview_turns, ai_settings, ai_monthly_usage cascade`,
  );
  await connection()
    .db.insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings(), enabled: true } });
  await connection()
    .db.insert(aiMonthlyUsage)
    .values({ month: "2026-11", consumedTokens: 25, reservedTokens: 7 });
});
afterAll(async () => {
  if (!adminUrl || !created) return;
  console.info(`DRAFT_AUTH_PG_EVIDENCE=${JSON.stringify({ pids, waits })}`);
  await workers?.close();
  await Promise.allSettled([control?.end(), observer?.end(), ...pools.map(({ close }) => close())]);
  await dropOwnedPostgresDatabase(adminUrl, name);
});
describe.skipIf(!adminUrl)("real final draft publication authorization", () => {
  test.each([
    "logout",
    "role withdrawal with active invitation",
    "replan logout",
    "preview logout",
    "preview lifetime expiry",
    "mutation lease expiry",
    "history logout",
  ] as const)(
    "%s during the final identity lock wait uses the real remaining authority",
    async (kind) => {
      if (!workers || !control) throw Error("Missing disposable resources");
      const db = connection().db;
      const id = randomUUID(),
        userId = randomUUID(),
        loginHash = hashToken(randomUUID());
      await db
        .insert(users)
        .values({ id: userId, provider: "pg-test", subject: userId, lastLoginAt: NOW });
      await db.insert(sessions).values({
        tokenHash: loginHash,
        userId,
        expiresAt: new Date(NOW.getTime() + 30 * 86400000),
      });
      await db.insert(roleAssignments).values({ userId, role: "expert" });
      await db.insert(interviews).values({
        id,
        userId,
        department: "sales",
        expiresAt: new Date(NOW.getTime() + 86400000),
        createdAt: NOW,
        updatedAt: NOW,
      });
      let now = NOW;
      const store = new InterviewSessionStore({ db, keyConfigured: true, now: () => now });
      await store.begin(id, userId, "7", BASE);
      const acquired = await store.acquire(id, userId, { takeover: false });
      if (!acquired.writer) throw Error("Missing writer");
      const writer = acquired.writer;
      const content: import("../src/ai/session-types.ts").InterviewSessionContent = {
        ...emptySessionContent(),
        providerHistory: [{ retained: "Fictional private retained history" }],
      };
      await db
        .update(interviewSessions)
        .set({ content })
        .where(eq(interviewSessions.interviewId, id));
      const accounting = await connection(1).db.select().from(aiMonthlyUsage);
      let main = BASE;
      let previewBarrier = false;
      const service = new InterviewDraftService({
        models: {
          readDocuments: async () => [],
          readFiles: async (commit) => {
            expect([BASE, "b".repeat(40)]).toContain(commit);
            return files;
          },
          resolve: async () => {
            if (previewBarrier) {
              previewBarrier = false;
              await control?.query("BEGIN");
              if (kind === "preview lifetime expiry")
                await control?.query(
                  "select token_hash from sessions where token_hash=$1 for update",
                  [loginHash],
                );
              else await control?.query("select id from interviews where id=$1 for update", [id]);
            }
            return main;
          },
        },
        sessions: store,
        pool: workers,
        limits: { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 },
      });
      const actor = {
        userId,
        loginSessionHash: loginHash,
        principal: async () => {
          const auth = await resolveSessionHash(connection(1).db, loginHash, () => now);
          if (auth === null) return null;
          const grants = await invitationGrantSource(connection(1).db, () => now)(userId);
          const live = await resolveSessionHash(connection(1).db, loginHash, () => now);
          return live === null ? null : principalFromAuth({ ...live, grants }, "interview");
        },
      };
      let expectedRevision = 0;
      let expectedContent = content;
      if (kind === "replan logout") {
        await service.correct({
          actor,
          id,
          writer,
          revision: 0,
          requestId: randomUUID(),
          change: {
            operations: [
              {
                op: "addRole",
                department: "org:sales",
                id: "accepted_before_replan",
                name: "Accepted before replan",
              },
            ],
          },
        });
        const [before] = await db
          .select()
          .from(interviewSessions)
          .where(eq(interviewSessions.interviewId, id));
        if (!before) throw Error("Missing accepted session");
        expectedRevision = before.revision;
        expectedContent = before.content;
        main = "b".repeat(40);
      }
      let observed = false;
      async function hold<T>(run: () => Promise<T>): Promise<T> {
        if (!control) throw Error("Missing control");
        await control.query("BEGIN");
        let pending: Promise<T> | undefined;
        try {
          if (kind === "mutation lease expiry")
            await control.query("select token_hash from sessions where token_hash=$1 for update", [
              loginHash,
            ]);
          else await control.query("select id from interviews where id=$1 for update", [id]);
          // Handled from the start: it may reject before the COMMIT below is answered.
          pending = awaitedLater(run());
          await blocked();
          if (kind === "mutation lease expiry") now = new Date(NOW.getTime() + 61000);
          else if (kind === "role withdrawal with active invitation")
            await connection(1)
              .db.delete(roleAssignments)
              .where(eq(roleAssignments.userId, userId));
          else await connection(1).db.delete(sessions).where(eq(sessions.tokenHash, loginHash));
          observed = true;
          await control.query("COMMIT");
          return await pending;
        } finally {
          await control.query("ROLLBACK");
          await pending?.catch(() => {});
        }
      }
      const actualPublish = store.publishTurn.bind(store);
      const actualReplan = store.finishReplan.bind(store);
      const publishHook =
        kind.startsWith("preview") || kind === "replan logout"
          ? undefined
          : vi
              .spyOn(store, "publishTurn")
              .mockImplementationOnce((...args) => hold(() => actualPublish(...args)));
      const replanHook =
        kind === "replan logout"
          ? vi
              .spyOn(store, "finishReplan")
              .mockImplementationOnce((...args) => hold(() => actualReplan(...args)))
          : undefined;
      try {
        const run = async () => {
          if (kind.startsWith("preview")) {
            previewBarrier = true;
            const pending = awaitedLater(service.preview(actor, id));
            try {
              await blocked();
              if (kind === "preview lifetime expiry") now = new Date(NOW.getTime() + 7 * 86400000);
              else await connection(1).db.delete(sessions).where(eq(sessions.tokenHash, loginHash));
              observed = true;
              await control?.query("COMMIT");
              return await pending;
            } finally {
              await control?.query("ROLLBACK");
              await pending.catch(() => {});
            }
          }
          if (kind === "history logout") {
            const claimed = await store.claimTurn(id, userId, writer, {
              requestId: randomUUID(),
              inputHash: "1".repeat(64),
              revision: 0,
            });
            if (!claimed.fence) throw Error("Missing history turn");
            return service.publishHistory({
              cursor: { fence: claimed.fence },
              actor,
              transcript: [],
              providerHistory: [{ newBlock: "Fictional block must not publish after logout" }],
            });
          }
          if (kind === "replan logout")
            return resumeInterviewSession({
              store,
              interviewId: id,
              userId,
              writer: writer,
              pinnedMain: main,
              loginSessionHash: loginHash,
              signal: new AbortController().signal,
              replan: service.replan(actor, writer),
            });
          return service.correct({
            actor,
            id,
            writer: writer,
            revision: 0,
            requestId: randomUUID(),
            change: {
              operations: [
                {
                  op: "addRole",
                  department: "org:sales",
                  id: "not_authorized_after_wait",
                  name: "Not authorized after wait",
                },
              ],
            },
          });
        };
        const result = await run().then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, error }),
        );
        expect(observed).toBe(true);
        if (publishHook) expect(publishHook).toHaveBeenCalledTimes(1);
        if (replanHook) expect(replanHook).toHaveBeenCalledTimes(1);
        if (kind === "preview lifetime expiry")
          expect(result).toMatchObject({ ok: true, value: { preview: null } });
        else if (kind === "mutation lease expiry")
          expect(result).toMatchObject({
            ok: false,
            error: { code: "conflict", details: { reason: "writer_lost" } },
          });
        else if (kind !== "role withdrawal with active invitation")
          expect(result).toMatchObject({ ok: false, error: { code: "forbidden" } });
        else expect(result).toMatchObject({ ok: true, value: { revision: 1 } });
        const [stored] = await connection(1)
          .db.select()
          .from(interviewSessions)
          .where(eq(interviewSessions.interviewId, id));
        if (kind !== "role withdrawal with active invitation") {
          expect(stored?.revision).toBe(expectedRevision);
          expect(stored?.content).toEqual(expectedContent);
          expect(stored?.acceptedBaseCommit).toBe(BASE);
        } else {
          // Removing the global Expert role does not revoke the still-active own invitation.
          expect(stored?.revision).toBe(1);
          expect(stored?.content.operations).toEqual([
            {
              op: "addRole",
              department: "org:sales",
              id: "not_authorized_after_wait",
              name: "Not authorized after wait",
            },
          ]);
          expect(stored?.content.providerHistory).toEqual(content.providerHistory);
        }
        expect(await connection(1).db.select().from(aiMonthlyUsage)).toEqual(accounting);
      } finally {
        publishHook?.mockRestore();
        replanHook?.mockRestore();
      }
    },
  );
});
