import {
  type BpmnDiagramNode,
  type BpmnTaskInfo,
  type BpmnTaskInfoMap,
  taskOverlays,
} from "@c4visual/diagram-ui";
import { describe, expect, test } from "vitest";

function node(id: string, x: number, overrides: Partial<BpmnDiagramNode> = {}): BpmnDiagramNode {
  return { id, name: id, x, y: 100, width: 100, height: 80, task: true, ...overrides };
}

describe("taskOverlays", () => {
  test("splits a mapped task's data into reads and writes, keeping the given order", () => {
    const tasks: BpmnTaskInfoMap = {
      Task_A: {
        systems: [{ label: "ERP · Vertrieb" }],
        data: [
          { label: "Angebot", access: "read" },
          { label: "Kundenauftrag", access: "write" },
          { label: "Kundenstamm", access: "read" },
        ],
        mapped: true,
      },
    };
    expect(taskOverlays([node("Task_A", 0)], tasks)).toEqual([
      {
        id: "Task_A",
        name: "Task_A",
        width: 100,
        height: 80,
        task: true,
        unmapped: false,
        systems: ["ERP · Vertrieb"],
        reads: ["Angebot", "Kundenstamm"],
        writes: ["Kundenauftrag"],
        findings: [],
        changes: [],
        comments: 0,
        documents: 0,
      },
    ]);
  });

  test("a linked process is carried by its name, on any element; absent without one", () => {
    const tasks: BpmnTaskInfoMap = {
      Task_A: { systems: [], data: [], mapped: true, linkedProcess: { label: "Ware prüfen" } },
      Event_A: { systems: [], data: [], mapped: true, linkedProcess: { label: "Ware prüfen" } },
      Task_B: { systems: [], data: [], mapped: true },
    };
    const overlays = taskOverlays(
      [node("Task_A", 0), node("Event_A", 1, { task: false }), node("Task_B", 2)],
      tasks,
    );
    expect(overlays.map((overlay) => overlay.linkedProcess)).toEqual([
      "Ware prüfen",
      "Ware prüfen",
      undefined,
    ]);
    expect(overlays[2]).not.toHaveProperty("linkedProcess");
    // Neither a finding nor an unmapped step.
    expect(overlays.map((overlay) => overlay.unmapped)).toEqual([false, false, false]);
    expect(overlays[0]).not.toHaveProperty("severity");
  });

  test("a task without an entry is unmapped and has no badges", () => {
    const [overlay] = taskOverlays([node("Task_A", 0)], {});
    expect(overlay).toMatchObject({
      unmapped: true,
      systems: [],
      reads: [],
      writes: [],
      findings: [],
    });
    expect(overlay).not.toHaveProperty("severity");
  });

  test("an entry with mapped false is unmapped but keeps its badges", () => {
    const tasks: BpmnTaskInfoMap = {
      Task_A: { systems: [{ label: "CRM" }], data: [], mapped: false },
    };
    expect(taskOverlays([node("Task_A", 0)], tasks)[0]).toMatchObject({
      unmapped: true,
      systems: ["CRM"],
    });
  });

  test("a mapped manual step without systems or data shows no badges and no marker", () => {
    const tasks: BpmnTaskInfoMap = { Task_A: { systems: [], data: [], mapped: true } };
    expect(taskOverlays([node("Task_A", 0)], tasks)[0]).toMatchObject({
      unmapped: false,
      systems: [],
      reads: [],
      writes: [],
    });
  });

  test("events and gateways get an overlay only when the props describe them", () => {
    const nodes = [
      node("Start", 0, { task: false }),
      node("Gateway", 50, { task: false }),
      node("Task_A", 100),
    ];
    const tasks: BpmnTaskInfoMap = {
      Gateway: { systems: [{ label: "ERP" }], data: [], mapped: true },
    };
    expect(taskOverlays(nodes, tasks).map(({ id, task }) => ({ id, task }))).toEqual([
      { id: "Gateway", task: false },
      { id: "Task_A", task: true },
    ]);
  });

  test("with all (the modeler), every node gets one; others than tasks need no entry", () => {
    const nodes = [
      node("Lane_1", 0, { task: false, width: 600, height: 200 }),
      node("Start", 20, { task: false }),
      node("Gateway", 50, { task: false }),
      node("Task_A", 100),
    ];
    const tasks: BpmnTaskInfoMap = {
      Gateway: { systems: [{ label: "ERP" }], data: [], mapped: false },
    };
    const overlays = taskOverlays(nodes, tasks, { all: true });
    expect(overlays.map(({ id, unmapped, systems }) => ({ id, unmapped, systems }))).toEqual([
      // A node that is no task and has no entry is not "not linked": nothing maps lanes or events.
      { id: "Lane_1", unmapped: false, systems: [] },
      { id: "Start", unmapped: false, systems: [] },
      { id: "Gateway", unmapped: true, systems: ["ERP"] },
      { id: "Task_A", unmapped: true, systems: [] },
    ]);
    expect(overlays[0]).toMatchObject({ width: 600, height: 200, task: false });
  });

  test("ids that are not in the diagram are ignored", () => {
    const tasks: BpmnTaskInfoMap = { Unknown: { systems: [], data: [], mapped: true } };
    expect(taskOverlays([node("Task_A", 0)], tasks).map(({ id }) => id)).toEqual(["Task_A"]);
  });

  test("inherited object keys are not task entries", () => {
    expect(taskOverlays([node("toString", 0, { task: false })], {})).toEqual([]);
  });

  test("sorts by x, then y, then id, whatever the input order", () => {
    const nodes = [
      node("c", 200),
      node("b", 100, { y: 300 }),
      node("a2", 100, { y: 100 }),
      node("a1", 100, { y: 100 }),
    ];
    expect(taskOverlays(nodes, {}).map(({ id }) => id)).toEqual(["a1", "a2", "b", "c"]);
  });

  test("keeps the node's kind", () => {
    const [overlay] = taskOverlays(
      [node("Lane_1", 0, { task: false, kind: "lane" })],
      {},
      {
        all: true,
      },
    );
    expect(overlay).toMatchObject({ id: "Lane_1", kind: "lane" });
  });

  test("omits the name of unnamed nodes", () => {
    const [overlay] = taskOverlays(
      [{ id: "Task_A", x: 0, y: 0, width: 1, height: 1, task: true }],
      {},
    );
    expect(overlay).not.toHaveProperty("name");
  });
});

