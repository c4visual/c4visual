import type { EditOperation, FileSet } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { type ApplyOptions, applyOperations } from "../src";
import { fileSet } from "./helpers";

// A step gets the place its drawing gives it, from the drawing the process has at that moment of the list (#882): one that an
// operation before has deleted counts as one that was never there. What comes with the list (`extraChanges`) counts from the
// start: the file is written at the end, but the steps are linked on it.

const SALES = "departments/sales/sales.c4v";
const DRAWING = "departments/sales/processes/old.bpmn";
const NEVER_THERE = "departments/sales/processes/never.bpmn";

/** A drawing with the tasks in this order. */
const drawing = (
  ...tasks: string[]
) => `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:process id="P">
    <bpmn:startEvent id="Start" />
    ${tasks.map((id) => `<bpmn:task id="${id}" name="${id}" />`).join("\n    ")}
    ${["Start", ...tasks]
      .slice(0, -1)
      .map((id, i) => `<bpmn:sequenceFlow id="F${i}" sourceRef="${id}" targetRef="${tasks[i]}" />`)
      .join("\n    ")}
  </bpmn:process>
</bpmn:definitions>`;

const files: FileSet = fileSet({
  "catalog/org.c4v": 'company muster "Muster" {}\n',
  [SALES]:
    'department sales "Sales" {\n  process old "Old" {\n    bpmn "processes/old.bpmn"\n  }\n  process other "Other" {\n  }\n}\n',
  [DRAWING]: drawing("Task_Z", "Task_M", "Task_A"),
});

const remove: EditOperation = { op: "removeProcess", process: "process:old" };
const pointAt = (bpmn: string): EditOperation => ({
  op: "setProcessBpmn",
  process: "process:other",
  bpmn,
});
/** Linked against the order of the drawing. */
const link: readonly EditOperation[] = ["Task_A", "Task_Z", "Task_M"].map((step) => ({
  op: "linkStep",
  process: "process:other",
  step,
  manual: true,
}));

/** The steps of `other` in the text after the list, and whether the drawing is still there. */
async function stepsAfter(operations: readonly EditOperation[], options: ApplyOptions = {}) {
  const result = await applyOperations(files, operations, {
    base: { diagnostics: [] },
    ...options,
  });
  if (!result.ok) throw new Error(JSON.stringify(result));
  const text = result.files.get(SALES) ?? "";
  const other = text.slice(text.indexOf("process other"));
  return {
    steps: [...other.matchAll(/^\s*step (\w+)/gm)].map(([, id]) => id),
    deleted: result.deleted,
  };
}

const DRAWN = ["Task_Z", "Task_M", "Task_A"];
const LINKED = ["Task_A", "Task_Z", "Task_M"];

describe("steps linked in the same list as a removed drawing", () => {
  test("have the places they get without any drawing", async () => {
    expect(await stepsAfter([pointAt(NEVER_THERE), ...link])).toEqual({
      steps: LINKED,
      deleted: [],
    });
    expect(await stepsAfter([remove, pointAt(DRAWING), ...link])).toEqual({
      steps: LINKED,
      deleted: [DRAWING],
    });
  });

  test("follow the drawing as long as it is there", async () => {
    expect(await stepsAfter([pointAt(DRAWING), ...link])).toEqual({ steps: DRAWN, deleted: [] });
    // `other` points at it, so removing `old` leaves the drawing where it is.
    expect(await stepsAfter([pointAt(DRAWING), remove, ...link])).toEqual({
      steps: DRAWN,
      deleted: [],
    });
  });

  test("follow a drawing that comes with the list, although it is written at the end", async () => {
    const extraChanges = {
      upsert: [{ path: NEVER_THERE, content: drawing("Task_M", "Task_A", "Task_Z") }],
      delete: [],
    };
    expect(await stepsAfter([remove, pointAt(NEVER_THERE), ...link], { extraChanges })).toEqual({
      steps: ["Task_M", "Task_A", "Task_Z"],
      deleted: [DRAWING],
    });
  });
});
