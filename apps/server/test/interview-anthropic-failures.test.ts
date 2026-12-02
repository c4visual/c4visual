// The provider failure classes, the retries of a rate limit or an overload, and the connection
// check of the SDK boundary, against the scripted local provider: the real SDK over
// loopback HTTP, never a real provider.
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, test } from "vitest";
import { freezeBudgetRequest } from "../src/ai/budget-request.ts";
import {
  INTERVIEW_ANTHROPIC_RETRIES,
  INTERVIEW_ANTHROPIC_RETRY_BASE_MS,
  InterviewAnthropic,
  InterviewAnthropicError,
  type InterviewAnthropicOptions,
  isProviderFailure,
} from "../src/ai/interview-anthropic.ts";
import {
  anthropicEvents,
  anthropicRequest,
  type ScriptedAnthropicRequest,
  scriptedAnthropic,
  sendAnthropicEvents,
} from "./scripted-anthropic.ts";

const owned: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const fixture of owned.splice(0)) await fixture.close();
});
const signal = () => new AbortController().signal;
const request = () => freezeBudgetRequest(anthropicRequest()).request;
const PRIVATE = "private upstream text";
/** A provider error answer as the API sends it; its message must never leave the adapter. */
function fail(
  response: ServerResponse,
  status: number,
  type: string,
  headers: Record<string, string> = {},
) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify({ type: "error", error: { type, message: PRIVATE } }));
}
const counted = (response: ServerResponse) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end('{"input_tokens":42}');
};
async function provider(
  script: (
    captured: ScriptedAnthropicRequest,
    response: ServerResponse,
    index: number,
  ) => void | Promise<void>,
  options: Pick<InterviewAnthropicOptions, "timeoutMs" | "retryBaseMs"> = {},
) {
  let index = 0;
  const fixture = await scriptedAnthropic((captured, response) =>
    script(captured, response, index++),
  );
  owned.push(fixture);
  return {
    ...fixture,
    client: new InterviewAnthropic({
      apiKey: "fixture-approved-key",
      fetch: fixture.fetch,
      retryBaseMs: 5,
      ...options,
    }),
  };
}

const CLASSES = [
  [400, "invalid_request_error", "request_rejected"],
  [401, "authentication_error", "key_refused"],
  [402, "billing_error", "key_refused"],
  [403, "permission_error", "key_refused"],
  [404, "not_found_error", "model_unavailable"],
  [413, "request_too_large", "request_rejected"],
  [500, "api_error", "provider_unavailable"],
  [502, "api_error", "provider_unavailable"],
] as const;

describe("failure classes", () => {
  test.each(CLASSES)(
    "HTTP %i (%s) is %s for a count and a generation, once and without the provider's text",
    async (status, type, problem) => {
      const fixture = await provider((_captured, response) => fail(response, status, type));
      const count = await fixture.client.countTokens(request(), signal()).catch((error) => error);
      expect(count).toBeInstanceOf(InterviewAnthropicError);
      expect(count).toMatchObject({ problem });
      expect(String(count.message)).not.toContain(PRIVATE);
      const result = await fixture.client.generate(request(), { signal: signal() });
      expect(result).toEqual({ message: null, problem });
      expect(isProviderFailure(problem)).toBe(true);
      // Neither is retried: one count, one generation.
      expect(fixture.requests.map((captured) => captured.path)).toEqual([
        "/v1/messages/count_tokens",
        "/v1/messages",
      ]);
    },
  );

  test("a connection that fails is network; a stream's error event keeps its class", async () => {
    const refused = await provider((_captured, response) => void response.destroy());
    await expect(refused.client.countTokens(request(), signal())).rejects.toMatchObject({
      problem: "network",
    });
    expect(await refused.client.generate(request(), { signal: signal() })).toEqual({
      message: null,
      problem: "network",
    });
    expect(refused.requests).toHaveLength(2);
    const overloaded = await provider((_captured, response) =>
      sendAnthropicEvents(response, [
        ...anthropicEvents({ messageStop: false, terminal: false }),
        { type: "error", error: { type: "overloaded_error", message: PRIVATE } },
      ]),
    );
    const result = await overloaded.client.generate(request(), { signal: signal() });
    expect(result).toEqual({ message: null, problem: "provider_unavailable" });
    // The stream had started: never replayed.
    expect(overloaded.requests).toHaveLength(1);
  });

  test("only the classes an admin can act on are provider failures", () => {
    for (const problem of ["aborted", "provider_error", "refusal", "max_tokens", undefined])
      expect(isProviderFailure(problem)).toBe(false);
    expect(isProviderFailure("timeout")).toBe(true);
  });
});

