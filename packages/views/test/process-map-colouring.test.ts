import { type CompileResult, compile } from "@c4visual/engine";
import {
  deriveView,
  layoutView,
  PROCESS_MAP_DEPARTMENT_PROPERTY,
  type ProcessMapRequest,
  type ViewGraph,
} from "@c4visual/views";
import {
  EXPORT_THEMES,
  propertyLegendRows,
  renderViewSvg,
  STANDARD_DEPARTMENT_COLOURS,
  withStandardColours,
} from "@c4visual/views/export";
import { beforeAll, describe, expect, test } from "vitest";
import { exportLabelText } from "./export-text";

// „Einfärben nach“ of the process map (#402): review status, lifecycle and department as card
// facets and the graph's propertyColoring; Standard's colours and a saved profile's override in
// the export and the legend.

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }\n',
  "catalog/organization.c4v": 'company muster "Muster GmbH" {}\n',
  "catalog/value-streams.c4v": [
    'valueStream o2c "Order-to-Cash" {',
    '  stage anfrage "Anfrage"',
    '  stage auftrag "Auftrag"',
    "}",
    "",
  ].join("\n"),
  "departments/vertrieb/vertrieb.c4v": [
    'department vertrieb "Vertrieb" {',
    '  process angebot "Angebot erstellen" {',
    "    category core",
    "    stage o2c.anfrage",
    '    properties { review_status "approved" }',
    "  }",
    '  process auftrag "Auftrag erfassen" {',
    "    category core",
    "    stage o2c.auftrag",
    '    properties { review_status "draft"  lifecycle "planned" }',
    "  }",
    '  process strategie "Strategie" { category management }',
    "}",
    "",
  ].join("\n"),
  "departments/logistik/logistik.c4v": [
    'department logistik "Logistik" {',
    '  process versand "Versand" {',
    "    category core",
    "    stage o2c.auftrag",
    '    properties { review_status "rework" }',
    "  }",
    "}",
    "",
  ].join("\n"),
};

let workspace: CompileResult;
beforeAll(async () => {
  workspace = await compile(new Map(Object.entries(FILES)));
});

function map(fields: Partial<Omit<ProcessMapRequest, "type">> = {}): ViewGraph {
  return deriveView(
    workspace.model,
    { type: "processMap", audience: "keyUser", filters: {}, ref: "main", ...fields },
    workspace.diagnostics,
  );
}

const facetOf = (graph: ViewGraph, id: string) =>
  graph.nodes.find((node) => node.id === id)?.propertyFacet;

describe("the process map's colouring", () => {
  test("Standard colours nothing, but the map lists every drawn status", () => {
    const graph = map();
    expect(graph.propertyColoring).toBeUndefined();
    expect(graph.nodes.every((node) => node.propertyFacet === undefined)).toBe(true);
    expect(graph.processMap?.reviewStatuses).toEqual({
      "process:angebot": "approved",
      "process:auftrag": "draft",
      "process:versand": "rework",
    });
  });

  test("by review status: the values present in their order, „ohne Status“ last", () => {
    const graph = map({ colorBy: "reviewStatus" });
    expect(facetOf(graph, "process:angebot")).toEqual({
      value: "approved",
      label: { key: "review_status.approved", params: { ns: "enums" } },
    });
    expect(facetOf(graph, "process:strategie")).toEqual({
      label: { key: "views.processMap.colour.noStatus" },
    });
    const coloring = graph.propertyColoring;
    expect(coloring?.property).toBe("review_status");
    expect(coloring?.buckets.map((bucket) => [bucket.value, bucket.items])).toEqual([
      ["draft", ["process:auftrag"]],
      ["approved", ["process:angebot"]],
      ["rework", ["process:versand"]],
      [undefined, ["process:strategie"]],
    ]);
  });

  test("an own scale's values carry no grade: the legend draws no look the cards lack (#424)", async () => {
    const scaled = await compile(
      new Map(
        Object.entries({
          ...FILES,
          "catalog/scales.c4v": 'propertyScale review_status "draft", "approved", "rework"\n',
        }),
      ),
    );
    const graph = deriveView(
      scaled.model,
      {
        type: "processMap",
        audience: "keyUser",
        filters: {},
        ref: "main",
        colorBy: "reviewStatus",
      },
      scaled.diagnostics,
    );
    const facets = graph.nodes.flatMap((node) =>
      node.propertyFacet === undefined ? [] : [node.propertyFacet],
    );
    expect(facets.length).toBeGreaterThan(0);
    expect(facets.some((facet) => facet.grade !== undefined)).toBe(false);
    expect(graph.propertyColoring?.buckets.some((bucket) => bucket.grade !== undefined)).toBe(
      false,
    );
  });

  test("by lifecycle: an unset lifecycle is „nicht angegeben“", () => {
    const coloring = map({ colorBy: "lifecycle" }).propertyColoring;
    expect(coloring?.property).toBe("lifecycle");
    expect(coloring?.buckets.map((bucket) => bucket.value)).toEqual(["planned", undefined]);
    expect(coloring?.buckets[1]?.label).toEqual({ key: "views.heatmap.property.unset" });
  });

  test("by department: in the rows' order, each named", () => {
    const coloring = map({ colorBy: "department" }).propertyColoring;
    expect(coloring?.property).toBe(PROCESS_MAP_DEPARTMENT_PROPERTY);
    expect(coloring?.buckets.map((bucket) => [bucket.value, bucket.label])).toEqual([
      ["org:vertrieb", { text: "Vertrieb" }],
      ["org:logistik", { text: "Logistik" }],
    ]);
    const colours = withStandardColours(coloring?.property, undefined, coloring?.buckets);
    expect(colours).toEqual({
      "org:vertrieb": STANDARD_DEPARTMENT_COLOURS[0],
      "org:logistik": STANDARD_DEPARTMENT_COLOURS[1],
    });
  });

  test("Standard's status colours, a saved profile's override value by value, in the legend", () => {
    const coloring = map({ colorBy: "reviewStatus" }).propertyColoring;
    const standard = withStandardColours("review_status", undefined);
    expect(standard).toEqual({
      draft: "blue",
      in_review: "amber",
      approved: "green",
      rework: "red",
    });
    const profile = withStandardColours("review_status", { approved: "teal", draft: "nope" });
    expect(profile?.approved).toBe("teal");
    expect(profile?.draft).toBe("blue");
    const rows = propertyLegendRows(coloring, profile);
    expect(rows.map((row) => row.colour)).toEqual(["blue", "teal", "red", undefined]);
  });

  test("the export tints the coloured cards and lists the values in its legend", async () => {
    const graph = await layoutView(map({ colorBy: "reviewStatus" }));
    const options = {
      labelText: exportLabelText("de"),
      metadata: {
        company: "Muster GmbH",
        view: "Prozesslandkarte",
        ref: "main",
        commit: "abc1234",
        date: "2026-12-12",
        asOf: "Stand",
      },
    };
    const { svg } = renderViewSvg(graph, options);
    const light = EXPORT_THEMES.light;
    expect(svg).toContain(`data-palette="approved"`);
    expect(svg).toContain(light["palette-green-tint"]);
    expect(svg).toContain("Angebot erstellen · Abgestimmt");
    for (const text of ["Status", "Entwurf", "Abgestimmt", "Überarbeitung nötig", "ohne Status"]) {
      expect(svg, text).toContain(text);
    }
    const custom = renderViewSvg(graph, { ...options, propertyColours: { approved: "teal" } });
    expect(custom.svg).toContain(light["palette-teal-tint"]);
    expect(custom.svg).not.toContain(light["palette-green-tint"]);
  });
});
