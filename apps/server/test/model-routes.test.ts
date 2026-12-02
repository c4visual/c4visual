import { gunzipSync } from "node:zlib";
import {
  DiagnosticsResponse,
  ElementResponse,
  FileResponse,
  ModelResponse,
  RefsResponse,
} from "@c4visual/api-contract";
import { GitWorkspace } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { writeCommits } from "./git-seed.ts";
import {
  login,
  sessionFor,
  type TestServerOptions,
  useSharedRepository,
  useTestServer,
} from "./helpers.ts";
import { countingCompile, getJson, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The model routes compile: the first app and the compile worker start in `beforeAll`.
const startServer = useTestServer({ warm: true, compiles: true });

const AUTHOR = { name: "Test", email: "test@example.com" };
/** The scenario's author: the ref list names each head's own author. */
const SCENARIO_AUTHOR = { name: "Sabine Krüger", email: "sabine@example.com" };

// A tiny workspace: findings in the catalog (C4V-CAP-001, a capability without support; C4V-MD-001,
// Stammdaten without leading system, one maintained by Einkauf and one owned by it) and in Einkauf
// (C4V-LOC-001, a local system).
const MAIN_FILES = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": systems("ERP"),
  "catalog/capabilities.c4v": 'capability qualitaet "Qualität"\n',
  "catalog/masterdata.c4v":
    'masterData lieferant "Lieferant" {\n  maintainedBy einkauf\n}\nmasterData preis "Preise" {\n  owner einkauf\n}\n',
  "departments/einkauf/einkauf.c4v":
    'department einkauf "Einkauf" {\n  uses erp\n  local system liste "Liste" {\n    category spreadsheet\n  }\n}\n',
};

function systems(erpName: string): string {
  return `system erp "${erpName}" {\n  category erp\n}\n`;
}

// Every test here only reads, so all share one repository, seeded once with one git process
// (`writeCommits`): seeding through `GitWorkspace` ran some forty, which on a busy Windows machine
// took longer than a test's 5 s when each test seeded its own and most of the hook's time
// when the file seeded once. Each test still gets its own server, database and compile cache.
const repository = useSharedRepository(async (workspace, repoPath) => {
  const [main, scenario] = (await writeCommits(repoPath, [
    { ref: "main", parent: null, files: MAIN_FILES, author: AUTHOR, message: "initial" },
    {
      ref: "scenario/erp-2027",
      parent: null,
      files: { ...MAIN_FILES, "catalog/systems.c4v": systems("ERP 2027") },
      author: SCENARIO_AUTHOR,
      message: "scenario",
    },
    { ref: "proposal/42", at: 0 },
    { ref: "feature/unmanaged", at: 0 },
    { tag: "snapshot/ist-2026-q4", at: 0, message: "Ist Q4" },
    { tag: "v1", at: 0, message: "v1" },
  ])) as [string, string];
  // One opened workspace for every server (no open check per test); they only read.
  return { main, scenario, workspace };
});

/** A server on the shared repository and a viewer session. */
async function seeded(options: Omit<TestServerOptions, "config"> = {}) {
  const { repoPath, seeded } = repository();
  const { workspace, ...refs } = seeded;
  const server = await startServer({
    ...options,
    config: { repoPath },
    deps: { workspace, ...options.deps },
  });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  return { server, cookie, ...refs };
}

describe("GET /api/v1/refs", () => {
  test("lists the managed branches and tags, sorted, with their commits, dates and authors", async () => {
    const { server, cookie, main, scenario } = await seeded();
    const answer = await getJson(server.app, cookie, "/api/v1/refs");
    expect(answer.status).toBe(200);
    const { refs } = RefsResponse.parse(answer.body);
    expect(refs.map(({ name, kind, commit, author }) => ({ name, kind, commit, author }))).toEqual([
      { name: "main", kind: "main", commit: main, author: "Test" },
      { name: "scenario/erp-2027", kind: "scenario", commit: scenario, author: "Sabine Krüger" },
      { name: "proposal/42", kind: "proposal", commit: main, author: "Test" },
      { name: "snapshot/ist-2026-q4", kind: "snapshot", commit: main, author: "Test" },
    ]);
    for (const ref of refs) expect(Date.parse(ref.committedAt)).not.toBeNaN();
  });

  test("is empty for a new repository, which is created on first use", async () => {
    const server = await startServer();
    const cookie = await login(server.app);
    expect(await getJson(server.app, cookie, "/api/v1/refs")).toMatchObject({
      status: 200,
      body: { refs: [] },
    });
    await expect(GitWorkspace.open(server.repoPath)).resolves.toBeInstanceOf(GitWorkspace);
  });

  test("needs a session", async () => {
    const server = await startServer();
    const response = await server.app.inject({ method: "GET", url: "/api/v1/refs" });
    expect(response.statusCode).toBe(401);
  });
});

