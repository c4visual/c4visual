import { toFlow, ViewCanvas } from "@c4visual/diagram-ui";
import type { ViewGraph } from "@c4visual/views";
import { fireEvent } from "@testing-library/react";
import { expect, test, vi } from "vitest";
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

test("a keyboard-focused line shows a focus halo and its on-demand label; blur takes both away", () => {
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
  const label = () => document.querySelector('[data-edge-label="edge:ab"]');
  if (!start || !edge()) throw new Error("real diagram did not render");
  start.focus();
  expect(halo()).toBeNull();
  expect(label()).toBeNull();
  fireEvent.keyDown(start, { key: "End" });
  expect(document.activeElement).toBe(edge());
  // The halo in the focus colour, wider than the line; the line itself keeps its look.
  expect(halo()?.getAttribute("style")).toContain("var(--c4v-accent-line)");
  expect(label()?.textContent).toBe("Aufträge");
  // Back to a card: the line shows nothing of the focus.
  fireEvent.keyDown(edge() as SVGElement, { key: "Home" });
  expect(document.activeElement).toBe(start);
  expect(halo()).toBeNull();
  expect(label()).toBeNull();
});
