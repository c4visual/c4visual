import type { CompanyModel, ModelElement } from "@c4visual/model";
import {
  AUDIENCES,
  COMPOUND_HEADER_HEIGHT,
  deriveView,
  ELK_LAYOUT_OPTIONS,
  LANDSCAPE_GROUPINGS,
  type LandscapeRequest,
  layoutView,
  type ViewBox,
  type ViewGraph,
  type ViewRequest,
} from "@c4visual/views";
import type { ElkNode } from "elkjs/lib/elk-api";
import { beforeAll, describe, expect, test } from "vitest";
import { compoundHeaderBoxes, laneLabelBox } from "../src/layout/sizes";
import { exampleDiagnostics, exampleElements, exampleModel, exampleStepSequences } from "./example";
import {
  expectLabelsBesideRoutes,
  expectRoutesBetweenEndpoints,
  expectRoutesClearOfHeaders,
  expectRoutesClearOfLaneLabels,
} from "./layout-checks";
import { layoutOnce } from "./layout-once";
import { partitions, type RecordedLayout, recordLayout, sameLayering } from "./recorded-layout";
import { heatmap, journey, landscape, masterDataMap } from "./request";
import { warmUpLayout } from "./warm-up";

/** Any view of the example, journeys with their BPMN step order. */
function derive(request: ViewRequest, built = exampleModel()): ViewGraph {
  return deriveView(built, request, exampleDiagnostics(), {
    stepSequences: exampleStepSequences(),
  });
}

/** The example's view for a request, laid out once in this file. */
const laidOut = layoutOnce((request) => derive(request));

let injectedRun: Promise<RecordedLayout> | undefined;

/**
 * The L0 landscape by ISA-95 level (Key user), laid out once in this file through an injected
 * engine (a fresh ELK instance) that records what ELK gets on each run (`recordLayout`).
 */
function injected(): Promise<RecordedLayout> {
  injectedRun ??= recordLayout(derive(landscape({ level: "L0", grouping: "isa95" })));
  return injectedRun;
}

/** The example model with its elements inserted in reverse key order. */
function reversedModel(): CompanyModel {
  const index: Record<string, ModelElement> = {};
  for (const element of exampleElements().reverse()) index[element.key] = element;
  return { elements: index as CompanyModel["elements"] };
}

// One case per view: a landscape case lays out its view once, well inside the default
// 5 s on a CI runner that other jobs share. A test that only reads a view takes it from `laidOut`;
// a test of the layout run itself (determinism, element order, input left unchanged, injected
// engine) calls `layoutView`.
//
// The first layout of a file pays for loading ELK and warming it up: about twice as long as a
// later layout of the same view, and over 5 s on a loaded runner when it was the L0 landscape,
// laid out twice. So `beforeAll` warms ELK up on a tiny landscape and the file
// starts with the small views (journeys, Stammdaten maps, heatmaps). A view's first layout still
// runs ELK code nothing before it warmed up (a landscape's many compounds and partitions), and the
// determinism case of the L0 landscape, laying it out twice, took 5.3 s on a busy runner;
// the o2c journey's, the file's first case, came close to it. So every view gets a
// positions case first that lays it out into `laidOut`, one cold layout per case; the
// determinism cases after them add one second run each, for a landscape on the model's elements
// in reverse order, which shows determinism and independence of the element order at once.
beforeAll(warmUpLayout);

const landscapes = (
  [
    ["L0 by ISA-95 level", landscape({ level: "L0", grouping: "isa95" })],
    [
      "L0 by department",
      landscape({ level: "L0", grouping: "department", audience: "management" }),
    ],
    ["L1 Werk B by site", landscape({ level: "L1", grouping: "site", focus: "org:werk_b" })],
    [
      "L2 ERP by department",
      landscape({ level: "L2", grouping: "department", focus: "element:erp", audience: "expert" }),
    ],
    [
      "L3 ERP by ISA-95 level",
      landscape({ level: "L3", grouping: "isa95", focus: "element:erp", audience: "expert" }),
    ],
  ] satisfies [string, LandscapeRequest][]
).map(([name, request]) => [name, request.audience, request] as const);

