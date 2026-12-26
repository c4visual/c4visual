import { randomUUID } from "node:crypto";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { AiSettingsResponse, InterviewSessionResponse, ROUTES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BUDGET_INPUT_MARGIN_TOKENS } from "../src/ai/budget.ts";
import { InterviewAgent } from "../src/ai/interview-agent.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import { readInterviewHistory } from "../src/ai/interview-history.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import { endUserSessions } from "../src/auth/sessions.ts";
import { aiBudgetCalls, aiInterviewUsage, aiSettings } from "../src/db/schema.ts";
import { CompilePoolError } from "../src/model/compile-pool.ts";
import { AGENT_START, agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

type Fixture = Awaited<ReturnType<typeof agentFixture>>;
let s: Fixture;
let generated = 0;
let script: (body: MessageCreateParamsStreaming, index: number) => unknown[] | Promise<unknown[]>;
// The interview pool is the file's (test/helpers.ts): a spy on it must not outlive its test.
afterEach(() => {
  vi.restoreAllMocks();
});
beforeEach(async () => {
  generated = 0;
  script = () => anthropicEvents();
  s = await agentFixture(async (request, response) => {
    if (request.path === "/v1/messages/count_tokens") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    expect(request.path).toBe("/v1/messages");
    const reserved = await s.server.db.select().from(aiBudgetCalls);
    expect(reserved.filter((call) => call.state === "reserved")).toHaveLength(1);
    sendAnthropicEvents(
      response,
      await script(request.body as MessageCreateParamsStreaming, generated++),
    );
  });
});

test.each(["de", "en"] as const)(
  "real local SDK turn is scoped, budgeted, durable and retry-safe (%s)",
  async (locale) => {
    const requestId = randomUUID();
    const result = await s.turn({ locale, requestId });
    expect(result.kind).toBe("complete");
    expect(generated).toBe(1);
    const duplicate = await s.turn({ locale, requestId });
    expect(duplicate.kind).toBe("duplicate");
    expect(generated).toBe(1);
    expect(s.provider.requests).toHaveLength(2);
    const row = await s.current();
    expect(row.content.transcript.map((message) => [message.role, message.text])).toEqual([
      ["user", "We take sales orders"],
      ["assistant", "Hello"],
    ]);
    const history = readInterviewHistory(row.content.providerHistory);
    expect(history.messages).toHaveLength(2);
    expect(history.calls).toHaveLength(1);
    const serialized = JSON.stringify(s.provider.requests);
    expect(serialized).not.toContain("OTHER_PRIVATE_DETAIL");
    expect(serialized).not.toContain("role:other.secret");
    expect(serialized).not.toContain("CATALOG_PRIVATE_DETAIL");
    expect(serialized).toContain("ERP");
    const full = s.provider.requests.find((request) => request.path === "/v1/messages")
      ?.body as Record<string, unknown>;
    const counted = s.provider.requests.find((request) =>
      request.path.endsWith("count_tokens"),
    )?.body;
    const { max_tokens: _output, stream: _stream, ...projection } = full;
    expect(counted).toEqual(projection);
    expect(full).toMatchObject({
      stream: true,
      output_config: { effort: "medium" },
      cache_control: { type: "ephemeral" },
    });
    const [call] = await s.server.db
      .select()
      .from(aiBudgetCalls)
      .where(eq(aiBudgetCalls.id, history.calls[0]?.id ?? ""));
    expect(call).toMatchObject({
      state: "settled",
      chargedTokens: 29,
      actualUsage: {
        inputTokens: 11,
        cacheReadInputTokens: 5,
        cacheCreationInputTokens: 6,
        outputTokens: 7,
      },
    });
  },
);

function useTool(input: unknown, index: number): unknown[] {
  return anthropicEvents({ toolJson: JSON.stringify(input) }).map((event) => {
    if (
      typeof event === "object" &&
      event !== null &&
      "type" in event &&
      event.type === "content_block_start"
    )
      return {
        ...event,
        content_block: {
          type: "tool_use",
          id: `toolu_retry_${index}`,
          name: "draft_operation",
          input: {},
        },
      };
    return event;
  });
}
const corrections = [
  {
    name: "reserved id",
    reason: "Reserved DSL",
    field: "operation.id",
    invalid: { op: "addRole", department: "org:sales", id: "system", name: "Support" },
    valid: { op: "addRole", department: "org:sales", id: "support", name: "Support" },
  },
  {
    name: "missing step name",
    reason: "name_required",
    field: "operation.name",
    invalid: { op: "linkStep", process: "process:order", step: "check" },
    valid: { op: "linkStep", process: "process:order", step: "check", name: "Check order" },
  },
  {
    name: "structured trigger",
    reason: "structured trigger object",
    field: "operation.trigger",
    invalid: {
      op: "addLocalInterface",
      department: "org:sales",
      id: "export_order",
      name: "Export order",
      source: "element:erp",
      target: "element:crm",
      trigger: "onDemand",
    },
    valid: {
      op: "addLocalInterface",
      department: "org:sales",
      id: "export_order",
      name: "Export order",
      source: "element:erp",
      target: "element:crm",
      trigger: { kind: "ondemand" },
    },
  },
];
test.each(corrections)(
  "actual provider loop corrects $name in the SAME durable turn",
  async (correction) => {
    script = (body, index) => {
      if (index === 0) return useTool({ operation: correction.invalid }, index);
      const nativeResult = body.messages.at(-1)?.content;
      expect(Array.isArray(nativeResult)).toBe(true);
      if (!Array.isArray(nativeResult)) throw new Error("Missing native tool results");
      const result = nativeResult[0];
      expect(result).toMatchObject({
        type: "tool_result",
        tool_use_id: `toolu_retry_${index - 1}`,
      });
      if (result?.type !== "tool_result" || typeof result.content !== "string")
        throw new Error("Missing result JSON");
      const parsed = JSON.parse(result.content);
      if (index === 1) {
        expect(parsed).toMatchObject({
          ok: false,
          error: {
            issues: expect.arrayContaining([
              expect.objectContaining({
                field: correction.field,
                reason: expect.stringContaining(correction.reason),
              }),
            ]),
          },
        });
        expect(result.is_error).toBe(true);
        return useTool({ operation: correction.valid }, index);
      }
      expect(parsed).toMatchObject({ ok: true, data: { accepted: true, freeText: false } });
      return anthropicEvents();
    };
    const result = await s.turn();
    expect(result.kind).toBe("complete");
    expect(generated).toBe(3);
    const row = await s.current();
    expect(row.content.operations).toEqual([correction.valid]);
    expect(row.content.transcript.filter((message) => message.role === "user")).toHaveLength(1);
    const history = readInterviewHistory(row.content.providerHistory);
    expect(history.calls).toHaveLength(3);
    expect(new Set(history.calls.map((call) => call.turnId)).size).toBe(1);
    expect(history.pendingTools).toEqual([]);
  },
);

test.each(["refusal", "max_tokens"] as const)(
  "settles a known %s without executing its apparent tool",
  async (stop) => {
    script = () =>
      anthropicEvents({
        stop,
        toolJson: JSON.stringify({
          operation: {
            op: "addRole",
            department: "org:sales",
            id: "must_not_exist",
            name: "Do not execute",
          },
        }),
      });
    const requestId = randomUUID();
    const result = await s.turn({ requestId });
    expect(result).toMatchObject({ kind: "stopped", reason: stop });
    const row = await s.current();
    expect(row.content.operations).toEqual([]);
    expect(readInterviewHistory(row.content.providerHistory).pendingTools).toEqual([]);
    const [call] = await s.server.db.select().from(aiBudgetCalls);
    expect(call).toMatchObject({ state: "settled", chargedTokens: 29 });
    const duplicate = await s.turn({ requestId });
    expect(duplicate).toMatchObject({
      kind: "duplicate",
      reason: stop === "refusal" ? "refusal" : "request_not_completed",
    });
    if (stop === "refusal") expect(row.content.transcript).toEqual([]);
  },
);

test("a refusal after an accepted tool round keeps the recorded answer and recovers without replay", async () => {
  script = (_body, index) =>
    index === 0
      ? useTool(
          { operation: { op: "addRole", department: "org:sales", id: "kept", name: "Kept" } },
          index,
        )
      : anthropicEvents({ stop: "refusal" });
  const requestId = randomUUID();
  const text = "Keep the role we agreed on";
  const result = await s.turn({ requestId, text });
  expect(result).toMatchObject({ kind: "stopped", reason: "refusal" });
  const row = await s.current();
  expect(row.content.operations).toHaveLength(1);
  expect(row.content.transcript).toContainEqual(
    expect.objectContaining({ id: result.turnId, role: "user", text }),
  );
  expect(await s.turn({ requestId, text })).toMatchObject({
    kind: "duplicate",
    reason: "request_not_completed",
  });
  expect(generated).toBe(2);
});

test("exhausted capacity counts but never generates and keeps the session resumable", async () => {
  await s.server.db
    .update(aiSettings)
    .set({ settings: { ...s.settings, maxOutputTokens: 1, interviewTokenLimit: 1 } })
    .where(eq(aiSettings.id, 1));
  expect(await s.turn({ text: "NOT_SENT_OVER_THE_LIMIT" })).toMatchObject({
    kind: "stopped",
    reason: "budget_exhausted",
    budgetScope: "interview",
  });
  expect(generated).toBe(0);
  // Refused from the database before the answer is published or the provider counts it.
  expect(s.provider.requests).toEqual([]);
  expect(JSON.stringify((await s.current()).content)).not.toContain("NOT_SENT_OVER_THE_LIMIT");
  expect((await s.current()).content.operations).toEqual([]);
  expect((await s.current()).activeTurnId).toBeNull();
  await s.server.db.update(aiSettings).set({ settings: s.settings }).where(eq(aiSettings.id, 1));
  expect((await s.turn({ text: "Continue after raising the limit" })).kind).toBe("complete");
});

test("a compile pool refusal of the turn-start preview stops the turn resumably before any call", async () => {
  const pool = s.server.app.interviewDrafts.options.pool;
  const refused = vi
    .spyOn(pool, "compileInterview")
    .mockRejectedValueOnce(new CompilePoolError("overloaded"));
  const requestId = randomUUID();
  const result = await s.turn({ text: "NOT_YET_PUBLISHED_ANSWER", requestId });
  expect(result).toMatchObject({ kind: "stopped", reason: "draft_unavailable" });
  // The writer's own turn-start preview keeps the interview id as its pool admission key and
  // never waits behind another task.
  expect(refused).toHaveBeenCalledWith(
    s.id,
    expect.anything(),
    [],
    expect.anything(),
    "refuse",
  );
  expect(s.provider.requests).toEqual([]);
  const row = await s.current();
  expect(row.activeTurnId).toBeNull();
  expect(JSON.stringify(row.content.transcript)).not.toContain("NOT_YET_PUBLISHED_ANSWER");
  // The first response was lost: the repeated request id names the original stop, so the client
  // keeps the text and offers "Try again" instead of the generic incomplete state.
  expect(await s.turn({ text: "NOT_YET_PUBLISHED_ANSWER", requestId })).toEqual({
    kind: "duplicate",
    turnId: result.turnId,
    revision: result.revision,
    reason: "draft_unavailable",
  });
  expect(s.provider.requests).toEqual([]);
  expect(refused).toHaveBeenCalledTimes(1);
  expect((await s.turn({ text: "Retry with a fresh answer" })).kind).toBe("complete");
});

// A wait in the compile queue that ran out is InterviewStates G, named apart from the
// refusal of state F, also on the repeat of the spent request id. An execution timeout stays F.
test("a turn-start queue timeout stops as draft_queue_timeout, an execution timeout as draft_unavailable", async () => {
  const pool = vi
    .spyOn(s.server.app.interviewDrafts.options.pool, "compileInterview")
    .mockRejectedValueOnce(new CompilePoolError("queue_timeout"))
    .mockRejectedValueOnce(new CompilePoolError("execution_timeout"));
  for (const reason of ["draft_queue_timeout", "draft_unavailable"] as const) {
    const requestId = randomUUID();
    const result = await s.turn({ text: "NOT_YET_PUBLISHED_ANSWER", requestId });
    expect(result).toMatchObject({ kind: "stopped", reason });
    const row = await s.current();
    expect(row.activeTurnId).toBeNull();
    expect(JSON.stringify(row.content.transcript)).not.toContain("NOT_YET_PUBLISHED_ANSWER");
    expect(await s.turn({ text: "NOT_YET_PUBLISHED_ANSWER", requestId })).toEqual({
      kind: "duplicate",
      turnId: result.turnId,
      revision: result.revision,
      reason,
    });
  }
  expect(pool).toHaveBeenCalledTimes(2);
  expect(s.provider.requests).toEqual([]);
});

test("an interrupted accepted tool is not replayed; actual native IDs get an honest recovery result", async () => {
  script = (_body, index) =>
    index === 0
      ? useTool(
          {
            operation: {
              op: "addRole",
              department: "org:sales",
              id: "once",
              name: "Once",
            },
          },
          index,
        )
      : anthropicEvents();
  const drafts = s.server.app.interviewDrafts;
  const original = drafts.publishHistory.bind(drafts);
  const fault = vi.spyOn(drafts, "publishHistory").mockImplementation(async (input) => {
    const last = readInterviewHistory(input.providerHistory).messages.at(-1);
    if (
      last?.role === "user" &&
      Array.isArray(last.content) &&
      last.content.some((block) => block.type === "tool_result")
    )
      throw new Error("test-only fault after accepted mutation, before result publication");
    await original(input);
  });
  await expect(s.turn()).rejects.toMatchObject({ code: "service_unavailable" });
  fault.mockRestore();
  const interrupted = await s.current();
  expect(interrupted.content.operations).toHaveLength(1);
  expect(
    readInterviewHistory(interrupted.content.providerHistory).pendingTools.map((tool) => tool.id),
  ).toEqual(["toolu_retry_0"]);
  let recoveredResult = false;
  script = (body) => {
    const results = body.messages
      .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
      .filter((block) => block.type === "tool_result");
    expect(results).toEqual([
      expect.objectContaining({
        type: "tool_result",
        tool_use_id: "toolu_retry_0",
        is_error: true,
        content: expect.stringContaining("may already be present"),
      }),
    ]);
    recoveredResult = true;
    return anthropicEvents();
  };
  expect((await s.turn({ text: "Please continue from the accepted draft" })).kind).toBe("complete");
  expect(recoveredResult).toBe(true);
  expect((await s.current()).content.operations).toEqual(interrupted.content.operations);
  expect(generated).toBe(2);
});

test("streams complete text without a database authorization roundtrip for every tiny provider delta", async () => {
  const text = "abcdefghij".repeat(60);
  script = () =>
    anthropicEvents().flatMap((event) => {
      if (
        typeof event === "object" &&
        event !== null &&
        "type" in event &&
        event.type === "content_block_delta"
      )
        return Array.from({ length: 60 }, () => ({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "abcdefghij" },
        }));
      return [event];
    });
  // Frozen monotonic time: text flushes only at its size threshold, never because a loaded
  // machine let 100 ms pass between two deltas (restored by the file's `vi.restoreAllMocks()`).
  vi.spyOn(performance, "now").mockReturnValue(0);
  const store = s.server.app.interviewDrafts.options.sessions;
  const guardedReads = vi.spyOn(store, "readLive");
  const chunks: string[] = [];
  const result = await s.turn({
    onText: (chunk) => {
      chunks.push(chunk);
    },
  });
  expect(result.kind).toBe("complete");
  expect(chunks.join("")).toBe(text);
  expect(chunks.length).toBeGreaterThan(1);
  expect(guardedReads.mock.calls.length).toBeLessThan(20);
  guardedReads.mockRestore();
  expect((await s.current()).content.transcript.at(-1)?.text).toBe(text);
});

