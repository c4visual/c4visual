import type * as Bpmn from "@c4visual/bpmn";
import type * as Dsl from "@c4visual/dsl";
import { type AppliedOperations, applyOperations } from "@c4visual/engine";
import type * as Model from "@c4visual/model";
import type { EditOperation } from "@c4visual/model";
import { beforeAll, expect, test, vi } from "vitest";
import { fileSet } from "./helpers";

// The planner hints are lazy: only a planner that reads `stepOrder` (`linkStep`, when it
// creates a step) has the partial models built and merged and the BPMN step order read. The other
// operations of a batch (the 500 of an import) plan without that work. `planOperation`,
// `buildPartialModel`, `merge` and `stepOrder` are wrapped to record which of them run while an
// operation is planned; they still do the real work. One batch, before the tests.

const recorded = vi.hoisted(() => ({
  /** The index of the operation being planned, or -1 outside `planOperation`. */
  planning: -1,
  /** Per operation index, the wrapped functions it called while planned, in call order. */
  calls: [] as string[][],
  /** The hints each operation got, as passed. */
  hints: [] as Dsl.PlanHints[],
}));

function count(name: string): void {
  if (recorded.planning >= 0) recorded.calls[recorded.planning]?.push(name);
}

vi.mock("@c4visual/dsl", async (importOriginal) => {
  const actual = await importOriginal<typeof Dsl>();
  return {
    ...actual,
    buildPartialModel: (...args: Parameters<typeof actual.buildPartialModel>) => {
      count("buildPartialModel");
      return actual.buildPartialModel(...args);
    },
    planOperation: (...args: Parameters<typeof actual.planOperation>) => {
      recorded.planning = recorded.calls.length;
      recorded.calls.push([]);
      recorded.hints.push(args[2] ?? {});
      try {
        return actual.planOperation(...args);
      } finally {
        recorded.planning = -1;
      }
    },
  };
});

vi.mock("@c4visual/model", async (importOriginal) => {
  const actual = await importOriginal<typeof Model>();
  return {
    ...actual,
    merge: (...args: Parameters<typeof actual.merge>) => {
      count("merge");
      return actual.merge(...args);
    },
  };
});

vi.mock("@c4visual/bpmn", async (importOriginal) => {
  const actual = await importOriginal<typeof Bpmn>();
  return {
    ...actual,
    stepOrder: (...args: Parameters<typeof actual.stepOrder>) => {
      count("stepOrder");
      return actual.stepOrder(...args);
    },
  };
});

const DSL = "departments/sales/sales.c4v";
const BPMN = "departments/sales/processes/draft.bpmn";
const XML = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  id="Definitions" targetNamespace="urn:test">
  <bpmn:process id="Process">
    <bpmn:startEvent id="Start" />
    <bpmn:task id="Task_First" name="Erfassen" />
    <bpmn:task id="Task_Middle" name="Prüfen" />
    <bpmn:task id="Task_Last" name="Abschließen" />
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_First" />
    <bpmn:sequenceFlow id="F2" sourceRef="Task_First" targetRef="Task_Middle" />
    <bpmn:sequenceFlow id="F3" sourceRef="Task_Middle" targetRef="Task_Last" />
    <bpmn:sequenceFlow id="F4" sourceRef="Task_Last" targetRef="End" />
  </bpmn:process>
</bpmn:definitions>`;
const files = fileSet({
  "catalog/org.c4v": 'company example "Example" {}',
  [DSL]: [
    'department sales "Sales" {',
    '  process draft "Draft" {',
    '    bpmn "processes/draft.bpmn"',
    '    step Task_First "Erfassen" { manual }',
    '    step Task_Last "Abschließen" { manual }',
    "  }",
    "}",
    "",
  ].join("\n"),
  [BPMN]: XML,
});
const describe = (description: string): EditOperation => ({
  op: "setDescription",
  element: "process:draft",
  description,
});
const operations: readonly EditOperation[] = [
  describe("Erste"),
  // Links a step the process has: no new step, so no step order is read.
  { op: "linkStep", process: "process:draft", step: "Task_First", manual: false },
  // Creates the missing middle step: the one operation that reads the step order.
  { op: "linkStep", process: "process:draft", step: "Task_Middle", manual: true },
  describe("Zweite"),
];

let result: AppliedOperations;
beforeAll(async () => {
  // The findings delta is not under test: an empty "before" spares the compile of the input.
  const applied = await applyOperations(files, operations, { base: { diagnostics: [] } });
  if (!applied.ok) throw new Error(JSON.stringify(applied));
  result = applied;
});

test("only an operation that reads the step order builds, merges and reads BPMN", () => {
  expect(recorded.calls).toHaveLength(4);
  expect(recorded.calls[0]).toEqual([]);
  expect(recorded.calls[1]).toEqual([]);
  expect(recorded.calls[2]).toContain("merge");
  expect(recorded.calls[2]).toContain("stepOrder");
  expect(recorded.calls[3]).toEqual([]);
});

test("the step created from the hint lands in BPMN order", () => {
  const text = result.files.get(DSL) ?? "";
  expect([...text.matchAll(/^[ \t]*step (\w+)/gm)].map((match) => match[1])).toEqual([
    "Task_First",
    "Task_Middle",
    "Task_Last",
  ]);
});

test("hints not read during the batch are not computed after it", () => {
  expect(recorded.hints[2]?.stepOrder).toEqual({
    "process:draft": ["Start", "Task_First", "Task_Middle", "Task_Last", "End"],
  });
  expect(() => recorded.hints[0]?.stepOrder).toThrow(/after their workspace was relinked/);
});
