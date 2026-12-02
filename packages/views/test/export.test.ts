import {
  deriveView,
  EDGE_KINDS,
  layoutView,
  propertyFacetParts,
  type ViewEdge,
  type ViewGraph,
} from "@c4visual/views";
import {
  EXPORT_THEMES,
  type ExportMetadata,
  exportPalette,
  renderTableSvg,
  renderViewSvg,
} from "@c4visual/views/export";
import { beforeAll, describe, expect, test } from "vitest";
import { monoWidth, textWidth } from "../src/layout/sizes";
import { capability, iface, model, system, withScales } from "./builders";
import { scenarioChanges, scenarioHead } from "./changes-fixture";
import { exampleDiagnostics, exampleElements, exampleModel, exampleStepSequences } from "./example";
import { exportLabelText } from "./export-text";
import { heatmap, journey, landscape, masterDataMap } from "./request";
import { warmUpLayout } from "./warm-up";

const metadata: ExportMetadata = {
  company: "Muster Fertigung GmbH",
  view: "Ansicht",
  ref: "scenario/erp-2027",
  commit: "0123456789abcdef0123456789abcdef01234567",
  date: "2026-11-15",
  asOf: "Stand",
};
const labelText = exportLabelText("de");
const requests = [
  journey("process:o2c"),
  masterDataMap({ focus: "data:material", audience: "expert" }),
  heatmap(),
  landscape({ collapsed: "all" }),
];
const names = ["processJourney", "masterDataMap", "capabilityHeatmap", "landscape"];
beforeAll(warmUpLayout);

describe("standalone example exports", () => {
  for (const [i, request] of requests.entries()) {
    test(`${names[i]} has deterministic complete goldens in both themes`, async () => {
      const graph = await layoutView(
        deriveView(exampleModel(), request, exampleDiagnostics(), {
          stepSequences: exampleStepSequences(),
        }),
        { labelText },
      );
      const original = JSON.stringify(graph);
      for (const theme of ["light", "dark"] as const) {
        const result = renderViewSvg(graph, { metadata, labelText, theme });
        expect((result.svg.match(/data-node=/gu) ?? []).length).toBe(graph.nodes.length);
        expect((result.svg.match(/data-group=/gu) ?? []).length).toBe(graph.groups.length);
        expect((result.svg.match(/data-edge=/gu) ?? []).length).toBe(graph.edges.length);
        expect((result.svg.match(/data-badge=/gu) ?? []).length).toBe(graph.badges.length);
        const routes = [...result.svg.matchAll(/<polyline points="([^"]+)"/gu)].map((m) =>
          m[1]?.split(" ").map((v) => v.split(",").map(Number)),
        );
        expect(routes).toEqual(graph.edges.map((e) => e.layout?.points.map((v) => [v.x, v.y])));
        expect(result.svg).not.toMatch(/<(?:script|image|foreignObject)\b|\son[a-z]+=/iu);
        expect(result.svg).not.toMatch(/\b(?:href|src)=/iu);
        if (request.type === "landscape") {
          expect(graph.groups.some((g) => g.collapsed !== undefined)).toBe(true);
          expect(graph.edges.some((e) => e.bundle !== undefined)).toBe(true);
          for (const group of graph.groups)
            for (const count of group.collapsed?.counts ?? [])
              expect(result.svg).toContain(labelText(count.label));
        }

        expect(result).toEqual(renderViewSvg(graph, { metadata, labelText, theme }));
        expect(result.svg).not.toContain("var(--");
        expect(result.svg).not.toContain("foreignObject");
        expect(result.svg).not.toContain("{{");
        for (const node of graph.nodes) expect(result.svg).toContain(`data-node="${node.id}"`);
        for (const edge of graph.edges)
          expect(result.svg).toContain(`data-edge="${edge.id.replaceAll("&", "&amp;")}"`);
        for (const group of graph.groups) expect(result.svg).toContain(`data-group="${group.id}"`);
        expect(result.svg).toContain(metadata.commit);
        expect(result.svg).toContain("scenario/erp-2027");
        expect(result.svg).toContain("2026-11-15");
        await expect(result.svg).toMatchFileSnapshot(`./golden/export/${names[i]}-${theme}.svg`);
      }
      expect(JSON.stringify(graph)).toBe(original);
    });
  }
});

