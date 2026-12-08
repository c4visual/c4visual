import {
  CommitUploadResponse,
  CompileErrorsDetails,
  MAX_REVIEW_ADDED_ELEMENTS,
  MAX_REVIEW_ADDED_JSON,
  ReviewAddedElements,
  UploadPreview,
  UploadRequest,
} from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { GitWorkspace } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { STAGED_UPLOADS_PER_USER, StagedUploads } from "../src/upload/staged-uploads.ts";
import { commitUpload, stageUpload } from "../src/upload/uploads.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { refsOf, useSeededRepository, writeCommit, writeCommits } from "./git-seed.ts";
import { login, sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import {
  commitStaged,
  countingCompile,
  filesBody,
  getJson,
  rawZipBase64,
  stage,
  UPLOAD_TIMEOUT,
  WORKSPACE_CONFIG,
  zipBase64,
} from "./model-fixtures.ts";

// Nearly every test here stages and commits through git, several times in some.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const ORGANIZATION = 'company muster "Muster GmbH" {\n}\n';
const systems = (...names: string[]) =>
  names.map((name) => `system ${name} "${name.toUpperCase()}" {\n  category erp\n}\n`).join("");
const EINKAUF = 'department einkauf "Einkauf" {\n  uses erp\n}\n';
const BROKEN = "system {\n";

const BASE = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": ORGANIZATION,
  "catalog/systems.c4v": systems("erp"),
  "departments/einkauf/einkauf.c4v": EINKAUF,
};

async function asAdmin(options: Parameters<typeof startServer>[0] = {}) {
  const server = await startServer(options);
  return { server, cookie: await login(server.app) };
}

// The tests that upload onto a workspace copy this repository instead of uploading BASE first
// (a git init and an upload's eight git processes and compile per test): `main` holds BASE,
// `scenario/x` points at it.
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    { ref: "scenario/x", at: 0 },
  ],
  { answerRepeats: true },
);

/** `asAdmin` on a copy of the seeded repository; `main` is its head of `main`. */
async function asAdminOnBase(options: Parameters<typeof startServer>[0] = {}) {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const admin = await asAdmin({
    ...options,
    config: { ...options.config, repoPath },
    deps: { ...options.deps, workspace },
  });
  return { ...admin, repository: workspace, main: commits[0] as string };
}

/** Stages and commits `files` onto `ref`; returns the new commit. */
async function upload(
  server: TestServer,
  cookie: string,
  files: Record<string, string>,
  ref = "main",
): Promise<string> {
  const staged = await stage(server.app, cookie, ref, filesBody(files));
  expect(staged.status, JSON.stringify(staged.body)).toBe(201);
  const committed = await commitStaged(server.app, cookie, ref, staged.body.id);
  expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  return committed.body.commit;
}

