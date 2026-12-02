import type { ElementKey } from "@c4visual/model";
import {
  ELK_LAYOUT_OPTIONS,
  type LayoutEngine,
  type LayoutWork,
  layoutView,
  type ViewEdge,
  type ViewGraph,
  type ViewGroup,
  type ViewNode,
} from "@c4visual/views";
import type { ElkNode } from "elkjs/lib/elk-api";
import { describe, expect, test } from "vitest";
import { compoundPadding } from "../src/layout/header-detours";
import { LARGE_VIEW_ITEMS, LARGE_VIEW_OPTIONS } from "../src/layout/layout-view";
import { COMPOUND_HEADER_HEIGHT, compoundHeaderBoxes, nodeSize } from "../src/layout/sizes";
import { expectRoutesClearOfHeaders } from "./layout-checks";

// What `layoutView` does with what ELK returns, on hand-made graphs and a synthetic engine that
// returns positions and routes of its own: no ELK runs, so these cases take milliseconds. The
// example views, laid out by ELK, are covered by test/layout.test.ts and the size budget.

function node(id: string, parent?: string): ViewNode {
  return {
    id,
    element: id as ElementKey,
    kind: "system",
    label: id.replace("element:", ""),
    ...(parent === undefined ? {} : { parent }),
    status: [],
    details: {},
  };
}

function group(id: string): ViewGroup {
  return { id, kind: "department", label: { text: id.replace("group:", "") } };
}

function edge(source: string, target: string): ViewEdge {
  return {
    id: `edge:uses:${source}|${target}`,
    kind: "uses",
    source,
    target,
    elements: [],
    bidirectional: false,
    status: [],
    details: {},
  };
}

function graphOf(
  nodes: readonly ViewNode[],
  edges: readonly ViewEdge[],
  groups: readonly ViewGroup[] = [],
): ViewGraph {
  // A card with parts is the view's focus (as at L3): its parts' routes reach them, where a line
  // to a part of any other system ends at the system's border (`drawnEnds`, 2026-11-16).
  const parents = new Set(nodes.map((n) => n.parent));
  const focused = nodes.map((n): ViewNode => (parents.has(n.id) ? { ...n, emphasis: "focus" } : n));
  return { type: "masterDataMap", nodes: focused, edges, groups, badges: [], legend: [] };
}

const copy = (input: ElkNode): ElkNode => JSON.parse(JSON.stringify(input));

