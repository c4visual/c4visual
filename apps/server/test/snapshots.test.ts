import { RefInfo, RefsResponse } from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, test } from "vitest";
import type { GrantSource } from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { users } from "../src/db/schema.ts";
import { ROUTES as SERVER_ROUTES } from "../src/routes/descriptors.ts";
import { authorizeSnapshot } from "../src/routes/snapshots.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import { type SeededRepository, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServerOptions, useTestDatabases, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// `POST /api/v1/snapshots` (ADR-0004) on real git: an annotated tag `snapshot/<name>` on
// the head of main or a scenario, listed by `GET /api/v1/refs` with date, author and note.

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
};

/** main and `scenario/erp-2027` one commit apart, a proposal branch and a seeded snapshot. */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: FILES },
    {
      ref: "scenario/erp-2027",
      parent: 0,
      files: { ...FILES, "catalog/crm.c4v": 'system crm "CRM" {\n  category crm\n}\n' },
    },
    { ref: "proposal/1", at: 0 },
    {
      tag: "snapshot/ist-2026-q3",
      at: 0,
      tagger: { name: "Jörg Brandt", email: "joerg@example.com" },
      message: "Ist-Stand Q3\n",
    },
  ],
  { answerRepeats: true, followRefs: true },
);
const empty = useSeededRepository([], { answerRepeats: true, followRefs: true });

const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });
/** The warm-up hook's database, emptied after it, so the first test gets the pool's booted one. */
const warmUpDatabases = useTestDatabases();

/**
 * A server on a copy of `repository`; `shared`: on the seeded repository itself, for a test that
 * writes nothing to it (no copy).
 */
async function serverOn(
  repository: () => SeededRepository,
  options: TestServerOptions & { readonly shared?: boolean } = {},
): Promise<{
  app: FastifyInstance;
  server: Awaited<ReturnType<typeof startServer>>;
  repository: GitWorkspace;
}> {
  const { repoPath, workspace } = options.shared ? repository().shared : await repository().copy();
  const server = await startServer({
    ...options,
    config: { ...options.config, repoPath },
    deps: { ...options.deps, workspace },
  });
  return { app: server.app, server, repository: workspace };
}

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function snapshot(
  app: FastifyInstance,
  headers: Record<string, string>,
  body: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/snapshots",
    headers,
    payload: body,
  });
  return { status: response.statusCode, body: response.json() };
}

async function refs(app: FastifyInstance, cookie: string): Promise<RefInfo[]> {
  const response = await app.inject({ method: "GET", url: "/api/v1/refs", headers: { cookie } });
  expect(response.statusCode).toBe(200);
  return RefsResponse.parse(response.json()).refs;
}

