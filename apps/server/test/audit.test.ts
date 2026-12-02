import { randomUUID } from "node:crypto";
import {
  AUDIT_TRANSPORTS,
  AuditEventsResponse,
  type AuditEventType,
  type AuditQuery,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { scheduleAuditPrune } from "../src/audit/prune.ts";
import {
  databaseAudit,
  insertAuditEvent,
  listAuditEvents,
  pruneAuditEvents,
} from "../src/audit/store.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { TRANSPORTS } from "../src/auth/permissions.ts";
import { auditEvents, users } from "../src/db/schema.ts";
import type { AuditEvent, RefUpdateEvent } from "../src/write/audit.ts";
import { login, sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The audit log (ADR-0021 "One audit port"): the database port, the admins' route, the
// retention prune and a failed insert. Git-heavy cases are few (a commit and a proposal create
// compile); the filters and paging run on rows inserted through the port.
//
// The hooks stay inside vitest's 10 s under load: the tests without a server take their
// database from the servers' pool (one PGlite booted, emptied and closed, where a second
// `useTestDatabases()` doubled that), and the first app and the first compile run in hooks of
// their own, on the test's thread (`compileInProcess`: no compile worker loads the compiler from
// the sources for the one test that compiles).
const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });
const newDatabase = startServer.newDatabase;

const AUDIT_URL = "/api/v1/admin/audit";

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {\n  uses erp\n}\n',
};

const upserts = (files: Readonly<Record<string, string>>) =>
  Object.entries(files).map(([path, content]) => ({ path, content }));

const SHA = (digit: string) => digit.repeat(40);

async function named(server: { db: TestServer["db"] }, userId: string, displayName: string) {
  await server.db.update(users).set({ displayName }).where(eq(users.id, userId));
}

