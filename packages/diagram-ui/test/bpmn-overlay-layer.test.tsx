// The overlay and marker layer on a fake bpmn-js instance: the same hook serves BpmnView's
// NavigatedViewer and the Modeler, and it follows the diagram when commands change it.
import type { BpmnTaskInfoMap } from "@c4visual/diagram-ui";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  type BpmnImportedDiagram,
  type BpmnOverlayLayerOptions,
  useBpmnOverlayLayer,
} from "../src/bpmn/overlay-layer";
import { BPMN_MARKER, BPMN_OVERLAY_TYPE } from "../src/bpmn/viewer-options";
import type { OverlaysFilter, ViewerElement } from "../src/bpmn/viewer-services";
import { createI18n, renderWithI18n, translator } from "./i18n";

/** The bpmn-moddle types a fake element is an instance of. */
const TYPES = {
  task: ["bpmn:BaseElement", "bpmn:FlowElement", "bpmn:FlowNode", "bpmn:Activity", "bpmn:Task"],
  event: ["bpmn:BaseElement", "bpmn:FlowElement", "bpmn:FlowNode", "bpmn:Event"],
  lane: ["bpmn:BaseElement", "bpmn:Lane"],
  flow: ["bpmn:BaseElement", "bpmn:FlowElement", "bpmn:SequenceFlow"],
} as const;

type Kind = keyof typeof TYPES;

/** The plane every fake element is drawn on. */
const PLANE = { id: "Process_1" };

function element(
  kind: Kind,
  id: string,
  box: { x: number; y: number; width: number; height: number },
  name?: string,
): ViewerElement {
  const types: readonly string[] = TYPES[kind];
  return {
    id,
    type: types[types.length - 1] ?? "",
    ...box,
    ...(kind === "flow" ? { waypoints: [] } : {}),
    // Drawn on a plane: only a plane's root has no parent.
    parent: PLANE,
    businessObject: { name, $instanceOf: (type: string) => types.includes(type) },
  };
}

/** The containers the fake overlays service renders into, removed after each test. */
const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) root.remove();
});

interface FakeOverlay {
  readonly element: string;
  readonly type: string;
  readonly html: HTMLElement;
}

/**
 * A bpmn-js instance with the four services the layer uses. The registry is a map the test
 * edits; like diagram-js, removing an element drops its overlays and markers, and an overlay
 * filter naming an unknown element matches every overlay of the type. After `destroy` every
 * service call throws.
 */