describe("edges still pointing up after the last run", () => {
  // Three departments with one system each, in a chain: a → b → c.
  const ab = "edge:uses:element:a|element:b";
  const bc = "edge:uses:element:b|element:c";
  const chain = graphOf(
    [node("element:a", "group:a"), node("element:b", "group:b"), node("element:c", "group:c")],
    [edge("element:a", "element:b"), edge("element:b", "element:c")],
    [group("group:a"), group("group:b"), group("group:c")],
  );
  const groupOf = (system: string) => system.replace("element:", "group:");

  /**
   * An engine that never settles: on each run it stacks the three departments so that the edges
   * `upward(run)` names point up, however `layoutView` turned them (the source's department below
   * the target's), and the others down. Every route runs straight from the source's centre to the
   * target's. It records each result.
   */
  function neverSettling(upward: (run: number) => readonly string[], results: ElkNode[]) {
    const engine: LayoutEngine = {
      layout: async (input) => {
        const up = new Set(upward(results.length + 1));
        const output = copy(input);
        const rank = new Map([["group:a", 0]]);
        for (const id of [ab, bc]) {
          const elk = output.edges?.find((candidate) => candidate.id === id);
          const source = groupOf(elk?.sources[0] ?? "");
          const target = groupOf(elk?.targets[0] ?? "");
          // The source lies a row below the target exactly when the edge is to point up.
          const known = rank.has(source) ? source : target;
          const other = known === source ? target : source;
          const below = (up.has(id) ? 1 : -1) * (known === source ? -1 : 1);
          rank.set(other, (rank.get(known) ?? 0) + below);
        }
        const lowest = Math.min(...rank.values());
        const centres = new Map<string, { x: number; y: number }>();
        for (const department of output.children ?? []) {
          Object.assign(department, {
            x: 0,
            y: ((rank.get(department.id) ?? 0) - lowest) * 200,
            width: 200,
            height: 100,
          });
          for (const system of department.children ?? []) {
            Object.assign(system, { x: 50, y: (department.y ?? 0) + 30, width: 100, height: 40 });
            centres.set(system.id, { x: 100, y: (system.y ?? 0) + 20 });
          }
        }
        for (const elk of output.edges ?? []) {
          const startPoint = centres.get(elk.sources[0] ?? "") ?? { x: 0, y: 0 };
          const endPoint = centres.get(elk.targets[0] ?? "") ?? { x: 0, y: 0 };
          Object.assign(elk, { sections: [{ id: `${elk.id}#0`, startPoint, endPoint }] });
        }
        Object.assign(output, { width: 200, height: 500 });
        results.push(output);
        return output;
      },
    };
    return engine;
  }

  // Run 1: both edges point up, so both are turned; run 2: a → b again (turned back), run 3:
  // b → c again; runs 4 to 6: both. Runs 2 and 3 have the fewest (one each), 3 is the latest.
  const schedule = (run: number) => (run === 2 ? [ab] : run === 3 ? [bc] : [ab, bc]);

  test("layoutView stops after MAX_LAYOUT_RUNS (6) runs and draws the latest run with the fewest", async () => {
    const results: ElkNode[] = [];
    const graph = await layoutView(chain, { engine: neverSettling(schedule, results) });
    expect(results).toHaveLength(6);
    const third = results[2];
    const y = (result: ElkNode | undefined, id: string) =>
      result?.children?.find((child) => child.id === id)?.y;
    const drawn = (id: string) => graph.groups.find((candidate) => candidate.id === id)?.layout?.y;
    // The third run stacked a, b, c from the top; the last one c, b, a.
    expect([y(third, "group:a"), y(third, "group:b"), y(third, "group:c")]).toEqual([0, 200, 400]);
    expect(y(results[5], "group:a")).toBe(400);
    expect(["group:a", "group:b", "group:c"].map(drawn)).toEqual([0, 200, 400]);
    // ELK got b → c turned in the third run; its route runs from its source again, as drawn.
    const elk = third?.edges?.find((candidate) => candidate.id === bc);
    expect(elk).toMatchObject({ sources: ["element:c"], targets: ["element:b"] });
    const route = (id: string) => graph.edges.find((candidate) => candidate.id === id)?.layout;
    expect(route(ab)?.points).toEqual([
      { x: 100, y: 50 },
      { x: 100, y: 250 },
    ]);
    expect(route(bc)?.points).toEqual([
      { x: 100, y: 250 },
      { x: 100, y: 450 },
    ]);
  });

  test("a large view stops after three runs, without post-compaction and with linear segments", async () => {
    // The same chain with 160 more systems in department a: more than LARGE_VIEW_ITEMS items.
    const more = Array.from({ length: LARGE_VIEW_ITEMS }, (_, i) =>
      node(`element:more_${String(i).padStart(3, "0")}`, "group:a"),
    );
    const large = { ...chain, nodes: [...chain.nodes, ...more] };
    const results: ElkNode[] = [];
    const works: LayoutWork[] = [];
    const graph = await layoutView(large, {
      engine: neverSettling(schedule, results),
      onWork: (work) => works.push(work),
    });
    expect(results).toHaveLength(3);
    expect(works).toEqual([
      { elkRuns: 3, detourWork: 0, shortcutWork: 0, labelWork: 0, trunkWork: 0, gridWork: 0 },
    ]);
    for (const result of results) expect(result.layoutOptions).toEqual(LARGE_VIEW_OPTIONS);
    expect(LARGE_VIEW_OPTIONS).toEqual({
      ...ELK_LAYOUT_OPTIONS,
      "elk.layered.compaction.postCompaction.strategy": undefined,
      "elk.layered.nodePlacement.strategy": "LINEAR_SEGMENTS",
    });
    expect(Object.keys(LARGE_VIEW_OPTIONS)).not.toContain(
      "elk.layered.compaction.postCompaction.strategy",
    );
    // Runs 2 and 3 have the fewest edges pointing up (one each); the third is drawn.
    const drawn = (id: string) => graph.groups.find((candidate) => candidate.id === id)?.layout?.y;
    expect(["group:a", "group:b", "group:c"].map(drawn)).toEqual([0, 200, 400]);
    // The small chain takes all six runs, with the full options.
    const small: ElkNode[] = [];
    await layoutView(chain, { engine: neverSettling(schedule, small) });
    expect(small).toHaveLength(6);
    expect(small[0]?.layoutOptions).toEqual(ELK_LAYOUT_OPTIONS);
  });

  test("the choice is deterministic: the same graph and results give the same drawing", async () => {
    const first = await layoutView(chain, { engine: neverSettling(schedule, []) });
    const second = await layoutView(chain, { engine: neverSettling(schedule, []) });
    expect(second).toEqual(first);
  });

  test("a run that leaves no edge pointing up ends the runs, as before", async () => {
    const results: ElkNode[] = [];
    const graph = await layoutView(chain, {
      engine: neverSettling((run) => (run === 1 ? [ab] : []), results),
    });
    expect(results).toHaveLength(2);
    expect(results[1]?.edges?.find((candidate) => candidate.id === ab)).toMatchObject({
      sources: ["element:b"],
      targets: ["element:a"],
    });
    expect(graph.edges.find((candidate) => candidate.id === ab)?.layout?.points[0]).toEqual({
      x: 100,
      y: (graph.groups.find((candidate) => candidate.id === "group:a")?.layout?.y ?? 0) + 50,
    });
  });
});