async function readLog(app: FastifyInstance, cookie: string, query = "") {
  const response = await app.inject({
    method: "GET",
    url: `${AUDIT_URL}${query}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return AuditEventsResponse.parse(response.json());
}

function refUpdate(actor: string, overrides: Partial<RefUpdateEvent> = {}): RefUpdateEvent {
  return {
    type: "ref-update",
    actor: { userId: actor, tokenId: null, transport: "rest" },
    origin: "editor",
    ref: "main",
    old: SHA("a"),
    new: SHA("b"),
    paths: ["catalog/systems.c4v"],
    ...overrides,
  };
}

test("the port's event types and transports are the contract's", () => {
  expectTypeOf<AuditEvent["type"]>().toEqualTypeOf<AuditEventType>();
  expect([...TRANSPORTS]).toEqual([...AUDIT_TRANSPORTS]);
});

describe("the audit log route", () => {
  test(
    "a commit and a proposal create are one event each, with names, newest first",
    async () => {
      const server = await startServer();
      const { app } = server;
      const expert = await sessionFor(server, [{ role: "expert" }]);
      await named(server, expert.userId, "Erika Muster");

      const commit = await app.inject({
        method: "POST",
        url: "/api/v1/refs/main/commits",
        headers: { cookie: expert.cookie },
        payload: { expectedParent: null, changes: { upsert: upserts(FILES) }, origin: "editor" },
      });
      expect(commit.statusCode, commit.body).toBe(201);
      const main = (commit.json() as { commit: string }).commit;

      // The proposal comes through an API token: the log names it.
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/api-tokens",
        headers: { cookie: expert.cookie },
        payload: { name: "CI-Pipeline", scopes: ["read", "propose"] },
      });
      const token = created.json() as { id: string; token: string };
      const proposal = await app.inject({
        method: "POST",
        url: "/api/v1/proposals",
        headers: { authorization: `Bearer ${token.token}` },
        payload: {
          title: "Neue Schnittstelle",
          target: "main",
          baseCommit: main,
          changes: {
            upsert: [
              {
                path: "departments/vertrieb/vertrieb.c4v",
                content: 'department vertrieb "Vertrieb und Service" {\n  uses erp\n}\n',
              },
            ],
          },
          origin: "form",
        },
      });
      expect(proposal.statusCode, proposal.body).toBe(201);
      const head = (proposal.json() as { head: string }).head;

      const cookie = await login(app);
      const log = await readLog(app, cookie, "?kind=model&kind=proposals");
      const actor = { id: expert.userId, displayName: "Erika Muster", deleted: false };
      expect(log).toEqual({
        events: [
          {
            id: expect.any(String),
            at: expect.any(String),
            type: "ref-update",
            actor,
            token: { id: token.id, name: "CI-Pipeline" },
            transport: "rest",
            origin: "form",
            ref: "proposal/1",
            old: null,
            new: head,
            paths: ["departments/vertrieb/vertrieb.c4v"],
            pathCount: 1,
            proposal: { number: 1, title: "Neue Schnittstelle" },
            apiToken: null,
            roleMapping: null,
            roleAssignment: null,
            redaction: null,
            sessions: null,
            comment: null,
          },
          {
            id: expect.any(String),
            at: expect.any(String),
            type: "ref-update",
            actor,
            token: null,
            transport: "rest",
            origin: "editor",
            ref: "main",
            old: null,
            new: main,
            paths: Object.keys(FILES).sort(),
            pathCount: 4,
            proposal: null,
            apiToken: null,
            roleMapping: null,
            roleAssignment: null,
            redaction: null,
            sessions: null,
            comment: null,
          },
        ],
        nextCursor: null,
        retentionDays: 365,
      });
      // The token's creation is the third event of the expert.
      const all = await readLog(app, cookie, `?actor=${expert.userId}`);
      expect(all.events.map((event) => event.type)).toEqual([
        "ref-update",
        "token-create",
        "ref-update",
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a real merge writes one proposals event on the target that names the proposal",
    async () => {
      const server = await startServer();
      const { app } = server;
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const actor = { userId: expert.userId, tokenId: null, transport: "rest" as const };
      // The seed skips the REST gate (one compile less); its event is the Expert's too.
      const seeded = await app.models.commitFiles(
        {
          ref: "main",
          expectedParent: null,
          changes: { upsert: upserts(FILES), delete: [] },
          author: { name: "Erika", email: "erika@example.invalid" },
          message: "Erste Fassung",
        },
        { origin: "editor", actor },
      );
      if (seeded.status !== "committed") throw new Error(seeded.status);
      const proposal = await app.inject({
        method: "POST",
        url: "/api/v1/proposals",
        headers: { cookie: expert.cookie },
        payload: {
          title: "Vertrieb und Service",
          target: "main",
          baseCommit: seeded.commit,
          changes: {
            upsert: [
              {
                path: "departments/vertrieb/vertrieb.c4v",
                content: 'department vertrieb "Vertrieb und Service" {\n  uses erp\n}\n',
              },
            ],
          },
          origin: "form",
        },
      });
      expect(proposal.statusCode, proposal.body).toBe(201);
      const { number, head } = proposal.json() as { number: number; head: string };

      const merged = await app.inject({
        method: "POST",
        url: `/api/v1/proposals/${number}/merge`,
        headers: { cookie: expert.cookie },
        payload: { expectedHead: head, expectedTargetHead: seeded.commit },
      });
      expect(merged.statusCode, merged.body).toBe(200);
      const { commit } = merged.json() as { commit: string };

      const onMain = await listAuditEvents(server.db, { kind: ["proposals"], ref: "main" });
      expect(onMain.events).toEqual([
        expect.objectContaining({
          type: "ref-update",
          actor: expect.objectContaining({ id: expert.userId }),
          token: null,
          transport: "rest",
          origin: "merge",
          ref: "main",
          old: seeded.commit,
          new: commit,
          proposal: { number, title: "Vertrieb und Service" },
        }),
      ]);
      // The proposal's own branch has its create; no audit record failed on the way.
      const onBranch = await listAuditEvents(server.db, { ref: `proposal/${number}` });
      expect(onBranch.events.map((event) => [event.origin, event.old, event.new])).toContainEqual([
        "form",
        null,
        head,
      ]);
      expect(server.logs.filter((line) => line.includes("audit record failed"))).toEqual([]);
    },
    UPLOAD_TIMEOUT,
  );

  test("role-mapping and token changes are one event each; refusals record nothing", async () => {
    const server = await startServer();
    const { app } = server;
    const cookie = await login(app);
    const call = (method: "POST" | "DELETE", url: string, payload?: object) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

    const mapping = await call("POST", "/api/v1/admin/role-mappings", {
      group: "C4visual.Admin",
      role: "admin",
    });
    expect(mapping.statusCode).toBe(201);
    const mappingId = (mapping.json() as { id: string }).id;
    // A duplicate and an unknown id change nothing.
    expect(
      (
        await call("POST", "/api/v1/admin/role-mappings", {
          group: "C4visual.Admin",
          role: "admin",
        })
      ).statusCode,
    ).toBe(409);
    expect((await call("DELETE", `/api/v1/admin/role-mappings/${randomUUID()}`)).statusCode).toBe(
      404,
    );
    expect((await call("DELETE", `/api/v1/admin/role-mappings/${mappingId}`)).statusCode).toBe(204);

    const owner = await sessionFor(server, [{ role: "viewer" }]);
    await named(server, owner.userId, "Anna Weber");
    const token = await app.inject({
      method: "POST",
      url: "/api/v1/api-tokens",
      headers: { cookie: owner.cookie },
      payload: { name: "Laptop", expiresInDays: 30 },
    });
    const { id: tokenId, expiresAt } = token.json() as { id: string; expiresAt: string };
    expect((await call("DELETE", `/api/v1/admin/api-tokens/${tokenId}`)).statusCode).toBe(204);
    expect((await call("DELETE", `/api/v1/admin/api-tokens/${tokenId}`)).statusCode).toBe(404);

    const log = await readLog(app, cookie);
    const [admin] = await server.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.subject, "admin"));
    const adminUser = { id: admin?.id, displayName: "admin", deleted: false };
    const ownerUser = { id: owner.userId, displayName: "Anna Weber", deleted: false };
    const mappingOut = { id: mappingId, group: "C4visual.Admin", role: "admin", department: null };
    expect(
      log.events.map(({ type, actor, transport, origin, ref, apiToken, roleMapping }) => ({
        type,
        actor,
        transport,
        origin,
        ref,
        apiToken,
        roleMapping,
      })),
    ).toEqual([
      {
        type: "token-revoke",
        actor: adminUser,
        transport: "rest",
        origin: null,
        ref: null,
        apiToken: { id: tokenId, name: "Laptop", owner: ownerUser, scopes: null, expiresAt: null },
        roleMapping: null,
      },
      {
        type: "token-create",
        actor: ownerUser,
        transport: "rest",
        origin: null,
        ref: null,
        apiToken: { id: tokenId, name: "Laptop", owner: ownerUser, scopes: ["read"], expiresAt },
        roleMapping: null,
      },
      {
        type: "role-mapping-delete",
        actor: adminUser,
        transport: "rest",
        origin: null,
        ref: null,
        apiToken: null,
        roleMapping: mappingOut,
      },
      {
        type: "role-mapping-create",
        actor: adminUser,
        transport: "rest",
        origin: null,
        ref: null,
        apiToken: null,
        roleMapping: mappingOut,
      },
    ]);
    expect(await readLog(app, cookie, "?kind=role-mappings")).toMatchObject({
      events: [{ type: "role-mapping-delete" }, { type: "role-mapping-create" }],
    });
  });

  test("admins only, from a session only; a bad query is bad_request", async () => {
    const server = await startServer();
    const { app } = server;
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/api-tokens",
      headers: { cookie: admin.cookie },
      payload: { name: "all", scopes: ["read", "propose", "commit"] },
    });
    const { token } = created.json() as { token: string };

    const asExpert = await app.inject({ url: AUDIT_URL, headers: { cookie: expert.cookie } });
    expect([asExpert.statusCode, asExpert.json().code]).toEqual([403, "forbidden"]);
    const asToken = await app.inject({
      url: AUDIT_URL,
      headers: { authorization: `Bearer ${token}` },
    });
    expect([asToken.statusCode, asToken.json().code]).toEqual([403, "session_required"]);
    expect((await app.inject({ url: AUDIT_URL })).statusCode).toBe(401);
    for (const query of ["?limit=0", "?origin=ftp", "?actor=anna", "?ip=127.0.0.1"]) {
      const bad = await app.inject({ url: AUDIT_URL + query, headers: { cookie: admin.cookie } });
      expect([bad.statusCode, bad.json().code], query).toEqual([400, "bad_request"]);
    }
    // The answer carries the configured retention.
    expect((await readLog(app, admin.cookie)).retentionDays).toBe(365);
  });
});

describe("listAuditEvents", () => {
  async function seeded() {
    const database = await newDatabase();
    const anna = await userWith(database, [{ role: "expert" }]);
    const ben = await userWith(database, [{ role: "keyuser", department: "vertrieb" }]);
    const events: AuditEvent[] = [
      refUpdate(anna, { origin: "upload" }),
      refUpdate(ben, { origin: "form", ref: "proposal/3", old: null }),
      refUpdate(anna, { origin: "git", ref: "scenario/erp-2027" }),
      {
        type: "role-mapping-create",
        actor: { userId: anna, tokenId: null, transport: "rest" },
        mappingId: randomUUID(),
        group: "g",
        role: "viewer",
        department: null,
      },
      refUpdate(ben, { origin: "mcp", ref: "proposal/4", old: null }),
    ];
    for (const event of events) await insertAuditEvent(database.db, event);
    // Spread over days: event n (1-based) is n days after the first of November.
    const rows = await database.db.select({ id: auditEvents.id }).from(auditEvents);
    for (const [index, row] of rows.sort((a, b) => a.id - b.id).entries()) {
      await database.db
        .update(auditEvents)
        .set({ at: new Date(Date.UTC(2026, 10, 2 + index)) })
        .where(eq(auditEvents.id, row.id));
    }
    const refsOf = async (query: AuditQuery) =>
      (await listAuditEvents(database.db, query)).events.map((event) => event.ref ?? event.type);
    return { ...database, anna, ben, refsOf };
  }

  test("filters combine with AND, a list's values with OR", async () => {
    const { anna, ben, refsOf } = await seeded();
    expect(await refsOf({})).toEqual([
      "proposal/4",
      "role-mapping-create",
      "scenario/erp-2027",
      "proposal/3",
      "main",
    ]);
    expect(await refsOf({ kind: ["model"] })).toEqual(["scenario/erp-2027", "main"]);
    expect(await refsOf({ kind: ["proposals", "role-mappings"] })).toEqual([
      "proposal/4",
      "role-mapping-create",
      "proposal/3",
    ]);
    expect(await refsOf({ type: ["role-mapping-create"] })).toEqual(["role-mapping-create"]);
    expect(await refsOf({ origin: ["git", "upload"] })).toEqual(["scenario/erp-2027", "main"]);
    expect(await refsOf({ transport: ["git"] })).toEqual([]);
    expect(await refsOf({ ref: "proposal/3" })).toEqual(["proposal/3"]);
    expect(await refsOf({ actor: ben })).toEqual(["proposal/4", "proposal/3"]);
    expect(await refsOf({ actor: anna, kind: ["model"], origin: ["git"] })).toEqual([
      "scenario/erp-2027",
    ]);
    // `since` inclusive, `until` exclusive.
    expect(
      await refsOf({ since: "2026-11-03T00:00:00.000Z", until: "2026-11-05T00:00:00.000Z" }),
    ).toEqual(["scenario/erp-2027", "proposal/3"]);
  });

  test("pages newest first with the cursor until nextCursor is null", async () => {
    const { db } = await seeded();
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const result = await listAuditEvents(db, { limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...result.events.map((event) => event.id));
      if (result.nextCursor === null) break;
      cursor = result.nextCursor;
    }
    expect(seen).toHaveLength(5);
    expect([...seen].sort((a, b) => Number(b) - Number(a))).toEqual(seen);
    expect(new Set(seen).size).toBe(5);
  });

  test("stores at most 200 paths with their count; a deleted user stays, as deleted", async () => {
    const { db } = await newDatabase();
    const paths = Array.from(
      { length: 250 },
      (_, i) => `catalog/f${String(i).padStart(3, "0")}.c4v`,
    );
    const gone = randomUUID();
    await insertAuditEvent(db, refUpdate(gone, { paths }));
    const [event] = (await listAuditEvents(db, {})).events;
    expect(event?.paths).toEqual(paths.slice(0, 200));
    expect(event?.pathCount).toBe(250);
    expect(event?.actor).toEqual({ id: gone, displayName: null, deleted: true });
  });

  test("a ref update by the server itself is stored without actor, token or transport", async () => {
    const { db } = await newDatabase();
    await insertAuditEvent(db, {
      ...refUpdate(randomUUID(), { origin: "review", ref: "proposal/2", new: null, paths: [] }),
      actor: null,
    });
    const [event] = (await listAuditEvents(db, {})).events;
    expect(event).toMatchObject({
      type: "ref-update",
      actor: null,
      token: null,
      transport: null,
      origin: "review",
      ref: "proposal/2",
      old: SHA("a"),
      new: null,
      pathCount: 0,
    });
  });
});

describe("the port in the caller's transaction", () => {
  test("commits only with the transaction; a failed record rolls back only itself", async () => {
    const { db } = await newDatabase();
    const port = databaseAudit(db);
    const actor = randomUUID();
    const event: AuditEvent = {
      type: "comment-delete",
      actor: { userId: actor, tokenId: null, transport: "rest" },
      proposal: 12,
      comment: "41",
      status: "merged",
    };
    const types = async () =>
      (await db.select({ type: auditEvents.type }).from(auditEvents)).map((row) => row.type);
    // Rolled back with the caller's transaction.
    await expect(
      db.transaction(async (tx) => {
        await port(event, tx);
        throw new Error("the write failed");
      }),
    ).rejects.toThrow("the write failed");
    expect(await types()).toEqual([]);
    // A failed record (no UUID) rejects; the caller's transaction goes on and commits.
    await db.transaction(async (tx) => {
      await insertAuditEvent(tx, refUpdate(actor));
      const broken = { ...event, actor: { ...event.actor, userId: "not-a-uuid" } };
      await expect(port(broken, tx)).rejects.toThrow();
      await port(event, tx);
    });
    expect((await types()).sort()).toEqual(["comment-delete", "ref-update"]);
    const [entry] = (await listAuditEvents(db, { type: ["comment-delete"] })).events;
    expect(entry).toMatchObject({
      type: "comment-delete",
      proposal: { number: 12, title: null },
      comment: { id: "41", status: "merged" },
      ref: null,
      paths: [],
    });
  });
});

describe("pruning (C4V_AUDIT_RETENTION_DAYS)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function aged(db: TestServer["db"], days: readonly number[]) {
    const actor = randomUUID();
    for (const age of days) {
      await insertAuditEvent(db, refUpdate(actor, { ref: `scenario/age-${age}` }));
      await db
        .update(auditEvents)
        .set({ at: new Date(Date.now() - age * 86_400_000) })
        .where(eq(auditEvents.ref, `scenario/age-${age}`));
    }
  }

  const refs = async (db: TestServer["db"]) =>
    (await db.select({ ref: auditEvents.ref }).from(auditEvents)).map((row) => row.ref).sort();

  test("deletes what is older than the retention; 0 keeps everything", async () => {
    const { db } = await newDatabase();
    await aged(db, [400, 366, 364, 1]);
    expect(await pruneAuditEvents(db, 0)).toBe(0);
    expect(await refs(db)).toHaveLength(4);
    expect(await pruneAuditEvents(db, 365)).toBe(2);
    expect(await refs(db)).toEqual(["scenario/age-1", "scenario/age-364"]);
    expect(await pruneAuditEvents(db, 365)).toBe(0);
  });

  test("the server prunes at startup and logs what it deleted", async () => {
    const database = await newDatabase();
    await aged(database.db, [40, 10]);
    const server = await startServer({ database, config: { auditRetentionDays: 30 } });
    await server.app.ready();
    expect(await refs(database.db)).toEqual(["scenario/age-10"]);
    expect(server.logs.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({ msg: "audit log pruned", deleted: 1 }),
    );
  });

  test("the schedule prunes daily, never two at once; a failure is logged at error", async () => {
    vi.useFakeTimers();
    const lines: Array<{ level: string; message: string }> = [];
    const log = {
      info: (_: object, message: string) => void lines.push({ level: "info", message }),
      error: (_: object, message: string) => void lines.push({ level: "error", message }),
    };
    let calls = 0;
    const schedule = scheduleAuditPrune({
      prune: async () => {
        calls++;
        if (calls === 2) throw new Error("database down");
        return calls === 1 ? 3 : 0;
      },
      intervalMs: 86_400_000,
      log,
    });
    const first = schedule.run();
    expect(schedule.run()).toBe(first);
    await first;
    schedule.start();
    await vi.advanceTimersByTimeAsync(86_400_000);
    await vi.advanceTimersByTimeAsync(86_400_000);
    await schedule.stop();
    await vi.advanceTimersByTimeAsync(86_400_000);
    expect(calls).toBe(3);
    expect(lines).toEqual([
      { level: "info", message: "audit log pruned" },
      { level: "error", message: "audit log: prune failed" },
    ]);
  });
});

describe("a failed insert", () => {
  test("is logged at error and the write stands", async () => {
    const server = await startServer();
    const { app, client } = server;
    const cookie = await login(app);
    const expert = await userWith(server, [{ role: "expert" }]);
    await client.exec("alter table audit_events rename to audit_events_away");
    try {
      const mapping = await app.inject({
        method: "POST",
        url: "/api/v1/admin/role-mappings",
        headers: { cookie },
        payload: { group: "C4visual.Expert", role: "expert" },
      });
      expect(mapping.statusCode).toBe(201);
      const commit = await app.models.commitFiles(
        {
          ref: "main",
          expectedParent: null,
          changes: { upsert: upserts(FILES), delete: [] },
          author: { name: "Erika", email: "erika@example.invalid" },
          message: "Erste Fassung",
        },
        { origin: "editor", actor: { userId: expert, tokenId: null, transport: "rest" } },
      );
      expect(commit.status).toBe("committed");
      expect(await app.models.resolve("main")).not.toBeNull();
    } finally {
      await client.exec("alter table audit_events_away rename to audit_events");
    }
    const failed = server.logs
      .map((line) => JSON.parse(line) as { level: number; msg: string })
      .filter((line) => line.msg === "audit record failed");
    expect(failed.map((line) => line.level)).toEqual([50, 50]);
    const mappings = await app.inject({
      url: "/api/v1/admin/role-mappings",
      headers: { cookie },
    });
    expect(mappings.json().mappings).toHaveLength(1);
  });
});

describe("startup revokes", () => {
  test("a token whose sign-in provider is gone is revoked and audited by the server itself", async () => {
    const server = await startServer();
    const [user] = await server.db
      .insert(users)
      .values({ provider: "https://old-idp.example", subject: "anna", displayName: "Anna" })
      .returning({ id: users.id });
    if (!user) throw new Error("no user");
    const { info } = await createApiToken(
      server.db,
      { userId: user.id, name: "Laptop", expiresInDays: 30, scopes: ["read"] },
      new Date(),
    );
    await server.app.ready();
    const [event] = (await listAuditEvents(server.db, {})).events;
    expect(event).toMatchObject({
      type: "token-revoke",
      actor: null,
      token: null,
      transport: null,
      apiToken: {
        id: info.id,
        name: "Laptop",
        owner: { id: user.id, displayName: "Anna", deleted: false },
      },
    });
  });
});