/** Every L0 landscape: one per grouping and audience. */
const l0Landscapes = LANDSCAPE_GROUPINGS.flatMap((grouping) =>
  AUDIENCES.map((audience) => ({ grouping, audience })),
);

describe("layoutView of the other view types", () => {
  // One case per view. The positions cases lay each view out into `laidOut`; the
  // determinism cases after them add the second run (as for the landscapes).
  const others = (
    [
      ["the o2c journey", journey("process:o2c")],
      ["the p2p journey", journey("process:p2p", { audience: "expert" })],
      ["Materialstamm", masterDataMap({ focus: "data:material" })],
      ["the Stammdaten map", masterDataMap({ audience: "management" })],
      ["the heatmap by coverage", heatmap()],
      ["the heatmap by local share", heatmap({ colorBy: "local" })],
      ["the heatmap by criticality", heatmap({ colorBy: "property", property: "criticality" })],
    ] satisfies [string, ViewRequest][]
  ).map(([name, request]) => [name, request.audience, request] as const);

  test.each(others)(
    "positions every node and edge, keeping members inside their parent: %s (%s)",
    async (_name, _audience, request) => {
      const graph = await laidOut(request);
      expect(graph.journey ?? graph.matrix ?? graph.heatmap).toBeDefined();
      const boxes = new Map(graph.nodes.map((node) => [node.id, node.layout]));
      for (const node of graph.nodes) {
        const box = node.layout;
        const parent = node.parent === undefined ? undefined : boxes.get(node.parent);
        expect(box, node.id).toBeDefined();
        if (box === undefined || parent === undefined) continue;
        expect(box.x, node.id).toBeGreaterThanOrEqual(parent.x);
        expect(box.y, node.id).toBeGreaterThanOrEqual(parent.y);
        expect(box.x + box.width, node.id).toBeLessThanOrEqual(parent.x + parent.width);
        expect(box.y + box.height, node.id).toBeLessThanOrEqual(parent.y + parent.height);
      }
      for (const edge of graph.edges) {
        expect(edge.layout?.points.length, edge.id).toBeGreaterThanOrEqual(2);
      }
      expectLabelsBesideRoutes(graph);
    },
  );

  test.each(others)(
    "is deterministic: two runs give deep-equal positions: %s (%s)",
    async (_name, _audience, request) => {
      const first = await laidOut(request);
      expect(await layoutView(derive(request))).toEqual(first);
    },
  );

  test("lays the capability map out as columns of stacked tiles, in the declared order", async () => {
    const graph = await laidOut(heatmap());
    const order = graph.heatmap?.order ?? [];
    const columns = graph.nodes
      .filter((node) => node.parent === undefined)
      .sort((a, b) => order.indexOf(a.element as never) - order.indexOf(b.element as never));
    expect(columns.length).toBe(5);
    // down each column, then across: in the declared order, no column to the left of the last
    const places = columns.map((column) => [column.layout?.x ?? 0, column.layout?.y ?? 0] as const);
    for (const [i, [x, y]] of places.entries()) {
      const [px, py] = places[i - 1] ?? [x, -1];
      expect(x > (px ?? 0) || (x === px && y > (py ?? 0)), columns[i]?.id).toBe(true);
    }
    for (const column of columns) {
      const tiles = graph.nodes
        .filter((node) => node.parent === column.id)
        .sort((a, b) => order.indexOf(a.element as never) - order.indexOf(b.element as never));
      expect(new Set(tiles.map((tile) => tile.layout?.x)).size, column.id).toBe(1);
      const ys = tiles.map((tile) => tile.layout?.y ?? 0);
      expect(ys, column.id).toEqual([...ys].sort((a, b) => a - b));
    }
  });
});

