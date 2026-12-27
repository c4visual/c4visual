import { execFileSync } from "node:child_process";
import {
  CommitChangesResponse,
  CompileErrorsDetails,
  type FileChanges,
  InvalidChangesDetails,
  type ROUTES,
  type RouteInput,
} from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { principalFromAuth } from "../src/auth/permissions.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import { commitChanges } from "../src/write/commit-changes.ts";
import { type SeededRepository, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, type TestServerOptions, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// `POST /api/v1/refs/:ref/commits` (ADR-0021) on real git: the base carries C4V-MD-002 (two
// leading systems for `material.dispo`), an inherited error that must never block a save.

const SYSTEMS = (erp = "erp") =>
  `system ${erp} "ERP" {\n  category erp\n}\nsystem plm "PLM" {\n  category plm\n}\n`;
const MASTERDATA = (erp = "erp", extra = "") =>
  `masterData material "Material" {\n  group dispo "Dispo" {\n    leading ${erp}\n    leading plm\n  }\n${extra}}\n`;
/** A second group with two leading systems: one more C4V-MD-002. */
const BROKEN_GROUP = '  group einkauf "Einkauf" {\n    leading erp\n    leading plm\n  }\n';
const CRM = 'system crm "CRM" {\n  category crm\n}\n';

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS(),
  "catalog/masterdata.c4v": MASTERDATA(),
};

/** BASE without the inherited error: what a first save onto an empty main may write. */
const CLEAN: Readonly<Record<string, string>> = {
  ...BASE,
  "catalog/masterdata.c4v":
    'masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n  }\n}\n',
};

