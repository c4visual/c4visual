import Anthropic from "@anthropic-ai/sdk";
import { afterEach, expect, test, vi } from "vitest";
import { freezeBudgetRequest } from "../src/ai/budget-request.ts";
import {
  InterviewAnthropic,
  InterviewAnthropicError,
  type InterviewAnthropicOptions,
} from "../src/ai/interview-anthropic.ts";
import { INTERVIEW_ANTHROPIC_RESPONSE_BYTES } from "../src/ai/interview-anthropic-stream.ts";
import {
  anthropicEvents,
  anthropicRequest,
  scriptedAnthropic,
  sendAnthropicEvents,
} from "./scripted-anthropic.ts";

const owned: { close(): Promise<void> }[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const fixture of owned.splice(0)) await fixture.close();
});
const signal = () => new AbortController().signal;
const request = () => freezeBudgetRequest(anthropicRequest()).request;
async function provider(
  events: readonly unknown[] = anthropicEvents(),
  options: Pick<InterviewAnthropicOptions, "responseByteLimit"> = {},
) {
  const fixture = await scriptedAnthropic((captured, response) => {
    if (captured.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"input_tokens":42}');
    } else sendAnthropicEvents(response, events);
  });
  owned.push(fixture);
  return {
    ...fixture,
    client: new InterviewAnthropic({
      apiKey: "fixture-approved-key",
      fetch: fixture.fetch,
      ...options,
    }),
  };
}
test("counts supported fields from the frozen generation snapshot and sends unchanged generation body", async () => {
  const fixture = await provider();
  const frozen = request();
  const before = JSON.stringify(frozen);
  expect(await fixture.client.countTokens(frozen, signal())).toBe(42);
  const output = await fixture.client.generate(frozen, { signal: signal() });
  expect(output.problem).toBeUndefined();
  expect(output.message?.content).toEqual([{ type: "text", text: "Hello" }]);
  expect(output.usage).toEqual({
    inputTokens: 11,
    cacheReadInputTokens: 5,
    cacheCreationInputTokens: 6,
    outputTokens: 7,
  });
  const { max_tokens: _, stream: __, ...count } = JSON.parse(before);
  expect(fixture.requests[0]?.body).toEqual(count);
  expect(fixture.requests[1]?.body).toEqual(JSON.parse(before));
  expect(JSON.stringify(frozen)).toBe(before);
});
test("valid complete tool JSON remains executable native SDK content", async () => {
  const fixture = await provider(anthropicEvents({ toolJson: '{"department":"sales"}' }));
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.problem).toBeUndefined();
  expect(result.message?.content[0]).toMatchObject({
    type: "tool_use",
    id: "toolu_fixture",
    input: { department: "sales" },
  });
});
test.each(['{"department":"sales"', '{"department":"sales","unexpected":"'])(
  "refuses tolerant-parser plausible partial JSON while retaining final usage: %s",
  async (toolJson) => {
    const fixture = await provider(anthropicEvents({ toolJson }));
    const result = await fixture.client.generate(request(), { signal: signal() });
    expect(result.message).toBeNull();
    expect(result.problem).toBe("invalid_tool_input");
    expect(result.usage?.outputTokens).toBe(7);
  },
);
test.each([{ terminal: false }, { messageStop: false }])(
  "missing terminal usage or stop stays unknown %j",
  async (options) => {
    const fixture = await provider(anthropicEvents(options));
    const result = await fixture.client.generate(request(), { signal: signal() });
    expect(result.message).toBeNull();
    expect(result.usage).toBeUndefined();
    expect(result.problem).toBe("incomplete_response");
  },
);
test.each(["refusal", "max_tokens"])(
  "known usage survives an unacceptable %s response",
  async (stop) => {
    const fixture = await provider(anthropicEvents({ stop }));
    const result = await fixture.client.generate(request(), { signal: signal() });
    expect(result.message).toBeNull();
    expect(result.problem).toBe(stop);
    expect(result.usage?.outputTokens).toBe(7);
  },
);
// Claude Opus 5.6 ends an answer that missed the request's JSON schema this way (HTTP 200).
test.each([
  ["whole", {}],
  ["cut-off", { toolJson: '{"operations": [{"op":' }],
])("a %s answer that missed its schema is not used, its usage is known", async (_name, options) => {
  const fixture = await provider(
    anthropicEvents({ ...options, stop: "schema_enforcement_failed" }),
  );
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.message).toBeNull();
  expect(result.problem).toBe("invalid_response");
  expect(result.usage?.outputTokens).toBe(7);
});
test("a stop reason nobody knows yet is not used, and its usage stays unknown", async () => {
  const fixture = await provider(anthropicEvents({ stop: "some_future_stop" }));
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.message).toBeNull();
  expect(result.problem).toBe("unsupported_stop");
  expect(result.usage).toBeUndefined();
});
test("absent explicit key refuses before ambient credential discovery or transport", () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "ambient-fictional-key");
  const transport = vi.fn();
  expect(() => new InterviewAnthropic({ apiKey: null, fetch: transport })).toThrowError(
    InterviewAnthropicError,
  );
  expect(transport).not.toHaveBeenCalled();
});