describe("layoutView", () => {
  test.each(landscapes)(
    "positions every node, group and edge, keeping members inside their parent (%s, %s)",
    async (_name, _audience, request) => {
      const graph = await laidOut(request);
      expect(graph.layout?.width).toBeGreaterThan(0);
      const boxes = new Map<string, ViewBox>();
      for (const item of [...graph.nodes, ...graph.groups]) {
        expect(item.layout, item.id).toBeDefined();
        if (item.layout !== undefined) boxes.set(item.id, item.layout);
      }
      for (const node of graph.nodes) {
        const parent = node.parent === undefined ? undefined : boxes.get(node.parent);
        const box = boxes.get(node.id);
        if (parent === undefined || box === undefined) continue;
        expect(box.x, node.id).toBeGreaterThanOrEqual(parent.x);
        expect(box.y, node.id).toBeGreaterThanOrEqual(parent.y);
        expect(box.x + box.width, node.id).toBeLessThanOrEqual(parent.x + parent.width);
        expect(box.y + box.height, node.id).toBeLessThanOrEqual(parent.y + parent.height);
      }
    },
  );

  test.each(landscapes)(
    "is deterministic, whatever the order of the model's elements: two runs give deep-equal positions (%s, %s)",
    async (_name, _audience, request) => {
      // The engine inserts elements in key order. The second run gets them in reverse: the same
      // graph, derived on its own, so equal positions show both properties.
      const reversed = reversedModel();
      expect(Object.keys(reversed.elements)[0]).toBe("process:auftrag_fax");
      const graph = derive(request, reversed);
      expect(graph).toEqual(derive(request));
      const first = await laidOut(request);
      expect(await layoutView(graph)).toEqual(first);
    },
  );

  test.each(landscapes)("routes edges orthogonally (%s, %s)", async (_name, _audience, request) => {
    const graph = await laidOut(request);
    for (const edge of graph.edges) {
      const points = edge.layout?.points ?? [];
      expect(points.length, edge.id).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        if (a === undefined || b === undefined) continue;
        // Exactly orthogonal in whole px: no 1 px jog from rounding.
        expect(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), edge.id).toBe(0);
      }
    }
  });

  test("places edge labels beside their route, in absolute px (L0, ISA-95, Key user)", async () => {
    const graph = await laidOut(landscape({ level: "L0", grouping: "isa95", audience: "keyUser" }));
    const labeled = graph.edges.filter((edge) => edge.label !== undefined);
    // 17 since the lines of one look between the same two cards are one (2026-11-16).
    expect(labeled.length).toBeGreaterThanOrEqual(15);
    const labels = expectLabelsBesideRoutes(graph);
    expect(labels.size).toBe(labeled.length);
    // Labels came back at their container's origin, one box shared by every edge inside a
    // group (`cad_plm` and `crm_erp_kunde` in level 4), {0,0} for edges across groups.
    expect(new Set([...labels.values()].map((box) => `${box.x},${box.y}`)).size).toBe(labels.size);
    expect(labels.get("edge:interface:cad_plm")).not.toEqual(
      labels.get("edge:interface:crm_erp_kunde"),
    );
    expect(labels.get("edge:interface:crm_erp_kunde")).toBeDefined();
  });

  test.each(landscapes)(
    "places edge labels beside their route (%s, %s)",
    async (_name, _audience, request) => {
      expectLabelsBesideRoutes(await laidOut(request));
    },
  );

  test("leaves the derived graph unchanged", async () => {
    const graph = derive(landscape({ level: "L0" }));
    const copy = JSON.parse(JSON.stringify(graph));
    await layoutView(graph);
    expect(graph).toEqual(copy);
  });

  test("hands ELK items sorted by id with the fixed options, through an injected engine", async () => {
    const { graph, runs } = await injected();
    expect(graph).toEqual(await laidOut(landscape({ level: "L0", grouping: "isa95" })));
    const input = runs[0]?.input;
    expect(input?.layoutOptions).toEqual(ELK_LAYOUT_OPTIONS);
    const ids = input?.children?.map((child) => child.id) ?? [];
    expect(ids).toEqual([...ids].sort());
    expect(ids).toEqual([
      "group:external",
      "group:level:isa3",
      "group:level:isa4",
      "group:level:ot",
    ]);
    // ELK's layered algorithm never places a label without text.
    const labels = input?.edges?.flatMap((edge) => edge.labels ?? []) ?? [];
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(label.text, label.id).toMatch(/\S/);
    expect(labels.find((label) => label.id === "edge:interface:cad_plm#label")).toEqual({
      id: "edge:interface:cad_plm#label",
      text: "CAD-Integration",
      width: 102,
      height: 18,
    });
  });

  test("turns an upward edge between compounds for ELK, and its route back", async () => {
    const { graph, runs, drawn, layering } = await injected();
    // The SPS (ISA-95 levels 2–0) reports to the ERP in the band above it (the MES and the ERP
    // are one line both ways since the cleaner lines of 2026-11-16). The view draws ELK's own
    // layering (the bands). Its first run hands ELK the edge as derived; ELK would loop it around
    // the drawing, so a later run of that layering gets it turned (`upwardEdges`). The rows
    // hand it to ELK turned from their first run.
    const id = "edge:interface:sps_erp_direkt";
    const elkEdge = (input: ElkNode | undefined) => input?.edges?.find((edge) => edge.id === id);
    expect(partitions(drawn?.input)).toMatchObject({
      "group:external": "0",
      "group:level:isa4": "2",
      "group:level:isa3": "3",
      "group:level:ot": "4",
    });
    // At most four runs per layering: the first, one with the edge turned, one for detour room.
    expect(layering.length).toBeGreaterThan(1);
    expect(layering.length).toBeLessThanOrEqual(4);
    expect(layering[0]).toBe(runs[0]);
    expect(elkEdge(layering[0]?.input)).toMatchObject({
      sources: ["element:sps_montage"],
      targets: ["element:erp"],
    });
    expect(elkEdge(layering[1]?.input)).toMatchObject({
      sources: ["element:erp"],
      targets: ["element:sps_montage"],
    });
    expect(elkEdge(drawn?.input)).toMatchObject({
      sources: ["element:erp"],
      targets: ["element:sps_montage"],
    });
    // The view keeps the edge as derived: its route runs from the top of the SPS up to the bottom of
    // the ERP, where the canvas draws the arrow.
    const edge = graph.edges.find((candidate) => candidate.id === id);
    expect(edge).toMatchObject({ source: "element:sps_montage", target: "element:erp" });
    const box = (node: string) => graph.nodes.find((candidate) => candidate.id === node)?.layout;
    const mes = box("element:sps_montage");
    const erp = box("element:erp");
    const points = edge?.layout?.points ?? [];
    expect(points[0]?.y).toBe(mes?.y);
    expect(points.at(-1)?.y).toBe((erp?.y ?? 0) + (erp?.height ?? 0));
    expect(expectRoutesBetweenEndpoints(graph)).toBe(graph.edges.length);
  });

  test("turns an edge against the layer order between two groups side by side", async () => {
    // Management's L1 of Werk A: the WMS reports shipping orders to the external
    // Speditionsportal, without a label row (`labelOnDemand`). With ELK's own layering ELK first
    // puts Werk A beside the external group, leads the edge out of the bottom and into the top,
    // a loop above both; the edge runs from partition 1 to partition 0, so a later run of that
    // layering gets it turned (`upwardEdges`). The view draws the rows, which hand ELK the
    // edge turned from their first run.
    const { graph, runs, drawn, layering } = await recordLayout(
      derive(
        landscape({ level: "L1", grouping: "site", audience: "management", focus: "org:werk_a" }),
      ),
    );
    const id = "edge:interface:element:speditionsportal|element:wms";
    const elkEdge = (input: ElkNode | undefined) => input?.edges?.find((edge) => edge.id === id);
    const first = runs[0];
    expect(elkEdge(first?.input)).toMatchObject({
      sources: ["element:wms"],
      targets: ["element:speditionsportal"],
    });
    expect(elkEdge(first?.input)).not.toHaveProperty("labels");
    const own = runs.filter((run) => first !== undefined && sameLayering(run, first));
    expect(own.length).toBeGreaterThan(1);
    expect(own.length).toBeLessThanOrEqual(4);
    expect(elkEdge(own.at(-1)?.input)).toMatchObject({
      sources: ["element:speditionsportal"],
      targets: ["element:wms"],
    });
    // The drawn layering is the rows: the edge is turned from its first run on.
    expect(drawn !== undefined && first !== undefined && sameLayering(drawn, first)).toBe(false);
    expect(layering.length).toBeLessThanOrEqual(4);
    for (const run of layering) {
      expect(elkEdge(run.input)).toMatchObject({
        sources: ["element:speditionsportal"],
        targets: ["element:wms"],
      });
    }
    const box = (item: string) => graph.groups.find((group) => group.id === item)?.layout;
    const external = box("group:external");
    const werk_a = box("group:org:werk_a");
    expect((external?.y ?? 0) + (external?.height ?? 0)).toBeLessThanOrEqual(werk_a?.y ?? 0);
    expect(expectRoutesBetweenEndpoints(graph)).toBe(graph.edges.length);
  });

  test.each(l0Landscapes)(
    "routes stay between their endpoints in the L0 landscape ($audience, $grouping)",
    async ({ grouping, audience }) => {
      const graph = await laidOut(landscape({ level: "L0", grouping, audience }));
      expect(expectRoutesBetweenEndpoints(graph)).toBe(graph.edges.length);
    },
  );
});

