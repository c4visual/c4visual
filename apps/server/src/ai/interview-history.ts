import { createHash } from "node:crypto";
import type {
  MessageCreateParamsStreaming,
  MessageParam,
  ToolResultBlockParam,
  ToolUseBlock,
} from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import type { BudgetJson } from "./budget-request.ts";

/** Engineering bounds; reaching one preserves the draft and requires a new explicit action. */
export const INTERVIEW_AGENT_LIMITS = {
  callsPerTurn: 8,
  toolsPerTurn: 16,
  participantTurns: 80,
  historyBytes: 2_000_000,
  records: 2_048,
  messages: 1_024,
  textBytes: 16_000,
} as const;

export type InterviewPromptPrefix = Pick<
  MessageCreateParamsStreaming,
  "system" | "tools" | "thinking" | "tool_choice"
>;
const Hash = z.string().regex(/^[a-f0-9]{64}$/);
const Prefix = z.strictObject({
  kind: z.literal("prefix"),
  version: z.literal(1),
  json: z.string().max(INTERVIEW_AGENT_LIMITS.historyBytes),
  hash: Hash,
});
const Message = z.strictObject({
  kind: z.literal("message"),
  json: z.string().max(INTERVIEW_AGENT_LIMITS.historyBytes),
  turnId: z.uuid(),
  callId: z.uuid().nullable(),
});
const Call = z.strictObject({
  kind: z.literal("call"),
  turnId: z.uuid(),
  ordinal: z
    .number()
    .int()
    .min(0)
    .max(INTERVIEW_AGENT_LIMITS.callsPerTurn - 1),
  id: z.uuid(),
  requestHash: Hash,
});
const Records = z
  .array(z.discriminatedUnion("kind", [Prefix, Message, Call]))
  .max(INTERVIEW_AGENT_LIMITS.records);
