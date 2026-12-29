import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ScenarioConflicts, UploadPreview, WorkspaceResponse } from "@c4visual/api-contract";
import {
  contentIdOf,
  documentFileOf,
  isDocumentPath,
  MAX_DOCUMENT_BYTES,
  storedText,
} from "@c4visual/model";
import { FolderWorkspace, isDocumentFile, toStoredText } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { CompilePool } from "../src/model/compile-pool.ts";
import { caseTwinOf } from "../src/write/case-twins.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, testConfig, useTestServer } from "./helpers.ts";
import {
  commitStaged,
  filesBody,
  getJson,
  stage,
  UPLOAD_TIMEOUT,
  WORKSPACE_CONFIG,
  zipBase64,
} from "./model-fixtures.ts";

// The texts of documents (`.md` below `catalog/` and `departments/<id>/`, ADR-0049) in the one write
// path, over REST on real git: an older repository that holds some keeps loading and saving; a KeyUser
// proposes them in the own department; an upload leaves out what it cannot store; the answers grow by
// the list, never by the texts.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const TEXT = "1. Bestellung öffnen\n2. Speichern\n";
const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";
const DOCUMENT = "departments/einkauf/anleitungen/bestellen.md";
const MODEL: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [EINKAUF_FILE]: 'department einkauf "Einkauf" {\n  uses erp\n}\n',
};
const EINKAUF_CHANGED = MODEL[EINKAUF_FILE]?.replace('"Einkauf"', '"Einkauf und Logistik"') ?? "";

/**
 * A repository from before spec 1.6 that holds Markdown files nobody checked: `scenario/alt`.
 */
const seeded = useSeededRepository([
  { ref: "main", parent: null, files: { ...MODEL, [DOCUMENT]: TEXT } },
  {
    ref: "scenario/alt",
    parent: 0,
    files: {
      "README.md": "# Workspace\n",
      "catalog/aux.md": TEXT,
      "departments/einkauf/README.md": TEXT,
      "departments/einkauf/crlf.md": TEXT.replaceAll("\n", "\r\n"),
      "departments/einkauf/gross.md": "x".repeat(1024 * 1024 + 1),
    },
    entries: {
      "departments/einkauf/latin1.md": {
        mode: "100644",
        content: Buffer.from("Schlüssel\n", "latin1"),
      },
    },
  },
]);

const latin1 = Buffer.from("Schlüssel\n", "latin1");

async function start(
  grants: Parameters<typeof sessionFor>[1] = [{ role: "expert" }],
  uploads?: { readonly maxBytes: number },
) {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({
    config: {
      repoPath,
      ...(uploads === undefined ? {} : { upload: { ...testConfig().upload, ...uploads } }),
    },
    deps: { workspace },
  });
  const { cookie } = await sessionFor(server, grants);
  return { app: server.app, server, workspace, cookie, main: commits[0] as string };
}

async function post(app: FastifyInstance, cookie: string, url: string, payload: object) {
  const answer = await app.inject({ method: "POST", url, headers: { cookie }, payload });
  return { status: answer.statusCode, body: answer.json() };
}

const commit = (
  app: FastifyInstance,
  cookie: string,
  ref: string,
  parent: string,
  changes: object,
) =>
  post(app, cookie, `/api/v1/refs/${encodeURIComponent(ref)}/commits`, {
    expectedParent: parent,
    changes,
    origin: "editor",
  });

const fileUrl = (ref: string, path: string) =>
  `/api/v1/refs/${encodeURIComponent(ref)}/files/${encodeURIComponent(path)}`;

interface Finding {
  readonly code: string;
  readonly severity: string;
  readonly target?: string;
  readonly params: { readonly file?: string };
}

/** The findings at a ref, as the diagnostics route answers them. */
async function findingsAt(app: FastifyInstance, cookie: string, ref: string): Promise<Finding[]> {
  const url = `/api/v1/refs/${encodeURIComponent(ref)}/diagnostics`;
  return (await getJson<{ diagnostics: Finding[] }>(app, cookie, url)).body.diagnostics;
}

