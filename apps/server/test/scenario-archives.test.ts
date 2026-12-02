// Actual Git archive generations/metadata and HTTP lifecycle, not audit-date guesses.
import { expect, test } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { auditEvents } from "../src/db/schema.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { useSeededRepository, writeCommit } from "./git-seed.ts";
import { sessionFor, type TestServerOptions, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

const ARCHIVE = "refs/archive/scenario/future";
const seeded = useSeededRepository(
  [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": WORKSPACE_CONFIG,
        "catalog/systems.c4v": 'system erp "ERP" { category erp }\n',
      },
    },
    { ref: "scenario/future", at: 0 },
  ],
  { answerRepeats: true, followRefs: true },
);
const noMain = useSeededRepository(
  [
    {
      ref: "scenario/foreign",
      parent: null,
      files: { "catalog/foreign.c4v": "// unrelated root\n" },
    },
  ],
  { answerRepeats: true, followRefs: true },
);
const startServer = useTestServer({ warm: true, compileInProcess: true });
async function fixture(options: TestServerOptions = {}, seed = seeded) {
  const { repoPath, workspace } = await seed().copy();
  const server = await startServer({
    ...options,
    config: { ...options.config, repoPath },
    deps: { ...options.deps, workspace },
  });
  const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
  const get = (url: string) => server.app.inject({ method: "GET", url, headers: { cookie } });
  const post = (url: string, payload?: object) =>
    server.app.inject({
      method: "POST",
      url,
      headers: { cookie },
      ...(payload === undefined ? {} : { payload }),
    });
  return {
    server,
    repoPath,
    workspace,
    get,
    post,
    cookie,
    userId,
    head: seed().commits[0] as string,
  };
}

test("private archive list keeps the archived name/head and opens its existing immutable read model", async () => {
  const { server, workspace, get, post, head } = await fixture();
  const archived = await post("/api/v1/scenarios/future/archive");
  expect(archived.statusCode, archived.body).toBe(200);
  const response = await get("/api/v1/scenarios/archived");
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().archives).toMatchObject([
    { name: "scenario/future", archiveRef: ARCHIVE, commit: head, generation: 1 },
  ]);
  expect(await workspace.resolve("scenario/future")).toBeNull();
  const refs = await get("/api/v1/refs");
  expect(
    refs
      .json()
      .refs.some(
        (entry: { name: string }) =>
          entry.name.includes("archive") || entry.name === "scenario/future",
      ),
  ).toBe(false);
  expect(server.app.models.cacheStats.compiles).toBe(0);
  const model = await get(`/api/v1/refs/${head}/model`);
  expect(model.statusCode, model.body).toBe(200);
  expect(model.json().commit).toBe(head);
});

test("new archive dates live with the hidden Git ref, independently of retained audit rows or commit dates", async () => {
  const { workspace, get, post } = await fixture();
  const response = await post("/api/v1/scenarios/future/archive");
  expect(response.statusCode, response.body).toBe(200);
  const [record] = await workspace.listRefHeads(["refs/archive/scenario/"]);
  expect(record?.tag).not.toBeNull();
  expect(record?.tagger?.date).toBeDefined();
  const listed = await get("/api/v1/scenarios/archived");
  expect(listed.statusCode, listed.body).toBe(200);
  expect(listed.json().archives[0].archivedAt).toBe(record?.tagger?.date);
});

test("legacy direct-commit archives retain honest unknown dates and repeated same-head generations remain separate", async () => {
  const { workspace, get, head } = await fixture();
  await workspace.createRef("refs/archive/scenario/legacy", head);
  await workspace.createRef("refs/archive/scenario/legacy.2", head);
  const response = await get("/api/v1/scenarios/archived");
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().archives).toEqual([
    {
      name: "scenario/legacy",
      archiveRef: "refs/archive/scenario/legacy",
      commit: head,
      generation: 1,
      archivedAt: null,
    },
    {
      name: "scenario/legacy",
      archiveRef: "refs/archive/scenario/legacy.2",
      commit: head,
      generation: 2,
      archivedAt: null,
    },
  ]);
});

test("restore recreates only the original absent scenario name and retains its archived generation", async () => {
  const { server, workspace, post, head } = await fixture();
  await workspace.createRef("refs/archive/scenario/legacy", head);
  const response = await post("/api/v1/scenarios/legacy/restore", {
    archiveRef: "refs/archive/scenario/legacy",
    expectedCommit: head,
  });
  expect(response.statusCode, response.body).toBe(201);
  expect(response.json()).toMatchObject({
    name: "scenario/legacy",
    kind: "scenario",
    commit: head,
  });
  expect(await workspace.resolve("scenario/legacy")).toBe(head);
  expect(await workspace.resolve("refs/archive/scenario/legacy")).toBe(head);
  expect(server.app.models.cacheStats.compiles).toBe(0);
});

