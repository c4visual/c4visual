import { ViewCanvas, type ViewCanvasProps } from "@c4visual/diagram-ui";
import {
  COMPOUND_HEADER_HEIGHT,
  EDGE_LABEL_TEXT_MAX_WIDTH,
  titleBadgeRoom,
  type ViewBadge,
} from "@c4visual/views";
import { fireEvent, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { GRAPH, HANDOVER } from "./canvas-fixture";
import { createI18n, renderWithI18n, translator } from "./i18n";

const i18n = createI18n("de");
const t = translator(i18n);

function renderCanvas(props: Partial<ViewCanvasProps> = {}) {
  return renderWithI18n(<ViewCanvas graph={GRAPH} {...props} />, i18n);
}

function nodeElement(id: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!element) throw new Error(`no node ${id}`);
  return element;
}

function edgeElement(id: string): SVGGElement {
  const element = [...document.querySelectorAll<SVGGElement>(".react-flow__edge")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!element) throw new Error(`no edge ${id}`);
  return element;
}

function edgePath(id: string): SVGPathElement {
  const path = edgeElement(id).querySelector<SVGPathElement>("path.react-flow__edge-path");
  if (!path) throw new Error(`no path for ${id}`);
  return path;
}

describe("node types", () => {
  test("every element kind renders with its node type, unknown kinds as generic", () => {
    renderCanvas();
    const types: Record<string, string> = {
      "element:erp": "system",
      "element:erp.vertrieb": "module",
      "element:kalkulation": "system",
      "element:lieferant": "actor",
      "element:montage": "zone",
      "element:montage.sps": "asset",
      "data:material": "masterData",
      "capability:qualitaet": "capability",
      "process:order-to-cash": "generic",
      "group:level:isa4": "viewGroup",
      "group:org:vertrieb": "viewGroup",
      "group:external": "viewGroup",
    };
    for (const [id, type] of Object.entries(types)) {
      expect(nodeElement(id).classList, id).toContain(`react-flow__node-${type}`);
    }
  });

  test("children are placed relative to their parent", () => {
    renderCanvas();
    // module at (48, 100) inside the system at (24, 40): React Flow positions it absolutely again
    expect(nodeElement("element:erp.vertrieb").style.transform).toBe("translate(48px, 100px)");
    expect(nodeElement("element:erp.vertrieb").style.width).toBe("140px");
  });

  test("cards show name, category and, for Experts, the DSL id in mono on a line of its own", () => {
    renderCanvas();
    const erp = nodeElement("element:erp");
    expect(erp.querySelector("[title='ERP']")?.textContent).toBe("ERP");
    const category = t("systemCategory.erp", { ns: "enums" });
    expect(erp.textContent).toContain(category);
    const id = within(erp).getByText("erp");
    expect(id.className).toContain("font-mono");
    expect(id.className).toContain("truncate");
    expect(id.hasAttribute("data-id-line")).toBe(true);
    // the id's line follows the meta line, which holds only the category now
    const meta = id.previousElementSibling;
    expect(meta?.textContent).toBe(category);
    // a card without an id (Management and Key users) has no id line
    expect(nodeElement("element:kalkulation").querySelector("[data-id-line]")).toBeNull();
    const sps = nodeElement("element:montage.sps");
    expect(sps.textContent).toContain(t("assetKind.plc", { ns: "enums" }));
  });

  test("local elements: dashed local border on local background, plus a text label", () => {
    renderCanvas();
    const card = nodeElement("element:kalkulation").querySelector("[data-kind]");
    expect(card?.className).toContain("border-dashed");
    expect(card?.className).toContain("border-local-border");
    expect(card?.className).toContain("bg-local-bg");
    expect(card?.textContent).toContain(t("canvas.status.local"));
  });

  test("focus element: 1.5px emphasis border; external: external card", () => {
    renderCanvas();
    const erp = nodeElement("element:erp").querySelector("[data-kind]");
    expect(erp?.className).toContain("border-[1.5px]");
    expect(erp?.className).toContain("border-emphasis");
    const actor = nodeElement("element:lieferant").querySelector("[data-kind]");
    expect(actor?.className).toContain("bg-card-external");
    expect(actor?.className).toContain("border-card-external-border");
  });

  test("capability tile shows its coverage as text and as pattern", () => {
    renderCanvas();
    const tile = nodeElement("capability:qualitaet").querySelector("[data-kind]");
    expect(tile?.getAttribute("data-coverage")).toBe("gap");
    expect(tile?.textContent).toContain(t("views.heatmap.tile.gap"));
    expect(tile?.className).toContain("c4v-hatch-info");
    expect(tile?.className).toContain("border-dashed");
  });

  test("groups are lanes with their label; shop floor and external have their own background", () => {
    renderCanvas();
    expect(nodeElement("group:level:isa4").textContent).toContain(
      t("views.landscape.group.level.isa4"),
    );
    const lane = (id: string) => nodeElement(id).querySelector("[data-group-kind]")?.className;
    expect(lane("group:level:isa4")).toContain("bg-lane");
    expect(lane("group:level:ot")).toContain("bg-lane-ot");
    expect(lane("group:external")).toContain("bg-lane-external");
    expect(nodeElement("group:level:isa4").style.zIndex).toBe("-1");
  });

  test("a full finding tooltip is literal text and describes the existing keyboard target", () => {
    const message = "SPS: Daten fehlen <script>literal</script>";
    const graph = {
      ...GRAPH,
      badges: GRAPH.badges.map((badge) =>
        badge.target === "element:montage.sps" && badge.kind === "finding"
          ? { ...badge, title: message }
          : badge,
      ),
    };
    renderCanvas({ graph });
    const badge = nodeElement("element:montage.sps").querySelector("[data-badge='finding']");
    expect(badge?.getAttribute("title")).toBe(message);
    expect(badge?.classList.contains("pointer-events-auto")).toBe(true);
    expect(badge?.classList.contains("nodrag")).toBe(true);
    expect(badge?.classList.contains("nopan")).toBe(true);
    const untitled = nodeElement("group:org:vertrieb").querySelector("[data-badge='findings']");
    expect(untitled?.classList.contains("pointer-events-auto")).toBe(false);
    expect(badge?.textContent).toContain("C4V-OT-001");
    expect(badge?.querySelector("script")).toBeNull();
    expect(nodeElement("element:montage.sps").getAttribute("aria-description")).toBe(message);
  });

  test("clicking a titled edge badge still selects its own edge through the portal", () => {
    const select = vi.fn();
    const message = "Exact handover finding";
    const graph = {
      ...GRAPH,
      badges: GRAPH.badges.map((badge) =>
        badge.target === HANDOVER && badge.kind === "finding"
          ? { ...badge, title: message }
          : badge,
      ),
    };
    renderCanvas({ graph, onSelect: select });
    fireEvent.click(screen.getByTitle(message));
    expect(select).toHaveBeenLastCalledWith(HANDOVER);
  });

  test("severity badges: icon, hidden severity word and the badge label", () => {
    renderCanvas();
    const badge = nodeElement("element:montage.sps").querySelector("[data-badge='finding']");
    expect(badge?.getAttribute("data-severity")).toBe("warning");
    expect(badge?.querySelector("[data-severity-icon='warning']")).toBeTruthy();
    expect(badge?.textContent).toBe(
      `${t("diagnostics.severity.warning")}: ${t("views.badge.finding", { code: "C4V-OT-001", count: 1 })}`,
    );
    const card = nodeElement("element:montage.sps").querySelector("[data-kind]");
    expect(card?.className).toContain("border-warning-line");
    const group = nodeElement("group:org:vertrieb").querySelector("[data-badge='findings']");
    expect(group?.getAttribute("data-severity")).toBe("info");
    const collapsed = nodeElement("element:montage").querySelector("[data-badge='collapsed']");
    expect(collapsed?.textContent).toBe(t("views.badge.collapsed.asset", { count: 3 }));
  });
});

