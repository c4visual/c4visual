import type { ElementKey } from "@c4visual/model";
import {
  AUDIENCES,
  deriveView,
  HEATMAP_COLOR_BY,
  LANDSCAPE_GROUPINGS,
  type ViewBox,
  type ViewGraph,
  type ViewRequest,
} from "@c4visual/views";
import type { ElkNode } from "elkjs/lib/elk-api";
import { beforeAll, describe, expect, test } from "vitest";
import { COMPOUND_SPACING_OPTIONS, LARGE_VIEW_ITEMS } from "../src/layout/layout-view";
import { exampleDiagnostics, exampleElements, exampleModel, exampleStepSequences } from "./example";
import {
  expectBadgesClearOfTitles,
  expectCardsFitText,
  expectLabelsBesideRoutes,
  expectLaneLabelsFit,
  expectOrthogonalRoutes,
  expectRoutesBetweenEndpoints,
  expectRoutesClearOfHeaders,
  expectRoutesClearOfLaneLabels,
  expectRoutesEndOnTheirBoxes,
  routeCrossings,
} from "./layout-checks";
import { partitions, placements, recordedLayoutOnce } from "./recorded-layout";
import { heatmap, journey, landscape, masterDataMap } from "./request";
import { warmUpLayout } from "./warm-up";

// Size budget of every example view: the largest width × height in px of a family of views
// of `examples/muster-fertigung` (test/example.ts), measured and rounded up to 10 px.
// A full-width canvas is 1104 px wide at a 1440 px window (docs/design/README.md) and at most
// 756 px high (apps/web `canvasHeight`: 820 with the legend); a larger view zooms out to fit, and
// below a zoom of about 0.7 its 12 px labels are no longer readable without zooming in.
//
// The third number is the most route crossings of a view of the family (`routeCrossings`).
//
// A layout change that grows a view past its budget, or adds crossings, fails here. Make it
// compact again, or raise the budget on purpose and say why in the pull request; lower it when a
// change makes the views smaller or removes crossings. What sets the sizes: element cards are as
// wide as their title and meta line (at most CARD_MAX_WIDTH, the Expert id on a line of its own),
// a low card keeps its badges' width free beside its title (`titleBadgeRoom`), routes keep a
// header's and a group lane's label free (`expectRoutesClearOfHeaders`,
// `expectRoutesClearOfLaneLabels`; a lane is 8 px higher per route under its label), a lane is
// as wide as its label row (`expectLaneLabelsFit`), a long edge label wraps to two lines of at
// most 140 px, and a text-only label in Management takes no room (it shows on hover or
// selection). Text is measured by IBM Plex's own advances and kerning (`textWidth`). A
// landscape's top-level items may be laid out in rows of their own (`layout/rows.ts`) and a view
// grouped by ISA-95 level once more with its bands' members aligned up; `layoutView` keeps
// either where the view then zooms out at least 5 % less. Several lines between the same two
// boxes are one with a count (`bundleEdges`), lines that end side by side join into trunks, and
// a route may take the short way across a group's empty area (`shortcuts.ts`), also across a
// line or two where that saves more than 160 px per crossing.
const BUDGETS: Readonly<
  Record<string, readonly [width: number, height: number, crossings: number]>
