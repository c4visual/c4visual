import {
  CompareResponse,
  diffChangeCount,
  EditPreview,
  ProposalReview,
  type ReviewDiagnostics,
} from "@c4visual/api-contract";
import { type ApplyResult, applyOperations, type CompileResult, compile } from "@c4visual/engine";
import type { EditOperation } from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { insertAuditEvent, pruneAuditEvents } from "../src/audit/store.ts";
import { appCommits, auditEvents, directCommitIntents } from "../src/db/schema.ts";
import { databaseAppCommits } from "../src/model/app-commits.ts";
import type { ApplyOperationsFunction, CompileFunction } from "../src/model/model-service.ts";
import { appCommitsAmong } from "../src/proposals/store.ts";
import { withTrailers } from "../src/write/trailers.ts";
import { refsOf, type SeededRepository, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServerOptions, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// `GET /api/v1/compare` on real git: the semantic diff of two refs, from
// the fork point (`fork`, the default) or as given (`direct`), from the compile cache.

const system = (key: string, name: string) => `system ${key} "${name}" {\n  category erp\n}\n`;

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/systems.c4v": system("erp", "ERP"),
};

const RENAMED_BY_HAND = withTrailers("ERP heißt SAP (gepusht)", {
  origin: "editor",
  renamedKeys: { "element:erp": "element:sap" },
});

/**
 * main: c0 (ERP), c1 (+ PLM), c2 (+ DMS); the snapshot `ist-2026-q3` on c0; `scenario/erp-2027`
 * forks from c0 and adds MES; `scenario/pushed` renames ERP to SAP in a commit the app did not
 * write (a push), whose message carries a renamed-key trailer anyway; `scenario/orphan` shares no
 * history with main; `scenario/skala` forks from c0 and adds only a value scale.
 */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: FILES },
    { ref: "main", parent: 0, files: { "catalog/plm.c4v": system("plm", "PLM") } },
    { ref: "main", parent: 1, files: { "catalog/dms.c4v": system("dms", "DMS") } },
    { tag: "snapshot/ist-2026-q3", at: 0, message: "Ist-Stand Q3\n" },
    { ref: "scenario/erp-2027", parent: 0, files: { "catalog/mes.c4v": system("mes", "MES") } },
    {
      ref: "scenario/pushed",
      parent: 0,
      files: { "catalog/systems.c4v": system("sap", "SAP") },
      message: RENAMED_BY_HAND,
    },
    { ref: "scenario/orphan", parent: null, files: FILES },
    {
      ref: "scenario/settings",
      parent: 0,
      files: {
        "c4visual.json": '{ "dslVersion": "0", "currency": "USD", "fiscalYearStart": 4 }\n',
      },
    },
    {
      ref: "scenario/skala",
      parent: 0,
      files: { "catalog/scales.c4v": 'propertyScale criticality "niedrig", "hoch"\n' },
    },
  ],
  { answerRepeats: true, followRefs: true },
);

// A review-queue `mapLocal`: Einkauf's local `ablage` is the second leading system of its
// local `liste.kopf` (C4V-MD-002 on main, an inherited error); mapped onto the catalog's `dms`,
// the error stays, now naming `dms`. Only the planner's renamed key `ablage -> dms` maps it (a
// client naming the pair is refused: `dms` existed before), so the compare shows it as inherited.
const EINKAUF = "departments/einkauf/einkauf.c4v";
const einkauf = (second: string, local: string) => `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses erp, ${second}
  }
${local}
  local masterData liste "Lieferantenliste" {
    group kopf "Kopf" {
      leading erp
      leading ${second}
    }
  }
}
`;
const ABLAGE = '\n  local system ablage "Ablage" {\n    category share\n  }\n';
const MAP_FILES: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": `${system("erp", "ERP")}${system("dms", "DMS")}`,
  [EINKAUF]: einkauf("ablage", ABLAGE),
};
const mapToDms: EditOperation = {
  op: "mapLocal",
  local: "element:einkauf.ablage",
  target: "element:dms",
};
/** The map's result as a client writes it, the pair named in its trailer. */
const MAPPED_BY_HAND = withTrailers("Ablage ist das DMS", {
  origin: "editor",
  renamedKeys: { "element:einkauf.ablage": "element:dms" },
});

/**
 * main: c0 (MAP_FILES); `scenario/abloese` on c0; `scenario/by-hand` and `scenario/by-push` fork
 * from c0 with the map's result in one commit each, both messages with the trailer
 * `ablage -> dms`. Which origin wrote them, the tests record in the audit log.
 */
const mapSeed = useSeededRepository(
  [
    { ref: "main", parent: null, files: MAP_FILES },
    { ref: "scenario/abloese", at: 0 },
    ...["by-hand", "by-push"].map((name) => ({
      ref: `scenario/${name}`,
      parent: 0,
      files: { [EINKAUF]: einkauf("dms", "") },
      message: MAPPED_BY_HAND,
    })),
  ],
  { answerRepeats: true, followRefs: true },
);