describe("edges still pointing up after the detour-room runs", () => {
  // A compound card with a long title over three children, each used by a system above it, and
  // two departments x and y with one system each and an edge x → y between them. The children's
  // names are too long for any of them to lie below the title wherever ELK puts it, so the
  // card gets detour room only from what the routes need (the engine draws them 30 px wide).
  const zone = { ...node("element:zone"), label: "Fertigungsnetz Werk A" };
  const children = ["m1", "m2", "m3"].map((name) => ({
    ...node(`element:zone.${name}`, "element:zone"),
    label: `Montagezelle mit Schweißroboter ${name}`,
  }));
  const users = ["a", "b", "c"].map((name) => node(`element:${name}`));
  const uses = users.map((user, i) => edge(user.id, children[i]?.id ?? ""));
  const xy = "edge:uses:element:x|element:y";
  const graph = graphOf(
    [zone, ...children, ...users, node("element:x", "group:x"), node("element:y", "group:y")],
    [...uses, edge("element:x", "element:y")],
    [group("group:x"), group("group:y")],
  );
  // The title's text box, from the card's left edge: no route may cross it.
  const [text] = compoundHeaderBoxes(zone, [], { x: 0, y: 0, width: 1000, height: 300 });
  const textWidth = text?.width ?? 0;

  /**
   * Run 1: one child lies below the title (its route can only go around the header: the card
   * asks for one detour level), the other two beside it. From run 2 on all three lie below the
   * title, so the card asks for two levels. Runs 1 and 2 leave no edge pointing up; from run 3 on
   * x → y points up, however `layoutView` turned it. Routes run straight down from each user to
   * its child, and from the source's centre to the target's.
   */
  function engine(inputs: ElkNode[]): LayoutEngine {
    return {
      layout: async (input) => {
        const run = inputs.length + 1;
        inputs.push(copy(input));
        const output = copy(input);
        const elk = output.edges?.find((candidate) => candidate.id === xy);
        const source = (elk?.sources[0] ?? "").replace("element:", "group:");
        const sourceBelow = run >= 3;
        const centres = new Map<string, { x: number; y: number }>();
        const place = (shape: ElkNode, x: number, y: number, width: number, height: number) => {
          Object.assign(shape, { x, y, width, height });
          centres.set(shape.id, { x: x + width / 2, y: y + height / 2 });
        };
        const xs = run === 1 ? [40, 450, 520] : [40, 80, 120];
        for (const child of output.children ?? []) {
          if (child.id === "element:zone") {
            place(child, 0, 200, 600, 300);
            for (const [i, member] of (child.children ?? []).entries()) {
              place(member, xs[i] ?? 0, 400, 30, 30);
            }
          } else if (child.id.startsWith("group:")) {
            const below = (child.id === source) === sourceBelow;
            place(child, 700, below ? 300 : 0, 200, 100);
            for (const member of child.children ?? []) {
              place(member, 750, (child.y ?? 0) + 30, 100, 40);
            }
          } else {
            const i = ["element:a", "element:b", "element:c"].indexOf(child.id);
            place(child, xs[i] ?? 0, 0, 30, 40);
          }
        }
        for (const edge of output.edges ?? []) {
          const from = centres.get(edge.sources[0] ?? "") ?? { x: 0, y: 0 };
          const to = centres.get(edge.targets[0] ?? "") ?? { x: 0, y: 0 };
          const down = edge.id !== xy;
          const startPoint = down ? { x: from.x, y: 40 } : from;
          const endPoint = down ? { x: to.x, y: 400 } : to;
          Object.assign(edge, { sections: [{ id: `${edge.id}#0`, startPoint, endPoint }] });
        }
        Object.assign(output, { width: 900, height: 500 });
        return output;
      },
    };
  }

  test("after MAX_LAYOUT_RUNS (6) runs it draws the latest run with the fewest, with that run's detour room", async () => {
    // The children lie below the title with one or two levels of detour room, the others not.
    expect(textWidth).toBeGreaterThanOrEqual(150);
    expect(textWidth).toBeLessThan(450);
    expect(nodeSize(children[0] ?? zone).width + 12).toBeGreaterThan(textWidth);
    const inputs: ElkNode[] = [];
    const laidOut = await layoutView(graph, { engine: engine(inputs) });
    expect(inputs).toHaveLength(6);
    const padding = (run: number) =>
      inputs[run - 1]?.children?.find((child) => child.id === "element:zone")?.layoutOptions?.[
        "elk.padding"
      ];
    // Run 2 had one detour level, runs 3 to 6 two.
    expect(new Set([padding(1), padding(2), padding(3)]).size).toBe(3);
    expect(padding(6)).toBe(padding(3));
    // Runs 1 and 2 leave no edge pointing up: the latest of them, run 2, is drawn, with its one
    // level of detour room (8 px lanes: 16 px beside the card and above it), not run 6's two.
    const box = (id: string) => laidOut.nodes.find((candidate) => candidate.id === id)?.layout;
    expect(box("element:zone")).toEqual({ x: 16, y: 216, width: 568, height: 284 });
    expect(children.map((child) => box(child.id)?.x)).toEqual([40, 80, 120]);
    // x → y as run 2 had it (not turned), from x's centre to y's.
    expect(laidOut.edges.find((candidate) => candidate.id === xy)?.layout?.points).toEqual([
      { x: 800, y: 50 },
      { x: 800, y: 350 },
    ]);
    // The card needs two levels for its three detours and has one: the layout says so.
    expect(laidOut.layout?.uncleared).toEqual(["element:zone"]);
  });
});

