import {
  CLIENT_ORIGINS,
  ClientOrigin,
  CommitUploadRequest,
  CommitUploadResponse,
  CompileErrorsDetails,
  checkFileChanges,
  compareRefs,
  DiagnosticsQuery,
  DiagnosticsResponse,
  ElementParams,
  ElementResponse,
  FILE_CHANGES_LIMITS,
  type FileChanges,
  FileChangesSchema,
  FileChangesShape,
  FileParams,
  FileResponse,
  fileChangesSchema,
  HealthResponse,
  INVALID_CHANGES_REASONS,
  InvalidChangesDetails,
  LoginRequest,
  ModelDiffSchema,
  ModelResponse,
  movedPathsProblem,
  ORIGINS,
  Origin,
  PayloadTooLargeDetails,
  ProposeUploadParams,
  ProposeUploadRequest,
  RefInfo,
  RefsResponse,
  Session,
  UploadParams,
  UploadPreview,
  UploadRequest,
  UploadTargetParams,
  WorkspaceResponse,
  withMovedPaths,
} from "@c4visual/api-contract";
import type {
  CompanyModel,
  Diagnostic,
  ElementKey,
  ModelDiff,
  ModelElement,
  StepSequences,
  System,
} from "@c4visual/model";
import { describe, expect, expectTypeOf, test } from "vitest";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const PARENT = "89abcdef0123456789abcdef0123456789abcdef";

const range = { start: { line: 2, character: 2 }, end: { line: 8, character: 3 } };

const erp: System = {
  kind: "system",
  key: "element:erp",
  id: "erp",
  name: "ERP",
  tags: [],
  properties: {},
  provenance: { file: "catalog/systems.c4v", range, selectionRange: range, local: false },
  category: "erp",
  level: 4,
  sites: [],
  supports: [],
  external: false,
  relationships: [],
};

const model: CompanyModel = { elements: { "element:erp": erp } };

const diagnostic: Diagnostic = {
  code: "C4V-SYS-001",
  severity: "warning",
  params: { system: "element:erp" },
  target: "element:erp",
  source: { file: "catalog/systems.c4v", range },
};

describe("auth", () => {
  test("LoginRequest accepts username and password only", () => {
    expect(LoginRequest.parse({ username: "admin", password: "secret" })).toEqual({
      username: "admin",
      password: "secret",
    });
    expect(LoginRequest.safeParse({ username: "", password: "secret" }).success).toBe(false);
    expect(LoginRequest.safeParse({ username: "admin" }).success).toBe(false);
    expect(
      LoginRequest.safeParse({ username: "admin", password: "x", role: "admin" }).success,
    ).toBe(false);
  });

  test("Session carries user, highest role and department scopes as org keys", () => {
    const session = {
      user: { id: "3f1c0a52-8d7e-4c1b-9a63-2b7f4e0d9c11", displayName: "Eva Einkauf" },
      role: "keyuser",
      departments: ["org:einkauf", "org:logistik"],
      aiAvailable: false,
      gitHttp: true,
    };
    expect(Session.parse(session)).toEqual(session);
    // An older server sends no gitHttp: no git line that cannot work.
    const { gitHttp: _, ...older } = session;
    expect(Session.parse(older).gitHttp).toBe(false);
    expect(Session.parse({ ...session, role: null, departments: [] }).role).toBeNull();
    expect(Session.parse({ ...session, user: { id: "u1", displayName: null } }).user).toEqual({
      id: "u1",
      displayName: null,
    });
  });

  test("Session rejects unknown roles and department ids that are not org keys", () => {
    const user = { id: "u1", displayName: null };
    expect(Session.safeParse({ user, role: "owner", departments: [] }).success).toBe(false);
    expect(Session.safeParse({ user, role: "keyuser", departments: ["einkauf"] }).success).toBe(
      false,
    );
    expect(Session.safeParse({ user, departments: [] }).success).toBe(false);
  });

  test("HealthResponse is ok only; failures use the error shape", () => {
    expect(
      HealthResponse.parse({ status: "ok", version: "0.0.0-dev+unknown", commit: null }),
    ).toEqual({ status: "ok", version: "0.0.0-dev+unknown", commit: null });
    expect(HealthResponse.safeParse({ status: "unavailable" }).success).toBe(false);
  });
});

describe("refs", () => {
  const main = {
    name: "main",
    kind: "main",
    commit: COMMIT,
    committedAt: "2026-11-04T18:40:53.000Z",
    author: "Sabine Krüger",
  };

  test("RefInfo accepts every ref kind with a matching name", () => {
    expect(RefInfo.parse(main)).toEqual(main);
    for (const [name, kind] of [
      ["scenario/erp-2027", "scenario"],
      ["proposal/42", "proposal"],
      ["snapshot/ist-2026-q4", "snapshot"],
    ]) {
      expect(RefInfo.safeParse({ ...main, name, kind }).success, name).toBe(true);
    }
  });

  test("RefInfo rejects a kind that contradicts the name, and bad commits", () => {
    expect(RefInfo.safeParse({ ...main, name: "snapshot/ist-2026-q4" }).success).toBe(false);
    expect(RefInfo.safeParse({ ...main, kind: "tag" }).success).toBe(false);
    expect(RefInfo.safeParse({ ...main, commit: "abc1234" }).success).toBe(false);
    expect(RefInfo.safeParse({ ...main, committedAt: "yesterday" }).success).toBe(false);
    // Who moved the ref: every listed head names its author.
    const { author: _, ...withoutAuthor } = main;
    expect(RefInfo.safeParse(withoutAuthor).success).toBe(false);
  });

  test("RefsResponse may be empty (repository without commits)", () => {
    expect(RefsResponse.parse({ refs: [] })).toEqual({ refs: [] });
    expect(RefsResponse.parse({ refs: [main] }).refs).toHaveLength(1);
  });

  test("compareRefs orders main, scenarios, proposals, snapshots, then by name", () => {
    const names = [
      "snapshot/ist-2026-q4",
      "proposal/7",
      "scenario/mes-2028",
      "main",
      "snapshot/ist-2025-q4",
      "scenario/erp-2027",
    ];
    const sorted = names.map((name) => ({ name })).sort(compareRefs);
    expect(sorted.map((ref) => ref.name)).toEqual([
      "main",
      "scenario/erp-2027",
      "scenario/mes-2028",
      "proposal/7",
      "snapshot/ist-2025-q4",
      "snapshot/ist-2026-q4",
    ]);
  });
});