test("missing layout and nonfinite geometry fail instead of producing misleading pictures", () => {
  const graph = deriveView(exampleModel(), heatmap());
  expect(() => renderViewSvg(graph, { metadata, labelText })).toThrow("laid-out graph");
  expect(() =>
    renderViewSvg(
      { ...graph, layout: { width: Number.NaN, height: 100 } },
      { metadata, labelText },
    ),
  ).toThrow("finite");
});

test("the footer wraps between its parts, never inside a date, id or ref name", async () => {
  const graph = await layoutView(deriveView(exampleModel(), heatmap()), { labelText });
  if (graph.layout === undefined) throw new Error("Missing layout");
  for (let width = 260; width <= 900; width += 7) {
    const svg = renderViewSvg(
      { ...graph, layout: { ...graph.layout, width } },
      { metadata, labelText },
    ).svg;
    const lines = [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/gu)].map((m) => m[1] ?? "");
    for (const token of [metadata.date, metadata.ref, metadata.commit])
      expect(
        lines.some((line) => line.includes(token)),
        `${token} at ${width}`,
      ).toBe(true);
    expect(lines.some((line) => line.startsWith("6") || line.startsWith("-"))).toBe(false);
  }
});

test("comparison ghosts, additions and changes are retained in the exported shown graph", async () => {
  const graph = await layoutView(
    deriveView(scenarioHead(), landscape(), [], { changes: scenarioChanges() }),
    { labelText },
  );
  const svg = renderViewSvg(graph, { metadata, labelText }).svg;
  expect(svg).toContain(labelText({ key: "canvas.change.removed" }));
  expect(svg).toContain(labelText({ key: "canvas.change.changed" }));
  expect(svg).toContain(labelText({ key: "canvas.change.added" }));
  expect(svg).toContain('stroke-dasharray="6 6"');
  const added = graph.edges.filter(
    (edge) =>
      edge.kind === "interface" &&
      edge.change === "added" &&
      edge.severity === undefined &&
      !edge.status.includes("manual"),
  );
  expect(added.length).toBeGreaterThan(0);
  for (const edge of added) {
    const segment = svg.split(`data-edge="${edge.id}"`)[1]?.split("</g>")[0] ?? "";
    expect(segment).toContain(`stroke="${EXPORT_THEMES.light.connector}"`);
    expect(segment).toContain('stroke-width="1.5"');
  }
  for (const node of graph.nodes.filter((n) => n.change !== undefined))
    expect(svg).toContain(`data-node="${node.id}"`);
});

test("a removed handover (a fixed Medienbruch) is exported as the canvas draws it: a connector ghost", async () => {
  const graph = await layoutView(deriveView(exampleModel(), landscape()), { labelText });
  const [first] = graph.edges;
  if (first === undefined) throw new Error("Missing edge");
  const ghost = {
    ...first,
    kind: "handover" as const,
    change: "removed" as const,
    severity: undefined,
    status: [],
  };
  const svg = renderViewSvg(
    { ...graph, edges: [ghost, ...graph.edges.slice(1)] },
    { metadata, labelText },
  ).svg;
  const segment = svg.split(`data-edge="${ghost.id}"`)[1]?.split("</g>")[0] ?? "";
  expect(segment).toContain(`stroke="${EXPORT_THEMES.light.connector}"`);
  expect(segment).toContain('stroke-dasharray="6 6"');
  expect(segment).toContain("c4v-arrow-connector");
  expect(segment).not.toContain(EXPORT_THEMES.light["warning-line"]);
});

test("all untrusted labels and metadata remain XML text, including table formula-looking cells", () => {
  const injected = '"><script>alert(1)</script>&';
  const out = renderTableSvg({
    metadata: { ...metadata, company: injected },
    labelText,
    rows: [
      ["Name", "Wert"],
      [injected, "=SUM(A1:A2)"],
      ["Ä Ö 𐐀", "a\nb"],
    ],
  });
  expect(out.svg).not.toContain("<script>");
  expect(out.svg).toContain("&lt;script&gt;");
  expect(out.svg).toContain("=SUM(A1:A2)");
  expect(out.svg).toContain("𐐀");
  expect(out.svg).not.toContain("NaN");
  expect(out.height).toBeGreaterThan(140);
});

