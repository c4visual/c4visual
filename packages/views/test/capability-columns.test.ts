// The capability map in value-chain columns: one
// column per domain in the declared order (`heatmap.order`), side by side across the width it is
// drawn for; narrower, the domains flow down as many columns as fit, each right below the one
// above it; every column equally wide, every card filling it; the same graph and width, the same
// layout. Hand-built maps, laid out without ELK, so every case is cheap.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { compile } from "@c4visual/engine";
import type { ElementKey } from "@c4visual/model";
import {
  deriveView,
  layoutView,
  type ViewBox,
  type ViewGraph,
  type ViewNode,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  CAPABILITY_COLUMN_GAP,
  CAPABILITY_MAP_PADDING,
  CAPABILITY_MAP_WIDTH,
  CAPABILITY_READABLE_ZOOM,
  CAPABILITY_TILE_GAP,
  capabilityColumnCount,
  capabilityColumnPlan,
  flowColumns,
  tallestColumns,
} from "../src/layout/capability-columns";
import {
  CAPABILITY_INSET,
  textWidth,
  tileHeight,
  tileMinWidth,
  tileNameLines,
} from "../src/layout/sizes";
import { exportLabelText } from "./export-text";

const capability = (id: string, label: string, parent?: string): ViewNode => ({
  id,
  element: id as ElementKey,
  kind: "capability",
  label,
  ...(parent === undefined ? {} : { parent }),
  status: [],
  details: { coverage: "gap" },
});

/**
 * Seven domains declared in an order that is not their key order (the value chain), with one to
 * eight tiles each, so their columns differ in height; the fourth has a nested capability.
 */
const DOMAINS = [
  ["markt", 7],
  ["entwicklung", 4],
  ["supply", 5],
  ["fertigung", 6],
  ["qualitaet", 4],
  ["service", 3],
  ["finanzen", 8],
] as const;

function map(): ViewGraph {
  const nodes: ViewNode[] = [];
  const order: ElementKey[] = [];
  for (const [index, [name, tiles]] of DOMAINS.entries()) {
    const id = `capability:${name}`;
    nodes.push(capability(id, `Bereich ${index}`));
    order.push(id as ElementKey);
    // children declared from the last key to the first: the declared order, not the key order
    for (let j = tiles - 1; j >= 0; j--) {
      const child = `capability:${name}_${j}`;
      nodes.push(capability(child, `Fähigkeit ${index}.${j}`, id));
      order.push(child as ElementKey);
      if (name === "fertigung" && j === 0) {
        const sub = `capability:${name}_${j}_teil`;
        nodes.push(capability(sub, "Teilfähigkeit", child));
        order.push(sub as ElementKey);
      }
    }
  }
  return {
    type: "capabilityHeatmap",
    nodes: [...nodes].sort((a, b) => (a.id < b.id ? -1 : 1)),
    edges: [],
    groups: [],
    badges: [],
    legend: [],
    heatmap: { colorBy: "coverage", buckets: [], refs: {}, order },
  };
}

function box(graph: ViewGraph, id: string): ViewBox {
  const layout = graph.nodes.find((node) => node.id === id)?.layout;
  expect(layout, id).toBeDefined();
  return layout as ViewBox;
}

const domainIds = DOMAINS.map(([name]) => `capability:${name}`);

/** The domains' boxes grouped into columns by their left edge, left to right, top to bottom. */
function columnsOf(graph: ViewGraph): string[][] {
  const columns = new Map<number, string[]>();
  for (const id of domainIds) {
    const { x } = box(graph, id);
    columns.set(x, [...(columns.get(x) ?? []), id]);
  }
  return [...columns]
    .sort(([a], [b]) => a - b)
    .map(([, ids]) => ids.sort((a, b) => box(graph, a).y - box(graph, b).y));
}

/** Each width laid out once in this file. */
const laidOut = new Map<number | undefined, Promise<ViewGraph>>();
function at(width?: number): Promise<ViewGraph> {
  let graph = laidOut.get(width);
  if (graph === undefined) {
    graph = layoutView(map(), width === undefined ? {} : { width });
    laidOut.set(width, graph);
  }
  return graph;
}

