import { randomUUID } from "node:crypto";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { ROUTES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { authorizeChange } from "../src/auth/permissions.ts";
import { aiBudgetCalls, sessions as loginSessions, roleAssignments } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { AGENT_START, agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

let s: Awaited<ReturnType<typeof agentFixture>>;
let generated = 0;
let generationStarted: Promise<void>;
let script: (body: MessageCreateParamsStreaming, index: number) => unknown[] | Promise<unknown[]>;
beforeEach(async () => {
  generated = 0;
  let started: () => void = () => {};
  generationStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  script = () => anthropicEvents();
  s = await agentFixture(
    async (request, response) => {
      if (request.path.endsWith("count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ input_tokens: 100 }));
      } else {
        const index = generated++;
        started();
        sendAnthropicEvents(
          response,
          await script(request.body as MessageCreateParamsStreaming, index),
        );
      }
    },
    { withPeer: true },
  );
});
/** Synchronize on the real HTTP request, rather than an unrelated one-second polling budget. */
async function waitForGeneration(pending: Promise<unknown>): Promise<void> {
  await Promise.race([
    generationStarted,
    pending.then(() => {
      throw new Error("Turn completed before generation started");
    }),
  ]);
  expect(generated).toBe(1);
}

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

test("another server's rapid disable/re-enable permanently fences an old in-flight turn", async () => {
  const peer = s.peer;
  if (!peer) throw new Error("Missing prepared peer server");
  let release: ((events: unknown[]) => void) | undefined;
  const held = new Promise<unknown[]>((resolve) => {
    release = resolve;
  });
  script = (_body, index) => (index === 0 ? held : anthropicEvents());
  // Deliberately miss the polling window. Durable SQL fencing must work independently of it.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const pending = s.turn();
  try {
    await waitForGeneration(pending);
    for (const enabled of [false, true]) {
      const response = await peer.app.inject({
        method: "PUT",
        url: ROUTES.aiSettings.path,
        headers: { cookie: s.admin.cookie },
        payload: { ...s.settings, enabled },
      });
      expect(response.statusCode, response.body).toBe(200);
    }
    release?.(
      useTool(
        {
          operation: {
            op: "addRole",
            department: "org:sales",
            id: "stale",
            name: "Stale response",
          },
        },
        0,
      ),
    );
    const outcome = await pending.then(
      (value) => ({ kind: "resolved" as const, value }),
      (error: unknown) => ({
        kind: "rejected" as const,
        code: error instanceof ApiProblem ? error.code : "unexpected",
      }),
    );
    // A final refusal alone could hide an earlier stale draft write; inspect accepted intent first.
    expect((await s.current()).content.operations).toEqual([]);
    expect(outcome).toMatchObject({ kind: "rejected", code: "conflict" });
    const [call] = await s.server.db.select().from(aiBudgetCalls);
    expect(call).toMatchObject({ state: "settled", chargedTokens: 29 });
    expect((await s.turn({ text: "Continue with a fresh turn" })).kind).toBe("complete");
  } finally {
    release?.(anthropicEvents());
    vi.useRealTimers();
    await pending.catch(() => {});
  }
});

describe("actual provider replies respect canonical lifecycle fences", () => {
  const kept = {
    op: "addRole",
    department: "org:sales",
    id: "kept",
    name: "Accepted before interruption",
  } as const;
  beforeEach(async () => {
    // Keep ordinary authority and login alive so these cases isolate the interview fence.
    await s.server.db.insert(roleAssignments).values({ userId: s.owner.userId, role: "expert" });
    await s.server.db
      .update(loginSessions)
      .set({ expiresAt: new Date(AGENT_START.getTime() + 30 * 86400000) })
      .where(eq(loginSessions.tokenHash, s.actor.loginSessionHash));
    const corrected = await s.server.app.inject({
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
    expect(corrected.statusCode, corrected.body).toBe(200);
    expect((await s.current()).content.operations).toEqual([kept]);
  });
  test.each(["takeover", "cancel", "expiry"] as const)(
    "a held real SDK reply cannot mutate after %s",
    async (kind) => {
      let release: ((events: unknown[]) => void) | undefined;
      const held = new Promise<unknown[]>((resolve) => {
        release = resolve;
      });
      script = () => held;
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const pending = s.turn();
      try {
        await waitForGeneration(pending);
        if (kind === "takeover") {
          const result = await s.server.app.inject({
            method: "POST",
            url: `/api/v1/interviews/${s.id}/writer`,
            headers: { cookie: s.owner.cookie },
            payload: { takeover: true },
          });
          expect(result.statusCode, result.body).toBe(200);
          expect(result.json().writer.generation).toBeGreaterThan(s.writer.generation);
        } else if (kind === "cancel") {
          if (!s.peer) throw new Error("Missing prepared peer");
          const result = await s.peer.app.inject({
            method: "POST",
            url: `/api/v1/interviews/${s.id}/cancel`,
            headers: { cookie: s.admin.cookie },
          });
          expect(result.statusCode, result.body).toBe(200);
        } else s.time(new Date(AGENT_START.getTime() + 8 * 86400000));
        const principal = await s.actor.principal();
        expect(principal?.role).toBe("expert");
        if (!principal) throw new Error("Fixture login must remain live");
        expect(
          authorizeChange(principal, {
            action: "propose",
            target: "main",
            transport: "interview",
            paths: ["departments/sales/sales.c4v"],
          }).allowed,
        ).toBe(true);
        release?.(
          useTool(
            {
              operation: {
                op: "addRole",
                department: "org:sales",
                id: "stale",
                name: "Stale response",
              },
            },
            0,
          ),
        );
        const outcome = await pending.then(
          (value) => ({ kind: "resolved" as const, value }),
          (error: unknown) => ({
            kind: "rejected" as const,
            code: error instanceof ApiProblem ? error.code : "unexpected",
          }),
        );
        const current = await s.current();
        expect(current.content.operations).toEqual([kept]);
        expect(current.generation).toBeGreaterThan(s.writer.generation);
        expect(current.activeTurnId).toBeNull();
        if (outcome.kind === "resolved") expect(outcome.value.kind).toBe("stopped");
        else expect(outcome.code).toBe("conflict");
        const [call] = await s.server.db.select().from(aiBudgetCalls);
        if (kind === "takeover")
          expect(call).toMatchObject({ state: "reserved", actualUsage: null });
        else {
          expect(call).toMatchObject({
            state: "settled",
            actualUsage: {
              inputTokens: 11,
              cacheReadInputTokens: 5,
              cacheCreationInputTokens: 6,
              outputTokens: 7,
            },
          });
          if (!call) throw new Error("Missing owned budget call");
          // Advancing eight days also expires the ten-minute reservation. The budget ledger
          // deliberately retains that conservative floor while recording complete known usage
          // separately.
          expect(call.chargedTokens).toBe(
            kind === "expiry" ? Math.max(call.reservedTokens, 29) : 29,
          );
        }
      } finally {
        release?.(anthropicEvents());
        await pending.catch(() => {});
        vi.useRealTimers();
      }
    },
  );
});