describe("compiled model, diagnostics and elements", () => {
  const stepSequences: StepSequences = { "process:o2c": { order: ["Task_A", "Task_B"] } };
  const bpmnCoverage = [
    { process: "process:o2c", total: 3, mapped: ["Task_A", "Task_B"], unmapped: ["Task_C"] },
  ];

  test("ModelResponse carries the commit, the model, step sequences and BPMN coverage", () => {
    const parsed = ModelResponse.parse({ commit: COMMIT, model, stepSequences, bpmnCoverage });
    expect(parsed.model).toBe(model);
    expectTypeOf(parsed.model).toEqualTypeOf<CompanyModel>();
    expect(parsed.stepSequences).toBe(stepSequences);
    expectTypeOf(parsed.stepSequences).toEqualTypeOf<StepSequences>();
    expect(parsed.bpmnCoverage).toEqual(bpmnCoverage);
    const valid = { commit: COMMIT, model, stepSequences, bpmnCoverage };
    expect(ModelResponse.safeParse({ ...valid, model: { elements: [] } }).success).toBe(false);
    expect(ModelResponse.safeParse({ ...valid, model: null }).success).toBe(false);
    expect(ModelResponse.safeParse({ model, stepSequences, bpmnCoverage }).success).toBe(false);
    expect(ModelResponse.safeParse({ commit: COMMIT, model, bpmnCoverage }).success).toBe(false);
    expect(ModelResponse.safeParse({ ...valid, stepSequences: [] }).success).toBe(false);
    expect(
      ModelResponse.safeParse({ ...valid, bpmnCoverage: [{ process: "o2c", total: 1 }] }).success,
    ).toBe(false);
  });

  test("DiagnosticsQuery accepts single and repeated filters", () => {
    expect(DiagnosticsQuery.parse({})).toEqual({});
    expect(
      DiagnosticsQuery.parse({
        severity: "error",
        department: ["org:einkauf", "org:vertrieb"],
        code: "C4V-MD-001",
      }),
    ).toEqual({
      severity: ["error"],
      department: ["org:einkauf", "org:vertrieb"],
      code: ["C4V-MD-001"],
    });
  });

  test("DiagnosticsQuery rejects unknown values and unknown filters", () => {
    expect(DiagnosticsQuery.safeParse({ severity: "fatal" }).success).toBe(false);
    expect(DiagnosticsQuery.safeParse({ department: "einkauf" }).success).toBe(false);
    expect(DiagnosticsQuery.safeParse({ code: "MD-001" }).success).toBe(false);
    expect(DiagnosticsQuery.safeParse({ severty: "error" }).success).toBe(false);
  });

  test("DiagnosticsResponse accepts model diagnostics and rejects pre-formatted text", () => {
    const parsed = DiagnosticsResponse.parse({ commit: COMMIT, diagnostics: [diagnostic] });
    expectTypeOf(parsed.diagnostics).toEqualTypeOf<Diagnostic[]>();
    expect(parsed.diagnostics).toEqual([diagnostic]);
    expect(
      DiagnosticsResponse.safeParse({ commit: COMMIT, diagnostics: ["C4V-SYS-001: no owner"] })
        .success,
    ).toBe(false);
    expect(
      DiagnosticsResponse.safeParse({
        commit: COMMIT,
        diagnostics: [{ ...diagnostic, severity: "fatal" }],
      }).success,
    ).toBe(false);
  });

  test("ElementParams take a ref or commit and an element key", () => {
    expect(ElementParams.parse({ ref: "main", key: "element:erp.pps" })).toEqual({
      ref: "main",
      key: "element:erp.pps",
    });
    expect(ElementParams.safeParse({ ref: COMMIT, key: "data:material.dispo" }).success).toBe(true);
    expect(ElementParams.safeParse({ ref: "main", key: "erp" }).success).toBe(false);
  });

  test("ElementResponse carries the element and its diagnostics", () => {
    const parsed = ElementResponse.parse({
      commit: COMMIT,
      element: erp,
      diagnostics: [diagnostic],
    });
    expectTypeOf(parsed.element).toEqualTypeOf<ModelElement>();
    expect(parsed.element).toBe(erp);
    expect(
      ElementResponse.safeParse({ commit: COMMIT, element: { key: "erp" }, diagnostics: [] })
        .success,
    ).toBe(false);
  });
});

