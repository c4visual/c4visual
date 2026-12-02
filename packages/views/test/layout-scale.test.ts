import {
  deriveView,
  type LayoutWork,
  layoutView,
  type ViewGraph,
  type ViewRequest,
} from "@c4visual/views";
import { beforeAll, describe, expect, test } from "vitest";
import { DETOUR_BUDGET } from "../src/layout/header-detours";
import { LABEL_BUDGET } from "../src/layout/labels";
import { LARGE_VIEW_ITEMS } from "../src/layout/layout-view";
import { SHORTCUT_BUDGET } from "../src/layout/shortcuts";
import { TRUNK_BUDGET } from "../src/layout/trunks";
import {
  expectLaneLabelsFit,
  expectOrthogonalRoutes,
  expectRoutesBetweenEndpoints,
  expectRoutesEndOnTheirBoxes,
} from "./layout-checks";
import { landscape } from "./request";
import { syntheticCompany } from "./synthetic-company";
import { warmUpLayout } from "./warm-up";

// The layout of a company in C4visual's target range: 120 systems, where the example has
// 11. Before, the expanded landscape of such a company took from 40 s to more than 12 minutes
// (most of it in the pass that keeps header text free, the rest in up to 36 ELK runs), and by
// department ELK threw. Now a large view (`LARGE_VIEW_ITEMS`) is laid out once, in at most three
// ELK runs, and every pass over the routes stops at `DETOUR_BUDGET`.
//
// The cost is bounded by what `layoutView` counts (`LayoutWork`: ELK runs, candidate ways
// weighed), which is the same on every machine; time is not. Each view is laid out once, in its
// group's hook; its deadline and the work/geometry assertions stay independent of timing. Only
// the determinism case lays its view out twice, on a smaller company that is still a large view.

const company = syntheticCompany(120);

// L0 by department for Key users and Experts (379 items each at 120 systems) took 7.8 to 8.5 s in
// their hooks on a loaded machine, against the 10 s hook timeout. At 90 systems
// (298 items, two ELK runs) they still came close to half of it beside other jobs: ELK is
// most of their time, and each run costs about 1 s there. At 50 systems the view is still large
// (185 items) and takes all three ELK runs of a large view, each about a third as long: the hook
// lays out in about 1 s beside other jobs.
const departmentCompany = syntheticCompany(50);

// L0 by department for Management at 120 systems (345 items) took about 2 s idle and timed out its
// 10 s hook beside other jobs, without spending a pass's detour budget: its time is ELK's,
// in twelve department lanes. At 60 systems it is still a large view (183 items) and its hook takes
// about 0.6 s. The budget's end is the 120-system views' to show: L0 by ISA-95 level and by site
// spend it.
const managementDepartmentCompany = syntheticCompany(60);

/** One more pass over the routes than runs: the first read, one per further run, the step back. */
const PASSES = 4;

interface ScaleView {
  readonly name: string;
  readonly systems: 50 | 60 | 120 | 140;
  readonly request: ViewRequest;
}

const views: readonly ScaleView[] = [
  {
    name: "L0 by department (Management)",
    systems: 60,
    request: landscape({ audience: "management", collapsed: [] }),
  },
  {
    name: "L0 by department (Key user)",
    systems: 50,
    request: landscape({ audience: "keyUser", collapsed: [] }),
  },
  {
    name: "L0 by department (Expert)",
    systems: 50,
    request: landscape({ audience: "expert", collapsed: [] }),
  },
  {
    name: "L0 by ISA-95 level (Management)",
    systems: 120,
    request: landscape({ grouping: "isa95", audience: "management" }),
  },
  {
    name: "L0 by site (Management)",
    systems: 120,
    request: landscape({ grouping: "site", audience: "management" }),
  },
  {
    // At 120 systems the ERP's 16 bundled lines (cleaner lines, 2026-11-16) leave 154 items: no
    // longer a large view. At 140 it has 186.
    name: "L2 of the ERP (Key user)",
    systems: 140,
    request: landscape({ level: "L2", focus: "element:erp" }),
  },
  {
    name: "L3 of the ERP, its modules (Key user)",
    systems: 120,
    request: landscape({ level: "L3", focus: "element:erp", parts: "functional" }),
  },
];