> = {
  "L0 department management": [1240, 1080, 3],
  "L0 department keyUser": [1870, 1350, 5],
  "L0 department expert": [1880, 1480, 5],
  "L0 site management": [1370, 1040, 3],
  "L0 site keyUser": [1350, 1580, 3],
  "L0 site expert": [1350, 1780, 3],
  "L0 isa95 management": [1270, 1180, 2],
  "L0 isa95 keyUser": [1710, 1570, 1],
  "L0 isa95 expert": [1710, 1750, 1],
  // L1: every department and site
  "L1 department management": [1310, 1040, 3],
  "L1 department keyUser": [1680, 1270, 5],
  "L1 department expert": [1680, 1400, 5],
  "L1 site management": [1280, 940, 18],
  "L1 site keyUser": [1650, 1100, 6],
  "L1 site expert": [1650, 1230, 7],
  "L1 isa95 management": [1280, 1110, 6],
  "L1 isa95 keyUser": [1730, 1360, 4],
  "L1 isa95 expert": [1730, 1500, 5],
  // L2: every system; the ERP is the widest. Its card folds the Stammdaten groups it leads into
  // one summary card; the groups of those objects it consumes (Kontaktdaten from the CRM,
  // Konstruktionsdaten and Konstruktionsstückliste from the PLM) are one `consumes` edge from each
  // leading system to the card. By ISA-95 level the row above the level-4 band (the card, the user
  // departments, the external customer) is laid out around the ERP, which sets the width.
  // Management draws a user department without cards as a compact card (`cardEmptyGroups`), and
  // the Ausgangsrechnung beside the ERP carries a finding badge (C4V-SRC-009, info), which widens
  // the Expert views.
  "L2 department management": [1180, 1030, 2],
  "L2 department keyUser": [1670, 1040, 2],
  "L2 department expert": [1960, 1310, 2],
  "L2 site management": [1630, 1080, 4],
  "L2 site keyUser": [1630, 1110, 9],
  "L2 site expert": [2400, 1370, 11],
  "L2 isa95 management": [1400, 970, 4],
  "L2 isa95 keyUser": [1690, 1190, 6],
  "L2 isa95 expert": [2280, 1530, 14],
  // L3: the ERP
  "L3 department management": [1130, 1050, 1],
  "L3 department keyUser": [1610, 1110, 1],
  "L3 department expert": [1510, 1370, 0],
  "L3 site management": [1350, 930, 3],
  "L3 site keyUser": [1320, 1100, 2],
  "L3 site expert": [1460, 1510, 1],
  "L3 isa95 management": [1390, 1090, 1],
  "L3 isa95 keyUser": [1510, 1260, 2],
  "L3 isa95 expert": [1730, 1610, 0],
  // every audience
  // The archived process (#272): one step by hand, no system, so its journey pane draws nothing.
  "journey process:auftrag_fax": [0, 0, 0],
  "journey process:o2c": [790, 510, 0],
  "journey process:p2p": [760, 680, 0],
  "journey process:plan_to_produce": [590, 590, 0],
  "masterDataMap all": [1970, 1120, 36],
  "masterDataMap object": [810, 780, 2],
  // the data model diagram of the example; Expert the largest (its ids), the star of the
  // Rechnungsposition the widest (its KPI inside the card, five neighbours in one row). A record's
  // card shows its grain under the name (44px high, up to 320px wide), and the Ausgangsrechnung and
  // its lines carry a finding badge each (C4V-SRC-009, info: Nettoumsatz's currency and article
  // have no column), so their cards keep the badge's width beside the title.
  "dataModel overview": [770, 530, 0],
  "dataModel star": [840, 390, 0],
  // Laid out for the aspect of 1920 × 1080 (no canvas given), the five domains in
  // four columns equally wide, as wide as the widest heading needs; a long name on two lines
  // makes its tile 18px higher.
  "heatmap coverage": [1060, 540, 0],
  "heatmap local": [1060, 590, 0],
  "heatmap property": [1060, 590, 0],
  "heatmap systemProperty": [1060, 590, 0],
};

/**
 * Every example view, by its family in `BUDGETS`. The small views come first: the first layout of
 * the file pays for loading ELK and warming it up, about twice as long as a later layout of the
 * same view, and over 5 s on a loaded CI runner for the L0 landscape by department.
 */