type HistoryRecord = z.infer<typeof Records>[number];
export interface InterviewHistory {
  readonly records: readonly BudgetJson[];
  readonly prefix: InterviewPromptPrefix;
  readonly messages: readonly MessageParam[];
  readonly calls: readonly z.infer<typeof Call>[];
  readonly pendingTools: readonly ToolUseBlock[];
  readonly pendingCall: { readonly turnId: string; readonly callId: string } | null;
  readonly participantTurns: number;
}
export class InterviewHistoryError extends Error {
  readonly reason: "invalid_history" | "context_limit";
  constructor(reason: "invalid_history" | "context_limit") {
    super(reason);
    this.reason = reason;
    this.name = "InterviewHistoryError";
  }
}
const invalid = (): never => {
  throw new InterviewHistoryError("invalid_history");
};
const hash = (json: string) => createHash("sha256").update(json).digest("hex");
function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return invalid();
  }
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function bounded(records: readonly BudgetJson[]): void {
  if (Buffer.byteLength(JSON.stringify(records), "utf8") > INTERVIEW_AGENT_LIMITS.historyBytes)
    throw new InterviewHistoryError("context_limit");
}
/** Native JSON is stored as a string: PostgreSQL jsonb must not reorder opaque provider blocks. */
export function startInterviewHistory(prefix: InterviewPromptPrefix): InterviewHistory {
  const json = JSON.stringify(prefix);
  return readInterviewHistory([{ kind: "prefix", version: 1, json, hash: hash(json) }]);
}
export function readInterviewHistory(records: readonly BudgetJson[]): InterviewHistory {
  bounded(records);
  const result = Records.safeParse(records);
  if (!result.success) return invalid();
  const first = result.data[0];
  if (first?.kind !== "prefix") return invalid();
  if (hash(first.json) !== first.hash) return invalid();
  const prefix = parse(first.json);
  if (
    !object(prefix) ||
    !Array.isArray(prefix.system) ||
    !Array.isArray(prefix.tools) ||
    !object(prefix.thinking) ||
    !object(prefix.tool_choice)
  )
    return invalid();
  const messages: MessageParam[] = [];
  const calls: z.infer<typeof Call>[] = [];
  const callIds = new Map<string, string>();
  const assistantCalls = new Set<string>();
  const ordinals = new Map<string, number>();
  const toolIds = new Set<string>();
  const participantTurns = new Set<string>();
  const pending = new Map<string, ToolUseBlock>();
  let pendingCall: { readonly turnId: string; readonly callId: string } | null = null;
  for (const record of result.data.slice(1)) {
    if (record.kind === "prefix") return invalid();
    if (record.kind === "call") {
      if (
        pending.size ||
        !participantTurns.has(record.turnId) ||
        callIds.has(record.id) ||
        record.ordinal !== (ordinals.get(record.turnId) ?? 0)
      )
        return invalid();
      callIds.set(record.id, record.turnId);
      ordinals.set(record.turnId, record.ordinal + 1);
      calls.push(record);
      continue;
    }
    const value = parse(record.json);
    if (!object(value) || !["user", "assistant"].includes(String(value.role))) return invalid();
    if (record.callId !== null && callIds.get(record.callId) !== record.turnId) return invalid();
    if (value.role === "assistant") {
      if (record.callId === null || assistantCalls.has(record.callId)) return invalid();
      assistantCalls.add(record.callId);
    }
    if (typeof value.content !== "string" && !Array.isArray(value.content)) return invalid();
    const blocks: unknown[] = Array.isArray(value.content) ? value.content : [];
    const results = new Set<string>();
    for (const block of blocks) {
      if (!object(block) || typeof block.type !== "string") return invalid();
      if (block.type === "tool_result") {
        if (
          value.role !== "user" ||
          typeof block.tool_use_id !== "string" ||
          !pending.has(block.tool_use_id) ||
          results.has(block.tool_use_id)
        )
          return invalid();
        results.add(block.tool_use_id);
      }
    }
    // A pending assistant use is followed by ALL its real results, before another participant turn.
    if (pending.size && (results.size !== pending.size || value.role !== "user")) return invalid();
    if (value.role === "user" && record.callId !== null && !results.size) return invalid();
    if (
      results.size &&
      (record.callId !== pendingCall?.callId || record.turnId !== pendingCall?.turnId)
    )
      return invalid();
    if (results.size) {
      pending.clear();
      pendingCall = null;
    }
    for (const block of blocks) {
      if (!object(block) || block.type !== "tool_use") continue;
      if (
        value.role !== "assistant" ||
        typeof block.id !== "string" ||
        block.id.length > 200 ||
        !block.id.length ||
        toolIds.has(block.id) ||
        typeof block.name !== "string" ||
        !object(block.input)
      )
        return invalid();
      toolIds.add(block.id);
      pending.set(block.id, block as unknown as ToolUseBlock);
      if (record.callId === null) return invalid();
      pendingCall = { turnId: record.turnId, callId: record.callId };
    }
    if (value.role === "user" && record.callId === null) {
      if (participantTurns.has(record.turnId)) return invalid();
      participantTurns.add(record.turnId);
    }
    messages.push(value as unknown as MessageParam);
  }
  if (
    messages.length > INTERVIEW_AGENT_LIMITS.messages ||
    participantTurns.size > INTERVIEW_AGENT_LIMITS.participantTurns
  )
    throw new InterviewHistoryError("context_limit");
  return {
    records: result.data,
    prefix: prefix as InterviewPromptPrefix,
    messages,
    calls,
    pendingTools: [...pending.values()],
    pendingCall,
    participantTurns: participantTurns.size,
  };
}
function append(history: InterviewHistory, record: HistoryRecord): InterviewHistory {
  return readInterviewHistory([...history.records, record]);
}
export function appendInterviewMessage(
  history: InterviewHistory,
  message: MessageParam,
  identity: { readonly turnId: string; readonly callId: string | null },
): InterviewHistory {
  return append(history, { kind: "message", json: JSON.stringify(message), ...identity });
}
/** Persist before counting/generation; a durable duplicate never authorizes another provider call. */
export function appendInterviewCall(
  history: InterviewHistory,
  call: Omit<z.infer<typeof Call>, "kind">,
): InterviewHistory {
  return append(history, { kind: "call", ...call });
}
/**
 * The history without the records of one turn: its participant message, its calls and what they
 * answered. A refused turn takes nothing into the conversation (ADR-0017: a refusal ends the turn
 * and leaves the interview resumable); kept, the refused content would be sent again with every
 * later answer and be refused again. Only the end of the history changes, so the cached prefix
 * and every earlier thinking block stay as they were.
 */
export function withoutInterviewTurn(history: InterviewHistory, turnId: string): InterviewHistory {
  return readInterviewHistory(
    history.records.filter((record) => (record as { turnId?: unknown }).turnId !== turnId),
  );
}
/** A crash may have committed a tool's architecture update without its result. Never replay it. */
export function interruptInterviewTools(
  history: InterviewHistory,
  identity: { readonly turnId: string; readonly callId: string },
): InterviewHistory {
  if (!history.pendingTools.length) return history;
  const content: ToolResultBlockParam[] = history.pendingTools.map((tool) => ({
    type: "tool_result",
    tool_use_id: tool.id,
    is_error: true,
    content: JSON.stringify({
      ok: false,
      error: {
        code: "interrupted",
        message:
          "The previous turn was interrupted. A draft update may already be present. Read the current draft before deciding what to change; this tool was not replayed.",
      },
    }),
  }));
  return appendInterviewMessage(history, { role: "user", content }, identity);
}