test("fictional ambient auth/base/trace/log settings cannot escape the explicit approved wire contract", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "ambient-fictional-key");
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "ambient-fictional-token");
  vi.stubEnv("ANTHROPIC_BASE_URL", "https://unapproved.invalid");
  vi.stubEnv("ANTHROPIC_LOG", "debug");
  vi.stubEnv(
    "ANTHROPIC_CUSTOM_HEADERS",
    "Authorization: Bearer fiction\nX-API-Key: wrong\ntraceparent: fictional-trace\nbaggage: fictional-baggage\nAnthropic-Beta: unapproved",
  );
  const logs = ["log", "debug", "info", "warn", "error"].map((name) =>
    vi.spyOn(console, name as "log").mockImplementation(() => {}),
  );
  try {
    const fixture = await provider();
    expect(
      (await fixture.client.generate(request(), { signal: signal() })).problem,
    ).toBeUndefined();
    const headers = fixture.requests[0]?.headers;
    expect(headers?.["x-api-key"]).toBe("fixture-approved-key");
    for (const header of [
      "authorization",
      "traceparent",
      "tracestate",
      "baggage",
      "anthropic-beta",
    ])
      expect(headers?.[header]).toBeUndefined();
    expect(logs.every((log) => log.mock.calls.length === 0)).toBe(true);
  } finally {
    for (const log of logs) log.mockRestore();
  }
});
// A rate limit (429) or an overload (529, 503) is retried: test/interview-anthropic-failures.test.ts.
test.each([401, 500])("zero retries on count and generation HTTP %s failures", async (status) => {
  const fixture = await scriptedAnthropic((_request, response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(
      '{"type":"error","error":{"type":"rate_limit_error","message":"private upstream text"}}',
    );
  });
  owned.push(fixture);
  const client = new InterviewAnthropic({ apiKey: "fixture-key", fetch: fixture.fetch });
  await expect(client.countTokens(request(), signal())).rejects.toBeInstanceOf(
    InterviewAnthropicError,
  );
  const result = await client.generate(request(), { signal: signal() });
  expect(result.message).toBeNull();
  expect(JSON.stringify(result)).not.toContain("private upstream text");
  expect(fixture.requests).toHaveLength(2);
});
test("pre-aborted calls never reach the transport", async () => {
  const fixture = await provider();
  const controller = new AbortController();
  controller.abort();
  await expect(fixture.client.countTokens(request(), controller.signal)).rejects.toMatchObject({
    problem: "aborted",
  });
  expect(await fixture.client.generate(request(), { signal: controller.signal })).toMatchObject({
    message: null,
    problem: "aborted",
  });
  expect(fixture.requests).toEqual([]);
});
test("unsupported input-affecting fields and an unfrozen stream mode are refused before HTTP", async () => {
  const fixture = await provider();
  for (const body of [
    { ...request(), fallbacks: [{ model: "other" }] },
    { ...request(), stream: false },
  ]) {
    const frozen = freezeBudgetRequest(body).request;
    await expect(fixture.client.countTokens(frozen, signal())).rejects.toMatchObject({
      problem: "invalid_request",
    });
    expect(await fixture.client.generate(frozen, { signal: signal() })).toMatchObject({
      message: null,
      problem: "invalid_request",
    });
  }
  expect(fixture.requests).toEqual([]);
});
test("cumulative usage overwrites earlier totals and preserves native thinking signatures without exposing them as text", async () => {
  const events = anthropicEvents();
  events.splice(
    1,
    0,
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "thinking", thinking: "", signature: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "thinking_delta", thinking: "opaque thought" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "signature_delta", signature: "opaque+/ÃƒÆ’Ã…â€œ=signature" },
    },
    { type: "content_block_stop", index: 0 },
  );
  for (const event of events.slice(5))
    if (typeof event === "object" && event !== null && "index" in event) event.index = 1;
  events.splice(events.length - 2, 0, {
    type: "message_delta",
    delta: { stop_reason: null, stop_sequence: null },
    usage: {
      output_tokens: 3,
      input_tokens: 10,
      cache_read_input_tokens: 3,
      cache_creation_input_tokens: 4,
    },
  });
  const fixture = await provider(events);
  const text: string[] = [];
  const result = await fixture.client.generate(request(), {
    signal: signal(),
    onText: async (delta) => {
      text.push(delta);
    },
  });
  expect(result.problem).toBeUndefined();
  expect(text).toEqual(["Hello"]);
  expect(result.message?.content[0]).toEqual({
    type: "thinking",
    thinking: "opaque thought",
    signature: "opaque+/ÃƒÆ’Ã…â€œ=signature",
  });
  expect(result.usage).toEqual({
    inputTokens: 11,
    cacheReadInputTokens: 5,
    cacheCreationInputTokens: 6,
    outputTokens: 7,
  });
});
test("post-200 SSE error never exposes upstream error content or executable partial message", async () => {
  const fixture = await provider([
    ...anthropicEvents({ messageStop: false, terminal: false }),
    { type: "error", error: { type: "overloaded_error", message: "private upstream text" } },
  ]);
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.message).toBeNull();
  expect(result.usage).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("private upstream text");
});
test("whole-call deadline aborts a successful HTTP header response that pings forever", async () => {
  const fixture = await scriptedAnthropic((_request, response) =>
    sendAnthropicEvents(response, [{ type: "ping" }], false),
  );
  owned.push(fixture);
  const client = new InterviewAnthropic({
    apiKey: "fixture-key",
    fetch: fixture.fetch,
    timeoutMs: 200,
  });
  expect(await client.generate(request(), { signal: signal() })).toMatchObject({
    message: null,
    problem: "timeout",
  });
});
test("a hanging async text callback stays inside the deadline and retains already observed terminal usage", async () => {
  const fixture = await provider();
  const client = new InterviewAnthropic({
    apiKey: "fixture-key",
    fetch: fixture.fetch,
    timeoutMs: 200,
  });
  const result = await client.generate(request(), {
    signal: signal(),
    onText: () => new Promise<void>(() => {}),
  });
  expect(result.message).toBeNull();
  expect(result.problem).toBe("timeout");
  expect(result.usage?.outputTokens).toBe(7);
});
test("async callback failure after terminal events retains usage but no accepted message", async () => {
  const fixture = await provider();
  const result = await fixture.client.generate(request(), {
    signal: signal(),
    onText: async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error("private sink text");
    },
  });
  expect(result.message).toBeNull();
  expect(result.problem).toBe("text_delivery_failed");
  expect(result.usage?.outputTokens).toBe(7);
  expect(JSON.stringify(result)).not.toContain("private sink text");
});
test("abort after complete terminal data but before stream EOF preserves known usage", async () => {
  const fixture = await scriptedAnthropic((_request, response) =>
    sendAnthropicEvents(response, anthropicEvents(), false),
  );
  owned.push(fixture);
  const controller = new AbortController();
  const client = new InterviewAnthropic({ apiKey: "fixture-key", fetch: fixture.fetch });
  const result = await client.generate(request(), {
    signal: controller.signal,
    onText: async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      controller.abort();
    },
  });
  expect(result.message).toBeNull();
  expect(result.problem).toBe("aborted");
  expect(result.usage?.outputTokens).toBe(7);
});
test("redirects are not followed by the trusted transport", async () => {
  const fixture = await scriptedAnthropic((_request, response) => {
    response.writeHead(302, { location: "/trap" });
    response.end();
  });
  owned.push(fixture);
  const client = new InterviewAnthropic({ apiKey: "fixture-key", fetch: fixture.fetch });
  const result = await client.generate(request(), { signal: signal() });
  expect(result.message).toBeNull();
  expect(fixture.requests).toHaveLength(1);
});