test("unknown final usage retains its reservation and never executes plausible tool input", async () => {
  script = () =>
    anthropicEvents({
      terminal: false,
      toolJson: JSON.stringify({
        operation: {
          op: "addRole",
          department: "org:sales",
          id: "partial",
          name: "Never accept partial",
        },
      }),
    });
  expect(await s.turn()).toMatchObject({ kind: "stopped", reason: "incomplete_response" });
  expect((await s.current()).content.operations).toEqual([]);
  const [call] = await s.server.db.select().from(aiBudgetCalls);
  expect(call).toMatchObject({ state: "reserved", actualUsage: null, chargedTokens: 0 });
  expect(call?.reservedTokens).toBeGreaterThan(0);
});

test("an answer past its tool limit ends with a reply: the rest is answered, not run", async () => {
  const search = { name: "search_elements", input: { query: "ERP", limit: 5 } };
  script = (_body, index) =>
    index === 0 ? scriptedEvents(Array.from({ length: 17 }, () => search)) : anthropicEvents();
  expect(await s.turn()).toMatchObject({ kind: "complete" });
  expect(generated).toBe(2);
  const [first, second] = s.provider.requests
    .filter((request) => request.path === "/v1/messages")
    .map((request) => request.body as MessageCreateParamsStreaming);
  expect(first?.tool_choice).toEqual({ type: "auto" });
  // The call after the limit may not use tools, so it replies with what is drafted.
  expect(second?.tool_choice).toEqual({ type: "none" });
  const last = second?.messages.at(-1);
  const results = Array.isArray(last?.content) ? last.content : [];
  expect(results).toHaveLength(17);
  const codes = results.map((block) =>
    block.type === "tool_result" ? JSON.parse(String(block.content)) : null,
  );
  expect(codes.slice(0, 16).every((result) => result?.ok === true)).toBe(true);
  expect(codes[16]).toMatchObject({ ok: false, error: { code: "limit_reached" } });
});

