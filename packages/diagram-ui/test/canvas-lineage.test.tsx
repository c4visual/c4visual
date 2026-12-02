// The lineage diagram's cards on the canvas: a table shows the attribute group's
// table glyph, the collapsed card of the untraced KPIs has the chevron in its icon's place and
// its open button always shown, the expanded KPIs a chevron each, a label the layout gave one
// line of a bundle shows once, and the legend draws „ohne Schnittstelle“ as the dashed warning
// line. Existing parts only: element cards, the landscape's chevron and open button.
import { ViewCanvas } from "@c4visual/diagram-ui";
import {
  LINEAGE_LEGEND_WITHOUT_INTERFACE,
  LINEAGE_UNTRACED_ID,
  type ViewEdge,
  type ViewGraph,
  type ViewNode,
} from "@c4visual/views";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { createI18n, renderWithI18n } from "./i18n";

const TABLE: ViewNode = {
  id: "schema:bi_mart.fakt_umsatz",
  element: "schema:bi_mart.fakt_umsatz",
  kind: "table",
  label: "FACT_SALES",
  status: [],
  details: { meta: { text: "Fakt · mart" } },
  layout: { x: 0, y: 0, width: 220, height: 56 },
};

const kpi = (id: string, y: number): ViewNode => ({
  id,
  element: id as ViewNode["element"],
  kind: "measure",
  label: id.slice("measure:".length),
  status: [],
  details: { meta: { key: "views.lineage.traced" } },
  layout: { x: 400, y, width: 240, height: 44 },
});

const COLLAPSED: ViewNode = {
  id: LINEAGE_UNTRACED_ID,
  element: "report:monatsbericht",
  kind: "measure",
  label: "",
  status: [],
  emphasis: "context",
  title: { key: "views.lineage.untraced.title", params: { count: 2 } },
  details: { meta: { text: "Auftragseingang, Liefertreue" } },
  layout: { x: 400, y: 160, width: 240, height: 68 },
};

/** Two lines out of one table, the label box on the last only (the layout's bundle). */
const basis = (target: string, box: boolean): ViewEdge => ({
  id: `edge:basisFor:${TABLE.id}|${target}`,
  kind: "basisFor",
  source: TABLE.id,
  target,
  elements: [TABLE.element, target as ViewEdge["elements"][number]],
  bidirectional: false,
  status: [],
  details: {},
  label: { text: "NET_AMOUNT, COST_AMOUNT" },
  layout: {
    points: [
      { x: 220, y: 28 },
      { x: 400, y: 28 },
    ],
    ...(box ? { label: { x: 250, y: 20, width: 120, height: 16 } } : {}),
  },
});

const LEGEND = [
  { facet: "kind", value: "table", label: { key: "views.legend.kind.table" } },
  {
    facet: "edge",
    value: LINEAGE_LEGEND_WITHOUT_INTERFACE,
    label: { key: "views.lineage.load.noInterface" },
  },
] as const satisfies ViewGraph["legend"];

function graph(collapsed: boolean): ViewGraph {
  const nodes = collapsed
    ? [TABLE, kpi("measure:nettoumsatz", 0), kpi("measure:deckungsbeitrag", 80), COLLAPSED]
    : [
        TABLE,
        kpi("measure:nettoumsatz", 0),
        { ...kpi("measure:auftragseingang", 160), emphasis: "context" as const },
      ];
  return {
    type: "lineage",
    nodes,
    edges: [basis("measure:nettoumsatz", false), basis("measure:deckungsbeitrag", true)].filter(
      (edge) => nodes.some((node) => node.id === edge.target),
    ),
    groups: [],
    badges: [],
    legend: LEGEND,
    layout: { width: 660, height: 240 },
    lineage: {
      focus: "report:monatsbericht",
      order: nodes.map((node) => node.id),
      untraced: ["measure:auftragseingang", "measure:liefertreue"],
      ...(collapsed ? { collapsed: LINEAGE_UNTRACED_ID } : {}),
    },
  };
}

function nodeOf(id: string): HTMLElement {
  const node = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!node) throw new Error(`no node ${id}`);
  return node;
}

describe("the lineage diagram's cards", () => {
  const i18n = createI18n("de");

  test("the collapsed card: chevron, two-line title, names, open button always", async () => {
    const toggle = vi.fn();
    const open = vi.fn();
    renderWithI18n(
      <ViewCanvas
        graph={graph(true)}
        onToggleGroup={toggle}
        onOpen={open}
        openable={new Set([LINEAGE_UNTRACED_ID])}
      />,
      i18n,
    );
    const card = nodeOf(LINEAGE_UNTRACED_ID);
    expect(card.textContent).toContain("2 Kennzahlen noch nicht bis zur Quelle belegt");
    expect(card.querySelector(".line-clamp-2")).not.toBeNull();
    expect(card.querySelector('[title="Auftragseingang, Liefertreue"]')).not.toBeNull();
    // The table has the attribute group's glyph (a path, not the generic dot).
    expect(nodeOf(TABLE.id).querySelector("svg path")).not.toBeNull();

    const chevron = await waitFor(() => {
      const button = document.querySelector<HTMLElement>(`[data-toggle="${LINEAGE_UNTRACED_ID}"]`);
      expect(button).not.toBeNull();
      return button as HTMLElement;
    });
    expect(chevron.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(chevron);
    expect(toggle).toHaveBeenCalledWith(LINEAGE_UNTRACED_ID);
    const openButton = document.querySelector<HTMLElement>(`[data-open="${LINEAGE_UNTRACED_ID}"]`);
    expect(openButton?.dataset.always).toBe("");
    fireEvent.click(openButton as HTMLElement);
    expect(open).toHaveBeenCalledWith(LINEAGE_UNTRACED_ID);
    // Traced KPIs have no chevron.
    expect(document.querySelector('[data-toggle="measure:nettoumsatz"]')).toBeNull();
  });

  test("the bundle's label shows once; the legend's dashed „ohne Schnittstelle“", () => {
    renderWithI18n(<ViewCanvas graph={graph(true)} />, i18n);
    expect(screen.getAllByText("NET_AMOUNT, COST_AMOUNT")).toHaveLength(1);
    const entry = document.querySelector(
      `[data-legend="edge:${LINEAGE_LEGEND_WITHOUT_INTERFACE}"]`,
    );
    expect(entry?.textContent).toContain("ohne Schnittstelle");
    expect(entry?.querySelector("[data-swatch-tone]")?.getAttribute("data-swatch-tone")).toBe(
      "warning",
    );
    // Without `onToggleGroup` no chevron.
    expect(document.querySelector("[data-toggle]")).toBeNull();
  });

  test("expanded: each untraced KPI's card has the chevron that collapses them", async () => {
    const toggle = vi.fn();
    renderWithI18n(<ViewCanvas graph={graph(false)} onToggleGroup={toggle} />, i18n);
    const chevron = await waitFor(() => {
      const button = document.querySelector<HTMLElement>('[data-toggle="measure:auftragseingang"]');
      expect(button).not.toBeNull();
      return button as HTMLElement;
    });
    expect(chevron.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(chevron);
    expect(toggle).toHaveBeenCalledWith("measure:auftragseingang");
  });
});
