import { ROUTES } from "@c4visual/api-contract";
import { describe, expect, test, vi } from "vitest";
import { ApiRequestError, callApi, isClientError } from "../src/lib/api";
import { createQueryClient } from "../src/lib/query-client";
import { apiErrorResponse, json, REFS } from "./helpers";

function stubFetch(response: Response | Error) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function failure(promise: Promise<unknown>): Promise<ApiRequestError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiRequestError);
  return error as ApiRequestError;
}

describe("callApi", () => {
  test("GETs the route URL and returns the validated answer", async () => {
    const fetchMock = stubFetch(json(200, { refs: REFS }));

    const answer = await callApi(ROUTES.refs);

    expect(answer.refs.map((ref) => ref.name)).toEqual([
      "main",
      "scenario/erp-2027",
      "snapshot/ist-2026-q4",
    ]);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("/api/v1/refs");
    expect(init?.method).toBe("GET");
    expect(init?.credentials).toBe("same-origin");
    expect(init?.body).toBeUndefined();
  });

  test("encodes path params and sends JSON bodies", async () => {
    const fetchMock = stubFetch(
      json(200, { user: { id: "u", displayName: null }, role: null, departments: [] }),
    );

    await callApi(ROUTES.login, { body: { username: "admin", password: "secret" } });
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('{"username":"admin","password":"secret"}');
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({
      accept: "application/json",
      "content-type": "application/json",
    });

    stubFetch(json(200, { commit: "0".repeat(40), diagnostics: [] }));
    const calls = vi.mocked(fetch).mock.calls;
    await callApi(ROUTES.diagnostics, { params: { ref: "scenario/erp-2027" }, query: {} });
    expect(String(calls[0]?.[0])).toBe("/api/v1/refs/scenario%2Ferp-2027/diagnostics");
  });

  test("returns undefined for 204", async () => {
    stubFetch(new Response(null, { status: 204 }));

    await expect(callApi(ROUTES.logout)).resolves.toBeUndefined();
  });

  test("API errors keep their code and status", async () => {
    stubFetch(apiErrorResponse(401, "unauthenticated"));

    const error = await failure(callApi(ROUTES.session));

    expect([error.code, error.status]).toEqual(["unauthenticated", 401]);
    expect(isClientError(error)).toBe(true);
  });

  test("answers that break the contract are invalid_response", async () => {
    stubFetch(json(200, { refs: [{ name: "feature/x" }] }));
    expect((await failure(callApi(ROUTES.refs))).code).toBe("invalid_response");

    stubFetch(new Response("<html>proxy error</html>", { status: 502 }));
    const error = await failure(callApi(ROUTES.refs));
    expect([error.code, error.status]).toEqual(["invalid_response", 502]);
    expect(isClientError(error)).toBe(false);
  });

  test("no answer at all is network_error", async () => {
    stubFetch(new TypeError("Failed to fetch"));

    const error = await failure(callApi(ROUTES.refs));

    expect([error.code, error.status]).toEqual(["network_error", 0]);
  });
});

describe("query client", () => {
  test("does not retry client errors", () => {
    const retry = createQueryClient().getDefaultOptions().queries?.retry;
    expect(typeof retry).toBe("function");
    const decide = retry as (failures: number, error: unknown) => boolean;
    expect(decide(0, new ApiRequestError("forbidden", 403, "forbidden"))).toBe(false);
    expect(decide(0, new ApiRequestError("network_error", 0, "down"))).toBe(true);
    expect(decide(2, new ApiRequestError("internal_error", 500, "boom"))).toBe(false);
  });
});
