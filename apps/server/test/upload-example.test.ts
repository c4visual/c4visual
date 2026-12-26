// Integration test: upload the golden example workspace into an empty repository, then
// read the compiled model and its diagnostics back through the API. The expected diagnostics are
// the README's table (examples/muster-fertigung/README.md), parsed here so they stay in sync.

import {
  DiagnosticsResponse,
  ElementResponse,
  FileResponse,
  ModelResponse,
  RefsResponse,
  UploadPreview,
} from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import {
  type CompanyModel,
  compareElementKeys,
  type Diagnostic,
  documentFileOf,
  documentList,
  type ElementKey,
  isDocumentPath,
  type ModelElement,
} from "@c4visual/model";
import { GitWorkspace } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { login, useTestServer } from "./helpers.ts";
import {
  commitStaged,
  countingCompile,
  EXAMPLE_DIR,
  getJson,
  readTree,
  stage,
  UPLOAD_TIMEOUT,
  zipBase64,
} from "./model-fixtures.ts";

const startServer = useTestServer();

interface Expected {
  readonly severity: string;
  readonly code: string;
  readonly target: string;
}

function expectedDiagnostics(readme: string): Expected[] {
  const rows = [
    ...readme.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \| `([^`]+)`/gm),
  ].map(([, severity, code, target]) => ({ severity, code, target }) as Expected);
  const counts = readme.match(/(\d+) errors, (\d+) warnings, (\d+) infos/);
  expect(counts, "README states the counts").not.toBeNull();
  const [, errors, warnings, infos] = counts ?? [];
  expect(rows.filter((row) => row.severity === "error")).toHaveLength(Number(errors));
  expect(rows.filter((row) => row.severity === "warning")).toHaveLength(Number(warnings));
  expect(rows.filter((row) => row.severity === "info")).toHaveLength(Number(infos));
  return rows;
}

function summary(diagnostics: readonly Diagnostic[]): Expected[] {
  return diagnostics.map(({ severity, code, target }) => ({
    severity,
    code,
    target: target ?? "",
  }));
}

const label = (row: Expected) => `${row.target} ${row.severity} ${row.code}`;
const sorted = (list: Expected[]) => [...list].sort((a, b) => (label(a) < label(b) ? -1 : 1));

// Both tests upload the whole example through git and compile it: one commit of a fixed number of
// git processes, so the example's upload fits the small uploads' timeout.
describe("upload of the example workspace into an empty repository", {
  timeout: UPLOAD_TIMEOUT,
}, () => {
  test("stages, commits and reads back the model and the README's diagnostics", async () => {
    const compileSpy = countingCompile();
    const server = await startServer({ deps: { compile: compileSpy } });
    const cookie = await login(server.app);
    const tree = await readTree(EXAMPLE_DIR);
    const expected = expectedDiagnostics(tree.get("README.md") ?? "");
    const workspaceFiles = new Map([...tree].filter(([path]) => path !== "README.md"));

    // An empty install: no refs yet.
    const empty = await getJson(server.app, cookie, "/api/v1/refs");
    expect(empty).toMatchObject({ status: 200, body: { refs: [] } });

    // Stage the folder zipped as a whole (one wrapper folder, as Windows' "Send to zip" does).
    const zip = zipBase64(
      [...tree].map(([path, content]) => [`muster-fertigung/${path}`, content]),
    );
    const staged = await stage(server.app, cookie, "main", { kind: "zip", data: zip });
    expect(staged.status).toBe(201);
    const preview = UploadPreview.parse(staged.body);
    expect(preview).toMatchObject({ ref: "main", baseCommit: null, canCommit: true });
    expect(preview.ignored).toEqual(["README.md"]);
    expect(preview.files).toEqual(
      [...workspaceFiles.keys()].map((path) => ({ path, change: "added" })),
    );
    expect(sorted(summary(preview.diagnostics))).toEqual(sorted(expected));
    // The texts of documents are a list with content ids beside the files (spec 1.6).
    const texts = [...workspaceFiles].filter(([path]) => isDocumentPath(path));
    const direct = await compile(
      workspaceFiles,
      documentList(texts.map(([path, text]) => documentFileOf(path, text))),
    );
    const keys = (Object.keys(direct.model.elements) as ElementKey[]).sort(compareElementKeys);
    expect(preview.elements).toEqual({ added: keys, removed: [], changed: [] });
    expect(preview.diff.added.map((entry) => entry.key)).toEqual(keys);
    expect(preview.diff.added.find((entry) => entry.key === "process:o2c")).toEqual({
      key: "process:o2c",
      kind: "process",
      department: "org:vertrieb",
    });
    // Every element is new, so the preview names all of them (the web app has no model of main
    // yet), its parts and columns with their parents, and the steps of every process.
    const elements = direct.model.elements as Readonly<Record<string, ModelElement>>;
    expect(Object.keys(preview.names)).toEqual(keys);
    expect(preview.names).toEqual(
      Object.fromEntries(keys.map((key) => [key, elements[key]?.name])),
    );
    const parts = Object.values(elements).flatMap((element) =>
      element.kind === "module" ||
      element.kind === "container" ||
      element.kind === "component" ||
      element.kind === "attributeGroup" ||
      element.kind === "column"
        ? [[element.key, element.parent] as const]
        : [],
    );
    expect(parts.length).toBeGreaterThan(0);
    expect(preview.parents).toEqual(Object.fromEntries(parts));
    const processes = Object.values(elements).filter((element) => element.kind === "process");
    expect(Object.keys(preview.steps)).toEqual(processes.map((process) => process.key).sort());
    for (const process of processes) {
      expect(preview.steps[process.key]).toEqual(
        Object.fromEntries(process.steps.map((step) => [step.id, step.name])),
      );
    }
    // The README's Medienbruch: both of its BPMN steps have a name to show.
    const medienbruch = preview.diagnostics.find((diagnostic) => diagnostic.code === "C4V-PR-003");
    const o2cSteps = preview.steps["process:o2c"] ?? {};
    expect(o2cSteps[String(medienbruch?.params.fromStep)]).toEqual(expect.any(String));
    expect(o2cSteps[String(medienbruch?.params.toStep)]).toEqual(expect.any(String));

    // Commit: main is created.
    const committed = await commitStaged(server.app, cookie, "main", preview.id);
    expect(committed.status).toBe(200);
    expect(committed.body).toMatchObject({ ref: "main", parent: null });
    const { commit } = committed.body;
    const compilesAfterCommit = compileSpy.calls;

    const refs = RefsResponse.parse((await getJson(server.app, cookie, "/api/v1/refs")).body);
    expect(refs.refs).toEqual([
      {
        name: "main",
        kind: "main",
        commit,
        committedAt: expect.any(String),
        author: expect.any(String),
      },
    ]);

    // The model and the diagnostics, read back.
    const model = await getJson(server.app, cookie, "/api/v1/refs/main/model");
    expect(model.status).toBe(200);
    const modelBody = ModelResponse.parse(model.body);
    expect(modelBody.commit).toBe(commit);
    expect(modelBody.model).toEqual(direct.model);
    expect(Object.keys(modelBody.model.elements)).toHaveLength(direct.stats.elements);
    // What the views need besides the diagnostics: BPMN step order and task coverage.
    expect(modelBody.stepSequences).toEqual(direct.stepSequences);
    expect(Object.keys(modelBody.stepSequences)).toContain("process:o2c");
    expect(modelBody.bpmnCoverage).toEqual(direct.bpmnCoverage);

    // The BPMN file of the journey's BPMN pane, by its workspace path.
    const bpmnPath = "departments/vertrieb/processes/order-to-cash.bpmn";
    const bpmn = await getJson(
      server.app,
      cookie,
      `/api/v1/refs/main/files/${encodeURIComponent(bpmnPath)}`,
    );
    expect(bpmn.status).toBe(200);
    expect(FileResponse.parse(bpmn.body)).toEqual({
      commit,
      path: bpmnPath,
      content: workspaceFiles.get(bpmnPath),
    });

    const diagnostics = await getJson(server.app, cookie, "/api/v1/refs/main/diagnostics");
    const diagnosticsBody = DiagnosticsResponse.parse(diagnostics.body);
    expect(diagnosticsBody.commit).toBe(commit);
    expect(sorted(summary(diagnosticsBody.diagnostics))).toEqual(sorted(expected));
    expect(diagnosticsBody.diagnostics).toEqual(direct.diagnostics);

    // Filters: Einkauf's warnings are its two shadow-IT findings.
    const einkauf = await getJson(
      server.app,
      cookie,
      "/api/v1/refs/main/diagnostics?severity=warning&department=org%3Aeinkauf",
    );
    const einkaufWarnings = expected.filter(
      (row) => row.severity === "warning" && /^[a-z]+:einkauf\./.test(row.target),
    );
    expect(einkaufWarnings).toHaveLength(2);
    expect(sorted(summary(DiagnosticsResponse.parse(einkauf.body).diagnostics))).toEqual(
      sorted(einkaufWarnings),
    );

    // Element detail: the order-to-cash process, its Medienbruch and its step outside the value
    // stream's target (spec 1.4).
    const o2c = await getJson(server.app, cookie, "/api/v1/refs/main/elements/process%3Ao2c");
    const element = ElementResponse.parse(o2c.body);
    expect(element.element).toMatchObject({ key: "process:o2c", kind: "process" });
    expect(sorted(summary(element.diagnostics))).toEqual(
      sorted(expected.filter((row) => row.target === "process:o2c")),
    );

    // The commit-id URL answers the same, and nothing was compiled after the commit: the staged
    // result was stored for the new commit.
    const byCommit = await getJson(server.app, cookie, `/api/v1/refs/${commit}/model`);
    expect(byCommit.body).toEqual(model.body);
    expect(compileSpy.calls).toBe(compilesAfterCommit);

    // The repository holds exactly the workspace files.
    const repository = await GitWorkspace.open(server.repoPath);
    expect(await repository.readFiles("main")).toEqual(
      new Map([...workspaceFiles].filter(([path]) => !isDocumentPath(path))),
    );
    for (const [path, text] of texts) {
      expect(await repository.readFile("main", path), path).toBe(text);
    }
    const info = await repository.readCommit(commit);
    expect(info?.author).toMatchObject({ name: "admin" });
    expect(info?.message.split("\n")[0]).toBe(`Upload to main: ${workspaceFiles.size} added`);
  });

  test("a restarted server serves the model from the database without compiling", async () => {
    const first = await startServer();
    const cookie = await login(first.app);
    const tree = await readTree(EXAMPLE_DIR);
    const staged = await stage(first.app, cookie, "main", {
      kind: "zip",
      data: zipBase64([...tree]),
    });
    expect(staged.status).toBe(201);
    expect((await commitStaged(first.app, cookie, "main", staged.body.id)).status).toBe(200);
    const before = (await getJson(first.app, cookie, "/api/v1/refs/main/model")).body;
    await first.app.close();

    const compileSpy = countingCompile();
    const second = await startServer({
      database: first,
      config: { repoPath: first.repoPath },
      deps: { compile: compileSpy },
    });
    const secondCookie = await login(second.app);
    const after = await getJson(second.app, secondCookie, "/api/v1/refs/main/model");
    expect(after.status).toBe(200);
    expect(after.body).toEqual(before);
    // Same key order as the fresh compile: the cache table keeps the JSON text as written.
    const model = (after.body as { model: CompanyModel }).model;
    const fresh = (before as { model: CompanyModel }).model;
    expect(Object.keys(model.elements)).toEqual(Object.keys(fresh.elements));
    expect(compileSpy.calls).toBe(0);
  });
});
