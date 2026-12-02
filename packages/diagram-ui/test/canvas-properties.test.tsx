import { ViewCanvas } from "@c4visual/diagram-ui";
import type { ViewGraph, ViewNode, ViewPropertyFacet } from "@c4visual/views";
import { screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { cardSurface } from "../src/canvas/nodes";
import { createI18n, renderWithI18n } from "./i18n";

const facet: ViewPropertyFacet = {
  value: "high",
  grade: 2,
  label: { key: "criticality.high", params: { ns: "enums" } },
};
const node: ViewNode = {
  id: "element:erp",
  element: "element:erp",
  kind: "system",
  label: "ERP",
  status: [],
  details: {},
  propertyFacet: facet,
  layout: { x: 0, y: 0, width: 200, height: 72 },
};
const graph: ViewGraph = {
  type: "landscape",
  nodes: [node],
  edges: [],
  groups: [
    {
      id: "group:org:it",
      kind: "department",
      element: "org:it",
      label: { text: "IT" },
      collapsed: { counts: [] },
      propertyFacet: { ...facet, count: 1, total: 3, unranked: 1 },
      layout: { x: 240, y: 0, width: 350, height: 80 },
    },
  ],
  badges: [],
  legend: [],
  propertyColoring: {
    property: "criticality",
    label: { key: "wellKnownProperty.criticality", params: { ns: "enums" } },
    scale: ["low", "medium", "high", "critical"],
    buckets: [{ ...facet, items: ["element:erp", "group:org:it"] }],
  },
  layout: { width: 600, height: 100 },
};

describe("landscape property canvas", () => {
  test.each([
    ["en", "High", "1 without a scale value"],
    ["de", "Hoch", "1 ohne Skalenwert"],
  ] as const)("visible labels, group counts and accessible names, %s", (locale, value, missing) => {
    renderWithI18n(<ViewCanvas graph={graph} legend />, createI18n(locale));
    expect(screen.getByRole("button", { name: new RegExp(`ERP.*${value}`) })).toBeTruthy();
    expect(screen.getByText(`${value} · 1/3 · ${missing}`)).toBeTruthy();
    const legend = screen.getByRole("region", { name: locale === "en" ? "Legend" : "Legende" });
    expect(legend.textContent).toContain(value);
    expect(legend.textContent).toContain(locale === "en" ? "Criticality" : "Kritikalität");
  });
  test("existing heatmap fills color ordinary cards, while local/change/finding markings remain", () => {
    expect(cardSurface(node)).toContain("bg-info-bg");
    const marked = {
      ...node,
      status: ["local"] as const,
      change: "added" as const,
      severity: "warning" as const,
    };
    const classes = cardSurface(marked);
    expect(classes).toContain("bg-accent-tint");
    expect(classes).toContain("border-warning-line");
    expect(classes).toContain("border-dashed");
  });
});
