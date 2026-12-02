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
// fallback), and a file list longer than `FILE_CHANGES_MAX` answers 413 `payload_too_large`
// with the configured limits before any schema runs. The routes are the real descriptors on a
// bare app whose handlers never run, so no git, database or service is involved.

const free = {
  op: "writeDepartmentText",
  path: "departments/sales/human.c4v",
  mode: "create",
  text: 'department sales "Sales" {}\n',
} as const;
const ordinary = { op: "ensureDepartment", department: "org:sales", name: "Sales" } as const;
const limits = { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 };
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
  addContractRoute(app, API.commitChanges, never, { fileLimits: limits });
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

describe("a file list longer than FILE_CHANGES_MAX", () => {
  const tooLarge = {
    code: "payload_too_large",
    message: "The change set exceeds 2000 files",
    details: { limit: "maxFiles", maxBytes: limits.maxBytes, maxFiles: limits.maxFiles },
  };

  test("an upload answers 413 with the configured limits; no schema runs", async () => {
    const spy = vi.spyOn(UploadRequest, "safeParse");
    const files = new Array(FILE_CHANGES_MAX + 1).fill(0);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/refs/main/uploads",
      payload: { kind: "files", files },
    });
    expect([response.statusCode, response.json()]).toEqual([413, tooLarge]);
    expect(spy).not.toHaveBeenCalled();
  });

  test("a change set answers 413 also past the value budget; no schema runs", async () => {
    const spy = vi.spyOn(API.commitChanges.request.body, "safeParse");
    const deleted = new Array(REQUEST_VALUES_MAX + 1).fill("x");
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/refs/main/commits",
      payload: { baseCommit: "a".repeat(40), changes: { delete: deleted }, origin: "editor" },
    });
    expect([response.statusCode, response.json()]).toEqual([413, tooLarge]);
    expect(spy).not.toHaveBeenCalled();
  });

  test("a list at the bound goes through the schemas as before", async () => {
    const files = new Array(FILE_CHANGES_MAX).fill(0);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/refs/main/uploads",
      payload: { kind: "files", files },
    });
    expect([response.statusCode, response.json().code]).toEqual([400, "bad_request"]);
  });
});
