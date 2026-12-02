import type { ElementKey, ElementKind } from "@c4visual/model";
import {
  COMPOUND_HEADER_HEIGHT,
  layoutView,
  type ViewBadge,
  type ViewBox,
  type ViewEdge,
  type ViewGraph,
  type ViewNode,
  type ViewPoint,
} from "@c4visual/views";
import { beforeAll, describe, expect, test } from "vitest";
import {
  assignDetours,
  cardBox,
  childrenBelowText,
  clearHeaders,
  DETOUR_BUDGET,
  type DetourCard,
  type ElkRoute,
  type Entry,
  type Surroundings,
} from "../src/layout/header-detours";
import { compoundHeaderBoxes } from "../src/layout/sizes";
import {
  expectLabelsBesideRoutes,
  expectRoutesBetweenEndpoints,
  expectRoutesClearOf,
  expectRoutesClearOfHeaders,
  routeCrossings,
} from "./layout-checks";
import { warmUpLayout } from "./warm-up";

// Routes into the children of a compound element card keep its header text free,
// on tiny hand-built graphs: the example views are covered by test/layout.test.ts and the size
// budget. Loading ELK and its first run go into the hook: every case lays its own
// graph out, so the first one paid for both.
beforeAll(warmUpLayout);

function node(id: string, kind: ElementKind, parent?: string, label?: string): ViewNode {
  return {
    id,
    element: id as ElementKey,
    kind,
    label: label ?? id.replace("element:", ""),
    ...(parent === undefined ? {} : { parent }),
    status: [],
    details: {},
  };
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
  badges: readonly ViewBadge[] = [],
): ViewGraph {
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // A system with parts is the view's focus, as at L3: only there do routes reach its parts; in
  // every other view a line to a part ends at the system's border (`drawnEnds`, 2026-11-16).
  const parents = new Set(nodes.map((n) => n.parent));
  const focused = nodes.map(
    (n): ViewNode => (n.kind === "system" && parents.has(n.id) ? { ...n, emphasis: "focus" } : n),
  );
  return {
    type: "landscape",
    nodes: [...focused].sort(byId),
    edges: [...edges].sort(byId),
    groups: [],
    badges: [...badges].sort(byId),
    legend: [],
  };
}

function segments(points: readonly ViewPoint[]): [ViewPoint, ViewPoint][] {
  return points.slice(1).map((point, i) => [points[i] as ViewPoint, point]);
}

/** Whether two orthogonal routes cross or run on top of each other. */
function routesMeet(a: readonly ViewPoint[], b: readonly ViewPoint[]): boolean {
  for (const [p, q] of segments(a)) {
    for (const [r, s] of segments(b)) {
      const x1 = Math.max(Math.min(p.x, q.x), Math.min(r.x, s.x));
      const x2 = Math.min(Math.max(p.x, q.x), Math.max(r.x, s.x));
      const y1 = Math.max(Math.min(p.y, q.y), Math.min(r.y, s.y));
      const y2 = Math.min(Math.max(p.y, q.y), Math.max(r.y, s.y));
      if (x1 <= x2 && y1 <= y2) return true;
    }
  }
  return false;
}

function boxOf(graph: ViewGraph, id: string) {
  const box = graph.nodes.find((candidate) => candidate.id === id)?.layout;
  if (box === undefined) throw new Error(`${id} has no layout`);
  return box;
}

function routeOf(graph: ViewGraph, id: string): readonly ViewPoint[] {
  return graph.edges.find((candidate) => candidate.id === id)?.layout?.points ?? [];
}

/** The part of a route at or below `y`, from where it first gets there. */
function below(route: readonly ViewPoint[], y: number): readonly ViewPoint[] {
  const start = route.findIndex((point, i) => point.y >= y || (route[i + 1]?.y ?? y) >= y);
  return route.slice(start);
}

/** Every route that ends in a node ends on its top edge, coming down. */
function expectEndsOnTop(graph: ViewGraph, ids: readonly string[]): void {
  for (const id of ids) {
    const route = routeOf(graph, id);
    const target = graph.edges.find((candidate) => candidate.id === id)?.target ?? "";
    const box = boxOf(graph, target);
    const [before, end] = route.slice(-2);
    expect(end?.y, id).toBe(box.y);
    expect(end?.x, id).toBeGreaterThan(box.x);
    expect(end?.x, id).toBeLessThan(box.x + box.width);
    expect(before?.x, id).toBe(end?.x);
    expect(before?.y ?? 0, id).toBeLessThan(box.y);
  }
}

