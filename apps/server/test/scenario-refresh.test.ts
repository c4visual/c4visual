import {
  CompareResponse,
  MergeConflictDetails,
  RefreshedScenario,
  ScenarioConflicts,
  ScenarioRefreshPreview,
} from "@c4visual/api-contract";
import { type GitRunner, type GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import type { GrantSource } from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { type Grant, principalFromAuth, type Transport } from "../src/auth/permissions.ts";
import { auditEvents, users } from "../src/db/schema.ts";
import {
  previewScenarioRefresh,
  type RefreshScenarioDependencies,
  refreshScenario,
  scenarioConflicts,
} from "../src/write/scenarios.ts";
import { withTrailers } from "../src/write/trailers.ts";
import { refsOf, type SeededRepository, useSeededRepository, writeCommit } from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// "Aus main aktualisieren" (ADR-0023 update 2026-11-12, ADR-0021 update 2026-11-12
// "scenario refresh") over REST on real git and PGlite: `main` merged into `scenario/<slug>` as a
// merge commit (parents [scenario head, main head], origin `merge`, audited), after which the fork
// compare counts no base commits; compare-and-swap on both heads; up to date is 422; conflicts
// shown by the conflicts route and resolved per file (markers refused, a `.bpmn` takes a side
// only); the gate of errors new against both heads, with the scenario's renames from the audit
// log's app commits; Experts and admins only. Another scenario as the source (ADR-0023
// update 2026-11-14): the same conflicts, gate and write with its head in place of main's.
// Edits of non-conflicted files of the merge result after the gate refused it.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const SYSTEMS_FILE = "catalog/systems.c4v";
const PLM_FILE = "catalog/plm.c4v";
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";
const BPMN_FILE = "departments/vertrieb/o2c.bpmn";

const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n\nsystem crm "CRM" {\n  category crm\n}\n';
const department = (key: string, name: string, uses = "erp") =>
  `department ${key} "${name}" {\n  uses ${uses}\n}\n`;
const BPMN = (first = "Angebot", last = "Ende") => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="o2c" isExecutable="false">
    <bpmn:startEvent id="start" name="Start" />
    <bpmn:task id="angebot" name="${first}" />
    <bpmn:endEvent id="end" name="${last}" />
  </bpmn:process>
</bpmn:definitions>
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [SYSTEMS_FILE]: SYSTEMS,
  [EINKAUF_FILE]: department("einkauf", "Einkauf"),
  [VERTRIEB_FILE]: department("vertrieb", "Vertrieb"),
  [BPMN_FILE]: BPMN(),
};

const CLEAN = "scenario/vertrieb-2027";
const CONFLICTED = "scenario/beschaffung";
const BROKEN = "scenario/ohne-crm";

// main since the fork: Einkauf renamed and using the CRM, the first task renamed, and a PLM system
// with a level outside 0-4 (C4V-VAL-001, main's own error).
const MAIN_EINKAUF = department("einkauf", "Einkauf und Logistik", "erp\n  uses crm");
const MAIN_BPMN = BPMN("Anfrage", "Ende");
const MAIN_PLM = 'system plm "PLM" {\n  category plm\n  level 9\n}\n';
const SCENARIO_BPMN = BPMN("Angebot", "Fertig");

/**
 * main: c0 (BASE), c1 (MAIN_EINKAUF, MAIN_BPMN, MAIN_PLM). From c0: `scenario/vertrieb-2027`
 * renames Vertrieb (merges cleanly); `scenario/beschaffung` renames Einkauf "Beschaffung" and the
 * end event (both conflict with c1; the `.bpmn` merges in git, but is one whole-file conflict);
 * `scenario/ohne-crm` drops the CRM, which main's Einkauf starts to use (each side compiles, the
 * merge does not).
 */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    {
      ref: "main",
      parent: 0,
      files: { [EINKAUF_FILE]: MAIN_EINKAUF, [BPMN_FILE]: MAIN_BPMN, [PLM_FILE]: MAIN_PLM },
    },
    { ref: CLEAN, parent: 0, files: { [VERTRIEB_FILE]: department("vertrieb", "Vertrieb 2027") } },
    {
      ref: CONFLICTED,
      parent: 0,
      files: { [EINKAUF_FILE]: department("einkauf", "Beschaffung"), [BPMN_FILE]: SCENARIO_BPMN },
    },
    {
      ref: BROKEN,
      parent: 0,
      files: { [SYSTEMS_FILE]: 'system erp "ERP" {\n  category erp\n}\n' },
    },
  ],
  { answerRepeats: true, followRefs: true },
);

