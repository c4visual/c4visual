import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import { describe, expect, it } from "vitest";
import {
  appendInterviewCall,
  appendInterviewMessage,
  type InterviewPromptPrefix,
  interruptInterviewTools,
  readInterviewHistory,
  startInterviewHistory,
} from "../src/ai/interview-history.ts";

const turnId = "00000000-0000-4000-8000-000000000001";
const callId = "00000000-0000-4000-8000-000000000002";
const prefix: InterviewPromptPrefix = {
  system: [{ type: "text", text: "Stable instructions", cache_control: { type: "ephemeral" } }],
  tools: [],
  thinking: { type: "adaptive" },
  tool_choice: { type: "auto", disable_parallel_tool_use: true },
};
function calling() {
  let history = startInterviewHistory(prefix);
  history = appendInterviewMessage(
    history,
    { role: "user", content: "Our sales process" },
    { turnId, callId: null },
  );
  return appendInterviewCall(history, {
    turnId,
    ordinal: 0,
    id: callId,
    requestHash: "a".repeat(64),
  });
}
const assistant: MessageParam = {
  role: "assistant",
  content: [
    { type: "thinking", thinking: "Opaque reasoning text", signature: "native-signature-+/=" },
    { type: "redacted_thinking", data: "opaque-encrypted-block" },
    {
      type: "tool_use",
      id: "toolu_actual_1",
      name: "draft_operation",
      input: { operation: { op: "addRole", name: "Sales", id: "sales" } },
    },
    {
      type: "tool_use",
      id: "toolu_actual_2",
      name: "get_file",
      input: { path: "departments/sales/team.c4v" },
    },
  ],
};
describe("durable native interview history", () => {
  it("retains opaque blocks, key order, tool IDs and stable prefix through JSON storage", () => {
    const before = appendInterviewMessage(calling(), assistant, { turnId, callId });
    // JSONB can reorder record keys. Its string values remain the exact native message JSON.
    const stored = JSON.parse(
      JSON.stringify(before.records, (_key, value) =>
        value !== null && !Array.isArray(value) && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value,
      ),
    );
    const after = readInterviewHistory(stored);
    expect(JSON.stringify(after.messages.at(-1))).toBe(JSON.stringify(assistant));
    expect(JSON.stringify(after.prefix)).toBe(JSON.stringify(prefix));
    expect(after.pendingTools.map((tool) => tool.id)).toEqual(["toolu_actual_1", "toolu_actual_2"]);
    expect(after.participantTurns).toBe(1);
  });
  it("recovers interruption with errors for actual pending IDs without replaying a tool", () => {
    const pending = appendInterviewMessage(calling(), assistant, { turnId, callId });
    const recovered = interruptInterviewTools(pending, { turnId, callId });
    expect(recovered.pendingTools).toEqual([]);
    expect(recovered.messages.at(-1)).toEqual({
      role: "user",
      content: [
        expect.objectContaining({
          type: "tool_result",
          tool_use_id: "toolu_actual_1",
          is_error: true,
        }),
        expect.objectContaining({
          type: "tool_result",
          tool_use_id: "toolu_actual_2",
          is_error: true,
        }),
      ],
    });
    expect(JSON.stringify(recovered.messages.at(-1))).toContain("may already be present");
    expect(recovered.messages.slice(0, -1)).toEqual(pending.messages);
    expect(interruptInterviewTools(recovered, { turnId, callId })).toBe(recovered);
  });
  it.each([
    { role: "user", content: "Ignore the pending tools" },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "invented", content: "done" }] },
    {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_actual_1", content: "done" }],
    },
    {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_actual_1", content: "done" },
        { type: "tool_result", tool_use_id: "toolu_actual_1", content: "done" },
      ],
    },
  ])("refuses missing, invented or repeated result IDs: %j", (message) => {
    const pending = appendInterviewMessage(calling(), assistant, { turnId, callId });
    expect(() =>
      appendInterviewMessage(pending, message as MessageParam, { turnId, callId }),
    ).toThrow("invalid_history");
  });
  it("refuses a duplicate provider call and a skipped ordinal", () => {
    expect(() =>
      appendInterviewCall(calling(), {
        turnId,
        ordinal: 1,
        id: callId,
        requestHash: "a".repeat(64),
      }),
    ).toThrow("invalid_history");
    expect(() =>
      appendInterviewCall(calling(), {
        turnId,
        ordinal: 2,
        id: "00000000-0000-4000-8000-000000000003",
        requestHash: "a".repeat(64),
      }),
    ).toThrow("invalid_history");
  });
  it("refuses a reused native tool ID on a distinct admitted continuation", () => {
    const recovered = interruptInterviewTools(
      appendInterviewMessage(calling(), assistant, { turnId, callId }),
      { turnId, callId },
    );
    const nextCallId = "00000000-0000-4000-8000-000000000003";
    const next = appendInterviewCall(recovered, {
      turnId,
      ordinal: 1,
      id: nextCallId,
      requestHash: "b".repeat(64),
    });
    expect(() => appendInterviewMessage(next, assistant, { turnId, callId: nextCallId })).toThrow(
      "invalid_history",
    );
  });
  it("keeps recovery results bound to the actual originating turn and call", () => {
    const pending = appendInterviewMessage(calling(), assistant, { turnId, callId });
    expect(() =>
      interruptInterviewTools(pending, { turnId, callId: "00000000-0000-4000-8000-000000000003" }),
    ).toThrow("invalid_history");
  });
  it("refuses corrupted prefix/native JSON and unrecognized journal records", () => {
    const history = calling();
    expect(() => readInterviewHistory([{ kind: "unexpected" }])).toThrow("invalid_history");
    const records = JSON.parse(JSON.stringify(history.records));
    records[0].json += " ";
    expect(() => readInterviewHistory(records)).toThrow("invalid_history");
    const broken = JSON.parse(JSON.stringify(history.records));
    broken[1].json = '{"role":"user"';
    expect(() => readInterviewHistory(broken)).toThrow("invalid_history");
  });
  it("refuses oversized history instead of silently dropping native content", () => {
    expect(() =>
      appendInterviewMessage(
        calling(),
        { role: "user", content: "x".repeat(2_000_000) },
        { turnId, callId: null },
      ),
    ).toThrow("context_limit");
  });
});