describe("GET /api/v1/refs/:ref/model", () => {
  // A compile reads the commit's tree; the scenario, a second commit, has a test of its own.
  test("compiles a branch, a tag and a commit id", async () => {
    const { server, cookie, main } = await seeded();
    const byName = ModelResponse.parse(
      (await getJson(server.app, cookie, "/api/v1/refs/main/model")).body,
    );
    expect(byName.commit).toBe(main);
    expect(byName.model.elements["element:erp"]).toMatchObject({ name: "ERP" });
    // No BPMN in this workspace: no step order, no coverage.
    expect(byName.stepSequences).toEqual({});
    expect(byName.bpmnCoverage).toEqual([]);

    const tag = await getJson(server.app, cookie, "/api/v1/refs/snapshot%2Fist-2026-q4/model");
    expect(tag.body).toEqual(byName);
    const byCommit = await getJson(server.app, cookie, `/api/v1/refs/${main}/model`);
    expect(byCommit.body).toEqual(byName);
  });

  test("compiles a scenario", async () => {
    const { server, cookie, scenario } = await seeded();
    const soll = ModelResponse.parse(
      (await getJson(server.app, cookie, "/api/v1/refs/scenario%2Ferp-2027/model")).body,
    );
    expect(soll.commit).toBe(scenario);
    expect(soll.model.elements["element:erp"]).toMatchObject({ name: "ERP 2027" });
  });

  test("compiles each commit once, also for concurrent requests", async () => {
    const compile = countingCompile();
    const { server, cookie, main } = await seeded({ deps: { compile } });
    await Promise.all([
      getJson(server.app, cookie, "/api/v1/refs/main/model"),
      getJson(server.app, cookie, "/api/v1/refs/main/diagnostics"),
      getJson(server.app, cookie, `/api/v1/refs/${main}/elements/element%3Aerp`),
      getJson(server.app, cookie, "/api/v1/refs/proposal%2F42/model"),
    ]);
    await getJson(server.app, cookie, "/api/v1/refs/snapshot%2Fist-2026-q4/diagnostics");
    expect(compile.calls).toBe(1);
    expect(server.app.models.cacheStats).toMatchObject({ compiles: 1 });
  });

  // By commit ids: the refs' names are the test above's.
  test("compiles another commit again", async () => {
    const compile = countingCompile();
    const { server, cookie, main, scenario } = await seeded({ deps: { compile } });
    await getJson(server.app, cookie, `/api/v1/refs/${main}/model`);
    expect(compile.calls).toBe(1);
    await getJson(server.app, cookie, `/api/v1/refs/${scenario}/model`);
    expect(compile.calls).toBe(2);
    expect(server.app.models.cacheStats).toMatchObject({ compiles: 2 });
  });

  test("answers 304 for a matching If-None-Match", async () => {
    const { server, cookie, main } = await seeded();
    const first = await getJson(server.app, cookie, "/api/v1/refs/main/model");
    const etag = first.headers.etag as string;
    expect(etag).toMatch(new RegExp(`^"${main}\\.`));
    expect(first.headers["cache-control"]).toBe("private, no-cache");
    const again = await getJson(server.app, cookie, "/api/v1/refs/main/model", {
      "if-none-match": `W/"other", ${etag}`,
    });
    expect(again.status).toBe(304);
    const other = await getJson(server.app, cookie, "/api/v1/refs/main/model", {
      "if-none-match": '"other"',
    });
    expect(other.status).toBe(200);
  });

  test("is compressed for a client that accepts gzip, with the same ETag", async () => {
    const { server, cookie } = await seeded();
    const url = "/api/v1/refs/main/model";
    const plain = await server.app.inject({ method: "GET", url, headers: { cookie } });
    const gzip = await server.app.inject({
      method: "GET",
      url,
      headers: { cookie, "accept-encoding": "gzip" },
    });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(gzip.statusCode).toBe(200);
    expect(gzip.headers["content-encoding"]).toBe("gzip");
    expect(gzip.headers.etag).toBe(plain.headers.etag);
    expect(gzip.rawPayload.length).toBeLessThan(plain.rawPayload.length / 2);
    expect(JSON.parse(gunzipSync(gzip.rawPayload).toString("utf8"))).toEqual(plain.json());
  });

  test("answers ref_not_found for unknown refs and commits, bad_request for other names", async () => {
    const { server, cookie } = await seeded();
    for (const ref of ["scenario%2Fmissing", "snapshot%2Fmissing", "a".repeat(40)]) {
      const answer = await getJson(server.app, cookie, `/api/v1/refs/${ref}/model`);
      expect(answer, ref).toMatchObject({ status: 404, body: { code: "ref_not_found" } });
    }
    for (const ref of ["feature%2Funmanaged", "v1", "HEAD", "main~1"]) {
      const answer = await getJson(server.app, cookie, `/api/v1/refs/${ref}/model`);
      expect(answer, ref).toMatchObject({ status: 400, body: { code: "bad_request" } });
    }
  });

  test("answers ref_not_found for main in an empty repository", async () => {
    const server = await startServer();
    const cookie = await login(server.app);
    expect(await getJson(server.app, cookie, "/api/v1/refs/main/model")).toMatchObject({
      status: 404,
      body: { code: "ref_not_found" },
    });
  });
});