describe("roles", () => {
  test("viewers stage nothing, keyusers commit nothing (they propose); experts commit", async () => {
    const server = await startServer();
    for (const grants of [
      [{ role: "viewer" as const }],
      [{ role: "keyuser" as const, department: "einkauf" }],
    ]) {
      const { cookie } = await sessionFor(server, grants);
      // The keyuser is refused by its department scope: the workspace has catalog files.
      const staged = await stage(server.app, cookie, "main", filesBody(BASE));
      expect(staged).toMatchObject({ status: 403, body: { code: "forbidden" } });
      const committed = await commitStaged(server.app, cookie, "main", "abcdefgh12345678");
      expect(committed).toMatchObject({ status: 403, body: { code: "forbidden" } });
    }
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const staged = await stage(server.app, cookie, "main", filesBody(BASE));
    expect(staged.status).toBe(201);
    expect((await commitStaged(server.app, cookie, "main", staged.body.id)).status).toBe(200);
  });

  test("needs a session", async () => {
    const server = await startServer();
    const response = await server.app.inject({
      method: "POST",
      url: "/api/v1/refs/main/uploads",
      payload: filesBody(BASE),
    });
    expect(response.statusCode).toBe(401);
  });

  test("authorizeChange is checked on the paths too: keyusers propose, never commit (ADR-0021)", async () => {
    const server = await startServer();
    const deps = {
      models: server.app.models,
      staged: new StagedUploads({ ttlMs: 60_000, capacity: 4 }),
      limits: { maxBytes: 1_000_000, maxFiles: 100 },
      proposals: server.app.proposals,
    };
    // Keyusers stage for a proposal: within their departments only.
    const keyuser = { userId: "u1", role: "keyuser" as const, departments: ["einkauf"] };
    const own = UploadRequest.parse(filesBody({ "departments/einkauf/einkauf.c4v": EINKAUF }));
    await expect(
      stageUpload(deps, {
        uploader: keyuser,
        ref: "main",
        request: UploadRequest.parse(filesBody(BASE)),
      }),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "The upload changes files outside your departments",
      details: { reason: "department" },
    });
    const proposable = await stageUpload(deps, { uploader: keyuser, ref: "main", request: own });
    expect(proposable.files).toEqual([
      { path: "departments/einkauf/einkauf.c4v", change: "added" },
    ]);
    // A [read, propose] token of an expert stages (a preview writes nothing) but never commits
    // (ADR-0024).
    const proposer = {
      userId: "u2",
      role: "expert" as const,
      departments: [],
      scopes: ["read", "propose"] as const,
    };
    const workspace = UploadRequest.parse(filesBody(BASE));
    const preview = await stageUpload(deps, {
      uploader: proposer,
      ref: "main",
      request: workspace,
    });
    expect(preview.canCommit).toBe(true);
    await expect(
      commitUpload(deps, {
        uploader: proposer,
        ref: "main",
        uploadId: preview.id,
        author: { name: "u2", email: "u2@users.c4visual.invalid" },
      }),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "The API token lacks the scope commit",
      details: { reason: "token-scope", scope: "commit" },
    });
    const expert = { userId: "u3", role: "expert" as const, departments: [] };
    const staged = await stageUpload(deps, { uploader: expert, ref: "main", request: workspace });
    expect(staged.files.length).toBeGreaterThan(0);
    // The same user, a keyuser by the time it commits: authorizeChange runs again and refuses.
    const demoted = { userId: "u3", role: "keyuser" as const, departments: ["einkauf"] };
    await expect(
      commitUpload(deps, {
        uploader: demoted,
        ref: "main",
        uploadId: staged.id,
        author: { name: "u3", email: "u3@users.c4visual.invalid" },
      }),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "Your role may not commit an upload to main",
      details: { reason: "role" },
    });
    // A snapshot takes no upload (the route's schema refuses it before; authorizeChange as well).
    await expect(
      stageUpload(deps, { uploader: expert, ref: "snapshot/ist-2026", request: workspace }),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "snapshot/ist-2026 takes no commit of an upload",
      details: { reason: "ref" },
    });
  });
  test("an Expert [read] token stages an upload (scope read) and cannot commit it (ADR-0024)", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const created = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-tokens",
      headers: { cookie },
      payload: { name: "Upload preview", scopes: ["read"] },
    });
    expect(created.statusCode).toBe(201);
    const headers = { authorization: `Bearer ${created.json().token as string}` };
    const staged = await server.app.inject({
      method: "POST",
      url: "/api/v1/refs/main/uploads",
      headers,
      payload: filesBody(BASE),
    });
    expect(staged.statusCode, staged.body).toBe(201);
    const committed = await server.app.inject({
      method: "POST",
      url: `/api/v1/refs/main/uploads/${staged.json().id as string}/commit`,
      headers,
      payload: {},
    });
    expect(committed.statusCode).toBe(403);
    expect(committed.json()).toMatchObject({ code: "forbidden", details: { scope: "commit" } });
  });
});

