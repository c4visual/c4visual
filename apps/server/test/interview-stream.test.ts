import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  InterviewSessionResponse,
  InterviewStreamEvent,
  type InterviewTurnRequest,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { expireBudgetReservations } from "../src/ai/budget.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { endUserSessions } from "../src/auth/sessions.ts";
import {
  aiBudgetCalls,
  aiInterviewUsage,
  aiMonthlyUsage,
  interviews,
  interviewTurns,
} from "../src/db/schema.ts";
import { SECURITY_HEADERS } from "../src/web/security-headers.ts";
import { eventually, sessionFor } from "./helpers.ts";
import { AGENT_START, agentFixture } from "./interview-agent-fixture.ts";
import {
  anthropicEvents,
  type ScriptedAnthropicRequest,
  sendAnthropicEvents,
} from "./scripted-anthropic.ts";

type Fixture = Awaited<ReturnType<typeof agentFixture>>;
let s: Fixture, origin: string, generated: number;
let script: (
  request: ScriptedAnthropicRequest,
  response: ServerResponse,
  index: number,
) => void | Promise<void>;
const connections: AbortController[] = [];
const latch = () => {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
function tail(response: ServerResponse, events: readonly unknown[]): void {
  for (const value of events)
    response.write(
      `event: ${(value as { type: string }).type}\ndata: ${JSON.stringify(value)}\n\n`,
    );
  response.end();
}
beforeEach(async () => {
  generated = 0;
  script = (_request, response) => sendAnthropicEvents(response, anthropicEvents());
  s = await agentFixture(async (request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
    } else await script(request, response, generated++);
  });
  origin = await s.server.app.listen({ port: 0, host: "127.0.0.1" });
});
afterEach(() => {
  for (const controller of connections.splice(0)) controller.abort();
  vi.restoreAllMocks();
});
async function payload(change: Partial<InterviewTurnRequest> = {}): Promise<InterviewTurnRequest> {
  return {
    writer: s.writer,
    revision: (await s.current()).revision,
    requestId: randomUUID(),
    locale: "en",
    text: "We take sales orders",
    ...change,
  };
}
async function post(
  body: unknown,
  options: { cookie?: string | null; headers?: Record<string, string> } = {},
) {
  const controller = new AbortController();
  connections.push(controller);
  const response = await fetch(`${origin}/api/v1/interviews/${s.id}/turn`, {
    method: "POST",
    signal: controller.signal,
    headers: {
      "content-type": "application/json",
      ...(options.cookie === null ? {} : { cookie: options.cookie ?? s.owner.cookie }),
      ...options.headers,
    },
    body: JSON.stringify(body),
  });
  return { response, controller };
}
async function frames(
  response: Response,
  accept: (event: InterviewStreamEvent) => void = () => {},
) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing HTTP stream");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "",
    wire = "";
  const events: InterviewStreamEvent[] = [];
  for (;;) {
    const chunk = await reader.read();
    buffer += decoder.decode(chunk.value, { stream: !chunk.done });
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const frame = buffer.slice(0, end);
      wire += `${frame}\n\n`;
      buffer = buffer.slice(end + 2);
      const raw = frame
        .split("\n")
        .find((line) => line.startsWith("data: "))
        ?.slice(6);
      const event = InterviewStreamEvent.parse(JSON.parse(raw ?? ""));
      expect(frame.startsWith(`event: ${event.type}\n`)).toBe(true);
      events.push(event);
      accept(event);
      end = buffer.indexOf("\n\n");
    }
    if (chunk.done) {
      expect(buffer).toBe("");
      return { events, wire };
    }
  }
}
test("real cookie POST emits bounded public events; duplicate/history/AI-off reads never regenerate", async () => {
  const body = await payload();
  const first = (await post(body)).response;
  expect(first.status).toBe(200);
  expect(first.headers.get("content-type")).toContain("text/event-stream");
  expect(first.headers.get("cache-control")).toBe("no-store");
  for (const [name, value] of Object.entries(SECURITY_HEADERS))
    expect(first.headers.get(name)).toBe(value);
  const result = await frames(first);
  expect(result.events.map((event) => event.type)).toEqual(["started", "text", "complete"]);
  expect(result.events.at(-1)).toMatchObject({
    type: "complete",
    outcome: "complete",
    requestId: body.requestId,
  });
  expect(
    result.events.every(
      (event) => event.interviewId === s.id && event.requestId === body.requestId,
    ),
  ).toBe(true);
  expect(result.wire).not.toMatch(
    /providerHistory|thinking|CATALOG_PRIVATE_DETAIL|OTHER_PRIVATE_DETAIL|fictional-local-test-only/,
  );
  expect(result.wire).not.toContain(s.writer.token);
  expect(result.wire).not.toContain(s.actor.loginSessionHash);
  const duplicate = await frames((await post(body)).response);
  expect(duplicate.events).toHaveLength(1);
  expect(duplicate.events[0]).toMatchObject({ type: "complete", outcome: "duplicate" });
  expect(generated).toBe(1);
  expect(s.provider.requests).toHaveLength(2);
  const disable = await s.server.app.inject({
    method: "PUT",
    url: "/api/v1/admin/ai",
    headers: { cookie: s.admin.cookie },
    payload: { ...s.settings, enabled: false },
  });
  expect(disable.statusCode).toBe(200);
  const history = await fetch(`${origin}/api/v1/interviews/${s.id}`, {
    headers: { cookie: s.owner.cookie },
  });
  expect(history.status).toBe(200);
  const text = await history.text();
  expect(text).toContain("We take sales orders");
  expect(text).toContain("Hello");
  expect(text).not.toMatch(/providerHistory|thinking|fictional-local-test-only/);
  expect((await post(body)).response.status).toBe(503);
  expect(generated).toBe(1);
});
test("text arrives before provider completion and Unicode/newlines survive actual HTTP fragmentation", async () => {
  const released = latch(),
    textSeen = latch();
  const answer = "Erst😀\nZweite Zeile ä";
  script = async (_request, response) => {
    const events = anthropicEvents().map((event) => {
      const value = event as { type: string; delta?: { type: string; text?: string } };
      return value.type === "content_block_delta"
        ? { ...value, delta: { type: "text_delta", text: answer } }
        : event;
    });
    sendAnthropicEvents(response, events.slice(0, 3), false);
    await released.promise;
    tail(response, events.slice(3));
  };
  try {
    const { response } = await post(await payload());
    const collected = frames(response, (event) => {
      if (event.type === "text") textSeen.resolve();
    });
    await textSeen.promise;
    expect((await s.current()).activeTurnId).not.toBeNull();
    expect(
      (await s.current()).content.transcript.filter((message) => message.role === "assistant"),
    ).toHaveLength(0);
    released.resolve();
    const result = await collected;
    expect(
      result.events
        .filter((event) => event.type === "text")
        .map((event) => event.text)
        .join(""),
    ).toBe(answer);
    expect(result.events.at(-1)).toMatchObject({ type: "complete", outcome: "complete" });
    expect((await s.current()).content.transcript.at(-1)?.text).toBe(answer);
  } finally {
    released.resolve();
  }
});
test("tool activity and draft invalidation describe a real accepted worker preview without exposing tool arguments", async () => {
  const name = "MODEL_ARGUMENT_CANARY";
  script = (_request, response, index) => {
    if (index) return sendAnthropicEvents(response, anthropicEvents());
    const events = anthropicEvents({
      toolJson: JSON.stringify({
        operation: { op: "addRole", department: "org:sales", id: "notes_role", name },
      }),
    }).map((event) => {
      const value = event as { type: string; content_block?: Record<string, unknown> };
      return value.type === "content_block_start"
        ? { ...value, content_block: { ...value.content_block, name: "draft_operation" } }
        : event;
    });
    sendAnthropicEvents(response, events);
  };
  const result = await frames((await post(await payload())).response);
  expect(
    result.events
      .filter((event) => event.type === "tool")
      .map((event) => [event.tool, event.phase]),
  ).toEqual([
    ["draft_operation", "started"],
    ["draft_operation", "completed"],
  ]);
  expect(result.events.find((event) => event.type === "draft")).toMatchObject({
    previewAvailable: true,
    stale: false,
  });
  expect(result.wire).not.toContain(name);
  const preview = await fetch(`${origin}/api/v1/interviews/${s.id}/draft`, {
    headers: { cookie: s.owner.cookie },
  });
  expect(preview.status).toBe(200);
  expect(await preview.text()).toContain(name);
  expect(generated).toBe(2);
});
test("disconnect after a complete POST body cancels generation and preserves the accepted draft/history", async () => {
  const textSeen = latch(),
    closed = latch(),
    release = latch();
  script = async (_request, response) => {
    response.once("close", closed.resolve);
    sendAnthropicEvents(response, anthropicEvents({ terminal: false, messageStop: false }), false);
    await release.promise;
  };
  try {
    const body = await payload();
    const { response, controller } = await post(body);
    const collected = frames(response, (event) => {
      if (event.type === "text") textSeen.resolve();
    }).then(
      () => "ended",
      () => "disconnected",
    );
    await textSeen.promise;
    controller.abort();
    await closed.promise; // Actual SDK/provider HTTP close, not a timing guess.
    release.resolve();
    await collected;
    await eventually(async () => (await s.current()).activeTurnId === null);
    const row = await s.current();
    expect(row.content.operations).toEqual([]);
    expect(row.content.transcript.filter((message) => message.role === "user")).toHaveLength(1);
    const turn = await s.server.db.select().from(interviewTurns);
    expect(turn).toHaveLength(1);
    expect(turn[0]?.status).toBe("aborted");
    const calls = await s.server.db.select().from(aiBudgetCalls);
    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (!call) throw new Error("Missing durable reservation");
    // No terminal provider usage was sent. Its positive reserve remains occupied in BOTH ledgers;
    // chargedTokens alone is deliberately zero until the actual expiry converts it to unknown.
    expect(call).toMatchObject({ state: "reserved", chargedTokens: 0, actualUsage: null });
    expect(call.reservedTokens).toBeGreaterThan(0);
    for (const ledger of [
      await s.server.db.select().from(aiInterviewUsage),
      await s.server.db.select().from(aiMonthlyUsage),
    ]) {
      expect(ledger).toHaveLength(1);
      expect(ledger[0]).toMatchObject({ reservedTokens: call.reservedTokens, consumedTokens: 0 });
    }
    expect(await expireBudgetReservations(s.server.db, call.expiresAt)).toBe(1);
    expect((await s.server.db.select().from(aiBudgetCalls))[0]).toMatchObject({
      state: "unknown",
      chargedTokens: call.reservedTokens,
      actualUsage: null,
    });
    for (const ledger of [
      await s.server.db.select().from(aiInterviewUsage),
      await s.server.db.select().from(aiMonthlyUsage),
    ])
      expect(ledger[0]).toMatchObject({ reservedTokens: 0, consumedTokens: call.reservedTokens });
    expect(await expireBudgetReservations(s.server.db, call.expiresAt)).toBe(0);
    expect(generated).toBe(1);
  } finally {
    release.resolve();
  }
});
test.each(["complete", "stopped", "duplicate"] as const)(
  "logout after coordinator %s withholds even minimal final turn/result identifiers",
  async (kind) => {
    const body = await payload();
    if (kind === "stopped")
      script = (_request, response) =>
        sendAnthropicEvents(response, anthropicEvents({ stop: "refusal" }));
    if (kind === "duplicate") await frames((await post(body)).response);
    const actual = s.server.app.interviewAgent.turn.bind(s.server.app.interviewAgent);
    vi.spyOn(s.server.app.interviewAgent, "turn").mockImplementationOnce(async (input) => {
      const result = await actual(input);
      await endUserSessions(s.server.db, s.owner.userId);
      return result;
    });
    const result = await frames((await post(body)).response);
    expect(result.events.some((event) => event.type === "complete" || event.type === "error")).toBe(
      false,
    );
    if (kind === "duplicate") expect(result.wire).toBe("");
    expect(generated).toBe(1);
  },
);
test("cancelled metadata after coordinator completion cannot disclose final receipt or retain readable history", async () => {
  const actual = s.server.app.interviewAgent.turn.bind(s.server.app.interviewAgent);
  vi.spyOn(s.server.app.interviewAgent, "turn").mockImplementationOnce(async (input) => {
    const result = await actual(input);
    await s.server.db
      .update(interviews)
      .set({ status: "cancelled" })
      .where(eq(interviews.id, s.id));
    return result;
  });
  const result = await frames((await post(await payload())).response);
  expect(result.events.some((event) => event.type === "complete" || event.type === "error")).toBe(
    false,
  );
  const history = await fetch(`${origin}/api/v1/interviews/${s.id}`, {
    headers: { cookie: s.owner.cookie },
  });
  expect(InterviewSessionResponse.parse(await history.json()).session).toBeNull();
});
test("initial auth/owner/input refusals preserve status semantics and launch no provider request", async () => {
  const body = await payload();
  expect((await post(body, { cookie: null })).response.status).toBe(401);
  expect((await post(body, { headers: { authorization: "Bearer invalid" } })).response.status).toBe(
    401,
  );
  const other = await sessionFor(s.server, [{ role: "expert" }]);
  expect((await post(body, { cookie: other.cookie })).response.status).toBe(404);
  const token = await createApiToken(s.server.db, {
    userId: other.userId,
    name: "Owned HTTP fixture",
    scopes: ["read", "propose"],
    expiresInDays: 1,
  });
  expect(
    (await post(body, { headers: { authorization: `Bearer ${token.token}` } })).response.status,
  ).toBe(403);
  expect((await post({ ...body, model: "client-model" })).response.status).toBe(400);
  expect((await post({ ...body, text: "😀".repeat(4_001) })).response.status).toBe(400);
  expect(
    (await post({ ...body, writer: { ...body.writer, generation: body.writer.generation + 1 } }))
      .response.status,
  ).toBe(409);
  expect(s.provider.requests).toEqual([]);
});
test("changed text under a durable retry UUID conflicts without a second generation", async () => {
  const body = await payload();
  await frames((await post(body)).response);
  const result = await frames((await post({ ...body, text: "Different answer" })).response);
  expect(result.events).toHaveLength(1);
  expect(result.events[0]).toMatchObject({ type: "error", reason: "request_changed" });
  expect(generated).toBe(1);
  expect(
    (await s.current()).content.transcript.filter((message) => message.role === "user"),
  ).toHaveLength(1);
});