// A recorded move (as in the proposal review): main has C4V-MD-002 (two leading
// systems for `material.dispo`) in `catalog/masterdata.c4v`. A save onto the scenario moves the
// file to `catalog/stammdaten.c4v` and edits it, so only its `C4visual-Moved-Path` trailer pairs
// the two paths (their content differs): with it the inherited error stays inherited.
const MASTERDATA = (extra = "") =>
  `masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n    leading plm\n  }\n}\n${extra}`;
const KUNDE = 'masterData kunde "Kunde" {\n  leading erp\n}\n';
const OLD_PATH = "catalog/masterdata.c4v";
const MOVED_PATH = "catalog/stammdaten.c4v";
const MOVE_FILES: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": `${system("erp", "ERP")}${system("plm", "PLM")}`,
  [OLD_PATH]: MASTERDATA(),
};
const RECORDED_MOVE = { [OLD_PATH]: MOVED_PATH } as const;

/**
 * main: c0 (MOVE_FILES), c1 (+ DMS, so main moved on); `scenario/stammdaten` on c0;
 * `scenario/pushed-move` forks from c0 with the move and edit in a commit the app did not write
 * (no audit row), whose message carries the moved-path trailer anyway.
 */
const moveSeed = useSeededRepository(
  [
    { ref: "main", parent: null, files: MOVE_FILES },
    { ref: "main", parent: 0, files: { "catalog/dms.c4v": system("dms", "DMS") } },
    {
      ref: "scenario/pushed-move",
      parent: 0,
      files: { [MOVED_PATH]: MASTERDATA(KUNDE) },
      delete: [OLD_PATH],
      message: withTrailers("Stammdaten verschoben (gepusht)", {
        origin: "editor",
        movedPaths: RECORDED_MOVE,
      }),
    },
    { ref: "scenario/stammdaten", at: 0 },
  ],
  { answerRepeats: true, followRefs: true },
);

const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });

// The servers compile and plan through a cache of the file (as test/proposal-comments.test.ts): the
// tests compile the same seeded commits again and again, and the mapLocal case plans the same
// operation on the same base three times (the preview, the commit's re-plan, the proposal's
// create). Both are pure; each result is computed once, on this thread. The servers' own compile
// caches still count their compiles (`cacheStats`).
const keyOf = (files: FileSet) => JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
const compiled = new Map<string, Promise<CompileResult>>();
const compileOnce: CompileFunction = (files) => {
  const key = keyOf(files);
  let result = compiled.get(key);
  if (result === undefined) {
    result = compile(files);
    compiled.set(key, result);
  }
  return result;
};
const planned = new Map<string, Promise<ApplyResult>>();
const planOnce: ApplyOperationsFunction = (files, operations, options) => {
  // `base` only spares the planner a compile; the result is the same without it.
  if (options?.interview !== undefined || options?.extraChanges !== undefined)
    return applyOperations(files, operations, options);
  const key = JSON.stringify([keyOf(files), operations]);
  let result = planned.get(key);
  if (result === undefined) {
    result = applyOperations(files, operations, options);
    planned.set(key, result);
  }
  return result;
};

/** A server on a copy of the seeded repository; `shared`: on the seed itself (read-only tests). */
async function serverOn(
  repository: () => SeededRepository,
  options: TestServerOptions & { readonly shared?: boolean } = {},
) {
  const { repoPath, workspace } = options.shared ? repository().shared : await repository().copy();
  const server = await startServer({
    ...options,
    config: { ...options.config, repoPath },
    deps: { compile: compileOnce, applyOperations: planOnce, ...options.deps, workspace },
  });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  return { server, cookie };
}

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function compare(
  app: FastifyInstance,
  cookie: string,
  query: Readonly<Record<string, string>>,
): Promise<Answer> {
  const response = await app.inject({
    method: "GET",
    url: "/api/v1/compare",
    query: { ...query },
    headers: { cookie },
  });
  return { status: response.statusCode, body: response.json() };
}

async function compared(
  app: FastifyInstance,
  cookie: string,
  query: Readonly<Record<string, string>>,
): Promise<CompareResponse> {
  const answer = await compare(app, cookie, query);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  const parsed = CompareResponse.parse(answer.body);
  // These semantic-only fixtures have no drawing changes; their model count is unchanged.
  expect(parsed.diagrams).toEqual([]);
  expect(parsed.changeCount).toBe(diffChangeCount(parsed.diff));
  return parsed;
}

const keys = (entries: readonly { readonly key: string }[]) => entries.map((entry) => entry.key);

