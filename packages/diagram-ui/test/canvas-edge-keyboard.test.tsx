import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toFlow, ViewCanvas } from "@c4visual/diagram-ui";
import type { ViewGraph } from "@c4visual/views";
import { fireEvent } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { EDGE_FOCUS_RING } from "../src/canvas/edges";
import { createI18n, renderWithI18n, translator } from "./i18n";

const graph: ViewGraph = {
  type: "landscape",
  nodes: [
    {
      id: "element:a",
      element: "element:a",
      kind: "system",
      label: "A",
      status: [],
      details: {},
      layout: { x: 0, y: 0, width: 100, height: 50 },
    },
    {
      id: "element:b",
      element: "element:b",
      kind: "system",
      label: "B",
      status: [],
      details: {},
      layout: { x: 400, y: 0, width: 100, height: 50 },
    },
  ],
  groups: [],
  badges: [],
  legend: [],
  layout: { width: 500, height: 120 },
  edges: [
    {
      id: "edge:ab",
      kind: "interface",
      source: "element:a",
      target: "element:b",
      elements: ["interface:ab"],
      status: [],
      details: {},
      bidirectional: false,
      layout: {
        points: [
          { x: 50, y: 50 },
          { x: 50, y: 100 },
          { x: 450, y: 100 },
          { x: 450, y: 50 },
        ],
      },
    },
  ],
};

test("opt-in edges join the existing reading order at their actual route midpoint", () => {
  const t = translator(createI18n("en"));
  expect(toFlow(graph, t).items.map((item) => item.id)).toEqual(["element:a", "element:b"]);
  const flow = toFlow(graph, t, { edgesFocusable: true });
  expect(flow.items).toEqual([
    { id: "element:a", anchor: { x: 50, y: 25 } },
    { id: "element:b", anchor: { x: 450, y: 25 } },
    { id: "edge:ab", anchor: { x: 250, y: 100 } },
  ]);
  expect(flow.edges[0]).toMatchObject({ focusable: true, ariaRole: "button" });
});

test("End reaches the actual SVG edge; Enter/Space select, Escape clears, without drill-down", () => {
  const select = vi.fn();
  const open = vi.fn();
  renderWithI18n(
    <ViewCanvas graph={graph} edgesFocusable onSelect={select} onOpen={open} selection="edge:ab" />,
    createI18n("en"),
  );
  const start = document.querySelector<HTMLElement>('.react-flow__node[data-id="element:a"]');
  const edge = document.querySelector<SVGElement>('.react-flow__edge[data-id="edge:ab"]');
  expect(start).not.toBeNull();
  expect(edge).not.toBeNull();
  if (!start || !edge) throw new Error("real diagram did not render");
  start.focus();
  fireEvent.keyDown(start, { key: "End" });
  expect(document.activeElement).toBe(edge);
  expect(edge.getAttribute("tabindex")).toBe("0");
  fireEvent.keyDown(edge, { key: "Enter" });
  expect(select).toHaveBeenLastCalledWith("edge:ab");
  fireEvent.keyDown(edge, { key: " " });
  expect(select).toHaveBeenLastCalledWith("edge:ab");
  expect(open).not.toHaveBeenCalled();
  fireEvent.doubleClick(edge);
  expect(open).not.toHaveBeenCalled();
  fireEvent.keyDown(edge, { key: "Escape" });
  expect(select).toHaveBeenLastCalledWith(null);
});

test("a keyboard-focused line shows a focus ring and its on-demand label; blur takes both away", () => {
  const onDemand: ViewGraph = {
    ...graph,
    edges: graph.edges.map((edge) => ({
      ...edge,
      label: { text: "Aufträge" },
      labelOnDemand: true,
    })),
  };
  renderWithI18n(<ViewCanvas graph={onDemand} edgesFocusable selection={null} />, createI18n("en"));
  const start = document.querySelector<HTMLElement>('.react-flow__node[data-id="element:a"]');
  const edge = () => document.querySelector<SVGElement>('.react-flow__edge[data-id="edge:ab"]');
  const halo = () => edge()?.querySelector("[data-edge-focus]") ?? null;
  const ring = () => halo()?.querySelector<SVGPathElement>("[data-focus-ring]") ?? null;
  const gap = () => halo()?.querySelector<SVGPathElement>("[data-focus-gap]") ?? null;
  const label = () => document.querySelector('[data-edge-label="edge:ab"]');
  if (!start || !edge()) throw new Error("real diagram did not render");
  start.focus();
  expect(halo()).toBeNull();
  expect(label()).toBeNull();
  fireEvent.keyDown(start, { key: "End" });
  expect(document.activeElement).toBe(edge());
  // A solid ring in the focus colour, 2px bands beside a surface gap; the line keeps its look.
  expect(ring()?.style.stroke).toBe("var(--c4v-accent)");
  expect(ring()?.style.strokeOpacity).toBe("");
  expect(gap()?.style.stroke).toBe("var(--c4v-surface)");
  expect(EDGE_FOCUS_RING.width - EDGE_FOCUS_RING.gapWidth).toBeGreaterThanOrEqual(4);
  // The gap leaves 2px on each side of the line (1.5px, 2px when selected).
  expect(EDGE_FOCUS_RING.gapWidth).toBeGreaterThanOrEqual(2 + 2 * 2);
  expect(label()?.textContent).toBe("Aufträge");
  // Back to a card: the line shows nothing of the focus.
  fireEvent.keyDown(edge() as SVGElement, { key: "Home" });
  expect(document.activeElement).toBe(start);
  expect(halo()).toBeNull();
  expect(label()).toBeNull();
});

// A path, not a URL: jsdom replaces the global URL class.
const tokensCss = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/theme/tokens.css"),
  "utf8",
).replace(/\r\n/g, "\n");

/** The `--c4v-*` declarations of the block that opens with `selector {`. */
function tokensOf(selector: string): Map<string, string> {
  const start = tokensCss.indexOf(`\n${selector} {\n`);
  expect(start, selector).toBeGreaterThan(-1);
  const block = tokensCss.slice(start, tokensCss.indexOf("\n}\n", start));
  return new Map(
    [...block.matchAll(/^\s*--c4v-([a-z0-9-]+):\s*([^;]+);/gm)].map(([, name, value]) => [
      name ?? "",
      (value ?? "").trim(),
    ]),
  );
}

function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test.each([
  ["light", ":root"],
  ["dark", ".dark"],
])(
  "%s: the focus ring has 3:1 against its gap and every background a line crosses",
  (_, selector) => {
    const tokens = tokensOf(selector);
    const value = (name: string) => {
      const hex = tokens.get(name);
      expect(hex, name).toMatch(/^#[0-9a-f]{6}$/i);
      return hex ?? "";
    };
    const ring = value(EDGE_FOCUS_RING.ring);
    for (const background of [EDGE_FOCUS_RING.gap, "surface", "surface-subtle", "page", "lane"]) {
      expect(contrast(ring, value(background)), background).toBeGreaterThanOrEqual(3);
    }
  },
);