/** The right edge of a card's header text box, as the layout and the checks compute it. */
function textRight(graph: ViewGraph, id: string): number {
  const card = graph.nodes.find((candidate) => candidate.id === id);
  if (card?.layout === undefined) throw new Error(`${id} has no layout`);
  const [text] = compoundHeaderBoxes(card, [], card.layout);
  return (text?.x ?? 0) + (text?.width ?? 0);
}

describe("children that lie below the header text however ELK places them", () => {
  // A card 228 px wide (its minimum), its text as wide, 12 px inset, children 20 px apart.
  test("every child: they fit side by side within the card and the text reaches its right inset", () => {
    expect(childrenBelowText(228, 228, [166], 20)).toBe("every");
    expect(childrenBelowText(228, 216, [90, 90], 20)).toBe("every");
  });

  test("the leftmost child: each one would lie below the text at the card's left inset", () => {
    // Side by side they are wider than the card (ELK then widens it), or the text ends before
    // the right inset: only the leftmost child surely lies below it.
    expect(childrenBelowText(228, 228, [214, 166], 20)).toBe("first");
    expect(childrenBelowText(300, 228, [166], 20)).toBe("first");
  });

  test("none: a child that could lie beside the text, or no children", () => {
    expect(childrenBelowText(228, 228, [214, 220], 20)).toBeUndefined();
    expect(childrenBelowText(332, 81, [176, 112], 20)).toBeUndefined();
    expect(childrenBelowText(228, 228, [], 20)).toBeUndefined();
  });
});

describe("a card's detours are split between its sides within its levels", () => {
  // A card drawn from x 0 to 400 (its laid-out box with the detour room around it); a route comes
  // straight down at `x` onto a child below the header at the same x.
  const card = (levels: number): DetourCard => {
    const room = 8 * (levels + 1);
    const outer = { x: -room, y: 100, width: 400 + 2 * room, height: 200 };
    return {
      id: "element:erp",
      outer,
      card: cardBox(outer, levels, false),
      levels,
      header: COMPOUND_HEADER_HEIGHT,
      text: [],
    };
  };
  const entry = (route: string, x: number, at: DetourCard): Entry => ({
    route,
    card: at,
    from: 0,
    to: 1,
    px: x,
    py: 80,
    fx: x,
  });
  const sides = (detours: ReturnType<typeof assignDetours>) =>
    detours
      .map(({ entry: { route }, left, level }) => `${route} ${left ? "left" : "right"} ${level}`)
      .sort();

  test("the split with the least added route, also one that puts every detour on the right", () => {
    // Three routes near the right side, three levels: all three on the right is the cheapest;
    // the rightmost takes the outermost level.
    const erp = card(3);
    const detours = assignDetours([
      entry("a", 300, erp),
      entry("b", 340, erp),
      entry("c", 380, erp),
    ]);
    expect(sides(detours)).toEqual(["a right 0", "b right 1", "c right 2"]);
  });

  test("more routes than the levels hold: only the outermost, at most `levels` on a side", () => {
    // One level: two routes fit, the two in the middle stay as ELK laid them out.
    const erp = card(1);
    const detours = assignDetours([
      entry("a", 50, erp),
      entry("b", 150, erp),
      entry("c", 250, erp),
      entry("d", 350, erp),
    ]);
    expect(sides(detours)).toEqual(["a left 0", "d right 0"]);
    for (const detour of detours) expect(detour.level).toBeLessThan(erp.levels);
  });
});