describe("taskOverlays findings", () => {
  const MEDIENBRUCH = { severity: "warning", label: "Medienbruch", code: "C4V-PR-003" } as const;
  const MANUAL = { severity: "info", label: "Manuelle Übergabe" } as const;
  const BROKEN = { severity: "error", label: "Schritt fehlt", code: "C4V-PR-002" } as const;

  function overlayWith(info: Partial<BpmnTaskInfo>) {
    const tasks: BpmnTaskInfoMap = { Task_A: { systems: [], data: [], mapped: true, ...info } };
    return taskOverlays([node("Task_A", 0)], tasks)[0];
  }

  test.each([
    ["warning", MEDIENBRUCH],
    ["info", MANUAL],
    ["error", BROKEN],
  ] as const)("a %s finding is listed and gives the task its severity", (severity, finding) => {
    expect(overlayWith({ findings: [finding] })).toMatchObject({
      findings: [finding],
      severity,
    });
  });

  test("most severe first, in the given order within a severity", () => {
    const second = { severity: "warning", label: "Kein führendes System" } as const;
    expect(overlayWith({ findings: [MANUAL, MEDIENBRUCH, BROKEN, second] })).toMatchObject({
      findings: [BROKEN, MEDIENBRUCH, second, MANUAL],
      severity: "error",
    });
  });

  test("repeats of a severity and label show once", () => {
    const again = { ...MEDIENBRUCH, code: "C4V-PR-005" };
    const asInfo = { ...MEDIENBRUCH, severity: "info" } as const;
    expect(overlayWith({ findings: [MEDIENBRUCH, again, asInfo] })?.findings).toEqual([
      MEDIENBRUCH,
      asInfo,
    ]);
  });

  test("an unmapped task does not repeat C4V-PR-004 as a finding", () => {
    const unmapped = { severity: "info", label: "Nicht verknüpft", code: "C4V-PR-004" } as const;
    expect(overlayWith({ mapped: false, findings: [unmapped, MEDIENBRUCH] })).toMatchObject({
      unmapped: true,
      findings: [MEDIENBRUCH],
      severity: "warning",
    });
    expect(overlayWith({ mapped: false, findings: [unmapped] })).not.toHaveProperty("severity");
    // A mapped task keeps it: the props decide what is shown.
    expect(overlayWith({ findings: [unmapped] })?.findings).toEqual([unmapped]);
  });

  test("an empty list is the same as no findings", () => {
    const overlay = overlayWith({ findings: [] });
    expect(overlay?.findings).toEqual([]);
    expect(overlay).not.toHaveProperty("severity");
  });

  test("an entry with only comments marks a task unlinked, never an event or a gateway (#425)", () => {
    const overlays = taskOverlays(
      [node("Task_A", 0), node("Gateway_1", 200, { task: false, kind: "gateway" })],
      {
        Task_A: { systems: [], data: [], comments: 1 },
        Gateway_1: { systems: [], data: [], comments: 2 },
      },
    );
    expect(overlays.map((overlay) => [overlay.id, overlay.unmapped, overlay.comments])).toEqual([
      ["Task_A", true, 1],
      ["Gateway_1", false, 2],
    ]);
  });
});
