import type { ElementKey } from "@c4visual/model";
import { layoutView, type ViewGraph, type ViewNode } from "@c4visual/views";
import type { ElkNode } from "elkjs/lib/elk-api";
import { expect, test } from "vitest";
import { LARGE_VIEW_ITEMS } from "../src/layout/layout-view";

const PLACEMENT = "elk.layered.nodePlacement.strategy";

function node(id: string, parent?: string): ViewNode {
  return {
    id,
    element: id as ElementKey,
    kind: "system",
    label: id,
    ...(parent === undefined ? {} : { parent }),
    status: [],
    details: {},
  };
}

/** Exactly `items` items; a group contains a compound card containing one leaf. */
function nested(items: number): ViewGraph {
  return {
    type: "masterDataMap",
    nodes: [
      node("element:card", "group:department"),
      node("element:child", "element:card"),
      ...Array.from({ length: items - 3 }, (_, i) => node(`element:other_${i}`)),
    ],
    groups: [{ id: "group:department", kind: "department", label: { text: "Department" } }],
    edges: [],
    badges: [],
    legend: [],
  };
}

/** Record the actual input policy without spending any ELK work; geometry uses real ELK elsewhere. */
async function inputOf(graph: ViewGraph): Promise<ElkNode> {
  let captured: ElkNode | undefined;
  const copy = (input: ElkNode): ElkNode => JSON.parse(JSON.stringify(input));
  await layoutView(graph, {
    engine: {
      layout: async (input) => {
        captured ??= copy(input);
        const output = copy(input);
        const place = (shape: ElkNode, depth = 0) => {
          Object.assign(shape, {
            x: depth * 20,
            y: depth * 100,
            width: shape.width ?? 500,
            height: shape.height ?? 400,
          });
          for (const child of shape.children ?? []) place(child, depth + 1);
        };
        place(output);
        return output;
      },
    },
  });
  if (captured === undefined) throw new Error("No layout input was recorded");
  return captured;
}

function shapes(root: ElkNode): Map<string, ElkNode> {
  const found = new Map<string, ElkNode>();
  const visit = (shape: ElkNode) => {
    found.set(shape.id, shape);
    for (const child of shape.children ?? []) visit(child);
  };
  visit(root);
  return found;
}

test("only large-view compound parents receive linear placement; every other option and leaf stays the same", async () => {
  const small = shapes(await inputOf(nested(LARGE_VIEW_ITEMS)));
  const large = shapes(await inputOf(nested(LARGE_VIEW_ITEMS + 1)));
  expect(large.get("root")?.layoutOptions?.[PLACEMENT]).toBe("LINEAR_SEGMENTS");
  expect(small.get("root")?.layoutOptions?.[PLACEMENT]).toBe("NETWORK_SIMPLEX");
  for (const id of ["group:department", "element:card"]) {
    expect(small.get(id)?.layoutOptions?.[PLACEMENT]).toBeUndefined();
    expect(large.get(id)?.layoutOptions).toEqual({
      ...small.get(id)?.layoutOptions,
      [PLACEMENT]: "LINEAR_SEGMENTS",
    });
  }
  expect(large.get("element:child")?.layoutOptions).toEqual(
    small.get("element:child")?.layoutOptions,
  );
  expect(large.get("element:other_0")?.layoutOptions).toEqual(
    small.get("element:other_0")?.layoutOptions,
  );
});

test("a large capability heatmap is laid out without ELK, in its value-chain columns", async () => {
  const nodes = [
    node("capability:root"),
    ...Array.from({ length: LARGE_VIEW_ITEMS }, (_, i) =>
      node(`capability:child_${i}`, "capability:root"),
    ),
  ].map((item) => ({ ...item, kind: "capability" as const }));
  let elkRuns: number | undefined;
  const graph = await layoutView(
    { type: "capabilityHeatmap", nodes, groups: [], edges: [], badges: [], legend: [] },
    {
      engine: {
        layout: () => Promise.reject(new Error("the capability map needs no ELK run")),
      },
      onWork: (work) => {
        elkRuns = work.elkRuns;
      },
    },
  );
  expect(elkRuns).toBe(0);
  const root = graph.nodes.find((item) => item.id === "capability:root")?.layout;
  expect(root).toBeDefined();
  // every child fills the column, stacked 12px apart
  const children = graph.nodes.filter((item) => item.parent === "capability:root");
  expect(new Set(children.map((child) => child.layout?.width))).toEqual(
    new Set([(root?.width ?? 0) - 24]),
  );
});