describe("routes into compound cards keep the header text free", () => {
  // Four roles above a system with four modules, each role using one module. The leftmost
  // module lies below the system's title, the others beside it.
  const modules = ["a", "b", "c", "d"].map((name) =>
    node(`element:erp.${name}`, "module", "element:erp"),
  );
  const roles = ["a", "b", "c", "d"].map((name) => node(`role:${name}`, "role"));
  const uses = roles.map((role, i) => edge(role.id, modules[i]?.id ?? ""));
  const graph = graphOf([node("element:erp", "system"), ...modules, ...roles], uses);

  test("no route crosses the header text; every route ends on top of its module", async () => {
    const laidOut = await layoutView(graph);
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(1);
    expectEndsOnTop(
      laidOut,
      uses.map((use) => use.id),
    );
    expectRoutesBetweenEndpoints(laidOut);
    expectLabelsBesideRoutes(laidOut);
  });

  test("routes beside the text come straight down through the header; the one below it shifts past it", async () => {
    const laidOut = await layoutView(graph);
    const card = boxOf(laidOut, "element:erp");
    const right = textRight(laidOut, "element:erp");
    expect(boxOf(laidOut, "element:erp.a").x).toBeLessThan(right);
    for (const use of uses) {
      // From above the card straight down to the module: one segment inside the card.
      const inside = below(routeOf(laidOut, use.id), card.y);
      expect(inside, use.id).toHaveLength(2);
      expect(inside[0]?.x, use.id).toBe(inside[1]?.x);
      expect(inside[0]?.x ?? 0, use.id).toBeGreaterThanOrEqual(right);
    }
    for (const [i, a] of uses.entries()) {
      for (const b of uses.slice(i + 1)) {
        expect(
          routesMeet(routeOf(laidOut, a.id), routeOf(laidOut, b.id)),
          `${a.id} / ${b.id}`,
        ).toBe(false);
      }
    }
  });

  test("a card whose routes stay or shift gets no detour room", async () => {
    const laidOut = await layoutView(graph);
    const card = boxOf(laidOut, "element:erp");
    // The children sit right below the header and a child's badge room, as without routes.
    for (const module of modules) {
      expect(boxOf(laidOut, module.id).y - card.y).toBe(COMPOUND_HEADER_HEIGHT + 10);
    }
    const quiet = await layoutView(graphOf([node("element:erp", "system"), ...modules], []));
    expect(boxOf(quiet, "element:erp").width).toBe(card.width);
  });

  test("a route into a child below the text goes around the header, in room made for it", async () => {
    // A zone with a long name over one narrow asset: no part of the asset's top lies beside
    // the text, so the route from the role goes around the zone's header.
    const zone = node("element:zone", "zone", undefined, "Fertigungsnetz Werk A");
    const plc = node("element:zone.plc", "asset", "element:zone", "SPS");
    const use = edge("role:a", plc.id);
    const laidOut = await layoutView(graphOf([zone, plc, node("role:a", "role")], [use]));
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(1);
    expectEndsOnTop(laidOut, [use.id]);
    const card = boxOf(laidOut, zone.id);
    const child = boxOf(laidOut, plc.id);
    expect(child.x + child.width).toBeLessThanOrEqual(textRight(laidOut, zone.id));
    // One detour level: a lane of 8 px below the header, 8 px to the badge room.
    expect(child.y - card.y).toBe(COMPOUND_HEADER_HEIGHT + 16 + 10);
    // Down beside the card, along the lane below the header, down into the asset.
    const [corridor, lane, end] = routeOf(laidOut, use.id).slice(-3);
    expect(corridor?.x === card.x - 8 || corridor?.x === card.x + card.width + 8).toBe(true);
    expect(lane?.y).toBe(card.y + COMPOUND_HEADER_HEIGHT + 8);
    expect(corridor?.y).toBe(lane?.y);
    expect(end?.x).toBe(lane?.x);
  });

  test("an Expert card's header is 16px higher for its id line: the lane and the child move down", async () => {
    const zone = {
      ...node("element:zone", "zone", undefined, "Fertigungsnetz Werk A"),
      details: { id: "zone" },
    };
    const plc = {
      ...node("element:zone.plc", "asset", "element:zone", "SPS"),
      details: { id: "plc" },
    };
    const use = edge("role:a", plc.id);
    const laidOut = await layoutView(graphOf([zone, plc, node("role:a", "role")], [use]));
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(1);
    expectEndsOnTop(laidOut, [use.id]);
    const card = boxOf(laidOut, zone.id);
    const child = boxOf(laidOut, plc.id);
    const [text] = compoundHeaderBoxes(zone, [], card);
    expect(text?.height).toBe(COMPOUND_HEADER_HEIGHT + 16);
    expect(child.y - card.y).toBe(COMPOUND_HEADER_HEIGHT + 16 + 16 + 10);
    // the asset card itself is 16px higher too (44px for an asset)
    expect(child.height).toBe(44 + 16);
    const [, lane] = routeOf(laidOut, use.id).slice(-3);
    expect(lane?.y).toBe(card.y + COMPOUND_HEADER_HEIGHT + 16 + 8);
  });

  test("routes keep out of the card's badges too", async () => {
    const badge: ViewBadge = {
      id: "badge:element:erp:C4V-SYS-001",
      target: "element:erp",
      kind: "finding",
      code: "C4V-SYS-001",
      severity: "warning",
      count: 3,
      label: { key: "views.badge.finding", params: { code: "C4V-SYS-001", count: 3 } },
    };
    // One role, straight above the rightmost module, which lies below the badge row.
    const use = edge("role:d", "element:erp.d");
    const badged = graphOf(
      [node("element:erp", "system"), ...modules, node("role:d", "role")],
      [use],
      [badge],
    );
    const laidOut = await layoutView(badged);
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(1);
    expectEndsOnTop(laidOut, [use.id]);
    const card = boxOf(laidOut, "element:erp");
    const [, badges] = compoundHeaderBoxes(
      laidOut.nodes.find((candidate) => candidate.id === "element:erp") as ViewNode,
      [badge],
      card,
    );
    expect(boxOf(laidOut, "element:erp.d").x + 8).toBeGreaterThan(badges?.x ?? 0);
    // So the route goes around the header: its hook runs a lane above the badges (which reach
    // 10 px above the card), down beside the card, along a lane below the header.
    const [, hook, , corridor, lane] = routeOf(laidOut, use.id);
    expect(hook?.y).toBe(card.y - 16);
    expect(hook?.y ?? 0).toBeLessThan(badges?.y ?? 0);
    expect(corridor?.x).toBe(card.x + card.width + 8);
    expect(lane?.y).toBe(card.y + COMPOUND_HEADER_HEIGHT + 8);
  });

  test("is deterministic", async () => {
    expect(await layoutView(graph)).toEqual(await layoutView(graph));
  });

  test("a route to the card itself ends on the drawn card", async () => {
    const laidOut = await layoutView(
      graphOf([...graph.nodes, node("role:e", "role")], [...uses, edge("role:e", "element:erp")]),
    );
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(1);
    expectEndsOnTop(laidOut, [...uses.map((use) => use.id), "edge:uses:role:e|element:erp"]);
  });

  test("a route into a nested card keeps both headers' text free", async () => {
    const nested = graphOf(
      [
        node("element:erp", "system"),
        node("element:erp.app", "container", "element:erp"),
        node("element:erp.app.api", "component", "element:erp.app"),
        node("element:erp.app.ui", "component", "element:erp.app"),
        node("element:erp.db", "container", "element:erp"),
        node("role:a", "role"),
        node("role:b", "role"),
      ],
      [
        edge("role:a", "element:erp.app.api"),
        edge("role:b", "element:erp.app.ui"),
        edge("role:b", "element:erp.db"),
      ],
    );
    const laidOut = await layoutView(nested);
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(2);
    expectEndsOnTop(
      laidOut,
      nested.edges.map((candidate) => candidate.id),
    );
    expectRoutesBetweenEndpoints(laidOut);
  });

  test("a route that leaves a card's child upwards keeps the header text free too", async () => {
    // A PLC reports to the MES in the ISA-95 band above its zone: ELK gets the edge turned.
    const upward: ViewGraph = {
      ...graphOf(
        [
          node("element:mes", "system", "group:level:isa3"),
          node("element:zone", "zone", "group:level:ot"),
          node("element:zone.hmi", "asset", "element:zone"),
          node("element:zone.plc", "asset", "element:zone"),
        ],
        [edge("element:zone.plc", "element:mes")],
      ),
      groups: [
        { id: "group:level:isa3", kind: "level", category: "isa3", label: { key: "isa3" } },
        { id: "group:level:ot", kind: "level", category: "ot", label: { key: "ot" } },
      ],
    };
    const laidOut = await layoutView(upward);
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(1);
    expectRoutesBetweenEndpoints(laidOut);
    const route = routeOf(laidOut, "edge:uses:element:zone.plc|element:mes");
    const plc = boxOf(laidOut, "element:zone.plc");
    const mes = boxOf(laidOut, "element:mes");
    expect(mes.y + mes.height).toBeLessThan(plc.y);
    // From the top of the PLC up to the bottom of the MES, where the canvas draws the arrow.
    expect(route[0]?.y).toBe(plc.y);
    expect(route.at(-1)?.y).toBe(mes.y + mes.height);
  });
});

