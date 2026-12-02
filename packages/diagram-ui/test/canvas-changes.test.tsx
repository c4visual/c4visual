// The change overlay on the canvas (docs/design/README.md, "Szenarien und
// Snapshots"): Neu on `accent-tint` with the chip "Neu", Geändert with the neutral chip, Entfernt as
// a dashed `track` ghost in `text-3`; never a severity colour; names, no keys outside Expert mode.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ViewCanvas } from "@c4visual/diagram-ui";
import type { ViewEdge, ViewGraph, ViewGroup, ViewNode } from "@c4visual/views";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { createI18n, renderWithI18n, translator } from "./i18n";

const i18n = createI18n("de");
const t = translator(i18n);

function card(spec: Partial<ViewNode> & Pick<ViewNode, "id" | "label">): ViewNode {
  return {
    element: spec.id as ViewNode["element"],
    kind: "system",
    parent: "group:org:produktion",
    category: "isa3",
    status: [],
    details: { systemCategory: "mes" },
    ...spec,
  };
}

const groups: ViewGroup[] = [
  {
    id: "group:org:produktion",
    kind: "department",
    element: "org:produktion",
    label: { text: "Produktion" },
    layout: { x: 0, y: 0, width: 700, height: 120 },
  },
  {
    id: "group:org:qualitaet",
    kind: "department",
    element: "org:qualitaet",
    label: { text: "Qualität" },
    change: "added",
    layout: { x: 0, y: 140, width: 300, height: 120 },
  },
  {
    id: "group:org:montage",
    kind: "department",
    element: "org:montage",
    label: { text: "Montage" },
    change: "removed",
    layout: { x: 320, y: 140, width: 300, height: 120 },
  },
];

const nodes: ViewNode[] = [
  card({
    id: "element:caq",
    label: "CAQ",
    parent: "group:org:qualitaet",
    change: "added",
    details: { systemCategory: "qms" },
    layout: { x: 24, y: 180, width: 220, height: 56 },
  }),
  card({
    id: "element:mes",
    label: "MES",
    change: "changed",
    layout: { x: 24, y: 40, width: 200, height: 56 },
  }),
  card({
    id: "element:produktion.schichtplan",
    label: "Schichtplan.xlsx",
    change: "removed",
    details: { systemCategory: "spreadsheet", declaredIn: "Produktion" },
    layout: { x: 260, y: 40, width: 200, height: 56 },
  }),
  card({
    id: "element:montage.liste",
    label: "Montageliste.xlsx",
    parent: "group:org:montage",
    change: "removed",
    details: { systemCategory: "spreadsheet" },
    layout: { x: 344, y: 180, width: 200, height: 56 },
  }),
  card({
    id: "element:lvs",
    label: "LVS",
    details: { systemCategory: "wms" },
    layout: { x: 480, y: 40, width: 200, height: 56 },
  }),
];

function edge(spec: Partial<ViewEdge> & Pick<ViewEdge, "id" | "source" | "target">): ViewEdge {
  return {
    kind: "interface",
    elements: [],
    bidirectional: false,
    status: [],
    details: {},
    ...spec,
  };
}

const edges: ViewEdge[] = [
  edge({
    id: "edge:interface:caq_mes",
    source: "element:caq",
    target: "element:mes",
    label: { text: "Prüfergebnisse" },
    change: "added",
    layout: {
      points: [
        { x: 120, y: 180 },
        { x: 120, y: 96 },
      ],
    },
  }),
  edge({
    id: "edge:interface:produktion.schichtplan_mes",
    source: "element:produktion.schichtplan",
    target: "element:mes",
    label: { text: "Schichten" },
    change: "removed",
    layout: {
      points: [
        { x: 260, y: 68 },
        { x: 224, y: 68 },
      ],
      label: { x: 220, y: 100, width: 80, height: 18 },
    },
  }),
  edge({
    id: "edge:interface:mes_lvs",
    source: "element:mes",
    target: "element:lvs",
    label: { text: "Lieferungen" },
    layout: {
      points: [
        { x: 224, y: 50 },
        { x: 480, y: 50 },
      ],
    },
  }),
];

const GRAPH: ViewGraph = {
  type: "landscape",
  nodes,
  edges,
  groups,
  badges: [],
  legend: [
    { facet: "kind", value: "system", label: { key: "views.legend.kind.system" } },
    { facet: "edge", value: "interface", label: { key: "views.legend.edge.interface" } },
    ...(["added", "changed", "removed"] as const).map((value) => ({
      facet: "change" as const,
      value,
      label: { key: `views.legend.change.${value}` },
    })),
  ],
  layout: { width: 720, height: 280 },
};