test("a same-head archive/restore/archive round trip retains both generations and audits each ref change once", async () => {
  const { server, workspace, post, get, head, userId } = await fixture();
  expect((await post("/api/v1/scenarios/future/archive")).statusCode).toBe(200);
  expect(
    (await post("/api/v1/scenarios/future/restore", { archiveRef: ARCHIVE, expectedCommit: head }))
      .statusCode,
  ).toBe(201);
  const second = await post("/api/v1/scenarios/future/archive");
  expect(second.statusCode, second.body).toBe(200);
  expect(second.json().archiveRef).toBe(`${ARCHIVE}.2`);
  const result = await get("/api/v1/scenarios/archived");
  expect(result.statusCode, result.body).toBe(200);
  expect(
    result.json().archives.map((value: { commit: string; generation: number }) => ({
      commit: value.commit,
      generation: value.generation,
    })),
  ).toEqual([
    { commit: head, generation: 1 },
    { commit: head, generation: 2 },
  ]);
  expect(
    result
      .json()
      .archives.every((value: { archivedAt: string | null }) => value.archivedAt !== null),
  ).toBe(true);
  const refs = await workspace.listRefHeads(["refs/archive/scenario/"]);
  expect(refs[0]?.tag).not.toBe(refs[1]?.tag);
  const events = await server.db.select().from(auditEvents).orderBy(auditEvents.id);
  expect(
    events.map((event) => ({
      type: event.type,
      origin: event.origin,
      ref: event.ref,
      actor: event.actorId,
      old: event.oldCommit,
      next: event.newCommit,
    })),
  ).toEqual([
    {
      type: "ref-update",
      origin: "ref",
      ref: "scenario/future",
      actor: userId,
      old: head,
      next: null,
    },
    {
      type: "ref-update",
      origin: "ref",
      ref: "scenario/future",
      actor: userId,
      old: null,
      next: head,
    },
    {
      type: "ref-update",
      origin: "ref",
      ref: "scenario/future",
      actor: userId,
      old: head,
      next: null,
    },
  ]);
  expect(server.app.models.cacheStats.compiles).toBe(0);
});

test("an occupied original name refuses restore even at the same head, without touching refs or audit", async () => {
  const { server, workspace, post, head } = await fixture();
  await workspace.createRef(ARCHIVE, head);
  const before = await workspace.listAllRefs();
  const response = await post("/api/v1/scenarios/future/restore", {
    archiveRef: ARCHIVE,
    expectedCommit: head,
  });
  expect(response.statusCode, response.body).toBe(409);
  expect(response.json()).toMatchObject({ code: "conflict", details: { ref: "scenario/future" } });
  expect(await workspace.listAllRefs()).toEqual(before);
  expect(await server.db.select().from(auditEvents)).toEqual([]);
});

test("concurrent HTTP restores create one branch and one audit event, retaining the source", async () => {
  const { server, workspace, post, head } = await fixture();
  await workspace.createRef("refs/archive/scenario/legacy", head);
  const body = { archiveRef: "refs/archive/scenario/legacy", expectedCommit: head };
  const responses = await Promise.all([
    post("/api/v1/scenarios/legacy/restore", body),
    post("/api/v1/scenarios/legacy/restore", body),
  ]);
  expect(responses.map((value) => value.statusCode).sort()).toEqual([201, 409]);
  expect(responses.find((value) => value.statusCode === 409)?.json()).toMatchObject({
    code: "conflict",
  });
  expect(await workspace.resolve("scenario/legacy")).toBe(head);
  expect(await workspace.resolve(body.archiveRef)).toBe(head);
  const events = await server.db.select().from(auditEvents);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    type: "ref-update",
    origin: "ref",
    ref: "scenario/legacy",
    oldCommit: null,
    newCommit: head,
  });
});

test("stale archive content and a mismatching archive/name are refused without side effects", async () => {
  const { server, workspace, post, head } = await fixture();
  await workspace.createRef("refs/archive/scenario/legacy", head);
  const before = await workspace.listAllRefs();
  const stale = await post("/api/v1/scenarios/legacy/restore", {
    archiveRef: "refs/archive/scenario/legacy",
    expectedCommit: "f".repeat(40),
  });
  expect(stale.statusCode, stale.body).toBe(409);
  expect(stale.json()).toMatchObject({ code: "ref_changed" });
  const mismatch = await post("/api/v1/scenarios/other/restore", {
    archiveRef: "refs/archive/scenario/legacy",
    expectedCommit: head,
  });
  expect(mismatch.statusCode, mismatch.body).toBe(400);
  expect(await workspace.listAllRefs()).toEqual(before);
  expect(await server.db.select().from(auditEvents)).toEqual([]);
});