function exampleViews(): Map<string, ViewRequest[]> {
  const elements = exampleElements();
  const keys = (kind: string): ElementKey[] =>
    elements.filter((element) => element.kind === kind).map((element) => element.key);
  const views = new Map<string, ViewRequest[]>();
  const add = (family: string, request: ViewRequest) =>
    views.set(family, [...(views.get(family) ?? []), request]);
  for (const audience of AUDIENCES) {
    for (const process of keys("process"))
      add(`journey ${process}`, journey(process, { audience }));
    for (const colorBy of HEATMAP_COLOR_BY) {
      const facet =
        colorBy === "property"
          ? { colorBy, property: "criticality" }
          : colorBy === "systemProperty"
            ? { colorBy, property: "lifecycle" }
            : { colorBy };
      add(`heatmap ${colorBy}`, heatmap({ audience, ...facet }));
    }
    for (const focus of keys("masterData"))
      add("masterDataMap object", masterDataMap({ audience, focus }));
    add("masterDataMap all", masterDataMap({ audience }));
    // The data model diagram: the overview and the star of every record with fields,
    // layered here as the L2 contexts are (the canvas centres the star, test/data-model.test.ts).
    for (const focus of ["data:lagerbestand", "data:rechnung", "data:rechnungsposition"] as const)
      add("dataModel star", { type: "dataModel", audience, filters: {}, ref: "main", focus });
    add("dataModel overview", { type: "dataModel", audience, filters: {}, ref: "main" });
  }
  for (const audience of AUDIENCES) {
    for (const grouping of LANDSCAPE_GROUPINGS) {
      const family = (level: string) => `${level} ${grouping} ${audience}`;
      add(family("L0"), landscape({ level: "L0", grouping, audience }));
      for (const focus of [...keys("department"), ...keys("site")]) {
        add(family("L1"), landscape({ level: "L1", grouping, audience, focus }));
      }
      for (const focus of keys("system")) {
        add(family("L2"), landscape({ level: "L2", grouping, audience, focus }));
      }
      add(family("L3"), landscape({ level: "L3", grouping, audience, focus: "element:erp" }));
    }
  }
  return views;
}

/**
 * Every view laid out once for the file, with the ELK input of the run it draws: the budget's
 * cases lay them out, the rows' cases below read the same layouts.
 */
const recordedOf = recordedLayoutOnce((request) =>
  deriveView(exampleModel(), request, exampleDiagnostics(), {
    stepSequences: exampleStepSequences(),
  }),
);

// Loading ELK and its first run go into the hook, so the first view's case, the o2c
// journey, pays for its own layout only.
beforeAll(warmUpLayout);

describe("size and crossing budget of every example view, cards fit their text, lane labels fit their lanes, badges clear of titles, header text and lane labels stay clear, routes orthogonal, no route turns back", () => {
  const views = exampleViews();

  test("the budget covers every view family", () => {
    expect([...views.keys()].sort()).toEqual(Object.keys(BUDGETS).sort());
  });

  // One case per view: each one lays out a single view.
  const cases = [...views].flatMap(([family, requests]) =>
    requests.map((request) => {
      const name = request.focus === undefined ? family : `${family} ${request.focus}`;
      return [name, request.audience, BUDGETS[family], request] as const;
    }),
  );

  test.each(cases)(
    "%s (%s) fits %j (width, height, crossings), labels beside their routes, routes between their endpoints, orthogonal, never back, clear of header text and lane labels, cards and lanes fit their text, badges clear of titles",
    async (_name, _audience, budget, request) => {
      const [width, height, crossings] = budget ?? [0, 0, 0];
      const { graph, drawn } = await recordedOf(request);
      // The capability map is laid out without ELK: it has no ELK input.
      if (graph.type !== "capabilityHeatmap") expectCompoundSpacing(drawn);
      expect(graph.layout?.width).toBeLessThanOrEqual(width);
      expect(graph.layout?.height).toBeLessThanOrEqual(height);
      expect(routeCrossings(graph)).toBeLessThanOrEqual(crossings);
      expectLabelsBesideRoutes(graph);
      expectRoutesBetweenEndpoints(graph);
      expectRoutesEndOnTheirBoxes(graph);
      expectOrthogonalRoutes(graph);
      expectCardsFitText(graph);
      expectLaneLabelsFit(graph);
      expectBadgesClearOfTitles(graph);
      expectRoutesClearOfHeaders(graph);
      expectRoutesClearOfLaneLabels(graph);
      // Every line leaves and enters a box on its top or bottom, the sides of the top-down layout
      // (cleaner lines, 2026-11-16).
      for (const edge of graph.edges) {
        const points = edge.layout?.points ?? [];
        const [a, b] = points;
        const [y, z] = points.slice(-2);
        expect(a?.x === b?.x && y?.x === z?.x, `${edge.id} ends on a side`).toBe(true);
      }
      // No route goes down and back up again; a new one fails here with its edge id.
      expect(routesTurningBack(graph), "routes that turn back").toEqual([]);
      // Every card and lane got the room its routes need within the runs, and within the
      // work a pass over the routes may spend (`DETOUR_BUDGET`).
      expect(graph.layout?.uncleared).toBeUndefined();
      // No example view is a large one: each keeps every layering, run and ELK option.
      expect(graph.nodes.length + graph.groups.length + graph.edges.length).toBeLessThanOrEqual(
        LARGE_VIEW_ITEMS,
      );
    },
  );
});