describe("staging", () => {
  test("lays the files over the branch and diffs files and elements", async () => {
    const { server, cookie, repository, main: base } = await asAdminOnBase();

    const staged = await stage(
      server.app,
      cookie,
      "main",
      filesBody({
        "c4visual.json": WORKSPACE_CONFIG,
        "catalog/systems.c4v": systems("erp", "crm"),
        "catalog/capabilities.c4v": 'capability vertrieb "Vertrieb"\n',
        "docs/notes.md": "# not part of the workspace\n",
        "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf (neu)" {\n  uses erp\n}\n',
      }),
    );
    expect(staged.status).toBe(201);
    const preview = UploadPreview.parse(staged.body);
    expect(preview).toMatchObject({ ref: "main", baseCommit: base, canCommit: true });
    expect(preview.files).toEqual([
      { path: "c4visual.json", change: "unchanged" },
      { path: "catalog/capabilities.c4v", change: "added" },
      { path: "catalog/systems.c4v", change: "modified" },
      { path: "departments/einkauf/einkauf.c4v", change: "modified" },
    ]);
    expect(preview.ignored).toEqual(["docs/notes.md"]);
    expect(preview.elements).toEqual({
      added: ["capability:vertrieb", "element:crm"],
      removed: [],
      changed: ["org:einkauf"],
    });
    // The model's semantic diff, with the changed fields and their values.
    expect(preview.diff).toEqual({
      added: [
        { key: "capability:vertrieb", kind: "capability" },
        { key: "element:crm", kind: "system" },
      ],
      removed: [],
      changed: [
        {
          key: "org:einkauf",
          kind: "department",
          department: "org:einkauf",
          fields: [{ type: "value", path: ["name"], before: "Einkauf", after: "Einkauf (neu)" }],
        },
      ],
    });
    expect(Date.parse(preview.expiresAt)).toBeGreaterThan(Date.now());
    // Diagnostics are those of the whole overlaid workspace.
    const overlaid = await compile(
      new Map(
        Object.entries({
          ...BASE,
          "catalog/systems.c4v": systems("erp", "crm"),
          "catalog/capabilities.c4v": 'capability vertrieb "Vertrieb"\n',
          "departments/einkauf/einkauf.c4v":
            'department einkauf "Einkauf (neu)" {\n  uses erp\n}\n',
        }).sort(([a], [b]) => (a < b ? -1 : 1)),
      ),
    );
    expect(preview.diagnostics).toEqual(overlaid.diagnostics);
    // Names come from the staged compile: the department under its new name.
    expect(preview.names).toMatchObject({
      "capability:vertrieb": "Vertrieb",
      "element:crm": "CRM",
      "org:einkauf": "Einkauf (neu)",
    });
    for (const { target } of preview.diagnostics) {
      if (target !== undefined) {
        expect(preview.names[target]).toBe(overlaid.model.elements[target]?.name);
      }
    }
    expect([preview.parents, preview.steps]).toEqual([{}, {}]);

    // Nothing is written before the commit.
    expect(await repository.resolve("refs/heads/main")).toBe(base);
  });

  test("reports removed elements and ignores moves (provenance)", async () => {
    const { server, cookie, main } = await asAdminOnBase();
    await writeCommit(server.repoPath, {
      ref: "main",
      parent: main,
      files: { "catalog/systems.c4v": systems("erp", "crm") },
    });
    const staged = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": `// moved down\n\n${systems("erp")}` }),
    );
    expect(staged.body.elements).toEqual({ added: [], removed: ["element:crm"], changed: [] });
    expect(staged.body.diff).toEqual({
      added: [],
      removed: [{ key: "element:crm", kind: "system" }],
      changed: [],
    });
    // A removed element keeps the name it has on the branch.
    expect(staged.body.names).toMatchObject({ "element:crm": "CRM" });
  });

  test("normalizes line endings and a BOM like git does", async () => {
    const { server, cookie } = await asAdminOnBase();
    const crlf = `\uFEFF${systems("erp").replaceAll("\n", "\r\n")}`;
    const staged = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": crlf }),
    );
    expect(staged.body.files).toEqual([{ path: "catalog/systems.c4v", change: "unchanged" }]);
    expect(staged.body.canCommit).toBe(false);
  });

  test("blocks the commit of a workspace with errors", async () => {
    const { server, cookie } = await asAdminOnBase();
    const staged = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/broken.c4v": BROKEN }),
    );
    expect(staged.status).toBe(201);
    const preview = UploadPreview.parse(staged.body);
    expect(preview.canCommit).toBe(false);
    // The preview names the errors a commit is refused for: main had none, so all of them.
    const errors = preview.diagnostics.filter((d) => d.severity === "error");
    expect(errors.length).toBeGreaterThan(0);
    expect(preview.introduced).toEqual(errors);
    expect(preview.delta.introduced.filter((d) => d.severity === "error")).toEqual(errors);
    for (let attempt = 0; attempt < 2; attempt++) {
      const committed = await commitStaged(server.app, cookie, "main", staged.body.id);
      expect(committed).toMatchObject({ status: 422, body: { code: "compile_errors" } });
      const { introduced } = CompileErrorsDetails.parse(committed.body.details);
      expect(introduced).toEqual(preview.introduced);
      expect(
        introduced.every((d) => d.severity === "error" && d.source?.file === "catalog/broken.c4v"),
      ).toBe(true);
    }
  });

  test("an error the branch already has does not block an upload (write gate, ADR-0021)", async () => {
    const { server, cookie, main } = await asAdminOnBase();
    // main carries an error, committed past the gate (as a git client can).
    await writeCommit(server.repoPath, {
      ref: "main",
      parent: main,
      files: { "catalog/broken.c4v": BROKEN },
      message: "Broken base",
    });
    const staged = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": systems("erp", "crm") }),
    );
    const preview = UploadPreview.parse(staged.body);
    const inherited = preview.diagnostics.filter((d) => d.severity === "error");
    expect(inherited.length).toBeGreaterThan(0);
    expect(preview.canCommit).toBe(true);
    // The branch's own errors are neither introduced nor in the delta.
    expect(preview.introduced).toEqual([]);
    expect(preview.delta.introduced.filter((d) => d.severity === "error")).toEqual([]);
    expect(preview.delta.resolved).toEqual([]);
    const committed = await commitStaged(server.app, cookie, "main", staged.body.id);
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);

    // The same files again change nothing: nothing to commit, and still no new error.
    const again = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": systems("erp", "crm") }),
    );
    expect(again.body).toMatchObject({
      canCommit: false,
      introduced: [],
      delta: { introduced: [], resolved: [] },
    });
    expect(again.body.diagnostics).toEqual(preview.diagnostics);

    // Fixing the broken file resolves the branch's errors: the delta names them.
    const fixed = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/broken.c4v": systems("mes") }),
    );
    expect(fixed.body).toMatchObject({ canCommit: true, introduced: [] });
    expect(fixed.body.delta.resolved.filter((d) => d.severity === "error")).toEqual(inherited);
  });

  test("refuses to commit an upload that changes nothing", async () => {
    const { server, cookie } = await asAdminOnBase();
    const staged = await stage(server.app, cookie, "main", filesBody(BASE));
    expect(staged.body).toMatchObject({ canCommit: false, elements: { added: [], changed: [] } });
    const committed = await commitStaged(server.app, cookie, "main", staged.body.id);
    expect(committed).toMatchObject({
      status: 422,
      body: { code: "invalid_upload", details: { reason: "no-changes" } },
    });
  });

  test("shows the fields of added elements and names the elements they reference", async () => {
    const { server, cookie } = await asAdminOnBase();
    const staged = await stage(
      server.app,
      cookie,
      "main",
      filesBody({
        "catalog/systems.c4v": systems("erp", "crm"),
        "catalog/interfaces.c4v":
          'interface crm_erp crm -> erp "Kontakte" {\n  protocol rest\n  description "Kontakte ins ERP"\n}\n',
      }),
    );
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    const preview = UploadPreview.parse(staged.body);
    const added = preview.addedElements;
    if (added === undefined) throw new Error("no added-element snapshots");
    expect(ReviewAddedElements.parse(added)).toEqual(added);
    expect(added.truncated).toBe(false);
    // The same keys and order as the diff's added entries, from the staged compile.
    expect(added.items.map((item) => item.key)).toEqual(preview.diff.added.map(({ key }) => key));
    const crm = added.items.find((item) => item.key === "element:crm");
    expect(crm?.fields).toContainEqual({ path: ["category"], value: "erp" });
    const contacts = added.items.find((item) => item.key === "interface:crm_erp");
    expect(contacts).toMatchObject({ truncated: false });
    expect(contacts?.fields).toEqual(
      expect.arrayContaining([
        { path: ["source"], value: "element:crm" },
        { path: ["target"], value: "element:erp" },
        { path: ["protocol"], value: "rest" },
        { path: ["description"], value: "Kontakte ins ERP" },
      ]),
    );
    // No header identity and no source provenance.
    expect(JSON.stringify(added)).not.toMatch(/\.c4v|"range"|"provenance"|"name"/);
    // The unchanged ERP is named only because the new interface's target references it.
    expect(preview.elements.changed).not.toContain("element:erp");
    expect(preview.names).toMatchObject({ "element:erp": "ERP", "element:crm": "CRM" });
  });

  test("a large first upload bounds the snapshots and still lists every added element", async () => {
    const { server, cookie } = await asAdmin();
    const names = Array.from({ length: MAX_REVIEW_ADDED_ELEMENTS + 20 }, (_, i) => `s${i}`);
    const staged = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ ...BASE, "catalog/systems.c4v": systems("erp", ...names) }),
    );
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    const preview = UploadPreview.parse(staged.body);
    expect(preview.baseCommit).toBeNull();
    expect(preview.elements.added.length).toBeGreaterThan(MAX_REVIEW_ADDED_ELEMENTS);
    const added = preview.addedElements;
    if (added === undefined) throw new Error("no added-element snapshots");
    expect(added.items).toHaveLength(MAX_REVIEW_ADDED_ELEMENTS);
    expect(added.truncated).toBe(true);
    expect(JSON.stringify(added).length).toBeLessThanOrEqual(MAX_REVIEW_ADDED_JSON);
    // The bounded carrier never narrows the diff or the names.
    expect(preview.diff.added).toHaveLength(preview.elements.added.length);
    for (const key of preview.elements.added) expect(preview.names[key], key).toBeDefined();
  });

  test("a first upload creates main; other missing branches are ref_not_found", async () => {
    const { server, cookie } = await asAdmin();
    const missing = await stage(server.app, cookie, "scenario/erp-2027", filesBody(BASE));
    expect(missing).toMatchObject({ status: 404, body: { code: "ref_not_found" } });
    const main = await upload(server, cookie, BASE);

    await writeCommits(server.repoPath, [{ ref: "scenario/erp-2027", at: main }]);
    const scenario = await upload(
      server,
      cookie,
      { "catalog/systems.c4v": systems("erp", "mes") },
      "scenario/erp-2027",
    );
    const refs = await refsOf(server.repoPath);
    expect([refs.get("refs/heads/main"), refs.get("refs/heads/scenario/erp-2027")]).toEqual([
      main,
      scenario,
    ]);
    const repository = await GitWorkspace.open(server.repoPath);
    expect((await repository.readCommit(scenario))?.parents).toEqual([main]);
  });

  test("only main, scenarios and proposals are upload targets", async () => {
    const { server, cookie } = await asAdmin();
    for (const ref of ["snapshot/ist", "feature/x"]) {
      const staged = await stage(server.app, cookie, ref, filesBody(BASE));
      expect(staged, ref).toMatchObject({ status: 400, body: { code: "bad_request" } });
    }
    // A proposal ref is a target (test/upload-proposals.test.ts); this one has no branch.
    const staged = await stage(server.app, cookie, "proposal/1", filesBody(BASE));
    expect(staged).toMatchObject({ status: 404, body: { code: "ref_not_found" } });
  });
});