describe("edge types", () => {
  test("every edge kind renders with its edge type, unknown kinds as generic", () => {
    renderCanvas();
    for (const edge of GRAPH.edges) {
      const type = edge.kind === ("futureKind" as string) ? "generic" : edge.kind;
      expect(edgeElement(edge.id).classList, edge.id).toContain(`react-flow__edge-${type}`);
    }
  });

  test("edges follow the layout's route", () => {
    renderCanvas();
    expect(edgePath("edge:interface:edi").getAttribute("d")).toBe(
      "M 174 40 L 174 20 L 824 20 L 824 40",
    );
  });

  test("1.5px connector lines; dashes only for manual (blue) and risk (orange)", () => {
    renderCanvas();
    const look = (id: string) => {
      const path = edgePath(id);
      return {
        tone: path.dataset.tone,
        stroke: path.style.stroke,
        width: path.style.strokeWidth,
        dash: path.style.strokeDasharray,
      };
    };
    expect(look("edge:interface:edi")).toEqual({
      tone: "connector",
      stroke: "var(--c4v-connector)",
      width: "1.5",
      dash: "",
    });
    expect(look("edge:interface:preise")).toMatchObject({
      tone: "info",
      stroke: "var(--c4v-info-line)",
      dash: "6 6",
    });
    expect(look(HANDOVER)).toMatchObject({
      tone: "warning",
      stroke: "var(--c4v-warning-line)",
      dash: "6 6",
    });
    for (const edge of GRAPH.edges) {
      const { dash, tone } = look(edge.id);
      expect(dash === "6 6", edge.id).toBe(tone === "info" || tone === "warning");
    }
  });

  test("arrowheads only for real flows", () => {
    renderCanvas();
    const heads = (id: string) => {
      const path = edgePath(id);
      return [path.hasAttribute("marker-start"), path.hasAttribute("marker-end")];
    };
    expect(heads("edge:interface:preise")).toEqual([false, true]);
    expect(heads("edge:interface:edi")).toEqual([true, true]); // bidirectional
    expect(heads(HANDOVER)).toEqual([false, true]);
    expect(heads("edge:consumes:data:material|element:kalkulation")).toEqual([false, true]);
    // the leading system is where the data comes from (data edges point from data to system)
    expect(heads("edge:leading:data:material|element:erp")).toEqual([true, false]);
    for (const relation of [
      "edge:uses:group:org:vertrieb|element:erp",
      "edge:process:process:order-to-cash|element:erp.vertrieb",
      "edge:maintains:group:org:vertrieb|data:material",
    ]) {
      expect(heads(relation), relation).toEqual([false, false]);
    }
  });

  test("labels, journey step numbers and badges at the label position", () => {
    renderCanvas();
    const label = document.querySelector<HTMLElement>("[data-edge-label='edge:interface:preise']");
    expect(label?.textContent).toBe("Preise");
    expect(label?.style.transform).toBe("translate(-50%, -50%) translate(360px, 60px)");
    const handover = document.querySelector<HTMLElement>(`[data-edge-label='${HANDOVER}']`);
    const steps = [...(handover?.querySelectorAll("[data-step]") ?? [])].map((s) => s.textContent);
    expect(steps).toEqual(["1", "2"]);
    expect(handover?.querySelector("[data-badge='finding']")).toBeTruthy();
    const aggregated = document.querySelector("[data-edge-label='edge:interface:edi']");
    expect(aggregated?.textContent).toBe(t("views.landscape.edge.interfaces", { count: 2 }));
  });

  test("a label row fits into the box the layout reserved; only the text may shrink and wrap", () => {
    renderCanvas();
    // with a box: exactly its size, the row centred in it
    const row = document.querySelector<HTMLElement>("[data-edge-label='edge:interface:preise']");
    expect(row?.style.width).toBe("40px");
    expect(row?.style.height).toBe("16px");
    expect(row?.className).toContain("justify-center");
    // a one-line box: the text stays on one line and truncates rather than leave the box
    const text = row?.firstElementChild as HTMLElement | null | undefined;
    expect(text?.className).toContain("min-w-0");
    expect(text?.className).toContain("truncate");
    expect(text?.className).not.toContain("line-clamp-2");
    expect(text?.style.maxWidth).toBe(`${EDGE_LABEL_TEXT_MAX_WIDTH}px`);
    // without a box (graph not laid out): its natural size at the route's midpoint
    const handover = document.querySelector<HTMLElement>(`[data-edge-label='${HANDOVER}']`);
    expect(handover?.style.width).toBe("");
    // step chips and badges never shrink
    for (const chip of handover?.querySelectorAll("[data-step]") ?? []) {
      expect(chip.className).toContain("shrink-0");
    }
    expect(handover?.querySelector("[data-badge]")?.parentElement?.className).toContain("shrink-0");
  });

  test("in a box two lines high the text wraps to two lines at most", () => {
    const edges = GRAPH.edges.map((candidate) =>
      candidate.id === "edge:interface:preise" && candidate.layout?.label
        ? {
            ...candidate,
            layout: { ...candidate.layout, label: { ...candidate.layout.label, height: 34 } },
          }
        : candidate,
    );
    renderCanvas({ graph: { ...GRAPH, edges } });
    const row = document.querySelector<HTMLElement>("[data-edge-label='edge:interface:preise']");
    expect(row?.style.height).toBe("34px");
    // as wide as @c4visual/views `edgeLabelSize` lets it; a long word breaks, more than two
    // lines end in an ellipsis
    const text = row?.firstElementChild as HTMLElement | null | undefined;
    expect(text?.className).toContain("line-clamp-2");
    expect(text?.className).toContain("break-words");
    expect(text?.className).not.toContain("truncate");
    expect(text?.style.maxWidth).toBe(`${EDGE_LABEL_TEXT_MAX_WIDTH}px`);
  });

  test("a label on demand (Management) shows on hover or selection only, at the midpoint", () => {
    const PRICES = "edge:interface:preise";
    const graph = {
      ...GRAPH,
      edges: GRAPH.edges.map((edge) =>
        edge.id === PRICES
          ? {
              ...edge,
              labelOnDemand: true as const,
              layout: { points: edge.layout?.points ?? [] },
            }
          : edge,
      ),
    };
    const row = () => document.querySelector<HTMLElement>(`[data-edge-label='${PRICES}']`);
    const { rerender } = renderWithI18n(<ViewCanvas graph={graph} />, i18n);
    expect(row()).toBeNull();
    // the accessible name keeps the name
    expect(edgeElement(PRICES).getAttribute("aria-label")).toContain("Preise");
    const hoverTarget = edgeElement(PRICES);
    fireEvent.mouseEnter(hoverTarget);
    expect(row()?.textContent).toBe("Preise");
    expect(row()?.dataset.onDemand).toBe("true");
    // no room was reserved: the route's midpoint, natural size
    expect(row()?.style.transform).toBe("translate(-50%, -50%) translate(362px, 68px)");
    expect(row()?.style.width).toBe("");
    fireEvent.mouseLeave(hoverTarget);
    expect(row()).toBeNull();
    rerender(<ViewCanvas graph={graph} selection={PRICES} />);
    expect(row()?.textContent).toBe("Preise");
    // other labels stay as they are
    expect(document.querySelector("[data-edge-label='edge:interface:edi']")).toBeTruthy();
  });
});

