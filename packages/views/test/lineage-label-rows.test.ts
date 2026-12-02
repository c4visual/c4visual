import type { ElementKey } from "@c4visual/model";
import {
  LINEAGE_STAGES,
  layoutView,
  type ViewBox,
  type ViewEdge,
  type ViewGraph,
  type ViewNode,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { lineageGroupId } from "../src/lineage/derive-lineage";
import { overlaps } from "./layout-checks";

// The label rows of the lineage diagram's gaps (`lineage-columns.ts`), on a small hand-made graph:
// two DWH tables one below the other, each loaded from three source tables by loads that read
// differently, so that each table has three label rows around its middle.

const tables = ["schema:dwh.a", "schema:dwh.b"];
const sources = ["1", "2", "3"];

function card(
  id: string,
  kind: ViewNode["kind"],
  stage: (typeof LINEAGE_STAGES)[number],
): ViewNode {
  return {
    id,
    element: id as ElementKey,
    kind,
    label: id.replace(/^[a-z]+:/, ""),
    parent: lineageGroupId(stage),
    status: [],
    details: {},
  };
}

function load(source: string, target: string, rhythm: string): ViewEdge {
  return {
    id: `edge:loadedInto:${source}|${target}`,
    kind: "loadedInto",
    source,
    target,
    elements: [],
    bidirectional: false,
    label: { text: `erp_bi · ${rhythm}` },
    status: [],
    details: {},
  };
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function graph(): ViewGraph {
  const sourceCards = tables.flatMap((table) =>
    sources.map((n) => card(`schema:src.${table.slice(-1)}${n}`, "table", "source")),
  );
  const loads = tables.flatMap((table) =>
    sources.map((n, i) =>
      load(
        `schema:src.${table.slice(-1)}${n}`,
        table,
        ["nächtlich", "stündlich", "täglich"][i] ?? "",
      ),
    ),
  );
  const measure = card("measure:umsatz", "measure", "measure");
  const report = card("report:monat", "report", "report");
  const basis = tables.map(
    (table): ViewEdge => ({
      id: `edge:basisFor:${table}|${measure.id}`,
      kind: "basisFor",
      source: table,
      target: measure.id,
      elements: [],
      bidirectional: false,
      status: [],
      details: {},
    }),
  );
  const shown: ViewEdge = {
    id: `edge:shownIn:${measure.id}|${report.id}`,
    kind: "shownIn",
    source: measure.id,
    target: report.id,
    elements: [],
    bidirectional: false,
    status: [],
    details: {},
  };
  const nodes = [
    ...sourceCards,
    ...tables.map((table) => card(table, "table", "dwh")),
    measure,
    report,
  ];
  return {
    type: "lineage",
    nodes: [...nodes].sort(byId),
    edges: [...loads, ...basis, shown].sort(byId),
    groups: LINEAGE_STAGES.map((stage) => ({
      id: lineageGroupId(stage),
      kind: "stage" as const,
      label: { key: `views.lineage.group.${stage}` },
    })),
    badges: [],
    legend: [],
    lineage: {
      focus: measure.element,
      order: nodes.map((node) => node.id),
      untraced: [],
    },
  } as ViewGraph;
}

describe("the lineage diagram's label rows", () => {
  test("the label rows of adjacent DWH tables keep apart: no label box overlaps another", async () => {
    const laidOut = await layoutView(graph());
    const labels = laidOut.edges
      .map((edge) => edge.layout?.label)
      .filter((box): box is ViewBox => box !== undefined);
    expect(labels).toHaveLength(6);
    const touching: string[] = [];
    for (const [i, a] of labels.entries())
      for (const b of labels.slice(i + 1))
        if (overlaps(a, b)) touching.push(`${JSON.stringify(a)} ${JSON.stringify(b)}`);
    expect(touching).toEqual([]);
    // The rows (the loads' last horizontal runs before their tables) at least a row apart.
    const rows = [
      ...new Set(
        laidOut.edges
          .filter((edge) => edge.kind === "loadedInto")
          .map((edge) => edge.layout?.label)
          .filter((box): box is ViewBox => box !== undefined)
          .map((box) => box.y + box.height / 2),
      ),
    ].sort((a, b) => a - b);
    for (const [i, row] of rows.slice(1).entries())
      expect(row - (rows[i] ?? 0)).toBeGreaterThanOrEqual(36);
    // Every label still sits on its line: a horizontal run of it crosses the label box.
    for (const edge of laidOut.edges) {
      const label = edge.layout?.label;
      const points = edge.layout?.points ?? [];
      if (label === undefined) continue;
      const across = points.slice(1).some((b, i) => {
        const a = points[i];
        return (
          a !== undefined &&
          a.y === b.y &&
          label.y <= a.y &&
          a.y <= label.y + label.height &&
          Math.min(a.x, b.x) <= label.x &&
          label.x + label.width <= Math.max(a.x, b.x)
        );
      });
      expect(across, edge.id).toBe(true);
    }
    // The tables keep their lane's order; the same graph, the same boxes.
    const y = (id: string) => laidOut.nodes.find((node) => node.id === id)?.layout?.y ?? 0;
    expect(y("schema:dwh.a")).toBeLessThan(y("schema:dwh.b"));
    expect(await layoutView(graph())).toEqual(laidOut);
  });
});