for (const roles of [
  [{ role: "viewer" as const }],
  [{ role: "keyuser" as const, department: "vertrieb" }],
  [],
]) {
  test(`archive metadata and restore deny ${roles[0]?.role ?? "roleless"} users before mutation`, async () => {
    const { server, workspace, head } = await fixture();
    await workspace.createRef("refs/archive/scenario/legacy", head);
    const { cookie } = await sessionFor(server, roles);
    const before = await workspace.listAllRefs();
    for (const request of [
      { method: "GET" as const, url: "/api/v1/scenarios/archived" },
      {
        method: "POST" as const,
        url: "/api/v1/scenarios/legacy/restore",
        payload: { archiveRef: "refs/archive/scenario/legacy", expectedCommit: head },
      },
    ]) {
      const response = await server.app.inject({ ...request, headers: { cookie } });
      expect(response.statusCode, response.body).toBe(403);
    }
    expect(await workspace.listAllRefs()).toEqual(before);
    expect(await server.db.select().from(auditEvents)).toEqual([]);
  });
}

test("an admin reads the private index, while an Expert read-only token cannot restore", async () => {
  const { server, workspace, head, userId } = await fixture();
  await workspace.createRef("refs/archive/scenario/legacy", head);
  const admin = await sessionFor(server, [{ role: "admin" }]);
  expect(
    (
      await server.app.inject({
        method: "GET",
        url: "/api/v1/scenarios/archived",
        headers: { cookie: admin.cookie },
      })
    ).statusCode,
  ).toBe(200);
  const { token } = await createApiToken(server.db, {
    userId,
    name: "Archive read",
    expiresInDays: 1,
    scopes: ["read"],
  });
  const headers = { authorization: `Bearer ${token}` };
  expect(
    (await server.app.inject({ method: "GET", url: "/api/v1/scenarios/archived", headers }))
      .statusCode,
  ).toBe(200);
  const refused = await server.app.inject({
    method: "POST",
    url: "/api/v1/scenarios/legacy/restore",
    headers,
    payload: { archiveRef: "refs/archive/scenario/legacy", expectedCommit: head },
  });
  expect(refused.statusCode, refused.body).toBe(403);
  expect(await workspace.resolve("scenario/legacy")).toBeNull();
  expect(await server.db.select().from(auditEvents)).toEqual([]);
});

test("the existing post-ref audit failure policy does not erase durable archive metadata or a successful restore", async () => {
  const seen: AuditEvent[] = [];
  const { workspace, post, get, head } = await fixture({
    deps: {
      recordAudit: async (event) => {
        seen.push(event);
        throw new Error("Audit unavailable");
      },
    },
  });
  const archived = await post("/api/v1/scenarios/future/archive");
  expect(archived.statusCode, archived.body).toBe(200);
  const listed = await get("/api/v1/scenarios/archived");
  expect(listed.json().archives[0].archivedAt).not.toBeNull();
  const restored = await post("/api/v1/scenarios/future/restore", {
    archiveRef: ARCHIVE,
    expectedCommit: head,
  });
  expect(restored.statusCode, restored.body).toBe(201);
  expect(await workspace.resolve("scenario/future")).toBe(head);
  expect(await workspace.resolve(ARCHIVE)).toBe(head);
  expect(seen.map((event) => event.type)).toEqual(["ref-update", "ref-update"]);
});

for (const missingMain of [false, true]) {
  test(`restore refuses ${missingMain ? "a missing main" : "unrelated history"} without changing refs or audit`, async () => {
    const { server, repoPath, workspace, post, head } = await fixture(
      {},
      missingMain ? noMain : seeded,
    );
    const foreign = missingMain
      ? head
      : await writeCommit(repoPath, {
          ref: "scenario/foreign",
          parent: null,
          files: { "catalog/foreign.c4v": "// unrelated root\n" },
        });
    const archiveRef = "refs/archive/scenario/foreign";
    await workspace.createRef(archiveRef, foreign);
    await workspace.deleteBranch("scenario/foreign", foreign);
    const before = await workspace.listAllRefs();
    const response = await post("/api/v1/scenarios/foreign/restore", {
      archiveRef,
      expectedCommit: foreign,
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: "unrelated_histories" });
    expect(await workspace.listAllRefs()).toEqual(before);
    expect(await server.db.select().from(auditEvents)).toEqual([]);
    expect(server.app.models.cacheStats.compiles).toBe(0);
  });
}
