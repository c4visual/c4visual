import { ROUTES } from "@c4visual/api-contract";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  ApiRequestError,
  ASK_PAUSES_MS,
  callApi,
  isClientError,
  isOutcomeUnknown,
  MOST_RUNNING,
} from "../src/lib/api";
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

describe("a save whose answer gets lost (#939)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const COMMITTED = { ref: "main", commit: "1".repeat(40), parent: "0".repeat(40), operations: 3 };
  const ended = (status: number, body: unknown) => () =>
    json(200, { state: "ended", status, body });
  const running = () => json(200, { state: "running" });
  const torn = () => new TypeError("Failed to fetch");
  const timeOut = () => new Response("<h1>504</h1>", { status: 504 });

  /** Sends the save; `answers` in turn, the last one again and again. */
  async function save(...answers: readonly (() => Response | Error)[]) {
    const requests: { method: string; url: string; id: string | undefined }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const headers = init.headers as Record<string, string>;
        requests.push({ method: init.method as string, url, id: headers["idempotency-key"] });
        const answer = answers[Math.min(requests.length, answers.length) - 1]?.();
        if (answer instanceof Error) throw answer;
        return answer;
      }),
    );
    const result = callApi(ROUTES.commitImport, {
      params: { ref: "main" },
      body: {
        file: { name: "liste.csv", data: "YQ==" },
        expectedHead: "0".repeat(40),
        planHash: "0".repeat(64),
      },
    }).catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    return { result: await result, requests };
  }

  test.each([
    ["the connection breaks", torn],
    ["a proxy answers in the server's place", timeOut],
    ["it breaks in the middle of the answer", () => new Response('{"ref":"ma', { status: 200 })],
  ])("%s: the page asks how it ended and sends it once", async (_, lost) => {
    const { result, requests } = await save(lost, torn, running, ended(200, COMMITTED));
    expect(result).toEqual(COMMITTED);
    expect(requests.map((one) => one.method)).toEqual(["POST", "GET", "GET", "GET"]);
    const id = requests[0]?.id;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(requests[1]).toEqual({ method: "GET", url: `/api/v1/requests/${id}`, id: undefined });
  });

  test("a save that answers without a body (204) came in as well", async () => {
    const answers = [torn, () => json(200, { state: "ended", status: 204 })];
    let sent = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const answer = answers[Math.min(sent++, 1)]?.();
        if (answer instanceof Error) throw answer;
        return answer;
      }),
    );
    const result = callApi(ROUTES.refuseKnowledgeState, {
      params: { id: "00000000-0000-4000-8000-000000000001" },
      body: { state: "00000000-0000-4000-8000-000000000002" },
    }).then(
      () => "came in",
      (error: unknown) => error,
    );
    await vi.runAllTimersAsync();
    expect(await result).toBe("came in");
    expect(sent).toBe(2);
  });

  test("a save that rightly answers without a body is not asked for; with another success it is (#1004)", async () => {
    const refuse = async (first: () => Response) => {
      const answers = [first, () => json(200, { state: "ended", status: 204 })];
      const methods: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: RequestInit) => {
          methods.push(init.method as string);
          return answers[Math.min(methods.length, 2) - 1]?.();
        }),
      );
      const result = callApi(ROUTES.refuseKnowledgeState, {
        params: { id: "00000000-0000-4000-8000-000000000001" },
        body: { state: "00000000-0000-4000-8000-000000000002" },
      });
      await vi.runAllTimersAsync();
      expect(await result).toBeUndefined();
      return methods;
    };
    expect(await refuse(() => new Response(null, { status: 204 }))).toEqual(["POST"]);
    expect(await refuse(() => json(200, { hello: "proxy" }))).toEqual(["POST", "GET"]);
  });

  /** Successes that a proxy may give, or a server that was updated while the page was open. */
  const UNUSABLE = [
    ["JSON of another form", () => json(200, {})],
    ["an empty success", () => new Response(null, { status: 204 })],
    ["an empty list", () => json(200, [])],
    ["null", () => json(200, null)],
    ["another success status and form", () => json(201, { ok: true })],
  ] as const;

  test.each(UNUSABLE)(
    "%s in place of the answer: the page asks how it ended (#1004)",
    async (_, odd) => {
      const { result, requests } = await save(odd, ended(200, COMMITTED));
      expect(result).toEqual(COMMITTED);
      expect(requests.map((one) => one.method)).toEqual(["POST", "GET"]);
      // The save's own refusal is told as such.
      const refused = await save(odd, ended(409, { code: "ref_changed", message: "moved" }));
      expect(refused.result).toMatchObject({ code: "ref_changed", status: 409 });
    },
  );

  test.each(UNUSABLE)(
    "%s also in place of how it ended: nobody knows, and it was sent once (#1004)",
    async (_, odd) => {
      // The proxy answers every question, or the server keeps an answer of the other form.
      const proxy = await save(odd);
      const answer = odd();
      const body = answer.status === 204 ? undefined : await answer.json();
      const server = await save(odd, ended(answer.status === 204 ? 200 : answer.status, body));
      for (const { result, requests } of [proxy, server]) {
        expect(result).toMatchObject({ code: "outcome_unknown" });
        expect(isOutcomeUnknown(result)).toBe(true);
        expect(requests.filter((one) => one.method === "POST")).toHaveLength(1);
      }
    },
  );

  test("a second request of the browser gets no answer any more: the save came in, and that is no refusal (#1022)", async () => {
    const answered = { code: "conflict", message: "answered", details: { reason: "answered" } };
    const { result, requests } = await save(() => json(409, answered));
    expect(result).toMatchObject({ code: "outcome_unknown" });
    expect(isOutcomeUnknown(result)).toBe(true);
    // The server has just said that it does not know the answer.
    expect(requests).toHaveLength(1);
    // Every other conflict is the save's own.
    const other = await save(() => json(409, { ...answered, details: { reason: "changed" } }));
    expect(other.result).toMatchObject({ code: "conflict", status: 409 });
  });

  test("the question itself answered by a proxy is asked again (#1004)", async () => {
    const { result, requests } = await save(torn, () => json(200, {}), ended(200, COMMITTED));
    expect(result).toEqual(COMMITTED);
    expect(requests.map((one) => one.method)).toEqual(["POST", "GET", "GET"]);
  });

  test("a refusal without the words of the server says nothing better either", async () => {
    const { result } = await save(torn, ended(500, { oops: true }));
    expect(result).toMatchObject({ code: "outcome_unknown" });
  });

  test("a read that brings something else stays what it was, and is not asked for", async () => {
    const fetchMock = stubFetch(json(200, {}));
    const error = await failure(callApi(ROUTES.refs));
    expect(error).toMatchObject({ code: "invalid_response", status: 200, answerLost: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a refusal that got lost is the save's own refusal", async () => {
    const refusal = { code: "ref_changed", message: "moved", details: { preview: 1 } };
    const { result } = await save(torn, ended(409, refusal));
    expect(result).toMatchObject({ code: "ref_changed", status: 409, details: { preview: 1 } });
  });

  test("nobody knows: the server has not heard of it, or cannot be asked", async () => {
    const unheard = await save(torn, () => apiErrorResponse(404, "not_found"));
    expect(unheard.result).toMatchObject({ code: "outcome_unknown" });
    expect(unheard.requests).toHaveLength(2);
    const gone = await save(torn);
    expect(gone.result).toMatchObject({ code: "outcome_unknown" });
    expect(gone.requests.map((one) => one.method)).toEqual([
      "POST",
      ...ASK_PAUSES_MS.map(() => "GET"),
    ]);
  });

  test("a save that never ends: the page stops asking", async () => {
    // Also when the asking breaks now and then.
    for (const answers of [[running], [running, running, torn, running]]) {
      const { result, requests } = await save(torn, ...answers);
      expect(result).toMatchObject({ code: "outcome_unknown" });
      const broken = answers.length > 1 ? 1 : 0;
      expect(requests).toHaveLength(1 + MOST_RUNNING + broken);
    }
  });

  test("an answer that came is taken as it is, also a refusal", async () => {
    expect(await save(() => json(200, COMMITTED))).toMatchObject({
      result: COMMITTED,
      requests: [{ method: "POST" }],
    });
    for (const [status, code] of [
      [422, "compile_errors"],
      [503, "service_unavailable"],
    ] as const) {
      const { result, requests } = await save(() => apiErrorResponse(status, code));
      expect(result).toMatchObject({ code });
      expect(requests).toHaveLength(1);
    }
    // A proxy that refuses the file has not passed it on.
    const refused = await save(() => new Response("<h1>413</h1>", { status: 413 }));
    expect(refused.requests).toHaveLength(1);
  });

  test("another route is not asked for, and carries no id", async () => {
    const fetchMock = stubFetch(new TypeError("Failed to fetch"));
    expect((await failure(callApi(ROUTES.refs))).code).toBe("network_error");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ accept: "application/json" });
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