/**
 * Every compound of the ELK input sets its spacing explicitly: a group or compound card
 * `COMPOUND_SPACING_OPTIONS` (ELK's own defaults, written out); none is left
 * to ELK's defaults.
 */
function expectCompoundSpacing(input: ElkNode | undefined): void {
  expect(input).toBeDefined();
  const compounds: ElkNode[] = [];
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      if ((child.children ?? []).length > 0) compounds.push(child);
      visit(child);
    }
  };
  if (input) visit(input);
  for (const compound of compounds) {
    const spacing = Object.fromEntries(
      Object.keys(COMPOUND_SPACING_OPTIONS).map((key) => [key, compound.layoutOptions?.[key]]),
    );
    expect(spacing, compound.id).toEqual(COMPOUND_SPACING_OPTIONS);
  }
}

/** Two boxes share a row: their vertical extents overlap. */
function level(a: ViewBox | undefined, b: ViewBox | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  return a.y < b.y + b.height && b.y < a.y + a.height;
}

function groupBox(graph: ViewGraph, id: string): ViewBox | undefined {
  return graph.groups.find((group) => group.id === id)?.layout;
}

/** Routes that go down and up again, or up and down. */
function routesTurningBack(graph: ViewGraph): string[] {
  return graph.edges
    .filter((edge) => {
      const ys = (edge.layout?.points ?? []).map((point) => point.y);
      const steps = ys.slice(1).map((y, i) => Math.sign(y - (ys[i] ?? y)));
      const moves = steps.filter((step) => step !== 0);
      return moves.some((step, i) => i > 0 && step !== moves[i - 1]);
    })
    .map((edge) => edge.id);
}