describe("routes keep compound card headers' text free in the example", () => {
  test("the departments' maintains edges keep Materialstamm's title free (Key user)", async () => {
    // The edges must not come down through "Materialstamm" and its meta line, nor around the
    // whole header: they come straight down beside the text, and the one
    // into the group below the title jogs past it.
    const graph = await laidOut(masterDataMap({ focus: "data:material" }));
    expect(expectRoutesClearOfHeaders(graph)).toBe(1);
    const node = (id: string) => graph.nodes.find((candidate) => candidate.id === id);
    const material = node("data:material");
    const card = material?.layout;
    if (material === undefined || card === undefined) throw new Error("no data:material");
    const [text] = compoundHeaderBoxes(material, [], card);
    const right = (text?.x ?? 0) + (text?.width ?? 0);
    const maintains = graph.edges.filter((edge) => edge.kind === "maintains");
    expect(maintains).toHaveLength(4);
    for (const edge of maintains) {
      const points = edge.layout?.points ?? [];
      const group = node(edge.target)?.layout;
      // On top of its attribute group, straight down from above the card, beside the text.
      expect(points.at(-1)?.y, edge.id).toBe(group?.y);
      expect(points.at(-2)?.x, edge.id).toBe(points.at(-1)?.x);
      expect(points.at(-2)?.y ?? 0, edge.id).toBeLessThan(card.y);
      expect(points.at(-1)?.x ?? 0, edge.id).toBeGreaterThanOrEqual(right);
      // No room for detours: the groups sit right below the header and a badge's room.
      expect(group?.y, edge.id).toBe(card.y + COMPOUND_HEADER_HEIGHT + 10);
    }
    // Einkaufsdaten lies below the title: its edge jogs to the right above the card.
    const einkauf = maintains.find((edge) => edge.target === "data:material.einkauf");
    const jog = einkauf?.layout?.points.at(-3);
    expect(jog?.y).toBe(einkauf?.layout?.points.at(-2)?.y);
    expect(jog?.x ?? 0).toBeLessThan(right);
  });

  test("the routes into the ERP's modules come straight down beside its title (L3, Key user)", async () => {
    // Only the header's text stays free, without detours on both sides of the header.
    const graph = await laidOut(
      landscape({ level: "L3", grouping: "isa95", focus: "element:erp" }),
    );
    const node = (id: string) => graph.nodes.find((candidate) => candidate.id === id);
    const erp = node("element:erp");
    const card = erp?.layout;
    if (erp === undefined || card === undefined) throw new Error("no element:erp");
    const [text] = compoundHeaderBoxes(erp, [], card);
    const right = (text?.x ?? 0) + (text?.width ?? 0);
    const into = graph.edges.filter(
      (edge) =>
        node(edge.target)?.parent === "element:erp" &&
        (edge.layout?.points.at(-2)?.y ?? 0) < card.y,
    );
    // The routes from above (the routes from below come up into the modules).
    expect(into.length).toBeGreaterThanOrEqual(2);
    for (const edge of into) {
      const [above, end] = edge.layout?.points.slice(-2) ?? [];
      expect(above?.x, edge.id).toBe(end?.x);
      expect(end?.x ?? 0, edge.id).toBeGreaterThanOrEqual(right);
      expect(end?.y, edge.id).toBe(card.y + COMPOUND_HEADER_HEIGHT + 10);
    }
  });

  // The Stammdaten map, L2/L3 of the ERP and the o2c journey, one case per view and audience.
  // Management sees Stammdaten objects without their attribute groups, so its maps hold no compound
  // card; layout-budget.test.ts checks every example view anyway.
  const views = (audience: (typeof AUDIENCES)[number]): [string, ViewRequest][] => [
    ...(audience === "management"
      ? []
      : ([
          ["the Stammdaten map", masterDataMap({ audience })],
          ["Materialstamm", masterDataMap({ audience, focus: "data:material" })],
        ] satisfies [string, ViewRequest][])),
    [
      "L2 ERP (ISA-95)",
      landscape({ level: "L2", grouping: "isa95", focus: "element:erp", audience }),
    ],
    [
      "L3 ERP (ISA-95)",
      landscape({ level: "L3", grouping: "isa95", focus: "element:erp", audience }),
    ],
    [
      "L3 ERP functional",
      landscape({ level: "L3", focus: "element:erp", audience, parts: "functional" }),
    ],
    [
      "L3 ERP technical",
      landscape({ level: "L3", focus: "element:erp", audience, parts: "technical" }),
    ],
    ["the o2c journey", journey("process:o2c", { audience })],
  ];
  const cases = AUDIENCES.flatMap((audience) =>
    views(audience).map(([name, request]) => [name, audience, request] as const),
  );

  test.each(cases)(
    "%s keeps the text of every header clear (%s)",
    async (_name, _audience, request) => {
      expect(expectRoutesClearOfHeaders(await laidOut(request))).toBeGreaterThanOrEqual(1);
    },
  );
});

