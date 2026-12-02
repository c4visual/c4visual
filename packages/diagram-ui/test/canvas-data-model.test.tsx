// The data model diagram's cards on the canvas: a record names its grain on its meta
// line in place of the kind, a Stammdaten object its kind, the focus record holds its KPIs as
// cards inside its own, and the references are labelled with their roles. Existing node and edge
// styles only: the record and Stammdaten cards are element cards (`ElementNode`).
import { ViewCanvas } from "@c4visual/diagram-ui";
import type { ViewEdge, ViewGraph, ViewNode } from "@c4visual/views";
import { screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { createI18n, renderWithI18n, translator } from "./i18n";

const RECORD: ViewNode = {
  id: "data:rechnungsposition",
  element: "data:rechnungsposition",
  kind: "transactionData",
  label: "Rechnungsposition",
  status: [],
  emphasis: "focus",
  details: { grain: "Eine Zeile je Rechnungsposition" },
  layout: { x: 0, y: 0, width: 300, height: 120 },
};

const KPI: ViewNode = {
  id: "measure:nettoumsatz",
  element: "measure:nettoumsatz",
  kind: "measure",
  label: "Nettoumsatz",
  parent: RECORD.id,
  status: [],
  details: {},
  layout: { x: 12, y: 60, width: 160, height: 44 },
};

const OBJECT: ViewNode = {
  id: "data:kunde",
  element: "data:kunde",
  kind: "masterData",
  label: "Kundenstamm",
  status: [],
  details: {},
  layout: { x: 0, y: 220, width: 160, height: 40 },
};

const REFERENCE: ViewEdge = {
  id: "edge:reference:data:rechnungsposition|data:kunde",
  kind: "reference",
  source: RECORD.id,
  target: OBJECT.id,
  elements: [RECORD.element, OBJECT.element],
  bidirectional: false,
  status: [],
  details: {},
  label: { text: "Rechnungsempfänger" },
  layout: {
    points: [
      { x: 80, y: 120 },
      { x: 80, y: 220 },
    ],
    label: { x: 90, y: 160, width: 120, height: 16 },
  },
};

const GRAPH: ViewGraph = {
  type: "dataModel",
  nodes: [RECORD, KPI, OBJECT],
  edges: [REFERENCE],
  groups: [],
  badges: [],
  legend: [],
  layout: { width: 320, height: 280 },
};

function cardOf(id: string): HTMLElement {
  const node = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  const card = node?.querySelector<HTMLElement>("[data-kind]");
  if (!card) throw new Error(`no card ${id}`);
  return card;
}

describe.each(["de", "en"] as const)("the data model's cards (%s)", (locale) => {
  const i18n = createI18n(locale);
  const t = translator(i18n);

  test("a record names its grain, a Stammdaten object its kind, the KPI sits in the record", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} />, i18n);
    const record = cardOf(RECORD.id);
    expect(record.textContent).toContain("Rechnungsposition");
    expect(record.textContent).toContain("Eine Zeile je Rechnungsposition");
    expect(record.textContent).not.toContain(
      t("elementKind.transactionData", { ns: "enums" }) as string,
    );
    expect(cardOf(OBJECT.id).textContent).toContain(
      t("elementKind.masterData", { ns: "enums" }) as string,
    );
    // The KPI is a card inside the record's card.
    const kpi = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
      (candidate) => candidate.dataset.id === KPI.id,
    );
    expect(kpi?.textContent).toContain("Nettoumsatz");
    // The reference is labelled with its role.
    expect(screen.getByText("Rechnungsempfänger")).toBeDefined();
  });
});
