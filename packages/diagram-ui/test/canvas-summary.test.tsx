// The summary card of the Stammdaten a hub system leads (docs/product/views.md "Company
// landscape"): an ordinary element card with the Stammdaten icon, the generated title "Führt 5
// Stammdaten-Objekte" and the meta line "Datenhoheitsmatrix", where opening it leads.
import { ViewCanvas } from "@c4visual/diagram-ui";
import type { ViewGraph, ViewNode } from "@c4visual/views";
import { screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { createI18n, renderWithI18n, translator } from "./i18n";

const SUMMARY: ViewNode = {
  id: "summary:leadingData",
  element: "element:erp",
  kind: "masterData",
  label: "",
  status: [],
  severity: "warning",
  details: {},
  summary: {
    kind: "leadingData",
    label: { key: "views.landscape.summary.leadingData", params: { count: 5 } },
    elements: ["data:arbeitsplan", "data:lieferant"],
  },
  layout: { x: 0, y: 0, width: 282, height: 40 },
};

const ERP: ViewNode = {
  id: "element:erp",
  element: "element:erp",
  kind: "system",
  label: "ERP",
  category: "isa4",
  status: [],
  emphasis: "focus",
  details: { systemCategory: "erp" },
  layout: { x: 0, y: 120, width: 160, height: 56 },
};

const GRAPH: ViewGraph = {
  type: "landscape",
  nodes: [ERP, SUMMARY],
  edges: [
    {
      id: "edge:leading:summary:leadingData|element:erp",
      kind: "leading",
      source: SUMMARY.id,
      target: ERP.id,
      elements: ["data:arbeitsplan", "data:lieferant", "element:erp"],
      bidirectional: false,
      status: [],
      details: {},
      layout: {
        points: [
          { x: 80, y: 40 },
          { x: 80, y: 120 },
        ],
      },
    },
  ],
  groups: [],
  badges: [],
  legend: [],
  layout: { width: 300, height: 200 },
};

function cardOf(id: string): HTMLElement {
  const node = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  const card = node?.querySelector<HTMLElement>("[data-kind]");
  if (!card) throw new Error(`no card ${id}`);
  return card;
}

describe.each(["de", "en"] as const)("the summary card (%s)", (locale) => {
  const i18n = createI18n(locale);
  const t = translator(i18n);
  const title = t("views.landscape.summary.leadingData", { count: 5 });

  test("shows the generated title and where it leads, on the look of an element card", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} />, i18n);
    const card = cardOf(SUMMARY.id);
    expect(card.dataset.kind).toBe("masterData");
    expect(card.dataset.summary).toBe("leadingData");
    expect(title).toMatch(/5/);
    expect(card.textContent).toBe(`${title}${t("views.matrix.title")}`);
    expect(card.querySelector("[title]")?.getAttribute("title")).toBe(title);
    // Findings keep their look: a warning border, as on any card.
    expect(card.className).toContain("border-warning-line");
    const name = t("canvas.node.label", {
      kind: t("elementKind.masterData", { ns: "enums" }),
      name: title,
    });
    expect(screen.getByRole("button", { name: new RegExp(`^${name}`) })).toBeDefined();
  });
});
