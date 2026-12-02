// Click-through on the canvas (docs/product/views.md "Company landscape"): the chevron
// that collapses or expands a group, the collapsed group card, the open button of items with a
// deeper view, and bundled edges. The graph is hand-built, as `deriveView` and `layoutView` give
// one with `collapsed` groups.
import { toFlow, ViewCanvas, type ViewCanvasProps } from "@c4visual/diagram-ui";
import type { Locale } from "@c4visual/i18n";
import type { ViewBadge, ViewEdge, ViewGraph, ViewGroup, ViewNode } from "@c4visual/views";
import { fireEvent, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { createI18n, renderWithI18n, translator } from "./i18n";

const count = (kind: "system" | "asset", value: number) => ({
  kind,
  count: value,
  label: { key: `views.landscape.holds.${kind}`, params: { count: value } },
});

const GROUPS: ViewGroup[] = [
  {
    id: "group:external",
    kind: "external",
    category: "external",
    label: { key: "views.landscape.group.external" },
    collapsible: true,
    layout: { x: 400, y: 0, width: 220, height: 140 },
  },
  {
    id: "group:level:ot",
    kind: "level",
    category: "ot",
    label: { key: "views.landscape.group.level.ot" },
    collapsible: true,
    collapsed: { counts: [count("asset", 1)] },
    layout: { x: 0, y: 320, width: 239, height: 64 },
  },
  {
    id: "group:org:it",
    kind: "department",
    element: "org:it",
    label: { text: "IT" },
    severity: "warning",
    collapsible: true,
    collapsed: { counts: [count("system", 3), count("asset", 2)] },
    layout: { x: 0, y: 200, width: 260, height: 64 },
  },
  {
    id: "group:org:leer",
    kind: "department",
    element: "org:leer",
    label: { text: "Leer" },
    layout: { x: 640, y: 0, width: 144, height: 56 },
  },
  {
    id: "group:org:vertrieb",
    kind: "department",
    element: "org:vertrieb",
    label: { text: "Vertrieb" },
    collapsible: true,
    layout: { x: 0, y: 0, width: 380, height: 140 },
  },
];

const node = (spec: Partial<ViewNode> & Pick<ViewNode, "id" | "kind" | "label">): ViewNode => ({
  element: spec.id as ViewNode["element"],
  status: [],
  details: {},
  ...spec,
});

const NODES: ViewNode[] = [
  node({
    id: "element:alt",
    kind: "system",
    label: "Altsystem",
    parent: "group:org:vertrieb",
    change: "removed",
    layout: { x: 200, y: 50, width: 160, height: 56 },
  }),
  node({
    id: "element:crm",
    kind: "system",
    label: "CRM",
    parent: "group:org:vertrieb",
    category: "isa4",
    details: { systemCategory: "crm" },
    layout: { x: 20, y: 50, width: 160, height: 56 },
  }),
  node({
    id: "element:lieferant",
    kind: "actor",
    label: "Lieferant",
    parent: "group:external",
    category: "external",
    layout: { x: 420, y: 50, width: 160, height: 56 },
  }),
];

const edge = (spec: Partial<ViewEdge> & Pick<ViewEdge, "id" | "kind" | "source" | "target">) =>
  ({ elements: [], bidirectional: false, status: [], details: {}, ...spec }) as ViewEdge;

const EDGES: ViewEdge[] = [
  edge({
    id: "edge:interface:element:crm|group:org:it",
    kind: "interface",
    source: "group:org:it",
    target: "element:crm",
    bidirectional: true,
    label: { text: "14" },
    bundle: { count: 14 },
    layout: {
      points: [
        { x: 100, y: 200 },
        { x: 100, y: 106 },
      ],
      label: { x: 104, y: 144, width: 24, height: 18 },
    },
  }),
  edge({
    id: "edge:interface:element:lieferant|element:crm",
    kind: "interface",
    source: "element:lieferant",
    target: "element:crm",
    label: { text: "Bestellung" },
    layout: {
      points: [
        { x: 420, y: 78 },
        { x: 180, y: 78 },
      ],
    },
  }),
  edge({
    id: "edge:uses:group:external|group:org:it",
    kind: "uses",
    source: "group:external",
    target: "group:org:it",
    label: { text: "1" },
    bundle: { count: 1 },
    layout: {
      points: [
        { x: 500, y: 140 },
        { x: 500, y: 232 },
        { x: 260, y: 232 },
      ],
    },
  }),
];

const BADGES: ViewBadge[] = [
  {
    id: "badge:group:org:it:changes",
    kind: "changes",
    target: "group:org:it",
    count: 3,
    label: { key: "views.badge.changes", params: { count: 3 } },
  },
  {
    id: "badge:group:org:it:findings",
    kind: "findings",
    target: "group:org:it",
    count: 2,
    severity: "warning",
    codes: ["C4V-IF-002"],
    label: { key: "views.badge.findings", params: { count: 2 } },
  },
];

const GRAPH: ViewGraph = {
  type: "landscape",
  nodes: NODES,
  edges: EDGES,
  groups: GROUPS,
  badges: BADGES,
  legend: [],
  layout: { width: 800, height: 400 },
};

const OPENABLE: ReadonlySet<string> = new Set([
  "element:alt",
  "element:crm",
  "group:org:it",
  "group:org:vertrieb",
]);

const i18n = createI18n("de");
const t = translator(i18n);

function renderCanvas(props: Partial<ViewCanvasProps> = {}) {
  return renderWithI18n(<ViewCanvas graph={GRAPH} {...props} />, i18n);
}

function item(id: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!element) throw new Error(`no node ${id}`);
  return element;
}

