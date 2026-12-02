// An interview turn against a provider that fails: a rate limit or an overload is retried
// inside the one budgeted call (one reservation, one settlement), every other failure stops the
// turn at once, and the admin's settings page gets the last failure's class and time. The
// provider is the scripted local one (the real SDK over loopback HTTP).
import type { ServerResponse } from "node:http";
import { AiSettingsResponse, ROUTES } from "@c4visual/api-contract";
import { afterEach, expect, test, vi } from "vitest";
import { aiBudgetCalls, aiInterviewUsage } from "../src/db/schema.ts";
import { AGENT_START, agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

const PRIVATE = "private upstream text";
afterEach(() => {
  vi.restoreAllMocks();
});
/** A provider error; `retry-after-ms` keeps the retries of a test at a few milliseconds. */
function fail(response: ServerResponse, status: number, type: string) {
  response.writeHead(status, { "content-type": "application/json", "retry-after-ms": "5" });
  response.end(JSON.stringify({ type: "error", error: { type, message: PRIVATE } }));
}
const counted = (response: ServerResponse) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ input_tokens: 100 }));
};
type Fixture = Awaited<ReturnType<typeof agentFixture>>;
async function lastFailure(s: Fixture) {
  const response = await s.server.app.inject({
    method: "GET",
    url: ROUTES.aiSettings.path,
    headers: { cookie: s.admin.cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return AiSettingsResponse.parse(response.json()).lastFailure;
}

test("a rate limit and an overload are retried inside one budgeted call that is charged once", async () => {
  let generations = 0;
  const s = await agentFixture((request, response) => {
    if (request.path === "/v1/messages/count_tokens") return counted(response);
    generations++;
    if (generations === 1) return fail(response, 429, "rate_limit_error");
    if (generations === 2) return fail(response, 529, "overloaded_error");
    sendAnthropicEvents(response, anthropicEvents());
  });
  const texts: string[] = [];
  const result = await s.turn({ onText: (text) => void texts.push(text) });
  expect(result.kind).toBe("complete");
  expect(generations).toBe(3);
  expect(texts.join("")).toBe("Hello");
  // One count, one reservation and one settlement with the usage of the attempt that answered.
  expect(s.provider.requests.map((request) => request.path)).toEqual([
    "/v1/messages/count_tokens",
    "/v1/messages",
    "/v1/messages",
    "/v1/messages",
  ]);
  const calls = await s.server.db.select().from(aiBudgetCalls);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ state: "settled", chargedTokens: 11 + 5 + 6 + 7 });
  const [usage] = await s.server.db.select().from(aiInterviewUsage);
  expect(usage).toMatchObject({ consumedTokens: 29, reservedTokens: 0 });
  expect((await s.current()).content.transcript.map((message) => message.text)).toEqual([
    "We take sales orders",
    "Hello",
  ]);
  // A failure a retry cleared is no failure of the interview.
  expect(await lastFailure(s)).toBeNull();
});

test("an overload that outlasts two retries stops the turn; the admin page names its class and time", async () => {
  const s = await agentFixture((request, response) => {
    if (request.path === "/v1/messages/count_tokens") return counted(response);
    fail(response, 529, "overloaded_error");
  });
  expect(await lastFailure(s)).toBeNull();
  const result = await s.turn();
  expect(result).toMatchObject({ kind: "stopped", reason: "provider_unavailable" });
  expect(s.provider.requests.filter((request) => request.path === "/v1/messages")).toHaveLength(3);
  // The reservation of the one call stays (its usage is unknown): nothing was charged thrice.
  const calls = await s.server.db.select().from(aiBudgetCalls);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ state: "reserved", chargedTokens: 0 });
  expect(await lastFailure(s)).toEqual({
    reason: "provider_unavailable",
    at: AGENT_START.toISOString(),
  });
  // The participant's answer is saved; nothing of the provider's text reached the session.
  const row = await s.current();
  expect(row.content.transcript.map((message) => message.text)).toEqual(["We take sales orders"]);
  expect(row.activeTurnId).toBeNull();
  expect(JSON.stringify([result, row, s.server.logs])).not.toContain(PRIVATE);
});

test.each([
  [401, "authentication_error", "key_refused"],
  [404, "not_found_error", "model_unavailable"],
  [400, "invalid_request_error", "request_rejected"],
] as const)(
  "a refused count (HTTP %i, %s) stops as count_failed, unretried; the admin reads %s",
  async (status, type, reason) => {
    const s = await agentFixture((_request, response) => fail(response, status, type));
    const result = await s.turn();
    // The participant's state is the one of every failed count ("AI is temporarily unavailable").
    expect(result).toMatchObject({ kind: "stopped", reason: "count_failed" });
    expect(s.provider.requests.map((request) => request.path)).toEqual([
      "/v1/messages/count_tokens",
    ]);
    expect(await s.server.db.select().from(aiBudgetCalls)).toEqual([]);
    expect(await lastFailure(s)).toEqual({ reason, at: AGENT_START.toISOString() });
    expect(JSON.stringify([result, await s.current(), s.server.logs])).not.toContain(PRIVATE);
  },
);

test("a generation the model rejects stops with its class, unretried; a later failure replaces it", async () => {
  let generations = 0;
  const s = await agentFixture((request, response) => {
    if (request.path === "/v1/messages/count_tokens") return counted(response);
    generations++;
    if (generations === 1) return fail(response, 400, "invalid_request_error");
    fail(response, 404, "not_found_error");
  });
  expect(await s.turn()).toMatchObject({ kind: "stopped", reason: "request_rejected" });
  expect(generations).toBe(1);
  expect(await lastFailure(s)).toMatchObject({ reason: "request_rejected" });
  const later = new Date(AGENT_START.getTime() + 1_000);
  s.time(later);
  expect(await s.turn({ text: "Another answer" })).toMatchObject({
    kind: "stopped",
    reason: "model_unavailable",
  });
  expect(await lastFailure(s)).toEqual({ reason: "model_unavailable", at: later.toISOString() });
});