describe("the capability map's value-chain columns", () => {
  test("a wide width: every domain in one row, in the declared order, filling the width", async () => {
    const graph = await at(3300);
    const columns = columnsOf(graph);
    expect(columns).toEqual(domainIds.map((id) => [id]));
    for (const id of domainIds) expect(box(graph, id).y).toBe(CAPABILITY_MAP_PADDING);
    // the columns fill the width: the last ends at most a few pixels before its padding
    const last = box(graph, domainIds[domainIds.length - 1] as string);
    expect(3300 - CAPABILITY_MAP_PADDING - (last.x + last.width)).toBeLessThan(DOMAINS.length);
    expect(graph.layout?.width).toBeLessThanOrEqual(3300);
    expect(graph.layout?.width).toBeGreaterThan(3300 - DOMAINS.length);
  });

  test.each([3300, 1500, 1000, undefined])(
    "width %s: every column and every card at one level is equally wide and fills its column",
    async (width) => {
      const graph = await at(width);
      const columnWidth = box(graph, domainIds[0] as string).width;
      for (const id of domainIds) expect(box(graph, id).width, id).toBe(columnWidth);
      for (const node of graph.nodes) {
        if (node.parent === undefined) continue;
        const parent = box(graph, node.parent);
        const own = box(graph, node.id);
        expect(own.x, node.id).toBe(parent.x + CAPABILITY_INSET.side);
        expect(own.width, node.id).toBe(parent.width - 2 * CAPABILITY_INSET.side);
      }
    },
  );

  test.each([3300, 1500, 1000, undefined])(
    "width %s: no gaps; the domains of a column stack 32px apart, their cards 12px apart, in the declared order",
    async (width) => {
      const graph = await at(width);
      const columns = columnsOf(graph);
      // the columns read the declared order down, then across
      expect(columns.flat()).toEqual(domainIds);
      for (const [index, column] of columns.entries()) {
        const left = box(graph, column[0] as string).x;
        expect(left).toBe(
          CAPABILITY_MAP_PADDING +
            index * (box(graph, column[0] as string).width + CAPABILITY_COLUMN_GAP),
        );
        let y = CAPABILITY_MAP_PADDING;
        for (const id of column) {
          expect(box(graph, id).y, id).toBe(y);
          y += box(graph, id).height + CAPABILITY_COLUMN_GAP;
        }
      }
      for (const [name, tiles] of DOMAINS) {
        const domain = box(graph, `capability:${name}`);
        let y = domain.y + CAPABILITY_INSET.top;
        for (let j = tiles - 1; j >= 0; j--) {
          const tile = box(graph, `capability:${name}_${j}`);
          expect(tile.y, `${name}_${j}`).toBe(y);
          y += tile.height + CAPABILITY_TILE_GAP;
        }
        expect(domain.y + domain.height).toBe(y - CAPABILITY_TILE_GAP + CAPABILITY_INSET.bottom);
      }
    },
  );

  test("narrower: as many columns as fit at the readable zoom, at their narrowest", async () => {
    const graph = await at(1000);
    const columns = columnsOf(graph);
    const columnWidth = box(graph, domainIds[0] as string).width;
    expect(columns.length).toBe(
      capabilityColumnCount(
        DOMAINS.length,
        columnWidth,
        Math.floor(1000 / CAPABILITY_READABLE_ZOOM) - 2 * CAPABILITY_MAP_PADDING,
      ),
    );
    expect(columns.length).toBeGreaterThan(1);
    expect(columns.length).toBeLessThan(DOMAINS.length);
  });

  test("without a canvas: the aspect of 1920 × 1080, the columns at their narrowest", async () => {
    const graph = await at(undefined);
    expect(graph.layout?.width).toBeLessThanOrEqual(CAPABILITY_MAP_WIDTH);
    const widest = await at(3300);
    expect(box(graph, domainIds[0] as string).width).toBeLessThan(
      box(widest, domainIds[0] as string).width,
    );
  });

  test("is deterministic: the same graph and width give deep-equal positions", async () => {
    expect(await layoutView(map(), { width: 1500 })).toEqual(await at(1500));
  });

  test("a hand-built map without `heatmap.order` stands in key order", async () => {
    const plain = map();
    const graph = await layoutView({ ...plain, heatmap: undefined }, { width: 3300 });
    expect(columnsOf(graph).flat()).toEqual([...domainIds].sort());
  });
});