// The buttons are drawn in the action layer, outside their items.
const chevron = (id: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button.c4v-chevron")].find(
    (button) => button.dataset.toggle === id,
  ) ?? null;
const openButton = (id: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button.c4v-open")].find(
    (button) => button.dataset.open === id,
  ) ?? null;
const anchor = (id: string, kind: "open" | "toggle") =>
  item(id).querySelector<HTMLElement>(`[data-action-anchor='${kind}']`);

describe("the chevron of a group", () => {
  test("shows on every group that can collapse, only when the app takes the toggle", () => {
    const { unmount } = renderCanvas();
    expect(document.querySelector("button.c4v-chevron")).toBeNull();
    unmount();

    renderCanvas({ onToggleGroup: vi.fn() });
    for (const id of ["group:external", "group:level:ot", "group:org:it", "group:org:vertrieb"]) {
      expect(chevron(id), id).not.toBeNull();
    }
    // A group without cards has nothing to collapse.
    expect(chevron("group:org:leer")).toBeNull();
  });

  test("says its state and what a press does, and is a Tab stop of its own", () => {
    renderCanvas({ onToggleGroup: vi.fn() });
    const expanded = chevron("group:org:vertrieb");
    expect(expanded?.getAttribute("aria-expanded")).toBe("true");
    expect(expanded?.getAttribute("aria-label")).toBe(
      t("canvas.group.collapse", { name: "Vertrieb" }),
    );
    const collapsed = chevron("group:org:it");
    expect(collapsed?.getAttribute("aria-expanded")).toBe("false");
    expect(collapsed?.getAttribute("aria-label")).toBe(t("canvas.group.expand", { name: "IT" }));
    expect(chevron("group:level:ot")?.getAttribute("aria-label")).toBe(
      t("canvas.group.expand", { name: t("views.landscape.group.level.ot") }),
    );
    for (const button of document.querySelectorAll<HTMLButtonElement>("button.c4v-chevron")) {
      expect(button.tabIndex).toBe(0);
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    }
  });

  test("a click toggles the group and neither selects nor opens it", async () => {
    const onToggleGroup = vi.fn();
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    renderCanvas({ onToggleGroup, onSelect, onOpen, openable: OPENABLE });
    await userEvent.click(chevron("group:org:vertrieb") as HTMLElement);
    expect(onToggleGroup).toHaveBeenCalledExactlyOnceWith("group:org:vertrieb");
    await userEvent.dblClick(chevron("group:org:it") as HTMLElement);
    expect(onToggleGroup).toHaveBeenCalledTimes(3);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  test("Enter on the focused chevron toggles, without selecting the group", async () => {
    const onToggleGroup = vi.fn();
    const onSelect = vi.fn();
    renderCanvas({ onToggleGroup, onSelect });
    chevron("group:org:it")?.focus();
    await userEvent.keyboard("{Enter}");
    expect(onToggleGroup).toHaveBeenCalledExactlyOnceWith("group:org:it");
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("a collapsed group card", () => {
  test.each(["de", "en"] as const)("names what it holds and the findings inside (%s)", (locale) => {
    const local = createI18n(locale as Locale);
    const lt = translator(local);
    renderWithI18n(<ViewCanvas graph={GRAPH} onToggleGroup={vi.fn()} />, local);
    const card = item("group:org:it");
    const body = card.querySelector<HTMLElement>("[data-collapsed]");
    expect(body).not.toBeNull();
    expect(card.querySelector("[data-lane-row]")?.textContent).toBe("IT");
    const line = card.querySelector<HTMLElement>("[data-count-line]");
    const systems = lt("views.landscape.holds.system", { count: 3 });
    const assets = lt("views.landscape.holds.asset", { count: 2 });
    expect(line?.firstElementChild?.textContent).toBe(`${systems} · ${assets}`);
    // The findings inside as the usual chip, the changes as a neutral one.
    const findings = line?.querySelector("[data-badge='findings']");
    expect(findings?.getAttribute("data-severity")).toBe("warning");
    expect(findings?.textContent).toContain(lt("views.badge.findings", { count: 2 }));
    const changes = line?.querySelector("[data-badge='changes']");
    expect(changes?.textContent).toBe(lt("views.badge.changes", { count: 3 }));
    expect(changes?.getAttribute("data-severity")).toBeNull();
    expect(changes?.querySelector("svg")).toBeNull();
    // Screen readers: "Abteilung: IT, zugeklappt, 3 Systeme, 2 Anlagen, …".
    expect(card.getAttribute("aria-label")).toBe(
      [
        lt("canvas.node.label", {
          kind: lt("elementKind.department", { ns: "enums" }),
          name: "IT",
        }),
        lt("canvas.group.collapsed"),
        systems,
        assets,
        lt("views.badge.changes", { count: 3 }),
        lt("views.badge.findings", { count: 2 }),
        lt("diagnostics.severity.warning"),
      ].join(", "),
    );
  });

  test("keeps the lane's look: tint, severity border and the uppercase label", () => {
    renderCanvas({ onToggleGroup: vi.fn() });
    const it = item("group:org:it").firstElementChild as HTMLElement;
    expect(it.className).toContain("bg-lane");
    expect(it.className).toContain("border-warning-line");
    expect(item("group:level:ot").firstElementChild?.className).toContain("bg-lane-ot");
    const label = within(item("group:org:it")).getByTitle("IT");
    expect(label.className).toContain("uppercase");
    // An expanded lane has no count line; its badges stay in the label row.
    expect(item("group:org:vertrieb").querySelector("[data-count-line]")).toBeNull();
    expect(item("group:org:vertrieb").querySelector("[data-collapsed]")).toBeNull();
  });

  test("a click on a collapsed band expands it; an org unit's card is selected", async () => {
    const onToggleGroup = vi.fn();
    const onSelect = vi.fn();
    renderCanvas({ onToggleGroup, onSelect });
    fireEvent.click(item("group:level:ot"));
    expect(onToggleGroup).toHaveBeenCalledExactlyOnceWith("group:level:ot");
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(item("group:org:it"));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("group:org:it");
    expect(onToggleGroup).toHaveBeenCalledTimes(1);
    // An expanded band stays background.
    fireEvent.click(item("group:external"));
    expect(onToggleGroup).toHaveBeenCalledTimes(1);
  });

  test("without the toggle a collapsed band is background", async () => {
    const onSelect = vi.fn();
    renderCanvas({ onSelect, selection: "element:crm" });
    fireEvent.click(item("group:level:ot"));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  });
});

describe("the open button", () => {
  test("shows on the items the app names, never on a ghost, and not without `onOpen`", () => {
    const { unmount } = renderCanvas({ openable: OPENABLE });
    expect(document.querySelector("button.c4v-open")).toBeNull();
    unmount();

    renderCanvas({ openable: OPENABLE, onOpen: vi.fn() });
    expect(openButton("element:crm")).not.toBeNull();
    expect(openButton("group:org:vertrieb")).not.toBeNull();
    expect(openButton("group:org:it")).not.toBeNull();
    // Not named: an actor has no deeper view. A ghost leads nowhere.
    expect(openButton("element:lieferant")).toBeNull();
    expect(openButton("element:alt")).toBeNull();
    expect(openButton("group:level:ot")).toBeNull();
  });

  test("sits at the end of the title row and is always shown on a collapsed group card", () => {
    renderCanvas({ openable: OPENABLE, onOpen: vi.fn(), onToggleGroup: vi.fn() });
    const crm = openButton("element:crm");
    // Its place in the item: the anchor at the end of the title row, in the button's size.
    expect(anchor("element:crm", "open")?.closest("[data-title-row]")).not.toBeNull();
    expect(anchor("element:crm", "open")?.className).toContain("size-6");
    expect(crm?.getAttribute("aria-label")).toBe(t("canvas.open", { name: "CRM" }));
    expect(crm?.className).toContain("size-6");
    expect(crm?.hasAttribute("data-always")).toBe(false);
    expect(openButton("group:org:vertrieb")?.hasAttribute("data-always")).toBe(false);
    expect(openButton("group:org:it")?.hasAttribute("data-always")).toBe(true);
    expect(anchor("group:org:it", "open")?.closest("[data-lane-row]")).not.toBeNull();
    expect(anchor("group:org:vertrieb", "toggle")).not.toBeNull();
  });

  test("shows on hover and on the selected item", () => {
    const { rerender } = renderCanvas({ openable: OPENABLE, onOpen: vi.fn() });
    const crm = () => openButton("element:crm");
    expect(crm()?.hasAttribute("data-shown")).toBe(false);
    fireEvent.mouseEnter(item("element:crm"));
    expect(crm()?.hasAttribute("data-shown")).toBe(true);
    fireEvent.mouseLeave(item("element:crm"));
    expect(crm()?.hasAttribute("data-shown")).toBe(false);
    rerender(
      <ViewCanvas graph={GRAPH} openable={OPENABLE} onOpen={vi.fn()} selection="element:crm" />,
    );
    expect(crm()?.hasAttribute("data-shown")).toBe(true);
    expect(openButton("group:org:vertrieb")?.hasAttribute("data-shown")).toBe(false);
  });

  test("one click opens the item, without selecting it", async () => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    renderCanvas({ openable: OPENABLE, onOpen, onSelect });
    await userEvent.click(openButton("element:crm") as HTMLElement);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("element:crm");
    await userEvent.click(openButton("group:org:it") as HTMLElement);
    expect(onOpen).toHaveBeenLastCalledWith("group:org:it");
    expect(onSelect).not.toHaveBeenCalled();
    // A double click on the card still opens it.
    fireEvent.doubleClick(item("element:crm"));
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  test("is a Tab stop on the canvas's own stop only, and Enter on it opens", async () => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    renderCanvas({ openable: OPENABLE, onOpen, onSelect, selection: "element:crm" });
    expect(openButton("element:crm")?.tabIndex).toBe(0);
    expect(openButton("group:org:vertrieb")?.tabIndex).toBe(-1);
    expect(openButton("group:org:it")?.tabIndex).toBe(-1);
    // Tab order within the item: the card, then its open button.
    item("element:crm").focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(openButton("element:crm"));
    await userEvent.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("element:crm");
    expect(onSelect).not.toHaveBeenCalled();
  });

  test("arrow keys on a button do not move the canvas's focus", async () => {
    renderCanvas({ openable: OPENABLE, onOpen: vi.fn(), selection: "element:crm" });
    const button = openButton("element:crm") as HTMLElement;
    button.focus();
    await userEvent.keyboard("{ArrowRight}{Home}");
    expect(document.activeElement).toBe(button);
  });
});

// An item is a `role="button"`, whose children assistive technology treats as
// presentational (axe: `nested-interactive`), so its buttons are drawn outside it.
describe("the buttons outside their items", () => {
  const ALL = { openable: OPENABLE, onOpen: vi.fn(), onToggleGroup: vi.fn() };

  test("no button lies inside an item; the item keeps a hidden anchor in its place", () => {
    renderCanvas(ALL);
    const buttons = document.querySelectorAll<HTMLButtonElement>("button[data-canvas-action]");
    // Four chevrons, three open buttons (the ghost and the actor have none).
    expect(buttons.length).toBe(7);
    for (const button of buttons) {
      expect(button.parentElement?.closest("[role='button']"), button.title).toBeNull();
      expect(button.closest(".react-flow__node"), button.title).toBeNull();
      expect(button.closest("[data-canvas-actions]"), button.title).not.toBeNull();
    }
    for (const id of ["element:crm", "group:org:it", "group:org:vertrieb"]) {
      const hidden = anchor(id, "open");
      expect(hidden?.getAttribute("aria-hidden"), id).toBe("true");
      expect(hidden?.tabIndex, id).toBe(-1);
      expect(hidden?.className, id).toContain("invisible");
    }
    // The items' own names are unchanged: the buttons' names are not part of them.
    expect(item("group:org:vertrieb").getAttribute("aria-label")).toBe(
      t("canvas.node.label", {
        kind: t("elementKind.department", { ns: "enums" }),
        name: "Vertrieb",
      }),
    );
  });

  test("Tab goes from the item to its open button, then to the chevrons", async () => {
    renderCanvas({ ...ALL, selection: "group:org:vertrieb" });
    item("group:org:vertrieb").focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(openButton("group:org:vertrieb"));
    await userEvent.tab();
    expect(document.activeElement?.classList.contains("c4v-chevron")).toBe(true);
  });

  test("a focused chevron keeps the focus when its group collapses", () => {
    const { rerender } = renderCanvas(ALL);
    const button = chevron("group:org:vertrieb") as HTMLButtonElement;
    button.focus();
    const collapsed: ViewGraph = {
      ...GRAPH,
      nodes: NODES.filter((candidate) => candidate.parent !== "group:org:vertrieb"),
      edges: [],
      groups: GROUPS.map((group) =>
        group.id === "group:org:vertrieb"
          ? {
              ...group,
              collapsed: { counts: [count("system", 2)] },
              layout: { x: 0, y: 0, width: 260, height: 64 },
            }
          : group,
      ),
    };
    rerender(<ViewCanvas graph={collapsed} {...ALL} />);
    expect(chevron("group:org:vertrieb")).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("bundled edges", () => {
  const path = (id: string) =>
    [...document.querySelectorAll<SVGGElement>(".react-flow__edge")]
      .find((candidate) => candidate.dataset.id === id)
      ?.querySelector<SVGPathElement>("path.react-flow__edge-path");

  test("are drawn without direction, with their count as the label", () => {
    renderCanvas();
    const bundle = path("edge:interface:element:crm|group:org:it");
    expect(bundle?.getAttribute("data-bundle")).toBe("14");
    expect(bundle?.getAttribute("marker-start")).toBeNull();
    expect(bundle?.getAttribute("marker-end")).toBeNull();
    expect(bundle?.style.strokeDasharray).toBe("");
    const label = document.querySelector(
      "[data-edge-label='edge:interface:element:crm|group:org:it']",
    );
    expect(label?.textContent).toBe("14");
    // An interface between two cards keeps its head.
    const plain = path("edge:interface:element:lieferant|element:crm");
    expect(plain?.getAttribute("marker-end")).not.toBeNull();
    expect(plain?.getAttribute("data-bundle")).toBeNull();
  });

  test.each(["de", "en"] as const)("name their count and both ends (%s)", (locale) => {
    const local = createI18n(locale as Locale);
    const lt = translator(local);
    const flow = toFlow(GRAPH, lt);
    const label = (id: string) => flow.edges.find((candidate) => candidate.id === id)?.ariaLabel;
    expect(label("edge:interface:element:crm|group:org:it")).toBe(
      lt("canvas.edge.bundle.interface", { count: 14, source: "IT", target: "CRM" }),
    );
    expect(label("edge:interface:element:crm|group:org:it")).toContain(
      locale === "de"
        ? "14 Schnittstellen zwischen IT und CRM"
        : "14 interfaces between IT and CRM",
    );
    expect(label("edge:uses:group:external|group:org:it")).toBe(
      lt("canvas.edge.bundle.other", {
        count: 1,
        kind: lt("views.legend.edge.uses"),
        source: lt("views.landscape.group.external"),
        target: "IT",
      }),
    );
  });
});

describe("toFlow", () => {
  test("marks openable items and groups with a chevron only when asked", () => {
    const plain = toFlow(GRAPH, t);
    expect(plain.nodes.some((flowNode) => "openable" in flowNode.data)).toBe(false);
    expect(plain.nodes.some((flowNode) => "toggles" in flowNode.data)).toBe(false);
    const flow = toFlow(GRAPH, t, { openable: OPENABLE, toggles: true });
    const data = (id: string) =>
      flow.nodes.find((flowNode) => flowNode.id === id)?.data as Record<string, unknown>;
    expect(data("element:crm").openable).toBe(true);
    expect(data("element:alt").openable).toBeUndefined();
    expect(data("group:org:it")).toMatchObject({ openable: true, toggles: true });
    expect(data("group:org:leer").toggles).toBeUndefined();
    // Bands stay out of the keyboard's items, collapsed or not.
    expect(flow.items.map((entry) => entry.id)).not.toContain("group:level:ot");
    expect(flow.items.map((entry) => entry.id)).toContain("group:org:it");
  });
});
