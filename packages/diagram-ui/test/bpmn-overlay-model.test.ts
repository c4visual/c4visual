import {
  type BpmnDiagramNode,
  type BpmnTaskInfo,
  type BpmnTaskInfoMap,
  taskOverlays,
} from "@c4visual/diagram-ui";
import { describe, expect, test } from "vitest";
import { shownSystemCount } from "../src/bpmn/overlay-model";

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
      },
    ]);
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
});

describe("shownSystemCount", () => {
  test("all systems when each keeps 4 characters within the task width plus 1.5rem", () => {
    expect(shownSystemCount([], 100)).toBe(0);
    expect(shownSystemCount(["ERP · Vertrieb"], 100)).toBe(1);
    // Two of very different lengths on a 100px task: "LVS" keeps its width, the long one 4
    // characters and the ellipsis (33.6 + 4 + 52.8 ≤ 124).
    expect(shownSystemCount(["LVS", "Speditionsportal"], 100)).toBe(2);
    expect(shownSystemCount(["Speditionsportal", "Lagerverwaltung"], 100)).toBe(2);
    // Short labels take only their own width.
    expect(shownSystemCount(["CRM", "ERP", "MES"], 100)).toBe(3);
  });

  test("otherwise as many as fit next to the +n chip, at least one", () => {
    // 3 × 52.8 + 8 > 124; 2 × 52.8 + 4 + 4 + "+1" (26.4) > 124; one and "+2" fit.
    expect(shownSystemCount(["ERP · Logistik", "Speditionsportal", "Lagerverwaltung"], 100)).toBe(
      1,
    );
    expect(shownSystemCount(["ERP · Logistik", "Speditionsportal", "MES"], 100)).toBe(1);
    // A wider task shows more.
    expect(shownSystemCount(["ERP · Logistik", "Speditionsportal", "Lagerverwaltung"], 120)).toBe(
      2,
    );
    expect(shownSystemCount(["ERP · Logistik", "Speditionsportal", "Lagerverwaltung"], 160)).toBe(
      3,
    );
    // Even a narrow task shows its first system.
    expect(shownSystemCount(["Speditionsportal", "Lagerverwaltung"], 20)).toBe(1);
  });

  test("a label of 5 to 7 characters counts at its whole width", () => {
    // "Planung" never shrinks: 62.4 + 4 + 52.8 fits a 100px task's 124px, not a 90px task's 114px
    // (4 characters and the ellipsis, 52.8, would have fit both).
    expect(shownSystemCount(["Planung", "Speditionsportal"], 100)).toBe(2);
    expect(shownSystemCount(["Planung", "Speditionsportal"], 90)).toBe(1);
    // "Excel" takes its own 48px, not the 52.8px minimum: 48 + 4 + 52.8 fits a 81px task's 105px.
    expect(shownSystemCount(["Excel", "Speditionsportal"], 81)).toBe(2);
  });

  test("counts characters, not UTF-16 units", () => {
    // Four characters with an astral one (five UTF-16 units) keep their own width: 2 × 40.8 + 4
    // fits a 70px task's 94px, 2 × 52.8 + 4 would not.
    expect(shownSystemCount(["𝔼RP1", "𝔼RP2"], 70)).toBe(2);
  });
});
