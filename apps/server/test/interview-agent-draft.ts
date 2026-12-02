import { randomUUID } from "node:crypto";
import { createInterviewDraftTools, type InterviewToolResult } from "@c4visual/mcp";
import type { InterviewOperation } from "@c4visual/model";
import type {
  InterviewDraftActor,
  InterviewDraftService,
  InterviewTurnCursor,
} from "../src/ai/interview-drafts.ts";
import type { SessionWriter } from "../src/ai/session-store.ts";

/**
 * Drafts operations the way the interview agent does: one durable turn and one draft-tool call
 * per operation (`write_department_text` for free text, `draft_operation` otherwise). A
 * participant's manual correction carries neither free text nor more than 50 operations,
 * so tests seed the trusted interview vocabulary through this channel.
 */
export async function draftThroughAgent(
  s: {
    readonly drafts: InterviewDraftService;
    readonly id: string;
    readonly owner: { readonly userId: string };
    readonly writer: SessionWriter;
    readonly actor: InterviewDraftActor;
  },
  operations: readonly InterviewOperation[],
  revision: number,
): Promise<InterviewToolResult[]> {
  const sessions = s.drafts.options.sessions;
  const claim = await sessions.claimTurn(s.id, s.owner.userId, s.writer, {
    requestId: randomUUID(),
    inputHash: "a".repeat(64),
    revision,
  });
  if (!claim.fence) throw new Error("Missing fictional interview turn");
  const cursor: InterviewTurnCursor = { fence: claim.fence };
  const results: InterviewToolResult[] = [];
  let status: "complete" | "failed" = "failed";
  try {
    const host = await s.drafts.bindTurn({ cursor, actor: s.actor, locale: "en" });
    const tools = createInterviewDraftTools(host);
    for (const operation of operations) {
      const name =
        operation.op === "writeDepartmentText" ? "write_department_text" : "draft_operation";
      const tool = tools.find((candidate) => candidate.name === name);
      if (!tool) throw new Error(`Missing interview tool ${name}`);
      results.push(await tool.run({ operation }));
    }
    status = "complete";
  } finally {
    await sessions.finishTurn(cursor.fence, status);
  }
  return results;
}
