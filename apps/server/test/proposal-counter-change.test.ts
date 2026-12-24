import {
  CounterChangePreview,
  MergeConflictDetails,
  ProposalDetail,
  ProposalSummary,
} from "@c4visual/api-contract";
import { type GitWorkspace, processGitRunner } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { proposals } from "../src/db/schema.ts";
import { ORIGIN_TRAILER } from "../src/write/trailers.ts";
import {
  refsMovedOutside,
  refsOf,
  seedProposal,
  useSeededRepository,
  writeCommit,
} from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// "Gegenänderung vorschlagen" (ADR-0023 update 2026-11-15) on real git and PGlite: a
// merged proposal's merge is taken back by a new proposal on the target's current head, the
// revert of the merge commit's first-parent diff, through the one write path; later changes on
// the target stay, a later change of the same lines refuses it, and the original stays as it was.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n';
const VERTRIEB = (name: string) => `department vertrieb "${name}" {\n  uses erp\n}\n`;
const EINKAUF = (name: string) => `department einkauf "${name}" {\n  uses erp\n}\n`;
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS,
  [EINKAUF_FILE]: EINKAUF("Einkauf"),
  [VERTRIEB_FILE]: VERTRIEB("Vertrieb"),
};

const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE, author: AUTHOR }], {
  answerRepeats: true,
  followRefs: true,
});

interface Answer {
  readonly status: number;
  readonly body: { code?: string; details?: unknown } & Record<string, unknown>;
}

interface Fixture {
  readonly server: TestServer;
  readonly app: FastifyInstance;
  readonly repoPath: string;
  readonly workspace: GitWorkspace;
  readonly expert: { cookie: string; userId: string };
  /** Proposal #1 (Vertrieb renamed) merged into main; main's head after the merge. */
  readonly merged: string;
}

async function call(
  app: FastifyInstance,
  method: "GET" | "POST",
  url: string,
  headers: Record<string, string>,
  payload?: object,
): Promise<Answer> {
  const response = await app.inject({
    method,
    url,
    headers,
    ...(payload ? { payload } : {}),
  });
  return { status: response.statusCode, body: response.json() };
}

