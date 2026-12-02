import {
  ArchivedScenario,
  RefInfo,
  RefsResponse,
  ScenarioBusyDetails,
} from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import type { GrantSource } from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { type Grant, principalFromAuth, type Transport } from "../src/auth/permissions.ts";
import { auditEvents } from "../src/db/schema.ts";
import type { ApiProblem } from "../src/errors.ts";
import type { KeyWait } from "../src/proposals/keyed-lock.ts";
import { GIT_REPOSITORY_PATH } from "../src/routes/git.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import {
  ARCHIVE_RETRY_AFTER_SECONDS,
  archiveScenario,
  createScenario,
} from "../src/write/scenarios.ts";
import {
  refsOf,
  type SeededRepository,
  seedProposals,
  useSeededRepository,
  writeCommit,
} from "./git-seed.ts";
import {
  sessionFor,
  type TestServer,
  type TestServerOptions,
  userWith,
  useTestServer,
} from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// `POST /api/v1/scenarios` on real git: an Expert or admin starts `scenario/<name>`
// from main, a scenario or a snapshot; the base must share history with main; each creation is
// one audit row with the origin `ref`. Creating a ref compiles nothing.

const FILES = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
};

/**
 * `main` (two commits: the snapshot `snapshot/ist-2026` and the scenario `scenario/erp-2027` on the
 * first), and an unrelated root commit as `scenario/fremd` and `snapshot/fremd`.
 */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: FILES },
    { ref: "scenario/erp-2027", at: 0 },
    { tag: "snapshot/ist-2026", at: 0 },
    {
      ref: "main",
      parent: 0,
      files: { "catalog/plm.c4v": 'system plm "PLM" {\n  category plm\n}\n' },
    },
    { ref: "scenario/fremd", parent: null, files: FILES },
    { tag: "snapshot/fremd", at: 4 },
  ],
  { answerRepeats: true, followRefs: true },
);
/** No `main`: only a scenario on a root commit of its own. */
const withoutMain = useSeededRepository(
  [{ ref: "scenario/ohne-main", parent: null, files: FILES }],
  { answerRepeats: true, followRefs: true },
);

const startServer = useTestServer({ warm: true });
const ARCHIVE_TAGGER = {
  name: "Archive test",
  email: "archive@example.invalid",
  date: new Date("2026-11-15T12:00:00Z"),
};

async function serverOn(
  seed: () => SeededRepository,
  options: TestServerOptions = {},
): Promise<{
  server: TestServer;
  repoPath: string;
  workspace: GitWorkspace;
  commits: readonly string[];
}> {
  const { repoPath, workspace } = await seed().copy();
  const server = await startServer({
    ...options,
    config: { ...options.config, repoPath },
    deps: { ...options.deps, workspace },
  });
  return { server, repoPath, workspace, commits: seed().commits };
}

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function create(
  app: FastifyInstance,
  headers: Record<string, string>,
  body: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/scenarios",
    headers,
    payload: body,
  });
  return { status: response.statusCode, body: response.json() };
}

async function tokenFor(
  server: TestServer,
  userId: string,
  scopes: readonly ("read" | "propose" | "commit")[],
): Promise<{ authorization: string; tokenId: string }> {
  const { token, info } = await createApiToken(server.db, {
    userId,
    name: "scenarios",
    expiresInDays: 1,
    scopes,
  });
  return { authorization: `Bearer ${token}`, tokenId: info.id };
}

/** Raw refs now point at an annotation; assert both that object and its peeled original commit. */
async function archiveObject(
  workspace: GitWorkspace,
  ref: string,
  commit: string,
): Promise<string> {
  const found = (await workspace.listRefHeads(["refs/archive/scenario/"])).find(
    (entry) => entry.ref === ref,
  );
  expect(found).toMatchObject({ ref, commit });
  if (found?.tag === undefined || found.tag === null)
    throw new Error(`Expected archive annotation ${ref}`);
  return found.tag;
}

