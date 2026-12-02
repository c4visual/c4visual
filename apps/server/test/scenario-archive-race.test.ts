import type { GitWorkspace } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { openProposalsTargeting } from "../src/proposals/store.ts";
import { refsOf, useSeededRepository, writeCommit } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The archive of a scenario racing a proposal create for it (ADR-0004 update 2026-11-11):
// the archive checks for open proposals and archives the branch under the scenario's key
// (`ProposalService.holdTarget`); an app create writes its row under it after checking the target
// again (and, when its head moved, that its base is still on it), and a push that registers
// proposals for the scenario holds it from `pre-receive` on. So either the proposal holds the
// archive back (409 `proposal_open`) or it is refused itself (404 `ref_not_found`, or
// `base-not-on-target` when the slug was created again); no open proposal ever targets an
// archived scenario or a new one from the archived one's history.

const SCENARIO = "scenario/erp-2027";
const MES = { path: "catalog/mes.c4v", content: 'system mes "MES" {\n  category mes\n}\n' };

/** `main` and `scenario/erp-2027` one commit ahead of it. */
const seeded = useSeededRepository(
  [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": WORKSPACE_CONFIG,
        "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
      },
    },
    {
      ref: SCENARIO,
      parent: 0,
      files: { "catalog/plm.c4v": 'system plm "PLM" {\n  category plm\n}\n' },
    },
  ],
  { answerRepeats: true, followRefs: true },
);

const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });

/**
 * A server on a copy of the seed whose workspace runs `race` (once, when armed) before the first
 * call of `method` that `when` accepts: the point where the other write cuts in.
 */
async function racingServer(
  method: "listBranches" | "createBranch",
  when: (args: readonly unknown[]) => boolean = () => true,
): Promise<{
  server: TestServer;
  repoPath: string;
  workspace: GitWorkspace;
  scenarioHead: string;
  arm: (race: () => Promise<void>) => void;
}> {
  const { repoPath, workspace } = await seeded().copy();
  let armed: (() => Promise<void>) | null = null;
  const racing = new Proxy(workspace, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      const bound = (value as (...args: unknown[]) => unknown).bind(target);
      if (property !== method) return bound;
      return async (...args: unknown[]) => {
        const race = armed;
        if (race !== null && when(args)) {
          armed = null;
          await race();
        }
        return bound(...args);
      };
    },
  }) as GitWorkspace;
  const server = await startServer({ config: { repoPath }, deps: { workspace: racing } });
  await server.app.ready();
  return {
    server,
    repoPath,
    workspace,
    scenarioHead: seeded().commits[1] as string,
    arm: (race) => {
      armed = race;
    },
  };
}

async function archive(
  app: FastifyInstance,
  cookie: string,
): Promise<{ status: number; code: unknown; details: unknown }> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/scenarios/erp-2027/archive",
    headers: { cookie },
  });
  const body = response.json() as { code?: unknown; details?: unknown };
  return { status: response.statusCode, code: body.code, details: body.details };
}

/** An Expert's app create of one file on the scenario (`ProposalService.create`). */
function createOnScenario(server: TestServer, userId: string, base: string) {
  return server.app.proposals.create({
    principal: principalFromAuth({ userId, role: "expert", departments: [] }, "rest"),
    transport: "rest",
    author: { name: "Anna", email: "anna@example.invalid" },
    target: SCENARIO,
    baseCommit: base,
    title: "MES ergänzen",
    origin: "editor",
    changes: { upsert: [MES], delete: [] },
  });
}

