import { ProposalDetail, ProposalSummary } from "@c4visual/api-contract";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { auditEvents, proposalEvents, proposals } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { refsOf, useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// "Vorschlag nachziehen" on real git: the open proposal made from a scenario
// fast-forwards to the scenario head, recorded as a fast-forward push records it (a `committed`
// event, origin `scenario`). When the proposal and the scenario both moved, nothing moves and the
// answer says why (409 `proposal_diverged`): following never merges.

const system = (key: string, name: string) => `system ${key} "${name}" {\n  category erp\n}\n`;

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/systems.c4v": system("erp", "ERP"),
};

/** main: c0 (ERP), then c2 (+ PLM). From c0 fork `scenario/mes` (+ MES); `scenario/leer` is c0. */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: FILES },
    { ref: "scenario/mes", parent: 0, files: { "catalog/mes.c4v": system("mes", "MES") } },
    { ref: "main", parent: 0, files: { "catalog/plm.c4v": system("plm", "PLM") } },
  ],
  { answerRepeats: true, followRefs: true },
);

const startServer = useTestServer({ warm: true, compiles: true });

async function serverOn() {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  return { server, repoPath };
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

async function headOf(app: FastifyInstance, ref: string): Promise<string> {
  const head = await app.models.resolve(ref);
  expect(head, ref).not.toBeNull();
  return head as string;
}

/** `GET /api/v1/scenarios/mes/proposal`: the scenario note's proposal. */
async function noteOf(app: FastifyInstance, headers: Record<string, string>) {
  const response = await app.inject({
    method: "GET",
    url: "/api/v1/scenarios/mes/proposal",
    headers,
  });
  expect(response.statusCode, response.body).toBe(200);
  return (response.json() as { proposal: Record<string, unknown> | null }).proposal;
}

/** "Vorschlag nachziehen" with the heads the note judged, unless the body names others. */
async function follow(
  app: FastifyInstance,
  headers: Record<string, string>,
  body: Record<string, unknown> = {},
): Promise<Answer> {
  return post(app, "/api/v1/scenarios/mes/proposal/follow", headers, {
    expectedHead: await headOf(app, "scenario/mes"),
    expectedProposalHead: await headOf(app, "proposal/1"),
    ...body,
  });
}

/** One editor commit adding `path` onto `ref` (a scenario) at its head; the new head. */
async function commitOnScenario(
  app: FastifyInstance,
  headers: Record<string, string>,
  ref: string,
  path: string,
): Promise<string> {
  const committed = await post(app, `/api/v1/refs/${encodeURIComponent(ref)}/commits`, headers, {
    expectedParent: await headOf(app, ref),
    changes: { upsert: [{ path, content: system(path.slice(8, -4), "Neu") }], delete: [] },
    origin: "editor",
  });
  expect(committed.status, JSON.stringify(committed.body)).toBe(201);
  return headOf(app, ref);
}

describe("POST /api/v1/scenarios/:slug/proposal/follow", () => {
  test(
    "fast-forwards the open proposal to the scenario head: a committed event, the new base, source and audit",
    async () => {
      const { server, repoPath } = await serverOn();
      const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
      const headers = { cookie };
      const mes = await headOf(server.app, "scenario/mes");
      const created = await post(server.app, "/api/v1/scenarios/mes/proposals", headers, {
        title: "MES",
        expectedHead: mes,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(await noteOf(server.app, headers)).toEqual({
        number: 1,
        status: "open",
        follow: { head: mes, scenarioHead: mes, state: "current" },
      });
      // Nothing to follow yet.
      const nothing = await follow(server.app, headers);
      expect([nothing.status, nothing.body.code, nothing.body.details]).toEqual([
        422,
        "invalid_changes",
        { reason: "no-changes" },
      ]);

      // Later work on the scenario: the proposal is behind it.
      const later = await commitOnScenario(server.app, headers, "scenario/mes", "catalog/qs.c4v");
      expect(await noteOf(server.app, headers)).toMatchObject({
        follow: { head: mes, scenarioHead: later, state: "behind" },
      });
      // Viewers and KeyUsers may not; a stale head of either side is refused.
      for (const role of [
        { role: "viewer" },
        { role: "keyuser", department: "einkauf" },
      ] as const) {
        const other = await sessionFor(server, [role]);
        const refused = await follow(server.app, { cookie: other.cookie });
        expect([refused.status, refused.body.code], role.role).toEqual([403, "forbidden"]);
      }
      const scenarioMoved = await follow(server.app, headers, { expectedHead: mes });
      expect([scenarioMoved.status, scenarioMoved.body.code, scenarioMoved.body.details]).toEqual([
        409,
        "ref_changed",
        { expected: mes, actual: later },
      ]);
      const proposalMoved = await follow(server.app, headers, { expectedProposalHead: later });
      expect([proposalMoved.status, proposalMoved.body.code]).toEqual([409, "proposal_changed"]);
      expect((await refsOf(repoPath)).get("refs/heads/proposal/1")).toBe(mes);

      const followed = await follow(server.app, headers);
      expect(followed.status, JSON.stringify(followed.body)).toBe(200);
      const main = await headOf(server.app, "main");
      const [c0] = seeded().commits as [string];
      expect(ProposalSummary.parse(followed.body)).toMatchObject({
        number: 1,
        status: "open",
        origin: "scenario",
        head: later,
        base: c0,
        stale: true,
        source: { ref: "scenario/mes", head: later },
      });
      expect((await refsOf(repoPath)).get("refs/heads/proposal/1")).toBe(later);
      const read = await server.app.inject({ method: "GET", url: "/api/v1/proposals/1", headers });
      expect(ProposalDetail.parse(read.json()).events).toMatchObject([
        { type: "created", commit: mes },
        { type: "committed", commit: later, origin: "scenario", by: { id: userId } },
      ]);
      const [row] = await server.db.select().from(proposals).where(eq(proposals.number, 1));
      expect(row).toMatchObject({ headCommit: later, baseCommit: c0, sourceHead: later });
      const audited = await server.db
        .select({
          origin: auditEvents.origin,
          oldCommit: auditEvents.oldCommit,
          newCommit: auditEvents.newCommit,
        })
        .from(auditEvents)
        .where(eq(auditEvents.ref, "proposal/1"))
        .orderBy(auditEvents.id);
      expect(audited).toEqual([
        { origin: "scenario", oldCommit: null, newCommit: mes },
        { origin: "scenario", oldCommit: mes, newCommit: later },
      ]);
      expect(await noteOf(server.app, headers)).toMatchObject({
        follow: { head: later, scenarioHead: later, state: "current" },
      });

      // The followed proposal merges as one merge commit with the scenario's later work.
      const merged = await post(server.app, "/api/v1/proposals/1/merge", headers, {
        expectedHead: later,
        expectedTargetHead: main,
      });
      expect(merged.status, JSON.stringify(merged.body)).toBe(200);
      expect(await noteOf(server.app, headers)).toEqual({ number: 1, status: "merged" });
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a proposal and a scenario that both moved: 409 proposal_diverged naming both heads, nothing moves",
    async () => {
      const { server, repoPath } = await serverOn();
      const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
      const headers = { cookie };
      // Without an open proposal from the scenario, or without the scenario.
      const none = await post(server.app, "/api/v1/scenarios/mes/proposal/follow", headers, {
        expectedHead: await headOf(server.app, "scenario/mes"),
        expectedProposalHead: await headOf(server.app, "main"),
      });
      expect([none.status, none.body.code]).toEqual([404, "proposal_not_found"]);
      const missing = await post(server.app, "/api/v1/scenarios/fehlt/proposal/follow", headers, {
        expectedHead: await headOf(server.app, "main"),
        expectedProposalHead: await headOf(server.app, "main"),
      });
      expect([missing.status, missing.body.code, missing.body.details]).toEqual([
        404,
        "ref_not_found",
        { ref: "scenario/fehlt" },
      ]);

      const mes = await headOf(server.app, "scenario/mes");
      const created = await post(server.app, "/api/v1/scenarios/mes/proposals", headers, {
        title: "MES",
        expectedHead: mes,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      // A fix after a Rückfrage goes onto the proposal, later work onto the scenario.
      const fixed = await post(server.app, "/api/v1/proposals/1/commits", headers, {
        expectedHead: mes,
        changes: {
          upsert: [{ path: "catalog/fix.c4v", content: system("fix", "Fix") }],
          delete: [],
        },
        origin: "editor",
      });
      expect(fixed.status, JSON.stringify(fixed.body)).toBeLessThan(300);
      const fix = await headOf(server.app, "proposal/1");
      const later = await commitOnScenario(server.app, headers, "scenario/mes", "catalog/qs.c4v");
      expect(await noteOf(server.app, headers)).toMatchObject({
        follow: { head: fix, scenarioHead: later, state: "diverged" },
      });

      const refused = await follow(server.app, headers);
      expect([refused.status, refused.body.code, refused.body.details]).toEqual([
        409,
        "proposal_diverged",
        { proposal: 1, head: fix, scenarioHead: later },
      ]);
      expect((await refsOf(repoPath)).get("refs/heads/proposal/1")).toBe(fix);
      const [row] = await server.db.select().from(proposals).where(eq(proposals.number, 1));
      expect(row).toMatchObject({ headCommit: fix, sourceHead: mes });

      // The service itself refuses every transport but REST.
      const thrown = await server.app.proposals
        .followScenario({
          principal: principalFromAuth({ userId, role: "expert", departments: [] }, "mcp"),
          transport: "mcp",
          slug: "mes",
          expectedHead: later,
          expectedProposalHead: fix,
        })
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(thrown).toBeInstanceOf(ApiProblem);
      expect([(thrown as ApiProblem).code, (thrown as ApiProblem).details]).toEqual([
        "forbidden",
        { reason: "transport" },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a follow whose records fail: audited when the branch moved, finished from its intent by the next write, the same follow again answers as the first",
    async () => {
      const { server, repoPath } = await serverOn();
      const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
      const headers = { cookie };
      const mes = await headOf(server.app, "scenario/mes");
      const created = await post(server.app, "/api/v1/scenarios/mes/proposals", headers, {
        title: "MES",
        expectedHead: mes,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const later = await commitOnScenario(server.app, headers, "scenario/mes", "catalog/qs.c4v");
      // The database refuses the follow's event: its transaction fails after the branch moved.
      await server.db.execute(
        sql.raw(`create or replace function c4v_test_refuse_event() returns trigger
          language plpgsql as $$ begin
            if new.type = 'committed' then raise exception 'event refused'; end if;
            return new;
          end $$`),
      );
      await server.db.execute(
        sql.raw(`create trigger c4v_test_refuse_event before insert on proposal_events
          for each row execute function c4v_test_refuse_event()`),
      );
      const body = { expectedHead: later, expectedProposalHead: mes };
      try {
        const failed = await follow(server.app, headers, body);
        expect(failed.status).toBe(500);
      } finally {
        await server.db.execute(
          sql.raw("drop trigger if exists c4v_test_refuse_event on proposal_events"),
        );
      }
      expect((await refsOf(repoPath)).get("refs/heads/proposal/1")).toBe(later);
      const [stale] = await server.db.select().from(proposals).where(eq(proposals.number, 1));
      expect(stale).toMatchObject({ headCommit: mes, sourceHead: mes });
      const audited = () =>
        server.db
          .select({ oldCommit: auditEvents.oldCommit, newCommit: auditEvents.newCommit })
          .from(auditEvents)
          .where(eq(auditEvents.ref, "proposal/1"))
          .orderBy(auditEvents.id);
      // The ref update's audit event was written right after it, before the database write.
      expect(await audited()).toEqual([
        { oldCommit: null, newCommit: mes },
        { oldCommit: mes, newCommit: later },
      ]);

      // The client sends the same follow again: the records are written, the answer is the first's.
      const again = await follow(server.app, headers, body);
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(ProposalSummary.parse(again.body)).toMatchObject({
        head: later,
        source: { ref: "scenario/mes", head: later },
      });
      const [row] = await server.db.select().from(proposals).where(eq(proposals.number, 1));
      expect(row).toMatchObject({ headCommit: later, sourceHead: later });
      const events = await server.db
        .select({
          type: proposalEvents.type,
          actor: proposalEvents.actor,
          data: proposalEvents.data,
        })
        .from(proposalEvents)
        .where(eq(proposalEvents.number, 1))
        .orderBy(proposalEvents.id);
      // Finished from the follow's intent: by the Expert who followed.
      expect(events).toEqual([
        { type: "created", actor: userId, data: { commit: mes } },
        { type: "committed", actor: userId, data: { commit: later, origin: "scenario" } },
      ]);
      expect(await audited()).toHaveLength(2);
      expect(await noteOf(server.app, headers)).toMatchObject({
        follow: { head: later, scenarioHead: later, state: "current" },
      });
    },
    UPLOAD_TIMEOUT,
  );
});