async function refEvents(server: TestServer) {
  return server.db
    .select({
      origin: auditEvents.origin,
      ref: auditEvents.ref,
      oldCommit: auditEvents.oldCommit,
      newCommit: auditEvents.newCommit,
      actorId: auditEvents.actorId,
      tokenId: auditEvents.tokenId,
      transport: auditEvents.transport,
      details: auditEvents.details,
    })
    .from(auditEvents)
    .where(eq(auditEvents.type, "ref-update"))
    .orderBy(auditEvents.id);
}

describe("createScenario", () => {
  test("an Expert creates one from main (session) and one from a snapshot (commit token); both are listed and audited", async () => {
    const { server, commits } = await serverOn(seeded);
    const [first, , , head] = commits;
    const expert = await sessionFor(server, [{ role: "expert" }]);

    const fromMain = await create(
      server.app,
      { cookie: expert.cookie },
      {
        name: "soll-2027",
        from: "main",
      },
    );
    expect(fromMain.status).toBe(201);
    expect(RefInfo.parse(fromMain.body)).toMatchObject({
      name: "scenario/soll-2027",
      kind: "scenario",
      commit: head,
    });

    const token = await tokenFor(server, expert.userId, ["read", "commit"]);
    const fromSnapshot = await create(
      server.app,
      { authorization: token.authorization },
      {
        name: "aus-snapshot",
        from: "snapshot/ist-2026",
      },
    );
    expect(fromSnapshot.status).toBe(201);
    // The snapshot's tagged commit, not the tag object and not main's head.
    expect(RefInfo.parse(fromSnapshot.body)).toMatchObject({
      name: "scenario/aus-snapshot",
      commit: first,
    });

    const listed = await server.app.inject({
      method: "GET",
      url: "/api/v1/refs",
      headers: { cookie: expert.cookie },
    });
    const { refs } = RefsResponse.parse(listed.json());
    expect(refs).toContainEqual(fromMain.body);
    expect(refs).toContainEqual(fromSnapshot.body);
    expect(refs.filter((ref) => ref.kind === "scenario").map((ref) => ref.name)).toEqual([
      "scenario/aus-snapshot",
      "scenario/erp-2027",
      "scenario/fremd",
      "scenario/soll-2027",
    ]);

    // One row each, origin `ref`, set by the server: created (`old` null), no paths.
    expect(await refEvents(server)).toEqual([
      {
        origin: "ref",
        ref: "scenario/soll-2027",
        oldCommit: null,
        newCommit: head,
        actorId: expert.userId,
        tokenId: null,
        transport: "rest",
        details: { paths: [], pathCount: 0 },
      },
      {
        origin: "ref",
        ref: "scenario/aus-snapshot",
        oldCommit: null,
        newCommit: first,
        actorId: expert.userId,
        tokenId: token.tokenId,
        transport: "rest",
        details: { paths: [], pathCount: 0 },
      },
    ]);
  });

  test("KeyUsers, viewers, an interview grant, a token without commit, MCP and the interview get 403; nothing is created", async () => {
    const invitation: Grant = {
      actions: ["read", "propose"],
      department: "vertrieb",
      transport: "interview",
    };
    const invited = new Set<string>();
    const grants: GrantSource = async (userId) => (invited.has(userId) ? [invitation] : []);
    const { server, repoPath } = await serverOn(seeded, { deps: { grants } });
    const before = await refsOf(repoPath);
    const body = { name: "verboten", from: "main" };

    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const invitee = await sessionFor(server, []);
    invited.add(invitee.userId);
    invited.add(keyuser.userId);
    for (const [who, cookie] of [
      ["keyuser", keyuser.cookie],
      ["viewer", viewer.cookie],
      ["interview grant", invitee.cookie],
    ] as const) {
      const answer = await create(server.app, { cookie }, body);
      expect([answer.status, answer.body.code], who).toEqual([403, "forbidden"]);
    }

    // ADR-0024: an Expert's [read, propose] token never creates a ref.
    const expertId = await userWith(server, [{ role: "expert" }]);
    const proposeOnly = await tokenFor(server, expertId, ["read", "propose"]);
    const scoped = await create(server.app, { authorization: proposeOnly.authorization }, body);
    expect([scoped.status, scoped.body.code, scoped.body.details]).toEqual([
      403,
      "forbidden",
      { scope: "commit" },
    ]);

    // MCP and the interview never create refs (ADR-0013): the same service refuses an Expert's
    // principal built for either transport, before anything is read.
    for (const transport of ["mcp", "interview"] satisfies Transport[]) {
      const principal = principalFromAuth(
        { userId: expertId, role: "expert", departments: [] },
        transport,
      );
      await expect(
        createScenario(
          {
            models: server.app.models,
            workspace: () => Promise.reject(new Error("read the repository")),
            recordAudit: () => Promise.reject(new Error("recorded an event")),
          },
          { principal, transport, name: "verboten", from: "main" },
          server.app.log,
        ),
        transport,
      ).rejects.toMatchObject({ code: "forbidden", details: { reason: "transport" } });
    }

    expect(await refsOf(repoPath)).toEqual(before);
    expect(await refEvents(server)).toEqual([]);
  });

  test("an existing name is 409, a missing source 404, a base without history on main 422", async () => {
    const { server, repoPath } = await serverOn(seeded);
    const before = await refsOf(repoPath);
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const headers = { cookie: admin.cookie };

    const existing = await create(server.app, headers, { name: "erp-2027", from: "main" });
    expect([existing.status, existing.body.code]).toEqual([409, "conflict"]);
    expect(existing.body.details).toEqual({ ref: "scenario/erp-2027" });

    const missing = await create(server.app, headers, {
      name: "neu",
      from: "snapshot/gibt-es-nicht",
    });
    expect([missing.status, missing.body.code]).toEqual([404, "ref_not_found"]);

    for (const from of ["scenario/fremd", "snapshot/fremd"]) {
      const unrelated = await create(server.app, headers, { name: "neu", from });
      expect([unrelated.status, unrelated.body.code], from).toEqual([422, "unrelated_histories"]);
    }

    // The contract refuses other names and sources before anything is read.
    for (const body of [
      { name: "Soll 2027", from: "main" },
      { name: "neu", from: "proposal/1" },
      { name: "neu", from: before.get("refs/heads/main") },
      { name: "neu", from: "main", origin: "ref" },
    ]) {
      const refused = await create(server.app, headers, body);
      expect([refused.status, refused.body.code], JSON.stringify(body)).toEqual([
        400,
        "bad_request",
      ]);
    }

    expect(await refsOf(repoPath)).toEqual(before);
    expect(await refEvents(server)).toEqual([]);
  });

  test("without a main, no base shares its history", async () => {
    const { server, repoPath } = await serverOn(withoutMain);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const headers = { cookie: expert.cookie };

    const fromScenario = await create(server.app, headers, {
      name: "neu",
      from: "scenario/ohne-main",
    });
    expect([fromScenario.status, fromScenario.body.code]).toEqual([422, "unrelated_histories"]);
    const fromMain = await create(server.app, headers, { name: "neu", from: "main" });
    expect([fromMain.status, fromMain.body.code]).toEqual([404, "ref_not_found"]);
    expect([...(await refsOf(repoPath)).keys()]).toEqual(["refs/heads/scenario/ohne-main"]);
  });
});

