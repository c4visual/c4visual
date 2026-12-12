// The process map on the canvas (#232): the stage headers, rows and cards; without a selection
// no lines and a card's hint count; a selected process marks its predecessor, follow-up and
// hint with their tags (not colour alone) and fades the rest, and only its lines are drawn.
import {
  processHintCounts,
  processMapEdges,
  processMapRoles,
  stageTargetTitle,
  ViewCanvas,
} from "@c4visual/diagram-ui";
import type { ViewEdge, ViewGraph, ViewGroup, ViewNode } from "@c4visual/views";
import { createEvent, fireEvent } from "@testing-library/react";
import { act } from "react";
import { describe, expect, test } from "vitest";
import { createI18n, renderWithI18n, translator } from "./i18n";

const card = (key: string, label: string, parent: string, x: number, y: number): ViewNode => ({
  id: key,
  element: key as ViewNode["element"],
  kind: "process",
  label,
  parent,
  status: [],
  details: {},
  layout: { x, y, width: 108, height: 36 },
});

const lane = (id: string, kind: ViewGroup["kind"], label: string, y: number): ViewGroup => ({
  id,
  kind,
  ...(kind === "department" ? { element: id.slice("group:".length) as ViewGroup["element"] } : {}),
  label: kind === "department" ? { text: label } : { key: label },
  layout: { x: 24, y, width: 500, height: 52 },
});

const stage = (key: string, label: string, x: number): ViewGroup => ({
  id: `group:${key}`,
  kind: "valueStage",
  element: key as ViewGroup["element"],
  label: { text: label },
  layout: { x, y: 24, width: 108, height: 40 },
});

const edge = (kind: ViewEdge["kind"], source: string, target: string): ViewEdge => ({
  id: `${kind}:${source}->${target}`,
  kind,
  source,
  target,
  elements: [source, target] as ViewEdge["elements"],
  bidirectional: false,
  status: [],
  details: {},
  layout: {
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
  },
});

const GRAPH: ViewGraph = {
  type: "processMap",
  groups: [
    lane("group:org:vertrieb", "department", "Vertrieb", 76),
    lane("group:unplaced", "unplaced", "views.processMap.group.unplaced", 140),
    stage("stage:o2c.angebot", "Angebot", 174),
    stage("stage:o2c.auftrag", "Auftrag", 290),
  ],
  nodes: [
    card("process:angebot", "Angebot erstellen", "group:org:vertrieb", 174, 84),
    card("process:auftrag", "Auftrag erfassen", "group:org:vertrieb", 290, 84),
    card("process:aendern", "Auftrag ändern", "group:org:vertrieb", 290, 128),
    card("process:reklamation", "Reklamation", "group:unplaced", 174, 148),
  ],
  edges: [
    edge("followUp", "process:angebot", "process:auftrag"),
    edge("handOffHint", "process:auftrag", "process:aendern"),
  ],
  badges: [],
  legend: [{ facet: "kind", value: "process", label: { key: "views.legend.kind.process" } }],
  layout: { width: 548, height: 220 },
  processMap: {
    valueStream: "valueStream:o2c",
    valueStreams: ["valueStream:o2c"],
    stages: ["stage:o2c.angebot", "stage:o2c.auftrag"],
    lanes: [
      { group: "group:org:vertrieb", kind: "department", depth: 0 },
      { group: "group:unplaced", kind: "unplaced", depth: 0 },
    ],
    columns: { "process:angebot": 0, "process:auftrag": 1, "process:aendern": 1 },
    relations: [],
    hints: true,
    departments: {},
    refs: {},
    reviewStatuses: {},
  },
};

function nodeOf(id: string): HTMLElement {
  const node = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!node) throw new Error(`no node ${id}`);
  return node;
}

describe("the process map's selection", () => {
  test("roles, drawn lines and hint counts", () => {
    expect([...processMapRoles(GRAPH, null)]).toEqual([]);
    expect(Object.fromEntries(processMapRoles(GRAPH, "process:auftrag"))).toEqual({
      "process:auftrag": "selected",
      "process:angebot": "predecessor",
      "process:aendern": "hint",
      "process:reklamation": "faded",
    });
    expect(Object.fromEntries(processMapRoles(GRAPH, "process:angebot"))).toMatchObject({
      "process:auftrag": "followUp",
      "process:aendern": "faded",
    });
    expect([...processMapEdges(GRAPH, null)]).toEqual([]);
    expect([...processMapEdges(GRAPH, "process:angebot")]).toEqual([
      "followUp:process:angebot->process:auftrag",
    ]);
    // A hint's line only while its card is pointed at (#267).
    expect([...processMapEdges(GRAPH, "process:auftrag")]).toEqual([
      "followUp:process:angebot->process:auftrag",
    ]);
    expect([...processMapEdges(GRAPH, "process:auftrag", [null, "process:aendern"])]).toEqual([
      "followUp:process:angebot->process:auftrag",
      "handOffHint:process:auftrag->process:aendern",
    ]);
    expect([...processMapEdges(GRAPH, "process:auftrag", ["process:reklamation"])]).toHaveLength(1);
    expect(Object.fromEntries(processHintCounts(GRAPH))).toEqual({ "process:auftrag": 1 });
  });
});