test("custom category words retain the canvas fallback, and table symbols keep their legend", async () => {
  const graph = await layoutView(
    deriveView(
      model(system("custom", { name: "Sonderwerkzeug", category: "custom_stack" })),
      landscape(),
    ),
    { labelText },
  );
  const svg = renderViewSvg(graph, { metadata, labelText }).svg;
  expect(svg).toContain("custom_stack");
  expect(svg).not.toContain("systemCategory.custom_stack");
  const table = renderTableSvg({
    metadata,
    labelText,
    rows: [
      ["Data", "ERP"],
      ["Customer", "L"],
    ],
    legend: ["L · Leading", "C · Consumer"],
  });
  expect(table.svg).toContain("L · Leading");
  expect(table.svg).toContain("C · Consumer");
});

test("configured accent follows the shown comparison without changing severity colors", async () => {
  const graph = await layoutView(
    deriveView(scenarioHead(), landscape(), [], { changes: scenarioChanges() }),
    { labelText },
  );
  const options = { metadata, labelText, accent: { "accent-tint": "#123abc" } };
  const svg = renderViewSvg(graph, options).svg;
  expect(graph.nodes.some((node) => node.change === "added")).toBe(true);
  expect(svg).toContain('fill="#123abc"');
  expect(svg).not.toContain(`fill="${EXPORT_THEMES.light["accent-tint"]}"`);
});

test("export palette accepts only own configured accent hex keys and leaves shared defaults/severity intact", () => {
  const before = JSON.stringify(EXPORT_THEMES);
  const values = {
    accent: "#abcdef",
    "accent-fill": "url(https://example.invalid/x)",
    "error-line": "#123456",
  };
  const out = exportPalette("dark", values);
  expect(out.accent).toBe("#abcdef");
  expect(out["accent-fill"]).toBe(EXPORT_THEMES.dark["accent-fill"]);
  expect(out["error-line"]).toBe(EXPORT_THEMES.dark["error-line"]);
  expect(exportPalette("light", Object.create({ accent: "#abcdef" })).accent).toBe(
    EXPORT_THEMES.light.accent,
  );
  expect(JSON.stringify(EXPORT_THEMES)).toBe(before);
  expect(exportPalette("light")).toEqual(EXPORT_THEMES.light);
});

test("returned raster and print dimensions exactly match serialized SVG dimensions at fractional boundaries", async () => {
  const original = await layoutView(deriveView(exampleModel(), landscape(), exampleDiagnostics()), {
    labelText,
  });
  if (original.layout === undefined) throw new Error("Missing example layout");
  const graph = {
    ...original,
    layout: {
      ...original.layout,
      width: original.layout.width + 1000.0004,
      height: original.layout.height + 0.0004,
    },
  };
  const picture = renderViewSvg(graph, { metadata, labelText });
  const dimensions = /<svg[^>]* width="([\d.]+)" height="([\d.]+)"/u.exec(picture.svg);
  expect(dimensions).not.toBeNull();
  expect(picture.width).toBe(Number(dimensions?.[1]));
  expect(picture.height).toBe(Number(dimensions?.[2]));
});

test("title and table header wrapping reserves the weight actually rendered", () => {
  const picture = renderTableSvg({
    metadata: { ...metadata, view: "i".repeat(400) },
    labelText,
    rows: [["i".repeat(400)], ["Value"]],
  });
  const titles = [
    ...picture.svg.matchAll(/<text[^>]*font-size="20" font-weight="600">([^<]*)<\/text>/gu),
  ].map((match) => match[1] ?? "");
  expect(titles.length).toBeGreaterThan(1);
  for (const line of titles)
    expect(textWidth(line, 20, "semibold")).toBeLessThanOrEqual(picture.width - 48);
  const headers = [
    ...picture.svg.matchAll(/<text[^>]*font-size="12" font-weight="600">([^<]*)<\/text>/gu),
  ].map((match) => match[1] ?? "");
  expect(headers.length).toBeGreaterThan(1);
  for (const line of headers) expect(textWidth(line, 12, "semibold")).toBeLessThanOrEqual(280 - 20);
});

test("truncated Expert ids fit using the actual Plex Mono metrics", async () => {
  const id = "i".repeat(120);
  const graph = await layoutView(
    deriveView(
      model(system(id, { name: "ERP" })),
      landscape({ audience: "expert", collapsed: [] }),
    ),
    { labelText },
  );
  const box = graph.nodes[0]?.layout;
  if (box === undefined) throw new Error("Missing system box");
  const picture = renderViewSvg(graph, { metadata, labelText });
  const idText = /<g font-family="IBM Plex Mono[^>]*><text[^>]*>([^<]*)<\/text><\/g>/u.exec(
    picture.svg,
  )?.[1];
  expect(idText).toBeDefined();
  expect(monoWidth(idText ?? "", 12)).toBeLessThanOrEqual(box.width - 24);
  expect(picture.svg).toContain(`data-node="element:${id}"`);
});