describe("retries of a rate limit or an overload", () => {
  test.each([
    [429, "rate_limit_error"],
    [529, "overloaded_error"],
    [503, "api_error"],
  ] as const)("HTTP %i is retried until the call succeeds", async (status, type) => {
    const fixture = await provider((captured, response, index) => {
      if (index < 2 || index === 3) return fail(response, status, type);
      if (captured.path.endsWith("count_tokens")) return counted(response);
      sendAnthropicEvents(response, anthropicEvents());
    });
    expect(await fixture.client.countTokens(request(), signal())).toBe(42);
    const texts: string[] = [];
    const result = await fixture.client.generate(request(), {
      signal: signal(),
      onText: (text) => void texts.push(text),
    });
    expect(result.problem).toBeUndefined();
    // One answer, delivered once, with the one final usage of the attempt that ran.
    expect(texts).toEqual(["Hello"]);
    expect(result.usage?.outputTokens).toBe(7);
    expect(fixture.requests.map((captured) => captured.path)).toEqual([
      "/v1/messages/count_tokens",
      "/v1/messages/count_tokens",
      "/v1/messages/count_tokens",
      "/v1/messages",
      "/v1/messages",
    ]);
    // Every attempt sends the same body.
    expect(fixture.requests[4]?.body).toEqual(fixture.requests[3]?.body);
  });

  test.each([
    [429, "rate_limit_error", "rate_limited"],
    [529, "overloaded_error", "provider_unavailable"],
    [503, "api_error", "provider_unavailable"],
  ] as const)("HTTP %i is retried at most twice, then it is %s", async (status, type, problem) => {
    const fixture = await provider((_captured, response) => fail(response, status, type));
    await expect(fixture.client.countTokens(request(), signal())).rejects.toMatchObject({
      problem,
    });
    expect(fixture.requests).toHaveLength(1 + INTERVIEW_ANTHROPIC_RETRIES);
    expect(await fixture.client.generate(request(), { signal: signal() })).toEqual({
      message: null,
      problem,
    });
    expect(fixture.requests).toHaveLength(2 * (1 + INTERVIEW_ANTHROPIC_RETRIES));
  });

  // The timing tests hold on a loaded machine: a bound is either a lower one (a timer never
  // fires early by more than a millisecond or so) or far from what is measured.
  test("the wait is the provider's retry-after when it sends one, not the backoff", async () => {
    const at: number[] = [];
    const fixture = await provider(
      (_captured, response, index) => {
        at.push(performance.now());
        if (index === 0) return fail(response, 429, "rate_limit_error", { "retry-after-ms": "30" });
        counted(response);
      },
      { retryBaseMs: 1_000 },
    );
    expect(await fixture.client.countTokens(request(), signal())).toBe(42);
    expect(at).toHaveLength(2);
    // The header's 30 ms, not the backoff's 1,000 ms.
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(25);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeLessThan(900);
  });

  test("without a retry-after the backoff starts at the base and doubles", async () => {
    const at: number[] = [];
    const fixture = await provider(
      (_captured, response, index) => {
        at.push(performance.now());
        if (index < 2) return fail(response, 529, "overloaded_error");
        counted(response);
      },
      { retryBaseMs: 40 },
    );
    expect(await fixture.client.countTokens(request(), signal())).toBe(42);
    expect(at).toHaveLength(3);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(35);
    expect((at[2] ?? 0) - (at[1] ?? 0)).toBeGreaterThanOrEqual(75);
  });

  test.each([
    ["retry-after", "30"],
    ["retry-after", new Date(Date.now() + 60_000).toUTCString()],
  ])("a %s that does not fit the call's deadline ends the call at once", async (header, value) => {
    const fixture = await provider(
      (_captured, response) => fail(response, 429, "rate_limit_error", { [header]: value }),
      { timeoutMs: 3_000 },
    );
    // Not `timeout`: the call did not wait for its deadline, and it asked once.
    expect(await fixture.client.generate(request(), { signal: signal() })).toEqual({
      message: null,
      problem: "rate_limited",
    });
    expect(fixture.requests).toHaveLength(1);
  });

  test("a cancellation during the wait ends the call without another request", async () => {
    const controller = new AbortController();
    const fixture = await provider((_captured, response) => {
      fail(response, 529, "overloaded_error", { "retry-after": "20" });
      setTimeout(() => controller.abort(), 30);
    });
    // The 20 s wait fits the call's 60 s; only the cancellation ends it inside the test's time.
    expect(await fixture.client.generate(request(), { signal: controller.signal })).toEqual({
      message: null,
      problem: "aborted",
    });
    expect(fixture.requests).toHaveLength(1);
  });

  test("the retries stay inside the whole-call deadline", async () => {
    const fixture = await provider(
      (_captured, response) => fail(response, 529, "overloaded_error", { "retry-after-ms": "600" }),
      { timeoutMs: 1_000 },
    );
    const result = await fixture.client.generate(request(), { signal: signal() });
    // Two waits of 600 ms do not fit 1,000 ms: at most one retry, whatever the machine's load,
    // and the call ends as the overload it is (or as its deadline on a stalled machine).
    expect(fixture.requests.length).toBeLessThanOrEqual(2);
    expect(["provider_unavailable", "timeout"]).toContain(result.problem);
    expect(result.message).toBeNull();
  });

  test("the retry wait can only be lowered", () => {
    expect(INTERVIEW_ANTHROPIC_RETRIES).toBe(2);
    for (const retryBaseMs of [0, 1.5, INTERVIEW_ANTHROPIC_RETRY_BASE_MS + 1])
      expect(() => new InterviewAnthropic({ apiKey: "fixture-key", retryBaseMs })).toThrowError(
        InterviewAnthropicError,
      );
  });
});