test("actual SDK control materializes plausible truncated JSON, so adapter validation is essential", async () => {
  const fixture = await scriptedAnthropic((_request, response) =>
    sendAnthropicEvents(response, anthropicEvents({ toolJson: '{"department":"sales"' })),
  );
  owned.push(fixture);
  const sdk = new Anthropic({
    apiKey: "fixture-key",
    baseURL: "https://api.anthropic.com",
    maxRetries: 0,
    logLevel: "off",
    openTelemetry: { traces: false, propagation: false },
    fetch: fixture.fetch,
  });
  const stream = sdk.messages.stream(anthropicRequest());
  const message = await stream.finalMessage();
  expect(() => JSON.parse('{"department":"sales"')).toThrow();
  expect(message.content[0]).toMatchObject({ type: "tool_use", input: { department: "sales" } });
});
test("native accepted blocks omit SDK-only helper properties while preserving tool inputs", async () => {
  const fixture = await provider(anthropicEvents({ toolJson: '{"department":"sales"}' }));
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.message).not.toBeNull();
  if (result.message === null) throw new Error("Expected accepted native message");
  expect(Object.hasOwn(result.message, "parsed_output")).toBe(false);
  for (const block of result.message?.content ?? []) {
    expect(Object.hasOwn(block, "parsed_output")).toBe(false);
    expect(Object.hasOwn(block, "__json_buf")).toBe(false);
  }
});

