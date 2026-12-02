import { deriveView, layoutView } from "@c4visual/views";
import type { ElkNode } from "elkjs/lib/elk-api";
import { beforeAll, describe, expect, test } from "vitest";
import { LARGE_VIEW_ITEMS, LAYOUT_WORK_BUDGET, withinWorkBudget } from "../src/layout/layout-view";
import { packedRows, type RowEdge } from "../src/layout/rows";
import { isWrapEdge, WRAP_WIDTH, wrapEdges, wrapRowLengths } from "../src/layout/wrap";
import { department, iface, model, system } from "./builders";
import { expectOrthogonalRoutes, expectRoutesEndOnTheirBoxes } from "./layout-checks";
import { landscape } from "./request";
import { warmUpLayout } from "./warm-up";

// Readable at company size (2026-11-17): wide rows wrap (`layout/wrap.ts`), an overview's
// bundles are packed into rows (`packedRows`), and a view below the large-view mark spends at
// most `LAYOUT_WORK_BUDGET` on its ELK runs. Tiny hand-made inputs; the example views are covered
// by the size budget (test/layout-budget.test.ts), which none of this changes.

describe("balanced rows (wrapRowLengths)", () => {
  test("a row that fits stays one row", () => {
    expect(wrapRowLengths([200, 200, 200], 20, WRAP_WIDTH)).toEqual([3]);
    expect(wrapRowLengths([], 20, WRAP_WIDTH)).toEqual([]);
    expect(wrapRowLengths([5000], 20, WRAP_WIDTH)).toEqual([1]);
  });

  test("a wider row: rows = ceil(width / limit), per row = ceil(n / rows), the last the rest", () => {
    // 38 cards of 200 px, 20 apart: 8340 px, six rows of seven, the last of three.
    expect(wrapRowLengths(Array<number>(38).fill(200), 20, WRAP_WIDTH)).toEqual([7, 7, 7, 7, 7, 3]);
    // 10 cards of 200: 2180 px, two rows of five.
    expect(wrapRowLengths(Array<number>(10).fill(200), 20, WRAP_WIDTH)).toEqual([5, 5]);
  });

  test("more rows while a row is still too wide", () => {
    // Two rows by the total, but the first holds the wide cards: three rows.
    const lengths = wrapRowLengths([700, 700, 700, 100, 100, 100], 20, 1600);
    expect(lengths.length).toBeGreaterThan(2);
  });
});

const card = (id: string, width = 200): ElkNode => ({ id, width, height: 54 });
const group = (id: string, children: ElkNode[]): ElkNode => ({
  id,
  layoutOptions: {
    "elk.spacing.nodeNode": "20",
    "elk.padding": "[top=40,left=16,bottom=16,right=16]",
  },
  children,
});

describe("the edges that wrap a group's rows (wrapEdges)", () => {
  const all = () => true;

  test("twelve unconnected cards of 200 px in a group: two rows of six, one edge per column", () => {
    const members = Array.from({ length: 12 }, (_, i) => card(`c${String(i).padStart(2, "0")}`));
    const root: ElkNode = { id: "root", children: [card("top"), group("g", members)] };
    const edges = wrapEdges(root, [], 32, all);
    expect(edges.map((e) => [e.sources[0], e.targets[0]])).toEqual(
      Array.from({ length: 6 }, (_, i) => [`c0${i}`, `c${String(i + 6).padStart(2, "0")}`]),
    );
    expect(edges.every((e) => isWrapEdge(e.id))).toBe(true);
  });

  const twelve = () => Array.from({ length: 12 }, (_, i) => card(`c${String(i).padStart(2, "0")}`));
  const link = (from: number, to: number) => ({
    id: `e${from}-${to}`,
    sources: [`c${String(from).padStart(2, "0")}`],
    targets: [`c${String(to).padStart(2, "0")}`],
  });

  test("a mesh of members, a wide compound, few items or a parent that does not wrap: none", () => {
    const root: ElkNode = { id: "root", children: [group("g", twelve())] };
    // A chain through the twelve: ten lines besides those of its hub, not fewer than six.
    const chain = Array.from({ length: 11 }, (_, i) => link(i, i + 1));
    expect(wrapEdges(root, chain, 32, all)).toEqual([]);
    const wide = group("g", [...twelve().slice(1), group("c00", [card("part", 600)])]);
    expect(wrapEdges({ id: "root", children: [wide] }, [], 32, all)).toEqual([]);
    const nine = group(
      "g",
      twelve()
        .slice(0, 9)
        .map((c) => ({ ...c, width: 400 })),
    );
    expect(wrapEdges({ id: "root", children: [nine] }, [], 32, all)).toEqual([]);
    expect(wrapEdges(root, [], 32, (parent) => parent !== "g")).toEqual([]);
  });

  test("a hub's partners in its lane wrap: the lines through the hub are not a mesh", () => {
    const members = [...twelve(), ...Array.from({ length: 12 }, (_, i) => card(`c${12 + i}`))];
    const root: ElkNode = { id: "root", children: [group("g", members)] };
    // c00 sends to all 23 others: they are one row below it, 23 × 200 px, and wrap.
    const star = Array.from({ length: 23 }, (_, i) => link(0, i + 1));
    expect(wrapEdges(root, star, 32, all).length).toBeGreaterThan(0);
  });
});