// An inherited error and a rename on a scenario: main holds PLM and master data naming two leading
// systems (C4V-MD-002, inherited); main then gives `plm` a level outside 0-4 (C4V-VAL-001). Both
// scenarios fork from c0 and rename `plm` to `teamcenter`: `scenario/teamcenter` through the app (a
// commit the test writes over REST, so `app_commits` names it), `scenario/gepusht` in a pushed
// commit whose message carries the trailer anyway.
const SYSTEMS_WITH_PLM = (plm: string, body = "") =>
  `${SYSTEMS}\nsystem ${plm} "PLM" {\n  category plm\n${body}}\n`;
const PLM_FILES = (plm: string): Record<string, string> => ({
  [SYSTEMS_FILE]: SYSTEMS_WITH_PLM(plm),
  "catalog/masterdata.c4v": `masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n    leading ${plm}\n  }\n}\n`,
});
const RENAMED = "scenario/teamcenter";
const PUSHED = "scenario/gepusht";
const seededRenamed = useSeededRepository(
  [
    { ref: "main", parent: null, files: { ...BASE, ...PLM_FILES("plm") } },
    { ref: RENAMED, at: 0 },
    {
      ref: PUSHED,
      parent: 0,
      files: PLM_FILES("teamcenter"),
      message: withTrailers("PLM heißt Teamcenter", {
        origin: "editor",
        renamedKeys: { "element:plm": "element:teamcenter" },
      }),
    },
    { ref: "main", parent: 0, files: { [SYSTEMS_FILE]: SYSTEMS_WITH_PLM("plm", "  level 9\n") } },
  ],
  { answerRepeats: true, followRefs: true },
);

const EXPERT = { name: "Erika Expert", email: "erika@example.invalid" };

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: unknown };
}

interface Fixture {
  readonly server: TestServer;
  readonly app: FastifyInstance;
  readonly repoPath: string;
  readonly workspace: GitWorkspace;
  readonly expertId: string;
  readonly expertCookie: string;
  head(ref: string): Promise<string>;
  conflicts(ref: string, headers?: Record<string, string>, from?: string): Promise<Answer>;
  preview(ref: string, body: object, headers?: Record<string, string>): Promise<Answer>;
  refresh(ref: string, body: object, headers?: Record<string, string>): Promise<Answer>;
}

async function setup(
  seed: () => SeededRepository = seeded,
  options: { runner?: GitRunner; grants?: GrantSource } = {},
): Promise<Fixture> {
  const { repoPath, workspace } = await seed().copy(
    options.runner ? { runner: options.runner } : {},
  );
  const server = await startServer({
    config: { repoPath },
    deps: { workspace, ...(options.grants ? { grants: options.grants } : {}) },
  });
  const expert = await sessionFor(server, [{ role: "expert" }]);
  await server.db
    .update(users)
    .set({ displayName: EXPERT.name, email: EXPERT.email })
    .where(eq(users.id, expert.userId));
  const send = async (
    method: "GET" | "POST",
    url: string,
    headers: Record<string, string>,
    payload?: object,
    query?: Record<string, string>,
  ): Promise<Answer> => {
    const response = await server.app.inject({
      method,
      url,
      headers,
      ...(payload ? { payload } : {}),
      ...(query ? { query } : {}),
    });
    return { status: response.statusCode, body: response.json() };
  };
  const slugOf = (ref: string) => ref.slice("scenario/".length);
  const own = { cookie: expert.cookie };
  return {
    server,
    app: server.app,
    repoPath,
    workspace,
    expertId: expert.userId,
    expertCookie: expert.cookie,
    head: async (ref) => {
      const commit = await workspace.resolve(`refs/heads/${ref}`);
      if (commit === null) throw new Error(`No ${ref}`);
      return commit;
    },
    conflicts: (ref, headers = own, from) =>
      send(
        "GET",
        `/api/v1/scenarios/${slugOf(ref)}/refresh`,
        headers,
        undefined,
        from === undefined ? undefined : { from },
      ),
    preview: (ref, body, headers = own) =>
      send("POST", `/api/v1/scenarios/${slugOf(ref)}/refresh/preview`, headers, body),
    refresh: (ref, body, headers = own) =>
      send("POST", `/api/v1/scenarios/${slugOf(ref)}/refresh`, headers, body),
  };
}

/** The heads a refresh of `ref` names: the scenario's and main's, as the dialog read them. */
async function headsOf(fixture: Fixture, ref: string) {
  const [expectedHead, expectedMainHead] = await Promise.all([
    fixture.head(ref),
    fixture.head("main"),
  ]);
  return { expectedHead, expectedMainHead };
}