function fakeInstance(initial: readonly ViewerElement[]) {
  const elements = new Map(initial.map((item) => [item.id, item]));
  const markers = new Map<string, Set<string>>();
  let overlays: FakeOverlay[] = [];
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const root = document.createElement("div");
  document.body.append(root);
  roots.push(root);
  let alive = true;
  const live = () => {
    if (!alive) throw new Error("service used after destroy");
  };
  // As in diagram-js, a filter whose element is not in the registry matches by type alone.
  const matches = (overlay: FakeOverlay, filter: OverlaysFilter) =>
    overlay.type === filter.type &&
    (filter.element === undefined ||
      !elements.has(filter.element) ||
      overlay.element === filter.element);

  const services: Record<string, unknown> = {
    elementRegistry: {
      get: (id: string) => elements.get(id),
      filter: (predicate: (item: ViewerElement) => boolean) =>
        [...elements.values()].filter(predicate),
    },
    canvas: {
      addMarker(id: string, marker: string) {
        live();
        markers.set(id, new Set([...(markers.get(id) ?? []), marker]));
      },
      removeMarker(id: string, marker: string) {
        live();
        markers.get(id)?.delete(marker);
      },
    },
    overlays: {
      add(id: string, type: string, { html }: { html: HTMLElement }) {
        live();
        if (!elements.has(id)) throw new Error(`invalid element ${id}`);
        overlays.push({ element: id, type, html });
        root.append(html);
        return String(overlays.length);
      },
      get(filter: OverlaysFilter) {
        live();
        return overlays.filter((overlay) => matches(overlay, filter));
      },
      remove(filter: OverlaysFilter) {
        live();
        for (const overlay of overlays) if (matches(overlay, filter)) overlay.html.remove();
        overlays = overlays.filter((overlay) => !matches(overlay, filter));
      },
    },
    eventBus: {
      on(event: string, callback: (event: unknown) => void) {
        listeners.set(event, new Set([...(listeners.get(event) ?? []), callback]));
      },
      off(event: string, callback: (event: unknown) => void) {
        listeners.get(event)?.delete(callback);
      },
    },
  };
  const fire = (event: string, payload: unknown = {}) => {
    for (const callback of [...(listeners.get(event) ?? [])]) callback(payload);
  };

  return {
    instance: {
      get<T>(name: string): T {
        const service = services[name];
        if (service === undefined) throw new Error(`no service ${name}`);
        return service as T;
      },
    },
    /** Puts an element into the registry (a new or replaced shape) or updates it. */
    put(item: ViewerElement) {
      elements.set(item.id, item);
    },
    /** Removes or replaces a shape the way diagram-js does: its overlays and markers go. */
    drop(id: string) {
      elements.delete(id);
      markers.delete(id);
      for (const overlay of overlays) if (overlay.element === id) overlay.html.remove();
      overlays = overlays.filter((overlay) => overlay.element !== id);
    },
    /** A command finished (CommandStack fires this once per command). */
    changed: () => act(() => fire("elements.changed", { elements: [] })),
    fire,
    destroy() {
      fire("diagram.destroy");
      alive = false;
    },
    markers: (id: string) => [...(markers.get(id) ?? [])].sort(),
    overlays: () => overlays.map(({ element: id, type, html }) => ({ id, type, html })),
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

const ELEMENTS = [
  element("lane", "Lane_1", { x: 0, y: 0, width: 600, height: 200 }, "Vertrieb"),
  element("event", "Start", { x: 20, y: 80, width: 36, height: 36 }),
  element("task", "Task_B", { x: 300, y: 60, width: 100, height: 80 }, "Bestellen"),
  element("task", "Task_A", { x: 100, y: 60, width: 120, height: 80 }, "Anfragen"),
  element("flow", "Flow_1", { x: 0, y: 0, width: 0, height: 0 }),
];

const TASKS: BpmnTaskInfoMap = {
  Task_A: {
    systems: [{ label: "CRM" }],
    data: [{ label: "Kundenstamm", access: "read" }],
    mapped: true,
    findings: [{ severity: "warning", label: "Medienbruch", code: "C4V-PR-003" }],
  },
};

type LayerProps = { readonly diagram: BpmnImportedDiagram | null } & BpmnOverlayLayerOptions;

function Layer({ diagram, ...options }: LayerProps) {
  const layer = useBpmnOverlayLayer(diagram, options);
  return (
    <>
      <figure data-testid="legend">{layer.legend}</figure>
      <ol data-testid="order">
        {layer.overlays.map((overlay) => (
          <li key={overlay.id}>{overlay.id}</li>
        ))}
      </ol>
      {layer.portals}
    </>
  );
}

function renderLayer(props: LayerProps) {
  const i18n = createI18n("de");
  const result = renderWithI18n(<Layer {...props} />, i18n);
  return { ...result, t: translator(i18n) };
}

function slotOf(name: string): HTMLElement {
  const slot = screen.getByRole("button", { name }).parentElement;
  if (slot === null) throw new Error(`no slot for ${name}`);
  return slot;
}

describe("useBpmnOverlayLayer on a fake bpmn-js instance", () => {
  test("adds one overlay box per task, its badges, focus button and markers", () => {
    const fake = fakeInstance(ELEMENTS);
    const { t } = renderLayer({
      diagram: { instance: fake.instance },
      tasks: TASKS,
      highlighted: ["Task_B", "Flow_1"],
    });

    expect(fake.overlays().map(({ id, type }) => [id, type])).toEqual([
      ["Task_A", BPMN_OVERLAY_TYPE],
      ["Task_B", BPMN_OVERLAY_TYPE],
    ]);
    // Reading and keyboard order is the DI position, not the registry order.
    expect(screen.getAllByRole("button").map((button) => button.dataset.bpmnId)).toEqual([
      "Task_A",
      "Task_B",
    ]);
    expect(slotOf("Anfragen").style.width).toBe("120px");
    expect(slotOf("Anfragen").textContent).toContain("CRM");
    expect(slotOf("Bestellen").textContent).toContain(t("bpmn.unmapped"));

    expect(fake.markers("Lane_1")).toEqual([BPMN_MARKER.lane]);
    expect(fake.markers("Task_A")).toEqual(
      [BPMN_MARKER.interactive, BPMN_MARKER.finding.warning].sort(),
    );
    expect(fake.markers("Task_B")).toEqual(
      [BPMN_MARKER.highlight, BPMN_MARKER.interactive, BPMN_MARKER.unmapped].sort(),
    );
    expect(fake.markers("Flow_1")).toEqual([BPMN_MARKER.highlight]);
    expect(fake.markers("Start")).toEqual([]);
    expect(screen.getByRole("button", { name: "Bestellen" }).getAttribute("aria-current")).toBe(
      "true",
    );

    const legend = screen.getByTestId("legend");
    expect(
      [...legend.querySelectorAll<HTMLElement>("[data-severity]")].map(
        (chip) => chip.dataset.severity,
      ),
    ).toEqual(["warning"]);
  });

  test("recomputes when a command changes the diagram, without remounting kept overlays", async () => {
    const fake = fakeInstance(ELEMENTS);
    renderLayer({ diagram: { instance: fake.instance }, tasks: TASKS, highlighted: ["Task_A"] });
    const buttonA = screen.getByRole("button", { name: "Anfragen" });

    // A new task, a resized one and a new lane.
    fake.put(element("task", "Task_C", { x: 450, y: 60, width: 100, height: 80 }, "Liefern"));
    fake.put(element("task", "Task_B", { x: 300, y: 60, width: 140, height: 90 }, "Bestellen"));
    fake.put(element("lane", "Lane_2", { x: 0, y: 200, width: 600, height: 200 }));
    await fake.changed();

    expect(screen.getByTestId("order").textContent).toBe("Task_ATask_BTask_C");
    expect(slotOf("Liefern").style.width).toBe("100px");
    expect(fake.markers("Task_C")).toEqual([BPMN_MARKER.interactive, BPMN_MARKER.unmapped].sort());
    expect(slotOf("Bestellen").style.width).toBe("140px");
    expect(slotOf("Bestellen").style.height).toBe("90px");
    expect(fake.overlays().filter(({ id }) => id === "Task_B")).toHaveLength(1);
    expect(fake.markers("Lane_2")).toEqual([BPMN_MARKER.lane]);
    expect(screen.getByRole("button", { name: "Anfragen" })).toBe(buttonA);

    // Replace (the replace menu keeps the id): bpmn-js drops overlay and markers of the old shape.
    fake.drop("Task_A");
    fake.put(element("task", "Task_A", { x: 100, y: 60, width: 120, height: 80 }, "Anfragen"));
    // Removed.
    fake.drop("Task_C");
    await fake.changed();

    expect(screen.getByTestId("order").textContent).toBe("Task_ATask_B");
    expect(screen.queryByRole("button", { name: "Liefern" })).toBeNull();
    expect(fake.overlays().map(({ id }) => id)).toEqual(["Task_B", "Task_A"]);
    expect(slotOf("Anfragen").isConnected).toBe(true);
    expect(fake.markers("Task_A")).toEqual(
      [BPMN_MARKER.highlight, BPMN_MARKER.interactive, BPMN_MARKER.finding.warning].sort(),
    );
  });

  test("reports hover and click from the event bus for tasks only, focus and Enter too", () => {
    const fake = fakeInstance(ELEMENTS);
    const onTaskHover = vi.fn();
    const onTaskSelect = vi.fn();
    renderLayer({
      diagram: { instance: fake.instance },
      tasks: TASKS,
      highlighted: [],
      onTaskHover,
      onTaskSelect,
    });
    const task = ELEMENTS.find(({ id }) => id === "Task_B");
    const lane = ELEMENTS.find(({ id }) => id === "Lane_1");

    act(() => fake.fire("element.hover", { element: task }));
    act(() => fake.fire("element.click", { element: task }));
    act(() => fake.fire("element.out", { element: task }));
    act(() => fake.fire("element.hover", { element: lane }));
    act(() => fake.fire("element.click", { element: lane }));
    expect(onTaskHover.mock.calls).toEqual([["Task_B"], [null]]);
    expect(onTaskSelect.mock.calls).toEqual([["Task_B"]]);

    const button = screen.getByRole("button", { name: "Anfragen" });
    fireEvent.focus(button);
    fireEvent.click(button);
    fireEvent.blur(button);
    expect(onTaskHover.mock.calls.slice(2)).toEqual([["Task_A"], [null]]);
    expect(onTaskSelect.mock.calls.slice(1)).toEqual([["Task_A"]]);
  });

  test("selectable (the modeler): every node, pool and lane is a focus stop; clicks stay the instance's", () => {
    const pool = element("lane", "Pool_1", { x: -30, y: 0, width: 630, height: 200 }, "Auftrag");
    Object.assign(pool.businessObject as object, {
      $instanceOf: (type: string) => ["bpmn:BaseElement", "bpmn:Participant"].includes(type),
    });
    const fake = fakeInstance([pool, ...ELEMENTS]);
    const onTaskSelect = vi.fn();
    renderLayer({
      diagram: { instance: fake.instance },
      tasks: TASKS,
      highlighted: [],
      onTaskSelect,
      selectable: true,
    });

    expect(screen.getByTestId("order").textContent).toBe("Pool_1Lane_1StartTask_ATask_B");
    expect(fake.overlays().map(({ id }) => id)).toEqual([
      "Pool_1",
      "Lane_1",
      "Start",
      "Task_A",
      "Task_B",
    ]);
    // Only tasks get the "not linked" marker; the lane and the event have no badges.
    expect(fake.markers("Lane_1")).toEqual([BPMN_MARKER.lane, BPMN_MARKER.interactive].sort());
    expect(fake.markers("Start")).toEqual([BPMN_MARKER.interactive]);
    expect(fake.markers("Task_B")).toEqual([BPMN_MARKER.interactive, BPMN_MARKER.unmapped].sort());
    expect(slotOf("Vertrieb").querySelectorAll("[data-row]")).toHaveLength(0);

    // bpmn-js selects on click itself; the layer reports the keyboard activation only.
    act(() => fake.fire("element.click", { element: ELEMENTS[2] }));
    expect(onTaskSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Vertrieb" }));
    fireEvent.click(screen.getByRole("button", { name: "Auftrag" }));
    expect(onTaskSelect.mock.calls).toEqual([["Lane_1"], ["Pool_1"]]);
  });

  test("tasks and highlight update in place; a new import starts over", () => {
    const fake = fakeInstance(ELEMENTS);
    const first = { instance: fake.instance };
    const { rerender } = renderLayer({ diagram: first, tasks: TASKS, highlighted: ["Task_A"] });

    rerender(<Layer diagram={first} tasks={{}} highlighted={["Task_B"]} />);
    expect(fake.markers("Task_A")).toEqual([BPMN_MARKER.interactive, BPMN_MARKER.unmapped].sort());
    expect(fake.markers("Task_B")).toContain(BPMN_MARKER.highlight);
    expect(fake.overlays()).toHaveLength(2);

    // Re-import into the same instance: the owner passes a new diagram object.
    rerender(<Layer diagram={{ instance: fake.instance }} tasks={{}} highlighted={["Task_B"]} />);
    expect(fake.overlays()).toHaveLength(2);
    expect(fake.listenerCount()).toBe(5);

    // A failed import: no diagram, no overlays, no markers, no listeners.
    rerender(<Layer diagram={null} tasks={{}} highlighted={["Task_B"]} />);
    expect(fake.overlays()).toEqual([]);
    expect(fake.markers("Task_B")).toEqual([]);
    expect(fake.markers("Lane_1")).toEqual([]);
    expect(fake.listenerCount()).toBe(0);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  test("leaves a destroyed instance alone on unmount", () => {
    const fake = fakeInstance(ELEMENTS);
    const { unmount } = renderLayer({
      diagram: { instance: fake.instance },
      tasks: TASKS,
      highlighted: ["Task_A"],
    });

    fake.destroy();
    expect(() => unmount()).not.toThrow();
  });
});
