import { edgeArrows, edgeSteps, edgeTone, nodeCoverage, toFlow } from "@c4visual/diagram-ui";
import type { ViewEdge, ViewGraph } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { nextInDirection } from "../src/canvas/navigation";
import { GRAPH, HANDOVER } from "./canvas-fixture";
import { createI18n, translator } from "./i18n";

const i18n = createI18n("de");
const t = translator(i18n);

describe("toFlow", () => {
  const flow = toFlow(GRAPH, t);
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));

  test("groups first, then every parent before its children", () => {
    const order = flow.nodes.map((node) => node.id);
    expect(order.slice(0, GRAPH.groups.length)).toEqual(GRAPH.groups.map((group) => group.id));
    for (const node of flow.nodes) {
      if (node.parentId)
        expect(order.indexOf(node.parentId), node.id).toBeLessThan(order.indexOf(node.id));
    }
  });

  test("positions are relative to the parent, sizes from the layout", () => {
    expect(byId.get("element:erp.vertrieb")).toMatchObject({
      parentId: "element:erp",
      position: { x: 24, y: 60 },
      width: 140,
      height: 56,
    });
    expect(byId.get("element:erp")).toMatchObject({
      parentId: "group:level:isa4",
      position: { x: 24, y: 40 },
    });
    expect(byId.get("data:material")).toMatchObject({ position: { x: 400, y: 280 } });
    expect(byId.get("data:material")?.parentId).toBeUndefined();
  });

  test("handles are declared, so edges render without measuring the DOM", () => {
    expect(byId.get("element:erp")?.handles).toEqual([
      expect.objectContaining({ type: "target", x: 150, y: 0 }),
      expect.objectContaining({ type: "source", x: 150, y: 160 }),
    ]);
  });

  test("groups lie below everything; only org units are keyboard stops", () => {
    expect(byId.get("group:level:isa4")).toMatchObject({ zIndex: -1, focusable: false });
    expect(byId.get("group:org:vertrieb")).toMatchObject({ zIndex: -1, focusable: true });
    expect(flow.items.map((item) => item.id)).not.toContain("group:level:isa4");
    expect(flow.items.map((item) => item.id)).toContain("group:org:vertrieb");
  });

  test("keyboard items are in reading order", () => {
    const ids = flow.items.map((item) => item.id);
    expect(ids[0]).toBe("element:kalkulation");
    expect(ids.indexOf("element:erp")).toBeLessThan(ids.indexOf("element:erp.vertrieb"));
    expect(ids.at(-1)).toBe("process:order-to-cash");
  });

  test("edges to items that are not drawn are left out", () => {
    const graph: ViewGraph = {
      ...GRAPH,
      edges: [...GRAPH.edges, { ...(GRAPH.edges[0] as ViewEdge), id: "edge:x", target: "nowhere" }],
    };
    expect(toFlow(graph, t).edges.map((edge) => edge.id)).not.toContain("edge:x");
  });

  test("without layout, items fall back to a default size at the origin", () => {
    const graph: ViewGraph = {
      ...GRAPH,
      nodes: GRAPH.nodes.map(({ layout: _, ...node }) => node),
      groups: [],
    };
    const node = toFlow(graph, t).nodes.find((candidate) => candidate.id === "data:material");
    expect(node).toMatchObject({ position: { x: 0, y: 0 }, width: 160, height: 56 });
  });
});

describe("edge look", () => {
  const edge = (id: string) => GRAPH.edges.find((candidate) => candidate.id === id) as ViewEdge;

  test("tone: error over risk over manual", () => {
    const manual = edge("edge:interface:preise");
    expect(edgeTone(manual, { arrow: "end" })).toBe("info");
    expect(edgeTone({ ...manual, severity: "warning" }, { arrow: "end" })).toBe("warning");
    expect(edgeTone({ ...manual, severity: "error" }, { arrow: "end" })).toBe("error");
    expect(edgeTone(edge(HANDOVER), { arrow: "end", risk: true })).toBe("warning");
    expect(edgeTone(edge("edge:interface:edi"), { arrow: "end" })).toBe("connector");
  });

  test("arrows: flows only; journey steps make a relation a sequence flow", () => {
    const relation = edge("edge:uses:group:org:vertrieb|element:erp");
    expect(edgeArrows(relation, { arrow: "none" })).toEqual({ start: false, end: false });
    expect(edgeArrows({ ...relation, bidirectional: true }, { arrow: "none" })).toEqual({
      start: false,
      end: false,
    });
    const steps = { ...relation, details: { steps: [3] } } as unknown as ViewEdge;
    expect(edgeArrows(steps, { arrow: "none" })).toEqual({ start: false, end: true });
    expect(edgeArrows(relation, { arrow: "start" })).toEqual({ start: true, end: false });
  });

  test("fields are read when present", () => {
    expect(edgeSteps(edge(HANDOVER))).toEqual([1, 2]);
    expect(edgeSteps(edge("edge:interface:edi"))).toEqual([]);
    const capability = GRAPH.nodes.find((node) => node.kind === "capability");
    expect(capability && nodeCoverage(capability)).toBe("gap");
  });
});

describe("arrow-key navigation", () => {
  const items = [
    { id: "a", anchor: { x: 0, y: 0 } },
    { id: "b", anchor: { x: 100, y: 0 } },
    { id: "c", anchor: { x: 60, y: 40 } },
    { id: "d", anchor: { x: 0, y: 100 } },
  ];

  test("moves to the nearest item in the direction, preferring the same row or column", () => {
    expect(nextInDirection(items, "a", "right")).toBe("b"); // 100 + 0 beats 60 + 80
    expect(nextInDirection(items, "a", "down")).toBe("d"); // 100 + 0 beats 40 + 120
    expect(nextInDirection(items, "b", "left")).toBe("a");
    expect(nextInDirection(items, "d", "up")).toBe("a");
  });

  test("nothing in that direction: stays", () => {
    expect(nextInDirection(items, "a", "left")).toBeUndefined();
    expect(nextInDirection(items, "a", "up")).toBeUndefined();
  });

  test("an unknown start goes to the first item", () => {
    expect(nextInDirection(items, "zzz", "down")).toBe("a");
  });
});
