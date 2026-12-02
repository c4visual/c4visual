import {
  ROUTES as API,
  EDIT_LIMITS,
  REQUEST_VALUES_MAX,
  WriteDepartmentTextSchema,
} from "@c4visual/api-contract";
import { type FastifyInstance, fastify } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { addContractRoute } from "../src/routes/descriptors.ts";

// The error path of a contract route stays bounded: a request refused for its size, or with more
// operations than a batch, gets no second look at its entries (the `writeDepartmentText`
// fallback). The route is the real `previewEdits` descriptor on a bare app whose handler never
// runs, so no git, database or service is involved.

const URL = "/api/v1/refs/main/edits/preview";
const free = {
  op: "writeDepartmentText",
  path: "departments/sales/human.c4v",
  mode: "create",
  text: 'department sales "Sales" {}\n',
} as const;
const ordinary = { op: "ensureDepartment", department: "org:sales", name: "Sales" } as const;

let app: FastifyInstance;
beforeAll(async () => {
  app = fastify({ bodyLimit: 64 * 1024 * 1024 });
  addContractRoute(app, API.previewEdits, async () => {
    throw new Error("the handler ran");
  });
  await app.ready();
});
afterAll(() => app.close());
afterEach(() => {
  vi.restoreAllMocks();
});

async function preview(body: unknown) {
  const spy = vi.spyOn(WriteDepartmentTextSchema, "safeParse");
  const response = await app.inject({ method: "POST", url: URL, payload: body as object });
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
    const extraChanges = { delete: new Array(REQUEST_VALUES_MAX).fill("x") };
    const { response, checked } = await preview({ operations: [free], extraChanges });
    expect([response.statusCode, response.json().code]).toEqual([400, "bad_request"]);
    expect(response.json().details.issues).toEqual([
      { part: "body", path: [], message: `More than ${REQUEST_VALUES_MAX} values` },
    ]);
    expect(checked).toBe(0);
  });
});
