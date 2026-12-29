import { readdirSync, readFileSync, statSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import { type CompanyModel, type ElementKey, semanticModel } from "@c4visual/model";
import {
  AUDIENCES,
  contextArrangement,
  DATA_MODEL_COLOR_PROPERTY,
  type DataModelRequest,
  dataModelColorValues,
  deriveView,
  layoutView,
  NO_PROCESS_GROUP,
  type ViewGraph,
  ViewRequestError,
} from "@c4visual/views";
import { EXPORT_THEMES, renderViewSvg } from "@c4visual/views/export";
import { beforeAll, describe, expect, test } from "vitest";
import { exampleDiagnostics, exampleModel } from "./example";
import { exportLabelText } from "./export-text";
import { warmUpLayout } from "./warm-up";

// The data model diagram: the
// overview of the records and their Stammdaten and the star of one record, derived from the
// business model (`semanticModel`), over the golden example (test/example.ts mirrors
// examples/muster-fertigung) and the demo company (examples/demo-company, compiled once).

const DEMO_COMPANY = new URL("../../../examples/demo-company/", import.meta.url);

let demo: Promise<CompileResult> | undefined;

/** The demo company compiled once per file. */
function demoCompany(): Promise<CompileResult> {
  demo ??= compile(
    new Map(
      readdirSync(DEMO_COMPANY, { recursive: true, encoding: "utf8" })
        .map((name) => name.replaceAll("\\", "/"))
        .filter((name) => statSync(new URL(name, DEMO_COMPANY)).isFile())
        .sort()
        .map((path) => [path, readFileSync(new URL(path, DEMO_COMPANY), "utf8")]),
    ),
  );
  return demo;
}

function dataModel(overrides: Partial<Omit<DataModelRequest, "type">> = {}): DataModelRequest {
  return { type: "dataModel", audience: "keyUser", filters: {}, ref: "main", ...overrides };
}

/** The same model with its elements inserted in the reverse order. */
function reversed(model: CompanyModel): CompanyModel {
  return {
    ...model,
    elements: Object.fromEntries(
      Object.entries(model.elements).reverse(),
    ) as CompanyModel["elements"],
  };
}

function node(graph: ViewGraph, id: string) {
  const found = graph.nodes.find((candidate) => candidate.id === id);
  expect(found, id).toBeDefined();
  return found as NonNullable<typeof found>;
}

function edge(graph: ViewGraph, id: string) {
  const found = graph.edges.find((candidate) => candidate.id === id);
  expect(found, id).toBeDefined();
  return found as NonNullable<typeof found>;
}

/** Every reference edge names its roles, and every record stands in an area group. */
function expectOverviewShape(graph: ViewGraph): void {
  const groups = new Set(graph.groups.map((group) => group.id));
  for (const item of graph.nodes) {
    if (item.kind === "transactionData") expect(groups.has(item.parent ?? ""), item.id).toBe(true);
    else {
      expect(item.kind, item.id).toBe("masterData");
      expect(item.parent, item.id).toBeUndefined();
    }
  }
  for (const group of graph.groups) expect(["department", "noProcess"]).toContain(group.kind);
  const references = graph.edges.filter((candidate) => candidate.kind === "reference");
  expect(references.length).toBeGreaterThan(0);
  for (const reference of references) {
    expect(reference.label, reference.id).toMatchObject({ text: expect.any(String) });
    expect((reference.label as { text: string }).text.length, reference.id).toBeGreaterThan(0);
    expect(node(graph, reference.target).kind, reference.id).toBe("masterData");
  }
  // A line stands in its header's group: header and lines stay together.
  for (const partOf of graph.edges.filter((candidate) => candidate.kind === "partOf")) {
    expect(node(graph, partOf.source).parent, partOf.id).toBe(node(graph, partOf.target).parent);
  }
}

beforeAll(warmUpLayout);

describe("the overview of the golden example", () => {
  const graph = deriveView(exampleModel(), dataModel(), exampleDiagnostics());

  test("is the same graph for the same model, whatever the order of its elements", () => {
    expect(deriveView(exampleModel(), dataModel(), exampleDiagnostics())).toEqual(graph);
    expect(deriveView(reversed(exampleModel()), dataModel(), exampleDiagnostics())).toEqual(graph);
    expect(JSON.parse(JSON.stringify(graph))).toEqual(graph);
  });

  test("groups the records by the area whose process writes them, header and line together", () => {
    expectOverviewShape(graph);
    expect(node(graph, "data:rechnung").parent).toBe("group:org:vertrieb");
    expect(node(graph, "data:rechnungsposition").parent).toBe("group:org:vertrieb");
    // No step writes the Lagerbestand.
    expect(node(graph, "data:lagerbestand").parent).toBe(NO_PROCESS_GROUP);
    expect(graph.groups.find((group) => group.id === NO_PROCESS_GROUP)?.label).toEqual({
      key: "views.dataModel.group.noProcess",
    });
    // The Kundenauftrag has no fields: drawn as a related record, as context.
    expect(node(graph, "data:kundenauftrag").emphasis).toBe("context");
  });

  test("labels every reference with its role; a line's header roles are the header's", () => {
    expect(edge(graph, "edge:reference:data:rechnung|data:kunde").label).toEqual({
      text: "Rechnungsempfänger",
    });
    expect(edge(graph, "edge:reference:data:rechnungsposition|data:material").label).toEqual({
      text: "Artikel",
    });
    expect(
      graph.edges.some((e) => e.id === "edge:reference:data:rechnungsposition|data:kunde"),
    ).toBe(false);
    expect(edge(graph, "edge:partOf:data:rechnungsposition|data:rechnung").label).toBeUndefined();
    expect(edge(graph, "edge:relatedFact:data:rechnung|data:kundenauftrag").label).toEqual({
      text: "Kundenauftrag",
    });
    // The labels show for every audience: the roles are what the view is about.
    for (const audience of AUDIENCES) {
      const view = deriveView(exampleModel(), dataModel({ audience }), exampleDiagnostics());
      expect(
        view.edges.some((e) => e.labelOnDemand),
        audience,
      ).toBe(false);
    }
  });

  test("lays out the same way twice", async () => {
    const first = await layoutView(graph);
    expect(await layoutView(graph)).toEqual(first);
    expect(first.layout?.width).toBeGreaterThan(0);
  });
});

describe("the star of a record", () => {
  const request = dataModel({ focus: "data:rechnungsposition" });
  const graph = deriveView(exampleModel(), request, exampleDiagnostics());

  test("without the KPIs it is the same star but for them, for a company that has switched them off", () => {
    const without = deriveView(
      exampleModel(),
      dataModel({ focus: "data:rechnungsposition", measures: false }),
      exampleDiagnostics(),
    );
    const ids = ({ nodes }: typeof graph) => nodes.map(({ id }) => id);
    expect(ids(graph).filter((id) => id.startsWith("measure:"))).not.toEqual([]);
    expect(ids(without)).toEqual(ids(graph).filter((id) => !id.startsWith("measure:")));
    expect(without.edges).toEqual(graph.edges);
  });

  test("shows the record with its KPIs, its header, its dimensions with roles and related records", () => {
    expect(node(graph, "data:rechnungsposition").emphasis).toBe("focus");
    // The KPI over its Nettowert stands inside the record's card.
    expect(node(graph, "measure:nettoumsatz")).toMatchObject({
      kind: "measure",
      parent: "data:rechnungsposition",
    });
    expect(edge(graph, "edge:partOf:data:rechnungsposition|data:rechnung").kind).toBe("partOf");
    expect(edge(graph, "edge:reference:data:rechnungsposition|data:material").label).toEqual({
      text: "Artikel",
    });
    // A line reaches its header's dimensions: the invoice's recipient.
    expect(edge(graph, "edge:reference:data:rechnungsposition|data:kunde").label).toEqual({
      text: "Rechnungsempfänger",
    });
    expect(edge(graph, "edge:relatedFact:data:rechnungsposition|data:kundenauftrag").label).toEqual(
      { text: "Kundenauftrag" },
    );
    expect(graph.groups).toEqual([]);
    expect(contextArrangement(request)).toBe("centred");
    expect(contextArrangement(dataModel())).toBe("layered");
  });

  test("each record's card names its grain, a Stammdaten card none", async () => {
    expect(node(graph, "data:rechnungsposition").details.grain).toBe(
      "Eine Zeile je Rechnungsposition",
    );
    expect(node(graph, "data:material").details.grain).toBeUndefined();
    // The grain is the meta line: the card is as high as a card that shows one, and wide enough.
    const laid = await layoutView(graph, { arrangement: contextArrangement(request) });
    expect(node(laid, "data:rechnung").layout?.height).toBe(44);
    const metadata = {
      company: "M",
      view: "D",
      ref: "main",
      commit: "c",
      date: "2026-11-29",
      asOf: "S",
    };
    expect(renderViewSvg(laid, { metadata, labelText: exportLabelText("de") }).svg).toContain(
      "Eine Ausgangsrechnung",
    );
  });

  test("of a header shows its lines", () => {
    const header = deriveView(exampleModel(), dataModel({ focus: "data:rechnung" }));
    expect(edge(header, "edge:partOf:data:rechnungsposition|data:rechnung").target).toBe(
      "data:rechnung",
    );
    expect(node(header, "data:rechnung").emphasis).toBe("focus");
  });

  test("is laid out centred on the record, the same way twice", async () => {
    const options = { arrangement: contextArrangement(request) };
    const first = await layoutView(graph, options);
    expect(await layoutView(graph, options)).toEqual(first);
    const centre = node(first, "data:rechnungsposition").layout;
    const width = first.layout?.width ?? 0;
    expect(centre).toBeDefined();
    if (centre !== undefined)
      expect(Math.abs(centre.x + centre.width / 2 - width / 2)).toBeLessThanOrEqual(1);
  });

  test("refuses a focus that is missing or no record", () => {
    const refused = (focus: ElementKey) => {
      try {
        deriveView(exampleModel(), dataModel({ focus }));
      } catch (error) {
        expect(error).toBeInstanceOf(ViewRequestError);
        return (error as ViewRequestError).code;
      }
      return undefined;
    };
    expect(refused("data:nirgends")).toBe("focusNotFound");
    expect(refused("data:kunde")).toBe("focusKind");
  });
});

describe("„Einfärben nach“ leading system", () => {
  const graph = deriveView(
    exampleModel(),
    dataModel({ colorBy: "leadingSystem" }),
    exampleDiagnostics(),
  );

  test("gives a record its origin's system and a Stammdaten object its groups' leading system", () => {
    // The system's level as the landscape draws it, by which Standard colours the card.
    const erp = {
      value: "element:erp",
      label: { text: exampleModel().elements["element:erp"]?.name },
      category: "isa4",
    };
    expect(node(graph, "data:rechnung").propertyFacet).toEqual(erp);
    // A line is created with its header.
    expect(node(graph, "data:rechnungsposition").propertyFacet).toEqual(erp);
    expect(node(graph, "data:lagerbestand").propertyFacet).toEqual({
      label: { key: "views.heatmap.property.unset" },
    });
    // The Kundenstamm's groups are led by two systems.
    expect(node(graph, "data:kunde").propertyFacet).toEqual({
      mixed: true,
      label: { key: "views.heatmap.property.mixed" },
    });
    expect(graph.propertyColoring).toMatchObject({
      property: DATA_MODEL_COLOR_PROPERTY,
      label: { key: "views.dataModel.colorBy.leadingSystem" },
      scale: [],
    });
    const buckets = graph.propertyColoring?.buckets ?? [];
    expect(buckets[0]).toMatchObject({ value: "element:erp", category: "isa4" });
    expect(buckets.at(-1)).toMatchObject({ label: { key: "views.heatmap.property.unset" } });
    expect(buckets.flatMap((bucket) => bucket.items).sort()).toEqual(
      graph.nodes.map((item) => item.id).sort(),
    );
    // Without a colouring the cards carry none.
    expect(deriveView(exampleModel(), dataModel()).propertyColoring).toBeUndefined();
    expect(dataModelColorValues(exampleModel())).toContainEqual(erp);
  });

  test("draws with the Standard profile: cards in their system's kind that name their system", async () => {
    const laidOut = await layoutView(graph, { labelText: exportLabelText("de") });
    const metadata = {
      company: "Muster",
      view: "Datenmodell",
      ref: "main",
      commit: "c",
      date: "2026-11-29",
      asOf: "Stand",
    };
    const standard = renderViewSvg(laidOut, { metadata, labelText: exportLabelText("de") }).svg;
    expect(standard).toContain("Führendes System");
    expect(standard).toContain(exampleModel().elements["element:erp"]?.name ?? "?");
    // The ERP's records take Ebene 4's colour, named once in the legend.
    const blue = EXPORT_THEMES.light["palette-blue-tint"];
    expect(standard).toContain(`fill="${blue}"`);
    expect(standard).toContain("Ebene 4 · Geschäft");
    // A colour profile without a colour for a drawn value is the Standard look, byte for byte.
    expect(
      renderViewSvg(laidOut, {
        metadata,
        labelText: exportLabelText("de"),
        propertyColours: { "element:nirgends": "red" },
      }).svg,
    ).toBe(standard);
  });
});

describe("the demo company", () => {
  test("overview: deterministic, records grouped by area, every reference labelled", async () => {
    const { model, diagnostics } = await demoCompany();
    const graph = deriveView(model, dataModel(), diagnostics);
    expect(deriveView(reversed(model), dataModel(), diagnostics)).toEqual(graph);
    expectOverviewShape(graph);
    expect(node(graph, "data:rechnung").parent).toBe("group:org:auftragsabwicklung");
    expect(node(graph, "data:rechnungsposition").parent).toBe("group:org:auftragsabwicklung");
    expect(node(graph, "data:bestellung").parent).toBe("group:org:einkauf");
    const laidOut = await layoutView(graph);
    expect(await layoutView(graph)).toEqual(laidOut);
  });

  test("star of the Rechnungsposition: its header, its dimensions with roles", async () => {
    const { model, diagnostics } = await demoCompany();
    const graph = deriveView(model, dataModel({ focus: "data:rechnungsposition" }), diagnostics);
    expect(edge(graph, "edge:partOf:data:rechnungsposition|data:rechnung").kind).toBe("partOf");
    // The header's recipient; the parent-child hop to the Konzernzentrale is no further role.
    expect(edge(graph, "edge:reference:data:rechnungsposition|data:kunde").label).toEqual({
      text: "Rechnungsempfänger",
    });
    expect(node(graph, "data:rechnungsposition").emphasis).toBe("focus");
  });
});

describe("one line per pair of boxes keeps its roles", () => {
  test("two fields to the same record are one relatedFact line naming both, never a count", async () => {
    const { model } = await demoCompany();
    const facts = semanticModel(model).facts;
    const source = facts.find((fact) => fact.relatedFacts.length > 0);
    expect(source).toBeDefined();
    const related = (source as NonNullable<typeof source>).relatedFacts[0];
    const field = model.elements[related?.path[0] as ElementKey];
    expect(field?.kind).toBe("field");
    const copy = "field:zz_second_reference" as ElementKey;
    const patched = {
      ...model,
      elements: { ...model.elements, [copy]: { ...field, key: copy, name: "Zweiter Bezug" } },
    } as unknown as CompanyModel;
    const graph = deriveView(
      patched,
      dataModel({ focus: (source as NonNullable<typeof source>).fact }),
    );
    const lines = graph.edges.filter(
      (candidate) => candidate.kind === "relatedFact" && candidate.target === related?.fact,
    );
    expect(lines).toHaveLength(1);
    const text = ((lines[0] as NonNullable<(typeof lines)[0]>).label as { text: string }).text;
    expect(text).toContain("Zweiter Bezug");
    expect(text).toMatch(/,/);
    expect(text).not.toMatch(/^\d+$/);
  });
});