test.each([undefined, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
  "invalid terminal output usage remains unknown: %s",
  async (output) => {
    const events = anthropicEvents();
    const terminal = events.find(
      (event) =>
        typeof event === "object" &&
        event !== null &&
        "type" in event &&
        event.type === "message_delta",
    ) as { usage: Record<string, unknown> };
    terminal.usage.output_tokens = output;
    const fixture = await provider(events);
    const result = await fixture.client.generate(request(), { signal: signal() });
    expect(result.message).toBeNull();
    expect(result.usage).toBeUndefined();
  },
);
test("unclosed tool input is not executable even with complete billable terminal usage", async () => {
  const events = anthropicEvents({ toolJson: '{"department":"sales"}' }).filter(
    (event) =>
      !(
        typeof event === "object" &&
        event !== null &&
        "type" in event &&
        event.type === "content_block_stop"
      ),
  );
  const fixture = await provider(events);
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.message).toBeNull();
  expect(result.problem).toBe("incomplete_response");
  expect(result.usage?.outputTokens).toBe(7);
});
test("duplicate native tool IDs are rejected before any tool can execute", async () => {
  const events = anthropicEvents({ toolJson: "{}" });
  const second = anthropicEvents({ toolJson: "{}" }).slice(1, 4) as { index: number }[];
  for (const event of second) event.index = 1;
  events.splice(4, 0, ...second);
  const fixture = await provider(events);
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.message).toBeNull();
  expect(result.problem).toBe("invalid_tool_input");
  expect(result.usage?.outputTokens).toBe(7);
});
test.each(["null", "[]", "42"])(
  "strict JSON scalar/array tool input is not an executable object: %s",
  async (toolJson) => {
    const fixture = await provider(anthropicEvents({ toolJson }));
    const result = await fixture.client.generate(request(), { signal: signal() });
    expect(result.message).toBeNull();
    expect(result.problem).toBe("invalid_tool_input");
  },
);
test("an explicitly complete empty input object in the start block needs no invented input delta", async () => {
  const events = anthropicEvents({ toolJson: "{}" }).filter(
    (event) =>
      !(
        typeof event === "object" &&
        event !== null &&
        "type" in event &&
        event.type === "content_block_delta"
      ),
  );
  const fixture = await provider(events);
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.problem).toBeUndefined();
  expect(result.message?.content[0]).toMatchObject({ type: "tool_use", input: {} });
});
test("counter body parsing is also inside the whole-call deadline", async () => {
  const fixture = await scriptedAnthropic((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.write('{"input_tokens":');
  });
  owned.push(fixture);
  const client = new InterviewAnthropic({
    apiKey: "fixture-key",
    fetch: fixture.fetch,
    timeoutMs: 200,
  });
  await expect(client.countTokens(request(), signal())).rejects.toMatchObject({
    problem: "timeout",
  });
});
test.each([-1, 0.5, null, "42"])(
  "counter rejects invalid provider input count: %s",
  async (inputTokens) => {
    const fixture = await scriptedAnthropic((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: inputTokens }));
    });
    owned.push(fixture);
    const client = new InterviewAnthropic({ apiKey: "fixture-key", fetch: fixture.fetch });
    await expect(client.countTokens(request(), signal())).rejects.toMatchObject({
      problem: "invalid_response",
    });
  },
);

