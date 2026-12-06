import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { InterviewWriter } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterEach, expect } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { readPersonaFixture } from "../src/ai/eval/persona-fixture.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import type { InterviewDraftActor } from "../src/ai/interview-drafts.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { hashToken, resolveSession } from "../src/auth/sessions.ts";
import { aiSettings, interviewSessions, users } from "../src/db/schema.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { scriptedAnthropic, scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

/**
 * An Einkauf interview on the demo company (`examples/demo-company`) with a scripted provider:
 * the real turn, session store, draft planner and write gate on the company a live run uses.
 * Call at the top level of a test file; `start()` inside a test, or `start({ forFile: true })` in a
 * `beforeAll` (the repository copy then lasts until the file ends). `keep` narrows the company to
 * the files a test needs (a smaller compile per turn).
 */
export const DEMO_DEPARTMENT = "org:einkauf" as const;
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export function useDemoInterview(keep: (path: string) => boolean = () => true) {
  const seeded = useSeededRepository(
    async () => {
      const files = await readPersonaFixture(join(ROOT, "examples/demo-company"));
      return [
        {
          ref: "main",
          parent: null,
          files: Object.fromEntries([...files].filter(([path]) => keep(path))),
        },
      ];
    },
    { answerRepeats: true, followRefs: true },
  );
  const startServer = useTestServer({ warm: true, compiles: true });
  const providers: Awaited<ReturnType<typeof scriptedAnthropic>>[] = [];
  afterEach(async () => {
    for (const provider of providers.splice(0)) await provider.close();
  });
  return async function start(options: { readonly forFile?: boolean } = {}) {
    /** The responses of the next provider calls, in order; a text reply once it is empty. */
    const queue: unknown[][] = [];
    /** Every generation request body, in order. */
    const bodies: MessageCreateParamsStreaming[] = [];
    /** Every tool result the server sent, parsed, in order. */
    const results: unknown[] = [];
    const provider = await scriptedAnthropic((request, response) => {
      if (request.path.endsWith("count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ input_tokens: 100 }));
        return;
      }
      const body = request.body as MessageCreateParamsStreaming;
      bodies.push(body);
      const last = body.messages.at(-1);
      if (last?.role === "user" && Array.isArray(last.content))
        for (const block of last.content)
          if (block.type === "tool_result") results.push(JSON.parse(String(block.content)));
      sendAnthropicEvents(response, queue.shift() ?? scriptedEvents([]));
    });
    providers.push(provider);
    const repo = await seeded().copy({ forFile: options.forFile === true });
    const now = new Date("2026-11-17T07:30:00Z");
    const server = await startServer({
      config: {
        repoPath: repo.repoPath,
        compileWorkers: 1,
        ai: { apiKey: "fictional-local-test-only", defaultModel: "claude-opus-5-5" },
      },
      deps: {
        workspace: repo.workspace,
        now: () => now,
        interviewAnthropic: new InterviewAnthropic({
          apiKey: "fictional-local-test-only",
          fetch: provider.fetch,
        }),
      },
    });
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const owner = await sessionFor(server, []);
    await server.db.update(users).set({ lastLoginAt: now }).where(eq(users.id, owner.userId));
    const settings = { ...defaultAiSettings("claude-opus-5-5"), enabled: true };
    await server.db
      .insert(aiSettings)
      .values({ id: 1, settings })
      .onConflictDoUpdate({ target: aiSettings.id, set: { settings } });
    const invited = await server.app.inject({
      method: "POST",
      url: "/api/v1/interview-invitations",
      headers: { cookie: admin.cookie },
      payload: { userId: owner.userId, department: DEMO_DEPARTMENT },
    });
    expect(invited.statusCode, invited.body).toBe(201);
    const id = invited.json().invitation.id as string;
    const post = (suffix: string, payload: object) =>
      server.app.inject({
        method: "POST",
        url: `/api/v1/interviews/${id}/${suffix}`,
        headers: { cookie: owner.cookie },
        payload,
      });
    expect((await post("begin", { noticeVersion: "6" })).statusCode).toBe(200);
    const lease = await post("writer", { takeover: false });
    expect(lease.statusCode, lease.body).toBe(200);
    const writer = InterviewWriter.parse(lease.json().writer);
    const token = server.app.unsignCookie(owner.cookie.slice(owner.cookie.indexOf("=") + 1)).value;
    if (token === null) throw new Error("Missing fictional login token");
    const actor: InterviewDraftActor = {
      userId: owner.userId,
      loginSessionHash: hashToken(token),
      principal: async () => {
        const auth = await resolveSession(server.db, token, now);
        return auth === null
          ? null
          : principalFromAuth(
              { ...auth, grants: await invitationGrantSource(server.db, () => now)(owner.userId) },
              "interview",
            );
      },
    };
    const current = async () => {
      const [row] = await server.db
        .select()
        .from(interviewSessions)
        .where(eq(interviewSessions.interviewId, id));
      if (!row) throw new Error("Missing interview session");
      return row;
    };
    return {
      server,
      queue,
      bodies,
      results,
      current,
      /** One participant answer; the queue scripts the provider's calls of its turn. */
      turn: async (text: string) =>
        server.app.interviewAgent.turn({
          id,
          actor,
          writer,
          revision: (await current()).revision,
          requestId: randomUUID(),
          text,
          locale: "de",
        }),
    };
  };
}