describe("compound cards", () => {
  test("draw icon, title, meta line and the Expert id as a header of compoundHeaderHeight", () => {
    renderCanvas();
    // the ERP shows its Expert id (16px higher), Montage has none
    const heights = {
      "element:erp": COMPOUND_HEADER_HEIGHT + 16,
      "element:montage": COMPOUND_HEADER_HEIGHT,
    };
    for (const [id, height] of Object.entries(heights)) {
      const header = nodeElement(id).querySelector<HTMLElement>("[data-compound-header]");
      expect(header?.style.height, id).toBe(`${height}px`);
      expect(header?.className, id).toContain("overflow-hidden");
      expect(header?.querySelector("[data-kind-icon]"), id).toBeTruthy();
      expect(header?.textContent, id).toContain(id === "element:erp" ? "ERP" : "Montage");
    }
    // cards without children have no header block
    expect(nodeElement("element:kalkulation").querySelector("[data-compound-header]")).toBeNull();
  });
});

describe("badges beside the title", () => {
  const finding = (target: string, code: `C4V-${string}`): ViewBadge => ({
    id: `badge:${target}:${code}`,
    kind: "finding",
    target,
    label: { key: "views.badge.finding", params: { code, count: 1 } },
    count: 1,
    code,
    severity: "warning",
  });
  // a badged module (40px) and system without children (56px) besides the fixture's badged asset
  // (44px) and zone with children
  const badges = [
    ...GRAPH.badges,
    finding("element:erp.vertrieb", "C4V-PR-003"),
    finding("element:kalkulation", "C4V-SYS-001"),
  ];
  const titleRow = (id: string) => {
    const row = nodeElement(id).querySelector<HTMLElement>("[data-title-row]");
    if (!row) throw new Error(`no title row in ${id}`);
    return row;
  };

  test("low cards and compound headers keep the badges' width free at the end of the title row", () => {
    renderCanvas({ graph: { ...GRAPH, badges } });
    const own = (id: string) => badges.filter((badge) => badge.target === id);
    const cases = [
      ["element:erp.vertrieb", "module", false],
      ["element:montage.sps", "asset", false],
      ["element:montage", "zone", true],
    ] as const;
    for (const [id, kind, compound] of cases) {
      // as the canvas shows the badges in its language (the montage zone: "3 Anlagen")
      const room = titleBadgeRoom(kind, own(id), compound, (label) =>
        "text" in label ? label.text : t(label.key, label.params),
      );
      expect(room, id).toBeGreaterThan(0);
      expect(titleRow(id).style.paddingRight, id).toBe(`${room}px`);
      // the title truncates inside the row, before the badges
      expect(titleRow(id).querySelector("[title]")?.className, id).toContain("truncate");
    }
    // a 56px system keeps its title below the badges; a card without badges needs no room
    expect(titleRow("element:kalkulation").style.paddingRight).toBe("");
    expect(titleRow("data:material").style.paddingRight).toBe("");
  });

  test.each(["de", "en"] as const)(
    "a count badge's room is its %s text, as the layout sized it with labelText",
    (locale) => {
      const local = createI18n(locale);
      const tl = translator(local);
      const count: ViewBadge = {
        id: "badge:element:erp.vertrieb:findings",
        kind: "findings",
        target: "element:erp.vertrieb",
        label: { key: "views.badge.findings", params: { count: 3 } },
        count: 3,
        codes: ["C4V-PR-003"],
        severity: "warning",
      };
      renderWithI18n(<ViewCanvas graph={{ ...GRAPH, badges: [...GRAPH.badges, count] }} />, local);
      const resolve = (label: ViewBadge["label"]) =>
        "text" in label ? label.text : tl(label.key, label.params);
      const room = titleBadgeRoom("module", [count], false, resolve);
      expect(room).toBeLessThan(titleBadgeRoom("module", [count], false));
      expect(titleRow("element:erp.vertrieb").style.paddingRight).toBe(`${room}px`);
    },
  );
});

