import { type CompileResult, compile } from "@c4visual/engine";
import {
  deriveView,
  layoutView,
  type ViewBox,
  type ViewEdge,
  type ViewGraph,
  type ViewPoint,
} from "@c4visual/views";
import { beforeAll, describe, expect, test } from "vitest";
import { expectOrthogonalRoutes, expectRoutesBetweenEndpoints } from "./layout-checks";

// The process map's lines (#267) on a made-up workspace whose process „Drehscheibe“ has many
// neighbours: follow-ups in one column (also stacked in one cell), in later columns and in its
// own column, predecessors in one column and in its own, and a dozen hand-off hints (a document
// it writes that many processes read). The canvas draws a card's declared lines together and one
// hint's line at a time, so no two of those may share a stretch, and no line runs through a card.

const STAGES = ["s1", "s2", "s3", "s4", "s5"];
const DEPARTMENTS = ["d1", "d2", "d3", "d4"];

interface Process {
  readonly key: string;
  readonly department: string;
  readonly stage: string;
  readonly triggers?: readonly string[];
  readonly writes?: boolean;
  readonly reads?: boolean;
}

const PROCESSES: readonly Process[] = [
  {
    key: "hub",
    department: "d2",
    stage: "s2",
    writes: true,
    triggers: ["f1", "f2", "f3", "f4", "f5", "f6", "f7"],
  },
  // Follow-ups: three rows of one column (two of them stacked in d2's cell), later columns, and
  // one in the hub's own column.
  { key: "f1", department: "d1", stage: "s3" },
  { key: "f2", department: "d2", stage: "s3" },
  { key: "f3", department: "d3", stage: "s3" },
  { key: "f4", department: "d2", stage: "s3" },
  { key: "f5", department: "d4", stage: "s4" },
  { key: "f6", department: "d1", stage: "s5" },
  { key: "f7", department: "d3", stage: "s2" },
  // Predecessors: four rows of the first column and one in the hub's own column.
  { key: "p1", department: "d1", stage: "s1", triggers: ["hub"] },
  { key: "p2", department: "d2", stage: "s1", triggers: ["hub"] },
  { key: "p3", department: "d3", stage: "s1", triggers: ["hub"] },
  { key: "p4", department: "d4", stage: "s1", triggers: ["hub"] },
  { key: "p5", department: "d4", stage: "s2", triggers: ["hub"] },
  // Readers of the hub's document: each a hand-off hint.
  ...[
    ["r1", "d1", "s3"],
    ["r2", "d3", "s4"],
    ["r3", "d4", "s3"],
    ["r4", "d1", "s4"],
    ["r5", "d2", "s5"],
    ["r6", "d3", "s5"],
    ["r7", "d4", "s5"],
    ["r8", "d2", "s4"],
    ["r9", "d1", "s4"],
    ["r10", "d3", "s3"],
    ["r11", "d4", "s4"],
    ["r12", "d2", "s3"],
  ].map(([key, department, stage]) => ({
    key: key as string,
    department: department as string,
    stage: stage as string,
    reads: true,
  })),
];

function departmentFile(department: string): string {
  const lines = [`department ${department} "Abteilung ${department}" {`];
  for (const process of PROCESSES.filter((entry) => entry.department === department)) {
    lines.push(`  process ${process.key} "Prozess ${process.key}" {`);
    lines.push("    category core");
    lines.push(`    stage vs.${process.stage}`);
    if (process.triggers !== undefined) lines.push(`    triggers ${process.triggers.join(", ")}`);
    if (process.writes === true || process.reads === true) {
      lines.push(`    step s "Beleg bearbeiten" {`);
      lines.push("      system erp");
      lines.push(`      ${process.writes === true ? "writes" : "reads"} beleg`);
      lines.push("    }");
    }
    lines.push("  }");
  }
  lines.push("}", "");
  return lines.join("\n");
}

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }\n',
  "catalog/organization.c4v": 'company muster "Muster GmbH" {}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  "catalog/data.c4v": 'transactionData beleg "Beleg" { origin erp }\n',
  "catalog/value-streams.c4v": [
    'valueStream vs "Wertstrom" {',
    ...STAGES.map((stage) => `  stage ${stage} "Abschnitt ${stage}"`),
    "}",
    "",
  ].join("\n"),
  ...Object.fromEntries(
    DEPARTMENTS.map((department) => [
      `departments/${department}/${department}.c4v`,
      departmentFile(department),
    ]),
  ),
};

