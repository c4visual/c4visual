import { beforeAll, expect, test, vi } from "vitest";
import { useDemoInterview } from "./interview-demo-fixture.ts";
import { scriptedEvents } from "./scripted-anthropic.ts";

// A batch starts from the plan of the tool's context and checks a step on a drawn process
// without first planning the steps before it on other processes, so an answer that links two
// steps plans the company once; a step after an operation on the same process still sees that
// operation.
// Einkauf alone, with its one drawn diagram, and no physical sources: a few small compiles.
const start = useDemoInterview(
  (path) =>
    (!path.startsWith("departments/") || path.startsWith("departments/einkauf/")) &&
    !path.startsWith("catalog/schemas/") &&
    (!path.endsWith(".bpmn") || path.startsWith("departments/einkauf/")),
);
const DRAWN = "process:beschaffung_komponenten";
const performer = "role:einkauf.einkaeufer";
const ACROSS = [
  { op: "linkStep", process: "process:p2p", step: "bestellen", performer },
  { op: "linkStep", process: "process:sonderbedarf", step: "erfassen", performer },
  { op: "linkStep", process: DRAWN, step: "Task_Bestellen", performer },
];

let s: Awaited<ReturnType<typeof start>>;
type Answer = { plans: number; result: unknown[]; operations: unknown[] };
let across: Answer;
let same: Answer;

/** One answer whose single provider call sends `operations`: the plans it took, the tool's result
 * and the session's operations after it. */
async function answer(operations: readonly object[]): Promise<Answer> {
  const plan = vi.spyOn(s.server.app.interviewDrafts.planner, "plan");
  try {
    s.queue.push(scriptedEvents([{ name: "draft_operations", input: { operations } }]));
    const before = s.results.length;
    expect((await s.turn("Bei uns bestellen die Einkäufer.")).kind).toBe("complete");
    return {
      plans: plan.mock.calls.length,
      result: s.results.slice(before),
      operations: [...(await s.current()).content.operations],
    };
  } finally {
    plan.mockRestore();
  }
}

// The server lives for one test, so the answers run in hooks of their own, each with its own
// timeout, and the tests read what they recorded: the boot, then each answer.
beforeAll(async () => {
  s = await start({ forFile: true });
});
beforeAll(async () => {
  across = await answer(ACROSS);
});
beforeAll(async () => {
  same = await answer([
    { op: "linkStep", process: DRAWN, step: "Task_Senden", performer },
    { op: "linkStep", process: DRAWN, step: "Task_Gibt_es_nicht" },
  ]);
});

test("steps across processes, a drawn one last, plan once after the tool's context", () => {
  expect(across.result).toEqual([{ ok: true, data: { accepted: true, operations: 3 } }]);
  // The first answer's preview, the tool's context, then the batch: no plan of the context again
  // and none before each of the other two steps comes between the last two.
  expect(across.plans).toBe(3);
  expect(across.operations).toEqual(ACROSS);
});

test("a step after an operation on the same drawn process is checked after that operation", () => {
  expect(same.result).toMatchObject([
    {
      ok: false,
      error: {
        code: "planner_refused",
        issues: [
          {
            field: "operations.1.step",
            reason: expect.stringContaining("drawn before the interview"),
          },
        ],
      },
    },
  ]);
  // The tool's context, then the first step before the second one's check; nothing is kept.
  expect(same.plans).toBe(2);
  expect(same.operations).toEqual(ACROSS);
});