describe("the process map on the canvas", () => {
  const i18n = createI18n("de");

  test("without a selection: stages, rows, cards, the hint count and no lines", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} />, i18n);
    expect(nodeOf("group:stage:o2c.auftrag").textContent).toContain("Auftrag");
    expect(nodeOf("group:org:vertrieb").textContent).toContain("Vertrieb");
    expect(nodeOf("group:unplaced").textContent).toContain("Nicht zugeordnet");
    expect(nodeOf("process:auftrag").textContent).toContain("1 Hinweis");
    expect(nodeOf("process:auftrag").getAttribute("role")).toBe("button");
    expect(nodeOf("process:auftrag").getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelectorAll(".react-flow__edge")).toHaveLength(0);
    // The legend explains the selection's looks.
    expect(document.querySelector('[data-legend="processMap:predecessor"]')?.textContent).toContain(
      "Vorgänger",
    );
    expect(document.querySelector('[data-legend="processMap:hint"]')).not.toBeNull();
  });

  test("open comments (ADR-0044): a count on the card and in its name, only where there are some", () => {
    renderWithI18n(
      <ViewCanvas
        graph={GRAPH}
        processComments={{ "process:auftrag": 3, "process:angebot": 0, "process:gone": 2 }}
      />,
      i18n,
    );
    const commented = nodeOf("process:auftrag");
    expect(commented.querySelector("[data-process-comments]")?.textContent).toBe("3");
    expect(commented.getAttribute("aria-label")).toContain("3 offene Kommentare");
    expect(nodeOf("process:angebot").querySelector("[data-process-comments]")).toBeNull();
    expect(document.querySelectorAll("[data-process-comments]")).toHaveLength(1);
  });

  test("a stage head's tooltip names the stage and its target (spec 1.4)", () => {
    const target = {
      expectsCategories: ["crm"],
      expectsSystems: ["ERP"],
      avoidsCategories: ["spreadsheet"],
      avoidsSystems: [],
      guidelines: ["Aufträge nur im ERP."],
    };
    const t = translator(i18n);
    expect(stageTargetTitle("Angebot", target, t).split("\n")).toEqual([
      "Angebot",
      t("views.processMap.stageTarget.expects", {
        targets: `${t("systemCategory.crm", { ns: "enums" })}, ERP`,
      }),
      t("views.processMap.stageTarget.avoids", {
        targets: t("systemCategory.spreadsheet", { ns: "enums" }),
      }),
      "Aufträge nur im ERP.",
    ]);
    expect(stageTargetTitle("Angebot", undefined, t)).toBe("Angebot");
    const graph: ViewGraph = {
      ...GRAPH,
      groups: GRAPH.groups.map((group) =>
        group.id === "group:stage:o2c.angebot" ? { ...group, stageTarget: target } : group,
      ),
    };
    renderWithI18n(<ViewCanvas graph={graph} />, i18n);
    const head = nodeOf("group:stage:o2c.angebot").querySelector("[data-stage-target]");
    expect(head?.getAttribute("title")).toBe(stageTargetTitle("Angebot", target, t));
    expect(nodeOf("group:stage:o2c.auftrag").querySelector("[data-stage-target]")).toBeNull();
  });

  test("a selected process marks its predecessor and hint by tag and fades the rest", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} selection="process:auftrag" />, i18n);
    const selected = nodeOf("process:auftrag");
    expect(selected.getAttribute("aria-pressed")).toBe("true");
    expect(selected.querySelector("[data-process-role]")?.getAttribute("data-process-role")).toBe(
      "selected",
    );
    const predecessor = nodeOf("process:angebot");
    expect(predecessor.textContent).toContain("← Vorgänger");
    expect(predecessor.getAttribute("aria-label")).toContain("Vorgänger");
    expect(nodeOf("process:aendern").textContent).toContain("Hinweis");
    expect(
      nodeOf("process:reklamation")
        .querySelector("[data-process-role]")
        ?.getAttribute("data-process-role"),
    ).toBe("faded");
    // Its declared line only: the hint keeps its tag, its line waits for the pointer (#267).
    expect(document.querySelectorAll(".react-flow__edge")).toHaveLength(1);
  });

  test("a hint's line shows while its card is under the pointer or has the focus", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} selection="process:auftrag" />, i18n);
    const hint = nodeOf("process:aendern");
    const lines = () =>
      [...document.querySelectorAll<SVGElement>(".react-flow__edge")].map(
        (line) => line.dataset.id,
      );
    expect(lines()).toEqual(["followUp:process:angebot->process:auftrag"]);
    act(() => {
      hint.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      hint.dispatchEvent(new MouseEvent("mouseenter"));
    });
    expect(lines()).toContain("handOffHint:process:auftrag->process:aendern");
    expect(lines()).toHaveLength(2);
    act(() => {
      hint.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      hint.dispatchEvent(new MouseEvent("mouseleave"));
    });
    expect(lines()).toHaveLength(1);
    // Another card under the pointer shows no hint's line.
    act(() => nodeOf("process:reklamation").dispatchEvent(new MouseEvent("mouseenter")));
    expect(lines()).toHaveLength(1);
    act(() => hint.focus());
    expect(lines()).toContain("handOffHint:process:auftrag->process:aendern");
    act(() => hint.blur());
    expect(lines()).toHaveLength(1);
  });

  test("the grid: lane heads, a focused stage's column, a group's heading, chips, corner, zoom", () => {
    const graph: ViewGraph = {
      ...GRAPH,
      groups: [
        lane("group:managementBand", "managementBand", "views.processMap.group.managementBand", 30),
        ...GRAPH.groups.map((group) =>
          group.id === "group:stage:o2c.auftrag" ? { ...group, emphasis: "focus" as const } : group,
        ),
      ],
      nodes: [
        ...GRAPH.nodes,
        card("process:strategie", "Unternehmensstrategie", "group:managementBand", 174, 38),
      ],
      processMap: {
        ...(GRAPH.processMap as NonNullable<ViewGraph["processMap"]>),
        lanes: [
          { group: "group:managementBand", kind: "managementBand", depth: 0 },
          { group: "group:org:vertrieb", kind: "department", depth: 0, titled: true },
          { group: "group:unplaced", kind: "unplaced", depth: 0 },
        ],
        grid: {
          labelWidth: 164,
          stageTop: 6,
          columns: [
            { x: 164, width: 124 },
            { x: 288, width: 124 },
          ],
        },
      },
    };
    renderWithI18n(
      <ViewCanvas
        graph={graph}
        controlsPosition="bottom-right"
        legendToggle="page"
        fitPadding={0}
        processMapCorner={<select aria-label="Wertstrom" />}
      />,
      i18n,
    );
    const vertrieb = nodeOf("group:org:vertrieb");
    // The lane's head and the heading strip of its group; the focused stage's column tinted.
    expect(vertrieb.querySelector("[data-lane-head]")).not.toBeNull();
    expect(vertrieb.querySelector("[data-lane-title]")?.textContent).toBe("Vertrieb");
    expect(vertrieb.querySelectorAll('[data-stage-column="focus"]')).toHaveLength(1);
    // A management process is a chip in its band.
    expect(nodeOf("process:strategie").querySelector("[data-process-chip]")).not.toBeNull();
    expect(nodeOf("process:angebot").querySelector("[data-process-chip]")).toBeNull();
    // The corner holds the page's picker; the zoom controls stand bottom right. The page draws
    // the legend's button: the legend row holds the entries only.
    expect(document.querySelector("[data-process-map-corner] select")).not.toBeNull();
    expect(document.querySelector(".react-flow__controls.bottom.right")).not.toBeNull();
    expect(document.querySelector("[data-legend-toggle]")).toBeNull();
    expect(document.querySelector('[data-legend="processMap:predecessor"]')).not.toBeNull();
  });

  test("a key typed into the corner's picker is the picker's: the canvas neither zooms nor refits (#306)", () => {
    const graph: ViewGraph = {
      ...GRAPH,
      processMap: {
        ...(GRAPH.processMap as NonNullable<ViewGraph["processMap"]>),
        grid: { labelWidth: 164, stageTop: 6, columns: [{ x: 164, width: 124 }] },
      },
    };
    renderWithI18n(
      <ViewCanvas graph={graph} processMapCorner={<select aria-label="Wertstrom" />} />,
      i18n,
    );
    const viewport = () =>
      document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
    const picker = document.querySelector<HTMLElement>(
      "[data-process-map-corner] select",
    ) as HTMLElement;
    const before = viewport();
    for (const key of ["+", "=", "-", "0"]) {
      const typed = createEvent.keyDown(picker, { key });
      act(() => {
        fireEvent(picker, typed);
      });
      expect(typed.defaultPrevented, key).toBe(false);
      expect(viewport(), key).toBe(before);
    }
    // The same key on a card still zooms.
    const zoom = createEvent.keyDown(nodeOf("process:angebot"), { key: "+" });
    act(() => {
      fireEvent(nodeOf("process:angebot"), zoom);
    });
    expect(zoom.defaultPrevented).toBe(true);
    expect(viewport()).not.toBe(before);
  });

  test("the legend can be hidden and shown again", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} />, i18n);
    const toggle = document.querySelector<HTMLButtonElement>("[data-legend-toggle]");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('[data-legend="processMap:predecessor"]')).not.toBeNull();
    act(() => toggle?.click());
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.title).toBe("Legende zeigen");
    expect(document.querySelector('[data-legend="processMap:predecessor"]')).toBeNull();
    act(() => toggle?.click());
    expect(document.querySelector('[data-legend="processMap:predecessor"]')).not.toBeNull();
  });

  test("with the button on the page, the hidden legend's row is gone", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} legendToggle="page" legendCollapsed />, i18n);
    expect(document.querySelector('section[aria-label="Legende"]')).toBeNull();
    expect(document.querySelector("[data-legend-toggle]")).toBeNull();
  });
});