describe("GET /api/v1/refs/:ref/diagnostics", () => {
  test("lists every finding, filtered by severity, code and department", async () => {
    const { server, cookie, main } = await seeded();
    const all = DiagnosticsResponse.parse(
      (await getJson(server.app, cookie, "/api/v1/refs/main/diagnostics")).body,
    );
    expect(all.commit).toBe(main);
    const codes = all.diagnostics.map((diagnostic) => diagnostic.code);
    expect(codes).toContain("C4V-CAP-001");
    expect(codes).toContain("C4V-LOC-001");

    // By commit id: compiled, the commit needs no git process to resolve.
    const query = async (search: string) =>
      DiagnosticsResponse.parse(
        (await getJson(server.app, cookie, `/api/v1/refs/${main}/diagnostics?${search}`)).body,
      ).diagnostics;
    // Mein Bereich's rule: in the folder, or about Stammdaten Einkauf maintains or owns.
    const einkauf = await query("department=org%3Aeinkauf");
    expect(einkauf.map((d) => `${d.code} ${d.target} ${d.source?.file}`)).toEqual(
      all.diagnostics
        .filter(
          (d) =>
            d.source?.file.startsWith("departments/einkauf/") === true ||
            d.target === "data:lieferant" ||
            d.target === "data:preis",
        )
        .map((d) => `${d.code} ${d.target} ${d.source?.file}`),
    );
    expect(einkauf.map((diagnostic) => diagnostic.code)).toContain("C4V-LOC-001");
    expect(einkauf.map((diagnostic) => diagnostic.code)).not.toContain("C4V-CAP-001");
    expect(
      einkauf.filter((d) => d.code === "C4V-MD-001").map((d) => [d.target, d.source?.file]),
    ).toEqual([
      ["data:lieferant", "catalog/masterdata.c4v"],
      ["data:preis", "catalog/masterdata.c4v"],
    ]);

    expect((await query("code=C4V-CAP-001")).map((d) => d.target)).toEqual([
      "capability:qualitaet",
    ]);
    const both = await query("code=C4V-CAP-001&code=C4V-LOC-001");
    expect(new Set(both.map((d) => d.code))).toEqual(new Set(["C4V-CAP-001", "C4V-LOC-001"]));
    expect(await query("code=C4V-CAP-001&department=org%3Aeinkauf")).toEqual([]);
    const severities = new Set(all.diagnostics.map((d) => d.severity));
    for (const severity of severities) {
      const filtered = await query(`severity=${severity}`);
      expect(filtered).toEqual(all.diagnostics.filter((d) => d.severity === severity));
    }
    expect(await query("department=org%3Avertrieb")).toEqual([]);
  });

  test("rejects unknown filters and values", async () => {
    const { server, cookie } = await seeded();
    for (const search of ["severity=fatal", "department=einkauf", "code=X", "color=red"]) {
      const answer = await getJson(server.app, cookie, `/api/v1/refs/main/diagnostics?${search}`);
      expect(answer, search).toMatchObject({ status: 400, body: { code: "bad_request" } });
    }
  });
});