describe("a route that ends on a compound card itself keeps out of its badges", () => {
  const finding = (code: `C4V-${string}`, count: number): ViewBadge => ({
    id: `badge:element:erp:${code}`,
    target: "element:erp",
    kind: "finding",
    code,
    severity: "warning",
    count,
    label: { key: "views.badge.finding", params: { code, count } },
  });

  test("laid out: three roles use the system itself; the third finds no shift where ELK turns, so it turns a lane higher", async () => {
    // A wide badge row: ELK leads the routes of the two right roles down below it. The middle one
    // shifts to just left of the badges; the right one's arrival then runs along the middle one's.
    const roles = ["a", "b", "c"].map((name) => node(`role:${name}`, "role"));
    const uses = roles.map((role) => edge(role.id, "element:erp"));
    const graph = graphOf(
      [
        node("element:erp", "system", undefined, "Warenwirtschaft und Vertrieb"),
        node("element:erp.a", "module", "element:erp"),
        node("element:erp.b", "module", "element:erp"),
        ...roles,
      ],
      uses,
      [finding("C4V-SYS-001", 3), finding("C4V-SYS-002", 2)],
    );
    const laidOut = await layoutView(graph);
    expect(expectRoutesClearOfHeaders(laidOut)).toBe(1);
    expectEndsOnTop(
      laidOut,
      uses.map((use) => use.id),
    );
    expectRoutesBetweenEndpoints(laidOut);
    const erp = laidOut.nodes.find((candidate) => candidate.id === "element:erp") as ViewNode;
    const [, badges] = compoundHeaderBoxes(erp, laidOut.badges, boxOf(laidOut, erp.id));
    for (const use of uses) {
      expect(routeOf(laidOut, use.id).at(-1)?.x ?? 0, use.id).toBeLessThanOrEqual(badges?.x ?? 0);
    }
    const middle = routeOf(laidOut, uses[1]?.id ?? "");
    const right = routeOf(laidOut, uses[2]?.id ?? "");
    expect(middle.at(-1)?.x).toBe(badges?.x);
    // At least a lane above the middle one's (ELK's own spacing between them is 16 since the
    // cleaner lines of 2026-11-16).
    expect(right.at(-2)?.y ?? 0).toBeLessThanOrEqual((middle.at(-2)?.y ?? 0) - 8);
    expect(right.at(-1)?.x).toBe((badges?.x ?? 0) - 8);
  });

  // `clearHeaders` on hand-made routes: a card 400 wide at y 100 with its text on the left and
  // its badges on the right (from x 300, 10 px above the card), two roles above it.
  const card = (levels = 0): DetourCard => {
    const outer = { x: 0, y: 100, width: 400 + 32 * Math.sign(levels), height: 100 };
    const drawn = cardBox(outer, levels, true);
    return {
      id: "element:erp",
      outer,
      card: drawn,
      levels,
      header: COMPOUND_HEADER_HEIGHT,
      text: [
        { x: drawn.x, y: drawn.y, width: 200, height: COMPOUND_HEADER_HEIGHT },
        { x: drawn.x + 300, y: drawn.y - 10, width: 100, height: 20 },
      ],
    };
  };
  const route = (id: string, points: readonly ViewPoint[]): ElkRoute => ({
    id,
    source: `role:${id}`,
    target: "element:erp",
    points,
  });
  // The first route already ends just left of the badges, arriving along y 84; the second comes
  // down below the badges, arriving along the same line.
  const middle = route("b", [
    { x: 320, y: 44 },
    { x: 320, y: 84 },
    { x: 300, y: 84 },
    { x: 300, y: 100 },
  ]);
  const right = route("c", [
    { x: 380, y: 44 },
    { x: 380, y: 84 },
    { x: 360, y: 84 },
    { x: 360, y: 100 },
  ]);
  const around = (
    erp: DetourCard,
    routes: readonly ElkRoute[],
    labels: ReadonlyMap<string, ViewBox>,
  ): Surroundings => ({
    nodes: new Map([
      [erp.id, erp.card],
      ["role:b", { x: 264, y: 0, width: 112, height: 44 }],
      ["role:c", { x: 324, y: 0, width: 112, height: 44 }],
    ]),
    labels,
    labelGap: 7,
    routes,
    parents: new Map(),
  });
  /** The routes with the card's header cleared; none of them runs through its text or badges. */
  const cleared = (
    erp: DetourCard,
    routes: readonly ElkRoute[],
    labels: ReadonlyMap<string, ViewBox> = new Map(),
  ) => {
    const clearance = clearHeaders(routes, new Map([[erp.id, erp]]), around(erp, routes, labels));
    const points = (id: string) =>
      clearance.routes.get(id) ?? routes.find((candidate) => candidate.id === id)?.points ?? [];
    const graph = {
      edges: routes.map((candidate) => ({
        id: candidate.id,
        layout: { points: points(candidate.id) },
      })),
    } as unknown as ViewGraph;
    expectRoutesClearOf(
      graph,
      erp.text.map((box, i) => ({ name: i === 0 ? "text" : "badges", box })),
    );
    return { points, levels: clearance.levels };
  };

  test("no shift at ELK's height is free: the arrival turns off a lane higher, left of the badges", () => {
    const { points, levels } = cleared(card(), [middle, right]);
    expect(points("b")).toEqual(middle.points);
    // a lane higher it crosses the middle route's way down, and ends 8 px left of it
    expect(points("c")).toEqual([
      { x: 380, y: 44 },
      { x: 380, y: 76 },
      { x: 292, y: 76 },
      { x: 292, y: 100 },
    ]);
    expect(levels.size).toBe(0);
  });

  test("the pass weighs at most its budget of ways: out of it, the route stays as ELK laid it out, its card is named and asks for no room", () => {
    const erp = card();
    const routes = [middle, right];
    const clear = (budget?: number) =>
      clearHeaders(routes, new Map([[erp.id, erp]]), around(erp, routes, new Map()), budget);
    // With the default budget the right route finds its way a lane higher (the case above).
    const all = clear();
    expect(all.routes.has("c")).toBe(true);
    expect(all.crossed).toEqual([]);
    expect(all.work).toBeGreaterThan(2);
    expect(all.work).toBeLessThanOrEqual(DETOUR_BUDGET);
    // Two ways are not enough: none of the first two is free.
    const short = clear(2);
    expect(short.work).toBe(2);
    expect(short.routes.size).toBe(0);
    expect(short.crossed).toEqual([erp.id]);
    expect(short.levels.size).toBe(0);
    // The count is the pass's own work, so the same budget ends at the same place.
    expect(clear(2)).toEqual(short);
    // A budget that covers the work changes nothing.
    expect(clear(all.work)).toEqual(all);
  });

  test("the ways higher up are built only as they are weighed: a vast choice costs no more than the budget", () => {
    // A card 80 000 px wide and a route that comes from 80 000 px above it: a drop every lane
    // across the card on every level above it, about 10^8 ways, far more than memory holds. A
    // label band right of the badges blocks every drop there, so no way is free at ELK's height.
    const outer = { x: 0, y: 100, width: 80_000, height: 100 };
    const drawn = cardBox(outer, 0, true);
    const erp: DetourCard = {
      id: "element:erp",
      outer,
      card: drawn,
      levels: 0,
      header: COMPOUND_HEADER_HEIGHT,
      text: [
        { x: drawn.x, y: drawn.y, width: 200, height: COMPOUND_HEADER_HEIGHT },
        { x: drawn.x + 300, y: drawn.y - 10, width: 100, height: 20 },
      ],
    };
    const far = route("c", [{ x: 380, y: -80_000 }, ...right.points.slice(1)]);
    const routes = [middle, far];
    const labels = new Map([["band", { x: 396, y: -100, width: 80_000, height: 199 }]]);
    const budget = 30_000;
    const clearance = clearHeaders(
      routes,
      new Map([[erp.id, erp]]),
      around(erp, routes, labels),
      budget,
    );
    expect(clearance.work).toBe(budget);
    // Of those weighed, a lane higher, left of the badges (as on the small card above).
    expect(clearance.routes.get("c")).toEqual([
      { x: 380, y: -80_000 },
      { x: 380, y: 76 },
      { x: 292, y: 76 },
      { x: 292, y: 100 },
    ]);
  });

  test("nothing higher up is free either: of the ways that keep out of the header, the one least in the way", () => {
    // A label over the card's left part, from y 46 to 82, blocks every turn higher up.
    const labels = new Map([["b", { x: 100, y: 46, width: 210, height: 36 }]]);
    const { points } = cleared(card(), [middle, right], labels);
    // at ELK's height, along the middle route's arrival (the one thing in its way); not down at
    // x 300 on top of its drop too: each segment along another route counts
    expect(points("c")).toEqual([
      { x: 380, y: 44 },
      { x: 380, y: 84 },
      { x: 292, y: 84 },
      { x: 292, y: 100 },
    ]);
  });

  test("a route attached to a card with detour room ends left of its badges", () => {
    // ELK ends it on the laid-out box's top, above the drawn card's badges.
    const erp = card(1);
    expect(erp.card.x).toBe(16);
    const end = route("c", [
      { x: 400, y: 44 },
      { x: 400, y: erp.outer.y },
    ]);
    const { points } = cleared(erp, [end]);
    const badges = erp.text[1] as ViewBox;
    expect(points("c")).toEqual([
      { x: 400, y: 44 },
      { x: 400, y: erp.outer.y + 4 },
      { x: badges.x, y: erp.outer.y + 4 },
      { x: badges.x, y: erp.card.y },
    ]);
  });
});

