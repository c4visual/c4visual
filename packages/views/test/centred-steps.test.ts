/**
 * The steps of the centred arrangement (`src/layout/centred/`), each on its own on a small
 * hand-made graph: `test/centred.test.ts` checks the whole drawing. Every unit is a card of
 * 100 × 40, so no layout run is needed; the steps that lay out the units get a stub.
 */

import type { ElementKey } from "@c4visual/model";
import type { ViewBox, ViewEdge, ViewGraph, ViewNode, ViewPoint } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { type CentredContext, centredContext } from "../src/layout/centred/context";
import {
  arcs,
  type Channelled,
  channels,
  linesOnTheirWays,
  type Strip,
} from "../src/layout/centred/lines";
import { type CentredPlan, placeUnits } from "../src/layout/centred/placement";
import { type EndSides, portOf, spreadPorts } from "../src/layout/centred/ports";
import { type Scene, sceneOf } from "../src/layout/centred/scene";
import { balancedSides, baseGaps } from "../src/layout/centred/sides";
import { type LayoutPart, laidOutUnits, laneOrders, type Unit } from "../src/layout/centred/units";
import { crosses, segmentsOf } from "../src/layout/geometry";
import type { Port, Side } from "../src/layout/grid-route";
import { nodeSize } from "../src/layout/sizes";

const CARD = { width: 100, height: 40 };

/** A graph of cards (`lane/card` lies in a lane) and lines (`a>b`), focused on `focus`. */
function graphOf(focus: string, cards: readonly string[], lines: readonly string[]): ViewGraph {
  const laneIds = [...new Set(cards.filter((id) => id.includes("/")).map((id) => laneOf(id)))];
  return {
    type: "landscape",
    nodes: cards.map(
      (id): ViewNode => ({
        id,
        element: `element:${id}` as ElementKey,
        kind: "system",
        label: id,
        ...(id.includes("/") ? { parent: laneOf(id) } : {}),
        ...(id === focus ? { emphasis: "focus" as const } : {}),
        status: [],
        details: {},
      }),
    ),
    edges: lines.map((id): ViewEdge => {
      const [source, target] = id.split(">") as [string, string];
      return {
        id,
        kind: "interface",
        source,
        target,
        elements: [],
        bidirectional: false,
        status: [],
        details: {},
      };
    }),
    groups: laneIds.map((id) => ({
      id,
      kind: "department",
      label: { text: id },
      ...(id === focus ? { emphasis: "focus" as const } : {}),
    })),
    badges: [],
    legend: [],
  };
}

const laneOf = (id: string) => id.slice(0, id.indexOf("/"));

function contextOf(graph: ViewGraph): CentredContext {
  const context = centredContext(graph, undefined);
  if (context === undefined) throw new Error("no centred context");
  return context;
}

/** The plan of a graph: every unit `CARD` large, every lane in the order of its ids. */
function planOf(graph: ViewGraph): CentredPlan {
  const context = contextOf(graph);
  const box: ViewBox = { x: 0, y: 0, ...CARD };
  const units = new Map(
    context.unitIds.map((id): [string, Unit] => [
      id,
      {
        graph: {
          ...graph,
          nodes: graph.nodes
            .filter((node) => node.id === id)
            .map((node) => ({ ...node, layout: box })),
          groups: [],
          edges: [],
        },
        box,
      },
    ]),
  );
  const laneOrder = new Map(
    [...context.lanes].map((lane) => [
      lane,
      new Map(context.unitsIn(lane).map((unit, i) => [unit, i])),
    ]),
  );
  return { context, units, laneOrder, sides: balancedSides(context) };
}

function sceneOfGraph(graph: ViewGraph): Scene {
  const plan = planOf(graph);
  return sceneOf(plan, placeUnits(plan, baseGaps(plan.context, plan.sides)));
}