describe("a landscape's two layerings compared after detour room", () => {
  // As above: a card with a long title over three children, each used by a system above it, and
  // two departments x and y with one system each and an edge x → y. ELK's own layering puts x and
  // y in one band; the rows (`rows.ts`) put y one row below x.
  const zone = { ...node("element:zone"), label: "Fertigungsnetz Werk A" };
  const children = ["m1", "m2", "m3"].map((name) => ({
    ...node(`element:zone.${name}`, "element:zone"),
    label: `Montagezelle mit Schweißroboter ${name}`,
  }));
  const users = ["a", "b", "c"].map((name) => node(`element:${name}`));
  const graph: ViewGraph = {
    ...graphOf(
      [zone, ...children, ...users, node("element:x", "group:x"), node("element:y", "group:y")],
      [
        ...users.map((user, i) => edge(user.id, children[i]?.id ?? "")),
        edge("element:x", "element:y"),
      ],
      [group("group:x"), group("group:y")],
    ),
    type: "landscape",
  };
  const partition = (input: ElkNode, id: string) =>
    input.children?.find((child) => child.id === id)?.layoutOptions?.["elk.partitioning.partition"];
  const isRows = (input: ElkNode) => partition(input, "group:x") !== partition(input, "group:y");
  const noRoom = compoundPadding(0, false, COMPOUND_HEADER_HEIGHT);

  /**
   * In the layering `roomFor`, the card's children lie below its title, so their routes go around
   * the header and the card needs detour room: 1200 × 800 px without it (zoom 0.92 on the
   * 1104 × 756 canvas), 1200 × 1400 with it (0.54). The other layering puts the children beside
   * the title and needs no room: 1500 × 1000 in rows (0.74), 1480 × 1000 in bands (0.75), so the
   * drawn width tells the layerings apart. Routes run straight down.
   */
  function engine(roomFor: "rows" | "bands", inputs: ElkNode[]): LayoutEngine {
    return {
      layout: async (input) => {
        inputs.push(copy(input));
        const output = copy(input);
        const room = isRows(input) === (roomFor === "rows");
        const card = output.children?.find((child) => child.id === "element:zone");
        const roomy = card?.layoutOptions?.["elk.padding"] !== noRoom;
        const xs = room ? [40, 80, 120] : [450, 500, 550];
        const centres = new Map<string, { x: number; y: number }>();
        const place = (shape: ElkNode, x: number, y: number, width: number, height: number) => {
          Object.assign(shape, { x, y, width, height });
          centres.set(shape.id, { x: x + width / 2, y: y + height / 2 });
        };
        for (const child of output.children ?? []) {
          if (child.id === "element:zone") {
            place(child, 0, 200, 600, 300);
            for (const [i, member] of (child.children ?? []).entries()) {
              place(member, xs[i] ?? 0, 400, 30, 30);
            }
          } else if (child.id.startsWith("group:")) {
            place(child, 700, child.id === "group:x" ? 0 : 300, 200, 100);
            for (const member of child.children ?? []) {
              place(member, 750, (child.y ?? 0) + 30, 100, 40);
            }
          } else {
            const i = ["element:a", "element:b", "element:c"].indexOf(child.id);
            place(child, xs[i] ?? 0, 0, 30, 40);
          }
        }
        for (const elk of output.edges ?? []) {
          const from = centres.get(elk.sources[0] ?? "") ?? { x: 0, y: 0 };
          const to = centres.get(elk.targets[0] ?? "") ?? { x: 0, y: 0 };
          const down = elk.id !== "edge:uses:element:x|element:y";
          const startPoint = down ? { x: from.x, y: 40 } : from;
          const endPoint = down ? { x: to.x, y: 400 } : to;
          Object.assign(elk, { sections: [{ id: `${elk.id}#0`, startPoint, endPoint }] });
        }
        const size = room ? [1200, roomy ? 1400 : 800] : [isRows(input) ? 1500 : 1480, 1000];
        Object.assign(output, { width: size[0], height: size[1] });
        return output;
      },
    };
  }

  test("the rows zoom out less before their detour room but more after it: ELK's own layering is drawn", async () => {
    const inputs: ElkNode[] = [];
    const laidOut = await layoutView(graph, { engine: engine("rows", inputs) });
    // Both layerings ran, the rows with a further run for the card's room.
    expect(inputs.filter(isRows).length).toBeGreaterThan(1);
    expect(inputs.some((input) => !isRows(input))).toBe(true);
    expect(laidOut.layout).toMatchObject({ width: 1480, height: 1000 });
    expect(laidOut.layout?.uncleared).toBeUndefined();
  });

  test("ELK's own layering zooms out less before its detour room but more after it: the rows are drawn", async () => {
    const laidOut = await layoutView(graph, { engine: engine("bands", []) });
    expect(laidOut.layout).toMatchObject({ width: 1500, height: 1000 });
    expect(laidOut.layout?.uncleared).toBeUndefined();
  });
});