describe("GET /api/v1/compare", () => {
  test("fork shows only the scenario's changes after main moved; direct compares as given", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    const [c0, , c2, , scenario] = seeded().commits;

    const fork = await compared(server.app, cookie, {
      base: "main",
      head: "scenario/erp-2027",
    });
    expect(fork).toMatchObject({
      mode: "fork",
      base: { ref: "main", commit: c2 },
      head: { ref: "scenario/erp-2027", commit: scenario },
      mergeBase: c0,
      from: c0,
      changeCount: 1,
      baseCommitsSinceFork: 2,
    });
    expect(keys(fork.diff.added)).toEqual(["element:mes"]);
    // The findings MES brings; none of main's since the fork.
    expect(new Set(fork.diagnosticsDelta.introduced.map((d) => d.target))).toEqual(
      new Set(["element:mes"]),
    );
    expect(fork.diagnosticsDelta.resolved).toEqual([]);
    expect([fork.diff.removed, fork.diff.changed]).toEqual([[], []]);
    expect(fork.names).toMatchObject({ "element:mes": "MES" });

    // Direct: main's own additions since the fork are removals from main's point of view.
    const direct = await compared(server.app, cookie, {
      base: "main",
      head: "scenario/erp-2027",
      mode: "direct",
    });
    expect(direct).toMatchObject({ mode: "direct", mergeBase: c0, from: c2, changeCount: 3 });
    expect(direct.baseCommitsSinceFork).toBe(2);
    expect(keys(direct.diff.added)).toEqual(["element:mes"]);
    expect(keys(direct.diff.removed)).toEqual(["element:dms", "element:plm"]);
    // Removed elements are named from the "from" side.
    expect(direct.names).toMatchObject({ "element:dms": "DMS", "element:plm": "PLM" });

    // The date of the commit each compares from: the branch point's, then main's head's.
    const { workspace } = seeded().shared;
    expect(fork.fromCommittedAt).toBe((await workspace.readCommit(c0 as string))?.committer.date);
    expect(direct.fromCommittedAt).toBe((await workspace.readCommit(c2 as string))?.committer.date);
  });

  test("a snapshot against main, both ways, by name or commit id", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    const [c0, , c2] = seeded().commits as [string, string, string];

    const ofSnapshot = await compared(server.app, cookie, {
      base: "snapshot/ist-2026-q3",
      head: "main",
      mode: "direct",
    });
    expect(ofSnapshot).toMatchObject({
      base: { ref: "snapshot/ist-2026-q3", commit: c0 },
      head: { ref: "main", commit: c2 },
      mergeBase: c0,
      from: c0,
      changeCount: 2,
      baseCommitsSinceFork: 0,
    });
    expect(keys(ofSnapshot.diff.added)).toEqual(["element:dms", "element:plm"]);

    // Fork mode onto an ancestor: the snapshot changes nothing since the fork; main gained two.
    const onto = await compared(server.app, cookie, { base: "main", head: "snapshot/ist-2026-q3" });
    expect(onto).toMatchObject({
      mergeBase: c0,
      from: c0,
      changeCount: 0,
      baseCommitsSinceFork: 2,
    });

    // Commit ids work as refs do.
    const byId = await compared(server.app, cookie, { base: c0, head: c2, mode: "direct" });
    expect(byId).toMatchObject({ base: { ref: c0 }, changeCount: 2 });
  });

  test("without a common history fork mode refuses and direct mode compares", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    const [, , c2, , , , orphan] = seeded().commits;
    const unrelated = await compare(server.app, cookie, { base: "main", head: "scenario/orphan" });
    expect([unrelated.status, unrelated.body.code]).toEqual([422, "unrelated_histories"]);
    const apart = await compared(server.app, cookie, {
      base: "main",
      head: "scenario/orphan",
      mode: "direct",
    });
    expect(apart).toMatchObject({
      head: { commit: orphan },
      mergeBase: null,
      from: c2,
      baseCommitsSinceFork: null,
      changeCount: 2,
    });
  });

  test("an unknown ref is 404 and a repeated call compiles nothing", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    const missing = "0123456789abcdef0123456789abcdef01234567";
    for (const [query, ref] of [
      [{ base: "scenario/nope", head: "main" }, "scenario/nope"],
      [{ base: "main", head: "snapshot/nope", mode: "direct" }, "snapshot/nope"],
      [{ base: missing, head: "main" }, missing],
    ] as const) {
      const answer = await compare(server.app, cookie, query);
      expect([answer.status, answer.body.code, answer.body.details]).toEqual([
        404,
        "ref_not_found",
        { ref },
      ]);
    }
    const bad = await compare(server.app, cookie, { base: "main", head: "main", mode: "merge" });
    expect([bad.status, bad.body.code]).toEqual([400, "bad_request"]);

    const query = { base: "main", head: "scenario/erp-2027", mode: "direct" };
    const first = await compared(server.app, cookie, query);
    const { compiles } = server.app.models.cacheStats;
    const again = await compared(server.app, cookie, query);
    expect(server.app.models.cacheStats.compiles).toBe(compiles);
    expect(again).toEqual(first);
  });

  test(
    "a scenario created from a snapshot: a rename the app wrote counts as one change",
    async () => {
      const { server, cookie } = await serverOn(seeded);
      const { cookie: expert } = await sessionFor(server, [{ role: "expert" }]);
      const [c0] = seeded().commits;
      const created = await server.app.inject({
        method: "POST",
        url: "/api/v1/scenarios",
        headers: { cookie: expert },
        payload: { name: "from-q3", from: "snapshot/ist-2026-q3" },
      });
      expect(created.statusCode).toBe(201);
      const renamed = await server.app.inject({
        method: "POST",
        url: `/api/v1/refs/${encodeURIComponent("scenario/from-q3")}/commits`,
        headers: { cookie: expert },
        payload: {
          expectedParent: c0,
          changes: { upsert: [{ path: "catalog/systems.c4v", content: system("sap", "SAP") }] },
          renamedKeys: { "element:erp": "element:sap" },
          origin: "editor",
        },
      });
      expect(renamed.statusCode, renamed.body).toBe(201);
      const head = (renamed.json() as { commit: string }).commit;

      // Fork: the rename alone, one changed element with its key and name changes.
      const fork = await compared(server.app, cookie, { base: "main", head: "scenario/from-q3" });
      expect(fork).toMatchObject({
        head: { commit: head },
        from: c0,
        changeCount: 1,
        baseCommitsSinceFork: 2,
      });
      expect([fork.diff.added, fork.diff.removed]).toEqual([[], []]);
      expect(fork.diff.changed).toEqual([
        {
          key: "element:sap",
          kind: "system",
          fields: [
            { type: "value", path: ["key"], before: "element:erp", after: "element:sap" },
            { type: "value", path: ["name"], before: "ERP", after: "SAP" },
          ],
        },
      ]);
      expect(fork.names).toMatchObject({ "element:erp": "ERP", "element:sap": "SAP" });

      // Direct across the fork: main's additions are removals, the rename still counts once.
      const direct = await compared(server.app, cookie, {
        base: "main",
        head: "scenario/from-q3",
        mode: "direct",
      });
      expect(direct.changeCount).toBe(3);
      expect(keys(direct.diff.changed)).toEqual(["element:sap"]);
      expect(keys(direct.diff.removed)).toEqual(["element:dms", "element:plm"]);

      // Back onto the snapshot: the rename undone, again one changed element.
      const back = await compared(server.app, cookie, {
        base: "scenario/from-q3",
        head: "snapshot/ist-2026-q3",
        mode: "direct",
      });
      expect(back.changeCount).toBe(1);
      expect(back.diff.changed[0]).toMatchObject({
        key: "element:erp",
        fields: expect.arrayContaining([
          { type: "value", path: ["key"], before: "element:sap", after: "element:erp" },
        ]),
      });
    },
    UPLOAD_TIMEOUT,
  );

  // `app_commits` keeps the app's commits outside the audit retention.
  test("a direct rename recovers its provenance after a failed SQL record; an unmatched intent grants none", async () => {
    const { server } = await serverOn(seeded, {
      deps: {
        recordAppCommit: async () => {
          throw new Error("record temporarily unavailable");
        },
      },
    });
    const { cookie: expert } = await sessionFor(server, [{ role: "expert" }]);
    const scenario = seeded().commits[4] as string;
    const pushed = seeded().commits[5] as string;
    const renamed = await server.app.inject({
      method: "POST",
      url: "/api/v1/refs/scenario%2Ferp-2027/commits",
      headers: { cookie: expert },
      payload: {
        expectedParent: scenario,
        changes: { upsert: [{ path: "catalog/systems.c4v", content: system("sap", "SAP") }] },
        renamedKeys: { "element:erp": "element:sap" },
        origin: "editor",
      },
    });
    expect(renamed.statusCode, renamed.body).toBe(201);
    const { commit } = renamed.json() as { commit: string };
    expect(await server.db.select().from(appCommits)).toEqual([]);
    expect(await server.db.select().from(directCommitIntents)).toMatchObject([
      { commit, planned: false },
    ]);
    const receipts = async () =>
      [...(await refsOf(server.repoPath)).entries()].filter(([ref]) =>
        ref.startsWith("refs/c4visual/write/"),
      );
    expect(await receipts()).toEqual([[expect.any(String), commit]]);
    // A Git commit with a plausible trailer and a SQL intent without a matching CAS receipt.
    const unproven = { id: crypto.randomUUID(), commit: pushed, planned: true };
    await server.db.insert(directCommitIntents).values(unproven);
    await server.app.close();
    const restart = await startServer({ database: server, config: { repoPath: server.repoPath } });
    const { cookie } = await sessionFor(restart, [{ role: "viewer" }]);
    expect(
      (await compared(restart.app, cookie, { base: scenario, head: commit, mode: "direct" }))
        .changeCount,
    ).toBe(1);
    expect(await restart.db.select().from(appCommits)).toEqual([{ commit, planned: false }]);
    expect(await restart.db.select().from(directCommitIntents)).toEqual([unproven]);
    expect(await receipts()).toEqual([]);
    await restart.app.close();
    const again = await startServer({ database: server, config: { repoPath: server.repoPath } });
    await again.app.ready();
    expect(await again.db.select().from(appCommits)).toEqual([{ commit, planned: false }]);
    expect(await again.db.select().from(directCommitIntents)).toEqual([unproven]);
  });

  test("a direct write that loses its Git compare-and-swap leaves no trusted commit or intent", async () => {
    const { server } = await serverOn(seeded);
    const result = await server.app.models.commitFiles(
      {
        ref: "scenario/erp-2027",
        expectedParent: seeded().commits[0] as string,
        changes: {
          upsert: [{ path: "catalog/systems.c4v", content: system("sap", "SAP") }],
          delete: [],
        },
        author: { name: "Test", email: "test@example.invalid" },
        message: "Rename",
      },
      {
        origin: "editor",
        actor: { userId: crypto.randomUUID(), tokenId: null, transport: "rest" },
      },
    );
    expect(result.status).toBe("conflict");
    expect(
      [...(await refsOf(server.repoPath)).keys()].filter((ref) =>
        ref.startsWith("refs/c4visual/write/"),
      ),
    ).toEqual([]);
    expect(await server.db.select().from(appCommits)).toEqual([]);
    expect(await server.db.select().from(directCommitIntents)).toEqual([]);
  });
  test(
    "a rename the app wrote still counts as one change after the retention pruned its audit event",
    async () => {
      const { server, cookie } = await serverOn(seeded);
      const { cookie: expert } = await sessionFor(server, [{ role: "expert" }]);
      const [c0, , , , scenario, pushed] = seeded().commits as [
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      const renamed = await server.app.inject({
        method: "POST",
        url: `/api/v1/refs/${encodeURIComponent("scenario/erp-2027")}/commits`,
        headers: { cookie: expert },
        payload: {
          expectedParent: scenario,
          changes: { upsert: [{ path: "catalog/systems.c4v", content: system("sap", "SAP") }] },
          renamedKeys: { "element:erp": "element:sap" },
          origin: "editor",
        },
      });
      expect(renamed.statusCode, renamed.body).toBe(201);
      // The push's own audit event, as `git/receive.ts` records it: no app commit.
      await insertAuditEvent(server.db, {
        type: "ref-update",
        actor: { userId: crypto.randomUUID(), tokenId: null, transport: "git" },
        origin: "git",
        ref: "scenario/pushed",
        old: c0,
        new: pushed,
        paths: ["catalog/systems.c4v"],
      });
      // Every event older than the retention: the daily prune deletes them all.
      await server.db.update(auditEvents).set({ at: sql`now() - make_interval(days => 400)` });
      expect(await pruneAuditEvents(server.db, 365)).toBeGreaterThanOrEqual(2);
      expect(await server.db.select().from(auditEvents)).toEqual([]);

      const fork = await compared(server.app, cookie, { base: "main", head: "scenario/erp-2027" });
      expect(fork.changeCount).toBe(2);
      expect(keys(fork.diff.added)).toEqual(["element:mes"]);
      expect(fork.diff.removed).toEqual([]);
      expect(keys(fork.diff.changed)).toEqual(["element:sap"]);
      // The pushed trailer still counts as none.
      const push = await compared(server.app, cookie, { base: "main", head: "scenario/pushed" });
      expect([keys(push.diff.added), keys(push.diff.removed), push.diff.changed]).toEqual([
        ["element:sap"],
        ["element:erp"],
        [],
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  // A pushed commit's trailer is the client's (ADR-0021, ADR-0024), whatever its message says.
  test("a rename in a commit the app did not write is a removal and an addition", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    const pushed = await compared(server.app, cookie, { base: "main", head: "scenario/pushed" });
    expect(pushed.changeCount).toBe(2);
    expect([keys(pushed.diff.added), keys(pushed.diff.removed), pushed.diff.changed]).toEqual([
      ["element:sap"],
      ["element:erp"],
      [],
    ]);
  });
});

/** A `compare_refs` call over `POST /mcp` (stateless JSON): the tool's answer, or its error. */
async function compareOverMcp(
  app: FastifyInstance,
  cookie: string,
  args: Readonly<Record<string, string>>,
): Promise<{ readonly isError: boolean; readonly json: Record<string, unknown> }> {
  const response = await app.inject({
    method: "POST",
    url: "/mcp?lang=en",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      cookie,
    },
    payload: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "compare_refs", arguments: args },
    },
  });
  expect(response.statusCode, response.body).toBe(200);
  const { result } = response.json() as {
    result: { isError?: boolean; content: readonly { text: string }[] };
  };
  return { isError: result.isError === true, json: JSON.parse(result.content[0]?.text ?? "") };
}

