import { CounterChangePreview, ProposalConflicts, ScenarioConflicts } from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { documentUpdates } from "../src/model/document-updates.ts";
import { seedProposal, useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Whole texts (ADR-0049): a document changed on both sides is a choice between two whole texts, also
// where git could merge the lines, in the refresh of a proposal, the update of a scenario, the merge
// and a counter-change. Afterwards `documentUpdates` tells from the merge commits alone which texts had
// changed on both sides and which was taken.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const DOCUMENT = "departments/einkauf/bestellen.md";
const OTHER = "departments/einkauf/pruefen.md";
const text = (first: string, last: string) =>
  `${first}\n\nMittlerer Absatz.\n\nNoch einer.\n\nUnd noch einer.\n\n${last}\n`;
const BASE = text("Maske öffnen.", "Speichern.");
/** main corrects the first paragraph, the scenario rewrites the last one: git merges the lines. */
const ON_MAIN = text("Maske ME21N öffnen.", "Speichern.");
const IN_SCENARIO = text("Maske öffnen.", "Im neuen ERP freigeben.");
const SCENARIO = "scenario/neues-erp";

const seeded = useSeededRepository([
  {
    ref: "main",
    parent: null,
    files: {
      "c4visual.json": WORKSPACE_CONFIG,
      "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
      "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" {\n}\n',
      [DOCUMENT]: BASE,
      [OTHER]: BASE,
    },
  },
  { ref: "main", parent: 0, files: { [DOCUMENT]: ON_MAIN, [OTHER]: ON_MAIN } },
  { ref: SCENARIO, parent: 0, files: { [DOCUMENT]: IN_SCENARIO } },
]);

async function start() {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
  const [base, main, scenario] = commits as [string, string, string];
  return { server, app: server.app, repoPath, workspace, cookie, userId, base, main, scenario };
}

async function call(
  app: FastifyInstance,
  cookie: string,
  method: "GET" | "POST",
  url: string,
  payload?: object,
) {
  const answer = await app.inject({
    method,
    url,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: answer.statusCode, body: answer.json() };
}

const REFRESH = "/api/v1/scenarios/neues-erp/refresh";
const read = (workspace: GitWorkspace, ref: string, path = DOCUMENT) =>
  workspace.readFile(ref, path);

describe("the update of a scenario from main", () => {
  test("offers two whole texts with the scenario's preselected, and keeps it unchanged", async () => {
    const { app, cookie, workspace, main, scenario } = await start();
    const shown = ScenarioConflicts.parse((await call(app, cookie, "GET", REFRESH)).body);
    expect(shown.conflicts).toEqual([
      expect.objectContaining({
        path: DOCUMENT,
        wholeFile: true,
        preselected: "proposal",
        proposal: IN_SCENARIO,
        target: ON_MAIN,
        marked: null,
      }),
    ]);
    // Changed on main only: taken without a question.
    expect(shown.targetOnly).toEqual([OTHER]);

    const heads = { expectedHead: scenario, expectedMainHead: main };
    expect(await call(app, cookie, "POST", REFRESH, heads)).toMatchObject({
      status: 409,
      body: { code: "merge_conflict" },
    });
    const mixed = await call(app, cookie, "POST", REFRESH, {
      ...heads,
      resolutions: [
        { path: DOCUMENT, content: text("Maske ME21N öffnen.", "Im neuen ERP freigeben.") },
      ],
    });
    expect(mixed.body).toMatchObject({
      code: "invalid_resolution",
      details: { reason: "whole-file", path: DOCUMENT },
    });

    const done = await call(app, cookie, "POST", REFRESH, {
      ...heads,
      resolutions: [{ path: DOCUMENT, take: "proposal" }],
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(await read(workspace, SCENARIO)).toBe(IN_SCENARIO);
    expect(await read(workspace, SCENARIO, OTHER)).toBe(ON_MAIN);
    expect(await documentUpdates(workspace, { scenario: SCENARIO, source: "main" })).toEqual([
      { path: DOCUMENT, commit: done.body.commit, taken: "scenario" },
    ]);
  });

  test("lists an update that came by git push, with whichever text it took", async () => {
    const { workspace, repoPath, main, scenario, base } = await start();
    const mixed = text("Maske ME21N öffnen.", "Im neuen ERP freigeben.");
    const [first, second, , third] = await writeCommits(repoPath, [
      // The parents in either order, as a client writes them.
      { ref: null, parent: scenario, merge: main, files: { [DOCUMENT]: mixed, [OTHER]: ON_MAIN } },
      { ref: null, parent: main, merge: scenario, files: { [DOCUMENT]: ON_MAIN } },
      { ref: "main", parent: main, files: { [DOCUMENT]: text("Neu.", "Neu.") } },
      {
        ref: SCENARIO,
        parent: 0,
        merge: 2,
        files: { [DOCUMENT]: text("Szenario.", "Szenario.") },
      },
    ]);
    const updates = (at: string | undefined) =>
      documentUpdates(workspace, { scenario: at ?? "", source: "main" });
    expect(await updates(first)).toEqual([{ path: DOCUMENT, commit: first, taken: "other" }]);
    expect(await updates(second)).toEqual([{ path: DOCUMENT, commit: second, taken: "source" }]);
    // Newest first; the second update took a text of its own.
    expect(await updates(third)).toEqual([
      { path: DOCUMENT, commit: third, taken: "other" },
      { path: DOCUMENT, commit: first, taken: "other" },
    ]);
    expect(await updates(scenario)).toEqual([]);
    expect(await updates(base)).toEqual([]);
  });

  test("follows a text one side moved", async () => {
    const { workspace, repoPath, main, base } = await start();
    const MOVED = "departments/einkauf/bestellung/anlegen.md";
    const merge = (parent: number, files: Record<string, string>) => ({
      ref: null,
      parent,
      merge: main,
      files: { [OTHER]: ON_MAIN, ...files },
      delete: [DOCUMENT],
    });
    const [, , cleanly, own, theirs] = await writeCommits(repoPath, [
      { ref: null, parent: base, files: { [MOVED]: BASE }, delete: [DOCUMENT] },
      { ref: null, parent: base, files: { [MOVED]: IN_SCENARIO }, delete: [DOCUMENT] },
      // Only moved here, corrected on main: git brings the correction, nobody is asked.
      merge(0, { [MOVED]: ON_MAIN }),
      merge(1, { [MOVED]: IN_SCENARIO }),
      merge(1, { [MOVED]: ON_MAIN }),
    ]);
    const updates = (at: string | undefined) =>
      documentUpdates(workspace, { scenario: at ?? "", source: "main" });
    expect(await updates(cleanly)).toEqual([]);
    expect(await updates(own)).toEqual([{ path: MOVED, commit: own, taken: "scenario" }]);
    expect(await updates(theirs)).toEqual([{ path: MOVED, commit: theirs, taken: "source" }]);
  });

  test("keeps its updates when it goes on after it was merged into main", async () => {
    const { workspace, repoPath, main, scenario } = await start();
    const [proposal, update] = await writeCommits(repoPath, [
      // Open on the scenario since before the update.
      { ref: null, parent: scenario, files: { "departments/einkauf/neu.md": BASE } },
      {
        ref: SCENARIO,
        parent: scenario,
        merge: main,
        files: { [DOCUMENT]: IN_SCENARIO, [OTHER]: ON_MAIN },
      },
      { ref: "main", parent: main, merge: 1, files: { [DOCUMENT]: IN_SCENARIO } },
      // The proposal is merged into the scenario afterwards: no update from main.
      { ref: SCENARIO, parent: 1, merge: 0, files: { "departments/einkauf/neu.md": BASE } },
    ]);
    expect(proposal).toBeDefined();
    expect(await documentUpdates(workspace, { scenario: SCENARIO, source: "main" })).toEqual([
      { path: DOCUMENT, commit: update, taken: "scenario" },
    ]);
  });

  test("still knows its updates once the scenario was merged into main", async () => {
    const { workspace, repoPath, main, scenario } = await start();
    const [update] = await writeCommits(repoPath, [
      {
        ref: SCENARIO,
        parent: scenario,
        merge: main,
        files: { [DOCUMENT]: IN_SCENARIO, [OTHER]: ON_MAIN },
      },
      { ref: "main", parent: main, merge: 0, files: { [DOCUMENT]: IN_SCENARIO } },
    ]);
    expect(await documentUpdates(workspace, { scenario: SCENARIO, source: "main" })).toEqual([
      { path: DOCUMENT, commit: update, taken: "scenario" },
    ]);
  });
});

describe("a proposal", () => {
  test("whose text also changed on main waits for an Expert's choice; nothing is preselected", async () => {
    const { server, app, cookie, userId, workspace, base, main } = await start();
    const head = await seedProposal(server, {
      number: 1,
      base,
      files: { [DOCUMENT]: IN_SCENARIO },
      createdBy: userId,
    });
    const merge = (expectedHead: string) =>
      call(app, cookie, "POST", "/api/v1/proposals/1/merge", {
        expectedHead,
        expectedTargetHead: main,
      });
    expect(await merge(head)).toMatchObject({ status: 409, body: { code: "merge_conflict" } });
    const shown = ProposalConflicts.parse(
      (await call(app, cookie, "GET", "/api/v1/proposals/1/conflicts")).body,
    );
    expect(shown.conflicts.map(({ path }) => path)).toEqual([DOCUMENT]);
    expect(shown.conflicts[0]).not.toHaveProperty("preselected");
    const refreshed = await call(app, cookie, "POST", "/api/v1/proposals/1/refresh", {
      expectedHead: head,
      expectedTargetHead: main,
      resolutions: [{ path: DOCUMENT, take: "target" }],
    });
    expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
    expect(await read(workspace, "proposal/1")).toBe(ON_MAIN);
  });

  test("whose old text cannot come back is taken back without it, and says so", async () => {
    const { server, app, cookie, userId, workspace, main } = await start();
    const files = { "departments/einkauf/einkauf.c4v": 'department einkauf "Neu" {\n}\n' };
    const names = ["departments/einkauf/alt.md", "departments/einkauf/was tun?.md"];
    const [old, head] = await writeCommits(server.repoPath, [
      {
        ref: "main",
        parent: main,
        files: { [names[1] as string]: BASE },
        entries: { [names[0] as string]: { mode: "100644", content: Buffer.from([0xfc, 0x0a]) } },
      },
      { ref: "proposal/1", parent: 0, files, delete: names },
    ]);
    await seedProposal(server, {
      number: 1,
      base: old as string,
      head: head as string,
      files,
      createdBy: userId,
    });
    const merged = await call(app, cookie, "POST", "/api/v1/proposals/1/merge", {
      expectedHead: head,
      expectedTargetHead: old,
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const url = "/api/v1/proposals/1/counter-change";
    const plan = CounterChangePreview.parse((await call(app, cookie, "GET", url)).body);
    expect(plan.files).toEqual([{ path: "departments/einkauf/einkauf.c4v", change: "modified" }]);
    expect(plan.omitted).toEqual(names);
    const counter = await call(app, cookie, "POST", url, {
      title: "Zurück",
      expectedTargetHead: plan.targetHead,
    });
    expect(counter.status, JSON.stringify(counter.body)).toBe(201);
    expect(await workspace.resolve(counter.body.ref)).not.toBeNull();
  });

  test("is taken back without a text whose name main has in other letter case by now", async () => {
    const { server, app, cookie, userId, workspace, main } = await start();
    const old = "departments/einkauf/Alt.md";
    const files = { "departments/einkauf/einkauf.c4v": 'department einkauf "Neu" {\n}\n' };
    const [base, head] = await writeCommits(server.repoPath, [
      { ref: "main", parent: main, files: { [old]: BASE } },
      { ref: "proposal/1", parent: 0, files, delete: [old] },
    ]);
    await seedProposal(server, {
      number: 1,
      base: base as string,
      head: head as string,
      files,
      createdBy: userId,
    });
    const merged = await call(app, cookie, "POST", "/api/v1/proposals/1/merge", {
      expectedHead: head,
      expectedTargetHead: base,
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const url = "/api/v1/proposals/1/counter-change";
    const plan = async () => CounterChangePreview.parse((await call(app, cookie, "GET", url)).body);
    // Until then it comes back with the rest.
    expect((await plan()).omitted).toBeUndefined();
    const twin = "departments/einkauf/alt.md";
    await writeCommits(server.repoPath, [
      { ref: "main", parent: merged.body.commit, files: { [twin]: ON_MAIN } },
    ]);
    const now = await plan();
    expect(now.omitted).toEqual([old]);
    expect(now.files).toEqual([{ path: "departments/einkauf/einkauf.c4v", change: "modified" }]);
    const counter = await call(app, cookie, "POST", url, {
      title: "Zurück",
      expectedTargetHead: now.targetHead,
    });
    expect(counter.status, JSON.stringify(counter.body)).toBe(201);
    expect(await read(workspace, counter.body.ref, old)).toBeNull();
    expect(await read(workspace, counter.body.ref, twin)).toBe(ON_MAIN);
  });

  test("is taken back with its text; a later change of the same text refuses that", async () => {
    const { server, app, cookie, userId, workspace, main } = await start();
    const NEW = "departments/einkauf/neu.md";
    const head = await seedProposal(server, {
      number: 1,
      base: main,
      files: { [DOCUMENT]: IN_SCENARIO, [NEW]: BASE },
      createdBy: userId,
    });
    const merged = await call(app, cookie, "POST", "/api/v1/proposals/1/merge", {
      expectedHead: head,
      expectedTargetHead: main,
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const url = "/api/v1/proposals/1/counter-change";
    const plan = CounterChangePreview.parse((await call(app, cookie, "GET", url)).body);
    expect(plan.files).toEqual([
      { path: DOCUMENT, change: "modified" },
      { path: NEW, change: "deleted" },
    ]);
    const counter = await call(app, cookie, "POST", url, {
      title: "Zurück",
      expectedTargetHead: plan.targetHead,
    });
    expect(counter.status, JSON.stringify(counter.body)).toBe(201);
    expect(await read(workspace, counter.body.ref)).toBe(ON_MAIN);
    expect(await read(workspace, counter.body.ref, NEW)).toBeNull();

    await writeCommits(server.repoPath, [
      {
        ref: "main",
        parent: merged.body.commit,
        files: { [DOCUMENT]: text("Später geändert.", "Im neuen ERP freigeben.") },
      },
    ]);
    const later = CounterChangePreview.parse((await call(app, cookie, "GET", url)).body);
    expect(later.conflicts.map(({ path }) => path)).toEqual([DOCUMENT]);
  });
});