type CommitBody = RouteInput<typeof ROUTES.commitChanges>["body"];

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function post(
  app: FastifyInstance,
  cookie: string,
  ref: string,
  body: CommitBody | Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/refs/${encodeURIComponent(ref)}/commits`,
    headers: { cookie },
    payload: body,
  });
  return { status: response.statusCode, body: response.json() };
}

function upserts(files: Readonly<Record<string, string>>): FileChanges["upsert"] {
  return Object.entries(files).map(([path, content]) => ({ path, content }));
}

// Every test but the last two compiles, on the test's thread.
const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });

/**
 * The repositories of the tests, seeded once per file with one `git fast-import` each and copied
 * per test: no `git init`, seed commit or open check in a test. `based`: BASE on `main`
 * and `scenario/erp-2027` (one commit); `withCrm`: BASE and `catalog/crm.c4v` on `main`; `empty`:
 * no commit; `withModule` below.
 */
const based = useSeededRepository([
  { ref: "main", parent: null, files: BASE },
  { ref: "scenario/erp-2027", at: 0 },
]);
const withCrm = useSeededRepository([
  { ref: "main", parent: null, files: { ...BASE, "catalog/crm.c4v": CRM } },
]);
const empty = useSeededRepository([]);
/** ERP with a module, so a rename has a part to carry along. */
const systemsWithModule = (erp: string) =>
  SYSTEMS(erp).replace("  category erp\n", '  category erp\n  module x "X" {\n  }\n');
/** BASE on `main` with {@link systemsWithModule}. */
const withModule = useSeededRepository([
  {
    ref: "main",
    parent: null,
    files: { ...BASE, "catalog/systems.c4v": systemsWithModule("erp") },
  },
]);

/** A copy of `seeded` and a server on it; `base`: the seed's first commit. */
async function serverOn(
  seeded: () => SeededRepository,
  options: TestServerOptions = {},
): Promise<{ server: TestServer; repository: GitWorkspace; base: string }> {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({
    ...options,
    config: { ...options.config, repoPath },
    deps: { ...options.deps, workspace },
  });
  return { server, repository: workspace, base: seeded().commits[0] ?? "" };
}

/** What git itself reads as the trailers of a commit message. */
function gitTrailers(message: string): string {
  return execFileSync("git", ["interpret-trailers", "--parse"], { input: message }).toString();
}

describe("commitChanges", () => {
  test(
    "commits onto main as the user with a default message, the trailer, the cache and the audit",
    async () => {
      const events: RefUpdateEvent[] = [];
      const { server, repository } = await serverOn(empty, {
        deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
      });
      const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);

      // The first save onto a main that does not exist yet: every error would be new.
      const first = await post(server.app, cookie, "main", {
        expectedParent: null,
        changes: { upsert: upserts(CLEAN) },
        origin: "editor",
      });
      expect(first.status).toBe(201);
      const created = CommitChangesResponse.parse(first.body);
      expect(created.files).toEqual(
        Object.keys(CLEAN)
          .sort()
          .map((path) => ({ path, change: "added" })),
      );

      // An unchanged upsert is neither committed nor listed.
      const second = await post(server.app, cookie, "main", {
        expectedParent: created.commit,
        changes: {
          upsert: [
            { path: "catalog/systems.c4v", content: `${SYSTEMS()}${CRM}` },
            { path: "catalog/organization.c4v", content: CLEAN["catalog/organization.c4v"] ?? "" },
          ],
        },
        origin: "bpmn",
      });
      expect(second.status).toBe(201);
      expect(second.body).toEqual({
        ref: "main",
        commit: expect.any(String),
        files: [{ path: "catalog/systems.c4v", change: "modified" }],
      });
      const commit = second.body.commit as string;

      const info = await repository.readCommit(commit);
      expect(info?.parents).toEqual([created.commit]);
      expect(info?.author.email).toBe(`${userId}@users.c4visual.invalid`);
      expect(info?.message).toBe(
        "Process editor save to main: 1 modified\n\nmodified: catalog/systems.c4v\n\n" +
          "C4visual-Origin: bpmn\n",
      );
      expect(gitTrailers(info?.message ?? "")).toBe("C4visual-Origin: bpmn\n");
      expect((await repository.readCommit(created.commit))?.message).toMatch(
        /^Editor save to main: 4 added\n\nadded: c4visual\.json\n[\s\S]*\nC4visual-Origin: editor\n$/,
      );

      // The staged compile is the new commit's cached result: reading it compiles nothing.
      const compiles = server.app.models.cacheStats.compiles;
      const model = await server.app.inject({
        method: "GET",
        url: `/api/v1/refs/${commit}/model`,
        headers: { cookie },
      });
      expect(model.statusCode).toBe(200);
      expect(model.json().model.elements["element:crm"]).toBeDefined();
      expect(server.app.models.cacheStats.compiles).toBe(compiles);

      const actor = { userId, tokenId: null, transport: "rest" };
      expect(events).toEqual([
        {
          type: "ref-update",
          actor,
          origin: "editor",
          ref: "main",
          old: null,
          new: created.commit,
          paths: Object.keys(CLEAN).sort(),
        },
        {
          type: "ref-update",
          actor,
          origin: "bpmn",
          ref: "main",
          old: created.commit,
          new: commit,
          paths: ["catalog/systems.c4v"],
        },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "deletes files, and a rename as delete plus upsert keeps the moved file's inherited error",
    async () => {
      const { server, repository, base } = await serverOn(withCrm);
      const { cookie } = await sessionFor(server, [{ role: "admin" }]);

      const moved = await post(server.app, cookie, "main", {
        expectedParent: base,
        changes: {
          upsert: [{ path: "catalog/stammdaten.c4v", content: MASTERDATA() }],
          delete: ["catalog/masterdata.c4v"],
        },
        message: "Move the Stammdaten",
        origin: "editor",
      });
      expect(moved).toMatchObject({
        status: 201,
        body: {
          files: [
            { path: "catalog/masterdata.c4v", change: "deleted" },
            { path: "catalog/stammdaten.c4v", change: "added" },
          ],
        },
      });
      const afterMove = moved.body.commit as string;

      // The inherited C4V-MD-002 does not block a change elsewhere.
      const deleted = await post(server.app, cookie, "main", {
        expectedParent: afterMove,
        changes: { delete: ["catalog/crm.c4v"] },
        origin: "editor",
      });
      expect(deleted).toMatchObject({
        status: 201,
        body: { files: [{ path: "catalog/crm.c4v", change: "deleted" }] },
      });
      const commit = deleted.body.commit as string;
      expect([...(await repository.readFiles(commit)).keys()]).toEqual([
        "c4visual.json",
        "catalog/organization.c4v",
        "catalog/stammdaten.c4v",
        "catalog/systems.c4v",
      ]);
      expect((await repository.readCommit(afterMove))?.message).toBe(
        "Move the Stammdaten\n\nC4visual-Origin: editor\n",
      );
      expect((await repository.readCommit(commit))?.message).toBe(
        "Editor save to main: 1 deleted\n\ndeleted: catalog/crm.c4v\n\n" +
          "C4visual-Origin: editor\n",
      );
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "renamedKeys: a rename of an element with an inherited error passes, with the trailers",
    async () => {
      const { server, repository, base } = await serverOn(withModule);
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const changes = {
        upsert: [
          { path: "catalog/systems.c4v", content: systemsWithModule("sap") },
          { path: "catalog/masterdata.c4v", content: MASTERDATA("sap") },
        ],
      };

      // Typed by hand, without renamedKeys, the finding on the renamed element counts as new.
      const unmapped = await post(server.app, cookie, "main", {
        expectedParent: base,
        changes,
        origin: "editor",
      });
      expect(unmapped).toMatchObject({ status: 422, body: { code: "compile_errors" } });
      const details = CompileErrorsDetails.parse(unmapped.body.details);
      expect(details.introduced.map((d) => [d.code, d.target])).toEqual([
        ["C4V-MD-002", "data:material.dispo"],
      ]);

      // Keys the change does not rename are refused before the gate: a part nobody
      // declared, and a pair onto a key the base declares already. Main stays.
      for (const [renamedKeys, check] of [
        [{ "element:erp": "element:sap", "element:erp.y": "element:sap.y" }, "from-not-declared"],
        [{ "element:erp": "element:plm" }, "to-declared-before"],
      ] as const) {
        const refused = await post(server.app, cookie, "main", {
          expectedParent: base,
          changes,
          renamedKeys,
          origin: "editor",
        });
        expect([refused.status, refused.body.code]).toEqual([422, "invalid_changes"]);
        expect(InvalidChangesDetails.parse(refused.body.details)).toMatchObject({
          reason: "invalid-renamed-key",
          check,
        });
      }
      expect(await server.app.models.resolve("main")).toBe(base);

      const renamed = await post(server.app, cookie, "main", {
        expectedParent: base,
        changes,
        renamedKeys: { "element:erp": "element:sap", "element:erp.x": "element:sap.x" },
        message: "Rename ERP to SAP",
        origin: "editor",
      });
      expect(renamed.status).toBe(201);
      const message = (await repository.readCommit(renamed.body.commit as string))?.message ?? "";
      expect(message).toBe(
        "Rename ERP to SAP\n\nC4visual-Origin: editor\n" +
          "C4visual-Renamed-Key: element:erp -> element:sap\n" +
          "C4visual-Renamed-Key: element:erp.x -> element:sap.x\n",
      );
      expect(gitTrailers(message)).toBe(
        "C4visual-Origin: editor\n" +
          "C4visual-Renamed-Key: element:erp -> element:sap\n" +
          "C4visual-Renamed-Key: element:erp.x -> element:sap.x\n",
      );
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "refuses an introduced error, a stale parent and a missing scenario; main stays",
    async () => {
      const events: RefUpdateEvent[] = [];
      const { server, base } = await serverOn(based, {
        deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
      });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);

      const broken = await post(server.app, cookie, "main", {
        expectedParent: base,
        changes: {
          upsert: [{ path: "catalog/masterdata.c4v", content: MASTERDATA("erp", BROKEN_GROUP) }],
        },
        origin: "editor",
      });
      expect(broken).toMatchObject({ status: 422, body: { code: "compile_errors" } });
      expect(
        CompileErrorsDetails.parse(broken.body.details).introduced.map((d) => [d.code, d.target]),
      ).toEqual([["C4V-MD-002", "data:material.einkauf"]]);

      const stale = "0".repeat(40);
      const change = { upsert: [{ path: "catalog/crm.c4v", content: CRM }] };
      expect(
        await post(server.app, cookie, "main", {
          expectedParent: stale,
          changes: change,
          origin: "editor",
        }),
      ).toEqual({
        status: 409,
        body: {
          code: "ref_changed",
          message: expect.any(String),
          details: { expected: stale, actual: base },
        },
      });
      // A first save while main already exists.
      expect(
        await post(server.app, cookie, "main", {
          expectedParent: null,
          changes: change,
          origin: "editor",
        }),
      ).toMatchObject({ status: 409, body: { details: { expected: null, actual: base } } });
      expect(
        await post(server.app, cookie, "scenario/erp-2028", {
          expectedParent: null,
          changes: change,
          origin: "editor",
        }),
      ).toMatchObject({ status: 404, body: { code: "ref_not_found" } });
      // Proposal refs take commits through commitToProposal; tags take none.
      for (const ref of ["proposal/1", "snapshot/ist-2026-q4"]) {
        expect(
          await post(server.app, cookie, ref, {
            expectedParent: base,
            changes: change,
            origin: "editor",
          }),
          ref,
        ).toMatchObject({ status: 400, body: { code: "bad_request" } });
      }

      expect(await server.app.models.resolve("main")).toBe(base);
      // No ref moved.
      expect(events).toEqual([]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a scenario takes commits; a race on its head is ref_changed",
    async () => {
      const { server, base } = await serverOn(based);
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const body = {
        expectedParent: base,
        changes: { upsert: [{ path: "catalog/crm.c4v", content: CRM }] },
        origin: "editor",
      } as const;
      const [a, b] = await Promise.all([
        post(server.app, cookie, "scenario/erp-2027", body),
        post(server.app, cookie, "scenario/erp-2027", {
          ...body,
          changes: { upsert: [{ path: "catalog/crm2.c4v", content: CRM.replace("crm", "crm2") }] },
        }),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const winner = a.status === 201 ? a : b;
      expect(await server.app.models.resolve("scenario/erp-2027")).toBe(winner.body.commit);
      // main stays on the seed.
      expect(await server.app.models.resolve("main")).toBe(base);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "refuses unusable change sets: invalid_changes and 413; a whole emoji is text",
    async () => {
      const { server, repository, base } = await serverOn(based, {
        config: { upload: { maxBytes: 1024, maxFiles: 2 } },
      });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const refused = async (changes: Record<string, unknown>) =>
        post(server.app, cookie, "main", { expectedParent: base, changes, origin: "editor" });

      expect(await refused({ upsert: [{ path: "../x.c4v", content: "" }] })).toMatchObject({
        status: 422,
        body: { code: "invalid_changes", details: { reason: "unsafe-path", path: "../x.c4v" } },
      });
      expect(await refused({ upsert: [{ path: "notes.txt", content: "" }] })).toMatchObject({
        status: 422,
        body: { code: "invalid_changes", details: { reason: "not-workspace-file" } },
      });
      expect(await refused({ delete: ["catalog/missing.c4v"] })).toMatchObject({
        status: 422,
        body: {
          code: "invalid_changes",
          details: { reason: "missing-delete", path: "catalog/missing.c4v" },
        },
      });
      expect(
        await refused({ upsert: upserts({ "catalog/systems.c4v": SYSTEMS() }) }),
      ).toMatchObject({
        status: 422,
        body: { code: "invalid_changes", details: { reason: "no-changes" } },
      });
      expect(await refused({})).toMatchObject({
        status: 422,
        body: { code: "invalid_changes", details: { reason: "no-changes" } },
      });
      expect(
        await refused({ delete: ["catalog/a.c4v", "catalog/b.c4v", "catalog/c.c4v"] }),
      ).toEqual({
        status: 413,
        body: {
          code: "payload_too_large",
          message: expect.any(String),
          details: { limit: "maxFiles", maxBytes: 1024, maxFiles: 2 },
        },
      });
      expect(
        await refused({ upsert: [{ path: "catalog/big.c4v", content: "x".repeat(1025) }] }),
      ).toMatchObject({ status: 413, body: { details: { limit: "maxBytes" } } });
      // A lone surrogate (half an emoji) cannot be stored as UTF-8: refused, not written as U+FFFD.
      expect(
        await refused({
          upsert: [{ path: "catalog/crm.c4v", content: CRM.replace('"CRM"', '"CRM \ud83c"') }],
        }),
      ).toMatchObject({
        status: 422,
        body: {
          code: "invalid_changes",
          details: { reason: "not-unicode", path: "catalog/crm.c4v" },
        },
      });
      expect(await server.app.models.resolve("main")).toBe(base);

      // The whole emoji is text: committed as it is.
      const crm = CRM.replace('"CRM"', '"CRM \u{1f3ed}"');
      const saved = await refused({ upsert: [{ path: "catalog/crm.c4v", content: crm }] });
      expect(saved).toMatchObject({
        status: 201,
        body: { files: [{ path: "catalog/crm.c4v", change: "added" }] },
      });
      const files = await repository.readFiles(saved.body.commit as string);
      expect(files.get("catalog/crm.c4v")).toBe(crm);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "compares, compiles and commits a change set as git stores it: no leading BOM, LF",
    async () => {
      const { server, base } = await serverOn(based);
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const save = (files: Readonly<Record<string, string>>) =>
        post(server.app, cookie, "main", {
          expectedParent: base,
          changes: { upsert: upserts(files) },
          origin: "editor",
        });
      const windows = (text: string) => `﻿${text.replaceAll("\n", "\r\n")}`;

      // The head's text with a BOM and CRLF line endings is the head's text: nothing changes.
      expect(await save({ "catalog/systems.c4v": windows(SYSTEMS()) })).toMatchObject({
        status: 422,
        body: { code: "invalid_changes", details: { reason: "no-changes" } },
      });

      // A new file is written without the BOM and with LF, and the compile cached for the commit
      // is the one of the text git returns.
      const saved = await save({
        "catalog/systems.c4v": windows(SYSTEMS()),
        "catalog/crm.c4v": windows(CRM),
      });
      expect(saved).toMatchObject({
        status: 201,
        body: { files: [{ path: "catalog/crm.c4v", change: "added" }] },
      });
      const commit = saved.body.commit as string;
      const models = server.app.models;
      expect(await models.listFiles(commit)).toContainEqual({
        path: "catalog/crm.c4v",
        size: Buffer.byteLength(CRM, "utf8"),
      });
      expect(await models.compiledCommit(commit)).toEqual(
        await models.compileFiles(await models.readFiles(commit), []),
      );

      // A move of an unchanged file sent with a BOM and CRLF is a move: its inherited
      // C4V-MD-002 does not block, as with LF.
      const moved = await post(server.app, cookie, "main", {
        expectedParent: commit,
        changes: {
          upsert: upserts({ "catalog/stammdaten.c4v": windows(MASTERDATA()) }),
          delete: ["catalog/masterdata.c4v"],
        },
        origin: "editor",
      });
      expect(moved, JSON.stringify(moved.body)).toMatchObject({
        status: 201,
        body: {
          files: [
            { path: "catalog/masterdata.c4v", change: "deleted" },
            { path: "catalog/stammdaten.c4v", change: "added" },
          ],
        },
      });
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "refuses a path Windows cannot check out and a case twin; such a file can be moved away",
    async () => {
      const { server, repository, base } = await serverOn(based);
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const save = async (changes: Record<string, unknown>, expectedParent = base) =>
        post(server.app, cookie, "main", { expectedParent, changes, origin: "editor" });
      const unsafe = (path: string) => ({
        status: 422,
        body: { code: "invalid_changes", details: { reason: "unsafe-path", path } },
      });

      // Device names, characters Windows forbids, a space before a slash: `git clone` would fail
      // on Windows with "error: invalid path" for the whole tree.
      for (const path of [
        "departments/con/con.c4v",
        "catalog/aux.c4v",
        "catalog/COM1.c4v",
        "catalog/was ist das?.c4v",
        "catalog/neu /crm.c4v",
      ]) {
        expect(await save({ upsert: [{ path, content: CRM }] }), path).toMatchObject(unsafe(path));
      }
      // A case twin of a file of main: Windows and macOS check out one of the two.
      expect(await save({ upsert: [{ path: "catalog/Systems.c4v", content: CRM }] })).toMatchObject(
        unsafe("catalog/Systems.c4v"),
      );
      expect(await server.app.models.resolve("main")).toBe(base);

      // Changing only the letter case is a move: the old path is deleted in the same save.
      const moved = await save({
        upsert: [{ path: "catalog/Systems.c4v", content: SYSTEMS() }],
        delete: ["catalog/systems.c4v"],
      });
      expect(moved.status).toBe(201);
      const head = moved.body.commit as string;
      expect([...(await repository.readFiles(head)).keys()]).toContain("catalog/Systems.c4v");
      // The twin is judged against the tree the save results in, here the new spelling.
      expect(
        await save({ upsert: [{ path: "catalog/systems.c4v", content: CRM }] }, head),
      ).toMatchObject(unsafe("catalog/systems.c4v"));
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "the text of a document is saved with the origin of the forms, which vouches for nothing else",
    async () => {
      const events: RefUpdateEvent[] = [];
      const { server, base } = await serverOn(based, {
        deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
      });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const body = {
        expectedParent: base,
        changes: { upsert: upserts({ "catalog/anleitungen/erp.md": "# ERP\n" }) },
        origin: "form",
      };
      const renamed = { ...body, renamedKeys: { "element:erp": "element:sap" } };
      expect((await post(server.app, cookie, "main", renamed)).status).toBe(400);
      expect(events).toEqual([]);
      expect((await post(server.app, cookie, "main", body)).status).toBe(201);
      expect(events).toMatchObject([
        { origin: "form", ref: "main", paths: ["catalog/anleitungen/erp.md"] },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test("viewers and keyusers get 403: KeyUsers propose instead", async () => {
    const { server } = await serverOn(empty);
    for (const grants of [
      [{ role: "viewer" as const }],
      [{ role: "keyuser" as const, department: "einkauf" }],
    ]) {
      const { cookie } = await sessionFor(server, grants);
      const answer = await post(server.app, cookie, "main", {
        expectedParent: null,
        changes: { upsert: [{ path: "departments/einkauf/tools.c4v", content: "" }] },
        origin: "editor",
      });
      expect(answer, grants[0]?.role).toMatchObject({ status: 403, body: { code: "forbidden" } });
    }
    expect(await server.app.models.resolve("main")).toBeNull();
  });

  test("authorizeChange decides before git: token scope, role and paths", async () => {
    const { server } = await serverOn(empty);
    const deps = { models: server.app.models, limits: { maxBytes: 1024, maxFiles: 10 } };
    const input = {
      ref: "main",
      expectedParent: null,
      changes: { upsert: [{ path: "catalog/crm.c4v", content: CRM }], delete: [] },
      origin: "editor" as const,
      author: { name: "Test", email: "test@example.invalid" },
    };
    const principal = (role: "keyuser" | "expert", scopes?: ("read" | "propose" | "commit")[]) =>
      principalFromAuth(
        { userId: "u1", role, departments: role === "keyuser" ? ["einkauf"] : [], scopes },
        "rest",
      );
    // An Expert's [read, propose] token never commits (ADR-0024).
    await expect(
      commitChanges(deps, { ...input, principal: principal("expert", ["read", "propose"]) }),
    ).rejects.toMatchObject({ code: "forbidden", details: { reason: "token-scope" } });
    // A KeyUser never commits, also not within the own department.
    await expect(
      commitChanges(deps, {
        ...input,
        principal: principal("keyuser"),
        changes: { upsert: [{ path: "departments/einkauf/x.c4v", content: "" }], delete: [] },
      }),
    ).rejects.toMatchObject({ code: "forbidden", details: { reason: "role" } });
    expect(await server.app.models.resolve("main")).toBeNull();
  });
});