describe("committing", () => {
  test("commits as the user with a default or given message and caches the result", async () => {
    const compileSpy = countingCompile();
    const { server, cookie } = await asAdmin({ deps: { compile: compileSpy } });
    const staged = await stage(server.app, cookie, "main", filesBody(BASE));
    const committed = await commitStaged(server.app, cookie, "main", staged.body.id, {
      message: "Erstimport",
    });
    expect(committed.status).toBe(200);
    const body = CommitUploadResponse.parse(committed.body);
    expect(body).toMatchObject({ ref: "main", parent: null });

    const repository = await GitWorkspace.open(server.repoPath);
    const info = await repository.readCommit(body.commit);
    const [admin] = await server.client
      .query<{ id: string }>("select id from users where subject = 'admin'")
      .then((result) => result.rows);
    expect(info).toMatchObject({
      // The message as given, then the origin trailer (ADR-0021).
      message: "Erstimport\n\nC4visual-Origin: upload\n",
      author: { name: "admin", email: `${admin?.id}@users.c4visual.invalid` },
    });

    // The staged compile is the commit's cached result: equal to a fresh compile, none needed.
    const calls = compileSpy.calls;
    const model = await getJson(server.app, cookie, "/api/v1/refs/main/model");
    expect(compileSpy.calls).toBe(calls);
    const fresh = await compile(await repository.readFiles(body.commit));
    expect(model.body).toEqual({
      commit: body.commit,
      model: fresh.model,
      stepSequences: fresh.stepSequences,
      bpmnCoverage: fresh.bpmnCoverage,
    });

    const next = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": systems("erp", "crm") }),
    );
    const second = await commitStaged(server.app, cookie, "main", next.body.id);
    expect(second.body.parent).toBe(body.commit);
    expect((await repository.readCommit(second.body.commit))?.message).toBe(
      "Upload to main: 1 modified\n\nmodified: catalog/systems.c4v\n\nC4visual-Origin: upload\n",
    );
  });

  test("calls the audit port after the commit; a failed record is logged and the commit stands", async () => {
    const events: AuditEvent[] = [];
    let fail = false;
    const recordAudit = async (event: AuditEvent) => {
      events.push(event);
      if (fail) throw new Error("audit store down");
    };
    const { server, cookie } = await asAdmin({ deps: { recordAudit } });
    const first = await upload(server, cookie, BASE);
    const [admin] = await server.client
      .query<{ id: string }>("select id from users where subject = 'admin'")
      .then((result) => result.rows);
    expect(events).toEqual([
      {
        type: "ref-update",
        actor: { userId: admin?.id, tokenId: null, transport: "rest" },
        origin: "upload",
        ref: "main",
        old: null,
        new: first,
        paths: Object.keys(BASE).sort(),
      },
    ]);

    fail = true;
    const second = await upload(server, cookie, { "catalog/systems.c4v": systems("erp", "crm") });
    expect(events[1]).toMatchObject({ old: first, new: second, paths: ["catalog/systems.c4v"] });
    const repository = await GitWorkspace.open(server.repoPath);
    expect(await repository.resolve("refs/heads/main")).toBe(second);
    const logged = server.logs.map((line) => JSON.parse(line) as { level: number; msg: string });
    expect(logged).toContainEqual(
      expect.objectContaining({ level: 50, msg: "audit record failed" }),
    );
  });

  test("takes a message of up to 4000 characters, the shared CommitMessage", async () => {
    const { server, cookie, repository, main } = await asAdminOnBase();
    const staged = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": systems("erp", "crm") }),
    );
    // One character more is refused by the contract; the staged upload is not used up.
    const tooLong = await commitStaged(server.app, cookie, "main", staged.body.id, {
      message: "x".repeat(4001),
    });
    expect(tooLong).toMatchObject({ status: 400, body: { code: "bad_request" } });

    // Above the route's former 2000: a subject and a body, 4000 characters together.
    const subject = "CRM ergänzt";
    const message = `${subject}\n\n${"ä".repeat(4000 - subject.length - 2)}`;
    expect(message).toHaveLength(4000);
    const committed = await commitStaged(server.app, cookie, "main", staged.body.id, { message });
    expect(committed).toMatchObject({ status: 200, body: { ref: "main", parent: main } });
    expect((await repository.readCommit(committed.body.commit))?.message).toBe(
      `${message}\n\nC4visual-Origin: upload\n`,
    );
  });

  test("refuses with ref_changed when the branch moved since staging", async () => {
    const { server, cookie } = await asAdminOnBase();
    const first = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": systems("erp", "a") }),
    );
    const second = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": systems("erp", "b") }),
    );
    expect((await commitStaged(server.app, cookie, "main", first.body.id)).status).toBe(200);
    const conflict = await commitStaged(server.app, cookie, "main", second.body.id);
    expect(conflict).toMatchObject({ status: 409, body: { code: "ref_changed" } });
    // Used up: stage again.
    const again = await commitStaged(server.app, cookie, "main", second.body.id);
    expect(again).toMatchObject({ status: 404, body: { code: "upload_not_found" } });
  });

  test("answers upload_not_found for unknown, foreign, committed and expired uploads", async () => {
    let now = Date.now();
    const { server, cookie } = await asAdminOnBase({
      deps: { uploads: { now: () => now, ttlMs: 60_000 } },
    });
    const other = await sessionFor(server, [{ role: "expert" }]);
    const staged = await stage(server.app, cookie, "main", filesBody(BASE));
    const notFound = { status: 404, body: { code: "upload_not_found" } };

    expect(await commitStaged(server.app, cookie, "main", "unknown-upload-id")).toMatchObject(
      notFound,
    );
    expect(await commitStaged(server.app, other.cookie, "main", staged.body.id)).toMatchObject(
      notFound,
    );
    // Staged onto main, committed onto the seed's scenario/x.
    expect(await commitStaged(server.app, cookie, "scenario/x", staged.body.id)).toMatchObject(
      notFound,
    );

    const fresh = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": systems("erp", "c") }),
    );
    now += 60_001;
    expect(await commitStaged(server.app, cookie, "main", fresh.body.id)).toMatchObject(notFound);

    const done = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ "catalog/systems.c4v": systems("erp", "d") }),
    );
    expect((await commitStaged(server.app, cookie, "main", done.body.id)).status).toBe(200);
    expect(await commitStaged(server.app, cookie, "main", done.body.id)).toMatchObject(notFound);
  });

  test("keeps only the newest staged uploads", async () => {
    const server = await startServer({ deps: { uploads: { capacity: 2 } } });
    const cookie = await login(server.app);
    const ids: string[] = [];
    for (const name of ["a", "b", "c"]) {
      const staged = await stage(
        server.app,
        cookie,
        "main",
        filesBody({ ...BASE, "catalog/systems.c4v": systems("erp", name) }),
      );
      ids.push(staged.body.id);
    }
    expect(await commitStaged(server.app, cookie, "main", ids[0] as string)).toMatchObject({
      status: 404,
    });
    expect((await commitStaged(server.app, cookie, "main", ids[2] as string)).status).toBe(200);
  });

  describe("which staged upload is dropped", () => {
    const entry = (userId: string) =>
      ({ userId, ref: "main", baseCommit: null }) as unknown as Parameters<StagedUploads["add"]>[0];

    test("a user who stages many drops their own oldest, never another user's", () => {
      let now = 0;
      const staged = new StagedUploads({ capacity: 16, ttlMs: 1_000, now: () => now });
      const expert = staged.add(entry("expert"));
      const own: string[] = [];
      for (let index = 0; index < 16; index++) {
        now++;
        own.push(staged.add(entry("keyuser")).id);
      }
      expect(staged.find(expert.id, "main", "expert")).toBe(expert);
      // The KeyUser keeps the newest of their own.
      const kept = own.filter((id) => staged.find(id, "main", "keyuser") !== undefined);
      expect(kept).toEqual(own.slice(-STAGED_UPLOADS_PER_USER));
      expect(staged.size).toBe(1 + STAGED_UPLOADS_PER_USER);
    });

    test("more users than fit drop the oldest of all", () => {
      let now = 0;
      const staged = new StagedUploads({ capacity: 2, ttlMs: 1_000, now: () => now });
      const first = staged.add(entry("a"));
      now++;
      const second = staged.add(entry("b"));
      now++;
      const third = staged.add(entry("c"));
      expect(staged.size).toBe(2);
      expect(staged.find(first.id, "main", "a")).toBeUndefined();
      expect(staged.find(second.id, "main", "b")).toBe(second);
      expect(staged.find(third.id, "main", "c")).toBe(third);
    });

    test("an upload expires as before, whoever stages meanwhile", () => {
      let now = 0;
      const staged = new StagedUploads({ capacity: 16, ttlMs: 100, now: () => now });
      const first = staged.add(entry("a"));
      now = 99;
      expect(staged.find(first.id, "main", "a")).toBe(first);
      const later = staged.add(entry("a"));
      now = 100;
      expect(staged.find(first.id, "main", "a")).toBeUndefined();
      expect(staged.find(later.id, "main", "a")).toBe(later);
      expect(staged.size).toBe(1);
    });
  });

  test("another user's uploads leave a staged upload committable", async () => {
    const server = await startServer({ deps: { uploads: { capacity: 4 } } });
    const { cookie: mine } = await sessionFor(server, [{ role: "expert" }]);
    const { cookie: other } = await sessionFor(server, [{ role: "expert" }]);
    const preview = await stage(server.app, mine, "main", filesBody(BASE));
    const ids: string[] = [];
    for (const name of ["a", "b", "c", "d", "e"]) {
      const staged = await stage(
        server.app,
        other,
        "main",
        filesBody({ ...BASE, "catalog/systems.c4v": systems("erp", name) }),
      );
      ids.push(staged.body.id);
    }
    // The other user lost their own oldest previews, as before with `upload_not_found`.
    expect(await commitStaged(server.app, other, "main", ids[0] as string)).toMatchObject({
      status: 404,
      body: { code: "upload_not_found" },
    });
    expect((await commitStaged(server.app, mine, "main", preview.body.id)).status).toBe(200);
  });

  test("a failed commit restores its preview within the original lifetime and capacity", async () => {
    let now = 0;
    const staged = new StagedUploads({ capacity: 2, ttlMs: 100, now: () => now });
    const { server } = await asAdmin();
    const preview = await stageUpload(
      {
        staged,
        models: server.app.models,
        proposals: server.app.proposals,
        limits: { maxBytes: 1_000_000, maxFiles: 100 },
      },
      {
        uploader: { userId: "owner", role: "expert", departments: [] },
        ref: "main",
        request: UploadRequest.parse(filesBody(BASE)),
      },
    );
    const taken = staged.find(preview.id, "main", "owner");
    if (!taken) throw new Error("Missing staged preview");
    staged.delete(taken.id);
    staged.restore(taken);
    expect(staged.find(taken.id, "main", "owner")).toBe(taken);
    staged.delete(taken.id);
    now++;
    const second = staged.add(taken);
    now++;
    const third = staged.add(taken);
    staged.restore(taken);
    expect(staged.size).toBe(2);
    expect(staged.find(taken.id, "main", "owner")).toBeUndefined();
    expect(staged.find(second.id, "main", "owner")).toBe(second);
    expect(staged.find(third.id, "main", "owner")).toBe(third);
    now = taken.expiresAt;
    staged.delete(second.id);
    staged.restore(taken);
    expect(staged.size).toBe(1);
    expect(staged.find(taken.id, "main", "owner")).toBeUndefined();
  });
});