test.each(["error", "warning"] as const)(
  "a capability %s border survives its heatmap bucket",
  async (severity) => {
    const original = await layoutView(deriveView(exampleModel(), heatmap(), exampleDiagnostics()), {
      labelText,
    });
    const bucket = original.heatmap?.buckets.find((item) => item.value === "gap");
    const target = original.nodes.find((node) =>
      bucket?.capabilities.some((key) => key === node.element),
    );
    if (target === undefined) throw new Error("Missing gap capability");
    const graph = {
      ...original,
      nodes: original.nodes.map((node) => (node.id === target.id ? { ...node, severity } : node)),
    };
    const svg = renderViewSvg(graph, { metadata, labelText }).svg;
    const card = /<rect[^>]+>/u.exec(svg.split(`data-node="${target.id}"`)[1] ?? "")?.[0];
    expect(card).toContain(`stroke="${EXPORT_THEMES.light[`${severity}-line`]}"`);
    expect(card).toContain(`fill="${EXPORT_THEMES.light.surface}"`);
    expect(card).toContain('stroke-width="1.5"');
  },
);

test("group findings keep the canvas's emphasized border width", async () => {
  const original = await layoutView(
    deriveView(exampleModel(), landscape({ collapsed: "all" }), exampleDiagnostics()),
    { labelText },
  );
  const target = original.groups[0];
  if (target === undefined) throw new Error("Missing collapsed group");
  const graph = {
    ...original,
    groups: original.groups.map((group) =>
      group.id === target.id ? { ...group, severity: "error" as const } : group,
    ),
  };
  const svg = renderViewSvg(graph, { metadata, labelText }).svg;
  const card = /<rect[^>]+>/u.exec(svg.split(`data-group="${target.id}"`)[1] ?? "")?.[0];
  expect(card).toContain(`stroke="${EXPORT_THEMES.light["error-line"]}"`);
  expect(card).toContain('stroke-width="1.5"');
});

test("the capability map's property colourings draw Standard's colours and a profile's", async () => {
  const source = model(
    capability("domain", { name: "Domain" }),
    capability("a", { name: "A", parent: "domain", properties: { lifecycle: "active" } }),
    capability("b", { name: "B", parent: "domain", properties: { lifecycle: "phase_out" } }),
    capability("c", { name: "C", parent: "domain" }),
  );
  const graph = await layoutView(
    deriveView(source, heatmap({ colorBy: "property", property: "lifecycle" })),
    { labelText },
  );
  for (const theme of ["light", "dark"] as const) {
    const p = EXPORT_THEMES[theme];
    const tileOf = (svg: string, id: string) =>
      svg.split(`data-node="capability:${id}"`)[1]?.split("data-node=")[0] ?? "";
    const { svg } = renderViewSvg(graph, { metadata, labelText, theme });
    expect(/<rect[^>]+>/u.exec(tileOf(svg, "a"))?.[0]).toContain(
      `fill="${p["palette-green-tint"]}" stroke="${p["palette-green-border"]}"`,
    );
    expect(tileOf(svg, "a")).toContain(`fill="${p["palette-green-text"]}"`);
    expect(/<rect[^>]+>/u.exec(tileOf(svg, "b"))?.[0]).toContain(
      `fill="${p["palette-amber-tint"]}"`,
    );
    // "nicht angegeben" keeps the neutral grey; the legend's samples follow the tiles.
    expect(/<rect[^>]+>/u.exec(tileOf(svg, "c"))?.[0]).toContain(`fill="${p["surface-subtle"]}"`);
    expect(svg).toContain(
      `fill="${p["palette-amber-tint"]}" stroke="${p["palette-amber-border"]}"`,
    );
    const profiled = renderViewSvg(graph, {
      metadata,
      labelText,
      theme,
      propertyColours: { active: "teal" },
    }).svg;
    expect(/<rect[^>]+>/u.exec(tileOf(profiled, "a"))?.[0]).toContain(
      `fill="${p["palette-teal-tint"]}"`,
    );
    expect(/<rect[^>]+>/u.exec(tileOf(profiled, "b"))?.[0]).toContain(
      `fill="${p["palette-amber-tint"]}"`,
    );
  }
  // Coverage colours by no property: no palette colour at all.
  const coverage = await layoutView(deriveView(source, heatmap({ colorBy: "coverage" })), {
    labelText,
  });
  const plain = renderViewSvg(coverage, { metadata, labelText }).svg;
  expect(plain).not.toContain(EXPORT_THEMES.light["palette-green-tint"]);
});

