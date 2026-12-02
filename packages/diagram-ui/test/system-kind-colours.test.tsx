// „Standard“ colours the system colourings (the data model's leading system, the lineage's system)
// by the kind of each card's system, the landscape's levels (ADR-0039 update 2026-11-30):
// a card's tint follows its system's level or kind, a saved profile overrides single systems, and
// the legend lists only the kinds present, then the systems a profile colours on their own.
import { ColourProfileProvider, ViewCanvas, ViewLegend } from "@c4visual/diagram-ui";
import {
  DATA_MODEL_COLOR_PROPERTY,
  type ViewGraph,
  type ViewNode,
  type ViewPropertyFacet,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { createI18n, renderWithI18n } from "./i18n";

const erp: ViewPropertyFacet = { value: "element:erp", label: { text: "ERP" }, category: "isa4" };
const crm: ViewPropertyFacet = { value: "element:crm", label: { text: "CRM" }, category: "isa4" };
const mes: ViewPropertyFacet = { value: "element:mes", label: { text: "MES" }, category: "isa3" };
const unset: ViewPropertyFacet = { label: { key: "views.heatmap.property.unset" } };

function card(id: `data:${string}`, label: string, facet: ViewPropertyFacet, x: number): ViewNode {
  return {
    id,
    element: id,
    kind: "transactionData",
    label,
    status: [],
    details: {},
    propertyFacet: facet,
    layout: { x, y: 0, width: 200, height: 72 },
  };
}

const graph: ViewGraph = {
  type: "dataModel",
  nodes: [
    card("data:rechnung", "Rechnung", erp, 0),
    card("data:angebot", "Angebot", crm, 240),
    card("data:auftrag", "Fertigungsauftrag", mes, 480),
    card("data:bestand", "Lagerbestand", unset, 720),
  ],
  edges: [],
  groups: [],
  badges: [],
  legend: [],
  propertyColoring: {
    property: DATA_MODEL_COLOR_PROPERTY,
    label: { key: "views.dataModel.colorBy.leadingSystem" },
    scale: [],
    buckets: [
      { ...crm, items: ["data:angebot"] },
      { ...erp, items: ["data:rechnung"] },
      { ...mes, items: ["data:auftrag"] },
      { ...unset, items: ["data:bestand"] },
    ],
  },
  layout: { width: 940, height: 100 },
};

function cardOf(container: HTMLElement, name: string): HTMLElement {
  const title = [...container.querySelectorAll("[data-kind]")].find((element) =>
    element.textContent?.includes(name),
  );
  if (!(title instanceof HTMLElement)) throw new Error(`no card ${name}`);
  return title;
}

function legendRows(container: HTMLElement): readonly (string | undefined)[] {
  return [...container.querySelectorAll<HTMLElement>("[data-legend]")].map(
    (row) => `${row.dataset.legend}=${row.querySelector("span")?.getAttribute("data-palette")}`,
  );
}

describe("system colourings by system kind", () => {
  test("in Standard each card takes its system's kind's colour; the legend names the kinds", () => {
    const { container } = renderWithI18n(<ViewCanvas graph={graph} legend />, createI18n("de"));
    expect(cardOf(container, "Rechnung").dataset.palette).toBe("blue");
    expect(cardOf(container, "Rechnung").className).toContain("bg-palette-blue-tint");
    expect(cardOf(container, "Angebot").dataset.palette).toBe("blue");
    expect(cardOf(container, "Fertigungsauftrag").dataset.palette).toBe("teal");
    // „nicht angegeben“ keeps the neutral grey.
    expect(cardOf(container, "Lagerbestand").dataset.palette).toBeUndefined();
    // The card still names its system on its value line.
    expect(cardOf(container, "Rechnung").textContent).toContain("ERP");
    // Only the kinds present (no Shopfloor, no extern), once each, then „nicht angegeben“.
    expect(legendRows(container)).toEqual([
      "landscape:kind:isa4=blue",
      "landscape:kind:isa3=teal",
      "landscape:property=null",
    ]);
    const legend = container.querySelector("section")?.textContent ?? "";
    expect(legend).toContain("Ebene 4 · Geschäft");
    expect(legend).toContain("Ebene 3 · Betrieb");
    expect(legend).not.toContain("Shopfloor");
  });

  test("a saved profile overrides single systems; the others keep their kind's colour", () => {
    const { container } = renderWithI18n(
      <ColourProfileProvider colours={{ [DATA_MODEL_COLOR_PROPERTY]: { "element:erp": "red" } }}>
        <ViewCanvas graph={graph} legend />
      </ColourProfileProvider>,
      createI18n("en"),
    );
    expect(cardOf(container, "Rechnung").dataset.palette).toBe("red");
    expect(cardOf(container, "Angebot").dataset.palette).toBe("blue");
    expect(cardOf(container, "Fertigungsauftrag").dataset.palette).toBe("teal");
    // Ebene 4 still stands for the CRM; the ERP is listed by name in its own colour.
    expect(legendRows(container)).toEqual([
      "landscape:kind:isa4=blue",
      "landscape:kind:isa3=teal",
      "landscape:property:element:erp=red",
      "landscape:property=null",
    ]);
  });

  test("the presentation's legend alone draws the same rows", () => {
    const { container } = renderWithI18n(
      <ViewLegend entries={[]} propertyColoring={graph.propertyColoring} />,
      createI18n("en"),
    );
    expect(legendRows(container)).toEqual([
      "landscape:kind:isa4=blue",
      "landscape:kind:isa3=teal",
      "landscape:property=null",
    ]);
    expect(container.textContent).toContain("Level 4 · Business");
  });
});
