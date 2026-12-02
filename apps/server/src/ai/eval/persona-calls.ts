import { INTERVIEW_DRAFT_TOOL_NAMES, type InterviewDraftToolName } from "@c4visual/mcp";
import type { BudgetJson } from "../budget-request.ts";
import { readInterviewHistory } from "../interview-history.ts";

/** One tool use of a model call: its advertised name and, when refused, the stable codes only. */
export interface PersonaToolUse {
  readonly tool: InterviewDraftToolName | "unknown";
  /**
   * `no_result`: the history holds no result for the use (the turn stopped before one was stored).
   * A use closed by `interruptInterviewTools` after a crash is `refused` with code `interrupted`.
   */
  readonly outcome: "accepted" | "refused" | "no_result";
  /** The refusal's `error.code`; `unrecognized` when it is not a stable code. */
  readonly code?: string;
  /** Issue reasons that are stable codes (planner reasons, `C4V-…` diagnostics); no free text. */
  readonly reasons?: readonly string[];
  /** Issue fields that are plain field paths (`operation.id`, an own file path). */
  readonly fields?: readonly string[];
}
/** One model call of the run: which tools it called and which of them were refused. */
export interface PersonaModelCall {
  /** 1-based participant turn. */
  readonly turn: number;
  /** The call's ordinal inside its turn. */
  readonly ordinal: number;
  /** Whether the history holds the call's response; a stopped call has none. */
  readonly answered: boolean;
  readonly tools: readonly PersonaToolUse[];
}
const TOOLS: ReadonlySet<string> = new Set(INTERVIEW_DRAFT_TOOL_NAMES);
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
const REASON = /^(?:[a-z][a-z0-9_]{0,63}|C4V-[A-Z]+-[0-9]{3})$/;
const FIELD = /^[A-Za-z0-9_./-]{1,256}$/;
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const parse = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};
const unique = (values: readonly string[]) => [...new Set(values)];

/** Only the stable parts of a tool result: never its data, free-text reasons or the tool input. */
function outcome(content: unknown): Omit<PersonaToolUse, "tool"> {
  const text =
    typeof content === "string"
      ? content
      : list(content)
          .map((block) => (object(block) && typeof block.text === "string" ? block.text : ""))
          .join("");
  const result = parse(text);
  if (object(result) && result.ok === true) return { outcome: "accepted" };
  const error = object(result) && object(result.error) ? result.error : {};
  const issues = list(error.issues).filter(object);
  return {
    outcome: "refused",
    code: typeof error.code === "string" && CODE.test(error.code) ? error.code : "unrecognized",
    reasons: unique(
      issues.flatMap((i) =>
        typeof i.reason === "string" && REASON.test(i.reason) ? [i.reason] : [],
      ),
    ),
    fields: unique(
      issues.flatMap((i) => (typeof i.field === "string" && FIELD.test(i.field) ? [i.field] : [])),
    ),
  };
}

/**
 * The model calls of a durable interview history, in order: tool names and refusal codes only.
 * No participant or assistant text, tool input, tool data, thinking or provider block is copied.
 */
export function personaModelCalls(records: readonly BudgetJson[]): PersonaModelCall[] {
  const history = readInterviewHistory(records);
  const turns = new Map<string, number>(),
    uses = new Map<string, { readonly tool: PersonaToolUse["tool"]; readonly id: string }[]>(),
    answered = new Set<string>(),
    results = new Map<string, Omit<PersonaToolUse, "tool">>();
  for (const record of history.records) {
    if (!object(record) || record.kind !== "message" || typeof record.json !== "string") continue;
    const message = parse(record.json);
    if (!object(message)) continue;
    const turnId = String(record.turnId),
      callId = typeof record.callId === "string" ? record.callId : null;
    if (message.role === "user" && callId === null && !turns.has(turnId))
      turns.set(turnId, turns.size + 1);
    if (callId === null) continue;
    if (message.role === "assistant") answered.add(callId);
    for (const block of list(message.content)) {
      if (!object(block)) continue;
      if (message.role === "assistant" && block.type === "tool_use") {
        const name = String(block.name),
          tool = TOOLS.has(name) ? (name as InterviewDraftToolName) : "unknown";
        uses.set(callId, [...(uses.get(callId) ?? []), { tool, id: String(block.id) }]);
      }
      if (message.role === "user" && block.type === "tool_result")
        results.set(String(block.tool_use_id), outcome(block.content));
    }
  }
  return history.calls.map((call) => ({
    turn: turns.get(call.turnId) ?? 0,
    ordinal: call.ordinal,
    answered: answered.has(call.id),
    tools: (uses.get(call.id) ?? []).map(({ tool, id }) => ({
      tool,
      ...(results.get(id) ?? { outcome: "no_result" as const }),
    })),
  }));
}
