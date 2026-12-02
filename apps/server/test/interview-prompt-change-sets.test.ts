import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import type { InterviewDraftPreview } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { expect, test } from "vitest";
import { interviewUserMessage, sentInterviewContext } from "../src/ai/interview-prompt.ts";

// A step-sequence change set is read back onto the state the conversation holds, so the answer
// after it sends "unchanged" when nothing moved, not a second full copy (ADR-0017, 2026-11-17).
const department = "org:einkauf" as OrgKey;
const sequence = (process: string, label: string) => ({
  order: ["Start", `${process}_a`, `${process}_b`, `${process}_c`, "End"],
  lanes: { [`${process}_a`]: `Lane_${label}`, [`${process}_b`]: `Lane_${label}` },
});
const preview = (label: string) =>
  ({
    department,
    catalog: [],
    elements: [],
    stepSequences: {
      "process:a": sequence("a", label),
      "process:b": sequence("b", "x"),
      "process:c": sequence("c", "x"),
      "process:d": sequence("d", "x"),
    },
  }) as unknown as InterviewDraftPreview;

function send(history: MessageParam[], value: InterviewDraftPreview, text: string): unknown {
  const message = interviewUserMessage({
    department,
    locale: "de",
    text,
    preview: value,
    openPoints: [],
    stale: false,
    replanIssues: [],
    sent: sentInterviewContext(history),
  });
  history.push(message, { role: "assistant", content: "ok" });
  return (
    JSON.parse(message.content as string) as { currentDepartment: { stepSequences: unknown } }
  ).currentDepartment.stepSequences;
}

test("a step-sequence change set is applied to the held state, so the next answer reads unchanged", () => {
  const history: MessageParam[] = [];
  expect(Object.keys(send(history, preview("x"), "eins") as object)).toEqual([
    "process:a",
    "process:b",
    "process:c",
    "process:d",
  ]);
  const delta = send(history, preview("y"), "zwei") as { changed: object; removed: unknown };
  expect(Object.keys(delta).sort()).toEqual(["changed", "removed"]);
  expect(Object.keys(delta.changed)).toEqual(["process:a"]);
  expect(send(history, preview("y"), "drei")).toBe("unchanged");
  expect([...(sentInterviewContext(history).stepSequences?.keys() ?? [])]).toEqual([
    "process:a",
    "process:b",
    "process:c",
    "process:d",
  ]);
});

test("an empty full record stays a full copy", () => {
  const history: MessageParam[] = [];
  const empty = { ...preview("x"), stepSequences: {} } as InterviewDraftPreview;
  expect(send(history, empty, "eins")).toEqual({});
  expect(sentInterviewContext(history).stepSequences?.size).toBe(0);
  expect(send(history, empty, "zwei")).toBe("unchanged");
});