describe("zip uploads", () => {
  const zipFiles = Object.entries(BASE);

  test("reads a zip, also one wrapped in a single folder, and ignores macOS metadata", async () => {
    const { server, cookie } = await asAdmin();
    const flat = await stage(server.app, cookie, "main", {
      kind: "zip",
      data: zipBase64(zipFiles),
    });
    expect(flat.status).toBe(201);
    expect(flat.body.files.map((file) => file.path)).toEqual(Object.keys(BASE).sort());

    const wrapped = await stage(server.app, cookie, "main", {
      kind: "zip",
      data: zipBase64([
        ...zipFiles.map(([path, content]) => [`export/${path}`, content] as const),
        ["export/README.md", "# readme\n"],
        ["__MACOSX/export/._c4visual.json", new Uint8Array([0, 5, 22, 7])],
      ]),
    });
    expect(wrapped.status).toBe(201);
    expect(wrapped.body.files).toEqual(flat.body.files);
    expect(wrapped.body.ignored).toEqual(["README.md", "__MACOSX/export/._c4visual.json"]);
  });

  test.each([
    ["a parent segment (zip-slip)", "../catalog/evil.c4v"],
    ["a nested parent segment", "catalog/../../evil.c4v"],
    ["an absolute path", "/catalog/evil.c4v"],
    ["a drive letter", "C:/catalog/evil.c4v"],
    ["a backslash path", "catalog\\..\\..\\evil.c4v"],
    ["a dot segment", "catalog/./evil.c4v"],
    ["a control character", "catalog/evil\u0001.c4v"],
  ])("rejects %s", async (_label, name) => {
    const { server, cookie } = await asAdmin();
    const staged = await stage(server.app, cookie, "main", {
      kind: "zip",
      data: rawZipBase64([...zipFiles, [name, "system evil {\n}\n"]]),
    });
    expect(staged).toMatchObject({
      status: 422,
      body: { code: "invalid_upload", details: { reason: "unsafe-path" } },
    });
  });

  test("rejects .git segments, duplicates, bad zips and text that is not UTF-8", async () => {
    const { server, cookie } = await asAdmin();
    const cases: Array<[string, string]> = [
      [rawZipBase64([...zipFiles, ["catalog/.git/x.c4v", "x"]]), "unsafe-path"],
      [rawZipBase64([...zipFiles, ["catalog/.GIT/x.c4v", "x"]]), "unsafe-path"],
      [rawZipBase64([...zipFiles, ["catalog/systems.c4v", "again"]]), "duplicate-path"],
      [Buffer.from("not a zip at all").toString("base64"), "invalid-zip"],
      [
        rawZipBase64([...zipFiles, ["catalog/latin1.c4v", new Uint8Array([0x73, 0xfc, 0x64])]]),
        "not-utf8",
      ],
      [zipBase64([["README.md", "only docs\n"]]), "no-workspace-files"],
    ];
    for (const [data, reason] of cases) {
      const staged = await stage(server.app, cookie, "main", { kind: "zip", data });
      expect(staged, reason).toMatchObject({
        status: 422,
        body: { code: "invalid_upload", details: { reason } },
      });
    }
  });

  test("rejects names Windows cannot check out and case twins, at the check", async () => {
    const { server, cookie } = await asAdmin();
    const refused = async (files: Readonly<Record<string, string>>, path: string) => {
      const staged = await stage(server.app, cookie, "main", filesBody({ ...BASE, ...files }));
      expect(staged, path).toMatchObject({
        status: 422,
        body: { code: "invalid_upload", details: { reason: "unsafe-path", path } },
      });
    };
    // A device name and a character Windows forbids: `git clone` would fail there.
    await refused({ "catalog/aux.c4v": "" }, "catalog/aux.c4v");
    await refused({ "departments/con/con.c4v": "" }, "departments/con/con.c4v");
    await refused({ "catalog/was ist das?.c4v": "" }, "catalog/was ist das?.c4v");
    // Two files of the upload that differ only in letter case: one checkout keeps one of them.
    const [first] = Object.keys(BASE).filter((path) => path.endsWith(".c4v"));
    if (first === undefined) throw new Error("BASE has no .c4v file");
    // The first letter of the file name in upper case: it sorts before the file of BASE.
    const twin = first.replace(/[^/]+$/, (name) => name.charAt(0).toUpperCase() + name.slice(1));
    expect(twin).not.toBe(first);
    await refused({ [twin]: "" }, twin);
  });

  test("rejects .git segments and non-Unicode text in file uploads", async () => {
    const { server, cookie } = await asAdmin();
    const git = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ ...BASE, "catalog/.git/x.c4v": "x" }),
    );
    expect(git.body).toMatchObject({ code: "invalid_upload", details: { reason: "unsafe-path" } });
    const surrogate = await stage(
      server.app,
      cookie,
      "main",
      filesBody({ ...BASE, "catalog/x.c4v": "\ud800" }),
    );
    expect(surrogate.body).toMatchObject({
      code: "invalid_upload",
      details: { reason: "not-utf8" },
    });
    const unsafe = await stage(server.app, cookie, "main", filesBody({ "../evil.c4v": "x" }));
    expect(unsafe).toMatchObject({ status: 400, body: { code: "bad_request" } });
  });
});