describe("a route that ends on a card's top moves beside a drop shifted past the card's text", () => {
  // `clearHeaders` on hand-made routes: a card 400 wide at y 100, its text from x 0 to 200, a
  // module below it from y 160. The route `a` into the module comes down through the text at
  // x 150; the route `c` (a leading or interface edge) ends on the card's top above the text.
  const erp: DetourCard = {
    id: "element:erp",
    outer: { x: 0, y: 100, width: 400, height: 120 },
    card: { x: 0, y: 100, width: 400, height: 120 },
    levels: 0,
    header: COMPOUND_HEADER_HEIGHT,
    text: [{ x: 0, y: 100, width: 200, height: COMPOUND_HEADER_HEIGHT }],
  };
  const into: ElkRoute = {
    id: "a",
    source: "role:a",
    target: "element:erp.a",
    points: [
      { x: 100, y: 20 },
      { x: 100, y: 60 },
      { x: 150, y: 60 },
      { x: 150, y: 160 },
    ],
  };
  const onTop = (points: readonly ViewPoint[]): ElkRoute => ({
    id: "c",
    source: "role:c",
    target: "element:erp",
    points,
  });
  const cleared = (routes: readonly ElkRoute[]) => {
    const around: Surroundings = {
      nodes: new Map([
        [erp.id, erp.card],
        ["element:erp.a", { x: 20, y: 160, width: 360, height: 40 }],
        ["role:a", { x: 60, y: -24, width: 80, height: 44 }],
        ["role:c", { x: 260, y: -24, width: 80, height: 44 }],
      ]),
      labels: new Map(),
      labelGap: 7,
      routes,
      parents: new Map([["element:erp.a", erp.id]]),
    };
    const clearance = clearHeaders(routes, new Map([[erp.id, erp]]), around);
    const points = (id: string) =>
      clearance.routes.get(id) ?? routes.find((candidate) => candidate.id === id)?.points ?? [];
    const graph = {
      edges: routes.map((route) => ({ id: route.id, layout: { points: points(route.id) } })),
    } as unknown as ViewGraph;
    expectRoutesClearOf(graph, [{ name: "text", box: erp.text[0] as ViewBox }]);
    return { points, graph };
  };
  const shifted = [
    { x: 100, y: 20 },
    { x: 100, y: 60 },
    { x: 200, y: 60 },
    { x: 200, y: 160 },
  ];

  test("its way down moves past the shifted drop, its arrival ends above it: no crossing, no bend", () => {
    // `c` arrives from the right along y 80 and comes down at x 180, left of where `a` now drops:
    // the drop at x 200 crosses that arrival.
    const { points, graph } = cleared([
      into,
      onTop([
        { x: 300, y: 20 },
        { x: 300, y: 80 },
        { x: 180, y: 80 },
        { x: 180, y: 100 },
      ]),
    ]);
    expect(points("a")).toEqual(shifted);
    // x 204 runs alongside the drop (less than a lane apart), 212 is the nearest free way down
    expect(points("c")).toEqual([
      { x: 300, y: 20 },
      { x: 300, y: 80 },
      { x: 212, y: 80 },
      { x: 212, y: 100 },
    ]);
    expect(routeCrossings(graph)).toBe(0);
  });

  test("a route that comes straight down onto the card stays: moving it would add bends", () => {
    const straight = [
      { x: 180, y: 20 },
      { x: 180, y: 100 },
    ];
    const { points, graph } = cleared([into, onTop(straight)]);
    expect(points("a")).toEqual(shifted);
    expect(points("c")).toEqual(straight);
    expect(routeCrossings(graph)).toBe(1);
  });
});