// MCP's compare_refs answers the route's comparison: the same diff, findings, commits and
// names, in both modes, and the route's refusals as tool errors with stable codes.
describe("compare_refs over MCP", () => {
  test("returns the same diff as the compare route, fork and direct", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    for (const query of [
      { base: "main", head: "scenario/erp-2027", mode: "fork" },
      { base: "main", head: "scenario/erp-2027", mode: "direct" },
      { base: "main", head: "scenario/orphan", mode: "direct" },
    ]) {
      const route = await compared(server.app, cookie, query);
      const tool = await compareOverMcp(server.app, cookie, query);
      expect(tool.isError, JSON.stringify(tool.json)).toBe(false);
      expect(tool.json.diff).toEqual(route.diff);
      const { introduced, resolved } = tool.json.diagnosticsDelta as Record<
        string,
        readonly Record<string, unknown>[]
      >;
      const identity = (finding: {
        readonly code?: unknown;
        readonly severity?: unknown;
        readonly target?: unknown;
        readonly params?: unknown;
      }) =>
        [finding.code, finding.severity, finding.target, finding.params].map((part) =>
          JSON.stringify(part),
        );
      expect(introduced?.map(identity)).toEqual(route.diagnosticsDelta.introduced.map(identity));
      expect(resolved?.map(identity)).toEqual(route.diagnosticsDelta.resolved.map(identity));
      expect(tool.json).toMatchObject({
        mode: route.mode,
        base: route.base,
        head: route.head,
        from: route.from,
        fromCommittedAt: route.fromCommittedAt,
        changeCount: route.changeCount,
        names: route.names,
      });
      expect(tool.json.mergeBase).toBe(route.mergeBase ?? undefined);
      expect(tool.json.baseCommitsSinceFork).toBe(route.baseCommitsSinceFork ?? undefined);
    }
  });

  test("a scenario that changes only a value scale counts one change, on the route and over MCP", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    const query = { base: "main", head: "scenario/skala", mode: "fork" };
    const route = await compared(server.app, cookie, query);
    // No element differs, yet the diff is not empty: the chip reads "1 Änderung".
    expect(route.diff).toEqual({
      added: [],
      removed: [],
      changed: [],
      propertyScales: [{ property: "criticality", change: "added", after: ["niedrig", "hoch"] }],
    });
    expect(route.changeCount).toBe(1);
    const tool = await compareOverMcp(server.app, cookie, query);
    expect(tool.isError, JSON.stringify(tool.json)).toBe(false);
    expect(tool.json).toMatchObject({ changeCount: 1, diff: route.diff });
    // Seen from the scenario, main lacks the scale: removed.
    const back = await compared(server.app, cookie, {
      base: "scenario/skala",
      head: "main",
      mode: "direct",
    });
    expect(back.diff.propertyScales).toEqual([
      { property: "criticality", change: "removed", before: ["niedrig", "hoch"] },
    ]);
    expect(back.changeCount).toBe(3);
  });

  test("workspace settings alone count as changes on the route and over MCP", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    const query = { base: "main", head: "scenario/settings", mode: "fork" };
    const route = await compared(server.app, cookie, query);
    expect(route.diff).toEqual({
      added: [],
      removed: [],
      changed: [],
      workspaceSettings: [
        { setting: "currency", before: "EUR", after: "USD" },
        { setting: "fiscalYearStart", before: 1, after: 4 },
      ],
    });
    expect(route.changeCount).toBe(2);
    const tool = await compareOverMcp(server.app, cookie, query);
    expect(tool.isError, JSON.stringify(tool.json)).toBe(false);
    expect(tool.json).toMatchObject({ changeCount: 2, diff: route.diff });
  });

  test("an unknown ref and unrelated histories are tool errors with stable codes", async () => {
    const { server, cookie } = await serverOn(seeded, { shared: true });
    const errors = [];
    const calls: readonly Readonly<Record<string, string>>[] = [
      { head: "scenario/nope" },
      { base: "snapshot/nope", head: "main", mode: "direct" },
      { head: "scenario/../main" },
      { head: "scenario/orphan" },
    ];
    for (const args of calls) {
      const answer = await compareOverMcp(server.app, cookie, args);
      expect(answer.isError).toBe(true);
      errors.push(answer.json.error);
    }
    expect(errors).toEqual([
      { code: "unknown_ref", message: 'Unknown ref "scenario/nope". Call list_refs for the refs.' },
      { code: "unknown_ref", message: 'Unknown ref "snapshot/nope". Call list_refs for the refs.' },
      {
        code: "unknown_ref",
        message: 'Unknown ref "scenario/../main". Call list_refs for the refs.',
      },
      {
        code: "unrelated_histories",
        message:
          '"main" and "scenario/orphan" share no history, so there is no branch point; compare them with mode "direct".',
      },
    ]);
  });
});

