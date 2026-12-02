import {
  ROUTES as API,
  EDIT_LIMITS,
  FILE_CHANGES_MAX,
  REQUEST_VALUES_MAX,
  UploadRequest,
  WriteDepartmentTextSchema,
} from "@c4visual/api-contract";
import { type FastifyInstance, fastify } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { ApiProblem } from "../src/errors.ts";
import { addContractRoute } from "../src/routes/descriptors.ts";

// The error path of a contract route stays bounded: a request refused for its size, or with more
// operations than a batch, gets no second look at its entries (the `writeDepartmentText`
// fallback), and more file entries than the configured `maxFiles` (upserts plus deletes, or an
// upload's files, in the lists the route's schema defines) answer 413 `payload_too_large` before
// any schema or the value budget runs. The routes are the real descriptors on a bare app whose
// handlers only report that they ran, so no git, database or service is involved.

const free = {
  op: "writeDepartmentText",
  path: "departments/sales/human.c4v",
  mode: "create",
  text: 'department sales "Sales" {}\n',
} as const;
const ordinary = { op: "ensureDepartment", department: "org:sales", name: "Sales" } as const;
// The highest configurable file limit: a maximal valid request must pass the value budget.
const limits = { maxBytes: 20 * 1024 * 1024, maxFiles: FILE_CHANGES_MAX };
const never = async (): Promise<never> => {
  throw new Error("the handler ran");
};

let app: FastifyInstance;
beforeAll(async () => {
  app = fastify({ bodyLimit: 64 * 1024 * 1024 });
  // The app's error handler answers an `ApiProblem` with its status and body.
  app.setErrorHandler((error, _request, reply) =>
    error instanceof ApiProblem ? reply.code(error.statusCode).send(error.body) : reply.send(error),
  );
  addContractRoute(app, API.previewEdits, never);
  addContractRoute(app, API.stageUpload, never, { fileLimits: limits });
  addContractRoute(app, API.createProposal, never, { fileLimits: limits });
  addContractRoute(app, API.commitChanges, async () => ({ reached: true }) as never, {
    fileLimits: limits,
  });
  await app.ready();
});
afterAll(() => app.close());
afterEach(() => {
  vi.restoreAllMocks();
});

async function preview(body: unknown) {
  const spy = vi.spyOn(WriteDepartmentTextSchema, "safeParse");
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/refs/main/edits/preview",
    payload: body as object,
  });
  return { response, checked: spy.mock.calls.length };
}

describe("the fallback's second look at the operations", () => {
  test("runs for a batch that fails only on its free-text operation", async () => {
    const { checked } = await preview({ operations: [ordinary, free] });
    expect(checked).toBe(1);
  });

  test("never runs for more operations than a batch holds", async () => {
    const operations = new Array(EDIT_LIMITS.operations + 1).fill(free);
    const { response, checked } = await preview({ operations });
    expect([response.statusCode, response.json().code]).toEqual([400, "bad_request"]);
    expect(checked).toBe(0);
  });

  test("never runs for a request refused for its size", async () => {
    const junk = new Array(REQUEST_VALUES_MAX).fill(0);
    const { response, checked } = await preview({ operations: [free, { ...ordinary, junk }] });
    expect([response.statusCode, response.json().code]).toEqual([400, "bad_request"]);
    expect(response.json().details.issues).toEqual([
      { part: "body", path: [], message: `More than ${REQUEST_VALUES_MAX} values` },
    ]);
    expect(checked).toBe(0);
  });
});

describe("file entries over the configured limit", () => {
  const details = { limit: "maxFiles", maxBytes: limits.maxBytes, maxFiles: limits.maxFiles };
  const changeSet = {
    code: "payload_too_large",
    message: `The change set exceeds ${FILE_CHANGES_MAX} files`,
    details,
  };
  const head = { expectedParent: "a".repeat(40), origin: "editor" };
  const paths = (count: number, folder: string) =>
    Array.from({ length: count }, (_, index) => `catalog/${folder}/s${index}.c4v`);
  const commit = (body: object) =>
    app.inject({ method: "POST", url: "/api/v1/refs/main/commits", payload: body });

  test("a move of every file: upserts plus deletes over maxFiles, 413 before any schema", async () => {
    const spy = vi.spyOn(API.commitChanges.request.body, "safeParse");
    const before = paths(FILE_CHANGES_MAX, "old");
    const after = paths(FILE_CHANGES_MAX, "new");
    const response = await commit({
      ...head,
      changes: { upsert: after.map((path) => ({ path, content: "" })), delete: before },
      movedPaths: Object.fromEntries(before.map((path, index) => [path, after[index]])),
    });
    expect([response.statusCode, response.json()]).toEqual([413, changeSet]);
    expect(spy).not.toHaveBeenCalled();
  });

  test("past the value budget it is still 413, not bad_request", async () => {
    const response = await commit({
      ...head,
      changes: { delete: new Array(REQUEST_VALUES_MAX + 1).fill("x") },
    });
    expect([response.statusCode, response.json()]).toEqual([413, changeSet]);
  });

  test("an upload over the limit answers 413 with the upload's message; no schema runs", async () => {
    const spy = vi.spyOn(UploadRequest, "safeParse");
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/refs/main/uploads",
      payload: { kind: "files", files: new Array(FILE_CHANGES_MAX + 1).fill(0) },
    });
    expect([response.statusCode, response.json()]).toEqual([
      413,
      {
        code: "payload_too_large",
        message: `The upload exceeds ${FILE_CHANGES_MAX} files`,
        details,
      },
    ]);
    expect(spy).not.toHaveBeenCalled();
  });

  test("a set within the limit reaches the handler, also with the most renamed keys", async () => {
    const upsert = paths(FILE_CHANGES_MAX, "a").map((path) => ({ path, content: "" }));
    const renamedKeys = Object.fromEntries(
      Array.from({ length: FILE_CHANGES_MAX }, (_, i) => [`element:a${i}`, `element:b${i}`]),
    );
    const response = await commit({ ...head, changes: { upsert }, renamedKeys });
    expect([response.statusCode, response.json()]).toEqual([
      API.commitChanges.status,
      { reached: true },
    ]);
  });

  test("a list the route's schema does not define never counts", async () => {
    const response = await commit({
      ...head,
      changes: { upsert: [{ path: "catalog/a.c4v", content: "" }] },
      files: new Array(FILE_CHANGES_MAX + 1).fill(0),
    });
    expect([response.statusCode, response.json().code]).toEqual([400, "bad_request"]);
  });

  test("an unknown proposal source is bad_request, whatever its lists hold", async () => {
    const spy = vi.spyOn(API.createProposal.request.body, "safeParse");
    const many = new Array(FILE_CHANGES_MAX + 1).fill("x");
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/proposals",
      payload: { source: "bogus", changes: { delete: many }, extraChanges: { delete: many } },
    });
    expect([response.statusCode, response.json().code]).toEqual([400, "bad_request"]);
    expect(spy).toHaveBeenCalledOnce();
  });

  test("fileLimits on a route without file lists is refused when it is registered", () => {
    expect(() =>
      addContractRoute(fastify(), API.declineProposal, never, { fileLimits: limits }),
    ).toThrow("takes no file lists");
  });
});