test("a stopped turn logs its reason and counts, never the answer", async () => {
  const warn = vi.spyOn(s.server.app.log, "warn");
  script = (_body, index) =>
    useTool(
      { operation: { op: "addRole", department: "org:sales", id: "system", name: "Reserved" } },
      index,
    );
  expect(await s.turn({ text: "SECRET_ANSWER_TEXT" })).toMatchObject({
    kind: "stopped",
    reason: "turn_limit",
  });
  expect(warn).toHaveBeenCalledWith(
    {
      dependency: "interview_agent",
      interviewId: s.id,
      reason: "turn_limit",
      calls: 8,
      tools: 7,
    },
    "Interview turn stopped",
  );
  expect(JSON.stringify(warn.mock.calls)).not.toContain("SECRET_ANSWER_TEXT");
});

test("a correction loop stops at eight separately budgeted calls without accepting invalid edits", async () => {
  script = (_body, index) =>
    useTool(
      {
        operation: {
          op: "addRole",
          department: "org:sales",
          id: "system",
          name: "Invalid reserved id",
        },
      },
      index,
    );
  expect(await s.turn()).toMatchObject({ kind: "stopped", reason: "turn_limit" });
  expect(generated).toBe(8);
  expect((await s.current()).content.operations).toEqual([]);
  const calls = await s.server.db.select().from(aiBudgetCalls);
  expect(calls).toHaveLength(8);
  expect(calls.every((call) => call.state === "settled")).toBe(true);
  expect(readInterviewHistory((await s.current()).content.providerHistory).pendingTools).toEqual(
    [],
  );
});