/** main with BASE; proposal #1 renames Vertrieb and is merged by an Expert over REST. */
async function setup(): Promise<Fixture> {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const { app } = server;
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const [main] = seeded().commits as [string];
  const head = await seedProposal(server, {
    number: 1,
    base: main,
    files: { [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") },
    createdBy: expert.userId,
    author: AUTHOR,
  });
  const merge = await call(
    app,
    "POST",
    "/api/v1/proposals/1/merge",
    { cookie: expert.cookie },
    {
      expectedHead: head,
      expectedTargetHead: main,
    },
  );
  expect(merge.status, JSON.stringify(merge.body)).toBe(200);
  return { server, app, repoPath, workspace, expert, merged: merge.body.commit as string };
}

const preview = (
  fixture: Fixture,
  headers: Record<string, string> = { cookie: fixture.expert.cookie },
  number = 1,
) => call(fixture.app, "GET", `/api/v1/proposals/${number}/counter-change`, headers);

const create = (
  fixture: Fixture,
  body: Record<string, unknown>,
  headers: Record<string, string> = { cookie: fixture.expert.cookie },
  number = 1,
) => call(fixture.app, "POST", `/api/v1/proposals/${number}/counter-change`, headers, body);

describe("counter-change of a merged proposal", () => {
  test("takes back the merge on the current head, keeps later changes and links both", async () => {
    const fixture = await setup();
    const { app, repoPath, workspace } = fixture;
    // A later change on main, in another file: it stays.
    const later = await writeCommit(repoPath, {
      ref: "main",
      parent: fixture.merged,
      files: { [EINKAUF_FILE]: EINKAUF("Einkauf und Logistik") },
      author: AUTHOR,
    });

    const shown = await preview(fixture);
    expect(shown.status, JSON.stringify(shown.body)).toBe(200);
    expect(CounterChangePreview.parse(shown.body)).toEqual({
      number: 1,
      target: "main",
      targetHead: later,
      mergeCommit: fixture.merged,
      files: [{ path: VERTRIEB_FILE, change: "modified" }],
      conflicts: [],
      open: null,
    });
    // The preview moved no ref.
    expect((await refsOf(repoPath)).get("refs/heads/main")).toBe(later);

    const created = await create(fixture, {
      title: "Gegenänderung zu #1",
      expectedTargetHead: later,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const summary = ProposalSummary.parse(created.body);
    expect(summary).toMatchObject({
      origin: "review",
      counters: 1,
      target: "main",
      base: later,
      status: "open",
    });
    const files = await workspace.readFiles(summary.head);
    expect(files.get(VERTRIEB_FILE)).toBe(VERTRIEB("Vertrieb"));
    expect(files.get(EINKAUF_FILE)).toBe(EINKAUF("Einkauf und Logistik"));
    const commit = await workspace.readCommit(summary.head);
    expect(commit?.parents).toEqual([later]);
    expect(commit?.message).toContain(`Takes back #1 (merge commit ${fixture.merged}).`);
    expect(commit?.message).toContain(`${ORIGIN_TRAILER}: review`);
    // main did not move: the counter-change is reviewed like any proposal.
    expect((await refsOf(repoPath)).get("refs/heads/main")).toBe(later);

    // The original names it and stays merged; a second one waits for the first.
    const original = await call(app, "GET", "/api/v1/proposals/1", {
      cookie: fixture.expert.cookie,
    });
    expect(ProposalDetail.parse(original.body)).toMatchObject({
      status: "merged",
      counterChanges: [summary.number],
    });
    expect((await preview(fixture)).body.open).toBe(summary.number);
    const second = await create(fixture, { title: "Noch einmal", expectedTargetHead: later });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({
      code: "proposal_open",
      details: { proposal: summary.number },
    });
  });

  test("refuses a later change of the same lines, a moved head and nothing to take back", async () => {
    const fixture = await setup();
    const { repoPath } = fixture;
    const stale = await create(fixture, {
      title: "Gegenänderung",
      expectedTargetHead: "0".repeat(40),
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      code: "ref_changed",
      details: { expected: "0".repeat(40), actual: fixture.merged },
    });

    const later = await writeCommit(repoPath, {
      ref: "main",
      parent: fixture.merged,
      files: { [VERTRIEB_FILE]: VERTRIEB("Vertrieb, Service und Ersatzteile") },
      author: AUTHOR,
    });
    const shown = CounterChangePreview.parse((await preview(fixture)).body);
    expect(shown).toMatchObject({
      targetHead: later,
      files: [],
      conflicts: [{ path: VERTRIEB_FILE, kind: "content" }],
    });
    const refused = await create(fixture, { title: "Gegenänderung", expectedTargetHead: later });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("merge_conflict");
    expect(MergeConflictDetails.parse(refused.body.details).conflicts).toEqual([
      { path: VERTRIEB_FILE, kind: "content" },
    ]);
    expect((await refsOf(repoPath)).get("refs/heads/main")).toBe(later);

    // Taken back by hand: nothing is left to take back.
    const undone = await writeCommit(repoPath, {
      ref: "main",
      parent: later,
      files: { [VERTRIEB_FILE]: VERTRIEB("Vertrieb") },
      author: AUTHOR,
    });
    expect(CounterChangePreview.parse((await preview(fixture)).body).files).toEqual([]);
    const nothing = await create(fixture, { title: "Gegenänderung", expectedTargetHead: undone });
    expect(nothing.status).toBe(422);
    expect(nothing.body).toMatchObject({
      code: "invalid_changes",
      details: { reason: "no-changes" },
    });
  });

  test("a merge that is no longer on the target: preview and create are base-not-on-target, nothing is created", async () => {
    const fixture = await setup();
    const { repoPath, server } = fixture;
    const [main] = seeded().commits as [string];
    // Only direct access to the repository moves main back (the push policy refuses it).
    await processGitRunner.run("git", repoPath, [
      "update-ref",
      "refs/heads/main",
      main,
      fixture.merged,
    ]);
    refsMovedOutside(repoPath);
    for (const answer of [
      await preview(fixture),
      await create(fixture, { title: "Gegenänderung", expectedTargetHead: main }),
    ]) {
      expect(answer.status, JSON.stringify(answer.body)).toBe(422);
      expect(answer.body).toMatchObject({
        code: "invalid_changes",
        details: { reason: "base-not-on-target" },
      });
    }
    expect(await server.db.select({ number: proposals.number }).from(proposals)).toEqual([
      { number: 1 },
    ]);
    expect([...(await refsOf(repoPath)).keys()]).toEqual([
      "refs/archive/proposal/1",
      "refs/heads/main",
    ]);
  });

  test("Experts and admins over a session or a propose token; never a KeyUser", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    expect((await preview(fixture, { cookie: keyuser.cookie })).status).toBe(403);
    const head = fixture.merged;
    expect(
      (await create(fixture, { title: "x", expectedTargetHead: head }, { cookie: keyuser.cookie }))
        .status,
    ).toBe(403);

    const readOnly = await createApiToken(server.db, {
      userId: fixture.expert.userId,
      name: "read",
      scopes: ["read"],
      expiresInDays: 1,
    });
    const bearer = { authorization: `Bearer ${readOnly.token}` };
    expect((await preview(fixture, bearer)).status).toBe(200);
    const refused = await create(fixture, { title: "x", expectedTargetHead: head }, bearer);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "forbidden", details: { scope: "propose" } });

    // An open proposal has nothing merged to take back yet.
    const [main] = seeded().commits as [string];
    await seedProposal(server, {
      number: 2,
      base: main,
      files: { [EINKAUF_FILE]: EINKAUF("Einkauf neu") },
      createdBy: fixture.expert.userId,
    });
    const open = await preview(fixture, { cookie: fixture.expert.cookie }, 2);
    expect(open.status).toBe(409);
    expect(open.body).toMatchObject({ code: "proposal_open", details: { proposal: 2 } });

    // The route's scope is propose alone; reading the merged proposal needs no read scope too.
    const proposeOnly = await createApiToken(server.db, {
      userId: fixture.expert.userId,
      name: "propose",
      scopes: ["propose"],
      expiresInDays: 1,
    });
    const byProposeToken = await create(
      fixture,
      { title: "Per Token", expectedTargetHead: head },
      { authorization: `Bearer ${proposeOnly.token}` },
    );
    expect(byProposeToken.status, JSON.stringify(byProposeToken.body)).toBe(201);
  });
});