describe("GET /api/v1/refs/:ref/elements/:key", () => {
  test("returns the element with the diagnostics about it", async () => {
    const { server, cookie, main } = await seeded();
    const answer = await getJson(
      server.app,
      cookie,
      "/api/v1/refs/main/elements/element%3Aeinkauf.liste",
    );
    expect(answer.status).toBe(200);
    const body = ElementResponse.parse(answer.body);
    expect(body).toMatchObject({
      commit: main,
      element: { key: "element:einkauf.liste", kind: "system", name: "Liste" },
    });
    expect(body.diagnostics.map((diagnostic) => diagnostic.code)).toContain("C4V-LOC-001");
    for (const diagnostic of body.diagnostics) {
      expect(diagnostic.target).toBe("element:einkauf.liste");
    }
  });

  test("answers element_not_found for unknown keys, also long ones", async () => {
    const { server, cookie, main } = await seeded();
    for (const [index, key] of [
      "element:nope",
      `element:${"x".repeat(300)}`,
      "element:constructor",
    ].entries()) {
      // `main` once, then its commit id: compiled, it needs no git process to resolve.
      const ref = index === 0 ? "main" : main;
      const answer = await getJson(
        server.app,
        cookie,
        `/api/v1/refs/${ref}/elements/${encodeURIComponent(key)}`,
      );
      expect(answer, key).toMatchObject({ status: 404, body: { code: "element_not_found" } });
    }
    const bad = await getJson(server.app, cookie, "/api/v1/refs/main/elements/no-namespace");
    expect(bad).toMatchObject({ status: 400, body: { code: "bad_request" } });
  });
});

describe("GET /api/v1/refs/:ref/files/:path", () => {
  // Each file request reads the ref's whole tree (four or five git processes): a branch and a
  // commit id here, the scenario in the next test.
  test("returns a workspace file of a branch and a commit id", async () => {
    const { server, cookie, main } = await seeded();
    const answer = await getJson(
      server.app,
      cookie,
      "/api/v1/refs/main/files/catalog%2Fsystems.c4v",
    );
    expect(answer.status).toBe(200);
    expect(FileResponse.parse(answer.body)).toEqual({
      commit: main,
      path: "catalog/systems.c4v",
      content: systems("ERP"),
    });
    const config = await getJson(server.app, cookie, `/api/v1/refs/${main}/files/c4visual.json`);
    expect(config.body).toMatchObject({ commit: main, content: MAIN_FILES["c4visual.json"] });
  });

  test("returns a workspace file of a scenario", async () => {
    const { server, cookie, scenario } = await seeded();
    const soll = await getJson(
      server.app,
      cookie,
      "/api/v1/refs/scenario%2Ferp-2027/files/catalog%2Fsystems.c4v",
    );
    expect(soll).toMatchObject({
      status: 200,
      body: { commit: scenario, content: systems("ERP 2027") },
    });
  });

  test("answers 304 for a matching If-None-Match", async () => {
    const { server, cookie } = await seeded();
    const url = "/api/v1/refs/main/files/catalog%2Fsystems.c4v";
    const first = await getJson(server.app, cookie, url);
    const again = await getJson(server.app, cookie, url, {
      "if-none-match": first.headers.etag as string,
    });
    expect(again.status).toBe(304);
  });

  test("answers file_not_found, ref_not_found and bad_request", async () => {
    const { server, cookie } = await seeded();
    const missing = await getJson(server.app, cookie, "/api/v1/refs/main/files/catalog%2Fnope.c4v");
    expect(missing).toMatchObject({ status: 404, body: { code: "file_not_found" } });
    const ref = await getJson(
      server.app,
      cookie,
      "/api/v1/refs/scenario%2Fmissing/files/catalog%2Fsystems.c4v",
    );
    expect(ref).toMatchObject({ status: 404, body: { code: "ref_not_found" } });
    for (const path of ["README.md", "..%2Fcatalog%2Fsystems.c4v", "catalog%2F..%2Fx.c4v"]) {
      const answer = await getJson(server.app, cookie, `/api/v1/refs/main/files/${path}`);
      expect(answer, path).toMatchObject({ status: 400, body: { code: "bad_request" } });
    }
  });

  test("needs a session", async () => {
    const { server } = await seeded();
    const response = await server.app.inject({
      method: "GET",
      url: "/api/v1/refs/main/files/catalog%2Fsystems.c4v",
    });
    expect(response.statusCode).toBe(401);
  });
});