describe("the flow of the domains into columns", () => {
  test("takes the domains in order, split where the tallest column is lowest", () => {
    // the demo company's seven domains at their narrowest, in five columns: the tallest is
    // Finanzen alone, Entwicklung + Supply Chain and Qualität + Service share a column
    expect(flowColumns([662, 392, 458, 578, 392, 308, 730], 5, 32)).toEqual([
      [0],
      [1, 2],
      [3],
      [4, 5],
      [6],
    ]);
    expect(flowColumns([1, 1, 1], 3, 32)).toEqual([[0], [1], [2]]);
    expect(flowColumns([1, 1, 1], 1, 32)).toEqual([[0, 1, 2]]);
    // more columns than domains: one each
    expect(flowColumns([5, 5], 4, 32)).toEqual([[0], [1]]);
    expect(flowColumns([], 3, 32)).toEqual([]);
  });

  test("gives every column a domain and keeps the order", () => {
    const heights = [400, 80, 80, 80, 80, 80, 80, 80];
    for (let count = 1; count <= heights.length; count++) {
      const columns = flowColumns(heights, count, 32);
      expect(columns).toHaveLength(count);
      expect(columns.flat()).toEqual(heights.map((_, i) => i));
      for (const column of columns) expect(column.length).toBeGreaterThan(0);
    }
  });

  test("the tallest column for every count, from one table: as each count's flow, in n³/6 steps", () => {
    // 60 domains of 60 to 700 px, the same every run
    let seed = 7;
    const heights = Array.from({ length: 60 }, () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return 60 + (seed % 641);
    });
    const { tallest, steps } = tallestColumns(heights, 32);
    expect(tallest).toHaveLength(heights.length);
    for (let count = 1; count <= heights.length; count++) {
      const columns = flowColumns(heights, count, 32);
      const flowed = Math.max(
        ...columns.map(
          (column) =>
            column.reduce((sum, position) => sum + (heights[position] ?? 0), 0) +
            (column.length - 1) * 32,
        ),
      );
      expect(tallest[count - 1], `${count} columns`).toBe(flowed);
    }
    // One table for every count: about n³/6 steps, where a flow per count took about n⁴/8.
    const n = heights.length;
    expect(steps).toBeLessThanOrEqual(n ** 3 / 6 + n ** 2);
    expect(tallestColumns([], 32)).toEqual({ tallest: [], steps: 0 });
  });

  test("the column count: at least one, at most one per domain", () => {
    expect(capabilityColumnCount(0, 200, 5000)).toBe(0);
    expect(capabilityColumnCount(7, 200, 100)).toBe(1);
    expect(capabilityColumnCount(7, 200, 200 * 3 + 32 * 2)).toBe(3);
    expect(capabilityColumnCount(7, 200, 200 * 3 + 32 * 2 - 1)).toBe(2);
    expect(capabilityColumnCount(7, 200, 99_999)).toBe(7);
  });

  test("the plan: the column count whose drawing fits the canvas at the largest zoom", () => {
    // n columns: n × 100 wide, 700 / n high
    const sizeAt = (count: number) => ({ width: count * 100, height: 700 / count });
    expect(capabilityColumnPlan(7, sizeAt, { width: 700, height: 100 })).toEqual({
      count: 7,
      zoom: 1,
    });
    expect(capabilityColumnPlan(7, sizeAt, { width: 100, height: 700 })).toEqual({
      count: 1,
      zoom: 1,
    });
    // 400 × 400: two columns (200 × 350) and three (300 × 233) are limited by height and width
    expect(capabilityColumnPlan(7, sizeAt, { width: 400, height: 400 }).count).toBe(3);
  });

  test("a wide, short canvas gets more columns than a narrow, tall one; the order stays", async () => {
    const wide = await layoutView(map(), { width: 2400, height: 600 });
    const tall = await layoutView(map(), { width: 1200, height: 2400 });
    expect(columnsOf(wide).length).toBeGreaterThan(columnsOf(tall).length);
    expect(columnsOf(wide).flat()).toEqual(domainIds);
    expect(columnsOf(tall).flat()).toEqual(domainIds);
    // each fills its canvas's width at the zoom it fits at
    for (const [graph, canvas] of [
      [wide, { width: 2400, height: 600 }],
      [tall, { width: 1200, height: 2400 }],
    ] as const) {
      const size = graph.layout ?? { width: 1, height: 1 };
      const zoom = Math.min(1, canvas.width / size.width, canvas.height / size.height);
      expect(canvas.width - size.width * zoom).toBeLessThan(DOMAINS.length + 1);
    }
  });
});

describe("a tile's name wraps to two lines rather than being cut", () => {
  const name = "Betriebs- und Maschinendatenerfassung";

  test("the narrowest tile holds the name in two lines, its longest word whole", () => {
    // the longest word sets it: "Maschinendatenerfassung" on a line of its own
    const width = tileMinWidth(name, undefined);
    expect(tileNameLines(name, width - 27)).toBe(2);
    expect(width - 27).toBe(Math.ceil(textWidth("Maschinendatenerfassung", 14)));
    // two lines set it: one pixel less and the name takes three
    const long = "Kunden und Partner im Service vor Ort betreuen";
    const narrowest = tileMinWidth(long, undefined);
    expect(tileNameLines(long, narrowest - 27)).toBe(2);
    expect(tileNameLines(long, narrowest - 28)).toBe(3);
  });

  test("a tile is 18px higher where its name takes two lines", () => {
    const narrow = tileMinWidth(name, undefined);
    expect(tileHeight(name, undefined, narrow)).toBe(56 + 18);
    expect(tileHeight(name, undefined, 600)).toBe(56);
    expect(tileHeight("Kurz", undefined, narrow)).toBe(56);
  });
});

