import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { personaModelCalls } from "../src/ai/eval/persona-calls.ts";
import {
  appendInterviewCall,
  appendInterviewMessage,
  type InterviewHistory,
  interruptInterviewTools,
  startInterviewHistory,
} from "../src/ai/interview-history.ts";

const ANSWER = "PARTICIPANT_ANSWER_CANARY: we are four clerks",
  ASSISTANT = "ASSISTANT_TEXT_CANARY",
  INPUT = "TOOL_INPUT_CANARY",
  DATA = "TOOL_DATA_CANARY",
  FREE = "FREE_TEXT_REASON_CANARY",
  HASH = "0".repeat(64);

function history(): InterviewHistory {
  const one = randomUUID(),
    two = randomUUID(),
    calls = [randomUUID(), randomUUID(), randomUUID(), randomUUID()] as const;
  let h = startInterviewHistory({
    system: [{ type: "text", text: "system" }],
    tools: [],
    thinking: { type: "disabled" },
    tool_choice: { type: "auto" },
  });
  const call = (turnId: string, ordinal: number, id: string) => {
    h = appendInterviewCall(h, { turnId, ordinal, id, requestHash: HASH });
  };
  const say = (
    role: "user" | "assistant",
    content: unknown,
    turnId: string,
    callId: string | null,
  ) => {
    h = appendInterviewMessage(h, { role, content } as never, { turnId, callId });
  };
  const result = (id: string, value: object) => ({
    type: "tool_result",
    tool_use_id: id,
    content: JSON.stringify(value),
    ...("ok" in value && value.ok === false ? { is_error: true } : {}),
  });
  const use = (id: string, name: string) => ({
    type: "tool_use",
    id,
    name,
    input: { operation: { name: INPUT } },
  });
  // Turn 1: two refused uses and an unknown tool, then a corrected accepted one, then the answer.
  say("user", ANSWER, one, null);
  call(one, 0, calls[0]);
  say(
    "assistant",
    [
      { type: "text", text: ASSISTANT },
      use("t1", "draft_operation"),
      use("t2", "draft_process"),
      use("t3", `invented_${INPUT}`),
    ],
    one,
    calls[0],
  );
  say(
    "user",
    [
      result("t1", {
        ok: false,
        error: {
          code: "planner_refused",
          issues: [{ field: "operation.id", reason: "id_taken", allowedValues: ["clerk_2"] }],
        },
      }),
      result("t2", {
        ok: false,
        error: {
          code: "compile_errors",
          issues: [
            { field: "interview", reason: `Correct new compiler errors ${FREE}` },
            { field: "departments/sales/sales.c4v", reason: "C4V-REF-001" },
          ],
        },
      }),
      result("t3", {
        ok: false,
        error: { code: "invalid_input", issues: [{ field: `tool ${INPUT}`, reason: FREE }] },
      }),
    ],
    one,
    calls[0],
  );
  call(one, 1, calls[1]);
  say("assistant", [use("t4", "draft_operation")], one, calls[1]);
  say("user", [result("t4", { ok: true, data: { accepted: true, note: DATA } })], one, calls[1]);
  call(one, 2, calls[2]);
  say("assistant", [{ type: "text", text: ASSISTANT }], one, calls[2]);
  // Turn 2: a use whose turn was interrupted, then a call that never answered.
  say("user", ANSWER, two, null);
  call(two, 0, calls[3]);
  say("assistant", [use("t5", "get_file")], two, calls[3]);
  h = interruptInterviewTools(h, { turnId: two, callId: calls[3] });
  call(two, 1, randomUUID());
  return h;
}

test("model calls keep tool names and stable refusal codes per call, never text or input", () => {
  const h = history();
  const calls = personaModelCalls(h.records);
  expect(calls).toEqual([
    {
      turn: 1,
      ordinal: 0,
      answered: true,
      tools: [
        {
          tool: "draft_operation",
          outcome: "refused",
          code: "planner_refused",
          reasons: ["id_taken"],
          fields: ["operation.id"],
        },
        {
          tool: "draft_process",
          outcome: "refused",
          code: "compile_errors",
          reasons: ["C4V-REF-001"],
          fields: ["interview", "departments/sales/sales.c4v"],
        },
        { tool: "unknown", outcome: "refused", code: "invalid_input", reasons: [], fields: [] },
      ],
    },
    {
      turn: 1,
      ordinal: 1,
      answered: true,
      tools: [{ tool: "draft_operation", outcome: "accepted" }],
    },
    { turn: 1, ordinal: 2, answered: true, tools: [] },
    {
      turn: 2,
      ordinal: 0,
      answered: true,
      tools: [
        { tool: "get_file", outcome: "refused", code: "interrupted", reasons: [], fields: [] },
      ],
    },
    { turn: 2, ordinal: 1, answered: false, tools: [] },
  ]);
  const saved = JSON.stringify(calls);
  for (const canary of [ANSWER, ASSISTANT, INPUT, DATA, FREE, "clerk_2"])
    expect(saved).not.toContain(canary);
});

test("a history without calls has no model calls; an invalid one throws", () => {
  const h = startInterviewHistory({
    system: [],
    tools: [],
    thinking: { type: "disabled" },
    tool_choice: { type: "auto" },
  });
  expect(personaModelCalls(h.records)).toEqual([]);
  expect(() => personaModelCalls([])).toThrow();
});