describe("accessibility", () => {
  test("nodes, groups and edges are labelled from element names", () => {
    renderCanvas();
    const system = t("elementKind.system", { ns: "enums" });
    expect(nodeElement("element:erp").getAttribute("aria-label")).toBe(
      t("canvas.node.label", { kind: system, name: "ERP" }),
    );
    expect(nodeElement("element:kalkulation").getAttribute("aria-label")).toBe(
      `${t("canvas.node.label", { kind: system, name: "Kalkulation.xlsx" })}, ${t("views.legend.status.local")}`,
    );
    expect(nodeElement("element:montage.sps").getAttribute("aria-label")).toContain(
      t("diagnostics.severity.warning"),
    );
    expect(nodeElement("group:org:vertrieb").getAttribute("aria-label")).toBe(
      t("canvas.node.label", {
        kind: t("elementKind.department", { ns: "enums" }),
        name: "Vertrieb",
      }),
    );
    expect(nodeElement("element:erp").getAttribute("aria-roledescription")).toBe(
      t("canvas.a11y.node"),
    );
    expect(edgeElement("edge:interface:preise").getAttribute("aria-label")).toBe(
      [
        t("canvas.edge.label", {
          kind: t("views.legend.edge.interface"),
          source: "ERP",
          target: "Kalkulation.xlsx",
        }),
        "Preise",
        t("views.legend.status.manual"),
      ].join(", "),
    );
    expect(edgeElement(HANDOVER).getAttribute("aria-label")).toContain(
      t("canvas.edge.steps", { steps: "1, 2" }),
    );
    expect(screen.getByRole("application").getAttribute("aria-label")).toBe(t("canvas.a11y.label"));
  });

  test("bands without an org unit are background, not keyboard stops", () => {
    renderCanvas();
    expect(nodeElement("group:level:isa4").hasAttribute("tabindex")).toBe(false);
    expect(nodeElement("group:org:vertrieb").getAttribute("role")).toBe("button");
  });

  test("legend lists the graph's entries with a sample and their label", () => {
    renderCanvas();
    const legend = screen.getByRole("region", { name: t("canvas.legend.title") });
    const items = within(legend).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(
      GRAPH.legend.map(
        (entry) =>
          `${entry.facet === "step" ? "1" : ""}${t(`views.legend.${entry.facet}.${entry.value}`)}`,
      ),
    );
    const sample = (key: string) =>
      legend.querySelector(`[data-legend='${key}']`)?.firstElementChild ?? null;
    expect(sample("edge:handover")?.getAttribute("data-swatch-tone")).toBe("warning");
    expect(sample("edge:interface")?.getAttribute("data-swatch-tone")).toBe("connector");
    expect(sample("status:manual")?.getAttribute("data-swatch-tone")).toBe("info");
    expect(sample("status:local")?.className).toContain("border-dashed");
    expect(sample("kind:system")?.getAttribute("data-kind-icon")).toBe("system");
    expect(sample("step:number")?.textContent).toBe("1");
    expect(sample("step:number")?.className).toContain("rounded-full");
    expect(sample("severity:warning")?.querySelector("[data-severity-icon]")).toBeTruthy();
  });

  test("minimap and zoom controls with translated labels; all three can be hidden", () => {
    const { container, rerender } = renderCanvas();
    expect(container.querySelector(".react-flow__minimap title")?.textContent).toBe(
      t("canvas.minimap"),
    );
    expect(screen.getByRole("button", { name: t("canvas.controls.zoomIn") })).toBeTruthy();
    expect(container.querySelector(".react-flow__controls")?.getAttribute("aria-label")).toBe(
      t("canvas.controls.label"),
    );
    rerender(<ViewCanvas graph={GRAPH} legend={false} minimap={false} controls={false} />);
    expect(container.querySelector(".react-flow__minimap")).toBeNull();
    expect(container.querySelector(".react-flow__controls")).toBeNull();
    expect(screen.queryByRole("region", { name: t("canvas.legend.title") })).toBeNull();
  });

  test("English labels when the language is English", () => {
    const en = createI18n("en");
    renderWithI18n(<ViewCanvas graph={GRAPH} />, en);
    expect(screen.getByRole("region", { name: "Legend" })).toBeTruthy();
    expect(nodeElement("element:kalkulation").textContent).toContain("local");
  });
});