test("a nested compound capability keeps its tile bucket and header, while only the root is a domain", async () => {
  const source = withScales(
    model(
      capability("domain", { name: "Domain" }),
      capability("nested", { name: "Nested", parent: "domain", properties: { risk: "medium" } }),
      capability("leaf", { name: "Leaf", parent: "nested", properties: { risk: "high" } }),
    ),
    { risk: ["low", "medium", "high"] },
  );
  const graph = await layoutView(
    deriveView(source, heatmap({ colorBy: "property", property: "risk" })),
    { labelText },
  );
  const nested = graph.nodes.find((node) => node.id === "capability:nested");
  const leaf = graph.nodes.find((node) => node.id === "capability:leaf");
  expect(nested?.parent).toBe("capability:domain");
  expect(leaf?.parent).toBe("capability:nested");
  for (const theme of ["light", "dark"] as const) {
    const svg = renderViewSvg(graph, { metadata, labelText, theme }).svg;
    const root = svg.split('data-node="capability:domain"')[1]?.split("data-node=")[0] ?? "";
    const tile = svg.split('data-node="capability:nested"')[1]?.split("data-node=")[0] ?? "";
    expect(/<rect[^>]+>/u.exec(root)?.[0]).toContain(
      `fill="${EXPORT_THEMES[theme]["lane-capability"]}"`,
    );
    expect(/<rect[^>]+>/u.exec(tile)?.[0]).toContain(`fill="${EXPORT_THEMES[theme]["info-bg"]}"`);
    const bucket =
      /<g data-capability-bucket="[^"]*">.*?<text[^>]* y="([\d.]+)"[^>]*>([^<]*)<\/text>/u.exec(
        tile,
      );
    expect(bucket?.[2]).toBe("medium");
    expect(Number(bucket?.[1])).toBeLessThan(leaf?.layout?.y ?? 0);
    expect((svg.match(/data-node=/gu) ?? []).length).toBe(graph.nodes.length);
  }
});

test("graded tiles and their legend samples take the canvas's borders (TILE_SURFACE)", async () => {
  const source = withScales(
    model(
      capability("domain", { name: "Domain" }),
      capability("low", { name: "Low", parent: "domain", properties: { risk: "low" } }),
      capability("medium", { name: "Medium", parent: "domain", properties: { risk: "medium" } }),
      capability("high", { name: "High", parent: "domain", properties: { risk: "high" } }),
    ),
    { risk: ["low", "medium", "high"] },
  );
  const graph = await layoutView(
    deriveView(source, heatmap({ colorBy: "property", property: "risk" })),
    { labelText },
  );
  for (const theme of ["light", "dark"] as const) {
    const p = EXPORT_THEMES[theme];
    const svg = renderViewSvg(graph, { metadata, labelText, theme }).svg;
    const tile = (id: string) =>
      /<rect[^>]+>/u.exec(svg.split(`data-node="capability:${id}"`)[1] ?? "")?.[0] ?? "";
    const legend = [...svg.matchAll(/<g data-legend="">(<rect[^>]+>)/gu)].map((m) => m[1] ?? "");
    for (const [id, fill, stroke, width] of [
      ["low", p["info-card"], p["info-card-border"], 1],
      ["medium", p["info-bg"], p["info-card-border"], 1],
      ["high", p["info-card-border"], p["info-line"], 1.5],
    ] as const) {
      const look = `fill="${fill}" stroke="${stroke}" stroke-width="${width}"`;
      expect(tile(id), `${theme} ${id}`).toContain(look);
      expect(
        legend.some((sample) => sample.includes(look)),
        `${theme} legend ${id}`,
      ).toBe(true);
    }
  }
});