const companies = {
  50: departmentCompany,
  60: managementDepartmentCompany,
  120: company,
  140: syntheticCompany(140),
} as const;

beforeAll(warmUpLayout);

describe("the synthetic company (test/synthetic-company.ts)", () => {
  const kinds = (kind: string) =>
    Object.values(company.elements).filter((element) => element?.kind === kind).length;

  test("120 systems and the partners, about 2 interfaces each, twelve departments, three sites", () => {
    expect(kinds("system")).toBe(126);
    expect(kinds("interface")).toBeGreaterThan(200);
    expect(kinds("department")).toBe(12);
    expect(kinds("site")).toBe(3);
    expect(
      Object.values(company.elements).filter((e) => e?.provenance.local === true),
    ).toHaveLength(36);
  });

  test("the same size gives the same model", () => {
    expect(syntheticCompany(120)).toEqual(company);
    expect(Object.keys(syntheticCompany(40).elements).length).toBeLessThan(
      Object.keys(company.elements).length,
    );
  });
});

describe.each(views)("a company of $systems systems: $name", ({ systems, request }) => {
  let graph: ViewGraph;
  let laid: ViewGraph;
  let work: LayoutWork | undefined;

  beforeAll(async () => {
    graph = deriveView(companies[systems], request);
    laid = await layoutView(graph, {
      onWork: (done) => {
        work = done;
      },
    });
  });

  test("is a large view: more than LARGE_VIEW_ITEMS nodes, groups and edges", () => {
    expect(graph.nodes.length + graph.groups.length + graph.edges.length).toBeGreaterThan(
      LARGE_VIEW_ITEMS,
    );
  });

  test("lays out in at most three ELK runs, each pass over the routes within its budget", () => {
    expect(work?.elkRuns).toBeGreaterThanOrEqual(1);
    expect(work?.elkRuns).toBeLessThanOrEqual(3);
    expect(work?.detourWork).toBeLessThanOrEqual(PASSES * DETOUR_BUDGET);
    expect(work?.shortcutWork).toBeLessThanOrEqual(PASSES * SHORTCUT_BUDGET);
    expect(work?.trunkWork).toBeLessThanOrEqual(PASSES * TRUNK_BUDGET);
    expect(work?.labelWork).toBeLessThanOrEqual(PASSES * LABEL_BUDGET);
  });

  test("every node, group and edge is placed; routes are orthogonal, stay between their ends and end on their boxes; lanes fit their labels", () => {
    expect(laid.layout?.width).toBeGreaterThan(0);
    expect(laid.layout?.height).toBeGreaterThan(0);
    expect(laid.nodes.filter((node) => node.layout === undefined)).toEqual([]);
    expect(laid.groups.filter((group) => group.layout === undefined)).toEqual([]);
    expect(laid.edges.filter((edge) => (edge.layout?.points.length ?? 0) < 2)).toEqual([]);
    expectOrthogonalRoutes(laid);
    expectRoutesBetweenEndpoints(laid);
    expectRoutesEndOnTheirBoxes(laid);
    expectLaneLabelsFit(laid);
  });

  test("the cards and lanes whose text a route still crosses are named, each one drawn", () => {
    const drawn = new Set([...laid.nodes, ...laid.groups].map((item) => item.id));
    for (const id of laid.layout?.uncleared ?? []) expect(drawn.has(id), id).toBe(true);
  });
});

// Determinism needs two layouts of one view in one case. Two of the 120-system company took 5.5 s
// on a shared CI runner, so this case lays out a company of 70 systems: still a large
// view (about 200 items, so the same single-pass path), at about a fifth of the cost.
describe("a large view is laid out the same every time", () => {
  const graph = deriveView(
    syntheticCompany(70),
    landscape({ grouping: "site", audience: "management" }),
  );

  test("the view of 70 systems is a large view", () => {
    expect(graph.nodes.length + graph.groups.length + graph.edges.length).toBeGreaterThan(
      LARGE_VIEW_ITEMS,
    );
  });

  test("L0 by site (Management): two layouts are equal, with the same work", async () => {
    const works: LayoutWork[] = [];
    const first = await layoutView(graph, { onWork: (done) => works.push(done) });
    const second = await layoutView(graph, { onWork: (done) => works.push(done) });
    expect(second).toEqual(first);
    expect(works[1]).toEqual(works[0]);
  });
});