test("post-terminal SSE error still makes complete observed usage available for settlement", async () => {
  const fixture = await provider([
    ...anthropicEvents(),
    { type: "error", error: { type: "overloaded_error", message: "private upstream text" } },
  ]);
  const result = await fixture.client.generate(request(), { signal: signal() });
  expect(result.message).toBeNull();
  expect(result.usage?.outputTokens).toBe(7);
  expect(JSON.stringify(result)).not.toContain("private upstream text");
});

test.each(["text", "redacted_thinking", "tool_use"])(
  "initial %s content cannot bypass the stream content bound",
  async (type) => {
    const payload = "x".repeat(2 * 1024);
    const block =
      type === "text"
        ? { type, text: payload }
        : type === "redacted_thinking"
          ? { type, data: payload }
          : { type, id: "toolu_big", name: "fixture_tool", input: { text: payload } };
    const events = anthropicEvents({ ...(type === "tool_use" ? { toolJson: "{}" } : {}) }).filter(
      (event) =>
        !(
          typeof event === "object" &&
          event !== null &&
          "type" in event &&
          event.type === "content_block_delta"
        ),
    );
    events[1] = { type: "content_block_start", index: 0, content_block: block };
    const fixture = await provider(events, { responseByteLimit: 1024 });
    const result = await fixture.client.generate(request(), { signal: signal() });
    expect(result.message === null).toBe(true);
    expect(result.problem).toBe("invalid_response");
  },
);

test("the production response ceiling stays16MiB and internal options can only lower it", () => {
  expect(INTERVIEW_ANTHROPIC_RESPONSE_BYTES).toBe(16 * 1024 * 1024);
  expect(
    () =>
      new InterviewAnthropic({
        apiKey: "fixture-key",
        responseByteLimit: INTERVIEW_ANTHROPIC_RESPONSE_BYTES + 1,
      }),
  ).toThrowError(InterviewAnthropicError);
  expect(
    () => new InterviewAnthropic({ apiKey: "fixture-key", responseByteLimit: 0 }),
  ).toThrowError(InterviewAnthropicError);
});

test.each(["thinking", "tool_use"])(
  "a text delta targeting a %s block is never delivered to the public text sink",
  async (type) => {
    const events = anthropicEvents();
    events[1] = {
      type: "content_block_start",
      index: 0,
      content_block:
        type === "thinking"
          ? { type: "thinking", thinking: "", signature: "" }
          : { type: "tool_use", id: "toolu_wrong_delta", name: "fixture_tool", input: {} },
    };
    const fixture = await provider(events);
    const onText = vi.fn();
    const result = await fixture.client.generate(request(), { signal: signal(), onText });
    expect(result.message).toBeNull();
    expect(result.problem).toBe("invalid_response");
    expect(onText).not.toHaveBeenCalled();
    expect(result.usage?.outputTokens).toBe(7);
  },
);