// `POST /api/v1/scenarios/:slug/archive` on real git: the head moves to
// `refs/archive/scenario/<slug>` and the branch is deleted in one compare-and-swap step; refused
// while an open proposal targets the scenario; one audit row with the origin `ref`.

/**
 * `main` (two commits), `scenario/erp-2027` one commit ahead of it, `scenario/zielbild` on main's
 * head; `scenario/alt`, archived before at another commit, and `scenario/wieder`, archived
 * before at its head (re-created where it was archived).
 */
const archiveSeed = useSeededRepository(
  [
    { ref: "main", parent: null, files: FILES },
    {
      ref: "main",
      parent: 0,
      files: { "catalog/plm.c4v": 'system plm "PLM" {\n  category plm\n}\n' },
    },
    {
      ref: "scenario/erp-2027",
      parent: 1,
      files: { "catalog/mes.c4v": 'system mes "MES" {\n  category mes\n}\n' },
    },
    { ref: "scenario/zielbild", at: 1 },
    { ref: "refs/archive/scenario/alt", at: 0 },
    { ref: "scenario/alt", at: 1 },
    { ref: "scenario/wieder", at: 0 },
    { ref: "refs/archive/scenario/wieder", at: 0 },
  ],
  { answerRepeats: true, followRefs: true },
);