describe("limits", () => {
  const config = { upload: { maxBytes: 1000, maxFiles: 5 } };

  test("caps the number of files and zip entries", async () => {
    const { server, cookie } = await asAdmin({ config });
    const many = Object.fromEntries(
      Array.from({ length: 6 }, (_, index) => [`docs/${index}.md`, "x"]),
    );
    for (const body of [
      filesBody({ ...BASE, ...many }),
      { kind: "zip", data: zipBase64(Object.entries({ ...BASE, ...many })) },
    ]) {
      const staged = await stage(server.app, cookie, "main", body);
      expect(staged).toMatchObject({
        status: 413,
        body: { code: "payload_too_large", details: { limit: "maxFiles" } },
      });
    }
  });

  test("caps the uncompressed size of the workspace files", async () => {
    const { server, cookie } = await asAdmin({ config });
    const large = { ...BASE, "catalog/large.c4v": `// ${"x".repeat(1000)}\n` };
    for (const body of [
      filesBody(large),
      { kind: "zip", data: zipBase64(Object.entries(large)) },
    ]) {
      const staged = await stage(server.app, cookie, "main", body);
      expect(staged).toMatchObject({
        status: 413,
        body: { code: "payload_too_large", details: { limit: "maxBytes" } },
      });
    }
  });

  test("caps the request body", async () => {
    const { server, cookie } = await asAdmin({ config });
    const staged = await stage(server.app, cookie, "main", {
      kind: "zip",
      data: Buffer.alloc(4 * 1024 * 1024).toString("base64"),
    });
    expect(staged).toMatchObject({ status: 413, body: { code: "payload_too_large" } });
  });
});