describe("routes keep the labels of group lanes free", () => {
  // `clearHeaders` on hand-made routes: a lane 400 wide at y 100 with its label row's keep-out box
  // from x 12 to 224 (`laneLabelBox`: the text from 16 to 216 and its margins; 10 px below the
  // lane's top, 16 high), its members 40 px below its top plus a lane per level of
  // room (`lanePadding`): one beside the label, one below it.
  const lane = (room = 0): DetourCard => {
    const box = { x: 0, y: 100, width: 400, height: 140 + 8 * room };
    return {
      id: "group:org:vertrieb",
      outer: box,
      card: box,
      levels: 0,
      header: 0,
      text: [{ x: 12, y: 110, width: 212, height: 16 }],
      lane: true,
      room,
    };
  };
  const members = (room = 0) =>
    new Map([
      ["element:crm", { x: 180, y: 140 + 8 * room, width: 120, height: 56 }],
      ["element:erp", { x: 40, y: 140 + 8 * room, width: 100, height: 56 }],
    ]);
  const route = (id: string, source: string, target: string, points: ViewPoint[]): ElkRoute => ({
    id,
    source,
    target,
    points,
  });
  const cleared = (vertrieb: DetourCard, routes: readonly ElkRoute[]) => {
    const nodes = members(vertrieb.room);
    const parents = new Map([...nodes.keys()].map((id) => [id, vertrieb.id]));
    const clearance = clearHeaders(routes, new Map([[vertrieb.id, vertrieb]]), {
      nodes,
      labels: new Map(),
      labelGap: 7,
      routes,
      parents,
    });
    const points = (id: string) =>
      clearance.routes.get(id) ?? routes.find((candidate) => candidate.id === id)?.points ?? [];
    return { points, levels: clearance.levels };
  };
  const expectClear = (vertrieb: DetourCard, points: readonly ViewPoint[]) => {
    const graph = { edges: [{ id: "route", layout: { points } }] } as unknown as ViewGraph;
    expectRoutesClearOf(graph, [{ name: "label", box: vertrieb.text[0] as ViewBox }]);
  };

  test("a drop through the label onto a member beside it shifts past the label", () => {
    const drop = route("a", "role:a", "element:crm", [
      { x: 200, y: 44 },
      { x: 200, y: 140 },
    ]);
    const { points, levels } = cleared(lane(), [drop]);
    // a lane above the lane it jogs to the label's right end and comes down there
    expect(points("a")).toEqual([
      { x: 200, y: 44 },
      { x: 200, y: 92 },
      { x: 224, y: 92 },
      { x: 224, y: 140 },
    ]);
    expectClear(lane(), points("a"));
    expect(levels.size).toBe(0);
  });

  test("a drop onto a member below the label needs a level below it, and runs under it there", () => {
    const at = (room: number): ElkRoute =>
      route("a", "role:a", "element:erp", [
        { x: 90, y: 44 },
        { x: 90, y: 140 + 8 * room },
      ]);
    // Without room it stays as ELK laid it out, and the lane asks for one level.
    const first = cleared(lane(), [at(0)]);
    expect(first.points("a")).toEqual(at(0).points);
    expect(first.levels).toEqual(new Map([["group:org:vertrieb", 1]]));
    // With it, the route comes down beside the label's left end, runs under the label a lane
    // below it and on down where it came down before.
    const { points, levels } = cleared(lane(1), [at(1)]);
    expect(points("a")).toEqual([
      { x: 90, y: 44 },
      { x: 90, y: 92 },
      { x: 12, y: 92 },
      { x: 12, y: 134 },
      { x: 90, y: 134 },
      { x: 90, y: 148 },
    ]);
    expectClear(lane(1), points("a"));
    expect(levels).toEqual(new Map([["group:org:vertrieb", 1]]));
  });

  test("a route from the lane to a member starts beside the label and runs under it", () => {
    // A department's `uses` edge to its own system: ELK starts it on the lane's top.
    const uses = route("a", "group:org:vertrieb", "element:erp", [
      { x: 90, y: 100 },
      { x: 90, y: 148 },
    ]);
    const { points } = cleared(lane(1), [uses]);
    expect(points("a")).toEqual([
      { x: 12, y: 100 },
      { x: 12, y: 134 },
      { x: 90, y: 134 },
      { x: 90, y: 148 },
    ]);
    expectClear(lane(1), points("a"));
  });
});