describe("late interruption preserves a real accepted draft and complete usage", () => {
  const kept = {
    op: "addRole",
    department: "org:sales",
    id: "kept",
    name: "Keep this accepted role",
  } as const;
  beforeEach(async () => {
    const correction = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/draft`,
      headers: { cookie: s.owner.cookie },
      payload: {
        writer: s.writer,
        revision: (await s.current()).revision,
        requestId: randomUUID(),
        operations: [kept],
      },
    });
    expect(correction.statusCode, correction.body).toBe(200);
    expect((await s.current()).content.operations).toEqual([kept]);
  });
  test("AI disable aborts the actual active answer; re-enable starts a fresh resumable turn", async () => {
    const disableAction: { pending?: Promise<{ statusCode: number; body: string }> } = {};
    const result = await s.turn({
      onText: async () => {
        disableAction.pending = s.server.app
          .inject({
            method: "PUT",
            url: ROUTES.aiSettings.path,
            headers: { cookie: s.admin.cookie },
            payload: { ...s.settings, enabled: false },
          })
          .then((response) => ({ statusCode: response.statusCode, body: response.body }));
        await disableAction.pending;
      },
    });
    // Local abort can return before the admin response/audit finishes. Await that actual action,
    // not a synchronous flag after an intentionally cancellable callback.
    const disabled = await disableAction.pending;
    expect(disabled?.statusCode, disabled?.body).toBe(200);
    expect(result).toMatchObject({ kind: "stopped" });
    expect((await s.current()).content.operations).toEqual([kept]);
    const [call] = await s.server.db.select().from(aiBudgetCalls);
    expect(call).toMatchObject({ state: "settled", chargedTokens: 29 });
    const countBefore = s.provider.requests.length;
    await expect(s.turn()).rejects.toMatchObject({ code: "service_unavailable" });
    expect(s.provider.requests).toHaveLength(countBefore);
    const enabled = await s.server.app.inject({
      method: "PUT",
      url: ROUTES.aiSettings.path,
      headers: { cookie: s.admin.cookie },
      payload: s.settings,
    });
    expect(enabled.statusCode, enabled.body).toBe(200);
    expect((await s.turn({ text: "Continue with the kept role" })).kind).toBe("complete");
    expect((await s.current()).content.operations).toEqual([kept]);
  });
  test("exact-login loss after text delivery cannot discard known usage or publish assistant/tool content", async () => {
    await expect(
      s.turn({
        onText: async () => {
          await endUserSessions(s.server.db, s.owner.userId);
        },
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    const row = await s.current();
    expect(row.content.operations).toEqual([kept]);
    expect(row.content.transcript.filter((message) => message.role === "assistant")).toEqual([]);
    const [call] = await s.server.db.select().from(aiBudgetCalls);
    expect(call).toMatchObject({ state: "settled", chargedTokens: 29 });
  });

  test("abort releases a blocked final buffered delivery after known usage is settled", async () => {
    script = () =>
      anthropicEvents().flatMap((event) => {
        if (
          typeof event === "object" &&
          event !== null &&
          "type" in event &&
          event.type === "content_block_delta"
        )
          return ["first", "tail"].map((text) => ({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text },
          }));
        return [event];
      });
    const monotonic = vi.spyOn(performance, "now").mockReturnValue(0);
    const controller = new AbortController();
    let enter: () => void = () => {};
    let release: () => void = () => {};
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chunks: string[] = [];
    let callbacks = 0;
    let finalCallState: string | undefined;
    const pending = s.server.app.interviewAgent.turn({
      id: s.id,
      actor: s.actor,
      writer: s.writer,
      revision: (await s.current()).revision,
      requestId: randomUUID(),
      locale: "en",
      text: "Continue the accepted draft",
      signal: controller.signal,
      onText: async (delta, deliverySignal) => {
        callbacks++;
        if (callbacks === 2) {
          finalCallState = (await s.server.db.select().from(aiBudgetCalls))[0]?.state;
          enter();
          await held;
        }
        if (!deliverySignal.aborted) chunks.push(delta);
      },
    });
    try {
      await entered;
      expect(callbacks).toBe(2);
      expect(finalCallState).toBe("settled");
      controller.abort();
      // The held delivery is released only in `finally`: the turn must end without it. If it did
      // not, this would wait until the test's timeout, so no wall-clock race is needed.
      expect(await pending).toMatchObject({ kind: "stopped", reason: "interrupted" });
      expect(chunks).toEqual(["first"]);
      expect((await s.current()).activeTurnId).toBeNull();
      expect((await s.current()).content.operations).toEqual([kept]);
    } finally {
      release();
      await pending.catch(() => {});
      monotonic.mockRestore();
    }
  });

  test.each(["timeout", "reject"] as const)(
    "final buffered delivery %s releases the turn without losing settled usage",
    async (mode) => {
      script = () =>
        anthropicEvents().flatMap((event) => {
          if (
            typeof event === "object" &&
            event !== null &&
            "type" in event &&
            event.type === "content_block_delta"
          )
            return ["first", "tail"].map((text) => ({
              type: "content_block_delta",
              index: 0,
              delta: { type: "text_delta", text },
            }));
          return [event];
        });
      const monotonic = vi.spyOn(performance, "now").mockReturnValue(0);
      const logs: object[] = [];
      const agent = new InterviewAgent({
        db: s.server.db,
        sessions: new InterviewSessionStore({
          db: s.server.db,
          keyConfigured: true,
          now: () => AGENT_START,
        }),
        drafts: s.server.app.interviewDrafts,
        anthropic: new InterviewAnthropic({
          apiKey: "fictional-local-test-only",
          fetch: s.provider.fetch,
        }),
        now: () => AGENT_START,
        // Only the timeout case wants the deadline to fire. The reject case awaits a database read
        // before it throws, which a loaded machine can stretch past a short deadline: it keeps the
        // default (5 s, the longest allowed and the test's own timeout), so it cannot lose a race.
        ...(mode === "timeout" ? { textDeliveryTimeoutMs: 500 } : {}),
        log: {
          error: (details) => {
            logs.push(details);
          },
        },
      });
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const chunks: string[] = [];
      let callbacks = 0;
      let settledBeforeDelivery = false;
      let finalSignal: AbortSignal | undefined;
      const pending = agent.turn({
        id: s.id,
        actor: s.actor,
        writer: s.writer,
        revision: (await s.current()).revision,
        requestId: randomUUID(),
        locale: "en",
        text: "Continue the accepted draft",
        onText: async (delta, deliverySignal) => {
          callbacks++;
          if (callbacks === 2) {
            finalSignal = deliverySignal;
            settledBeforeDelivery =
              (await s.server.db.select().from(aiBudgetCalls))[0]?.state === "settled";
            if (mode === "reject") throw new Error("PRIVATE_SINK_ERROR");
            await held;
          }
          if (!deliverySignal.aborted) chunks.push(delta);
        },
      });
      try {
        expect(await pending).toMatchObject({
          kind: "stopped",
          reason: mode === "timeout" ? "timeout" : "text_delivery_failed",
        });
        expect(callbacks).toBe(2);
        expect(settledBeforeDelivery).toBe(true);
        expect(finalSignal?.aborted).toBe(true);
        expect((await s.current()).activeTurnId).toBeNull();
        expect((await s.current()).content.operations).toEqual([kept]);
        expect((await s.server.db.select().from(aiBudgetCalls))[0]).toMatchObject({
          state: "settled",
          chargedTokens: 29,
        });
        release();
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(chunks).toEqual(["first"]);
        expect(JSON.stringify(logs)).not.toContain("PRIVATE_SINK_ERROR");
      } finally {
        release();
        await pending.catch(() => {});
        monotonic.mockRestore();
      }
    },
  );
});

// Every call re-sends the whole conversation, so a turn's first call reserves at least what the
// previous call counted. A turn that cannot fit that is refused at admission: no turn-start draft
// check, no published answer, no provider request (the slow refusal seen live on 2026-11-17).
test("a turn whose first call cannot fit is refused from the database before any provider request", async () => {
  expect((await s.turn()).kind).toBe("complete");
  const [usage] = await s.server.db.select().from(aiInterviewUsage);
  if (!usage) throw new Error("No usage after a turn");
  // The scripted counter answers 100 tokens: the next call reserves 100 + 10 + 256 + output.
  const next = 100 + 10 + BUDGET_INPUT_MARGIN_TOKENS + 100;
  const limit = (room: number) =>
    s.server.db
      .update(aiSettings)
      .set({
        settings: {
          ...s.settings,
          maxOutputTokens: 100,
          interviewTokenLimit: usage.consumedTokens + room,
        },
      })
      .where(eq(aiSettings.id, 1));
  await limit(next - 1);
  const compile = vi.spyOn(s.server.app.interviewDrafts.options.pool, "compileInterview");
  const before = s.provider.requests.length;
  const started = performance.now();
  expect(await s.turn({ text: "NOT_SENT_OVER_THE_LIMIT" })).toMatchObject({
    kind: "stopped",
    reason: "budget_exhausted",
    budgetScope: "interview",
  });
  expect(performance.now() - started).toBeLessThan(5_000);
  expect(s.provider.requests).toHaveLength(before);
  expect(compile).not.toHaveBeenCalled();
  expect(JSON.stringify((await s.current()).content)).not.toContain("NOT_SENT_OVER_THE_LIMIT");
  expect((await s.current()).activeTurnId).toBeNull();
  await limit(next);
  expect((await s.turn({ text: "Fits exactly" })).kind).toBe("complete");
});

test("the opening reply greets an empty conversation once, without a participant answer", async () => {
  const opened = await s.turn({ opening: true });
  expect(opened.kind).toBe("complete");
  const row = await s.current();
  expect(row.content.transcript.map((message) => message.role)).toEqual(["assistant"]);
  const history = readInterviewHistory(row.content.providerHistory);
  const first = history.messages[0];
  if (typeof first?.content !== "string") throw new Error("No opening message");
  const sent = JSON.parse(first.content);
  expect(sent.interviewStart).toBe(true);
  expect(sent).not.toHaveProperty("participantAnswer");
  expect(Array.isArray(sent.currentDepartment.catalog)).toBe(true);
  await expect(s.turn({ opening: true })).rejects.toMatchObject({
    code: "conflict",
    details: { reason: "not_ready" },
  });
  expect((await s.turn({ text: "We take sales orders" })).kind).toBe("complete");
});

test("a later answer repeats the catalog and the elements only when they changed", async () => {
  expect((await s.turn({ text: "First answer" })).kind).toBe("complete");
  expect((await s.turn({ text: "Second answer" })).kind).toBe("complete");
  const answers = readInterviewHistory((await s.current()).content.providerHistory)
    .messages.filter((message) => message.role === "user" && typeof message.content === "string")
    .map((message) => JSON.parse(message.content as string).currentDepartment);
  expect(answers).toHaveLength(2);
  expect(Array.isArray(answers[0].catalog)).toBe(true);
  expect(Array.isArray(answers[0].elements)).toBe(true);
  expect(answers[1].catalog).toBe("unchanged");
  expect(answers[1].elements).toBe("unchanged");
});

test("the participant's session and the admin page show the interview's token use", async () => {
  const read = async () => {
    const response = await s.server.app.inject({
      method: "GET",
      url: ROUTES.interviewSession.path.replace(":id", s.id),
      headers: { cookie: s.owner.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    return InterviewSessionResponse.parse(response.json()).session;
  };
  const fresh = await read();
  expect(fresh?.canOpen).toBe(true);
  expect(fresh?.budget).toMatchObject({ usedTokens: 0, blocked: null });
  expect((await s.turn()).kind).toBe("complete");
  const [usage] = await s.server.db.select().from(aiInterviewUsage);
  if (!usage) throw new Error("No usage after a turn");
  const answered = await read();
  expect(answered?.canOpen).toBe(false);
  expect(answered?.budget).toEqual({
    usedTokens: usage.consumedTokens,
    limitTokens: s.settings.interviewTokenLimit,
    nextCallTokens: 100 + 10 + BUDGET_INPUT_MARGIN_TOKENS + s.settings.maxOutputTokens,
    blocked: null,
  });
  const admin = async () => {
    const response = await s.server.app.inject({
      method: "GET",
      url: ROUTES.aiSettings.path,
      headers: { cookie: s.admin.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    return AiSettingsResponse.parse(response.json()).interviewsNearLimit;
  };
  expect(await admin()).toEqual([]);
  await s.server.db
    .update(aiSettings)
    .set({
      settings: {
        ...s.settings,
        maxOutputTokens: 1,
        interviewTokenLimit: usage.consumedTokens + 10,
      },
    })
    .where(eq(aiSettings.id, 1));
  expect((await read())?.budget?.blocked).toBe("interview");
  expect(await admin()).toEqual([
    expect.objectContaining({
      interviewId: s.id,
      department: "org:sales",
      status: "active",
      usedTokens: usage.consumedTokens,
      blocked: true,
    }),
  ]);
});