// A landscape's top-level items in rows of their own (`layout/rows.ts`), on the
// example; the rows themselves are covered by test/rows.test.ts. These cases read the layouts of
// the budget's cases above, which record what ELK gets for the run each view draws
// (`recordedLayoutOnce`): they lay out nothing of their own. In a file of their own,
// each laid its view out again, and two took over 5 s on a loaded CI runner.
describe("landscapes in rows of their top-level items", () => {
  test("L3 of the ERP by department (Management): the senders share the top row, the receivers one row below the IT", async () => {
    const { graph, drawn } = await recordedOf(
      landscape({
        level: "L3",
        grouping: "department",
        audience: "management",
        focus: "element:erp",
      }),
    );
    // Without the text-only labels ELK's own layering stacks Kunde, Vertrieb, Konstruktion and
    // the IT (about 1111 × 1335 px, fit zoom 0.57); in rows the view stays compact.
    expect(graph.layout?.width).toBeLessThanOrEqual(1134);
    expect(graph.layout?.height).toBeLessThanOrEqual(1050);
    const it = groupBox(graph, "group:org:it");
    const top = ["group:external", "group:org:vertrieb", "group:org:konstruktion"];
    for (const id of top) {
      const box = groupBox(graph, id);
      expect(level(box, groupBox(graph, top[0] ?? "")), id).toBe(true);
      expect((box?.y ?? 0) + (box?.height ?? 0), id).toBeLessThan(it?.y ?? 0);
    }
    const below = ["group:org:logistik", "group:org:produktion"];
    expect(level(groupBox(graph, below[0] ?? ""), groupBox(graph, below[1] ?? ""))).toBe(true);
    for (const id of below) {
      expect(groupBox(graph, id)?.y, id).toBeGreaterThan((it?.y ?? 0) + (it?.height ?? 0));
    }
    // ELK got the rows as partitions: the external group on the departments' first row.
    const last = partitions(drawn);
    expect(last["group:external"]).toBe(last["group:org:vertrieb"]);
    expect(last["group:org:konstruktion"]).toBe(last["group:org:vertrieb"]);
    expect(Number(last["group:org:it"])).toBeGreaterThan(Number(last["group:org:vertrieb"]));
    // An edge without a label between two adjacent rows that a labelled edge also joins reaches
    // ELK with a label of no size (a spacer; not every on-demand edge gets one), and the view
    // gets no label box for it: text-only labels show on hover or selection.
    const spacers = (drawn?.edges ?? []).flatMap((edge) =>
      (edge.labels ?? []).filter((label) => label.width === 0 && label.height === 0),
    );
    expect(spacers.length).toBeGreaterThan(0);
    for (const edge of graph.edges.filter((candidate) => candidate.labelOnDemand)) {
      expect(edge.layout?.label, edge.id).toBeUndefined();
    }
    expect(expectRoutesBetweenEndpoints(graph)).toBe(graph.edges.length);
  });

  test("L2 of the ERP by site (Management) keeps ELK's own layering: the rows do not fit it better", async () => {
    const { graph, drawn } = await recordedOf(
      landscape({ level: "L2", grouping: "site", audience: "management", focus: "element:erp" }),
    );
    // Partitions are the bands: the external group first, org content after it.
    const last = partitions(drawn);
    expect(last["group:external"]).toBe("0");
    expect(last["group:org:werk_a"]).toBe("1");
    expect(last["group:companyWide"]).toBe("1");
    expect(expectRoutesBetweenEndpoints(graph)).toBe(graph.edges.length);
  });

  test("L0 by department (Management): no route turns back, the rows go without labels of no size", async () => {
    // With labels of no size ELK leads the Speditionsportal's edge down past the IT, back up and
    // down again into the Logistik; the rows without them keep every route straight.
    const { graph, drawn } = await recordedOf(
      landscape({ level: "L0", grouping: "department", audience: "management" }),
    );
    expect(routesTurningBack(graph)).toEqual([]);
    expect(drawn?.edges?.flatMap((edge) => edge.labels ?? []).filter((l) => l.width === 0)).toEqual(
      [],
    );
    // In rows: Konstruktion beside the external group, the IT below them, Vertrieb below the IT.
    expect(partitions(drawn)).toMatchObject({
      "group:external": "0",
      "group:org:konstruktion": "0",
      "group:org:it": "1",
      "group:org:vertrieb": "2",
    });
    expect(graph.layout?.height).toBeLessThan(1121);
  });
});