describe("the demo company's capability map", () => {
  const DEMO_COMPANY = new URL("../../../examples/demo-company/", import.meta.url);
  /** The demo company's map by coverage, as the web derives it (Management, German labels). */
  const demo = (async () => {
    const { model, diagnostics } = await compile(
      new Map(
        readdirSync(DEMO_COMPANY, { recursive: true, encoding: "utf8" })
          .map((name) => name.replaceAll("\\", "/"))
          .filter((name) => statSync(new URL(name, DEMO_COMPANY)).isFile())
          .sort()
          .map((path) => [path, readFileSync(new URL(path, DEMO_COMPANY), "utf8")]),
      ),
    );
    return deriveView(
      model,
      { type: "capabilityHeatmap", audience: "management", filters: {}, ref: "main" },
      diagnostics,
    );
  })();
  /** The value chain as catalog/capabilities.c4v declares it. */
  const declared = [
    "capability:markt_kunde",
    "capability:entwicklung",
    "capability:supply_chain",
    "capability:fertigung",
    "capability:qualitaet",
    "capability:service",
    "capability:finanzen_verwaltung",
  ];
  /**
   * The canvas apps/web lays the map out for in a window of `width` × `height` px (`fitRoom`: the
   * fit's 8 % padding off): across, the content column without the menu (220px), the page's
   * padding (2 × 32px) and the panel's border (2 × 1px); down, the window less its 24px margin
   * (at least 420px), less the legend row (64px).
   */
  const fitRoom = (size: number) => size - 2 * Math.floor((size - size / 1.08) / 2);
  const roomOf = (width: number, height: number) => ({
    width: fitRoom(width - 220 - 64 - 2),
    height: fitRoom(Math.max(420, height - 24) - 64),
  });
  const columnsAt = async (width: number, height: number) => {
    const room = roomOf(width, height);
    const graph = await layoutView(await demo, { ...room, labelText: exportLabelText("de") });
    const domains = graph.nodes.filter((node) => node.parent === undefined);
    const columns = new Map<number, ViewNode[]>();
    for (const domain of domains) {
      const x = domain.layout?.x ?? 0;
      columns.set(x, [...(columns.get(x) ?? []), domain]);
    }
    const size = graph.layout ?? { width: 1, height: 1 };
    return {
      graph,
      room,
      zoom: Math.min(1, room.width / size.width, room.height / size.height),
      columns: [...columns]
        .sort(([a], [b]) => a - b)
        .map(([, column]) =>
          column.sort((a, b) => (a.layout?.y ?? 0) - (b.layout?.y ?? 0)).map((node) => node.id),
        ),
    };
  };

  test("lists its domains in the declared value chain", async () => {
    const order = (await demo).heatmap?.order ?? [];
    expect(order.filter((key) => declared.includes(key))).toEqual(declared);
  });

  /** The domains in five columns: two short ones share a column twice, the heights balanced. */
  const five = [
    ["capability:markt_kunde"],
    ["capability:entwicklung", "capability:supply_chain"],
    ["capability:fertigung"],
    ["capability:qualitaet", "capability:service"],
    ["capability:finanzen_verwaltung"],
  ];

  test.each([
    // wide and short: six columns at zoom 1 match its shape better than one row of seven
    [3840, 1859, [...five.slice(0, 1), ...(five[1] ?? []).map((id) => [id]), ...five.slice(2)]],
    // five columns fill both its width and its height at about 0.99
    [1920, 1080, five],
    // the same five at about 0.81
    [1440, 900, five],
  ])(
    "at %i×%i: the declared order down balanced columns, no gaps, equal cards, readable, filling the canvas",
    async (width, height, expected) => {
      const { graph, room, zoom, columns } = await columnsAt(width, height);
      expect(columns).toEqual(expected);
      for (const column of columns) {
        let y = CAPABILITY_MAP_PADDING;
        for (const id of column) {
          expect(box(graph, id).y, id).toBe(y);
          y += box(graph, id).height + CAPABILITY_COLUMN_GAP;
        }
      }
      const tiles = graph.nodes.filter((node) => node.parent !== undefined);
      expect(new Set(tiles.map((node) => node.layout?.width)).size).toBe(1);
      expect(zoom).toBeGreaterThanOrEqual(CAPABILITY_READABLE_ZOOM);
      // fitted at that zoom the map fills the width (within its columns' rounding) and, below
      // zoom 1, the height too (within one card)
      expect(room.width - (graph.layout?.width ?? 0) * zoom).toBeLessThan(declared.length + 1);
      if (zoom < 1) {
        expect(room.height - (graph.layout?.height ?? 0) * zoom).toBeLessThan(90);
      }
    },
  );
});
