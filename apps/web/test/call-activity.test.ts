// How linking a step to a process redraws its task (ADR-0025, ADR-0048): `redrawForCalls` alone,
// and over a session (link, clear, undo, link again) as the process editor keeps `before`.
import type { BpmnTaskType } from "@c4visual/diagram-ui";
import type { ProcessKey } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { type LoadedStep, redrawForCalls } from "../src/features/process-edit/call-activity";

const P2P: ProcessKey = "process:p2p";
const CALL = "bpmn:CallActivity";
const NEW: LoadedStep = { type: undefined, calls: undefined };

/** One step in the editor: its drawn type, its link, and what a cleared link gives back. */
function step(loaded: LoadedStep, drawn = loaded.type) {
  let calls = loaded.calls;
  let before: BpmnTaskType | undefined;
  const state = {
    type: drawn,
    /** Links the step (`null`: clears it) and draws what the rule says. */
    link(next: ProcessKey | null) {
      const redraw = redrawForCalls({
        current: state.type,
        before,
        calls: next,
        wasCalling: calls !== undefined,
        loaded,
      });
      before = redraw.before;
      calls = next ?? undefined;
      if (redraw.type !== undefined) state.type = redraw.type;
      return state.type;
    },
  };
  return state;
}

describe("linking", () => {
  test.each([
    "bpmn:Task",
    "bpmn:BusinessRuleTask",
    "bpmn:ManualTask",
    "bpmn:ReceiveTask",
    "bpmn:ScriptTask",
    "bpmn:SendTask",
    "bpmn:ServiceTask",
    "bpmn:UserTask",
  ])("%s becomes a call activity, clearing gives it back", (type) => {
    const task = step({ type, calls: undefined });
    expect(task.link(P2P)).toBe(CALL);
    expect(task.link("process:o2c")).toBe(CALL);
    expect(task.link(null)).toBe(type);
  });

  test.each([
    "bpmn:StartEvent",
    "bpmn:ExclusiveGateway",
    "bpmn:SubProcess",
    "bpmn:Transaction",
    undefined,
  ])("%s is never redrawn", (current) => {
    const change = {
      current,
      before: undefined,
      wasCalling: false,
      loaded: { type: current, calls: undefined },
    };
    const stays = { type: undefined, before: undefined };
    expect(redrawForCalls({ ...change, calls: P2P })).toEqual(stays);
    expect(redrawForCalls({ ...change, calls: null, wasCalling: true })).toEqual(stays);
  });

  test("a task drawn in this session gets the type it had before the link", () => {
    const task = step(NEW, "bpmn:ManualTask");
    expect(task.link(P2P)).toBe(CALL);
    expect(task.link(null)).toBe("bpmn:ManualTask");
  });
});

describe("clearing", () => {
  test("linked and a call activity when the editor loaded: a plain task", () => {
    const task = step({ type: CALL, calls: P2P });
    expect(task.link("process:o2c")).toBe(CALL);
    expect(task.link(null)).toBe("bpmn:Task");
  });

  test("linked outside the editor and drawn as a user task: the drawing stays", () => {
    expect(step({ type: "bpmn:UserTask", calls: P2P }).link(null)).toBe("bpmn:UserTask");
    // Another process picked here is a link of this session: drawn, and given back.
    const task = step({ type: "bpmn:UserTask", calls: P2P });
    expect(task.link("process:o2c")).toBe(CALL);
    expect(task.link(null)).toBe("bpmn:UserTask");
  });

  test("a call activity that had no link stays one", () => {
    const task = step({ type: CALL, calls: undefined });
    expect(task.link(P2P)).toBe(CALL);
    expect(task.link(null)).toBe(CALL);
    // Also when the link came without this rule: applied again after "Fassung aus <ref>".
    const replayed = { current: CALL, before: undefined, calls: null, wasCalling: true };
    expect(
      redrawForCalls({ ...replayed, loaded: { type: CALL, calls: undefined } }).type,
    ).toBeUndefined();
  });

  test("the user drew a linked task as another type meanwhile: it stays", () => {
    const task = step({ type: "bpmn:UserTask", calls: undefined });
    task.link(P2P);
    task.type = "bpmn:ServiceTask";
    expect(task.link(null)).toBe("bpmn:ServiceTask");
    // Linked again, that is the type it had before.
    task.link(P2P);
    expect(task.link(null)).toBe("bpmn:ServiceTask");
  });

  test("made a call activity by hand after loading, then cleared: the loaded type", () => {
    const task = step({ type: "bpmn:UserTask", calls: P2P }, CALL);
    expect(task.link(null)).toBe("bpmn:UserTask");
  });

  // The type alone does not tell it from the undone redraw below (the exception in ADR-0025).
  test("made a call activity by hand after its link was cleared: the type before the first link", () => {
    const task = step({ type: "bpmn:UserTask", calls: undefined });
    task.link(P2P);
    task.link(null);
    task.type = CALL;
    task.link(P2P);
    expect(task.link(null)).toBe("bpmn:UserTask");
  });

  test("undoing the redraw of a cleared link does not forget the task", () => {
    const task = step({ type: "bpmn:UserTask", calls: undefined });
    task.link(P2P);
    task.link(null);
    task.type = CALL;
    expect(task.link(P2P)).toBe(CALL);
    expect(task.link(null)).toBe("bpmn:UserTask");
  });
});