describe("GET /api/v1/compare: the renamed keys of a mapLocal", () => {
  const errorsOf = (findings: ReviewDiagnostics["introduced"]) =>
    findings
      .filter((finding) => finding.severity === "error")
      .map((finding) => [finding.code, finding.target]);

  test(
    "a review-queue mapLocal committed to a scenario has the delta of the same map's proposal review",
    async () => {
      const { server, cookie } = await serverOn(mapSeed);
      const { cookie: expert } = await sessionFor(server, [{ role: "expert" }]);
      const [c0] = mapSeed().commits as [string];
      const post = async (url: string, payload: Record<string, unknown>) => {
        const response = await server.app.inject({
          method: "POST",
          url,
          headers: { cookie: expert },
          payload,
        });
        return { status: response.statusCode, body: response.json() as Record<string, unknown> };
      };

      // Straight onto the scenario: one commit with origin review (commitEdits).
      const edits = `/api/v1/refs/${encodeURIComponent("scenario/abloese")}/edits`;
      const preview = await post(`${edits}/preview`, { operations: [mapToDms] });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      const { planHash, renamedKeys } = EditPreview.parse(preview.body);
      expect(renamedKeys).toEqual({ "element:einkauf.ablage": "element:dms" });
      const committed = await post(edits, { operations: [mapToDms], expectedHead: c0, planHash });
      expect(committed.status, JSON.stringify(committed.body)).toBe(200);

      // The same operation as a proposal onto main, and its review.
      const proposed = await post("/api/v1/proposals", {
        source: "operations",
        title: "Ablage ist das DMS",
        target: "main",
        base: c0,
        operations: [mapToDms],
      });
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      const reviewed = await server.app.inject({
        method: "GET",
        url: `/api/v1/proposals/${proposed.body.number as number}/review`,
        headers: { cookie: expert },
      });
      expect(reviewed.statusCode, reviewed.body).toBe(200);
      const review = ProposalReview.parse(reviewed.json());

      const scenario = await compared(server.app, cookie, {
        base: "main",
        head: "scenario/abloese",
      });
      expect(scenario).toMatchObject({ head: { commit: committed.body.commit }, from: c0 });
      expect(scenario.diagnosticsDelta).toEqual(review.diagnostics);
      // The inherited C4V-MD-002 follows the mapped key: neither introduced nor resolved.
      expect(errorsOf(scenario.diagnosticsDelta.introduced)).toEqual([]);
      expect(errorsOf(scenario.diagnosticsDelta.resolved)).toEqual([]);
      expect(scenario.diagnosticsDelta.resolved.map((finding) => finding.code)).toContain(
        "C4V-LOC-001",
      );
      // diff never counts a mapLocal as a rename: the local is removed.
      expect(keys(scenario.diff.removed)).toEqual(["element:einkauf.ablage"]);
    },
    UPLOAD_TIMEOUT,
  );

  test("renamed keys a client named (editor, push) are checked by renamedKeysProblem", async () => {
    const { server, cookie } = await serverOn(mapSeed, { shared: true });
    const [, , byHand, byPush] = mapSeed().commits as [string, string, string, string];
    const ref = (name: string) => `scenario/${name}`;
    const record = databaseAppCommits(server.db);
    await record({ commit: byHand, origin: "editor", ref: ref("by-hand"), pathCount: 1 });
    // A push is not the app's: the port records nothing for it.
    await record({ commit: byPush, origin: "git", ref: ref("by-push"), pathCount: 1 });

    const md002 = [["C4V-MD-002", "data:einkauf.liste.kopf"]];
    for (const name of ["by-hand", "by-push"]) {
      // The pair maps onto an element declared before: refused, so the error counts as new.
      const { diagnosticsDelta } = await compared(server.app, cookie, {
        base: "main",
        head: ref(name),
      });
      expect(errorsOf(diagnosticsDelta.introduced), name).toEqual(md002);
      expect(errorsOf(diagnosticsDelta.resolved), name).toEqual(md002);
    }
  });
});