describe("files", () => {
  test("FileParams take a ref or commit and a workspace file path", () => {
    const path = "departments/vertrieb/processes/order-to-cash.bpmn";
    expect(FileParams.parse({ ref: "main", path })).toEqual({ ref: "main", path });
    expect(FileParams.safeParse({ ref: COMMIT, path: "catalog/systems.c4v" }).success).toBe(true);
    expect(FileParams.safeParse({ ref: "main", path: "c4visual.json" }).success).toBe(true);
    for (const bad of ["README.md", "../catalog/systems.c4v", "/catalog/a.c4v", "cataloga.c4v"]) {
      expect(FileParams.safeParse({ ref: "main", path: bad }).success, bad).toBe(false);
    }
  });

  test("FileResponse carries the commit, the path and the text", () => {
    const answer = { commit: COMMIT, path: "catalog/systems.c4v", content: "system erp" };
    expect(FileResponse.parse(answer)).toEqual(answer);
    expect(FileResponse.safeParse({ ...answer, content: undefined }).success).toBe(false);
  });

  test("WorkspaceResponse carries the commit and every file, sorted by path", () => {
    const files = [
      { path: "c4visual.json", content: "{}\n" },
      { path: "catalog/systems.c4v", content: "system erp" },
      { path: "departments/vertrieb/processes/order-to-cash.bpmn", content: "<definitions/>" },
      // The compiler reads workspace files outside the layout too (and reports them).
      { path: "notes/extra.c4v", content: "" },
    ];
    expect(WorkspaceResponse.parse({ commit: COMMIT, files })).toEqual({ commit: COMMIT, files });
    expect(WorkspaceResponse.parse({ commit: COMMIT, files: [] })).toEqual({
      commit: COMMIT,
      files: [],
    });
  });

  test("WorkspaceResponse rejects unsorted or repeated paths and incomplete files", () => {
    const a = { path: "catalog/a.c4v", content: "a" };
    const b = { path: "catalog/b.c4v", content: "b" };
    for (const files of [[b, a], [a, a], [a, { ...b, path: "" }], [{ path: a.path }]]) {
      expect(WorkspaceResponse.safeParse({ commit: COMMIT, files }).success).toBe(false);
    }
    // Code-unit order, as GitWorkspace.readFiles sorts: "Z" (0x5A) before "a" (0x61).
    const upper = { path: "catalog/Z.c4v", content: "" };
    expect(WorkspaceResponse.safeParse({ commit: COMMIT, files: [upper, a] }).success).toBe(true);
    expect(WorkspaceResponse.safeParse({ commit: COMMIT, files: [a, upper] }).success).toBe(false);
    expect(WorkspaceResponse.safeParse({ commit: "main", files: [a] }).success).toBe(false);
  });

  test("WorkspaceResponse gives the empty tree of a missing main as commit null without files", () => {
    expect(WorkspaceResponse.parse({ commit: null, files: [] })).toEqual({
      commit: null,
      files: [],
    });
    const file = { path: "c4visual.json", content: "{}\n" };
    expect(WorkspaceResponse.safeParse({ commit: null, files: [file] }).success).toBe(false);
    expect(WorkspaceResponse.safeParse({ files: [] }).success).toBe(false);
  });
});