let workspace: CompileResult;
let graph: ViewGraph;

beforeAll(async () => {
  workspace = await compile(new Map(Object.entries(FILES)));
  graph = await layoutView(
    deriveView(
      workspace.model,
      { type: "processMap", audience: "expert", filters: {}, ref: "main" },
      workspace.diagnostics,
    ),
  );
});

/** A line's segments. */
function segments(edge: ViewEdge): [ViewPoint, ViewPoint][] {
  const points = edge.layout?.points ?? [];
  return points.slice(1).map((to, index) => [points[index] as ViewPoint, to]);
}

/** Whether two segments lie on one another for more than a pixel. */
function shareStretch([a, b]: [ViewPoint, ViewPoint], [c, d]: [ViewPoint, ViewPoint]): boolean {
  if (a.x === b.x && c.x === d.x && a.x === c.x) {
    const top = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
    const bottom = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
    return bottom - top > 1;
  }
  if (a.y === b.y && c.y === d.y && a.y === c.y) {
    const left = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
    const right = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
    return right - left > 1;
  }
  return false;
}

/** The pairs of lines in `lines` that share a stretch. */
function overlapping(lines: readonly ViewEdge[]): string[] {
  const found: string[] = [];
  for (const [index, line] of lines.entries())
    for (const other of lines.slice(index + 1))
      if (segments(line).some((s) => segments(other).some((t) => shareStretch(s, t))))
        found.push(`${line.id} / ${other.id}`);
  return found;
}

const touches = (edge: ViewEdge, card: string) => edge.source === card || edge.target === card;

describe("the process map's lines (#267)", () => {
  test("the workspace has the neighbours the test is about", () => {
    expect(workspace.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const hub = graph.edges.filter((edge) => touches(edge, "process:hub"));
    expect(hub.filter((edge) => edge.kind === "followUp")).toHaveLength(12);
    expect(hub.filter((edge) => edge.kind === "handOffHint")).toHaveLength(12);
  });

  test("a card's declared lines, and each of its hints with them, share no stretch", () => {
    for (const node of graph.nodes) {
      const own = graph.edges.filter((edge) => touches(edge, node.id));
      const declared = own.filter((edge) => edge.kind === "followUp");
      expect(overlapping(declared), node.id).toEqual([]);
      for (const hint of own.filter((edge) => edge.kind === "handOffHint"))
        expect(overlapping([...declared, hint]), `${node.id} with ${hint.id}`).toEqual([]);
    }
  });

  test("lines leave and enter a card at points of their own", () => {
    const ends = (edge: ViewEdge, card: string) => {
      const points = edge.layout?.points ?? [];
      const end = edge.source === card ? points[0] : points[points.length - 1];
      return `${end?.x},${end?.y}`;
    };
    const declared = graph.edges.filter(
      (edge) => edge.kind === "followUp" && touches(edge, "process:hub"),
    );
    const points = declared.map((edge) => ends(edge, "process:hub"));
    expect(new Set(points).size).toBe(points.length);
  });

  test("no line runs through another card; every line is orthogonal", () => {
    for (const edge of graph.edges) {
      for (const node of graph.nodes) {
        if (touches(edge, node.id)) continue;
        const card = node.layout as ViewBox;
        for (const [from, to] of segments(edge)) {
          const through =
            Math.max(from.x, to.x) > card.x + 1 &&
            Math.min(from.x, to.x) < card.x + card.width - 1 &&
            Math.max(from.y, to.y) > card.y + 1 &&
            Math.min(from.y, to.y) < card.y + card.height - 1;
          expect(through, `${edge.id} through ${node.id}`).toBe(false);
        }
      }
    }
    expectOrthogonalRoutes(graph);
    expectRoutesBetweenEndpoints(graph);
  });

  test("the same workspace gives the same lines", async () => {
    const again = await layoutView(
      deriveView(
        workspace.model,
        { type: "processMap", audience: "expert", filters: {}, ref: "main" },
        workspace.diagnostics,
      ),
    );
    expect(again.edges.map((edge) => edge.layout)).toEqual(graph.edges.map((edge) => edge.layout));
  });
});
