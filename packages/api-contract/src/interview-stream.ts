import { z } from "zod";
import { InterviewWriter } from "./interview-sessions";

/** Engineering bounds, not token budgets. No provider/native content enters this protocol. */
export const INTERVIEW_STREAM_LIMITS = {
  answerBytes: 16_000,
  textBytes: 4_096,
  frameBytes: 8_192,
  connectionBytes: 4_000_000,
  events: 16_384,
} as const;
function textBytes(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const point = char.codePointAt(0) ?? 0;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}
const boundedText = (maximum: number) =>
  z
    .string()
    .min(1)
    .max(maximum)
    .refine((text) => text.isWellFormed() && textBytes(text) <= maximum);
export const InterviewTurnRequest = z
  .strictObject({
    writer: InterviewWriter,
    revision: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
    requestId: z.uuid(),
    locale: z.enum(["de", "en"]),
    /**
     * The participant's answer; absent only with `opening`. No NUL character: the answer is
     * stored in a PostgreSQL `jsonb` column, which holds none.
     */
    text: boundedText(INTERVIEW_STREAM_LIMITS.answerBytes)
      .refine((text) => !!text.trim())
      .refine((text) => !text.includes("\u0000"), "must not contain a NUL character")
      .optional(),
    /**
     * The assistant's opening reply after "Interview beginnen": greeting, what the department
     * excerpt holds and the first question. Only while the conversation is empty.
     */
    opening: z.literal(true).optional(),
  })
  .refine((value) => (value.text === undefined) === (value.opening === true), {
    message: "Send either an answer or the opening",
  });
export type InterviewTurnRequest = z.infer<typeof InterviewTurnRequest>;
export const INTERVIEW_TURN_STOP_REASONS = [
  "api_key_missing",
  "invalid_request",
  "timeout",
  "aborted",
  "provider_error",
  "incomplete_response",
  "invalid_response",
  "invalid_tool_input",
  "refusal",
  "max_tokens",
  "unsupported_stop",
  "text_delivery_failed",
  "ai_disabled",
  "budget_exhausted",
  "count_failed",
  "policy_changed",
  "accounting_unavailable",
  "usage_unknown",
  "interrupted",
  "turn_limit",
  "context_limit",
  "invalid_history",
  "request_in_progress",
  "request_not_completed",
  "draft_unavailable",
  "draft_queue_timeout",
  // The provider failure classes of a generation call (`AI_PROVIDER_FAILURES`; `timeout`
  // is above). A failed token count stays `count_failed`. Never a provider message.
  "key_refused",
  "model_unavailable",
  "request_rejected",
  "rate_limited",
  "provider_unavailable",
  "network",
] as const;
export const InterviewTurnStop = z.enum(INTERVIEW_TURN_STOP_REASONS);
export type InterviewTurnStop = z.infer<typeof InterviewTurnStop>;
export const INTERVIEW_STREAM_TOOLS = [
  "search_elements",
  "list_files",
  "get_file",
  "draft_operation",
  "write_department_text",
  "draft_process",
  "draw_process_diagram",
  "draft_operations",
  "note_open_point",
  "resolve_open_point",
  "rename_process",
  "link_document",
  "unknown",
] as const;
export const InterviewStreamTool = z.enum(INTERVIEW_STREAM_TOOLS);
export type InterviewStreamTool = z.infer<typeof InterviewStreamTool>;
const Identity = {
  interviewId: z.uuid(),
  requestId: z.uuid(),
  turnId: z.uuid(),
  revision: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  sequence: z.int().min(0).max(INTERVIEW_STREAM_LIMITS.events),
};
/** Per-event data schema. Connection-local sequence is not a durable replay cursor. */
export const InterviewStreamEvent = z.discriminatedUnion("type", [
  z.strictObject({ ...Identity, type: z.literal("started") }),
  z.strictObject({
    ...Identity,
    type: z.literal("text"),
    text: boundedText(INTERVIEW_STREAM_LIMITS.textBytes),
  }),
  z.strictObject({
    ...Identity,
    type: z.literal("tool"),
    tool: InterviewStreamTool,
    phase: z.enum(["started", "completed", "refused"]),
  }),
  // Fetch the existing authorized draft GET for the actual preview; never put raw XML in SSE.
  z.strictObject({
    ...Identity,
    type: z.literal("draft"),
    stale: z.boolean(),
    previewAvailable: z.boolean(),
  }),
  z
    .strictObject({
      ...Identity,
      type: z.literal("complete"),
      outcome: z.enum(["complete", "duplicate", "stopped"]),
      turnRevision: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
      // A duplicate can name an in-progress or incomplete request, a stop before publication
      // (draft_unavailable or draft_queue_timeout), or a refusal that removed the answer.
      reason: InterviewTurnStop.optional(),
      budgetScope: z.enum(["interview", "month"]).optional(),
    })
    .refine((event) => event.budgetScope === undefined || event.reason === "budget_exhausted"),
  z.strictObject({
    ...Identity,
    turnId: z.uuid().nullable(),
    type: z.literal("error"),
    reason: z.enum([
      "interrupted",
      "unavailable",
      "invalid_request",
      "request_changed",
      "revision_changed",
      "turn_running",
      "not_ready",
      "writer_lost",
    ]),
  }),
]);
export type InterviewStreamEvent = z.infer<typeof InterviewStreamEvent>;