describe("detour room in the first run for children below the header text", () => {
  // A card with a long title over narrow children, each used by a system above the card. A route
  // into a child below the title must go around the header: the card gets that room from the
  // first ELK run, and no further run is needed for it.
  const title = "Fertigungsnetz Werk A";

  /**
   * Draws the card at (0, 200), as wide as its minimum width (`elk.nodeSize.minimum`, transposed:
   * the width goes second) or wider for its children, its children `width` wide and
   * `spacing` apart, the first `start` px right of its left padding, and every user straight
   * above its child. Routes run straight down from each user
   * to its child.
   */
  function engine(inputs: ElkNode[], width: number, spacing: number, start = 0): LayoutEngine {
    return {
      layout: async (input) => {
        inputs.push(copy(input));
        const output = copy(input);
        const card = output.children?.find((child) => child.id === "element:zone");
        const padding = card?.layoutOptions?.["elk.padding"] ?? "";
        const pad = (side: string) => Number(new RegExp(`${side}=(\\d+)`).exec(padding)?.[1] ?? 0);
        const minimum = card?.layoutOptions?.["elk.nodeSize.minimum"] ?? "(0, 0)";
        const cardWidth = Number(/, (\d+)\)/.exec(minimum)?.[1] ?? 0);
        const xs = new Map<string, number>();
        let right = 0;
        for (const [i, member] of (card?.children ?? []).entries()) {
          const x = pad("left") + start + i * (width + spacing);
          right = x + width + pad("right");
          Object.assign(member, { x, y: 200 + pad("top"), width, height: 40 });
          xs.set(member.id, x);
        }
        Object.assign(card ?? {}, {
          x: 0,
          y: 200,
          width: Math.max(cardWidth, right),
          height: pad("top") + 52,
        });
        for (const user of output.children ?? []) {
          if (user.id === "element:zone") continue;
          const x = xs.get(user.id.replace("element:", "element:zone.")) ?? 0;
          Object.assign(user, { x, y: 0, width, height: 40 });
        }
        for (const edge of output.edges ?? []) {
          const x = (xs.get(edge.targets[0] ?? "") ?? 0) + width / 2;
          const endPoint = { x, y: 200 + pad("top") };
          Object.assign(edge, {
            sections: [{ id: `${edge.id}#0`, startPoint: { x, y: 40 }, endPoint }],
          });
        }
        Object.assign(output, { width: 1000, height: 400 });
        return output;
      },
    };
  }

  function cardGraph(children: readonly ViewNode[]): ViewGraph {
    const zone = { ...node("element:zone"), label: title };
    const names = children.map((child) => child.id.replace("element:zone.", ""));
    const users = names.map((name) => node(`element:${name}`));
    const uses = names.map((name) => edge(`element:${name}`, `element:zone.${name}`));
    return graphOf([zone, ...children, ...users], uses);
  }

  const child = (name: string, label?: string): ViewNode => ({
    ...node(`element:zone.${name}`, "element:zone"),
    ...(label === undefined ? {} : { label }),
  });

  const padding = (input: ElkNode | undefined) =>
    input?.children?.find((candidate) => candidate.id === "element:zone")?.layoutOptions?.[
      "elk.padding"
    ];

  test("every child below the text: a level per two routes into them, in the first run", async () => {
    // One child of 112 px (the narrowest card) fits below the title: its route goes around the
    // header.
    const inputs: ElkNode[] = [];
    const laidOut = await layoutView(cardGraph([child("a")]), { engine: engine(inputs, 30, 20) });
    expect(inputs).toHaveLength(1);
    expect(padding(inputs[0])).toBe(compoundPadding(1, false, COMPOUND_HEADER_HEIGHT));
    expectRoutesClearOfHeaders(laidOut);
    expect(laidOut.layout?.uncleared).toBeUndefined();
  });

  test("each child below the text as the leftmost one: room for the leftmost child's routes", async () => {
    // Three children do not fit side by side below the title, but each would lie below it as the
    // leftmost one: the card gets one level from the first run (the leftmost child's route).
    // Here ELK puts the other two beside the title, so they need no more.
    const inputs: ElkNode[] = [];
    const laidOut = await layoutView(cardGraph([child("a"), child("b"), child("c")]), {
      engine: engine(inputs, 30, 250),
    });
    expect(inputs).toHaveLength(1);
    expect(padding(inputs[0])).toBe(compoundPadding(1, false, COMPOUND_HEADER_HEIGHT));
    expectRoutesClearOfHeaders(laidOut);
    expect(laidOut.layout?.uncleared).toBeUndefined();
  });

  test("a child too wide to lie below the text: room only when a route needs it", async () => {
    // As wide as the title, the child may lie beside it; here ELK puts it there (300 px from the
    // card's inset), and its route stays as ELK laid it out.
    const wide = child("a", "Montagezelle mit Schweißroboter");
    expect(nodeSize(wide).width + 12).toBeGreaterThan(
      compoundHeaderBoxes({ ...node("element:zone"), label: title }, [], {
        x: 0,
        y: 0,
        width: 1000,
        height: 300,
      })[0]?.width ?? 0,
    );
    const inputs: ElkNode[] = [];
    await layoutView(cardGraph([wide]), { engine: engine(inputs, 30, 0, 300) });
    expect(inputs).toHaveLength(1);
    expect(padding(inputs[0])).toBe(compoundPadding(0, false, COMPOUND_HEADER_HEIGHT));
  });
});