describe("upload", () => {
  const files = [
    { path: "catalog/systems.c4v", content: 'system erp "ERP" {}\n' },
    { path: "departments/vertrieb/processes/o2c.bpmn", content: "<definitions/>" },
  ];

  test("UploadRequest accepts files or a base64 zip", () => {
    expect(UploadRequest.parse({ kind: "files", files })).toEqual({ kind: "files", files });
    expect(UploadRequest.parse({ kind: "zip", data: "UEsDBBQAAAAA" })).toEqual({
      kind: "zip",
      data: "UEsDBBQAAAAA",
    });
  });

  test("UploadRequest rejects unsafe and duplicate paths, empty uploads and bad base64", () => {
    const reject = [
      { kind: "files", files: [] },
      { kind: "files", files: [{ path: "../etc/passwd", content: "" }] },
      { kind: "files", files: [{ path: "/catalog/systems.c4v", content: "" }] },
      { kind: "files", files: [{ path: "catalog\\systems.c4v", content: "" }] },
      { kind: "files", files: [files[0], files[0]] },
      { kind: "files", files: [{ path: "catalog/systems.c4v" }] },
      { kind: "zip", data: "" },
      { kind: "zip", data: "not base64!" },
      { kind: "tarball", data: "UEsDBBQAAAAA" },
      { files },
    ];
    for (const body of reject) {
      expect(UploadRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  test("UploadPreview carries the compile result and the semantic diff", () => {
    const preview = {
      id: "u_9f2c4e1a7b3d",
      ref: "main",
      baseCommit: null,
      expiresAt: "2026-11-04T19:40:53.000Z",
      files: [{ path: "catalog/systems.c4v", change: "added" }],
      ignored: ["README.md"],
      diagnostics: [diagnostic],
      introduced: [],
      delta: { introduced: [diagnostic], resolved: [] },
      elements: { added: ["element:erp"], removed: [], changed: [] },
      diff: { added: [{ key: "element:erp", kind: "system" }], removed: [], changed: [] },
      names: {},
      parents: {},
      steps: {},
      canCommit: true,
    };
    expect(UploadPreview.parse(preview)).toEqual(preview);
    expect(UploadPreview.parse({ ...preview, baseCommit: COMMIT }).baseCommit).toBe(COMMIT);
    expect(UploadPreview.safeParse({ ...preview, ref: "snapshot/ist-2026-q4" }).success).toBe(
      false,
    );
    expect(
      UploadPreview.safeParse({ ...preview, files: [{ path: "a.c4v", change: "deleted" }] })
        .success,
    ).toBe(false);
    expect(
      UploadPreview.safeParse({
        ...preview,
        elements: { added: ["erp"], removed: [], changed: [] },
      }).success,
    ).toBe(false);
    expect(UploadPreview.safeParse({ ...preview, id: "x" }).success).toBe(false);
    expect(UploadPreview.safeParse({ ...preview, diff: undefined }).success).toBe(false);
    // The gate's introduced errors and the delta are part of every preview.
    expect(UploadPreview.safeParse({ ...preview, introduced: undefined }).success).toBe(false);
    expect(UploadPreview.safeParse({ ...preview, delta: { introduced: [] } }).success).toBe(false);
    expect(UploadPreview.parse({ ...preview, ref: "proposal/12" }).ref).toBe("proposal/12");
  });

  test("uploads stage onto main, scenarios and proposals, and commit onto main and scenarios", () => {
    const uploadId = "u_9f2c4e1a7b3d";
    for (const ref of ["main", "scenario/erp-2027", "proposal/12", "proposal/vertrieb-fix"]) {
      expect(UploadTargetParams.safeParse({ ref }).success, ref).toBe(true);
      expect(ProposeUploadParams.safeParse({ ref, uploadId }).success, ref).toBe(true);
    }
    expect(UploadTargetParams.safeParse({ ref: "snapshot/ist-2026-q4" }).success).toBe(false);
    expect(ProposeUploadParams.safeParse({ ref: "snapshot/ist-2026-q4", uploadId }).success).toBe(
      false,
    );
    expect(UploadParams.safeParse({ ref: "main", uploadId }).success).toBe(true);
    expect(UploadParams.safeParse({ ref: "proposal/12", uploadId }).success).toBe(false);
  });

  test("ProposeUploadRequest: an optional title, description and message", () => {
    expect(ProposeUploadRequest.parse({})).toEqual({});
    expect(
      ProposeUploadRequest.parse({ title: "  Neue Lieferanten  ", description: "Bitte prüfen" }),
    ).toEqual({ title: "Neue Lieferanten", description: "Bitte prüfen" });
    for (const body of [
      { title: "" },
      { title: "two\nlines" },
      { title: "x".repeat(121) },
      { description: "x".repeat(4001) },
      { message: " " },
      { target: "main" },
    ]) {
      expect(ProposeUploadRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  test("ModelDiffSchema takes the model's diff with field changes", () => {
    const diff: ModelDiff = {
      added: [{ key: "role:vertrieb.innendienst", kind: "role", department: "org:vertrieb" }],
      removed: [],
      changed: [
        {
          key: "interface:erp_mes",
          kind: "interface",
          fields: [
            { type: "items", path: ["carries"], added: ["data:bom"], removed: [] },
            { type: "value", path: ["target"], before: "element:mes", after: "element:plm" },
          ],
        },
      ],
    };
    expect(ModelDiffSchema.parse(diff)).toEqual(diff);
    for (const invalid of [
      { added: [], removed: [] },
      { added: [{ key: "erp" }], removed: [], changed: [] },
      { added: [], removed: [], changed: [{ key: "element:erp" }] },
      [],
    ]) {
      expect(ModelDiffSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  test("ModelDiffSchema carries the value scales that differ", () => {
    const diff: ModelDiff = {
      added: [],
      removed: [],
      changed: [],
      propertyScales: [
        { property: "aufwand", change: "added", after: ["S", "M", "L"] },
        {
          property: "criticality",
          change: "changed",
          before: ["niedrig", "hoch"],
          after: ["niedrig", "mittel", "hoch"],
        },
        { property: "lifecycle", change: "removed", before: ["plan", "active"] },
      ],
    };
    expect(ModelDiffSchema.parse(diff)).toEqual(diff);
    const none = { added: [], removed: [], changed: [] };
    for (const propertyScales of [
      {},
      [{ property: "criticality" }],
      [{ property: "criticality", change: "renamed", after: ["x"] }],
      [{ property: "criticality", change: "added" }],
      [{ property: "criticality", change: "added", before: ["x"], after: ["x"] }],
      [{ property: "criticality", change: "removed", after: ["x"] }],
      [{ property: "criticality", change: "changed", before: ["x"] }],
      [{ property: "criticality", change: "changed", before: ["x"], after: [1] }],
      [{ change: "added", after: ["x"] }],
    ]) {
      const invalid = { ...none, propertyScales };
      expect(ModelDiffSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  test("ModelDiffSchema validates each changed workspace setting's values", () => {
    const empty = { added: [], removed: [], changed: [] };
    const workspaceSettings = [
      { setting: "currency", before: "EUR", after: "USD" },
      { setting: "fiscalYearStart", before: 1, after: 4 },
    ];
    const diff = { ...empty, workspaceSettings };
    expect(ModelDiffSchema.parse(diff)).toEqual(diff);
    for (const setting of [
      { setting: "fiscalYearStart", before: 0, after: 4 },
      { setting: "currency", before: 1, after: 4 },
      { setting: "currency" },
    ]) {
      expect(ModelDiffSchema.safeParse({ ...empty, workspaceSettings: [setting] }).success).toBe(
        false,
      );
    }
  });

  test("UploadPreview names the elements, parts' parents and steps by key", () => {
    const preview = {
      id: "u_9f2c4e1a7b3d",
      ref: "main",
      baseCommit: null,
      expiresAt: "2026-11-04T19:40:53.000Z",
      files: [{ path: "catalog/systems.c4v", change: "added" }],
      ignored: [],
      diagnostics: [diagnostic],
      introduced: [],
      delta: { introduced: [diagnostic], resolved: [] },
      elements: {
        added: ["element:erp", "element:erp.pps", "process:o2c"],
        removed: [],
        changed: [],
      },
      diff: {
        added: [
          { key: "element:erp", kind: "system" },
          { key: "element:erp.pps", kind: "module" },
          { key: "process:o2c", kind: "process", department: "org:vertrieb" },
        ],
        removed: [],
        changed: [],
      },
      names: { "element:erp": "ERP", "element:erp.pps": "PPS", "process:o2c": "Order-to-Cash" },
      parents: { "element:erp.pps": "element:erp" },
      steps: { "process:o2c": { Task_Angebot: "Angebot erstellen" } },
      canCommit: true,
    };
    const parsed = UploadPreview.parse(preview);
    expect(parsed).toEqual(preview);
    expectTypeOf(parsed.names).toEqualTypeOf<Record<ElementKey, string>>();
    expectTypeOf(parsed.parents).toEqualTypeOf<Record<ElementKey, ElementKey>>();
    expectTypeOf(parsed.steps).toEqualTypeOf<Record<ElementKey, Record<string, string>>>();
    // Keys are element keys; names and step names are text; parents are element keys.
    for (const invalid of [
      { names: { erp: "ERP" } },
      { names: { "element:erp": 1 } },
      { parents: { "element:erp.pps": "erp" } },
      { steps: { o2c: { Task_Angebot: "Angebot erstellen" } } },
      { steps: { "process:o2c": { Task_Angebot: null } } },
      { names: undefined },
      { parents: undefined },
      { steps: undefined },
    ]) {
      expect(
        UploadPreview.safeParse({ ...preview, ...invalid }).success,
        JSON.stringify(invalid),
      ).toBe(false);
    }
  });

  test("CommitUploadRequest takes an optional, trimmed message", () => {
    expect(CommitUploadRequest.parse({})).toEqual({});
    expect(CommitUploadRequest.parse({ message: "  Einkauf Q4  " })).toEqual({
      message: "Einkauf Q4",
    });
    expect(CommitUploadRequest.safeParse({ message: "   " }).success).toBe(false);
    // The shared `CommitMessage` (1-4000), as on every other write that commits.
    expect(CommitUploadRequest.safeParse({ message: "x".repeat(4000) }).success).toBe(true);
    expect(CommitUploadRequest.safeParse({ message: "x".repeat(4001) }).success).toBe(false);
  });

  test("CommitUploadResponse names the new commit and its parent", () => {
    expect(CommitUploadResponse.parse({ ref: "main", commit: COMMIT, parent: PARENT })).toEqual({
      ref: "main",
      commit: COMMIT,
      parent: PARENT,
    });
    expect(CommitUploadResponse.parse({ ref: "main", commit: COMMIT, parent: null }).parent).toBe(
      null,
    );
    expect(CommitUploadResponse.safeParse({ ref: "main", parent: null }).success).toBe(false);
  });
});

describe("file changes", () => {
  const systems = { path: "catalog/systems.c4v", content: 'system erp "ERP" {}\n' };
  const o2c = { path: "departments/vertrieb/processes/o2c.bpmn", content: "<definitions/>" };

  /**
   * The `details.reason` (or the code, for a size refusal) that `FileChangesSchema` and
   * `checkFileChanges` agree on, or `undefined` if both accept.
   */
  function refusal(changes: unknown): string | undefined {
    const shape = FileChangesShape.safeParse(changes);
    if (!shape.success) throw new Error(`Not a change set: ${JSON.stringify(changes)}`);
    const problem = checkFileChanges(shape.data);
    const parsed = FileChangesSchema.safeParse(changes);
    expect(parsed.success, JSON.stringify(changes)).toBe(problem === undefined);
    if (problem === undefined) return undefined;
    expect(parsed.error?.issues).toHaveLength(1);
    const issue = parsed.error?.issues[0] as { message: string; params?: unknown } | undefined;
    expect(issue?.message).toBe(problem.message);
    expect(issue?.params).toEqual({ code: problem.code, details: problem.details });
    return problem.code === "invalid_changes" ? problem.details.reason : problem.code;
  }

  test("FileChangesSchema accepts workspace files to write and delete; lists default to []", () => {
    const changes = {
      upsert: [{ path: "c4visual.json", content: "{}" }, systems, o2c],
      delete: ["departments/vertrieb/old.c4v"],
    };
    expect(FileChangesSchema.parse(changes)).toEqual(changes);
    expect(FileChangesSchema.parse({ upsert: [systems] })).toEqual({
      upsert: [systems],
      delete: [],
    });
    expect(FileChangesSchema.parse({ delete: [o2c.path] })).toEqual({
      upsert: [],
      delete: [o2c.path],
    });
    expectTypeOf(FileChangesSchema.parse(changes)).toEqualTypeOf<FileChanges>();
    expectTypeOf<FileChanges>().toEqualTypeOf<{
      upsert: { path: string; content: string }[];
      delete: string[];
    }>();
  });

  test("FileChangesShape checks the structure only; unknown keys are refused", () => {
    for (const invalid of [
      { upsert: [{ path: systems.path }] },
      { upsert: [{ ...systems, mode: "100644" }] },
      { delete: [1] },
      { upsert: [], delete: [], base: "main" },
      null,
    ]) {
      expect(FileChangesShape.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
      expect(FileChangesSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
    expect(FileChangesShape.parse({ upsert: [{ path: "../x", content: "" }] }).upsert).toEqual([
      { path: "../x", content: "" },
    ]);
  });

  // One accepted and one refused change set per reason the contract checks. The other reasons
  // need the repository: the server refuses them, the contract lets those sets through.
  const cases: Record<
    (typeof INVALID_CHANGES_REASONS)[number],
    { readonly accept: unknown; readonly reject?: unknown; readonly path?: string }
  > = {
    "no-changes": { accept: { delete: [systems.path] }, reject: { upsert: [], delete: [] } },
    "duplicate-path": {
      accept: { upsert: [systems], delete: [o2c.path] },
      reject: { upsert: [systems], delete: [systems.path] },
      path: systems.path,
    },
    "unsafe-path": {
      accept: { upsert: [{ path: "departments/vertrieb/git-tools.c4v", content: "" }] },
      reject: { upsert: [{ path: "departments/vertrieb/.Git/hooks.c4v", content: "" }] },
      path: "departments/vertrieb/.Git/hooks.c4v",
    },
    "not-workspace-file": {
      accept: { upsert: [{ path: "departments/vertrieb/README.c4v", content: "" }] },
      reject: { delete: ["README.md"] },
      path: "README.md",
    },
    "missing-delete": { accept: { delete: ["departments/vertrieb/gone.c4v"] } },
    "base-not-on-target": { accept: { upsert: [systems] } },
    "up-to-date": { accept: { upsert: [o2c] } },
    "not-unicode": {
      // An emoji is a surrogate pair; its high half alone is not Unicode text.
      accept: { upsert: [{ path: systems.path, content: 'system erp "ERP \u{1f3ed}" {}\n' }] },
      reject: { upsert: [o2c, { path: systems.path, content: 'system erp "ERP \ud83c" {}\n' }] },
      path: systems.path,
    },
    "invalid-renamed-key": { accept: { upsert: [systems] } },
    "invalid-moved-path": { accept: { upsert: [systems] } },
    "document-too-large": {
      accept: { upsert: [{ path: "catalog/erp.md", content: "\r\n".repeat(1024 * 1024) }] },
      reject: { upsert: [{ path: "catalog/erp.md", content: "x".repeat(1024 * 1024 + 1) }] },
      path: "catalog/erp.md",
    },
  };

  test.each(INVALID_CHANGES_REASONS)("%s: one accepted and one refused case", (reason) => {
    const { accept, reject, path } = cases[reason];
    expect(refusal(accept)).toBeUndefined();
    const details = path === undefined ? { reason } : { reason, path };
    expect(InvalidChangesDetails.parse(details)).toEqual(details);
    expect(InvalidChangesDetails.safeParse({ reason: reason.replaceAll("-", "_") }).success).toBe(
      false,
    );
    if (reject === undefined) return;
    expect(refusal(reject)).toBe(reason);
    expect(checkFileChanges(FileChangesShape.parse(reject))).toMatchObject({
      code: "invalid_changes",
      details,
    });
  });

  test("invalid-renamed-key names the refused pair and the check it failed", () => {
    const details = {
      reason: "invalid-renamed-key",
      from: "data:old",
      to: "data:victim",
      check: "from-still-declared",
    };
    expect(InvalidChangesDetails.parse(details)).toEqual(details);
    expect(InvalidChangesDetails.safeParse({ ...details, check: "unknown" }).success).toBe(false);
    expect(InvalidChangesDetails.safeParse({ ...details, from: "old" }).success).toBe(false);
  });

  describe("movedPathsProblem and withMovedPaths", () => {
    const old = "catalog/systems.c4v";
    const moved = "catalog/it/systems.c4v";
    const base = new Set([old, o2c.path]);
    // Moved and edited: a delete of the loaded path and an upsert of a new path, other text.
    const changes = FileChangesShape.parse({
      upsert: [{ path: moved, content: 'system erp "ERP neu" {}\n' }, o2c],
      delete: [old],
    });
    const refused = (from: string) => ({
      code: "invalid_changes",
      message: expect.any(String),
      details: { reason: "invalid-moved-path", path: from },
    });

    test("accepts a move that pairs a deleted path with an upsert of a new path", () => {
      expect(movedPathsProblem(changes, { [old]: moved }, base)).toBeUndefined();
      expect(movedPathsProblem(changes, {}, base)).toBeUndefined();
    });

    test("refuses a from that is not deleted and a to that is no new upsert", () => {
      // Not deleted: o2c is an upsert of the base.
      expect(movedPathsProblem(changes, { [o2c.path]: moved }, base)).toEqual(refused(o2c.path));
      // Not upserted.
      expect(movedPathsProblem(changes, { [old]: "catalog/x.c4v" }, base)).toEqual(refused(old));
      // An upsert onto a file the base has edits that file: never the target of a move.
      expect(movedPathsProblem(changes, { [old]: o2c.path }, base)).toEqual(refused(old));
    });

    test("refuses a to named twice, at the later from", () => {
      const two = FileChangesShape.parse({
        upsert: [{ path: moved, content: "" }],
        delete: [old, "catalog/other.c4v"],
      });
      const both = { [old]: moved, "catalog/other.c4v": moved };
      expect(movedPathsProblem(two, both, new Set([old, "catalog/other.c4v"]))).toEqual(
        refused(old),
      );
    });

    test("merges the reported moves with the computed ones, the reported first", () => {
      expect(withMovedPaths({ "a.c4v": "b.c4v" }, { "c.c4v": "d.c4v" })).toEqual({
        "a.c4v": "b.c4v",
        "c.c4v": "d.c4v",
      });
      // A computed move of the same from, or onto the same to, gives way.
      expect(withMovedPaths({ "a.c4v": "b.c4v" }, { "a.c4v": "x.c4v", "c.c4v": "b.c4v" })).toEqual({
        "a.c4v": "b.c4v",
      });
      expect(Object.keys(withMovedPaths({ "z.c4v": "y.c4v" }, { "a.c4v": "b.c4v" }))).toEqual([
        "a.c4v",
        "z.c4v",
      ]);
    });
  });

  test("unsafe paths are refused: traversal, absolute, Windows, control characters, .git", () => {
    for (const path of [
      "../catalog/systems.c4v",
      "catalog/../departments/x/a.c4v",
      "/catalog/systems.c4v",
      "catalog\\systems.c4v",
      "C:/catalog/systems.c4v",
      "catalog/./systems.c4v",
      "catalog//systems.c4v",
      "catalog/sys\ntems.c4v",
      ".git/config",
      "departments/x/.git/a.c4v",
      "departments/x/.git./a.c4v",
      "departments/x/.GIT /a.c4v",
      "departments/x/git~1/a.c4v",
      "departments/x/.g\u200cit/a.c4v",
      "",
      `catalog/${"a".repeat(600)}.c4v`,
    ]) {
      expect(refusal({ upsert: [{ path, content: "" }] }), JSON.stringify(path)).toBe(
        "unsafe-path",
      );
      expect(refusal({ delete: [path] }), JSON.stringify(path)).toBe("unsafe-path");
    }
  });

  test("an upsert Windows cannot check out is unsafe-path; a delete of it passes", () => {
    for (const path of [
      // Device names as a folder and as a file, in any letter case.
      "departments/con/con.c4v",
      "departments/aux/nul.c4v",
      "departments/lpt1/prozess.bpmn",
      "departments/sales/processes/nul.bpmn",
      "catalog/aux.c4v",
      "catalog/COM1.c4v",
      "catalog/Prn.c4v",
      "catalog/aux .c4v",
      // Characters Windows allows in no name.
      "catalog/was ist das?.c4v",
      "catalog/a*b.c4v",
      "catalog/a|b.c4v",
      "catalog/<neu>.c4v",
      'catalog/"neu".c4v',
      // A dot or a space at the end of a folder name.
      "catalog/foo /x.c4v",
      "catalog/foo./x.c4v",
    ]) {
      const changes = { upsert: [{ path, content: "" }] };
      expect(refusal(changes), JSON.stringify(path)).toBe("unsafe-path");
      expect(checkFileChanges(FileChangesShape.parse(changes))?.details).toEqual({
        reason: "unsafe-path",
        path,
      });
      // Reads, deletes and the source of a move stay allowed: such a file can be moved away.
      expect(refusal({ delete: [path] }), JSON.stringify(path)).toBeUndefined();
      expect(
        refusal({ upsert: [{ path: "catalog/moved.c4v", content: "" }], delete: [path] }),
        JSON.stringify(path),
      ).toBeUndefined();
    }
    for (const path of [
      "catalog/auxiliary.c4v",
      "catalog/aux-2.c4v",
      "catalog/com10.c4v",
      "departments/controlling/console.c4v",
      "departments/sales/processes/aux-2.bpmn",
    ]) {
      expect(refusal({ upsert: [{ path, content: "" }] }), path).toBeUndefined();
    }
  });

  test("two upserts that differ only in letter case are unsafe-path", () => {
    const twins = {
      upsert: [
        { path: "catalog/systems.c4v", content: "" },
        { path: "catalog/data.c4v", content: "" },
        { path: "catalog/Systems.c4v", content: "" },
      ],
    };
    expect(refusal(twins)).toBe("unsafe-path");
    expect(checkFileChanges(FileChangesShape.parse(twins))).toEqual({
      code: "invalid_changes",
      message: "Path differs only in letter case from catalog/Systems.c4v: catalog/systems.c4v",
      details: { reason: "unsafe-path", path: "catalog/systems.c4v", twin: "catalog/Systems.c4v" },
    });
    // Folders count too: Windows puts the files of both into one folder.
    expect(
      refusal({
        upsert: [
          { path: "departments/sales/a.c4v", content: "" },
          { path: "departments/Sales/b.c4v", content: "" },
        ],
      }),
    ).toBe("unsafe-path");
    // A rename that changes only the letter case: the old path is deleted, not upserted.
    expect(
      refusal({
        upsert: [{ path: "catalog/Systems.c4v", content: "" }],
        delete: ["catalog/systems.c4v"],
      }),
    ).toBeUndefined();
  });

  test("only c4visual.json, *.c4v and *.bpmn in the layout of spec §3 are workspace files", () => {
    for (const path of [
      "README.md",
      "catalog/systems.bpmn",
      "catalog/logo.png",
      "departments/vertrieb/notes.txt",
      "departments/vertrieb-nord/a.c4v",
      "other/systems.c4v",
      "systems.c4v",
    ]) {
      expect(refusal({ upsert: [{ path, content: "" }] }), path).toBe("not-workspace-file");
    }
  });

  test("not-unicode: a lone high or low surrogate is refused at the upsert's content", () => {
    for (const content of ["\ud800", "a\udc00b", "\udfff\ud800", "x\ud83d"]) {
      const changes = { upsert: [systems, { path: o2c.path, content }] };
      expect(refusal(changes), JSON.stringify(content)).toBe("not-unicode");
      expect(checkFileChanges(FileChangesShape.parse(changes))?.details).toEqual({
        reason: "not-unicode",
        path: o2c.path,
      });
      expect(FileChangesSchema.safeParse(changes).error?.issues[0]?.path).toEqual([
        "upsert",
        1,
        "content",
      ]);
    }
    // Pairs (an emoji, a flag, a family with joiners), U+FFFD itself and umlauts are text.
    for (const content of [
      "\u{1f3ed}",
      "\u{1f1e9}\u{1f1ea}",
      "\u{1f468}‍\u{1f469}‍\u{1f467}",
      "�",
      "Stückliste ß €",
    ]) {
      expect(refusal({ upsert: [{ path: o2c.path, content }] }), content).toBeUndefined();
    }
  });

  test("not-unicode comes after the path and file-count checks, before the byte limit", () => {
    const lone = { path: systems.path, content: "x\ud800".repeat(10) };
    expect(refusal({ upsert: [lone], delete: ["README.md"] })).toBe("not-workspace-file");
    expect(refusal({ upsert: [lone], delete: [systems.path] })).toBe("duplicate-path");
    const tight = { maxBytes: 1, maxFiles: 1 };
    expect(checkFileChanges({ upsert: [lone], delete: [o2c.path] }, tight)?.code).toBe(
      "payload_too_large",
    );
    expect(checkFileChanges({ upsert: [lone], delete: [] }, tight)).toMatchObject({
      code: "invalid_changes",
      details: { reason: "not-unicode", path: systems.path },
    });
  });

  test("a duplicate is reported at its second entry, any other path problem at its first", () => {
    const issuePaths = (changes: unknown) =>
      FileChangesSchema.safeParse(changes).error?.issues.map((issue) => issue.path);
    expect(issuePaths({ upsert: [systems, o2c, systems] })).toEqual([["upsert", 2, "path"]]);
    expect(issuePaths({ upsert: [systems], delete: [o2c.path, "x.md"] })).toEqual([["delete", 1]]);
    expect(issuePaths({})).toEqual([[]]);
  });

  test("the upload size limits: entries and UTF-8 bytes; the server passes its own limits", () => {
    expect(FILE_CHANGES_LIMITS).toEqual({ maxBytes: 20 * 1024 * 1024, maxFiles: 2000 });
    const deletes = (count: number) =>
      Array.from({ length: count }, (_, i) => `departments/vertrieb/f${i}.c4v`);
    expect(refusal({ delete: deletes(2000) })).toBeUndefined();
    expect(refusal({ delete: deletes(2001) })).toBe("payload_too_large");
    expect(checkFileChanges(FileChangesShape.parse({ delete: deletes(2001) }))).toEqual({
      code: "payload_too_large",
      message: "The change set exceeds 2000 files",
      details: { limit: "maxFiles", maxBytes: 20 * 1024 * 1024, maxFiles: 2000 },
    });

    // "ä" is 2 bytes, "😀" 4 and "€" 3: 9 bytes plus "x" (a lone surrogate is refused, not counted).
    const limits = { maxBytes: 10, maxFiles: 3 };
    const small = fileChangesSchema(limits);
    const text = (content: string) => ({ upsert: [{ ...systems, content }] });
    expect(small.safeParse(text("ä😀€x")).success).toBe(true);
    expect(small.safeParse(text("ä😀€xy")).error?.issues[0]?.message).toBe(
      "The change set exceeds 10 bytes",
    );
    expect(checkFileChanges(FileChangesShape.parse(text("ä😀€xy")), limits)).toMatchObject({
      code: "payload_too_large",
      details: { limit: "maxBytes", maxBytes: 10, maxFiles: 3 },
    });
    const fourEntries = { upsert: [systems], delete: [o2c.path, "c4visual.json", "catalog/x.c4v"] };
    expect(small.safeParse(fourEntries).success).toBe(false);
    expect(FileChangesSchema.safeParse(fourEntries).success).toBe(true);
    expect(
      PayloadTooLargeDetails.safeParse({ limit: "maxEntries", maxBytes: 1, maxFiles: 1 }).success,
    ).toBe(false);
  });

  test("ORIGINS and the CLIENT_ORIGINS a request may carry", () => {
    expect(ORIGINS).toEqual([
      "upload",
      "editor",
      "form",
      "bpmn",
      "review",
      "merge",
      "mcp",
      "git",
      "interview",
      "ref",
      "scenario",
      "import",
      "ai",
    ]);
    expect(CLIENT_ORIGINS).toEqual(["editor", "form", "bpmn", "review", "upload"]);
    for (const origin of ORIGINS) {
      expect(Origin.parse(origin)).toBe(origin);
      expect(ClientOrigin.safeParse(origin).success, origin).toBe(
        (CLIENT_ORIGINS as readonly string[]).includes(origin),
      );
    }
    // Transports are not origins.
    expect(Origin.safeParse("rest").success).toBe(false);
    expectTypeOf<ClientOrigin>().toEqualTypeOf<"editor" | "form" | "bpmn" | "review" | "upload">();
  });

  test("compile_errors details name the introduced diagnostics", () => {
    const details = { introduced: [{ ...diagnostic, severity: "error" }] };
    expect(CompileErrorsDetails.parse(details)).toEqual(details);
    expect(CompileErrorsDetails.parse({ introduced: [] })).toEqual({ introduced: [] });
    expect(CompileErrorsDetails.safeParse({}).success).toBe(false);
    expect(CompileErrorsDetails.safeParse({ introduced: [{ code: "x" }] }).success).toBe(false);
  });
});

test("unsafe-path details preserve both case-twin paths while accepting older one-path responses", () => {
  const old = { reason: "unsafe-path", path: "catalog/Foo.c4v" };
  expect(InvalidChangesDetails.parse(old)).toEqual(old);
  const current = { ...old, twin: "catalog/foo.c4v" };
  expect(InvalidChangesDetails.parse(current)).toEqual(current);
  expect(InvalidChangesDetails.safeParse({ ...current, twin: 42 }).success).toBe(false);
});

test("proposal refs sort numerically without changing other kinds", () => {
  const names = [
    "proposal/11",
    "proposal/2",
    "proposal/1",
    "scenario/z",
    "main",
    "proposal/99999999999999999999",
    "proposal/100000000000000000000",
    "snapshot/a",
  ];
  expect(
    names
      .map((name) => ({ name }))
      .sort(compareRefs)
      .map(({ name }) => name),
  ).toEqual([
    "main",
    "scenario/z",
    "proposal/1",
    "proposal/2",
    "proposal/11",
    "proposal/99999999999999999999",
    "proposal/100000000000000000000",
    "snapshot/a",
  ]);
  const base = { user: { id: "u1", displayName: null }, role: "expert", departments: [] };
  expect(Session.parse({ ...base, mcpOAuth: true }).mcpOAuth).toBe(true);
  expect(Session.parse(base).mcpOAuth).toBeUndefined();
  expect(Session.safeParse({ ...base, mcpOAuth: "true" }).success).toBe(false);
});