test("the coverage gap and overlap tiles and samples take the canvas's 1.5px border", async () => {
  const graph = await layoutView(
    deriveView(exampleModel(), heatmap({ colorBy: "coverage" }), exampleDiagnostics()),
    { labelText },
  );
  const p = EXPORT_THEMES.light;
  const svg = renderViewSvg(graph, { metadata, labelText }).svg;
  const legend = [...svg.matchAll(/<g data-legend="">(<rect[^>]+>)/gu)].map((m) => m[1] ?? "");
  for (const value of ["gap", "overlap"]) {
    const bucket = graph.heatmap?.buckets.find((b) => b.value === value);
    const stroke = value === "gap" ? p["info-line"] : p["card-overlap-border"];
    expect(legend.some((sample) => sample.includes(`stroke="${stroke}" stroke-width="1.5"`))).toBe(
      true,
    );
    for (const key of bucket?.capabilities ?? []) {
      const node = graph.nodes.find((n) => n.element === key);
      if (node === undefined || node.severity === "warning" || node.severity === "error") continue;
      if (graph.nodes.some((other) => other.parent === node.id) && node.parent === undefined)
        continue;
      const rectOf = /<rect[^>]+>/u.exec(svg.split(`data-node="${node.id}"`)[1] ?? "")?.[0];
      expect(rectOf, `${value} ${node.id}`).toContain(`stroke-width="1.5"`);
    }
  }
});

test("an edge label too long for two lines keeps its spaces on the second line", async () => {
  // Four lines when wrapped at 132 px: "Rückmeldungen der", "Fertigung an", "Fertigungssteuerungen", …
  const name = "Rückmeldungen der Fertigung an Fertigungssteuerungen und Controlling";
  const source = model(
    system("erp", { name: "ERP" }),
    system("mes", { name: "MES" }),
    iface("mes_erp", "mes", "erp", { name }),
  );
  const graph = await layoutView(deriveView(source, landscape({ audience: "expert" })), {
    labelText,
  });
  const edge = graph.edges.find((e) => e.elements.includes("interface:mes_erp"));
  if (edge === undefined) throw new Error("Missing edge");
  // Shown on the line, as the canvas shows a selected edge's label.
  const shown: ViewGraph = {
    ...graph,
    edges: graph.edges.map((e): ViewEdge => {
      if (e.id !== edge.id) return e;
      const { labelOnDemand: _onDemand, ...rest } = e;
      return { ...rest, label: { text: name } };
    }),
  };
  const svg = renderViewSvg(shown, { metadata, labelText }).svg;
  const segment = svg.split(`data-edge="${edge.id}"`)[1]?.split("</g>")[0] ?? "";
  const lines = [...segment.matchAll(/<text[^>]*>([^<]*)<\/text>/gu)].map((m) => m[1] ?? "");
  expect(lines).toHaveLength(2);
  const [first = "", second = ""] = lines;
  expect(name.startsWith(first)).toBe(true);
  expect(second.endsWith("…")).toBe(true);
  // The rest of the name after the first line, cut: never two words glued together.
  expect(name.slice(first.length).trimStart().startsWith(second.slice(0, -1))).toBe(true);
});

test("an edge without a label has its kind's translated name as its tooltip", async () => {
  const kinds = new Set<string>(EDGE_KINDS);
  for (const request of requests) {
    const graph = await layoutView(
      deriveView(exampleModel(), request, exampleDiagnostics(), {
        stepSequences: exampleStepSequences(),
      }),
      { labelText },
    );
    const svg = renderViewSvg(graph, { metadata, labelText }).svg;
    const titles = [...svg.matchAll(/<g data-edge="[^"]*"><title>([^<]*)<\/title>/gu)].map(
      (m) => m[1] ?? "",
    );
    expect(titles).toHaveLength(graph.edges.length);
    for (const title of titles) expect(kinds.has(title), title).toBe(false);
    for (const edge of graph.edges.filter((e) => e.label === undefined))
      expect(svg).toContain(
        `data-edge="${edge.id.replaceAll("&", "&amp;")}"><title>${labelText({ key: `views.legend.edge.${edge.kind}` })}</title>`,
      );
  }
});