describe("GET /api/v1/compare: recorded moves", () => {
  const md002 = (findings: ReviewDiagnostics["introduced"]) =>
    findings
      .filter((finding) => finding.code === "C4V-MD-002")
      .map((finding) => [finding.target, finding.source?.file]);

  test(
    "an app commit that moves and edits a file keeps its inherited finding inherited",
    async () => {
      const { server, cookie } = await serverOn(moveSeed);
      const { cookie: expert } = await sessionFor(server, [{ role: "expert" }]);
      const [c0] = moveSeed().commits as [string];
      const saved = await server.app.inject({
        method: "POST",
        url: `/api/v1/refs/${encodeURIComponent("scenario/stammdaten")}/commits`,
        headers: { cookie: expert },
        payload: {
          expectedParent: c0,
          changes: {
            upsert: [{ path: MOVED_PATH, content: MASTERDATA(KUNDE) }],
            delete: [OLD_PATH],
          },
          movedPaths: RECORDED_MOVE,
          origin: "editor",
        },
      });
      expect(saved.statusCode, saved.body).toBe(201);
      const head = (saved.json() as { commit: string }).commit;

      // Fork, direct onto the scenario across main's own commit, and direct back onto main (the
      // scenario's move undone): the inherited error is neither introduced nor resolved.
      const queries: Readonly<Record<string, string>>[] = [
        { base: "main", head: "scenario/stammdaten" },
        { base: "main", head: "scenario/stammdaten", mode: "direct" },
        { base: "scenario/stammdaten", head: "main", mode: "direct" },
      ];
      for (const query of queries) {
        const answer = await compared(server.app, cookie, query);
        const label = JSON.stringify(query);
        expect(answer.mergeBase, label).toBe(c0);
        expect(md002(answer.diagnosticsDelta.introduced), label).toEqual([]);
        expect(md002(answer.diagnosticsDelta.resolved), label).toEqual([]);
      }
      const fork = await compared(server.app, cookie, {
        base: "main",
        head: "scenario/stammdaten",
      });
      expect(fork).toMatchObject({ head: { commit: head }, from: c0 });
      expect(keys(fork.diff.added)).toEqual(["data:kunde"]);
    },
    UPLOAD_TIMEOUT,
  );

  // A pushed commit's trailer is the client's (ADR-0021, ADR-0024): the move pairs by content
  // only, so the inherited error counts as resolved at the old path and introduced at the new one.
  test("a move in a commit the app did not write maps nothing", async () => {
    const { server, cookie } = await serverOn(moveSeed, { shared: true });
    const { diagnosticsDelta } = await compared(server.app, cookie, {
      base: "main",
      head: "scenario/pushed-move",
    });
    expect(md002(diagnosticsDelta.introduced)).toEqual([["data:material.dispo", MOVED_PATH]]);
    expect(md002(diagnosticsDelta.resolved)).toEqual([["data:material.dispo", OLD_PATH]]);
  });
});