const numbered = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${String(i).padStart(2, "0")}`);

describe("which views are centred (centredContext)", () => {
  const star = (count: number, focus = "hub") => {
    const others = numbered("s", count);
    return graphOf(
      focus,
      ["hub", ...others],
      others.map((id) => `hub>${id}`),
    );
  };

  test("one with a focus and something around it, up to 30 lines at the focus", () => {
    expect(centredContext(star(30), undefined)?.between).toHaveLength(30);
    expect(centredContext(star(31), undefined)).toBeUndefined();
    expect(centredContext(star(3, "nothing"), undefined)).toBeUndefined();
    expect(centredContext(star(0), undefined)).toBeUndefined();
  });

  test("a view of more than 64 units stays layered", () => {
    const of = (count: number) => graphOf("hub", ["hub", ...numbered("s", count - 1)], []);
    expect(centredContext(of(64), undefined)?.unitIds).toHaveLength(64);
    expect(centredContext(of(65), undefined)).toBeUndefined();
  });

  test("a lane is a block of its cards, a card in a card belongs to its unit", () => {
    const graph = graphOf("a/x", ["a/x", "a/y", "b"], ["a/y>a/x", "b>a/x"]);
    const child: ViewNode = { ...(graph.nodes[0] as ViewNode), id: "part", parent: "b" };
    const context = contextOf({ ...graph, nodes: [...graph.nodes, child] });
    expect(context.unitIds).toEqual(["a/x", "a/y", "b"]);
    expect(context.unitOfEnd("part")).toBe("b");
    expect(context.focusBlock).toBe("a");
    expect(context.mates).toEqual(["a/y"]);
    expect(context.outer).toEqual(["b"]);
  });
});

/** A layout that gives every item the box `boxes` has for it, and keeps the parts it got. */
function stubLayout(boxes: Readonly<Record<string, ViewBox>>) {
  const parts: ViewGraph[] = [];
  const placed = <T extends { readonly id: string }>(item: T): T => {
    const layout = boxes[item.id];
    return layout === undefined ? item : { ...item, layout };
  };
  const layout: LayoutPart = async (part) => {
    parts.push(part);
    return { ...part, nodes: part.nodes.map(placed), groups: part.groups.map(placed) };
  };
  return { layout, parts };
}

const idsOf = (items: readonly { readonly id: string }[]) => items.map((item) => item.id);

describe("the units laid out (laidOutUnits)", () => {
  /** A lane's card `l/hub` with a child, a collapsed group `far` and a card `b`. */
  const graph = (): ViewGraph => {
    const base = graphOf("l/hub", ["l/hub", "b"], ["b>l/hub", "part>l/hub", "far>b"]);
    const [hub] = base.nodes as [ViewNode];
    return {
      ...base,
      nodes: [...base.nodes, { ...hub, id: "part", parent: "l/hub", emphasis: undefined }],
      groups: [
        ...base.groups,
        {
          id: "far",
          kind: "department",
          label: { text: "far" },
          collapsed: { counts: [] },
        },
      ],
      badges: ["l/hub", "part>l/hub", "b"].map((target) => ({
        id: `badge:${target}`,
        target,
        kind: "finding",
        code: "C4V-SYS-001",
        severity: "warning",
        count: 1,
        label: { key: "views.badge.finding" },
      })),
    };
  };
  const boxes = {
    "l/hub": { x: 5, y: 6, width: 200, height: 90 },
    part: { x: 20, y: 40, ...CARD },
    far: { x: 7, y: 8, width: 150, height: 50 },
  };

  test("each unit with what lies in it, and its own box in its sub-view", async () => {
    const { layout, parts } = stubLayout(boxes);
    const units = await laidOutUnits(contextOf(graph()), layout);
    expect([...(units?.keys() ?? [])]).toEqual(["b", "far", "l/hub"]);
    expect(units?.get("l/hub")?.box).toEqual(boxes["l/hub"]);
    expect(units?.get("far")?.box).toEqual(boxes.far);
    const [far, hub] = parts as [ViewGraph, ViewGraph];
    expect([idsOf(far.nodes), idsOf(far.groups), idsOf(far.edges)]).toEqual([[], ["far"], []]);
    // The card without its lane, with its child, the line between the two and their badges.
    expect(hub.nodes.map(({ id, parent }) => [id, parent])).toEqual([
      ["l/hub", undefined],
      ["part", "l/hub"],
    ]);
    expect([idsOf(hub.groups), idsOf(hub.edges)]).toEqual([[], ["part>l/hub"]]);
    expect(idsOf(hub.badges)).toEqual(["badge:l/hub", "badge:part>l/hub"]);
  });

  test("a card without children needs no layout run", async () => {
    const { layout, parts } = stubLayout(boxes);
    const context = contextOf(graph());
    const units = await laidOutUnits(context, layout);
    expect(parts).toHaveLength(2);
    const card = context.graph.nodes.find((node) => node.id === "b") as ViewNode;
    const size = nodeSize(card, context.badgesOf.get("b") ?? [], undefined);
    expect(units?.get("b")?.box).toEqual({ x: 0, y: 0, ...size });
  });

  test("undefined where the layout gives a unit no box", async () => {
    const { far: _far, ...rest } = boxes;
    expect(await laidOutUnits(contextOf(graph()), stubLayout(rest).layout)).toBeUndefined();
  });
});

describe("the order in a lane (laneOrders)", () => {
  const orderIn = (orders: Awaited<ReturnType<typeof laneOrders>>, lane: string) =>
    [...(orders.get(lane) ?? [])].sort(([, a], [, b]) => a - b).map(([unit]) => unit);

  test("by layer, then across, then by id where lines join more than two units", async () => {
    const cards = ["l/a", "l/b", "l/c", "l/d"];
    const graph = graphOf("hub", ["hub", ...cards], ["hub>l/a", "l/d>l/b", "l/d>l/c"]);
    const { layout, parts } = stubLayout({
      "l/a": { x: 50, y: 100, ...CARD },
      "l/b": { x: 50, y: 100, ...CARD },
      "l/c": { x: 0, y: 100, ...CARD },
      "l/d": { x: 90, y: 0, ...CARD },
    });
    const orders = await laneOrders(contextOf(graph), layout);
    expect(orderIn(orders, "l")).toEqual(["l/d", "l/c", "l/a", "l/b"]);
    // Laid out once, with the lane, its cards and the lines between them only.
    expect(parts).toHaveLength(1);
    const [part] = parts as [ViewGraph];
    expect([idsOf(part.nodes), idsOf(part.groups)]).toEqual([cards, ["l"]]);
    expect(idsOf(part.edges)).toEqual(["l/d>l/b", "l/d>l/c"]);
  });

  test("by id without a layout run for two units, or without a line between them", async () => {
    const { layout, parts } = stubLayout({});
    const cards = ["hub", "two/b", "two/a", "free/c", "free/b", "free/a"];
    const lines = ["two/b>two/a", "hub>two/a", "hub>free/c"];
    const orders = await laneOrders(contextOf(graphOf("hub", cards, lines)), layout);
    expect(parts).toEqual([]);
    expect(orderIn(orders, "two")).toEqual(["two/a", "two/b"]);
    expect(orderIn(orders, "free")).toEqual(["free/a", "free/b", "free/c"]);
  });
});

describe("the sides of the neighbours (balancedSides)", () => {
  test("lines into the focus above, lines from it below, in equal halves", () => {
    const { blocks, preference } = balancedSides(
      contextOf(graphOf("hub", ["hub", "a", "b", "c", "d"], ["a>hub", "b>hub", "hub>c", "hub>d"])),
    );
    expect(blocks).toEqual({ top: ["a", "b"], bottom: ["c", "d"], left: [], right: [] });
    expect([preference("a"), preference("c")]).toEqual([1, -1]);
  });

  test("halves stay equal where most lines go one way", () => {
    const { blocks } = balancedSides(
      contextOf(graphOf("hub", ["hub", "a", "b", "c", "d"], ["a>hub", "b>hub", "c>hub", "d>hub"])),
    );
    expect(blocks.top).toEqual(["a", "b"]);
    expect(blocks.bottom).toEqual(["c", "d"]);
  });

  test("a half of three hands its last to the side of a lone focused card", () => {
    const cards = ["a", "b", "c", "d", "e", "f"];
    const lines = ["a>hub", "b>hub", "c>hub", "hub>d", "hub>e", "hub>f"];
    const { blocks } = balancedSides(contextOf(graphOf("hub", ["hub", ...cards], lines)));
    expect(blocks).toEqual({ top: ["a", "b"], left: ["c"], bottom: ["d", "e"], right: ["f"] });
  });

  test("a focused card's lane mates stand left (into it) and right (from it)", () => {
    const { leftMates, rightMates, blocks } = balancedSides(
      contextOf(
        graphOf("l/hub", ["l/hub", "l/in", "l/out", "a"], ["l/in>l/hub", "l/hub>l/out", "a>l/hub"]),
      ),
    );
    expect([leftMates, rightMates]).toEqual([["l/in"], ["l/out"]]);
    expect(blocks.top).toEqual(["a"]);
  });
});

describe("the places (placeUnits)", () => {
  test("a lone focused card with the rows above and below centred on it", () => {
    const plan = planOf(
      graphOf("hub", ["hub", "a", "b", "c", "d"], ["a>hub", "b>hub", "hub>c", "hub>d"]),
    );
    const gaps = baseGaps(plan.context, plan.sides);
    const { at, focusBox } = placeUnits(plan, gaps);
    expect(focusBox).toEqual({ x: 0, y: 0, ...CARD });
    expect(at.get("a")).toEqual({ x: -70, y: -gaps.top - CARD.height });
    expect(at.get("b")).toEqual({ x: 70, y: -gaps.top - CARD.height });
    expect(at.get("c")).toEqual({ x: -70, y: CARD.height + gaps.bottom });
    expect(at.get("d")).toEqual({ x: 70, y: CARD.height + gaps.bottom });
  });

  test("a lane holds at most six units in a row, all inside its box", () => {
    const cards = numbered("lane/", 8);
    const plan = planOf(graphOf("hub", ["hub", ...cards], [`${cards[0]}>hub`]));
    const { at, laneBoxes } = placeUnits(plan, baseGaps(plan.context, plan.sides));
    const lane = laneBoxes.get("lane") as ViewBox;
    const rows = new Map<number, number>();
    for (const id of cards) {
      const { x, y } = at.get(id) as ViewPoint;
      rows.set(y, (rows.get(y) ?? 0) + 1);
      expect(x).toBeGreaterThan(lane.x);
      expect(x + CARD.width).toBeLessThan(lane.x + lane.width);
      expect(y).toBeGreaterThan(lane.y);
      expect(y + CARD.height).toBeLessThan(lane.y + lane.height);
    }
    expect([...rows.values()]).toEqual([6, 2]);
  });

  test("a focused lane's units are reordered by where their lines go", () => {
    // p and r have lines with the outer two units, q and s with the middle one: by id those lines
    // would cross, so the outer two move together.
    const plan = planOf(
      graphOf(
        "l",
        ["l/a", "l/b", "l/c", "p", "q", "r", "s"],
        ["p>l/a", "p>l/c", "q>l/b", "l/a>r", "l/c>r", "l/b>s"],
      ),
    );
    const { at } = placeUnits(plan, baseGaps(plan.context, plan.sides));
    const x = (id: string) => (at.get(id) as ViewPoint).x;
    expect(["l/a", "l/b", "l/c"].sort((a, b) => x(a) - x(b))).toEqual(["l/a", "l/c", "l/b"]);
  });

  test("lines between units of a lane that are not side by side get a band on its far side", () => {
    const lines = ["l/a>hub", "l/a>l/b", "l/a>l/c"];
    const plan = planOf(graphOf("hub", ["hub", "l/a", "l/b", "l/c"], lines));
    const { bands, innerSides, at } = placeUnits(plan, baseGaps(plan.context, plan.sides));
    expect(innerSides.get("l/a>l/b")).toEqual(["right", "left"]);
    expect(innerSides.get("l/a>l/c")).toEqual(["top", "top"]);
    expect(bands).toHaveLength(1);
    expect(bands[0]?.to).toBe(at.get("l/a")?.y);
  });
});

describe("the ends of the lines (spreadPorts)", () => {
  // c stands beside another card in its lane, so not right below the focus.
  const scene = sceneOfGraph(
    graphOf("hub", ["hub", "a", "b", "l/c", "l/x"], ["a>hub", "b>hub", "hub>l/c"]),
  );
  const down: EndSides = { from: "bottom", to: "top" };
  const chosen = new Map(scene.lines.map((line) => [line.edge.id, down]));
  const ports = spreadPorts(scene, chosen, new Map());
  const port = (id: string, end: "from" | "to") =>
    portOf(ports, scene.lines.find((line) => line.edge.id === id) as Scene["lines"][number], end);

  test("two lines on one side spread over it in the order of their other ends", () => {
    const [a, b] = [port("a>hub", "to").point, port("b>hub", "to").point];
    const left = (id: string) => scene.items.boxes.get(id)?.x ?? Number.NaN;
    expect([a.y, b.y]).toEqual([0, 0]);
    expect(Math.sign(a.x - b.x)).toBe(Math.sign(left("a") - left("b")));
    for (const { x } of [a, b]) {
      expect(x).toBeGreaterThan(12);
      expect(x).toBeLessThan(CARD.width - 12);
    }
  });

  test("a line alone on two facing sides runs straight, in the middle of what they share", () => {
    const hub = scene.items.boxes.get("hub") as ViewBox;
    const c = scene.items.boxes.get("l/c") as ViewBox;
    expect(c.x).not.toBe(hub.x);
    const [low, high] = [Math.max(hub.x, c.x), Math.min(hub.x, c.x) + CARD.width];
    expect(high - low).toBeGreaterThan(24);
    expect(port("hub>l/c", "from").point.x).toBe(Math.round((low + high) / 2));
    expect(port("hub>l/c", "to").point.x).toBe(Math.round((low + high) / 2));
  });
});

describe("the ways of the lines", () => {
  const port = (x: number, y: number, side: Side): Port => ({ point: { x, y }, side });
  const strip: Strip = {
    axis: "y",
    lo: 0,
    hi: 100,
    near: "top",
    far: "focus",
    out: "bottom",
    into: "top",
  };
  const across = (id: string, from: number, to: number, forward = true): Channelled => ({
    id,
    a: port(from, 0, "bottom"),
    b: port(to, 100, "top"),
    forward,
  });

  test("lines across a gap take channels of their own and never cross (channels)", () => {
    // Fanned in from both sides, in the order of their ends on both sides.
    const members = [
      across("a", 0, 100),
      across("b", 50, 120),
      across("c", 140, 140),
      across("d", 300, 160),
      across("e", 350, 180),
    ];
    const ways = [...channels(members, strip).values()].map((way) => segmentsOf(way));
    for (const [i, one] of ways.entries())
      for (const other of ways.slice(i + 1))
        for (const s of one) for (const t of other) expect(crosses(s, t)).toBe(false);
    // The straight one needs no channel.
    expect(ways[2]).toHaveLength(1);
  });

  test("a line from the far side runs the other way along its channel", () => {
    const way = channels([across("a", 0, 80, false)], strip).get("a");
    expect(way?.[0]).toEqual({ x: 80, y: 100 });
    expect(way?.at(-1)).toEqual({ x: 0, y: 0 });
  });

  test("a longer arc lies outside the shorter ones it overlaps (arcs)", () => {
    const arc = (id: string, from: number, to: number): Channelled => ({
      id,
      a: port(from, 100, "top"),
      b: port(to, 100, "top"),
      forward: true,
    });
    const ways = arcs(
      [arc("long", 0, 300), arc("short", 100, 200), arc("apart", 400, 500)],
      { from: 0, to: 100, far: "top" },
      () => 12,
    );
    const height = (id: string) => ways.get(id)?.[1]?.y ?? Number.NaN;
    expect(height("long")).toBe(height("short") - 12);
    expect(height("apart")).toBe(height("short"));
  });

  test("every line has a way of its own; without work left the others take a plain shape", () => {
    // `a>d` passes the focus, so no channel holds it.
    const scene = sceneOfGraph(
      graphOf("hub", ["hub", "a", "b", "c", "d"], ["a>hub", "b>hub", "hub>c", "hub>d", "a>d"]),
    );
    const work = { spent: 0 };
    const laid = linesOnTheirWays(scene, work);
    expect([...laid.routes.keys()].sort()).toEqual(scene.lines.map((line) => line.edge.id));
    expect(laid.problems).toBe(0);
    expect(work.spent).toBeGreaterThan(0);
    const spent = { spent: Number.MAX_SAFE_INTEGER };
    const plain = linesOnTheirWays(scene, spent);
    expect(plain.problems).toBeGreaterThan(0);
    expect(plain.routes.size).toBe(scene.lines.length);
    expect(spent.spent).toBe(Number.MAX_SAFE_INTEGER);
  });
});
