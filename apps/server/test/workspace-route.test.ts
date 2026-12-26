// GET /api/v1/refs/:ref/workspace: every workspace file of a ref in one answer, for the
// editor and the process editor. Checked on the example workspace against GitWorkspace.readFiles.

import { WorkspaceResponse } from "@c4visual/api-contract";
import { beforeAll, describe, expect, test } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { login, sessionFor, useTestServer } from "./helpers.ts";
import { EXAMPLE_DIR, getJson, readTree } from "./model-fixtures.ts";

const startServer = useTestServer({ warm: true });

// Every test only reads: one repository for the file, seeded once with one `git fast-import`.
// `main` holds the example as it is in the checkout (README.md included, which is no
// workspace file); `scenario/leer` is a commit with an empty tree. A read of the same objects or
// refs is answered from memory (git-seed.ts): the ETag case read the example's tree four
// times, in thirteen git processes, and timed out on a loaded machine.
const READ_ONLY = { answerRepeats: true, followRefs: true } as const;
const repository = useSeededRepository(
  async () => [
    {
      ref: "main",
      parent: null,
      files: Object.fromEntries(await readTree(EXAMPLE_DIR)),
      message: "example",
    },
    { ref: "scenario/leer", parent: null, message: "empty" },
  ],
  READ_ONLY,
);

/** A new repository, as a new install has it. */
const emptyRepository = useSeededRepository([], READ_ONLY);

/** `GitWorkspace.readFiles` of `main`, read once (two git processes fewer in the test). */
let mainFiles: ReadonlyMap<string, string> | undefined;
beforeAll(async () => {
  const { commits, shared } = repository();
  mainFiles = await shared.workspace.readFiles(commits[0] as string);
});

/** A server on the shared repository (it only reads it) and a viewer session. */
async function seeded() {
  const { commits, shared } = repository();
  const [main, empty] = commits as [string, string];
  const server = await startServer({
    config: { repoPath: shared.repoPath },
    deps: { workspace: shared.workspace },
  });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  return { server, cookie, main, empty };
}

describe("GET /api/v1/refs/:ref/workspace", () => {
  test("a viewer gets every workspace file of the ref, equal to GitWorkspace.readFiles", async () => {
    const { server, cookie, main } = await seeded();
    const expected = mainFiles ?? new Map<string, string>();
    expect(expected.size).toBeGreaterThan(10);
    expect(expected.has("README.md")).toBe(false);

    const answer = await getJson(server.app, cookie, "/api/v1/refs/main/workspace");
    expect(answer.status).toBe(200);
    const body = WorkspaceResponse.parse(answer.body);
    expect(body.commit).toBe(main);
    expect(body.files).toEqual([...expected].map(([path, content]) => ({ path, content })));
    const paths = body.files.map((file) => file.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths).toContain("c4visual.json");
    expect(paths).toContain("departments/vertrieb/processes/order-to-cash.bpmn");

    const byCommit = await getJson(server.app, cookie, `/api/v1/refs/${main}/workspace`);
    expect(byCommit.body).toEqual(answer.body);
  });

  test("gives no files for a commit with an empty tree", async () => {
    const { server, cookie, empty } = await seeded();
    const answer = await getJson(server.app, cookie, "/api/v1/refs/scenario%2Fleer/workspace");
    expect(answer).toMatchObject({ status: 200, body: { commit: empty, files: [] } });
  });

  test("carries an ETag of the commit and answers 304 for a matching If-None-Match", async () => {
    const { server, cookie, main } = await seeded();
    const url = "/api/v1/refs/main/workspace";
    const first = await getJson(server.app, cookie, url);
    expect(first.headers.etag).toBe(`"${main}.v2"`);
    expect(first.headers["cache-control"]).toBe("private, no-cache");
    const again = await getJson(server.app, cookie, url, {
      "if-none-match": `W/"x", "${main}.v2"`,
    });
    expect(again.status).toBe(304);
    expect(again.headers.etag).toBe(`"${main}.v2"`);
    expect(again.headers["cache-control"]).toBe("private, no-cache");
    const byCommit = await getJson(server.app, cookie, `/api/v1/refs/${main}/workspace`, {
      "if-none-match": `"${main}.v2"`,
    });
    expect(byCommit.status).toBe(304);
    // A browser that kept the answer of a release without documents gets a new one.
    const before = await getJson(server.app, cookie, url, { "if-none-match": `"${main}"` });
    expect(before.status).toBe(200);
    const other = await getJson(server.app, cookie, url, { "if-none-match": '"other"' });
    expect(other.status).toBe(200);
  });

  test("answers ref_not_found for unknown refs and commits, bad_request for other names", async () => {
    const { server, cookie } = await seeded();
    for (const ref of ["scenario%2Fmissing", "snapshot%2Fmissing", "a".repeat(40)]) {
      const answer = await getJson(server.app, cookie, `/api/v1/refs/${ref}/workspace`);
      expect(answer, ref).toMatchObject({ status: 404, body: { code: "ref_not_found" } });
    }
    for (const ref of ["HEAD", "main~1", "feature%2Fx"]) {
      const answer = await getJson(server.app, cookie, `/api/v1/refs/${ref}/workspace`);
      expect(answer, ref).toMatchObject({ status: 400, body: { code: "bad_request" } });
    }
  });

  test("gives the empty tree (commit null, no ETag) for main in an empty repository", async () => {
    const { repoPath, workspace } = emptyRepository().shared;
    const server = await startServer({ config: { repoPath }, deps: { workspace } });
    const cookie = await login(server.app);
    const answer = await getJson(server.app, cookie, "/api/v1/refs/main/workspace");
    expect(answer).toMatchObject({ status: 200, body: { commit: null, files: [] } });
    expect(WorkspaceResponse.parse(answer.body)).toEqual({
      commit: null,
      files: [],
      documents: [],
    });
    expect(answer.headers.etag).toBeUndefined();
    expect(answer.headers["cache-control"]).toBe("private, no-cache");
    const scenario = await getJson(server.app, cookie, "/api/v1/refs/scenario%2Fx/workspace");
    expect(scenario).toMatchObject({ status: 404, body: { code: "ref_not_found" } });
  });

  test("needs a session", async () => {
    const { server } = await seeded();
    const response = await server.app.inject({ method: "GET", url: "/api/v1/refs/main/workspace" });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: "unauthenticated" });
  });
});