async function archive(
  app: FastifyInstance,
  headers: Record<string, string>,
  slug: string,
): Promise<Answer> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/scenarios/${slug}/archive`,
    headers,
  });
  return { status: response.statusCode, body: response.json() };
}

/** The ref advertisement a clone or fetch gets first (protocol v0), with an Expert's read token. */
async function advertisedRefs(server: TestServer): Promise<string> {
  const expertId = await userWith(server, [{ role: "expert" }]);
  const { authorization } = await tokenFor(server, expertId, ["read"]);
  const token = authorization.slice("Bearer ".length);
  const response = await server.app.inject({
    method: "GET",
    url: `${GIT_REPOSITORY_PATH}/info/refs?service=git-upload-pack`,
    headers: { authorization: `Basic ${Buffer.from(`git:${token}`).toString("base64")}` },
  });
  expect(response.statusCode).toBe(200);
  return response.body;
}

describe("archiveScenario", () => {
  test("an Expert archives a scenario: its head moves to refs/archive/scenario/<slug>; neither the ref list nor a clone shows it; one audit row", async () => {
    const { server, repoPath, workspace, commits } = await serverOn(archiveSeed);
    const [mainFirst, mainHead, scenarioHead] = commits as [string, string, string];
    const expert = await sessionFor(server, [{ role: "expert" }]);
    // Proposals that hold no archive back: an open one on main, a withdrawn one on the scenario.
    await seedProposals(server, [
      { number: 1, base: mainHead, files: {}, createdBy: expert.userId },
      {
        number: 2,
        base: scenarioHead,
        target: "scenario/erp-2027",
        files: {},
        createdBy: expert.userId,
        closed: { status: "withdrawn" },
      },
    ]);
    const token = await tokenFor(server, expert.userId, ["read", "commit"]);

    const archived = await archive(server.app, { authorization: token.authorization }, "erp-2027");
    expect(archived.status).toBe(200);
    expect(ArchivedScenario.parse(archived.body)).toEqual({
      name: "scenario/erp-2027",
      archiveRef: "refs/archive/scenario/erp-2027",
      commit: scenarioHead,
    });

    const refs = await refsOf(repoPath);
    expect(refs.get("refs/archive/scenario/erp-2027")).toBe(
      await archiveObject(workspace, "refs/archive/scenario/erp-2027", scenarioHead),
    );
    expect(refs.has("refs/heads/scenario/erp-2027")).toBe(false);
    expect(refs.get("refs/archive/scenario/alt")).toBe(mainFirst);

    const listed = await server.app.inject({
      method: "GET",
      url: "/api/v1/refs",
      headers: { cookie: expert.cookie },
    });
    const names = RefsResponse.parse(listed.json()).refs.map((ref) => ref.name);
    expect(names).not.toContain("scenario/erp-2027");
    expect(names).toContain("scenario/zielbild");

    const advertised = await advertisedRefs(server);
    expect(advertised).toContain("refs/heads/scenario/zielbild");
    expect(advertised).not.toContain("erp-2027");
    expect(advertised).not.toContain("refs/archive");

    // Deleted (`new` null), origin `ref`, the token named, no paths.
    expect(await refEvents(server)).toEqual([
      {
        origin: "ref",
        ref: "scenario/erp-2027",
        oldCommit: scenarioHead,
        newCommit: null,
        actorId: expert.userId,
        tokenId: token.tokenId,
        transport: "rest",
        details: { paths: [], pathCount: 0 },
      },
    ]);

    // Archived once: a second archive finds no scenario.
    const again = await archive(server.app, { cookie: expert.cookie }, "erp-2027");
    expect([again.status, again.body.code]).toEqual([404, "ref_not_found"]);
  });

  test("an open proposal that targets the scenario refuses the archive (409 proposal_open); nothing moves", async () => {
    const { server, repoPath, commits } = await serverOn(archiveSeed);
    const scenarioHead = commits[2] as string;
    const admin = await sessionFor(server, [{ role: "admin" }]);
    await seedProposals(
      server,
      [7, 3].map((number) => ({
        number,
        base: scenarioHead,
        target: "scenario/erp-2027",
        files: { [`departments/vertrieb/p${number}.c4v`]: "" },
        createdBy: admin.userId,
      })),
    );
    const before = await refsOf(repoPath);

    const refused = await archive(server.app, { cookie: admin.cookie }, "erp-2027");
    expect([refused.status, refused.body.code, refused.body.details]).toEqual([
      409,
      "proposal_open",
      { ref: "scenario/erp-2027", proposals: [3, 7] },
    ]);
    expect(await refsOf(repoPath)).toEqual(before);
    expect(await refEvents(server)).toEqual([]);
  });

  test("KeyUsers, viewers, a token without commit, MCP and the interview get 403; an unknown scenario 404, a bad slug 400", async () => {
    const { server, repoPath } = await serverOn(archiveSeed);
    const before = await refsOf(repoPath);

    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    for (const [who, cookie] of [
      ["keyuser", keyuser.cookie],
      ["viewer", viewer.cookie],
    ] as const) {
      const answer = await archive(server.app, { cookie }, "erp-2027");
      expect([answer.status, answer.body.code], who).toEqual([403, "forbidden"]);
    }
    const expertId = await userWith(server, [{ role: "expert" }]);
    const proposeOnly = await tokenFor(server, expertId, ["read", "propose"]);
    const scoped = await archive(
      server.app,
      { authorization: proposeOnly.authorization },
      "erp-2027",
    );
    expect([scoped.status, scoped.body.code, scoped.body.details]).toEqual([
      403,
      "forbidden",
      { scope: "commit" },
    ]);

    // MCP and the interview manage no refs (ADR-0013): refused before anything is read.
    for (const transport of ["mcp", "interview"] satisfies Transport[]) {
      const principal = principalFromAuth(
        { userId: expertId, role: "expert", departments: [] },
        transport,
      );
      await expect(
        archiveScenario(
          {
            models: { resolve: () => Promise.reject(new Error("resolved a ref")) },
            workspace: () => Promise.reject(new Error("read the repository")),
            recordAudit: () => Promise.reject(new Error("recorded an event")),
            openProposalsTargeting: () => Promise.reject(new Error("read the proposals")),
            holdTarget: () => Promise.reject(new Error("held the target")),
          },
          { principal, transport, slug: "erp-2027", tagger: ARCHIVE_TAGGER },
          server.app.log,
        ),
        transport,
      ).rejects.toMatchObject({ code: "forbidden", details: { reason: "transport" } });
    }

    const expert = await sessionFor(server, [{ role: "expert" }]);
    const missing = await archive(server.app, { cookie: expert.cookie }, "gibt-es-nicht");
    expect([missing.status, missing.body.code]).toEqual([404, "ref_not_found"]);
    for (const slug of ["ERP-2027", "erp_2027", "scenario%2Ferp-2027"]) {
      const bad = await archive(server.app, { cookie: expert.cookie }, slug);
      expect([bad.status, bad.body.code], slug).toEqual([400, "bad_request"]);
    }

    expect(await refsOf(repoPath)).toEqual(before);
    expect(await refEvents(server)).toEqual([]);
  });

  test("a head that moves while the scenario is archived fails the compare-and-swap: 409 ref_changed, nothing archived, no audit row", async () => {
    const { server, repoPath, workspace, commits } = await serverOn(archiveSeed);
    const scenarioHead = commits[2] as string;
    const expertId = await userWith(server, [{ role: "expert" }]);
    let moved: string | undefined;
    // A commit lands on the scenario between the read of its head and the archive.
    const racing = new Proxy(workspace, {
      get(target, property) {
        if (property === "archiveBranch") {
          return async (...args: Parameters<GitWorkspace["archiveBranch"]>) => {
            moved = await writeCommit(repoPath, {
              ref: "scenario/erp-2027",
              parent: scenarioHead,
              files: { "catalog/crm.c4v": 'system crm "CRM" {\n  category crm\n}\n' },
            });
            return target.archiveBranch(...args);
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const events: AuditEvent[] = [];

    await expect(
      archiveScenario(
        {
          models: server.app.models,
          workspace: async () => racing,
          recordAudit: async (event) => {
            events.push(event);
          },
          openProposalsTargeting: async () => [],
          holdTarget: (_ref, task) => task(),
        },
        {
          principal: principalFromAuth(
            { userId: expertId, role: "expert", departments: [] },
            "rest",
          ),
          transport: "rest",
          slug: "erp-2027",
          tagger: ARCHIVE_TAGGER,
        },
        server.app.log,
      ),
    ).rejects.toMatchObject({
      code: "ref_changed",
      details: { expected: scenarioHead, actual: expect.stringMatching(/^[0-9a-f]{40}$/) },
    });
    const refs = await refsOf(repoPath);
    expect(refs.get("refs/heads/scenario/erp-2027")).toBe(moved);
    expect(refs.has("refs/archive/scenario/erp-2027")).toBe(false);
    expect(events).toEqual([]);
  });

  test("a push holding the scenario's key past the archive's wait: 409 ref_busy with a retry hint, nothing archived; after it the archive runs", async () => {
    const { server, repoPath, workspace, commits } = await serverOn(archiveSeed);
    const scenarioHead = commits[2] as string;
    const expertId = await userWith(server, [{ role: "expert" }]);
    const before = await refsOf(repoPath);
    const events: AuditEvent[] = [];
    let archives = 0;
    const deps = {
      models: server.app.models,
      workspace: async () => {
        archives += 1;
        return workspace;
      },
      recordAudit: async (event: AuditEvent) => {
        events.push(event);
      },
      openProposalsTargeting: async () => [],
      holdTarget: <T>(ref: string, task: () => Promise<T>, wait?: KeyWait) =>
        server.app.proposals.holdTarget(ref, task, wait),
      archiveWaitMs: 50,
    };
    const input = {
      principal: principalFromAuth({ userId: expertId, role: "expert", departments: [] }, "rest"),
      transport: "rest" as const,
      slug: "erp-2027",
      tagger: ARCHIVE_TAGGER,
    };
    // A push registering proposals for the scenario holds its key, as from `pre-receive` on, and
    // stalls well past the archive's wait.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const push = server.app.proposals.holdTarget("scenario/erp-2027", () => held);

    const busy: unknown = await archiveScenario(deps, input, server.app.log).catch((e) => e);
    expect(busy).toMatchObject({
      code: "ref_busy",
      statusCode: 409,
      message: "Another write, such as a git push, still holds scenario/erp-2027; retry shortly",
    });
    expect(ScenarioBusyDetails.parse((busy as ApiProblem).details)).toEqual({
      ref: "scenario/erp-2027",
      retryAfterSeconds: ARCHIVE_RETRY_AFTER_SECONDS,
    });
    expect(await refsOf(repoPath)).toEqual(before);
    expect(events).toEqual([]);

    // The archive that gave up never runs, also once the push is done; a retry archives.
    release();
    await push;
    expect(archives).toBe(0);
    expect(await archiveScenario(deps, input, server.app.log)).toEqual({
      name: "scenario/erp-2027",
      archiveRef: "refs/archive/scenario/erp-2027",
      commit: scenarioHead,
    });
    expect(archives).toBe(1);
    expect(events).toHaveLength(1);
  });

  test("a slug archived before takes the next generation: archive, re-create and archive again succeed", async () => {
    const { server, repoPath, workspace, commits } = await serverOn(archiveSeed);
    const [mainFirst, mainHead, scenarioHead] = commits as [string, string, string];
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const headers = { cookie: expert.cookie };

    // `alt` was archived at main's first commit, re-created and moved: its second archive.
    const second = await archive(server.app, headers, "alt");
    expect([second.status, second.body]).toEqual([
      200,
      { name: "scenario/alt", archiveRef: "refs/archive/scenario/alt.2", commit: mainHead },
    ]);
    // Re-created once more, from another commit, and archived a third time.
    const recreated = await create(server.app, headers, {
      name: "alt",
      from: "scenario/erp-2027",
    });
    expect(recreated.status).toBe(201);
    const third = await archive(server.app, headers, "alt");
    expect([third.status, third.body]).toEqual([
      200,
      { name: "scenario/alt", archiveRef: "refs/archive/scenario/alt.3", commit: scenarioHead },
    ]);
    // Re-created at the very commit it was archived at: a new generation as well.
    const again = await archive(server.app, headers, "wieder");
    expect([again.status, again.body]).toEqual([
      200,
      { name: "scenario/wieder", archiveRef: "refs/archive/scenario/wieder.2", commit: mainFirst },
    ]);

    // Every earlier archive keeps its head; the branches are gone.
    const refs = await refsOf(repoPath);
    expect(
      [...refs].filter(([name]) => /^refs\/(archive|heads)\/scenario\/(alt|wieder)/.test(name)),
    ).toEqual([
      ["refs/archive/scenario/alt", mainFirst],
      [
        "refs/archive/scenario/alt.2",
        await archiveObject(workspace, "refs/archive/scenario/alt.2", mainHead),
      ],
      [
        "refs/archive/scenario/alt.3",
        await archiveObject(workspace, "refs/archive/scenario/alt.3", scenarioHead),
      ],
      ["refs/archive/scenario/wieder", mainFirst],
      [
        "refs/archive/scenario/wieder.2",
        await archiveObject(workspace, "refs/archive/scenario/wieder.2", mainFirst),
      ],
    ]);
    expect(await refEvents(server)).toMatchObject([
      { origin: "ref", ref: "scenario/alt", oldCommit: mainHead, newCommit: null },
      { origin: "ref", ref: "scenario/alt", oldCommit: null, newCommit: scenarioHead },
      { origin: "ref", ref: "scenario/alt", oldCommit: scenarioHead, newCommit: null },
      { origin: "ref", ref: "scenario/wieder", oldCommit: mainFirst, newCommit: null },
    ]);
  });

  /**
   * `archiveScenario` on a copy of the archive seed whose workspace finds the archive name of the
   * next `archiveBranch` taken by `taken` (`take`), once: another archive written between the
   * listing and the write.
   */
  async function racingArchive(annotated = false) {
    const { server, repoPath, workspace, commits } = await serverOn(archiveSeed);
    const expertId = await userWith(server, [{ role: "expert" }]);
    /** The commit the next `archiveBranch` finds its archive name taken by, once. */
    let takenBy: string | null = null;
    const racing = new Proxy(workspace, {
      get(target, property) {
        if (property === "archiveBranch") {
          return async (...args: Parameters<GitWorkspace["archiveBranch"]>) => {
            if (takenBy !== null) {
              if (annotated) {
                await target.createBranch("scenario/archive-racer", takenBy);
                const occupied = await target.archiveBranch(
                  "scenario/archive-racer",
                  args[1],
                  takenBy,
                  {
                    tagger: ARCHIVE_TAGGER,
                    message: "Racing annotation\n",
                  },
                );
                expect(occupied.status).toBe("archived");
              } else await target.createRef(args[1], takenBy);
              takenBy = null;
            }
            return target.archiveBranch(...args);
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const events: AuditEvent[] = [];
    const deps = {
      models: server.app.models,
      workspace: async () => racing,
      recordAudit: async (event: AuditEvent) => {
        events.push(event);
      },
      openProposalsTargeting: async () => [],
      holdTarget: <T>(_ref: string, task: () => Promise<T>) => task(),
    };
    const principal = principalFromAuth(
      { userId: expertId, role: "expert", departments: [] },
      "rest",
    );
    return {
      repoPath,
      workspace,
      events,
      commits: commits as [string, string, string],
      take: (commit: string) => {
        takenBy = commit;
      },
      archiveOf: (slug: string) =>
        archiveScenario(
          deps,
          { principal, transport: "rest", slug, tagger: ARCHIVE_TAGGER },
          server.app.log,
        ),
    };
  }

  // Two tests of the race: another commit under the name, and the head itself.
  test("an archive name taken between the listing and the write by another commit: 409 conflict, and a retry takes the next generation", async () => {
    const { repoPath, workspace, commits, take, archiveOf } = await racingArchive();
    const [mainFirst, , scenarioHead] = commits;
    take(mainFirst);
    await expect(archiveOf("erp-2027")).rejects.toMatchObject({
      code: "conflict",
      details: { ref: "refs/archive/scenario/erp-2027" },
    });
    let refs = await refsOf(repoPath);
    expect(refs.get("refs/heads/scenario/erp-2027")).toBe(scenarioHead);
    expect(refs.get("refs/archive/scenario/erp-2027")).toBe(mainFirst);
    expect(await archiveOf("erp-2027")).toEqual({
      name: "scenario/erp-2027",
      archiveRef: "refs/archive/scenario/erp-2027.2",
      commit: scenarioHead,
    });
    refs = await refsOf(repoPath);
    expect(refs.has("refs/heads/scenario/erp-2027")).toBe(false);
    expect(refs.get("refs/archive/scenario/erp-2027.2")).toBe(
      await archiveObject(workspace, "refs/archive/scenario/erp-2027.2", scenarioHead),
    );
  });

  test("an annotated archive name taken at the same peeled head refuses safely, then retries at the next generation", async () => {
    const { repoPath, workspace, commits, take, archiveOf, events } = await racingArchive(true);
    const [, head] = commits;
    const archiveRef = "refs/archive/scenario/zielbild";
    take(head);
    await expect(archiveOf("zielbild")).rejects.toMatchObject({
      code: "conflict",
      details: { ref: archiveRef },
    });
    const occupied = (await workspace.listRefHeads(["refs/archive/scenario/"])).find(
      (row) => row.ref === archiveRef,
    );
    expect(occupied).toMatchObject({
      ref: archiveRef,
      commit: head,
      message: "Racing annotation\n",
    });
    expect(occupied?.tag).not.toBeNull();
    expect(occupied?.tag).not.toBe(head);
    expect((await refsOf(repoPath)).get("refs/heads/scenario/zielbild")).toBe(head);
    expect(events).toEqual([]);
    expect(await archiveOf("zielbild")).toEqual({
      name: "scenario/zielbild",
      archiveRef: `${archiveRef}.2`,
      commit: head,
    });
    expect(
      (await workspace.listRefHeads(["refs/archive/scenario/"])).find(
        (row) => row.ref === archiveRef,
      ),
    ).toEqual(occupied);
    expect((await refsOf(repoPath)).has("refs/heads/scenario/zielbild")).toBe(false);
    expect(await archiveObject(workspace, `${archiveRef}.2`, head)).not.toBe(occupied?.tag);
    expect(events).toMatchObject([
      { type: "ref-update", origin: "ref", ref: "scenario/zielbild", old: head, new: null },
    ]);
  });

  test("an archive name taken between the listing and the write by the head itself: the archive is kept", async () => {
    const { repoPath, commits, take, archiveOf } = await racingArchive();
    const [, mainHead] = commits;
    take(mainHead);
    expect(await archiveOf("zielbild")).toEqual({
      name: "scenario/zielbild",
      archiveRef: "refs/archive/scenario/zielbild",
      commit: mainHead,
    });
    const refs = await refsOf(repoPath);
    expect(refs.has("refs/heads/scenario/zielbild")).toBe(false);
    expect(refs.get("refs/archive/scenario/zielbild")).toBe(mainHead);
  });
});
