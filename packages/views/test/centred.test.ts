/**
 * The centred arrangement of a context view (`arrangement: "centred"`, `src/layout/centred.ts`;
 * for system contexts only, `contextArrangement`). Its four rules, each checked on the
 * example's context views and on small and large synthetic ones: the focus in the middle of the
 * drawing for any number of neighbours, lines on the focus's side that faces their neighbour, no
 * label closer than 6 px to a card, a lane's border or another label, no line through a card or
 * lane it does not connect. One layout per view and case (a slow test does less work).
 */

import type { ElementKey, ModelElement } from "@c4visual/model";
import {
  contextArrangement,
  deriveView,
  type LandscapeRequest,
  type LayoutWork,
  layoutView,
  type ViewBadge,
  type ViewBox,
  type ViewGraph,
  type ViewNode,
  type ViewPoint,
} from "@c4visual/views";
import { beforeAll, describe, expect, test } from "vitest";
import { centredLayout } from "../src/layout/centred";
import { compoundHeaderBoxes } from "../src/layout/sizes";
import { measureArrangement } from "./arrangement-measure";
import { company, department, iface, model, system } from "./builders";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";
import { expectRoutesClearOfHeaders } from "./layout-checks";
import { landscape } from "./request";
import { warmUpLayout } from "./warm-up";

beforeAll(warmUpLayout);

const centred = (graph: ViewGraph) => layoutView(graph, { arrangement: "centred" });

const example = (overrides: Partial<Omit<LandscapeRequest, "type">>) =>
  deriveView(exampleModel(), landscape(overrides), exampleDiagnostics(), {
    stepSequences: exampleStepSequences(),
  });

/**
 * A focus system with `count` neighbours, each in a department of its own; every third sends.
 * `request` is the context of the hub unless a test asks for another view of the same model.
 */
function star(
  count: number,
  request = landscape({ level: "L2", focus: "element:hub", grouping: "department" }),
): ViewGraph {
  const elements: ModelElement[] = [
    company("muster"),
    department("it"),
    system("hub", { owner: "it" }),
  ];
  for (let i = 0; i < count; i++) {
    elements.push(department(`d${i}`), system(`s${i}`, { owner: `d${i}` }));
    elements.push(
      i % 3 === 0
        ? iface(`f${i}`, `s${i}`, "hub", { name: `Daten ${i}` })
        : iface(`f${i}`, "hub", `s${i}`),
    );
  }
  return deriveView(model(...elements), request, [], {});
}

/** The rules every centred context view keeps (see the module comment). */
function expectCentred(graph: ViewGraph): void {
  const measure = measureArrangement(graph);
  expect(Math.abs(measure.focusOffset.x), "focus across").toBeLessThan(0.01);
  expect(Math.abs(measure.focusOffset.y), "focus down").toBeLessThan(0.01);
  expect(measure.labelTouches, "labels touching").toEqual([]);
  expect(measure.through, "lines through").toEqual([]);
  // Every line ends on the focus card on the side that faces its other end.
  const focus = graph.nodes.find((node) => node.emphasis === "focus");
  const box = focus?.layout;
  if (box === undefined) return;
  const boxes = new Map(
    [...graph.nodes, ...graph.groups].map((item) => [item.id, item.layout as ViewBox]),
  );
  for (const edge of graph.edges) {
    const points = edge.layout?.points ?? [];
    for (const [end, other] of [
      [points[0], points.at(-1)],
      [points.at(-1), points[0]],
    ] as [ViewPoint | undefined, ViewPoint | undefined][]) {
      if (end === undefined || other === undefined) continue;
      const onTop = end.y === box.y && end.x > box.x && end.x < box.x + box.width;
      const onBottom = end.y === box.y + box.height && end.x > box.x && end.x < box.x + box.width;
      const onLeft = end.x === box.x && end.y > box.y && end.y < box.y + box.height;
      const onRight = end.x === box.x + box.width && end.y > box.y && end.y < box.y + box.height;
      if (!(onTop || onBottom || onLeft || onRight)) continue;
      const otherId = end === points[0] ? edge.target : edge.source;
      const there = boxes.get(otherId);
      const centre = there
        ? { x: there.x + there.width / 2, y: there.y + there.height / 2 }
        : other;
      if (onTop) expect(centre.y, edge.id).toBeLessThan(box.y);
      if (onBottom) expect(centre.y, edge.id).toBeGreaterThan(box.y + box.height);
      if (onLeft) expect(centre.x, edge.id).toBeLessThan(box.x);
      if (onRight) expect(centre.x, edge.id).toBeGreaterThan(box.x + box.width);
    }
  }
}