/** The findings about documents as `<severity> <code> <file or target>`, in the answer's order. */
function documentFindings(diagnostics: readonly Finding[]): string[] {
  return diagnostics
    .filter(({ code }) => code.startsWith("C4V-DOC-"))
    .map(({ code, severity, target, params }) => `${severity} ${code} ${target ?? params.file}`);
}

describe("a repository from before spec 1.6 that holds Markdown files", () => {
  const ref = "scenario/alt";

  test("loads with the same model, its texts listed; the new findings are no errors", async () => {
    const { app, cookie } = await start();
    const answer = await getJson(app, cookie, `/api/v1/refs/${encodeURIComponent(ref)}/workspace`);
    const body = WorkspaceResponse.parse(answer.body);
    expect(body.files.map(({ path }) => path)).toEqual(Object.keys(MODEL).sort());
    const id = contentIdOf(TEXT);
    expect(body.documents).toEqual([
      { path: "catalog/aux.md", id, unreadable: "name" },
      { path: "departments/einkauf/README.md", id },
      { path: DOCUMENT, id },
      { path: "departments/einkauf/crlf.md", id },
      { path: "departments/einkauf/gross.md", id: null, unreadable: "size" },
      { path: "departments/einkauf/latin1.md", id: null, unreadable: "encoding" },
    ]);
    const [old, main] = await Promise.all(
      [ref, "main"].map((name) => findingsAt(app, cookie, name)),
    );
    const others = (findings: readonly Finding[] = []) =>
      findings.filter(({ code }) => !code.startsWith("C4V-DOC-"));
    expect(others(old)).toEqual(others(main));
    expect(documentFindings(old ?? [])).toEqual([
      "warning C4V-DOC-005 catalog/aux.md",
      "info C4V-DOC-002 departments/einkauf/README.md",
      `info C4V-DOC-002 ${DOCUMENT}`,
      "info C4V-DOC-002 departments/einkauf/crlf.md",
      "warning C4V-DOC-005 departments/einkauf/gross.md",
      "warning C4V-DOC-005 departments/einkauf/latin1.md",
    ]);
  });

  test("takes the save of a .c4v file and leaves the texts alone", async () => {
    const { app, cookie, workspace } = await start();
    const parent = (await workspace.resolve(`refs/heads/${ref}`)) as string;
    const saved = await commit(app, cookie, ref, parent, {
      upsert: [{ path: EINKAUF_FILE, content: EINKAUF_CHANGED }],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    // The unreadable texts are still there, byte by byte.
    const left = await workspace.changedPaths(parent, saved.body.commit);
    expect(left).toEqual([{ path: EINKAUF_FILE, status: "M" }]);
  });

  test("an unreadable text can be deleted or replaced, and is not opened", async () => {
    const { app, cookie, workspace } = await start();
    for (const path of ["departments/einkauf/latin1.md", "departments/einkauf/gross.md"]) {
      expect((await getJson(app, cookie, fileUrl(ref, path))).status).toBe(404);
    }
    const parent = (await workspace.resolve(`refs/heads/${ref}`)) as string;
    const large = "departments/einkauf/gross.md";
    const saved = await commit(app, cookie, ref, parent, {
      upsert: [{ path: large, content: TEXT }],
      delete: ["departments/einkauf/latin1.md"],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body.files).toEqual([
      { path: large, change: "modified" },
      { path: "departments/einkauf/latin1.md", change: "deleted" },
    ]);
    expect((await getJson(app, cookie, fileUrl(ref, large))).body).toMatchObject({ content: TEXT });
  });

  test("a scenario that brings such texts in, whatever their names, can be updated and merged", async () => {
    const { app, server, cookie, main } = await start();
    const colon = "departments/einkauf/Anleitung: Wareneingang.md";
    // main has since got the old files; the scenario a .c4v change and the same text changed.
    await writeCommits(server.repoPath, [
      {
        ref: "main",
        parent: main,
        files: { [colon]: TEXT, "departments/einkauf/README.md": TEXT },
        entries: { [DOCUMENT]: { mode: "100644", content: latin1 } },
      },
      {
        ref: "scenario/neu",
        parent: main,
        files: { [EINKAUF_FILE]: EINKAUF_CHANGED, [DOCUMENT]: "Neu\n" },
      },
    ]);
    const url = "/api/v1/scenarios/neu/refresh";
    const shown = ScenarioConflicts.parse((await getJson(app, cookie, url)).body);
    expect(shown.targetOnly).toContain(colon);
    expect(shown.conflicts[0]).toMatchObject({ path: DOCUMENT, files: { target: "binary" } });
    // Also the side that is not UTF-8 can be taken: it stays as it is.
    const updated = await post(app, cookie, url, {
      expectedHead: shown.head,
      expectedMainHead: shown.targetHead,
      resolutions: [{ path: DOCUMENT, take: "target" }],
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    const body = WorkspaceResponse.parse(
      (await getJson(app, cookie, "/api/v1/refs/scenario%2Fneu/workspace")).body,
    );
    expect(body.documents).toContainEqual({ path: DOCUMENT, id: null, unreadable: "encoding" });
  });
});

test("an old text in a folder spelled otherwise refuses no save of a .c4v file, only one of a text", () => {
  const base = [EINKAUF_FILE, "departments/Einkauf/README.md"];
  const change = (path: string) => ({ upsert: [{ path, content: "" }], delete: [] });
  expect(caseTwinOf(change(EINKAUF_FILE), base)).toBeUndefined();
  expect(caseTwinOf(change(DOCUMENT), base)).toMatchObject({ path: DOCUMENT });
  expect(caseTwinOf(change("departments/EINKAUF/neu.c4v"), base)).toMatchObject({
    twin: EINKAUF_FILE,
  });
});

test("edit operations are compiled with the documents, through the real worker", async () => {
  const pool = new CompilePool({ size: 1 });
  try {
    const files = new Map(Object.entries(MODEL));
    const documents = [documentFileOf(DOCUMENT, TEXT), documentFileOf("catalog/alt.md", TEXT)];
    const operation = {
      op: "setDescription",
      element: "org:einkauf",
      description: "Beschafft Material",
    } as const;
    const base = await pool.compile(files, documents);
    expect(base.stats.files.document).toBe(2);
    const applied = await pool.applyOperations(files, [operation], {
      base,
      documents,
      extraChanges: { upsert: [], delete: ["catalog/alt.md"] },
    });
    expect(applied).toMatchObject({
      ok: true,
      deleted: ["catalog/alt.md"],
      result: { stats: { files: { document: 1 } } },
    });
    // The interview's tasks as well: its confirmed draft's compile becomes the proposal's.
    const replayed = await pool.replayInterviewOperations("a", files, [operation], {
      documents,
      interview: { department: "org:einkauf" },
    });
    expect(replayed.base.stats.files.document).toBe(2);
    expect(replayed.applied).toMatchObject({ result: { stats: { files: { document: 2 } } } });
  } finally {
    await pool.close();
  }
});

describe("one write path", () => {
  test("a commit stores the text and the file route returns it when it is opened", async () => {
    const { app, cookie, main } = await start();
    const path = "catalog/anleitungen/erp.md";
    const saved = await commit(app, cookie, "main", main, {
      upsert: [
        { path, content: `\ufeff${TEXT.replaceAll("\n", "\r\n")}` },
        // Equal to the stored text but for its line endings: no change.
        { path: DOCUMENT, content: TEXT.replaceAll("\n", "\r\n") },
      ],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body.files).toEqual([{ path, change: "added" }]);
    expect((await getJson(app, cookie, fileUrl("main", path))).body).toMatchObject({
      content: TEXT,
    });
  });

  test("a text above 1 MiB and a README in the root are refused", async () => {
    const { app, cookie, main } = await start();
    const refused = async (path: string, content: string) =>
      (await commit(app, cookie, "main", main, { upsert: [{ path, content }] })).body;
    expect(await refused(DOCUMENT, "x".repeat(1024 * 1024 + 1))).toMatchObject({
      code: "invalid_changes",
      details: { reason: "document-too-large", path: DOCUMENT },
    });
    expect(await refused("README.md", TEXT)).toMatchObject({
      details: { reason: "not-workspace-file" },
    });
    expect(await refused("departments/einkauf/Anleitungen/b.md", TEXT)).toMatchObject({
      details: { reason: "unsafe-path" },
    });
  });

  test("a KeyUser proposes texts of the own department only", async () => {
    const { app, cookie, main } = await start([{ role: "keyuser", department: "einkauf" }]);
    const propose = (path: string) =>
      post(app, cookie, "/api/v1/proposals", {
        title: "Anleitung",
        target: "main",
        baseCommit: main,
        changes: { upsert: [{ path, content: "Neu\n" }] },
        origin: "editor",
      });
    const proposed = await propose(DOCUMENT);
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const review = await getJson<{ files: unknown }>(
      app,
      cookie,
      `/api/v1/proposals/${proposed.body.number}/review`,
    );
    expect(review.body.files).toEqual([{ path: DOCUMENT, change: "modified" }]);
    for (const path of ["catalog/erp.md", "departments/vertrieb/x.md"]) {
      expect(await propose(path), path).toMatchObject({ status: 403, body: { code: "forbidden" } });
    }
  });
});

describe("findings about documents (spec 1.6)", () => {
  const STREAM = "catalog/value-streams.c4v";
  const ORDER = "departments/einkauf/bestellung.c4v";
  const process = (id: string, more = "") =>
    `  process ${id} "${id}" {\n    category support\n    stage p2p.bestellung\n${more}  }\n`;
  const department = (body: string) => `department einkauf {\n${body}}\n`;
  /** A workspace of spec 1.3 with a process on a stage and no document: `scenario/bestand`. */
  const existing = async (
    grants?: Parameters<typeof sessionFor>[1],
    more: Readonly<Record<string, string>> = {},
  ) => {
    const s = await start(grants);
    const files = {
      ...more,
      [STREAM]: 'valueStream p2p "Einkauf" {\n  stage bestellung "Bestellung"\n}\n',
      [ORDER]: department(process("bestellen")),
    };
    const [head] = await writeCommits(s.server.repoPath, [
      { ref: "scenario/bestand", parent: s.main, files },
    ]);
    return { ...s, head: head as string };
  };
  const findings = async (app: FastifyInstance, cookie: string, ref: string) =>
    documentFindings(await findingsAt(app, cookie, ref));

  test("an upgraded workspace whose departments have no instruction gets no warning about them", async () => {
    const { app, cookie } = await existing();
    expect((await findings(app, cookie, "scenario/bestand")).join()).not.toContain("DOC-006");
  });

  test("with the warnings always on, the gap shows and saves go on as before, more gaps too", async () => {
    const { app, cookie, head } = await existing(undefined, {
      "c4visual.json":
        '{ "dslVersion": "0", "workInstructionWarnings": { "company": "always" } }\n',
    });
    const ref = "scenario/bestand";
    const gap = "warning C4V-DOC-006 process:bestellen";
    expect(await findings(app, cookie, ref)).toContain(gap);
    // A new process on the stage brings a new warning: neither a save nor a proposal minds.
    const upsert = [
      { path: ORDER, content: department(process("bestellen") + process("abrufen")) },
    ];
    const proposed = await post(app, cookie, "/api/v1/proposals", {
      title: "Abruf",
      target: ref,
      baseCommit: head,
      changes: { upsert },
      origin: "editor",
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const merged = await post(app, cookie, `/api/v1/proposals/${proposed.body.number}/merge`, {
      expectedHead: proposed.body.head,
      expectedTargetHead: head,
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect((await findings(app, cookie, ref)).filter((f) => f.includes("DOC-006"))).toEqual([
      gap,
      "warning C4V-DOC-006 process:abrufen",
    ]);
    const url = `/api/v1/refs/${encodeURIComponent(ref)}/workspace`;
    const now = WorkspaceResponse.parse((await getJson(app, cookie, url)).body);
    const third = department(process("bestellen") + process("abrufen") + process("pruefen"));
    const saved = await commit(app, cookie, ref, now.commit as string, {
      upsert: [{ path: ORDER, content: third }],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  });

  test("a text a document names cannot be deleted or moved away alone, but with the document", async () => {
    const { app, cookie, head } = await existing();
    const ref = "scenario/bestand";
    const instruction =
      '  document anleitung "Bestellen" {\n    kind work_instruction\n    file "anleitungen/bestellen.md"\n    describes bestellen\n  }\n';
    const declared = await commit(app, cookie, ref, head, {
      upsert: [{ path: ORDER, content: department(process("bestellen") + instruction) }],
    });
    expect(declared.status, JSON.stringify(declared.body)).toBe(201);
    expect(await findings(app, cookie, ref)).toEqual([]);
    const parent = declared.body.commit;

    const target = "departments/einkauf/bestellen.md";
    for (const changes of [
      { delete: [DOCUMENT] },
      { upsert: [{ path: target, content: TEXT }], delete: [DOCUMENT] },
    ]) {
      const refused = await commit(app, cookie, ref, parent, changes);
      expect(refused).toMatchObject({ status: 422, body: { code: "compile_errors" } });
      expect(documentFindings(refused.body.details.introduced)).toEqual([
        "error C4V-DOC-001 document:einkauf.anleitung",
      ]);
    }
    const moved = await commit(app, cookie, ref, parent, {
      upsert: [
        { path: target, content: TEXT },
        {
          path: ORDER,
          content: department(process("bestellen") + instruction.replace("anleitungen/", "")),
        },
      ],
      delete: [DOCUMENT],
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
    const gone = await commit(app, cookie, ref, moved.body.commit, {
      upsert: [{ path: ORDER, content: department(process("bestellen")) }],
      delete: [target],
    });
    expect(gone.status, JSON.stringify(gone.body)).toBe(201);
  });
});

describe("an upload", () => {
  test("does not count the texts it leaves out against its limit, but the ones it keeps", async () => {
    const { app, cookie } = await start([{ role: "expert" }], { maxBytes: 1024 * 1024 });
    const zip = (text: string | Buffer) =>
      zipBase64([
        [EINKAUF_FILE, EINKAUF_CHANGED],
        ...Array.from({ length: 3 }, (_, index) => [`catalog/${index}.md`, text] as const),
      ]);
    const broken = Buffer.concat([latin1, Buffer.alloc(500_000, "x")]);
    const staged = await stage(app, cookie, "main", { kind: "zip", data: zip(broken) });
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    expect(staged.body.skippedDocuments).toHaveLength(3);
    const kept = await stage(app, cookie, "main", { kind: "zip", data: zip("x".repeat(500_000)) });
    expect(kept).toMatchObject({ status: 413, body: { code: "payload_too_large" } });
  });

  test("leaves out the texts it cannot store, names them and saves the rest", async () => {
    const { app, cookie } = await start();
    const zip = zipBase64([
      [EINKAUF_FILE, EINKAUF_CHANGED],
      ["README.md", "# Workspace\n"],
      ["departments/einkauf/neu.md", TEXT],
      ["departments/einkauf/latin1.md", latin1],
      ["departments/einkauf/gross.md", "x".repeat(1024 * 1024 + 1)],
      ["departments/einkauf/aux.md", TEXT],
      ["departments/einkauf/NEU.md", TEXT],
      ["departments/einkauf/Anleitungen/x.md", TEXT],
    ]);
    const staged = await stage(app, cookie, "main", { kind: "zip", data: zip });
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    const preview = UploadPreview.parse(staged.body);
    expect(preview.files).toEqual([
      { path: "departments/einkauf/NEU.md", change: "added" },
      { path: EINKAUF_FILE, change: "modified" },
    ]);
    expect(preview.skippedDocuments).toEqual([
      { path: "departments/einkauf/Anleitungen/x.md", reason: "name" },
      { path: "departments/einkauf/aux.md", reason: "name" },
      { path: "departments/einkauf/gross.md", reason: "size" },
      { path: "departments/einkauf/latin1.md", reason: "encoding" },
      { path: "departments/einkauf/neu.md", reason: "name" },
    ]);
    // Listed as every Markdown file was before.
    expect(preview.ignored).toEqual(
      ["README.md", ...(preview.skippedDocuments ?? []).map(({ path }) => path)].sort(),
    );
    const committed = await commitStaged(app, cookie, "main", staged.body.id);
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  });

  test("of nothing but texts it cannot store is refused with each reason", async () => {
    const { app, cookie } = await start();
    const data = zipBase64([
      ["README.md", "# Workspace\n"],
      ["departments/einkauf/latin1.md", latin1],
      ["departments/einkauf/gross.md", "x".repeat(1024 * 1024 + 1)],
      ["departments/einkauf/aux.md", TEXT],
    ]);
    const staged = await stage(app, cookie, "main", { kind: "zip", data });
    expect(staged).toMatchObject({ status: 422, body: { code: "invalid_upload" } });
    expect(staged.body.details).toEqual({
      reason: "no-workspace-files",
      skippedDocuments: [
        { path: "departments/einkauf/aux.md", reason: "name" },
        { path: "departments/einkauf/gross.md", reason: "size" },
        { path: "departments/einkauf/latin1.md", reason: "encoding" },
      ],
    });
    // One that only the branch's spelling keeps out is refused the same way.
    const path = "departments/einkauf/Anleitungen/neu.md";
    const twin = await stage(app, cookie, "main", filesBody({ [path]: TEXT }));
    expect(twin).toMatchObject({ status: 422, body: { code: "invalid_upload" } });
    expect(twin.body.details).toEqual({
      reason: "no-workspace-files",
      skippedDocuments: [{ path, reason: "name" }],
    });
    // Without a text of a document the refusal stays as it was.
    const none = await stage(app, cookie, "main", filesBody({ "README.md": "# Workspace\n" }));
    expect(none.body.details).toEqual({ reason: "no-workspace-files" });
  });

  test("a single file whose text is no Unicode is left out too", async () => {
    const { app, cookie } = await start();
    const body = filesBody({ [EINKAUF_FILE]: EINKAUF_CHANGED, [DOCUMENT]: "\ud800" });
    const staged = await stage(app, cookie, "main", body);
    expect(staged.body.skippedDocuments).toEqual([{ path: DOCUMENT, reason: "encoding" }]);
  });
});

test("a server and a folder give the same documents the same ids", async () => {
  const { workspace, main } = await start();
  const folder = await mkdtemp(join(tmpdir(), "c4v-server-documents-"));
  try {
    const files = { [DOCUMENT]: TEXT.replaceAll("\n", "\r\n") };
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      await writeFile(join(folder, path), content);
    }
    expect(await new FolderWorkspace(folder).readDocuments(contentIdOf)).toEqual(
      await workspace.readDocuments(main, contentIdOf),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a text of exactly the limit is stored and readable: both packages have the same limit", async () => {
  const { app, cookie, workspace, main } = await start();
  const content = "x".repeat(MAX_DOCUMENT_BYTES);
  const saved = await commit(app, cookie, "main", main, { upsert: [{ path: DOCUMENT, content }] });
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  expect(await workspace.readDocuments("main", contentIdOf)).toEqual([
    { path: DOCUMENT, id: contentIdOf(content) },
  ]);
});

test("the workspace package stores a text as the model does", () => {
  for (const text of [
    "",
    "a\r\nb\n",
    "a\rb\r\n",
    "\r\r\n",
    "\ufeffa",
    "\ufeff\ufeffa",
    "a\ufeff\r\n",
    "Übergabe 😀",
  ])
    expect(toStoredText(text), JSON.stringify(text)).toBe(storedText(text));
});

test("the workspace package judges a document's path as the model does", () => {
  for (const path of [
    "README.md",
    "catalog/erp.md",
    "catalog/a/b.md",
    "catalog/.md",
    "catalog/erp.MD",
    "Catalog/erp.md",
    "departments/x.md",
    "departments/einkauf/x.md",
    "departments/ein-kauf/x.md",
    "departments/einkauf/a/b/x.md",
    "departments/einkauf/x.md.bak",
    "docs/departments/einkauf/x.md",
  ]) {
    expect(isDocumentFile(path), path).toBe(isDocumentPath(path));
  }
});

describe("a document in the model (spec 1.6)", () => {
  const WITH_DOCUMENT = `department einkauf "Einkauf" {
  uses erp
  process p2p "Beschaffung" { step bestellen "Bestellen" { system erp } }
  document bestellen "Bestellen" {
    kind work_instruction
    file "anleitungen/bestellen.md"
    describes p2p step "bestellen"
  }
}
`;

  test("a changed text alone shows as a changed document when two versions are compared", async () => {
    const { app, cookie, main } = await start();
    const declared = await commit(app, cookie, "main", main, {
      upsert: [{ path: EINKAUF_FILE, content: WITH_DOCUMENT }],
    });
    expect(declared.status, JSON.stringify(declared.body)).toBe(201);
    const text = "1. Bestellung öffnen\n2. Prüfen\n3. Speichern\n";
    const changed = await commit(app, cookie, "main", declared.body.commit, {
      upsert: [{ path: DOCUMENT, content: text }],
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(201);
    const compare = await getJson(
      app,
      cookie,
      `/api/v1/compare?base=${declared.body.commit}&head=${changed.body.commit}&mode=direct`,
    );
    expect(compare.status, JSON.stringify(compare.body)).toBe(200);
    expect(compare.body.diff).toMatchObject({
      added: [],
      removed: [],
      changed: [
        {
          key: "document:einkauf.bestellen",
          kind: "document",
          department: "org:einkauf",
          fields: [
            {
              type: "value",
              path: ["content"],
              before: contentIdOf(TEXT),
              after: contentIdOf(text),
            },
          ],
        },
      ],
    });
  });
});

describe("500 documents of 20 KB", () => {
  const COUNT = 500;
  const many = useSeededRepository([
    { ref: "main", parent: null, files: MODEL },
    {
      ref: "scenario/viele",
      parent: 0,
      files: Object.fromEntries(
        Array.from({ length: COUNT }, (_, index) => [
          `departments/einkauf/anleitung-${String(index).padStart(3, "0")}.md`,
          `${index}\n${"x".repeat(20 * 1024)}`,
        ]),
      ),
    },
  ]);

  test("the compile and the workspace answer grow by the list only", async () => {
    const { repoPath, workspace } = await many().copy();
    const inputs: { files: number; documents: number }[] = [];
    const { compile } = await import("@c4visual/engine");
    const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
    const server = await startServer({
      config: { repoPath },
      deps: {
        workspace,
        compile: (files, documents) => {
          inputs.push({ files: size([...files]), documents: size(documents ?? []) });
          return compile(files, documents);
        },
      },
    });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const bytes = async (ref: string) => {
      const base = `/api/v1/refs/${encodeURIComponent(ref)}`;
      expect((await getJson(server.app, cookie, `${base}/diagnostics`)).status).toBe(200);
      return size((await getJson(server.app, cookie, `${base}/workspace`)).body);
    };
    const without = await bytes("main");
    const withDocuments = await bytes("scenario/viele");
    // One entry: a path of 39 characters, an id of 40 and the JSON around them.
    expect(withDocuments - without).toBeLessThan(COUNT * 120);
    const [small, large] = inputs;
    expect(large?.files).toBe(small?.files);
    expect(large?.documents).toBeLessThan(COUNT * 120);
    expect(large?.documents).toBeGreaterThan(COUNT * 40);
  });
});