function render(locale: "de" | "en" = "de") {
  return renderWithI18n(<ViewCanvas graph={GRAPH} />, locale === "de" ? i18n : createI18n(locale));
}

function nodeElement(id: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!element) throw new Error(`no node ${id}`);
  return element;
}

function cardOf(id: string): HTMLElement {
  const element = nodeElement(id).querySelector<HTMLElement>("[data-kind]");
  if (!element) throw new Error(`no card ${id}`);
  return element;
}

function edgePath(id: string): SVGPathElement {
  const element = [...document.querySelectorAll<SVGGElement>(".react-flow__edge")].find(
    (candidate) => candidate.dataset.id === id,
  );
  const path = element?.querySelector<SVGPathElement>("path.react-flow__edge-path");
  if (!path) throw new Error(`no path for ${id}`);
  return path;
}

describe("cards of a comparison", () => {
  test("Neu: accent-tint card with the chip 'Neu'", () => {
    render();
    const caq = cardOf("element:caq");
    expect(caq.className).toContain("bg-accent-tint");
    expect(caq.className).toContain("border-border-control");
    const chip = caq.querySelector("[data-change-chip]");
    expect(chip?.textContent).toBe(t("canvas.change.added"));
    expect(chip?.className).toContain("bg-surface");
    expect(chip?.className).toContain("text-accent");
  });

  test("Geändert: the card keeps its look and gets the neutral chip", () => {
    render();
    const mes = cardOf("element:mes");
    expect(mes.className).toContain("bg-surface");
    expect(mes.className).toContain("border-border-control");
    const chip = mes.querySelector("[data-change-chip]");
    expect(chip?.textContent).toBe(t("canvas.change.changed"));
    expect(chip?.className).toContain("bg-track");
    expect(chip?.className).toContain("text-text-2");
  });

  test("Entfernt: a dashed track ghost in text-3 with 'entfernt · <Abteilung>'", () => {
    render();
    const ghost = cardOf("element:produktion.schichtplan");
    expect(ghost.className).toContain("bg-track");
    expect(ghost.className).toContain("border-dashed");
    expect(ghost.className).toContain("border-connector");
    expect(ghost.className).toContain("border-[1.5px]");
    expect(ghost.className).toContain("text-text-3");
    expect(ghost.querySelector("[data-change-chip]")).toBeNull();
    expect(ghost.textContent).toBe(`Schichtplan.xlsx${t("canvas.change.removed")} · Produktion`);
    // A catalog element names its category instead of a department.
    expect(cardOf("element:montage.liste").textContent).toContain(
      `${t("canvas.change.removed")} · ${t("systemCategory.spreadsheet", { ns: "enums" })}`,
    );
  });

  test("an unchanged card has no chip and its usual look", () => {
    render();
    const lvs = cardOf("element:lvs");
    expect(lvs.querySelector("[data-change-chip]")).toBeNull();
    expect(lvs.className).toContain("bg-surface");
    expect(lvs.hasAttribute("data-change")).toBe(false);
  });

  test("lanes: an added org unit gets the chip, a removed one says so in text-3", () => {
    render();
    const added = nodeElement("group:org:qualitaet");
    expect(added.querySelector("[data-change-chip]")?.textContent).toBe(t("canvas.change.added"));
    const removed = nodeElement("group:org:montage");
    expect(removed.textContent).toBe(`Montage · ${t("canvas.change.removed")}`);
    expect(removed.querySelector("[title='Montage']")?.className).toContain("text-text-3");
    expect(nodeElement("group:org:produktion").querySelector("[data-change-chip]")).toBeNull();
  });
});