/** The canvas with selection state, as an app would use it. */
function Controlled({
  onSelect,
  onOpen,
}: {
  readonly onSelect: (id: string | null) => void;
  readonly onOpen: (id: string) => void;
}): ReactNode {
  const [selection, setSelection] = useState<string | null>(null);
  return (
    <ViewCanvas
      graph={GRAPH}
      selection={selection}
      onSelect={(id) => {
        onSelect(id);
        setSelection(id);
      }}
      onOpen={onOpen}
    />
  );
}

describe("selection and keyboard", () => {
  test("Tab reaches one item; arrow keys move the focus; Enter selects, opens; Escape clears", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    renderWithI18n(<Controlled onSelect={onSelect} onOpen={onOpen} />, i18n);

    const stops = [...document.querySelectorAll(".react-flow__node")].filter(
      (element) => element.getAttribute("tabindex") === "0",
    );
    expect(stops).toHaveLength(1);

    // The legend's show/hide button comes first, then the diagram.
    await user.tab();
    expect(document.activeElement?.hasAttribute("data-legend-toggle")).toBe(true);
    await user.tab();
    // the first item in reading order (top to bottom, left to right)
    expect(document.activeElement).toBe(nodeElement("element:kalkulation"));
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(nodeElement("element:erp"));
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(nodeElement("element:erp.vertrieb"));
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(nodeElement("element:erp"));

    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenLastCalledWith("element:erp");
    expect(nodeElement("element:erp").getAttribute("aria-pressed")).toBe("true");
    expect(nodeElement("element:erp").querySelector("[data-kind]")?.className).toContain(
      "ring-accent",
    );
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledWith("element:erp");

    await user.keyboard("{Escape}");
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expect(nodeElement("element:erp").getAttribute("aria-pressed")).toBe("false");

    await user.keyboard("{End}");
    expect(document.activeElement).toBe(nodeElement("process:order-to-cash"));
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(nodeElement("element:kalkulation"));
    await user.keyboard(" ");
    expect(onSelect).toHaveBeenLastCalledWith("element:kalkulation");
  });

  test("click selects nodes, groups and edges; background clears; double click opens", () => {
    // fireEvent: user-event's pointer events carry no `view`, which d3-zoom's drag guard needs
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    renderWithI18n(<Controlled onSelect={onSelect} onOpen={onOpen} />, i18n);

    fireEvent.click(nodeElement("data:material"));
    expect(onSelect).toHaveBeenLastCalledWith("data:material");
    fireEvent.click(nodeElement("group:org:vertrieb"));
    expect(onSelect).toHaveBeenLastCalledWith("group:org:vertrieb");
    fireEvent.click(edgeElement("edge:interface:preise"));
    expect(onSelect).toHaveBeenLastCalledWith("edge:interface:preise");
    expect(edgePath("edge:interface:preise").style.stroke).toBe("var(--c4v-accent)");
    fireEvent.click(nodeElement("group:level:isa4"));
    expect(onSelect).toHaveBeenLastCalledWith(null);

    fireEvent.doubleClick(nodeElement("element:erp"));
    expect(onOpen).toHaveBeenCalledWith("element:erp");
    fireEvent.doubleClick(nodeElement("group:level:ot"));
    expect(onOpen).toHaveBeenCalledTimes(1);

    fireEvent.click(nodeElement("element:erp"));
    expect(onSelect).toHaveBeenLastCalledWith("element:erp");
    fireEvent.click(document.querySelector(".react-flow__pane") as Element);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  test("a selection set by the caller shows on the node and becomes the Tab stop", () => {
    renderCanvas({ selection: "element:lieferant" });
    const node = nodeElement("element:lieferant");
    expect(node.getAttribute("aria-pressed")).toBe("true");
    expect(node.getAttribute("tabindex")).toBe("0");
  });
});

describe("a layout that could not keep every header clear", () => {
  test("is logged once per graph as a console warning; a clear layout logs nothing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { rerender } = renderCanvas();
      expect(warn).not.toHaveBeenCalled();
      const uncleared = {
        ...GRAPH,
        layout: { width: 940, height: 600, uncleared: ["element:montage"] },
      };
      rerender(<ViewCanvas graph={uncleared} />);
      rerender(<ViewCanvas graph={uncleared} />);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain("element:montage");
    } finally {
      warn.mockRestore();
    }
  });
});