describe("an overview's packed rows (packedRows)", () => {
  // A hub with ten partners, the partners also joined in a chain: `topLevelRows` stacks the chain
  // ten rows deep; packed, the hub sits alone on its row between its partners.
  const items = [
    { id: "external", band: 0, width: 200 },
    { id: "hub", band: 1, width: 200 },
    ...Array.from({ length: 10 }, (_, i) => ({ id: `d${i}`, band: 1, width: 200 })),
  ];
  const edge = (source: string, target: string): RowEdge => ({
    id: `${source}>${target}`,
    source,
    target,
    labelled: false,
  });
  const edges = [
    edge("external", "hub"),
    ...Array.from({ length: 10 }, (_, i) => edge(`d${i}`, "hub")),
    ...Array.from({ length: 9 }, (_, i) => edge(`d${i}`, `d${i + 1}`)),
  ];
  const rows = packedRows(items, edges, 32, 1600);

  test("few rows, no line inside a row, every edge handed to ELK down the rows", () => {
    const used = new Set(rows.rows.values());
    expect(used.size).toBeLessThanOrEqual(4);
    for (const e of edges) {
      const [from, to] = rows.turned.has(e.id) ? [e.target, e.source] : [e.source, e.target];
      expect(rows.rows.get(from) ?? 0, e.id).toBeLessThan(rows.rows.get(to) ?? 0);
    }
    expect(rows.spacers.size).toBe(0);
  });

  test("the external band keeps the top row; the hub is on a row of the partners' band", () => {
    expect(rows.rows.get("external")).toBe(0);
    expect(rows.rows.get("hub")).toBeGreaterThan(0);
  });

  test("deterministic", () => {
    expect(packedRows([...items].reverse(), [...edges].reverse(), 32, 1600)).toEqual(rows);
  });
});

describe("laid out", () => {
  beforeAll(warmUpLayout);

  // One department with 24 systems that share no line: one row 24 cards wide before.
  test("a department of 24 unconnected systems wraps into rows within the readable width", async () => {
    const graph = deriveView(
      model(
        department("it"),
        ...Array.from({ length: 24 }, (_, i) =>
          system(`s${String(i).padStart(2, "0")}`, { owner: "it" }),
        ),
      ),
      landscape({ collapsed: [] }),
    );
    const laid = await layoutView(graph);
    expect(laid.layout?.width ?? 0).toBeLessThanOrEqual(WRAP_WIDTH + 200);
    expect(laid.edges).toEqual([]);
    const tops = new Set(laid.nodes.map((node) => node.layout?.y));
    expect(tops.size).toBeGreaterThan(1);
  });

  // A hub with partners in departments of their own, every lane collapsed: the bundles of a
  // context. Its row of collapsed lanes wraps, and the routes stay sound.
  test("a hub's collapsed lanes wrap into rows; routes orthogonal and on their boxes", async () => {
    const graph = deriveView(
      model(
        department("it"),
        system("hub", { owner: "it" }),
        ...Array.from({ length: 20 }, (_, i) => [
          department(`d${String(i).padStart(2, "0")}`),
          system(`p${i}`, { owner: `d${String(i).padStart(2, "0")}` }),
          iface(`i${i}`, "hub", `p${i}`),
        ]).flat(),
      ),
      landscape({ level: "L2", focus: "element:hub", collapsed: "auto" }),
    );
    expect(graph.groups.filter((g) => g.collapsed !== undefined)).toHaveLength(20);
    const laid = await layoutView(graph);
    expect(laid.layout?.width ?? 0).toBeLessThanOrEqual(WRAP_WIDTH + 400);
    expect(laid.edges.some((edge) => isWrapEdge(edge.id))).toBe(false);
    expectOrthogonalRoutes(laid);
    expectRoutesEndOnTheirBoxes(laid);
  });
});

describe("the work budget of a view below the large-view mark (LAYOUT_WORK_BUDGET)", () => {
  beforeAll(warmUpLayout);

  test("the budget lies above the example's most (400) and below what the mark took (8 × 160)", () => {
    expect(LAYOUT_WORK_BUDGET).toBeGreaterThan(400);
    expect(LAYOUT_WORK_BUDGET).toBeLessThan(8 * LARGE_VIEW_ITEMS);
  });

  // The layout of a view near the mark costs more time than a test may take, so the rule
  // is checked as a count: how many runs a view of n items may take.
  test("a view takes runs while they fit: the example's 50 items eight, 157 items four", () => {
    const runs = (items: number) => {
      let taken = 1;
      while (withinWorkBudget(items, taken)) taken++;
      return taken;
    };
    expect(runs(50)).toBeGreaterThanOrEqual(8);
    expect(runs(66)).toBeGreaterThanOrEqual(8);
    expect(runs(157)).toBe(4);
    expect(runs(160)).toBe(4);
    // Below the large view's three only for views above the mark, which take their own path.
    expect(runs(LARGE_VIEW_ITEMS)).toBeGreaterThanOrEqual(3);
  });
});