describe("appCommitsAmong", () => {
  test("only content writes through an app origin count", async () => {
    const { server } = await serverOn(seeded, { shared: true });
    const [c0, c1, c2, , scenario, pushed] = seeded().commits as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const record = databaseAppCommits(server.db);
    await record({ commit: c1, origin: "editor", ref: "main", pathCount: 1 });
    await record({ commit: c2, origin: "merge", ref: "main", pathCount: 1 });
    // A push, a ref set onto a commit, and a ref update without content.
    await record({ commit: pushed, origin: "git", ref: "main", pathCount: 1 });
    await record({ commit: c0, origin: "ref", ref: "main", pathCount: 0 });
    await record({ commit: scenario, origin: "form", ref: "main", pathCount: 0 });

    const found = await appCommitsAmong(server.db, [c0, c1, c2, scenario, pushed]);
    expect([...found].sort()).toEqual(
      [
        [c1, false],
        [c2, false],
      ].sort(),
    );
    expect(await appCommitsAmong(server.db, [])).toEqual(new Map());
  });
});

describe("appCommitsAmong: planned commits", () => {
  test("a form or review save straight onto main or a scenario is planned, nothing else", async () => {
    const { server } = await serverOn(seeded, { shared: true });
    const record = databaseAppCommits(server.db);
    const commit = (n: number) => n.toString(16).padStart(40, "0");
    const rows = [
      { origin: "form", ref: "main" },
      { origin: "review", ref: "scenario/erp-2027" },
      // A client may name form or review for a change set from files on a proposal.
      { origin: "form", ref: "proposal/3" },
      { origin: "review", ref: "proposal/3" },
      { origin: "editor", ref: "scenario/erp-2027" },
      { origin: "bpmn", ref: "main" },
      { origin: "upload", ref: "main" },
      { origin: "merge", ref: "main" },
    ] as const;
    for (const [index, row] of rows.entries()) {
      await record({ ...row, commit: commit(index + 1), pathCount: 1 });
    }
    // A commit written again as a client's change set is not planned, in either order.
    await record({ commit: commit(9), origin: "form", ref: "main", pathCount: 1 });
    await record({ commit: commit(9), origin: "editor", ref: "main", pathCount: 1 });
    await record({ commit: commit(10), origin: "editor", ref: "main", pathCount: 1 });
    await record({ commit: commit(10), origin: "form", ref: "main", pathCount: 1 });

    const commits = [...rows.keys(), 8, 9].map((index) => commit(index + 1));
    const found = await appCommitsAmong(server.db, commits);
    expect(commits.map((id) => found.get(id))).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});