describe("routes in whole px stay exactly orthogonal", () => {
  test("a point takes the coordinate it shares with the point before, rounded only once", async () => {
    // ELK's ends of one vertical can differ by a fraction: 439.5 and 439.4999 rounded on their
    // own are 440 and 439, a 1 px diagonal jog (seen in L1 Einkauf by site, Management).
    const graph = graphOf([node("element:a"), node("element:b")], [edge("element:a", "element:b")]);
    const engine: LayoutEngine = {
      layout: async (input) => {
        const output = copy(input);
        const [a, b] = output.children ?? [];
        Object.assign(a ?? {}, { x: 400, y: 0, width: 80, height: 40 });
        Object.assign(b ?? {}, { x: 560, y: 100, width: 80, height: 40 });
        const [elk] = output.edges ?? [];
        Object.assign(elk ?? {}, {
          sections: [
            {
              id: "s0",
              startPoint: { x: 439.5, y: 40 },
              bendPoints: [
                { x: 439.4999, y: 70.5 },
                { x: 600.2, y: 70.4999 },
                { x: 600.4, y: 70.5001 },
              ],
              endPoint: { x: 600.4, y: 100 },
            },
          ],
        });
        Object.assign(output, { width: 700, height: 200 });
        return output;
      },
    };
    const laidOut = await layoutView(graph, { engine });
    expect(laidOut.edges[0]?.layout?.points).toEqual([
      { x: 440, y: 40 },
      { x: 440, y: 71 },
      { x: 600, y: 71 },
      { x: 600, y: 100 },
    ]);
  });
});
