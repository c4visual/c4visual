import {
  MergeProposalResponse,
  ProposalDetail,
  ProposalReview,
  ProposalSummary,
} from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { branchCreatedAt } from "../src/audit/store.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { principalFromAuth, type Transport } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { auditEvents, proposalEvents, proposals } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { databaseAppCommits, type RecordAppCommit } from "../src/model/app-commits.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import { openProposalsFromScenario } from "../src/proposals/store.ts";
import { withTrailers } from "../src/write/trailers.ts";
import { refsOf, useSeededRepository, writeCommits } from "./git-seed.ts";
import { eventually, sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";
import { awaitedLater } from "./waiting.ts";

// "Als Vorschlag für main" (ADR-0023 update 2026-11-12) on real git: an Expert turns a
// scenario into one proposal for `main`, `proposal/<n>` at the scenario head with the origin
// `scenario`. A copy at that moment: the scenario stays, also after the merge; one open proposal
// per scenario; the review counts a rename the app wrote inside the scenario once; a crash
// between the row and the branch is repaired by the startup reconcile.

const system = (key: string, name: string) => `system ${key} "${name}" {\n  category erp\n}\n`;

const SYSTEMS = "catalog/systems.c4v";

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  [SYSTEMS]: system("erp", "ERP"),
};

/** A pushed commit's trailer is the client's (ADR-0024), whatever its message says. */
const RENAMED_BY_PUSH = withTrailers("ERP heißt SAP (gepusht)", {
  origin: "editor",
  renamedKeys: { "element:erp": "element:sap" },
});

/**
 * main: c0 (ERP), then c4 (+ PLM). From c0 fork `scenario/mes` (+ MES) and `scenario/pushed`,
 * which renames ERP to SAP in a commit the app did not write (no audit row), its message with a
 * renamed-key trailer anyway; `scenario/orphan` shares no history with main.
 */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: FILES },
    {
      ref: "scenario/pushed",
      parent: 0,
      files: { [SYSTEMS]: system("sap", "SAP") },
      message: RENAMED_BY_PUSH,
    },
    { ref: "scenario/orphan", parent: null, files: FILES },
    { ref: "scenario/mes", parent: 0, files: { "catalog/mes.c4v": system("mes", "MES") } },
    { ref: "main", parent: 0, files: { "catalog/plm.c4v": system("plm", "PLM") } },
  ],
  { answerRepeats: true, followRefs: true },
);

/** The seed's commits: main's first (c0), the heads of the scenarios and of `main` (c4). */
function commits(): { c0: string; pushed: string; mes: string; main: string } {
  const [c0, pushed, , mes, main] = seeded().commits as [string, string, string, string, string];
  return { c0, pushed, mes, main };
}

const startServer = useTestServer({ warm: true, compiles: true });

async function serverOn(
  wrap: (workspace: GitWorkspace) => GitWorkspace = (workspace) => workspace,
): Promise<{ server: TestServer; repoPath: string; workspace: GitWorkspace }> {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace: wrap(workspace) } });
  return { server, repoPath, workspace };
}

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function post(
  app: FastifyInstance,
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown> = {},
): Promise<Answer> {
  const response = await app.inject({ method: "POST", url, headers, payload });
  return { status: response.statusCode, body: response.json() };
}

/** A commit no ref points to: the head a request names for a scenario that does not exist. */
const NO_COMMIT = "0".repeat(40);

/** The scenario's head now (`NO_COMMIT` without the scenario): the head the dialog shows. */
async function headOf(app: FastifyInstance, slug: string): Promise<string> {
  return (await app.models.resolve(`scenario/${slug}`)) ?? NO_COMMIT;
}

/** "Vorschlag anlegen": the body, with the scenario's current head unless it names one. */
const propose = async (
  app: FastifyInstance,
  headers: Record<string, string>,
  slug: string,
  body: Record<string, unknown> = { title: `Soll ${slug}` },
) =>
  post(app, `/api/v1/scenarios/${slug}/proposals`, headers, {
    expectedHead: await headOf(app, slug),
    ...body,
  });