describe("POST /api/v1/snapshots", () => {
  /** A server on a copy of the seed, its audited ref updates and an Expert "Anna Weiß". */
  async function expertServer() {
    const events: RefUpdateEvent[] = [];
    const { app, server, repository } = await serverOn(seeded, {
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
    await server.db.update(users).set({ displayName: "Anna Weiß" }).where(eq(users.id, userId));
    return { app, repository, events, cookie, userId };
  }

  // The first run of the ref list and the snapshot route in this test process lands in a hook of
  // its own (the hook timeout), not in the file's first test: one of each on a copy kept
  // for the file.
  beforeAll(async () => {
    const { repoPath, workspace } = await seeded().copy({ forFile: true });
    const database = await warmUpDatabases();
    const server = await startServer({ database, config: { repoPath }, deps: { workspace } });
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    await refs(server.app, cookie);
    expect((await snapshot(server.app, { cookie }, { name: "warm-up", ref: "main" })).status).toBe(
      201,
    );
    await server.app.close();
    await warmUpDatabases.recycle();
  });

  // One snapshot per test: main's, then a scenario's with a note.
  test("an Expert snapshots main; the ref list shows its date and author beside the seeded one", async () => {
    const { app, repository, events, cookie, userId } = await expertServer();
    const [main] = seeded().commits;
    const before = Date.now();

    const ofMain = await snapshot(app, { cookie }, { name: "ist-2026-q4", ref: "main" });
    expect(ofMain.status).toBe(201);
    const created = RefInfo.parse(ofMain.body);
    // Date and author are the tagged commit's (from the tags' listing), not the tag's.
    const tagged = await repository.readCommit(main as string);
    expect(tagged).not.toBeNull();
    expect(created).toEqual({
      name: "snapshot/ist-2026-q4",
      kind: "snapshot",
      commit: main,
      committedAt: tagged?.committer.date,
      author: tagged?.author.name,
      snapshot: { createdAt: expect.any(String), createdBy: "Anna Weiß", note: null },
    });
    expect(created.author).not.toBe("Anna Weiß");
    // Git keeps seconds.
    const taken = Date.parse(created.snapshot?.createdAt ?? "");
    expect(taken).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000);
    expect(taken).toBeLessThanOrEqual(Date.now());

    // Listed with the seeded one (a tag the app did not write: its whole message is the note).
    const snapshots = (await refs(app, cookie)).filter((ref) => ref.kind === "snapshot");
    expect(
      snapshots.map((ref) => [ref.name, ref.commit, ref.snapshot?.createdBy, ref.snapshot?.note]),
    ).toEqual([
      ["snapshot/ist-2026-q3", main, "Jörg Brandt", "Ist-Stand Q3"],
      ["snapshot/ist-2026-q4", main, "Anna Weiß", null],
    ]);
    expect(snapshots[1]).toEqual(created);

    // One audit row, with the origin `ref`; no paths, nothing moved before.
    expect(events).toEqual([
      {
        type: "ref-update",
        actor: { userId, tokenId: null, transport: "rest" },
        origin: "ref",
        ref: "snapshot/ist-2026-q4",
        old: null,
        new: main,
        paths: [],
      },
    ]);
  });

  test("an Expert snapshots a scenario with a note: the tag has the user as tagger and the note as its body", async () => {
    const { app, repository, events, cookie, userId } = await expertServer();
    const [, scenario] = seeded().commits;

    const ofScenario = await snapshot(
      app,
      { cookie },
      {
        name: "soll-2027",
        ref: "scenario/erp-2027",
        note: "  Vor der ERP-Migration\nfreigegeben ",
      },
    );
    expect(ofScenario.status).toBe(201);
    expect(ofScenario.body).toMatchObject({
      name: "snapshot/soll-2027",
      commit: scenario,
      snapshot: { createdBy: "Anna Weiß", note: "Vor der ERP-Migration\nfreigegeben" },
    });
    const snapshots = (await refs(app, cookie)).filter((ref) => ref.kind === "snapshot");
    expect(snapshots.map((ref) => [ref.name, ref.commit, ref.snapshot?.note])).toEqual([
      ["snapshot/ist-2026-q3", seeded().commits[0], "Ist-Stand Q3"],
      ["snapshot/soll-2027", scenario, "Vor der ERP-Migration\nfreigegeben"],
    ]);

    // The tag in git: annotated, the user as tagger, the note as the message's body.
    const tags = await repository.listTags();
    const soll = tags.find((tag) => tag.name === "snapshot/soll-2027");
    expect(soll?.tag).toMatch(/^[0-9a-f]{40}$/);
    expect(soll?.tagger).toMatchObject({
      name: "Anna Weiß",
      email: `${userId}@users.c4visual.invalid`,
    });
    expect(soll?.message).toBe(
      "Snapshot snapshot/soll-2027\n\nVor der ERP-Migration\nfreigegeben\n",
    );
    expect(events).toEqual([
      {
        type: "ref-update",
        actor: { userId, tokenId: null, transport: "rest" },
        origin: "ref",
        ref: "snapshot/soll-2027",
        old: null,
        new: scenario,
        paths: [],
      },
    ]);
  });

  test("a snapshot opens read-only", async () => {
    const { app, server } = await serverOn(seeded, { shared: true });
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const [main] = seeded().commits;
    // The read routes take it, the write routes refuse it before reading anything.
    const model = await app.inject({
      method: "GET",
      url: "/api/v1/refs/snapshot%2Fist-2026-q3/model",
      headers: { cookie },
    });
    expect(model.statusCode).toBe(200);
    expect(model.json()).toMatchObject({ commit: main });
    const save = await app.inject({
      method: "POST",
      url: "/api/v1/refs/snapshot%2Fist-2026-q3/commits",
      headers: { cookie },
      payload: { expectedParent: main, changes: { upsert: [], delete: [] }, origin: "editor" },
    });
    expect(save.statusCode).toBe(400);
    expect(save.json()).toMatchObject({ code: "bad_request" });
  });

  test("an Expert's commit-scope token snapshots; a token without commit gets 403", async () => {
    const events: RefUpdateEvent[] = [];
    const { app, server } = await serverOn(seeded, {
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const { userId } = await sessionFor(server, [{ role: "expert" }]);
    const token = async (scopes: ("read" | "propose" | "commit")[]) =>
      (
        await createApiToken(server.db, {
          userId,
          name: scopes.join("+"),
          expiresInDays: 1,
          scopes,
        })
      ).token;

    const proposing = await token(["read", "propose"]);
    const refused = await snapshot(
      app,
      { authorization: `Bearer ${proposing}` },
      { name: "x", ref: "main" },
    );
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "forbidden", details: { scope: "commit" } });

    const committing = await token(["read", "commit"]);
    const answer = await snapshot(
      app,
      { authorization: `Bearer ${committing}` },
      { name: "x", ref: "main" },
    );
    expect(answer.status).toBe(201);
    expect(events).toEqual([
      expect.objectContaining({
        origin: "ref",
        ref: "snapshot/x",
        actor: expect.objectContaining({ userId }),
      }),
    ]);
    expect(events[0]?.actor?.tokenId).toEqual(expect.any(String));
  });

  test("refuses a proposal, a snapshot or a commit id as the source, and a missing branch", async () => {
    const events: RefUpdateEvent[] = [];
    const { app, server } = await serverOn(seeded, {
      shared: true,
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const { cookie } = await sessionFor(server, [{ role: "admin" }]);
    const [main] = seeded().commits;

    for (const ref of ["proposal/1", "snapshot/ist-2026-q3", main as string]) {
      const answer = await snapshot(app, { cookie }, { name: "x", ref });
      expect(answer.status, ref).toBe(400);
      expect(answer.body.code, ref).toBe("bad_request");
    }
    for (const name of ["snapshot/x", "Ist 2026"]) {
      expect((await snapshot(app, { cookie }, { name, ref: "main" })).status, name).toBe(400);
    }
    const missing = await snapshot(app, { cookie }, { name: "y", ref: "scenario/gibt-es-nicht" });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("ref_not_found");
    expect(events).toEqual([]);
  });

  test("an existing name is a conflict, and the tag stays where it is", async () => {
    const events: RefUpdateEvent[] = [];
    const { app, server, repository } = await serverOn(seeded, {
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const { cookie } = await sessionFor(server, [{ role: "admin" }]);
    const tagsBefore = await repository.listTags();
    const existing = await snapshot(
      app,
      { cookie },
      { name: "ist-2026-q3", ref: "scenario/erp-2027", note: "neu" },
    );
    expect(existing.status).toBe(409);
    expect(existing.body).toMatchObject({
      code: "conflict",
      details: { ref: "snapshot/ist-2026-q3" },
    });
    expect(await repository.listTags()).toEqual(tagsBefore);
    expect(events).toEqual([]);
  });

  test("main of an empty repository is ref_not_found", async () => {
    const { app, server } = await serverOn(empty);
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const answer = await snapshot(app, { cookie }, { name: "leer", ref: "main" });
    expect(answer.status).toBe(404);
    expect(answer.body.code).toBe("ref_not_found");
  });

  test("a KeyUser, a viewer and an interview grant get 403 and nothing is tagged", async () => {
    const invited = new Set<string>();
    const grants: GrantSource = async (userId) =>
      invited.has(userId)
        ? [{ actions: ["read", "propose"], department: "vertrieb", transport: "interview" }]
        : [];
    const events: RefUpdateEvent[] = [];
    const { app, server, repository } = await serverOn(seeded, {
      deps: { grants, recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const invitee = await sessionFor(server, []);
    invited.add(invitee.userId);
    for (const [who, { cookie }] of Object.entries({ keyuser, viewer, invitee })) {
      const answer = await snapshot(app, { cookie }, { name: who, ref: "main" });
      expect(answer.status, who).toBe(403);
      expect(answer.body.code, who).toBe("forbidden");
    }
    expect(events).toEqual([]);
    expect((await repository.listTags()).map((tag) => tag.name)).toEqual(["snapshot/ist-2026-q3"]);
  });
});

describe("authorizeSnapshot", () => {
  const principal = (
    role: "viewer" | "keyuser" | "expert" | "admin",
    transport: "rest" | "mcp" | "git" | "interview",
  ) =>
    principalFromAuth(
      { userId: "u", role, departments: role === "keyuser" ? ["vertrieb"] : [] },
      transport,
    );

  test("Experts and admins over REST onto main or a scenario; MCP and the interview never", () => {
    for (const role of ["expert", "admin"] as const) {
      expect(authorizeSnapshot(principal(role, "rest"), "main", "rest")).toEqual({ allowed: true });
      expect(authorizeSnapshot(principal(role, "rest"), "scenario/x", "rest")).toEqual({
        allowed: true,
      });
      // An MCP session and the interview never create refs (ADR-0013).
      expect(authorizeSnapshot(principal(role, "mcp"), "main", "mcp")).toEqual({
        allowed: false,
        reason: "transport",
      });
      expect(authorizeSnapshot(principal(role, "interview"), "main", "interview")).toEqual({
        allowed: false,
        reason: "transport",
      });
      for (const source of ["proposal/1", "snapshot/x"]) {
        expect(authorizeSnapshot(principal(role, "rest"), source, "rest")).toEqual({
          allowed: false,
          reason: "ref",
        });
      }
    }
    for (const role of ["viewer", "keyuser"] as const) {
      expect(authorizeSnapshot(principal(role, "rest"), "main", "rest")).toEqual({
        allowed: false,
        reason: "role",
      });
    }
  });
});

describe("snapshot routes", () => {
  // ADR-0004: snapshots are frozen. The contract's route table is pinned in
  // packages/api-contract/test/snapshots.test.ts; this is the server's.
  test("no route moves or deletes a snapshot", async () => {
    expect(Object.values(SERVER_ROUTES).filter((route) => route.url.includes("snapshot"))).toEqual(
      [],
    );
    const { app, server } = await serverOn(empty);
    await app.ready();
    const lines = app
      .printRoutes({ commonPrefix: false })
      .split("\n")
      .filter((line) => line.includes("snapshot"));
    expect(lines.map((line) => line.replace(/^[\s│├└─]+/, ""))).toEqual([
      "/api/v1/snapshots (POST)",
    ]);
    const { cookie } = await sessionFor(server, [{ role: "admin" }]);
    for (const method of ["DELETE", "PUT", "PATCH"] as const) {
      for (const url of [
        "/api/v1/snapshots",
        "/api/v1/snapshots/ist-2026-q3",
        "/api/v1/refs/snapshot%2Fist-2026-q3",
      ]) {
        const response = await app.inject({ method, url, headers: { cookie } });
        expect(response.statusCode, `${method} ${url}`).toBe(404);
      }
    }
  });
});
