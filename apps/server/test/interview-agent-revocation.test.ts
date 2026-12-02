import { randomUUID } from "node:crypto";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { ROUTES } from "@c4visual/api-contract";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { InterviewAgentObservation, InterviewAgentResult } from "../src/ai/interview-agent.ts";
import type { InterviewDraftActor } from "../src/ai/interview-drafts.ts";
import { aiBudgetCalls, roleAssignments } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { AGENT_START, agentFixture, livePrincipal } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// The per-event liveness check of a turn reads less SQL, but every check still reads the
// policy, the principal (grants, roles, exact login) and the session row again. A revocation
// committed by another server (no local cancellation reaches this one) during a running turn
// stops it at the next observed event, and nothing is published after the revocation committed.
// The actor's principal is production's (`livePrincipalOf`, the fixture's `livePrincipal`).
let s: Awaited<ReturnType<typeof agentFixture>>;
let generated = 0;
let script: (body: MessageCreateParamsStreaming, index: number) => unknown[];
beforeEach(async () => {
  generated = 0;
  s = await agentFixture(
    async (request, response) => {
      if (request.path.endsWith("count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ input_tokens: 100 }));
        return;
      }
      sendAnthropicEvents(
        response,
        script(request.body as MessageCreateParamsStreaming, generated++),
      );
    },
    { withPeer: true },
  );
});
afterEach(() => {
  vi.useRealTimers();
});

const ROLE = {
  op: "addRole",
  department: "org:sales",
  id: "after_revocation",
  name: "Must not be accepted",
} as const;
/** The first call asks for one draft tool; a second call, if any, would end the turn. */
function toolThenEnd(_body: MessageCreateParamsStreaming, index: number): unknown[] {
  if (index > 0) return anthropicEvents();
  return anthropicEvents({ toolJson: JSON.stringify({ operation: ROLE }) }).map((event) => {
    const item = event as { type: string; content_block?: object };
    return item.type === "content_block_start"
      ? {
          ...item,
          content_block: {
            type: "tool_use",
            id: "toolu_revocation",
            name: "draft_operation",
            input: {},
          },
        }
      : event;
  });
}

type Revocation = "logout" | "role loss" | "invitation revocation" | "AI disable";
const revocations: readonly Revocation[] = [
  "logout",
  "role loss",
  "invitation revocation",
  "AI disable",
];

test.each(revocations)(
  "%s on another server during a running turn stops it at the next observed event and publishes nothing after it",
  async (revocation) => {
    const peer = s.peer;
    if (!peer) throw new Error("Missing prepared peer server");
    script = toolThenEnd;
    // Role loss: this actor's only authority is a keyuser role for the department (no
    // invitation grant), so withdrawing the role is what revokes it.
    let assignment: string | undefined;
    let actor: InterviewDraftActor = s.actor;
    if (revocation === "role loss") {
      const [row] = await s.server.db
        .insert(roleAssignments)
        .values({ userId: s.owner.userId, role: "keyuser", department: "sales" })
        .returning({ id: roleAssignments.id });
      assignment = row?.id;
      actor = {
        ...s.actor,
        principal: livePrincipal(
          s.server.db,
          s.owner.userId,
          s.actor.loginSessionHash,
          async () => [],
          () => AGENT_START,
        ),
      };
    }
    const before = (await s.current()).content;
    const observed: InterviewAgentObservation["type"][] = [];
    const afterRevocation: string[] = [];
    let published: typeof before | undefined;
    let callsAtRevocation = -1;
    const revoke = async () => {
      if (revocation === "logout") {
        const response = await peer.app.inject({
          method: "POST",
          url: ROUTES.logout.path,
          headers: { cookie: s.owner.cookie },
        });
        expect(response.statusCode, response.body).toBe(204);
      } else if (revocation === "role loss") {
        const response = await peer.app.inject({
          method: "DELETE",
          url: `/api/v1/admin/role-assignments/${assignment}`,
          headers: { cookie: s.admin.cookie },
        });
        expect(response.statusCode, response.body).toBe(204);
      } else if (revocation === "invitation revocation") {
        const response = await peer.app.inject({
          method: "POST",
          url: `/api/v1/interviews/${s.id}/cancel`,
          headers: { cookie: s.admin.cookie },
        });
        expect(response.statusCode, response.body).toBe(200);
      } else {
        const response = await peer.app.inject({
          method: "PUT",
          url: ROUTES.aiSettings.path,
          headers: { cookie: s.admin.cookie },
          payload: { ...s.settings, enabled: false },
        });
        expect(response.statusCode, response.body).toBe(200);
      }
    };
    // The 500 ms poll is best effort; this test must not depend on it firing.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const outcome = await s.server.app.interviewAgent
      .turn({
        id: s.id,
        actor,
        writer: s.writer,
        revision: (await s.current()).revision,
        requestId: randomUUID(),
        locale: "en",
        text: "We take sales orders",
        observe: async (event) => {
          if (callsAtRevocation >= 0) {
            afterRevocation.push(event.type);
            return;
          }
          observed.push(event.type);
          if (event.type !== "tool" || event.phase !== "started") return;
          await revoke();
          // What the turn had published when the revocation committed.
          published = (await s.current()).content;
          callsAtRevocation = generated;
        },
        onText: () => {
          if (callsAtRevocation >= 0) afterRevocation.push("text");
        },
      })
      .then(
        (value): { kind: "resolved"; value: InterviewAgentResult } => ({
          kind: "resolved",
          value,
        }),
        (error: unknown) => ({
          kind: "rejected" as const,
          code: error instanceof ApiProblem ? error.code : "unexpected",
        }),
      );
    expect(observed).toEqual(["started", "tool"]);
    // The next observed event (the tool's completion or refusal) is never delivered.
    expect(afterRevocation).toEqual([]);
    if (outcome.kind === "resolved")
      expect(outcome.value).toMatchObject({ kind: "stopped", reason: "interrupted" });
    else expect(outcome.code).toBe("conflict");
    // Nothing is published after the revocation: the tool's role was not accepted, the content
    // stays as it was when the revocation committed, and no second provider call was made.
    expect(generated).toBe(callsAtRevocation);
    expect(generated).toBe(1);
    const after = (await s.current()).content;
    expect(after.operations).toEqual(before.operations);
    expect(after.operations).not.toContainEqual(ROLE);
    expect(after).toEqual(published);
    const [call] = await s.server.db.select().from(aiBudgetCalls);
    expect(call).toMatchObject({ state: "settled" });
  },
);