describe("an archive racing a proposal create for its scenario", () => {
  test("an archive between the create's checks and its row wins: the create is 404 ref_not_found and writes nothing", async () => {
    const { server, repoPath, workspace, scenarioHead, arm } = await racingServer("listBranches");
    const expert = await sessionFor(server, [{ role: "expert" }]);
    let archived: Awaited<ReturnType<typeof archive>> | undefined;
    // The create has resolved the scenario, checked its base and compiled; it lists the branches
    // right before it writes its row. The archive runs to its end there.
    arm(async () => {
      archived = await archive(server.app, expert.cookie);
    });

    await expect(createOnScenario(server, expert.userId, scenarioHead)).rejects.toMatchObject({
      code: "ref_not_found",
    });
    expect(archived?.status).toBe(200);
    expect(await openProposalsTargeting(server.db, SCENARIO)).toEqual([]);
    const refs = await refsOf(repoPath);
    expect(refs.has(`refs/heads/${SCENARIO}`)).toBe(false);
    const record = (await workspace.listRefHeads(["refs/archive/scenario/"])).find(
      (entry) => entry.ref === "refs/archive/scenario/erp-2027",
    );
    expect(record).toMatchObject({ commit: scenarioHead });
    expect(record?.tag).not.toBeNull();
    expect(refs.get("refs/archive/scenario/erp-2027")).toBe(record?.tag);
    expect([...refs.keys()].filter((ref) => ref.includes("proposal/"))).toEqual([]);
  });

  test("a scenario archived and created again under its slug meanwhile: a base from the archived one is invalid_changes base-not-on-target", async () => {
    const { server, repoPath, scenarioHead, arm } = await racingServer("listBranches");
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const mainHead = seeded().commits[0] as string;
    let archived: Awaited<ReturnType<typeof archive>> | undefined;
    let recreated: string | undefined;
    // In the same window the scenario is archived and a new `scenario/erp-2027` starts from main.
    arm(async () => {
      archived = await archive(server.app, expert.cookie);
      recreated = await writeCommit(repoPath, {
        ref: SCENARIO,
        parent: mainHead,
        files: { "catalog/qm.c4v": 'system qm "QM" {\n  category qm\n}\n' },
      });
    });

    await expect(createOnScenario(server, expert.userId, scenarioHead)).rejects.toMatchObject({
      code: "invalid_changes",
      details: { reason: "base-not-on-target" },
    });
    expect(archived?.status).toBe(200);
    expect(await openProposalsTargeting(server.db, SCENARIO)).toEqual([]);
    const refs = await refsOf(repoPath);
    expect(refs.get(`refs/heads/${SCENARIO}`)).toBe(recreated);
    expect([...refs.keys()].filter((ref) => ref.includes("proposal/"))).toEqual([]);
  });

  test("an archive after the create wrote its row is 409 proposal_open; the create finishes on the scenario", async () => {
    const { server, repoPath, scenarioHead, arm } = await racingServer("createBranch", ([ref]) =>
      String(ref).includes("proposal/"),
    );
    const expert = await sessionFor(server, [{ role: "expert" }]);
    let archived: Awaited<ReturnType<typeof archive>> | undefined;
    // The row is written; the create is about to create its branch.
    arm(async () => {
      archived = await archive(server.app, expert.cookie);
    });

    const created = await createOnScenario(server, expert.userId, scenarioHead);
    expect(archived).toEqual({
      status: 409,
      code: "proposal_open",
      details: { ref: SCENARIO, proposals: [created.number] },
    });
    expect(created).toMatchObject({ status: "open", target: SCENARIO });
    const refs = await refsOf(repoPath);
    expect(refs.get(`refs/heads/${SCENARIO}`)).toBe(scenarioHead);
    expect(refs.has("refs/archive/scenario/erp-2027")).toBe(false);
  });

  test("a push that registers a proposal for the scenario holds an archive back until it is recorded: 409 proposal_open", async () => {
    const { server, repoPath, scenarioHead } = await racingServer("listBranches", () => false);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const service = server.app.proposals;
    // `pre-receive` of `git push -o target=scenario/erp-2027 HEAD:refs/heads/proposal/mes`.
    const release = await service.lockPush(["proposal/mes"], SCENARIO);
    let settled = false;
    const archiving = archive(server.app, expert.cookie).finally(() => {
      settled = true;
    });
    // git moves the branch, then `post-receive` records the push while the archive waits.
    const head = await writeCommit(repoPath, {
      ref: "proposal/mes",
      parent: scenarioHead,
      files: { [MES.path]: MES.content },
    });
    const recorded = await service.recordPush({
      principal: principalFromAuth(
        { userId: expert.userId, role: "expert", departments: [] },
        "git",
      ),
      transport: "git",
      plan: {
        branch: "proposal/mes",
        old: null,
        head,
        kind: "create",
        number: null,
        target: SCENARIO,
        base: scenarioHead,
        paths: [MES.path],
        title: "MES ergänzen",
        description: "",
      },
    });
    expect(settled).toBe(false);
    release();

    expect(await archiving).toEqual({
      status: 409,
      code: "proposal_open",
      details: { ref: SCENARIO, proposals: [recorded.number] },
    });
    expect((await refsOf(repoPath)).get(`refs/heads/${SCENARIO}`)).toBe(scenarioHead);
  });
});