describe("the centred arrangement of a system's context", () => {
  test("the ERP's context: centred, lines on every side of the focus, same input same drawing", async () => {
    const graph = example({ level: "L2", grouping: "isa95", focus: "element:erp" });
    const first = await centred(graph);
    expect(await centred(graph)).toEqual(first);
    expectCentred(first);
    const { sides } = measureArrangement(first);
    // Its lane mates beside it, the other neighbours above and below: no side left empty.
    for (const side of ["top", "bottom", "left", "right"] as const)
      expect(sides[side], side).toBeGreaterThan(0);
  });

  test("a department's context (a focused lane) and a site's", async () => {
    expectCentred(
      await centred(example({ level: "L1", grouping: "isa95", focus: "org:vertrieb" })),
    );
    expectCentred(await centred(example({ level: "L1", grouping: "site", focus: "org:werk_a" })));
  });

  test.each([1, 2, 5])("a focus with %i neighbours sits in the middle", async (count) => {
    const graph = await centred(star(count));
    expectCentred(graph);
    // Balanced: with two neighbours or more, the focus has lines above and below.
    const { sides } = measureArrangement(graph);
    if (count >= 2) {
      expect(sides.top).toBeGreaterThan(0);
      expect(sides.bottom).toBeGreaterThan(0);
    }
  });

  test("lines that end on a compound card's top end left of its badges, clear of them", async () => {
    // A focus system with two modules and a badge row over most of its top; three roles use it.
    const item = (id: string, kind: ViewNode["kind"], parent?: string): ViewNode => ({
      id,
      element: id as ElementKey,
      kind,
      label: id === "element:erp" ? "Warenwirtschaft" : id,
      ...(parent === undefined ? {} : { parent }),
      ...(id === "element:erp" ? { emphasis: "focus" as const } : {}),
      status: [],
      details: {},
    });
    const roles = ["a", "b", "c"].map((name) => item(`role:${name}`, "role"));
    const finding = (code: `C4V-${string}`, count: number): ViewBadge => ({
      id: `badge:element:erp:${code}`,
      target: "element:erp",
      kind: "finding",
      code,
      severity: "warning",
      count,
      label: { key: "views.badge.finding", params: { code, count } },
    });
    const graph: ViewGraph = {
      type: "landscape",
      nodes: [
        item("element:erp", "system"),
        item("element:erp.a", "module", "element:erp"),
        item("element:erp.b", "module", "element:erp"),
        ...roles,
      ],
      edges: roles.map((role) => ({
        id: `edge:uses:${role.id}|element:erp`,
        kind: "uses",
        source: role.id,
        target: "element:erp",
        elements: [],
        bidirectional: false,
        status: [],
        details: {},
      })),
      groups: [],
      badges: [finding("C4V-SYS-001", 3), finding("C4V-SYS-002", 2), finding("C4V-SYS-003", 12)],
      legend: [],
    };
    const laidOut = await centred(graph);
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(1);
    const erp = laidOut.nodes.find((node) => node.id === "element:erp") as ViewNode;
    const box = erp.layout as ViewBox;
    const [, badges] = compoundHeaderBoxes(erp, laidOut.badges, box);
    const onTop = laidOut.edges
      .map((edge) => edge.layout?.points.at(-1))
      .filter((end) => end?.y === box.y);
    expect(onTop.length).toBeGreaterThan(0);
    for (const end of onTop) expect(end?.x ?? 0).toBeLessThan(badges?.x ?? 0);
  });

  test("its work is reported once: the sub-layouts', the ways' expansions and the labels'", async () => {
    const graph = star(5);
    const works: LayoutWork[] = [];
    const laidOut = await layoutView(graph, {
      arrangement: "centred",
      onWork: (work) => works.push(work),
    });
    expect(works).toHaveLength(1);
    expect(works[0]?.gridWork).toBeGreaterThan(0);
    expect(works[0]?.labelWork).toBeGreaterThan(0);
    // The same input, the same work (a count, never time).
    const again: LayoutWork[] = [];
    expect(
      await layoutView(graph, { arrangement: "centred", onWork: (done) => again.push(done) }),
    ).toEqual(laidOut);
    expect(again).toEqual(works);
    // Falling back to the layered layout (a view without a focus): once too, no centred ways.
    const layered: LayoutWork[] = [];
    await layoutView(star(5, landscape({ level: "L0", grouping: "department" })), {
      arrangement: "centred",
      onWork: (done) => layered.push(done),
    });
    expect(layered).toHaveLength(1);
    expect(layered[0]?.gridWork).toBe(0);
    expect(layered[0]?.elkRuns).toBeGreaterThan(0);
  });

  test("a focus with more than 30 lines stays layered", async () => {
    // Decided before any card is laid out.
    const layout = () => Promise.reject(new Error("no layout run expected"));
    expect(await centredLayout(star(45), layout, undefined)).toBeUndefined();
  });

  test("many neighbours: a focus with 20, each in a group of its own", async () => {
    expectCentred(await centred(star(20)));
  });

  // On a star of five, not the example: its L0 and the ERP's context took four layouts of up to
  // 0.5 s each and timed out at 5 s beside other jobs.
  test("without the option, and for a view without a focus, the layered layout stands", async () => {
    const overview = star(5, landscape({ level: "L0", grouping: "department" }));
    expect(await centred(overview)).toEqual(await layoutView(overview));
    const context = star(5);
    expect((await layoutView(context)).layout?.width).not.toBe(
      (await centred(context)).layout?.width,
    );
  });

  test("the decision: a system's context centred, a department's or site's layered", () => {
    expect(contextArrangement(landscape({ level: "L2", focus: "element:erp" }))).toBe("centred");
    expect(contextArrangement(landscape({ level: "L1", focus: "org:vertrieb" }))).toBe("layered");
    expect(
      contextArrangement(landscape({ level: "L1", grouping: "site", focus: "org:werk_a" })),
    ).toBe("layered");
    expect(contextArrangement(landscape({ level: "L0" }))).toBe("layered");
    expect(contextArrangement(landscape({ level: "L3", focus: "element:erp" }))).toBe("layered");
  });
});