test.each(["de", "en"] as const)(
  "%s retains added, changed and removed group labels in the visible header",
  async (locale) => {
    const labels = exportLabelText(locale);
    const original = await layoutView(
      deriveView(exampleModel(), landscape({ collapsed: "all" }), exampleDiagnostics()),
      { labelText: labels },
    );
    const target = original.groups[0];
    if (target === undefined) throw new Error("Missing group");
    for (const change of ["added", "changed", "removed"] as const) {
      const graph = {
        ...original,
        groups: original.groups.map((group) =>
          group.id === target.id ? { ...group, change } : group,
        ),
      };
      const svg = renderViewSvg(graph, { metadata, labelText: labels }).svg;
      const group = svg.split(`data-group="${target.id}"`)[1]?.split("data-group=")[0] ?? "";
      const visible = [...group.matchAll(/<text[^>]*>([^<]*)<\/text>/gu)]
        .map((match) => match[1])
        .join(" ");
      expect(visible).toContain(labels({ key: `canvas.change.${change}` }));
      if (change !== "removed") expect(group).toContain(`data-change-chip="${change}"`);
      expect((svg.match(/data-group=/gu) ?? []).length).toBe(graph.groups.length);
    }
  },
);

describe("landscape property colouring", () => {
  // The example's systems with values of an own key's scale, plus one off the scale. An own key,
  // so „Standard“ has no default colours for it and every Standard look shows.
  const criticality: Readonly<Record<string, string>> = {
    "element:erp": "hoch",
    "element:mes": "hoch",
    "element:plm": "hoch",
    "element:crm": "mittel",
    "element:wms": "mittel",
    "element:dms": "niedrig",
    "element:edi": "unbekannt",
  };
  const ownKey = "risiko";
  const rated = (key = ownKey) =>
    withScales(
      model(
        ...exampleElements().map((element) => {
          const value = criticality[element.key];
          return value === undefined || element.kind !== "system"
            ? element
            : { ...element, properties: { ...element.properties, [key]: value } };
        }),
      ),
      { [key]: ["niedrig", "mittel", "hoch"] },
    );
  const cases = [
    ["landscape-property", landscape({ colorBy: "property", property: ownKey })],
    [
      "landscape-property-collapsed",
      landscape({ colorBy: "property", property: ownKey, collapsed: "all" }),
    ],
  ] as const;
  for (const [name, request] of cases) {
    test(`${name} draws the tints, value lines and legend row the canvas draws`, async () => {
      const graph = await layoutView(deriveView(rated(), request, exampleDiagnostics()), {
        labelText,
      });
      const coloring = graph.propertyColoring;
      if (request.collapsed === undefined)
        // Every look: the three grades, a value off the scale and "not set".
        expect(coloring?.buckets.map((b) => b.grade ?? b.value ?? "unset")).toEqual(
          expect.arrayContaining([1, 2, 3, "unbekannt", "unset"]),
        );
      if (coloring === undefined) throw new Error("No property colouring");
      const faceted = [...graph.nodes, ...graph.groups].filter(
        (item) => item.propertyFacet !== undefined,
      );
      expect(faceted.length).toBeGreaterThan(0);
      for (const theme of ["light", "dark"] as const) {
        const p = EXPORT_THEMES[theme];
        const { svg } = renderViewSvg(graph, { metadata, labelText, theme });
        // A value line for every faceted card and every faceted collapsed group, nothing else.
        const shown = graph.groups.filter(
          (g) => g.propertyFacet !== undefined && g.collapsed !== undefined,
        ).length;
        const cards = graph.nodes.filter((n) => n.propertyFacet !== undefined).length;
        expect((svg.match(/data-property-facet=/gu) ?? []).length).toBe(shown + cards);
        for (const node of graph.nodes) {
          const facet = node.propertyFacet;
          if (facet?.grade === undefined || node.change !== undefined) continue;
          if (node.status.includes("local")) continue;
          const card = svg.split(`data-node="${node.id}"`)[1]?.split("data-node=")[0] ?? "";
          const fill =
            facet.grade === 3
              ? p["info-card-border"]
              : facet.grade === 2
                ? p["info-bg"]
                : p["info-card"];
          expect(/<rect[^>]+>/u.exec(card)?.[0]).toContain(`fill="${fill}"`);
          const text = propertyFacetParts(facet)
            .map((part) => labelText(part))
            .join("");
          expect(card).toContain(`<title>${text}</title>`);
        }
        for (const group of graph.groups.filter((g) => g.propertyFacet?.count !== undefined)) {
          const card = svg.split(`data-group="${group.id}"`)[1]?.split("data-group=")[0] ?? "";
          expect(card).toContain(` · ${group.propertyFacet?.count}/${group.propertyFacet?.total}`);
        }
        const heading = svg.split("data-legend-heading=")[1] ?? "";
        expect(heading).toContain(labelText(coloring.label));
        for (const bucket of coloring.buckets) expect(heading).toContain(labelText(bucket.label));
        await expect(svg).toMatchFileSnapshot(`./golden/export/${name}-${theme}.svg`);
      }
    });
  }

  test("a colour profile's colours (ADR-0039) replace the look of the values they colour", async () => {
    const request = landscape({ colorBy: "property", property: ownKey });
    const graph = await layoutView(deriveView(rated(), request, exampleDiagnostics()), {
      labelText,
    });
    const standard = renderViewSvg(graph, { metadata, labelText }).svg;
    // No colours, or colours for no drawn value: today's picture, byte for byte.
    expect(renderViewSvg(graph, { metadata, labelText, propertyColours: {} }).svg).toBe(standard);
    expect(
      renderViewSvg(graph, { metadata, labelText, propertyColours: { kritisch: "teal" } }).svg,
    ).toBe(standard);
    for (const theme of ["light", "dark"] as const) {
      const p = EXPORT_THEMES[theme];
      const { svg } = renderViewSvg(graph, {
        metadata,
        labelText,
        theme,
        // A name outside the palette is ignored: "mittel" keeps its grade.
        propertyColours: { hoch: "red", mittel: "#00ff00" },
      });
      const cardOf = (id: string) =>
        svg.split(`data-node="${id}"`)[1]?.split("data-node=")[0] ?? "";
      const erp = cardOf("element:erp");
      expect(/<rect[^>]+>/u.exec(erp)?.[0]).toContain(`fill="${p["palette-red-tint"]}"`);
      expect(erp.split("data-property-facet=")[1]).toContain(`fill="${p["palette-red-text"]}"`);
      expect(/<rect[^>]+>/u.exec(cardOf("element:crm"))?.[0]).toContain(`fill="${p["info-bg"]}"`);
      const legend = svg.split("data-legend-heading=")[1] ?? "";
      expect(legend).toContain(
        `fill="${p["palette-red-tint"]}" stroke="${p["palette-red-border"]}"`,
      );
      expect(legend).toContain(`fill="${p["surface-subtle"]}"`);
    }
  });

  test("Standard's default colours: criticality's German words take their values' colours", async () => {
    const graph = await layoutView(
      deriveView(
        rated("criticality"),
        landscape({ colorBy: "property", property: "criticality" }),
        exampleDiagnostics(),
      ),
      { labelText },
    );
    for (const theme of ["light", "dark"] as const) {
      const p = EXPORT_THEMES[theme];
      // Left out (the CLI): „Standard“, with its defaults.
      const { svg } = renderViewSvg(graph, { metadata, labelText, theme });
      const fill = (id: string) =>
        /<rect[^>]+>/u.exec(svg.split(`data-node="${id}"`)[1]?.split("data-node=")[0] ?? "")?.[0];
      expect(fill("element:erp")).toContain(`fill="${p["palette-orange-tint"]}"`);
      expect(fill("element:crm")).toContain(`fill="${p["palette-amber-tint"]}"`);
      expect(fill("element:dms")).toContain(`fill="${p["palette-green-tint"]}"`);
      // A value outside the set keeps the plain card.
      expect(fill("element:edi")).toContain(`fill="${p.surface}"`);
      const legend = svg.split("data-legend-heading=")[1] ?? "";
      expect(legend).toContain(
        `fill="${p["palette-orange-tint"]}" stroke="${p["palette-orange-border"]}"`,
      );
      // A profile's colour wins for its value; the others keep their defaults.
      const profiled = renderViewSvg(graph, {
        metadata,
        labelText,
        theme,
        propertyColours: { hoch: "violet" },
      }).svg;
      const card = (id: string) =>
        /<rect[^>]+>/u.exec(
          profiled.split(`data-node="${id}"`)[1]?.split("data-node=")[0] ?? "",
        )?.[0];
      expect(card("element:erp")).toContain(`fill="${p["palette-violet-tint"]}"`);
      expect(card("element:crm")).toContain(`fill="${p["palette-amber-tint"]}"`);
    }
  });

  test("the ordinary landscape draws no property row or legend heading", async () => {
    const graph = await layoutView(deriveView(exampleModel(), landscape(), exampleDiagnostics()), {
      labelText,
    });
    const { svg } = renderViewSvg(graph, { metadata, labelText });
    expect(svg).not.toContain("data-property-facet=");
    expect(svg).not.toContain("data-legend-heading=");
  });
});