// Routes that ELK would lead down and back up again, on the example: none of the example's views
// has one (the budget's cases above). These cases read the budget's layouts, like the rows' cases.
describe("routes that turn back", () => {
  const monotone = (ys: readonly number[], direction: 1 | -1) =>
    ys.slice(1).every((y, i) => Math.sign(y - (ys[i] ?? y)) !== -direction);
  const ys = (graph: ViewGraph, id: string) =>
    (graph.edges.find((edge) => edge.id === id)?.layout?.points ?? []).map((point) => point.y);
  const nodeBox = (graph: ViewGraph, id: string) =>
    graph.nodes.find((node) => node.id === id)?.layout;

  // CRM → ERP and ERP → CRM are one line (`bundleEdges`): no cycle for ELK to break by reversing
  // an edge, and the line runs one way between the cards.
  test.each([
    [
      "L1 of Vertrieb by site",
      landscape({ level: "L1", grouping: "site", audience: "keyUser", focus: "org:vertrieb" }),
    ],
    [
      "L3 of the ERP by site",
      landscape({ level: "L3", grouping: "site", audience: "keyUser", focus: "element:erp" }),
    ],
  ] as const)(
    "%s (Key user): the CRM ⇄ ERP interfaces are one line, which never turns back",
    async (_name, request) => {
      const { graph } = await recordedOf(request);
      const id = "edge:interface:crm_erp_kunde";
      expect(graph.edges.find((edge) => edge.id === id)?.bundle?.count).toBe(2);
      const route = ys(graph, id);
      expect(monotone(route, 1) || monotone(route, -1), route.join(" ")).toBe(true);
      const ends = [nodeBox(graph, "element:crm"), nodeBox(graph, "element:erp")];
      const touches = (y: number | undefined) =>
        ends.some((box) => y === box?.y || y === (box?.y ?? 0) + (box?.height ?? 0));
      expect(touches(route[0]) || touches(route.at(-1))).toBe(true);
    },
  );

  test("L2 of the MES by ISA-95 level (Expert): the Stammdaten objects' routes into the level-3 lane no longer climb to its top", async () => {
    const { graph } = await recordedOf(
      landscape({ level: "L2", grouping: "isa95", audience: "expert", focus: "element:mes" }),
    );
    for (const id of [
      "edge:consumes:data:arbeitsplan|element:mes",
      "edge:consumes:data:material|element:mes",
    ]) {
      const route = ys(graph, id);
      expect(monotone(route, 1), `${id}: ${route.join(" ")}`).toBe(true);
    }
  });
});

// The bands' members aligned up (`ALIGNED_UP_BAND_OPTIONS`), on the example: these cases
// read the budget's layouts too.
describe("ISA-95 level bands aligned up where that fits the view clearly better", () => {
  const erpByLevel = (audience: "management" | "keyUser" | "expert") =>
    recordedOf(landscape({ level: "L2", grouping: "isa95", audience, focus: "element:erp" }));

  test("L2 of the ERP by ISA-95 level (Key user): the row above the level-4 band lies within it, at most about 1800 px wide", async () => {
    const { graph, drawn } = await erpByLevel("keyUser");
    // With one line per pair of cards and look, network simplex keeps the row within the band,
    // and aligned up does not fit it clearly better.
    expect(graph.layout?.width).toBeLessThanOrEqual(1800);
    expect(placements(drawn)).toEqual({});
    const band = groupBox(graph, "group:level:isa4");
    const right = (band?.x ?? 0) + (band?.width ?? 0);
    const above = ["group:org:vertrieb", "group:org:einkauf", "group:org:produktion"];
    for (const id of [...above, "group:external"]) {
      const box = groupBox(graph, id);
      expect((box?.x ?? 0) + (box?.width ?? 0), id).toBeLessThanOrEqual(right);
    }
    const summary = graph.nodes.find((node) => node.id === "summary:leadingData")?.layout;
    expect((summary?.x ?? 0) + (summary?.width ?? 0)).toBeLessThanOrEqual(right);
  });

  test("L2 of the ERP by ISA-95 level (Management) keeps network simplex: aligned up does not fit it better", async () => {
    const { graph, drawn } = await erpByLevel("management");
    expect(placements(drawn)).toEqual({});
    // About 1391 px wide.
    expect(graph.layout?.width).toBeLessThanOrEqual(1400);
  });
});