describe("connection check", () => {
  test("counts one request shaped like an interview call and sends nothing of anyone", async () => {
    const fixture = await provider((_captured, response) => counted(response));
    expect(
      await fixture.client.check({ model: "claude-new-model", effort: "high" }, signal()),
    ).toBeNull();
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.requests[0]?.path).toBe("/v1/messages/count_tokens");
    expect(fixture.requests[0]?.headers["x-api-key"]).toBe("fixture-approved-key");
    expect(fixture.requests[0]?.body).toEqual({
      model: "claude-new-model",
      thinking: { type: "adaptive" },
      output_config: { effort: "high" },
      messages: [{ role: "user", content: "Connection check." }],
    });
  });

  test.each([
    ...CLASSES,
    [429, "rate_limit_error", "rate_limited"],
    [529, "overloaded_error", "provider_unavailable"],
    [503, "api_error", "provider_unavailable"],
  ] as const)("HTTP %i (%s) answers %s after one request", async (status, type, outcome) => {
    const fixture = await provider((_captured, response) => fail(response, status, type));
    expect(
      await fixture.client.check({ model: "claude-opus-5-5", effort: "medium" }, signal()),
    ).toBe(outcome);
    // Never retried: the admin reads a rate limit or an overload as such.
    expect(fixture.requests).toHaveLength(1);
  });

  test("no answer in time is timeout, no connection is network, no count is unavailable", async () => {
    const silent = await provider(() => {}, { timeoutMs: 150 });
    expect(
      await silent.client.check({ model: "claude-opus-5-5", effort: "medium" }, signal()),
    ).toBe("timeout");
    const refused = await provider((_captured, response) => void response.destroy());
    expect(
      await refused.client.check({ model: "claude-opus-5-5", effort: "medium" }, signal()),
    ).toBe("network");
    const odd = await provider((_captured, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"input_tokens":"many"}');
    });
    expect(await odd.client.check({ model: "claude-opus-5-5", effort: "medium" }, signal())).toBe(
      "provider_unavailable",
    );
    const controller = new AbortController();
    controller.abort();
    expect(
      await odd.client.check({ model: "claude-opus-5-5", effort: "medium" }, controller.signal),
    ).toBe("timeout");
    expect(odd.requests).toHaveLength(1);
  });
});