function refreshedOf(answer: Answer): RefreshedScenario {
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return RefreshedScenario.parse(answer.body);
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

/** Nothing of a refused refresh landed: both heads as they were, no audit row. */
async function expectUnrefreshed(
  fixture: Fixture,
  ref: string,
  heads: { readonly expectedHead: string; readonly expectedMainHead: string },
): Promise<void> {
  expect(await fixture.head(ref)).toBe(heads.expectedHead);
  expect(await fixture.head("main")).toBe(heads.expectedMainHead);
  expect(await refEvents(fixture.server)).toEqual([]);
}

const errorCodes = (findings: readonly { code: string; severity: string }[]) =>
  findings
    .filter((finding) => finding.severity === "error")
    .map((finding) => finding.code)
    .sort();

describe("a clean refresh from main", () => {
  test("one merge commit with both heads as parents, origin merge, audited; the fork compare then counts 0 base commits; again is 422", async () => {
    const fixture = await setup();
    const heads = await headsOf(fixture, CLEAN);
    const { expectedHead: head, expectedMainHead: main } = heads;

    // The dialog's reads: no conflicts, the files of each side, and the gate's verdict.
    const shown = await fixture.conflicts(CLEAN);
    expect(shown.status, JSON.stringify(shown.body)).toBe(200);
    expect(ScenarioConflicts.parse(shown.body)).toEqual({
      name: CLEAN,
      head,
      targetHead: main,
      mergeBase: seeded().commits[0],
      conflicts: [],
      proposalOnly: [VERTRIEB_FILE],
      bothChanged: [],
      targetOnly: [PLM_FILE, EINKAUF_FILE, BPMN_FILE].sort(),
    });
    const previewed = await fixture.preview(CLEAN, heads);
    expect(previewed.status, JSON.stringify(previewed.body)).toBe(200);
    const preview = ScenarioRefreshPreview.parse(previewed.body);
    // main's own error comes in with the refresh: new against the scenario, not against main.
    expect(preview).toMatchObject({ name: CLEAN, head, targetHead: main, canRefresh: true });
    expect(errorCodes(preview.introduced)).toEqual(["C4V-VAL-001"]);
    expect(preview.introducedErrors).toEqual([]);
    expect(await refEvents(fixture.server)).toEqual([]);

    const { name, commit, mainHead } = refreshedOf(await fixture.refresh(CLEAN, heads));
    expect([name, mainHead]).toEqual([CLEAN, main]);
    // The scenario moved, main did not; no rebase: the scenario head is the first parent.
    expect(await fixture.head(CLEAN)).toBe(commit);
    expect(await fixture.head("main")).toBe(main);
    const info = await fixture.workspace.readCommit(commit);
    expect(info?.parents).toEqual([head, main]);
    expect(info?.author).toMatchObject(EXPERT);
    // No C4visual-Proposal trailer: no proposal is merged.
    expect(info?.message).toMatch(
      /^Merge main into scenario\/vertrieb-2027\n\nC4visual-Origin: merge\n?$/,
    );
    const files = await fixture.workspace.readFiles(commit);
    expect([files.get(VERTRIEB_FILE), files.get(EINKAUF_FILE), files.get(PLM_FILE)]).toEqual([
      department("vertrieb", "Vertrieb 2027"),
      MAIN_EINKAUF,
      MAIN_PLM,
    ]);

    // One row, origin `merge`, the paths the merge changed on the scenario.
    expect(await refEvents(fixture.server)).toEqual([
      {
        origin: "merge",
        ref: CLEAN,
        oldCommit: head,
        newCommit: commit,
        actorId: fixture.expertId,
        tokenId: null,
        transport: "rest",
        details: {
          paths: [PLM_FILE, EINKAUF_FILE, BPMN_FILE].sort(),
          pathCount: 3,
        },
      },
    ]);

    // The banner's count: main gained nothing since the (new) fork point.
    const compared = await fixture.app.inject({
      method: "GET",
      url: "/api/v1/compare",
      query: { base: "main", head: CLEAN },
      headers: { cookie: fixture.expertCookie },
    });
    expect(compared.statusCode, compared.body).toBe(200);
    expect(CompareResponse.parse(compared.json())).toMatchObject({
      from: main,
      baseCommitsSinceFork: 0,
    });

    // Nothing to bring in now.
    const again = await fixture.refresh(CLEAN, { expectedHead: commit, expectedMainHead: main });
    expect([again.status, again.body.code, again.body.details]).toEqual([
      422,
      "invalid_changes",
      { reason: "up-to-date" },
    ]);
    const conflictsAfter = ScenarioConflicts.parse((await fixture.conflicts(CLEAN)).body);
    expect(conflictsAfter).toMatchObject({ mergeBase: main, conflicts: [], targetOnly: [] });
  });

  test("a scenario created at main's head is up to date (422); a missing scenario is 404, a bad slug 400", async () => {
    const fixture = await setup();
    const main = await fixture.head("main");
    const created = await fixture.app.inject({
      method: "POST",
      url: "/api/v1/scenarios",
      headers: { cookie: fixture.expertCookie },
      payload: { name: "frisch", from: "main" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const heads = { expectedHead: main, expectedMainHead: main };
    for (const answer of [
      await fixture.refresh("scenario/frisch", heads),
      await fixture.preview("scenario/frisch", heads),
    ]) {
      expect([answer.status, answer.body.code, answer.body.details]).toEqual([
        422,
        "invalid_changes",
        { reason: "up-to-date" },
      ]);
    }
    expect(await fixture.head("scenario/frisch")).toBe(main);

    for (const answer of [
      await fixture.refresh("scenario/gibt-es-nicht", heads),
      await fixture.preview("scenario/gibt-es-nicht", heads),
      await fixture.conflicts("scenario/gibt-es-nicht"),
    ]) {
      expect([answer.status, answer.body.code]).toEqual([404, "ref_not_found"]);
    }
    const bad = await fixture.refresh("scenario/ERP_2027", heads);
    expect([bad.status, bad.body.code]).toEqual([400, "bad_request"]);
  });
});

describe("compare-and-swap on both heads", () => {
  /** A copy whose git runs `race` (once) right before the next merge commit (two parents). */
  async function racing() {
    const state: { race: (() => Promise<unknown>) | null } = { race: null };
    const runner: GitRunner = {
      run: async (binary, gitDir, args, options) => {
        if (args[0] === "commit-tree" && args.filter((arg) => arg === "-p").length === 2) {
          const move = state.race;
          state.race = null;
          await move?.();
        }
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: processGitRunner.start,
    };
    const fixture = await setup(seeded, { runner });
    return { fixture, state, heads: await headsOf(fixture, CLEAN) };
  }

  test("a head the caller did not see is 409 ref_changed; a head moving inside the refresh lands nothing", async () => {
    const { fixture, state, heads } = await racing();
    const { expectedHead: head, expectedMainHead: main } = heads;
    const [c0] = seeded().commits as [string];

    // The caller's heads, checked first: nothing retries.
    const staleMain = await fixture.refresh(CLEAN, { ...heads, expectedMainHead: c0 });
    expect([staleMain.status, staleMain.body.code, staleMain.body.details]).toEqual([
      409,
      "ref_changed",
      { expected: c0, actual: main },
    ]);
    const staleScenario = await fixture.refresh(CLEAN, { ...heads, expectedHead: c0 });
    expect([staleScenario.status, staleScenario.body.code, staleScenario.body.details]).toEqual([
      409,
      "ref_changed",
      { expected: c0, actual: head },
    ]);
    const stalePreview = await fixture.preview(CLEAN, { ...heads, expectedMainHead: c0 });
    expect([stalePreview.status, stalePreview.body.code]).toEqual([409, "ref_changed"]);

    // main moves after every check, before the ref transaction.
    let movedMain = "";
    state.race = async () => {
      movedMain = await writeCommit(fixture.repoPath, {
        ref: "main",
        parent: main,
        files: { [EINKAUF_FILE]: department("einkauf", "Einkauf B") },
      });
    };
    const lostMain = await fixture.refresh(CLEAN, heads);
    expect([lostMain.status, lostMain.body.code, lostMain.body.details]).toEqual([
      409,
      "ref_changed",
      { expected: main, actual: movedMain },
    ]);
    expect(await fixture.head(CLEAN)).toBe(head);

    // The scenario moves inside the refresh (a save or a push).
    const headsNow = { expectedHead: head, expectedMainHead: movedMain };
    let movedScenario = "";
    state.race = async () => {
      movedScenario = await writeCommit(fixture.repoPath, {
        ref: CLEAN,
        parent: head,
        files: { [VERTRIEB_FILE]: department("vertrieb", "Vertrieb gepusht") },
      });
    };
    const lostScenario = await fixture.refresh(CLEAN, headsNow);
    expect([lostScenario.status, lostScenario.body.code, lostScenario.body.details]).toEqual([
      409,
      "ref_changed",
      { expected: head, actual: movedScenario },
    ]);
    expect(await fixture.head("main")).toBe(movedMain);
    expect(await refEvents(fixture.server)).toEqual([]);
  });
});

describe("conflicts", () => {
  test("refused without resolutions; shown with both sides; markers refused, a .bpmn takes a side only; resolved per file", async () => {
    const fixture = await setup();
    const heads = await headsOf(fixture, CONFLICTED);
    const { expectedHead: head, expectedMainHead: main } = heads;

    const refused = await fixture.refresh(CONFLICTED, heads);
    expect([refused.status, refused.body.code]).toEqual([409, "merge_conflict"]);
    expect(MergeConflictDetails.parse(refused.body.details)).toEqual({
      conflicts: [
        { path: EINKAUF_FILE, kind: "content" },
        { path: BPMN_FILE, kind: "content" },
      ].sort((a, b) => (a.path < b.path ? -1 : 1)),
    });
    const previewRefused = await fixture.preview(CONFLICTED, heads);
    expect([previewRefused.status, previewRefused.body.code]).toEqual([409, "merge_conflict"]);

    // The dialog: the scenario's side ("proposal") and main's ("target"), git's markers.
    const shown = ScenarioConflicts.parse((await fixture.conflicts(CONFLICTED)).body);
    expect(shown).toMatchObject({
      name: CONFLICTED,
      head,
      targetHead: main,
      proposalOnly: [],
      bothChanged: [],
      targetOnly: [PLM_FILE],
    });
    const einkauf = shown.conflicts.find((conflict) => conflict.path === EINKAUF_FILE);
    expect(einkauf).toMatchObject({
      wholeFile: false,
      base: department("einkauf", "Einkauf"),
      proposal: department("einkauf", "Beschaffung"),
      target: MAIN_EINKAUF,
      files: { base: "text", proposal: "text", target: "text" },
    });
    expect(einkauf?.marked).toMatch(/^<{7} .*\n.*Beschaffung.*\n/m);
    expect(shown.conflicts.find((conflict) => conflict.path === BPMN_FILE)).toEqual({
      path: BPMN_FILE,
      kind: "content",
      wholeFile: true,
      base: BPMN(),
      proposal: SCENARIO_BPMN,
      target: MAIN_BPMN,
      files: { base: "text", proposal: "text", target: "text" },
      marked: null,
    });

    const bpmnTaken = { path: BPMN_FILE, take: "target" } as const;
    const withMarkers = await fixture.refresh(CONFLICTED, {
      ...heads,
      resolutions: [{ path: EINKAUF_FILE, content: einkauf?.marked ?? "" }, bpmnTaken],
    });
    expect([withMarkers.status, withMarkers.body.code, withMarkers.body.details]).toEqual([
      422,
      "invalid_resolution",
      { reason: "conflict-markers", path: EINKAUF_FILE },
    ]);
    const bpmnEdited = await fixture.refresh(CONFLICTED, {
      ...heads,
      resolutions: [
        { path: EINKAUF_FILE, take: "proposal" },
        { path: BPMN_FILE, content: BPMN("Anfrage", "Fertig") },
      ],
    });
    expect([bpmnEdited.status, bpmnEdited.body.details]).toEqual([
      422,
      { reason: "whole-file", path: BPMN_FILE },
    ]);
    const unresolved = await fixture.refresh(CONFLICTED, { ...heads, resolutions: [bpmnTaken] });
    expect([unresolved.status, unresolved.body.details]).toEqual([
      422,
      { reason: "unresolved", path: EINKAUF_FILE },
    ]);
    await expectUnrefreshed(fixture, CONFLICTED, heads);

    // Per file: an edited text for the Einkauf, main's side for the .bpmn.
    const edited = department("einkauf", "Beschaffung und Logistik", "erp\n  uses crm");
    const resolutions = [
      { path: EINKAUF_FILE, content: edited.replaceAll("\n", "\r\n") },
      bpmnTaken,
    ];
    const previewed = ScenarioRefreshPreview.parse(
      (await fixture.preview(CONFLICTED, { ...heads, resolutions })).body,
    );
    expect(previewed.canRefresh).toBe(true);
    const { commit } = refreshedOf(await fixture.refresh(CONFLICTED, { ...heads, resolutions }));
    const info = await fixture.workspace.readCommit(commit);
    expect(info?.parents).toEqual([head, main]);
    const files = await fixture.workspace.readFiles(commit);
    // Stored with LF; the .bpmn is main's as it is.
    expect([files.get(EINKAUF_FILE), files.get(BPMN_FILE)]).toEqual([edited, MAIN_BPMN]);
    expect(await refEvents(fixture.server)).toMatchObject([
      { origin: "merge", ref: CONFLICTED, oldCommit: head, newCommit: commit },
    ]);
  });
});

describe("the gate against both heads", () => {
  test("an error new against both heads blocks the refresh; the preview names it; nothing lands", async () => {
    const fixture = await setup();
    const heads = await headsOf(fixture, BROKEN);

    const previewed = await fixture.preview(BROKEN, heads);
    expect(previewed.status, JSON.stringify(previewed.body)).toBe(200);
    const preview = ScenarioRefreshPreview.parse(previewed.body);
    expect(preview.canRefresh).toBe(false);
    // main's VAL-001 comes in and is main's; the dropped CRM main's Einkauf uses is new on both.
    expect(errorCodes(preview.introduced)).toEqual(["C4V-REF-001", "C4V-VAL-001"]);
    expect(errorCodes(preview.introducedErrors)).toEqual(["C4V-REF-001"]);

    const refused = await fixture.refresh(BROKEN, heads);
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    const { introduced } = refused.body.details as { introduced: { code: string }[] };
    expect(introduced.map((finding) => finding.code)).toEqual(["C4V-REF-001"]);
    await expectUnrefreshed(fixture, BROKEN, heads);
  });

  test("an edit of a non-conflicted file of the merge result fixes the error; the gate checks it again", async () => {
    const fixture = await setup();
    const heads = await headsOf(fixture, BROKEN);

    // The preview names main's Einkauf, which the error points to, with both texts.
    const blocked = ScenarioRefreshPreview.parse((await fixture.preview(BROKEN, heads)).body);
    expect(blocked.editable).toEqual([
      { path: EINKAUF_FILE, merged: MAIN_EINKAUF, target: MAIN_EINKAUF },
    ]);

    // Einkauf edited to use the ERP only: the gate passes, checked again on the edited result.
    const edited = department("einkauf", "Einkauf und Logistik");
    const body = { ...heads, resolutions: [{ path: EINKAUF_FILE, content: edited }] };
    const checked = ScenarioRefreshPreview.parse((await fixture.preview(BROKEN, body)).body);
    expect(checked).toMatchObject({ canRefresh: true, introducedErrors: [], editable: [] });
    // A side of a non-conflicted file is never taken; the source's head the caller saw counts.
    const taken = await fixture.refresh(BROKEN, {
      ...heads,
      resolutions: [{ path: EINKAUF_FILE, take: "target" }],
    });
    expect([taken.status, taken.body.details]).toEqual([
      422,
      { reason: "not-conflicted", path: EINKAUF_FILE },
    ]);
    const moved = await fixture.refresh(BROKEN, { ...body, expectedMainHead: heads.expectedHead });
    expect([moved.status, moved.body.code]).toEqual([409, "ref_changed"]);
    await expectUnrefreshed(fixture, BROKEN, heads);

    const { commit } = refreshedOf(await fixture.refresh(BROKEN, body));
    expect(await fixture.head(BROKEN)).toBe(commit);
    expect(await fixture.head("main")).toBe(heads.expectedMainHead);
    const files = await fixture.workspace.readFiles(commit);
    expect([files.get(EINKAUF_FILE), files.get(PLM_FILE)]).toEqual([edited, MAIN_PLM]);
    expect((await fixture.workspace.readCommit(commit))?.parents).toEqual([
      heads.expectedHead,
      heads.expectedMainHead,
    ]);
  });

  test("the scenario's renames from the audit log's app commits map main's errors; a pushed rename does not", async () => {
    const fixture = await setup(seededRenamed);
    const [c0] = seededRenamed().commits as [string];
    // The rename, written by the app onto the scenario: `app_commits` names its commit.
    const renamed = await fixture.app.inject({
      method: "POST",
      url: `/api/v1/refs/${encodeURIComponent(RENAMED)}/commits`,
      headers: { cookie: fixture.expertCookie },
      payload: {
        expectedParent: c0,
        changes: {
          upsert: Object.entries(PLM_FILES("teamcenter")).map(([path, content]) => ({
            path,
            content,
          })),
        },
        renamedKeys: { "element:plm": "element:teamcenter" },
        origin: "editor",
      },
    });
    expect(renamed.statusCode, renamed.body).toBe(201);

    // main's VAL-001 comes in on `teamcenter`: new against the scenario, main's through the rename.
    const mapped = await fixture.refresh(RENAMED, await headsOf(fixture, RENAMED));
    refreshedOf(mapped);

    // The same rename pushed: nothing maps, VAL-001 is new against both heads.
    const pushedHeads = await headsOf(fixture, PUSHED);
    const blocked = await fixture.refresh(PUSHED, pushedHeads);
    expect([blocked.status, blocked.body.code]).toEqual([422, "compile_errors"]);
    const { introduced } = blocked.body.details as { introduced: { code: string }[] };
    expect(introduced.map((finding) => finding.code)).toEqual(["C4V-VAL-001"]);
    expect(await fixture.head(PUSHED)).toBe(pushedHeads.expectedHead);
  });
});

describe("a refresh from another scenario", () => {
  /** The heads a refresh of `ref` from the scenario `from` names, with `from` in the body. */
  async function sourceHeadsOf(fixture: Fixture, ref: string, from: string) {
    const [expectedHead, expectedMainHead] = await Promise.all([
      fixture.head(ref),
      fixture.head(from),
    ]);
    return { from, expectedHead, expectedMainHead };
  }

  test("the source's head is the second parent, main and the source stay; a moved source is 409, itself is up to date, a missing one 404, a snapshot 400", async () => {
    const fixture = await setup();
    const main = await fixture.head("main");
    const body = await sourceHeadsOf(fixture, CLEAN, CONFLICTED);
    const { expectedHead: head, expectedMainHead: source } = body;

    // The dialog's reads against the source: its files, not main's.
    const shown = await fixture.conflicts(CLEAN, undefined, CONFLICTED);
    expect(shown.status, JSON.stringify(shown.body)).toBe(200);
    expect(ScenarioConflicts.parse(shown.body)).toEqual({
      name: CLEAN,
      head,
      targetHead: source,
      mergeBase: seeded().commits[0],
      conflicts: [],
      proposalOnly: [VERTRIEB_FILE],
      bothChanged: [],
      targetOnly: [BPMN_FILE, EINKAUF_FILE].sort(),
    });
    const preview = ScenarioRefreshPreview.parse((await fixture.preview(CLEAN, body)).body);
    expect(preview).toMatchObject({ name: CLEAN, head, targetHead: source, canRefresh: true });
    expect(errorCodes(preview.introduced)).toEqual([]);

    // main's head where the source's is expected: the source's compare-and-swap refuses it.
    const stale = await fixture.refresh(CLEAN, { ...body, expectedMainHead: main });
    expect([stale.status, stale.body.code, stale.body.details]).toEqual([
      409,
      "ref_changed",
      { expected: main, actual: source },
    ]);
    expect(await refEvents(fixture.server)).toEqual([]);

    const { name, commit, mainHead } = refreshedOf(await fixture.refresh(CLEAN, body));
    expect([name, mainHead]).toEqual([CLEAN, source]);
    expect(await fixture.head(CLEAN)).toBe(commit);
    expect([await fixture.head(CONFLICTED), await fixture.head("main")]).toEqual([source, main]);
    const info = await fixture.workspace.readCommit(commit);
    expect(info?.parents).toEqual([head, source]);
    expect(info?.message).toMatch(
      /^Merge scenario\/beschaffung into scenario\/vertrieb-2027\n\nC4visual-Origin: merge\n?$/,
    );
    const files = await fixture.workspace.readFiles(commit);
    expect([files.get(VERTRIEB_FILE), files.get(EINKAUF_FILE), files.get(PLM_FILE)]).toEqual([
      department("vertrieb", "Vertrieb 2027"),
      department("einkauf", "Beschaffung"),
      undefined,
    ]);
    expect(await refEvents(fixture.server)).toEqual([
      {
        origin: "merge",
        ref: CLEAN,
        oldCommit: head,
        newCommit: commit,
        actorId: fixture.expertId,
        tokenId: null,
        transport: "rest",
        details: { paths: [BPMN_FILE, EINKAUF_FILE].sort(), pathCount: 2 },
      },
    ]);

    // Nothing to bring in now; a scenario holds itself already.
    for (const answer of [
      await fixture.refresh(CLEAN, { ...body, expectedHead: commit }),
      await fixture.refresh(CONFLICTED, { ...body, expectedHead: source }),
    ]) {
      expect([answer.status, answer.body.code, answer.body.details]).toEqual([
        422,
        "invalid_changes",
        { reason: "up-to-date" },
      ]);
    }

    const gone = { ...body, expectedHead: commit, from: "scenario/gibt-es-nicht" };
    for (const answer of [
      await fixture.refresh(CLEAN, gone),
      await fixture.preview(CLEAN, gone),
      await fixture.conflicts(CLEAN, undefined, gone.from),
    ]) {
      expect([answer.status, answer.body.code]).toEqual([404, "ref_not_found"]);
    }
    for (const from of ["snapshot/ist-2026", "proposal/1"]) {
      for (const answer of [
        await fixture.refresh(CLEAN, { ...body, from }),
        await fixture.conflicts(CLEAN, undefined, from),
      ]) {
        expect([answer.status, answer.body.code], from).toEqual([400, "bad_request"]);
      }
    }
    expect(await fixture.head(CLEAN)).toBe(commit);
  });

  test("conflicts with the source are resolved per file as from main; an error new against both heads blocks", async () => {
    const fixture = await setup();
    // A scenario at main's head: its Einkauf uses the CRM and its .bpmn renamed the first task.
    const created = await fixture.app.inject({
      method: "POST",
      url: "/api/v1/scenarios",
      headers: { cookie: fixture.expertCookie },
      payload: { name: "logistik", from: "main" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const LOGISTIK = "scenario/logistik";
    const body = await sourceHeadsOf(fixture, CONFLICTED, LOGISTIK);
    const { expectedHead: head, expectedMainHead: source } = body;

    const refused = await fixture.refresh(CONFLICTED, body);
    expect([refused.status, refused.body.code]).toEqual([409, "merge_conflict"]);
    const shown = ScenarioConflicts.parse(
      (await fixture.conflicts(CONFLICTED, undefined, LOGISTIK)).body,
    );
    expect(shown).toMatchObject({ head, targetHead: source, targetOnly: [PLM_FILE] });
    expect(shown.conflicts.map((conflict) => [conflict.path, conflict.target])).toEqual(
      [
        [BPMN_FILE, MAIN_BPMN],
        [EINKAUF_FILE, MAIN_EINKAUF],
      ].sort(([a], [b]) => ((a as string) < (b as string) ? -1 : 1)),
    );
    const resolutions = [
      { path: EINKAUF_FILE, take: "proposal" },
      { path: BPMN_FILE, take: "target" },
    ];
    const { commit } = refreshedOf(await fixture.refresh(CONFLICTED, { ...body, resolutions }));
    expect((await fixture.workspace.readCommit(commit))?.parents).toEqual([head, source]);
    expect(await fixture.head(LOGISTIK)).toBe(source);

    // The gate: main's VAL-001 comes in with the source and is the source's; the CRM the source's
    // Einkauf uses but the scenario dropped is new against both heads.
    const broken = await sourceHeadsOf(fixture, BROKEN, LOGISTIK);
    const preview = ScenarioRefreshPreview.parse((await fixture.preview(BROKEN, broken)).body);
    expect(preview.canRefresh).toBe(false);
    expect(errorCodes(preview.introducedErrors)).toEqual(["C4V-REF-001"]);
    const blocked = await fixture.refresh(BROKEN, broken);
    expect([blocked.status, blocked.body.code]).toEqual([422, "compile_errors"]);
    expect(await fixture.head(BROKEN)).toBe(broken.expectedHead);
  });
});

describe("rights", () => {
  test("KeyUsers, viewers, an interview grant, a token without commit, MCP and the interview get 403; nothing moves", async () => {
    const invitation: Grant = {
      actions: ["read", "propose"],
      department: "vertrieb",
      transport: "interview",
    };
    const invited = new Set<string>();
    const grants: GrantSource = async (userId) => (invited.has(userId) ? [invitation] : []);
    const fixture = await setup(seeded, { grants });
    const before = await refsOf(fixture.repoPath);
    const heads = await headsOf(fixture, CLEAN);

    const keyuser = await sessionFor(fixture.server, [{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await sessionFor(fixture.server, [{ role: "viewer" }]);
    const invitee = await sessionFor(fixture.server, []);
    invited.add(invitee.userId);
    invited.add(keyuser.userId);
    for (const [who, cookie] of [
      ["keyuser", keyuser.cookie],
      ["viewer", viewer.cookie],
      ["interview grant", invitee.cookie],
    ] as const) {
      for (const answer of [
        await fixture.conflicts(CLEAN, { cookie }),
        await fixture.preview(CLEAN, heads, { cookie }),
        await fixture.refresh(CLEAN, heads, { cookie }),
      ]) {
        expect([answer.status, answer.body.code], who).toEqual([403, "forbidden"]);
      }
    }

    // ADR-0024: an Expert's [read, propose] token reads the dialog but never refreshes.
    const { token } = await createApiToken(fixture.server.db, {
      userId: fixture.expertId,
      name: "scenario-refresh",
      expiresInDays: 1,
      scopes: ["read", "propose"],
    });
    const authorization = { authorization: `Bearer ${token}` };
    expect((await fixture.conflicts(CLEAN, authorization)).status).toBe(200);
    expect((await fixture.preview(CLEAN, heads, authorization)).status).toBe(200);
    const scoped = await fixture.refresh(CLEAN, heads, authorization);
    expect([scoped.status, scoped.body.code, scoped.body.details]).toEqual([
      403,
      "forbidden",
      { scope: "commit" },
    ]);

    // MCP and the interview never refresh a scenario (ADR-0013): the service refuses an Expert's
    // principal built for either transport, before anything is read.
    const untouched: RefreshScenarioDependencies = {
      models: {
        resolve: () => Promise.reject(new Error("resolved a ref")),
        readCompiled: () => Promise.reject(new Error("compiled")),
        compileTree: () => Promise.reject(new Error("compiled")),
        compileResolved: () => Promise.reject(new Error("compiled")),
        commitMerge: () => Promise.reject(new Error("committed")),
      },
      workspace: () => Promise.reject(new Error("read the repository")),
      limits: { maxFiles: 500, maxBytes: 1_000 },
      appCommits: () => Promise.reject(new Error("read the app commits")),
    };
    const expertId = await userWith(fixture.server, [{ role: "expert" }]);
    for (const transport of ["mcp", "interview"] satisfies Transport[]) {
      const principal = principalFromAuth(
        { userId: expertId, role: "expert", departments: [] },
        transport,
      );
      const input = { principal, transport, slug: "vertrieb-2027", ...heads };
      for (const attempt of [
        refreshScenario(untouched, { ...input, author: EXPERT }),
        previewScenarioRefresh(untouched, input),
        scenarioConflicts(untouched, input),
      ]) {
        await expect(attempt, transport).rejects.toMatchObject({
          code: "forbidden",
          details: { reason: "transport" },
        });
      }
    }

    expect(await refsOf(fixture.repoPath)).toEqual(before);
    expect(await refEvents(fixture.server)).toEqual([]);
  });
});