/** `GET /api/v1/scenarios/:slug/proposal`: the scenario note's proposal. */
async function noteOf(app: FastifyInstance, headers: Record<string, string>, slug: string) {
  const response = await app.inject({
    method: "GET",
    url: `/api/v1/scenarios/${slug}/proposal`,
    headers,
  });
  return { status: response.statusCode, body: response.json() as Record<string, unknown> };
}

/** `POST /api/v1/scenarios`: `scenario/<name>` from `from`, audited with the origin `ref`. */
async function createScenario(
  app: FastifyInstance,
  headers: Record<string, string>,
  name: string,
  from: string,
): Promise<string> {
  const created = await post(app, "/api/v1/scenarios", headers, { name, from });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return created.body.commit as string;
}

async function reviewOf(app: FastifyInstance, cookie: string, number: number) {
  const response = await app.inject({
    method: "GET",
    url: `/api/v1/proposals/${number}/review`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return ProposalReview.parse(response.json());
}

const keys = (entries: readonly { key: string }[]) => entries.map((entry) => entry.key);

describe("POST /api/v1/scenarios/:slug/proposals", () => {
  test(
    "creates proposal/<n> at the scenario head for main with origin scenario; the merge is one merge commit and the scenario stays",
    async () => {
      const { server, repoPath, workspace } = await serverOn();
      const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
      const headers = { cookie };
      const { c0, mes, main } = commits();
      // The scenario note: no proposal yet.
      expect(await noteOf(server.app, headers, "mes")).toEqual({
        status: 200,
        body: { name: "scenario/mes", proposal: null },
      });

      const created = await propose(server.app, headers, "mes", {
        title: "MES im Werk B",
        description: "Schichtplan ins MES",
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      // main moved on after the fork: the proposal is stale from the start and merges anyway.
      expect(ProposalSummary.parse(created.body)).toMatchObject({
        number: 1,
        ref: "proposal/1",
        title: "MES im Werk B",
        status: "open",
        origin: "scenario",
        target: "main",
        head: mes,
        base: c0,
        stale: true,
        touchesCatalog: true,
        departments: [],
        source: { ref: "scenario/mes", head: mes },
        createdBy: { id: userId },
      });
      const refs = await refsOf(repoPath);
      expect(refs.get("refs/heads/proposal/1")).toBe(mes);
      expect(refs.get("refs/heads/scenario/mes")).toBe(mes);

      // The detail carries the source scenario and its head; the timeline starts at that head.
      const read = await server.app.inject({ method: "GET", url: "/api/v1/proposals/1", headers });
      expect(ProposalDetail.parse(read.json())).toMatchObject({
        description: "Schichtplan ins MES",
        source: { ref: "scenario/mes", head: mes },
        events: [{ type: "created", commit: mes, by: { id: userId } }],
      });
      const [row] = await server.db.select().from(proposals).where(eq(proposals.number, 1));
      expect(row).toMatchObject({
        origin: "scenario",
        originRef: null,
        sourceRef: "scenario/mes",
        sourceHead: mes,
        baseCommit: c0,
        headCommit: mes,
      });
      // One audit event for the branch: origin scenario, no content written.
      const branchEvents = await server.db
        .select({
          origin: auditEvents.origin,
          oldCommit: auditEvents.oldCommit,
          newCommit: auditEvents.newCommit,
          details: auditEvents.details,
          actorId: auditEvents.actorId,
          transport: auditEvents.transport,
        })
        .from(auditEvents)
        .where(eq(auditEvents.ref, "proposal/1"));
      expect(branchEvents).toEqual([
        {
          origin: "scenario",
          oldCommit: null,
          newCommit: mes,
          details: { paths: [], pathCount: 0 },
          actorId: userId,
          transport: "rest",
        },
      ]);

      // The merge: one merge commit on main, first parent main, second the scenario's head.
      const merged = await post(server.app, "/api/v1/proposals/1/merge", headers, {
        expectedHead: mes,
        expectedTargetHead: main,
      });
      expect(merged.status, JSON.stringify(merged.body)).toBe(200);
      const { commit, proposal } = MergeProposalResponse.parse(merged.body);
      expect(proposal).toMatchObject({ status: "merged", source: { ref: "scenario/mes" } });
      expect((await workspace.readCommit(commit))?.parents).toEqual([main, mes]);
      const after = await refsOf(repoPath);
      expect(after.get("refs/heads/main")).toBe(commit);
      expect(after.get("refs/heads/scenario/mes")).toBe(mes);
      expect(after.get("refs/heads/proposal/1")).toBeUndefined();
      expect(after.get(archiveRefOf(1))).toBe(mes);
      expect((await noteOf(server.app, headers, "mes")).body).toEqual({
        name: "scenario/mes",
        proposal: { number: 1, status: "merged" },
      });

      // Right after its merge the scenario has nothing to propose.
      const again = await propose(server.app, headers, "mes");
      expect([again.status, again.body.code, again.body.details]).toEqual([
        422,
        "invalid_changes",
        { reason: "no-changes" },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test("a scenario's proposal skips a number git knows and one whose branch appears meanwhile", async () => {
    let races = 1;
    const { server, repoPath } = await serverOn(
      (workspace) =>
        new Proxy(workspace, {
          get(target, property) {
            if (property === "createBranch" && races > 0) {
              races--;
              return async () => ({
                status: "conflict" as const,
                ref: "refs/heads/proposal/2",
                expected: null,
                actual: commits().main,
              });
            }
            const value: unknown = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        }),
    );
    await writeCommits(repoPath, [{ ref: "refs/archive/proposal/1", at: commits().main }]);
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const created = await propose(server.app, { cookie }, "mes");
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ number: 3, ref: "proposal/3" });
    expect(races).toBe(0);
    expect(await server.db.select({ number: proposals.number }).from(proposals)).toEqual([
      { number: 3 },
    ]);
    const refs = await refsOf(repoPath);
    expect([refs.get("refs/heads/proposal/2"), refs.get("refs/heads/proposal/3")]).toEqual([
      undefined,
      commits().mes,
    ]);
  });

  test("a scenario that moved since the dialog read it gets 409 ref_changed; nothing is created", async () => {
    const { server } = await serverOn();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const { c0, mes } = commits();
    const moved = await propose(server.app, { cookie }, "mes", {
      title: "MES",
      expectedHead: c0,
    });
    expect([moved.status, moved.body.code, moved.body.details]).toEqual([
      409,
      "ref_changed",
      { expected: c0, actual: mes },
    ]);
    expect(await server.db.select().from(proposals)).toEqual([]);
  });

  test("the scenario note reads the scenario's proposal for every role; an invitee 403, no scenario 404", async () => {
    // The seeded scenario/mes has no audited creation event: every proposal with its source ref counts.
    const { server } = await serverOn();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    expect((await propose(server.app, { cookie: expert.cookie }, "mes")).status).toBe(201);
    for (const { cookie } of [
      expert,
      await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]),
      await sessionFor(server, [{ role: "viewer" }]),
    ]) {
      expect(await noteOf(server.app, { cookie }, "mes")).toEqual({
        status: 200,
        body: {
          name: "scenario/mes",
          // "Vorschlag nachziehen": the proposal is at the scenario head.
          proposal: {
            number: 1,
            status: "open",
            follow: { head: commits().mes, scenarioHead: commits().mes, state: "current" },
          },
        },
      });
    }
    const missing = await noteOf(server.app, { cookie: expert.cookie }, "fehlt");
    expect([missing.status, missing.body.code, missing.body.details]).toEqual([
      404,
      "ref_not_found",
      { ref: "scenario/fehlt" },
    ]);
    // An ADR-0017 invitee has no role: the route admits no grants.
    const invitee = await sessionFor(server, []);
    expect((await noteOf(server.app, { cookie: invitee.cookie }, "mes")).status).toBe(403);
  });

  test("the scenario note's proposal is the newest of the current scenario, whatever its status", async () => {
    const { server } = await serverOn();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const headers = { cookie };
    expect((await propose(server.app, headers, "mes")).status).toBe(201);
    // Withdrawn: still the newest; the web shows no note for it.
    const withdrawn = await post(server.app, "/api/v1/proposals/1/withdraw", headers);
    expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200);
    expect((await noteOf(server.app, headers, "mes")).body).toMatchObject({
      proposal: { number: 1, status: "withdrawn" },
    });
    expect((await propose(server.app, headers, "mes")).body).toMatchObject({ number: 2 });
    expect((await noteOf(server.app, headers, "mes")).body).toMatchObject({
      proposal: { number: 2, status: "open" },
    });
  });

  test("a second open proposal from the scenario gets 409 naming it", async () => {
    const { server } = await serverOn();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    expect((await propose(server.app, { cookie }, "mes")).status).toBe(201);
    const second = await propose(server.app, { cookie }, "mes");
    expect([second.status, second.body.code, second.body.details]).toEqual([
      409,
      "proposal_open",
      { source: "scenario/mes", proposal: 1 },
    ]);
    expect(await server.db.select({ number: proposals.number }).from(proposals)).toEqual([
      { number: 1 },
    ]);
  });

  test("nothing to propose 422; a missing scenario 404; one without history with main 422", async () => {
    const { server } = await serverOn();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const headers = { cookie };
    // A scenario just created from main changes nothing against it.
    await createScenario(server.app, headers, "leer", "main");
    const empty = await propose(server.app, headers, "leer");
    expect([empty.status, empty.body.code, empty.body.details]).toEqual([
      422,
      "invalid_changes",
      { reason: "no-changes" },
    ]);
    const missing = await propose(server.app, headers, "fehlt");
    expect([missing.status, missing.body.code, missing.body.details]).toEqual([
      404,
      "ref_not_found",
      { ref: "scenario/fehlt" },
    ]);
    const orphan = await propose(server.app, headers, "orphan");
    expect([orphan.status, orphan.body.code]).toEqual([422, "unrelated_histories"]);
    const untitled = await propose(server.app, headers, "pushed", { title: " " });
    expect([untitled.status, untitled.body.code]).toEqual([400, "bad_request"]);
    expect(await server.db.select().from(proposals)).toEqual([]);
  });

  test("a slug archived and created again is another scenario: the old one's open proposal blocks nothing", async () => {
    const { server } = await serverOn();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const headers = { cookie };
    const { pushed } = commits();
    // #1 targets main, so the archive runs; #1 stays a proposal for main as it is.
    expect((await propose(server.app, headers, "mes")).body).toMatchObject({ number: 1 });
    const archived = await post(server.app, "/api/v1/scenarios/mes/archive", headers);
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    await createScenario(server.app, headers, "mes", "scenario/pushed");
    // The scenario note: #1 belongs to the archived scenario.
    expect((await noteOf(server.app, headers, "mes")).body).toEqual({
      name: "scenario/mes",
      proposal: null,
    });
    const again = await propose(server.app, headers, "mes");
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(again.body).toMatchObject({ number: 2, source: { ref: "scenario/mes", head: pushed } });
    expect((await noteOf(server.app, headers, "mes")).body).toEqual({
      name: "scenario/mes",
      proposal: {
        number: 2,
        status: "open",
        follow: { head: pushed, scenarioHead: pushed, state: "current" },
      },
    });
  });

  test("the proposals of the current scenario: created after the newest creation of its branch", async () => {
    const { server } = await serverOn();
    const userId = await userWith(server, [{ role: "expert" }]);
    const { c0, mes } = commits();
    const at = (iso: string) => new Date(iso);
    const row = (number: number, sourceRef: string, createdAt: string, status = "open") => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: c0,
      headCommit: mes,
      origin: "scenario" as const,
      sourceRef,
      sourceHead: mes,
      createdBy: userId,
      createdAt: at(createdAt),
      status: status as "open" | "withdrawn",
    });
    await server.db
      .insert(proposals)
      .values([
        row(1, "scenario/soll", "2026-11-01T10:00:00Z"),
        row(2, "scenario/soll", "2026-11-03T10:00:00Z"),
        row(3, "scenario/soll", "2026-11-04T10:00:00Z", "withdrawn"),
        row(4, "scenario/ist", "2026-11-04T10:00:00Z"),
      ]);
    const created = (
      ref: string,
      when: string,
      origin: "ref" | "git" | "editor",
      old: string | null,
    ) =>
      server.db.insert(auditEvents).values({
        type: "ref-update",
        at: at(when),
        actorId: userId,
        transport: origin === "git" ? "git" : "rest",
        origin,
        ref,
        oldCommit: old,
        newCommit: mes,
      });
    const current = async (ref: string) =>
      openProposalsFromScenario(server.db, ref, await branchCreatedAt(server.db, ref));
    // No creation in the audit log (pruned, or older than it): every open one counts.
    expect(await current("scenario/soll")).toEqual([1, 2]);
    await created("scenario/soll", "2026-10-30T10:00:00Z", "ref", null);
    expect(await current("scenario/soll")).toEqual([1, 2]);
    // Archived and created again by a push on 2 November: #1 belongs to the archived one. A
    // later commit onto the branch (old set) is no creation.
    await created("scenario/soll", "2026-11-02T10:00:00Z", "git", null);
    await created("scenario/soll", "2026-11-05T10:00:00Z", "editor", c0);
    expect(await current("scenario/soll")).toEqual([2]);
    await created("scenario/soll", "2026-11-06T10:00:00Z", "ref", null);
    expect(await current("scenario/soll")).toEqual([]);
    expect(await current("scenario/ist")).toEqual([4]);
  });

  test("KeyUsers, viewers, grant-only principals, MCP, the interview and tokens without propose get 403", async () => {
    const { server } = await serverOn();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    // An ADR-0017 invitee has no role: the route admits no grants.
    const invitee = await sessionFor(server, []);
    for (const { cookie } of [keyuser, viewer, invitee]) {
      const refused = await propose(server.app, { cookie }, "mes");
      expect([refused.status, refused.body.code]).toEqual([403, "forbidden"]);
    }
    const { token } = await createApiToken(server.db, {
      userId: expert.userId,
      name: "read only",
      expiresInDays: 1,
      scopes: ["read"],
    });
    const readOnly = await propose(server.app, { authorization: `Bearer ${token}` }, "mes");
    expect([readOnly.status, readOnly.body.code, readOnly.body.details]).toEqual([
      403,
      "forbidden",
      { scope: "propose" },
    ]);

    // The service itself refuses every transport but REST and every principal below Expert.
    const refusal = async (role: Role | null, transport: Transport) => {
      const userId = await userWith(server, role === null ? [] : [{ role }]);
      const principal = principalFromAuth(
        {
          userId,
          role,
          departments: role === "keyuser" ? ["einkauf"] : [],
          grants:
            role === null
              ? [{ actions: ["read", "propose"], department: "einkauf", transport }]
              : [],
        },
        transport,
      );
      const thrown = await server.app.proposals
        .createFromScenario({
          principal,
          transport,
          slug: "mes",
          title: "MES",
          expectedHead: commits().mes,
        })
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(thrown).toBeInstanceOf(ApiProblem);
      const { code, details } = thrown as ApiProblem;
      return [code, details];
    };
    expect(await refusal("expert", "mcp")).toEqual(["forbidden", { reason: "transport" }]);
    expect(await refusal("expert", "interview")).toEqual(["forbidden", { reason: "transport" }]);
    expect(await refusal("admin", "git")).toEqual(["forbidden", { reason: "transport" }]);
    expect(await refusal("keyuser", "rest")).toEqual(["forbidden", { reason: "role" }]);
    expect(await refusal(null, "rest")).toEqual(["forbidden", { reason: "role" }]);
    expect(await refusal(null, "interview")).toEqual(["forbidden", { reason: "transport" }]);
    expect(await server.db.select().from(proposals)).toEqual([]);

    // A token with propose does it.
    const { token: proposer } = await createApiToken(server.db, {
      userId: expert.userId,
      name: "propose",
      expiresInDays: 1,
      scopes: ["read", "propose"],
    });
    const created = await propose(server.app, { authorization: `Bearer ${proposer}` }, "mes");
    expect([created.status, created.body.origin]).toEqual([201, "scenario"]);
  });

  test(
    "the review counts a rename the app wrote inside the scenario once, a pushed one not",
    async () => {
      const { server } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const headers = { cookie };
      const { main } = commits();
      await createScenario(server.app, headers, "umbenennung", "main");
      const renamed = await post(
        server.app,
        `/api/v1/refs/${encodeURIComponent("scenario/umbenennung")}/commits`,
        headers,
        {
          expectedParent: main,
          changes: { upsert: [{ path: SYSTEMS, content: system("sap", "SAP") }], delete: [] },
          renamedKeys: { "element:erp": "element:sap" },
          origin: "editor",
        },
      );
      expect(renamed.status, JSON.stringify(renamed.body)).toBe(201);
      const fromApp = await propose(server.app, headers, "umbenennung");
      expect(fromApp.status, JSON.stringify(fromApp.body)).toBe(201);
      const review = await reviewOf(server.app, cookie, fromApp.body.number as number);
      expect(review).toMatchObject({ compared: "merge", mergeable: true });
      expect([review.diff.added, review.diff.removed]).toEqual([[], []]);
      expect(review.diff.changed).toEqual([
        {
          key: "element:sap",
          kind: "system",
          fields: [
            { type: "value", path: ["key"], before: "element:erp", after: "element:sap" },
            { type: "value", path: ["name"], before: "ERP", after: "SAP" },
          ],
        },
      ]);

      // The same change pushed (no audit row): a removal and an addition.
      const pushed = await propose(server.app, headers, "pushed");
      expect(pushed.status, JSON.stringify(pushed.body)).toBe(201);
      const fromPush = await reviewOf(server.app, cookie, pushed.body.number as number);
      expect([keys(fromPush.diff.added), keys(fromPush.diff.removed)]).toEqual([
        ["element:sap"],
        ["element:erp"],
      ]);
      expect(fromPush.diff.changed).toEqual([]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "after 'Vorschlag nachziehen' a commit pushed to the scenario still carries no renamed keys",
    async () => {
      const { server, workspace } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const headers = { cookie };
      const { main } = commits();
      await createScenario(server.app, headers, "nachziehen", "main");
      const added = await post(
        server.app,
        `/api/v1/refs/${encodeURIComponent("scenario/nachziehen")}/commits`,
        headers,
        {
          expectedParent: main,
          changes: { upsert: [{ path: "catalog/mes.c4v", content: system("mes", "MES") }] },
          origin: "editor",
        },
      );
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      const first = await headOf(server.app, "nachziehen");
      const created = await propose(server.app, headers, "nachziehen");
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      // A commit the app did not write (no `app_commits` row), its message naming a rename.
      const pushed = await workspace.commit({
        ref: "scenario/nachziehen",
        expectedParent: first,
        changes: { upsert: new Map([[SYSTEMS, system("sap", "SAP")]]) },
        author: { name: "Fictional pusher", email: "pusher@example.invalid" },
        message: RENAMED_BY_PUSH,
      });
      expect(pushed.status).toBe("committed");
      const followed = await post(
        server.app,
        "/api/v1/scenarios/nachziehen/proposal/follow",
        headers,
        {
          expectedHead: await headOf(server.app, "nachziehen"),
          expectedProposalHead: first,
        },
      );
      expect(followed.status, JSON.stringify(followed.body)).toBe(200);
      const review = await reviewOf(server.app, cookie, created.body.number as number);
      expect([keys(review.diff.added), keys(review.diff.removed)]).toEqual([
        ["element:mes", "element:sap"],
        ["element:erp"],
      ]);
      expect(review.diff.changed).toEqual([]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a review between the scenario's ref update and its app-commit record is not kept: the next one maps the rename",
    async () => {
      // The record of the scenario's rename commit waits until the test lets it through.
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let holding = false;
      let server: TestServer | undefined;
      const recordAppCommit: RecordAppCommit = async (write) => {
        if (holding) await held;
        if (server === undefined) throw new Error("No server yet");
        await databaseAppCommits(server.db)(write);
      };
      const { repoPath, workspace } = await seeded().copy();
      server = await startServer({ config: { repoPath }, deps: { workspace, recordAppCommit } });
      const { app } = server;
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const headers = { cookie };
      const { main } = commits();
      const ref = encodeURIComponent("scenario/fenster");
      await createScenario(app, headers, "fenster", "main");
      const added = await post(app, `/api/v1/refs/${ref}/commits`, headers, {
        expectedParent: main,
        changes: { upsert: [{ path: "catalog/mes.c4v", content: system("mes", "MES") }] },
        origin: "editor",
      });
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      const first = await headOf(app, "fenster");
      const created = await propose(app, headers, "fenster");
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const number = created.body.number as number;

      holding = true;
      const renaming = awaitedLater(
        post(app, `/api/v1/refs/${ref}/commits`, headers, {
          expectedParent: first,
          changes: { upsert: [{ path: SYSTEMS, content: system("sap", "SAP") }], delete: [] },
          renamedKeys: { "element:erp": "element:sap" },
          origin: "editor",
        }),
      );
      // Git holds the rename commit; its app-commit record does not exist yet.
      await eventually(async () => (await headOf(app, "fenster")) !== first);
      const followed = await post(app, "/api/v1/scenarios/fenster/proposal/follow", headers, {
        expectedHead: await headOf(app, "fenster"),
        expectedProposalHead: first,
      });
      expect(followed.status, JSON.stringify(followed.body)).toBe(200);
      const early = await reviewOf(app, cookie, number);
      expect([keys(early.diff.added), keys(early.diff.removed)]).toEqual([
        ["element:mes", "element:sap"],
        ["element:erp"],
      ]);

      release();
      const renamed = await renaming;
      expect(renamed.status, JSON.stringify(renamed.body)).toBe(201);
      const later = await reviewOf(app, cookie, number);
      expect([keys(later.diff.added), keys(later.diff.removed)]).toEqual([["element:mes"], []]);
      expect(keys(later.diff.changed)).toEqual(["element:sap"]);
    },
    UPLOAD_TIMEOUT,
  );

  test("a crash between the row and the branch: the next start declines it and archives the scenario head", async () => {
    // The first server stops for good where git would create proposal/<n>.
    const { server, repoPath, workspace } = await serverOn(stoppingAtProposalBranch);
    const userId = await userWith(server, [{ role: "expert" }]);
    const { mes } = commits();
    void server.app.proposals.createFromScenario({
      principal: principalFromAuth({ userId, role: "expert", departments: [] }, "rest"),
      transport: "rest",
      slug: "mes",
      expectedHead: mes,
      title: "MES im Werk B",
    });
    const eventsOf = async () =>
      (
        await server.db
          .select({
            type: proposalEvents.type,
            actor: proposalEvents.actor,
            data: proposalEvents.data,
          })
          .from(proposalEvents)
          .where(eq(proposalEvents.number, 1))
          .orderBy(proposalEvents.id)
      ).map((event) => [event.type, event.actor, event.data]);
    // The row and its created event are written together, before git.
    await eventually(async () => (await eventsOf()).length > 0);
    expect(await eventsOf()).toEqual([["created", userId, { commit: mes }]]);
    expect((await refsOf(repoPath)).get("refs/heads/proposal/1")).toBeUndefined();

    // The restart on the same database and repository runs the reconcile on ready.
    const restarted = await startServer({
      database: server,
      config: { repoPath },
      deps: { workspace },
    });
    await restarted.app.ready();
    const [row] = await restarted.db.select().from(proposals).where(eq(proposals.number, 1));
    expect(row).toMatchObject({ status: "declined", headCommit: mes, sourceHead: mes });
    expect(await eventsOf()).toEqual([
      ["created", userId, { commit: mes }],
      ["reconciled", null, { status: "declined" }],
    ]);
    const refs = await refsOf(repoPath);
    expect(refs.get(archiveRefOf(1))).toBe(mes);
    expect(refs.get("refs/heads/proposal/1")).toBeUndefined();
    expect(refs.get("refs/heads/scenario/mes")).toBe(mes);

    // The scenario is untouched: the Expert proposes it again.
    const { cookie } = await sessionFor(restarted, [{ role: "expert" }]);
    const again = await propose(restarted.app, { cookie }, "mes");
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(again.body).toMatchObject({ number: 2, head: mes, source: { head: mes } });
  });
});

/**
 * `real`, except that creating a `proposal/*` branch never returns: the process "crashed" right
 * there, after the database writes before it.
 */
function stoppingAtProposalBranch(real: GitWorkspace): GitWorkspace {
  return new Proxy(real, {
    get(target, property) {
      if (property === "createBranch") {
        return (name: string, commit: string) =>
          name.startsWith("proposal/")
            ? new Promise<never>(() => {})
            : target.createBranch(name, commit);
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