test("provider refusal is a safe stopped result and settles known usage without executing a tool", async () => {
  script = (_request, response) =>
    sendAnthropicEvents(response, anthropicEvents({ stop: "refusal" }));
  const result = await frames((await post(await payload())).response);
  expect(result.events.at(-1)).toMatchObject({
    type: "complete",
    outcome: "stopped",
    reason: "refusal",
  });
  expect(result.events.some((event) => event.type === "tool" || event.type === "draft")).toBe(
    false,
  );
  expect((await s.current()).content.operations).toEqual([]);
  expect((await s.server.db.select().from(aiBudgetCalls))[0]).toMatchObject({
    state: "settled",
    chargedTokens: 29,
  });
  expect(generated).toBe(1);
});
test("in-flight duplicate and historical retry never regenerate or regress current accepted revision", async () => {
  const entered = latch(),
    released = latch();
  script = async (_request, response) => {
    const events = anthropicEvents();
    sendAnthropicEvents(response, events.slice(0, 3), false);
    entered.resolve();
    await released.promise;
    tail(response, events.slice(3));
  };
  try {
    const original = await payload();
    const first = (await post(original)).response;
    const firstBody = frames(first);
    await entered.promise;
    const duplicate = await frames((await post(original)).response);
    expect(duplicate.events[0]).toMatchObject({
      type: "complete",
      outcome: "duplicate",
      reason: "request_in_progress",
    });
    expect(generated).toBe(1);
    released.resolve();
    const firstDone = await firstBody;
    const historicalRevision = firstDone.events.at(-1)?.revision;
    script = (_request, response) => sendAnthropicEvents(response, anthropicEvents());
    await frames((await post(await payload({ text: "Next explicit answer" }))).response);
    const current = (await s.current()).revision;
    expect(current).toBeGreaterThan(historicalRevision ?? -1);
    const retry = await frames((await post(original)).response);
    expect(retry.events[0]).toMatchObject({
      type: "complete",
      outcome: "duplicate",
      revision: current,
      turnRevision: historicalRevision,
    });
    expect(generated).toBe(2);
    expect(
      (await s.current()).content.transcript.filter((message) => message.role === "user"),
    ).toHaveLength(2);
  } finally {
    released.resolve();
  }
});

test.each(["interview", "month"] as const)(
  "budget refusal carries the actual %s cap without generation or invented usage",
  async (scope) => {
    if (scope === "interview")
      await s.server.db
        .insert(aiInterviewUsage)
        .values({ interviewId: s.id, consumedTokens: s.settings.interviewTokenLimit - 1 });
    else
      await s.server.db.insert(aiMonthlyUsage).values({
        month: AGENT_START.toISOString().slice(0, 7),
        consumedTokens: s.settings.monthlyTokenLimit - 1,
      });
    const result = await frames((await post(await payload())).response);
    expect(result.events.at(-1)).toMatchObject({
      type: "complete",
      outcome: "stopped",
      reason: "budget_exhausted",
      budgetScope: scope,
    });
    expect(generated).toBe(0);
    // Refused at admission from the database alone: not even a token count reaches the provider.
    expect(s.provider.requests).toEqual([]);
    expect(await s.server.db.select().from(aiBudgetCalls)).toEqual([]);
    expect((await s.current()).content.operations).toEqual([]);
  },
);