describe("routes keep the labels of group lanes free in the example", () => {
  test("the interface SPS Montagelinie → ERP runs under the label of the shop-floor band (L2 ERP, Key user)", async () => {
    // It ran up through "Ebenen 2–0 · Shopfloor (OT)" at the top of the band. Only the label's
    // text is kept free, not the band: the route comes up
    // beside the label and runs under it, a lane below it, to where it came up before.
    const graph = await laidOut(
      landscape({ level: "L2", grouping: "isa95", focus: "element:erp" }),
    );
    expect(expectRoutesClearOfLaneLabels(graph)).toBeGreaterThanOrEqual(3);
    const ot = graph.groups.find((group) => group.id === "group:level:ot");
    if (ot?.layout === undefined) throw new Error("no shop-floor band");
    const label = laneLabelBox(ot, [], ot.layout);
    const route = graph.edges.find((edge) => edge.id === "edge:interface:sps_erp_direkt");
    const points = route?.layout?.points ?? [];
    const under = label.y + label.height + 8;
    const beside = label.x + label.width;
    const at = points.findIndex((point, i) => point.y === under && points[i + 1]?.y === under);
    expect(at).toBeGreaterThan(0);
    expect(points[at + 1]?.x).toBe(beside);
    expect(points[at + 2]?.x).toBe(beside);
    expect(points[at + 2]?.y ?? 0).toBeLessThan(ot.layout.y);
  });
});