describe("edges of a comparison", () => {
  test("a removed edge is a dashed connector line with a text-3 label", () => {
    render();
    const ghost = edgePath("edge:interface:produktion.schichtplan_mes");
    expect(ghost.style.stroke).toBe("var(--c4v-connector)");
    expect(ghost.style.strokeDasharray).toBe("6 6");
    const label = document.querySelector(
      "[data-edge-label='edge:interface:produktion.schichtplan_mes'] span",
    );
    expect(label?.className).toContain("text-text-3");
    // Added and kept edges stay solid connector lines.
    for (const id of ["edge:interface:caq_mes", "edge:interface:mes_lvs"]) {
      expect(edgePath(id).style.stroke, id).toBe("var(--c4v-connector)");
      expect(edgePath(id).style.strokeDasharray, id).toBe("");
    }
  });

  test("a removed handover (a fixed Medienbruch) is a connector ghost, never the risk look", () => {
    const handover = edge({
      id: "edge:handover:element:caq|element:lvs",
      kind: "handover",
      source: "element:caq",
      target: "element:lvs",
      label: { text: "Prüfprotokoll" },
      change: "removed",
      layout: {
        points: [
          { x: 120, y: 200 },
          { x: 480, y: 200 },
        ],
      },
    });
    renderWithI18n(<ViewCanvas graph={{ ...GRAPH, edges: [...edges, handover] }} />, i18n);
    const ghost = edgePath(handover.id);
    expect(ghost.style.stroke).toBe("var(--c4v-connector)");
    expect(ghost.style.strokeDasharray).toBe("6 6");
    // Its arrowhead in the line's colour, not the warning one.
    expect(ghost.getAttribute("marker-end")).toMatch(/-arrow-connector\)$/);
    const label = document.querySelector(`[data-edge-label='${handover.id}'] span`);
    expect(label?.className).toContain("text-text-3");
  });
});

describe("legend and accessibility", () => {
  test("the legend adds neu, geändert and entfernt with the cards' looks", () => {
    render();
    const legend = screen.getByRole("region", { name: t("canvas.legend.title") });
    const sample = (key: string) =>
      legend.querySelector(`[data-legend='${key}']`)?.firstElementChild ?? null;
    expect(sample("change:added")?.className).toContain("bg-accent-tint");
    expect(sample("change:changed")?.textContent).toBe(t("canvas.change.changed"));
    expect(sample("change:changed")?.getAttribute("aria-hidden")).toBe("true");
    expect(sample("change:removed")?.className).toContain("border-dashed");
    expect(sample("change:removed")?.className).toContain("bg-track");
    expect(within(legend).getAllByRole("listitem").at(-1)?.textContent).toBe(
      t("views.legend.change.removed"),
    );
  });

  test("aria labels say what changed, by name", () => {
    render();
    const system = t("elementKind.system", { ns: "enums" });
    expect(nodeElement("element:caq").getAttribute("aria-label")).toBe(
      `${t("canvas.node.label", { kind: system, name: "CAQ" })}, ${t("views.legend.change.added")}`,
    );
    expect(nodeElement("element:produktion.schichtplan").getAttribute("aria-label")).toBe(
      `${t("canvas.node.label", { kind: system, name: "Schichtplan.xlsx" })}, ${t("views.legend.change.removed")}`,
    );
    expect(nodeElement("group:org:qualitaet").getAttribute("aria-label")).toContain(
      t("views.legend.change.added"),
    );
  });

  test("English texts in English", () => {
    const en = translator(createI18n("en"));
    render("en");
    expect(cardOf("element:caq").querySelector("[data-change-chip]")?.textContent).toBe("New");
    expect(cardOf("element:mes").querySelector("[data-change-chip]")?.textContent).toBe("Changed");
    expect(cardOf("element:produktion.schichtplan").textContent).toContain(
      `${en("canvas.change.removed")} · Produktion`,
    );
  });

  test("no element key and no severity colour anywhere in the overlay", () => {
    const { container } = render();
    expect(container.textContent).not.toMatch(/element:|org:|interface:/);
    const classes = [...container.querySelectorAll("[class]")].flatMap((element) =>
      (element.getAttribute("class") ?? "").split(/\s+/),
    );
    expect(classes.filter((name) => /(error|warning|info)-/.test(name))).toEqual([]);
  });
});

describe("tokens", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const tokens = readFileSync(join(here, "../src/theme/tokens.css"), "utf8");
  const declared = (selector: string) => {
    const start = tokens.indexOf(`${selector} {`);
    const block = tokens.slice(start, tokens.indexOf("}", start));
    return new Set([...block.matchAll(/--c4v-([\w-]+)\s*:/g)].map((m) => m[1] as string));
  };

  test("the overlay's colours are tokens with a light and a dark value", () => {
    const light = declared(":root");
    const dark = declared(".dark");
    for (const token of ["accent-tint", "accent", "surface", "track", "text-2", "text-3"]) {
      expect(light.has(token) && dark.has(token), token).toBe(true);
    }
    expect(light.has("connector") && dark.has("connector")).toBe(true);
  });
});
