import { act, fireEvent, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, test, vi } from "vitest";
import { BPMN_DETAIL_MIN_ZOOM, type BpmnViewHandle, PRESENT_FIT_MAX_ZOOM } from "../src";
import {
  CONTROLS_ROOM,
  FIT_TOLERANCE,
  fitWhole,
  initialViewport,
  OVERLAY_ROOM_BOTTOM,
  OVERLAY_ROOM_TOP,
  roomFor,
} from "../src/bpmn/initial-viewport";
import type {
  BpmnJsInstance,
  CanvasBounds,
  CanvasService,
  ZoomScrollService,
} from "../src/bpmn/viewer-services";
import {
  collapsedSubProcessXml,
  o2cTasks,
  orderToCashXml,
  renderBpmnView,
} from "./bpmn-test-utils";

function fixture({ width = 390, height = 420, whole = 0.1 } = {}) {
  const viewbox = vi.fn((_box?: CanvasBounds) => ({
    x: 0,
    y: 0,
    width: width / whole,
    height: height / whole,
    scale: whole,
    inner: { x: 100, y: 50, width: 4000, height: 1500 },
    outer: { width, height },
  }));
  const plane = { id: "Process_1" };
  const canvas = {
    getSize: () => ({ width, height }),
    zoom: vi.fn(() => whole),
    viewbox,
    getRootElement: () => plane,
    findRoot: () => plane,
  };
  const task = (id: string, x: number, y: number) => ({
    id,
    type: "bpmn:Task",
    x,
    y,
    width: 300,
    height: 100,
    parent: plane,
    businessObject: {
      $instanceOf: (kind: string) => kind === "bpmn:Task" || kind === "bpmn:FlowNode",
      name: id,
    },
  });
  const registry = {
    filter: vi.fn((predicate: (element: ReturnType<typeof task>) => boolean) =>
      [task("Later", 1800, 80), task("First", 700, 600)].filter(predicate),
    ),
  };
  const instance: BpmnJsInstance = {
    get<T>(name: string): T {
      return (name === "canvas" ? canvas : registry) as T;
    },
  };
  return { instance, canvas, viewbox, registry };
}

describe("BPMN readable initial viewport", () => {
  test("default uses the existing whole fit without querying tasks or changing its viewbox", () => {
    const { instance, canvas, viewbox, registry } = fixture();
    expect(initialViewport(instance)).toBe(true);
    expect(canvas.zoom).toHaveBeenCalledWith("fit-viewport", "auto");
    expect(viewbox).not.toHaveBeenCalled();
    expect(registry.filter).not.toHaveBeenCalled();
  });

  test("a large diagram starts at .8 with its first actual task visible near the leading edge", () => {
    const { instance, viewbox } = fixture();
    expect(initialViewport(instance, 0.8)).toBe(true);
    const box = viewbox.mock.calls.at(-1)?.[0] as CanvasBounds | undefined;
    expect(box).toEqual({ x: 660, y: 540, width: 487.5, height: 525 });
    expect((700 - (box?.x ?? 0)) * 0.8).toBe(32);
    expect((600 - (box?.y ?? 0)) * 0.8).toBe(48);
  });

  test("a diagram already fitting above the minimum keeps its existing fit", () => {
    const { instance, viewbox } = fixture({ whole: 0.9 });
    initialViewport(instance, 0.8);
    expect(viewbox).not.toHaveBeenCalled();
  });

  test("a whole fit a hair below the minimum counts as whole (Order-to-Cash at 1920)", () => {
    // 4000 wide in 3198: the plain fit 0.7995, under 0.8 by less than FIT_TOLERANCE.
    const plain = fixture({ width: 3198, height: 1500, whole: 0.7995 });
    initialViewport(plain.instance, 0.8);
    expect(plain.viewbox).not.toHaveBeenCalled();
    expect(plain.registry.filter).not.toHaveBeenCalled();
    const roomy = fixture({ width: 3198, height: 1500 });
    initialViewport(roomy.instance, 0.8, roomFor(true, true));
    expect(roomy.registry.filter).not.toHaveBeenCalled();
    // Further below the minimum the start at the first task stays.
    const below = fixture({ whole: 0.8 * (1 - FIT_TOLERANCE) - 0.01 });
    initialViewport(below.instance, 0.8);
    expect(below.registry.filter).toHaveBeenCalled();
  });

  test.each([Number.NaN, Number.POSITIVE_INFINITY, -1, 0])(
    "invalid/nonpositive minimum %s keeps the whole fit",
    (minimum) => {
      const { instance, viewbox } = fixture();
      initialViewport(instance, minimum);
      expect(viewbox).not.toHaveBeenCalled();
    },
  );

  test("caps the initial minimum at natural scale, and defers a hidden import", () => {
    const visible = fixture();
    initialViewport(visible.instance, 20);
    expect(visible.viewbox).toHaveBeenLastCalledWith({ x: 668, y: 552, width: 390, height: 420 });
    const hidden = fixture({ width: 0 });
    expect(initialViewport(hidden.instance, 0.8)).toBe(false);
    expect(hidden.canvas.zoom).not.toHaveBeenCalled();
  });
});

describe("the whole fit keeps room for the controls and the overlays", () => {
  test("no controls and no overlays: diagram-js's own fit", () => {
    expect(roomFor(false, false)).toBeUndefined();
    const { canvas, viewbox } = fixture();
    fitWhole(canvas as unknown as CanvasService, undefined);
    expect(canvas.zoom).toHaveBeenCalledWith("fit-viewport", "auto");
    expect(viewbox).not.toHaveBeenCalledWith(expect.anything());
  });

  test("the diagram lands right of the controls and between the overlays' rooms, centred", () => {
    const room = roomFor(true, true);
    expect(room).toEqual({
      left: CONTROLS_ROOM,
      top: OVERLAY_ROOM_TOP,
      right: 0,
      bottom: OVERLAY_ROOM_BOTTOM,
    });
    // 4000 × 1500 in 1000 × 500: the width limits, (1000 - 60) / 4000.
    const { canvas, viewbox } = fixture({ width: 1000, height: 500 });
    const scale = fitWhole(canvas as unknown as CanvasService, room);
    expect(canvas.zoom).not.toHaveBeenCalled();
    expect(scale).toBeCloseTo(940 / 4000);
    const box = viewbox.mock.calls.at(-1)?.[0] as CanvasBounds;
    // The inner box's left edge at canvas pixel 60, its bottom 32px or more above the canvas's.
    expect((100 - box.x) * scale).toBeCloseTo(CONTROLS_ROOM);
    expect((50 + 1500 - box.y) * scale).toBeLessThanOrEqual(500 - OVERLAY_ROOM_BOTTOM + 1e-6);
    expect((50 - box.y) * scale).toBeGreaterThanOrEqual(OVERLAY_ROOM_TOP - 1e-6);
  });

  test("the room never turns a whole fit into a start at the first task", () => {
    // 4000 wide in 1000: the plain fit 0.25, beside the controls 0.235. With the minimum 0.24
    // between them the whole fit stays; above the plain fit the start at the first task follows.
    const kept = fixture({ width: 1000, height: 500 });
    expect(initialViewport(kept.instance, 0.24, roomFor(true, true))).toBe(true);
    expect(kept.viewbox.mock.calls.filter(([box]) => box !== undefined)).toHaveLength(1);
    expect(kept.registry.filter).not.toHaveBeenCalled();
    const start = fixture({ width: 1000, height: 500 });
    initialViewport(start.instance, 0.8, roomFor(true, true));
    expect(start.registry.filter).toHaveBeenCalled();
  });
});

describe("a presented diagram: room at the top, a larger zoom", () => {
  test("the top room keeps the diagram below an overlay, centred in the rest", () => {
    expect(roomFor(false, false, 0)).toBeUndefined();
    expect(roomFor(false, false, 82)).toEqual({ left: 0, top: 82, right: 0, bottom: 0 });
    expect(roomFor(false, true, 82)?.top).toBe(OVERLAY_ROOM_TOP + 82);
    // 4000 × 1500 in 1920 × 1080 below 100px: the width limits, 1920 / 4000.
    const { canvas, viewbox } = fixture({ width: 1920, height: 1080 });
    const room = { left: 0, top: 100, right: 0, bottom: 0 };
    const scale = fitWhole(canvas as unknown as CanvasService, room, PRESENT_FIT_MAX_ZOOM);
    expect(scale).toBeCloseTo(1920 / 4000);
    const box = viewbox.mock.calls.at(-1)?.[0] as CanvasBounds;
    // Centred in the 980px below the room.
    const top = (50 - box.y) * scale;
    const bottom = 1080 - (50 + 1500 - box.y) * scale;
    expect(top - 100).toBeCloseTo(bottom);
  });

  test("a small diagram zooms in up to the maximum, never beyond", () => {
    // 4000 × 1500 in 10000 × 6000: 2.5 would fill it; the fit stops at the maximum.
    const { canvas } = fixture({ width: 10000, height: 6000 });
    expect(
      fitWhole(canvas as unknown as CanvasService, undefined, PRESENT_FIT_MAX_ZOOM),
    ).toBeCloseTo(PRESENT_FIT_MAX_ZOOM);
    expect(canvas.zoom).not.toHaveBeenCalled();
    // Without a larger maximum it stays at 1, diagram-js's own fit.
    const plain = fixture({ width: 10000, height: 6000 });
    fitWhole(plain.canvas as unknown as CanvasService, undefined);
    expect(plain.canvas.zoom).toHaveBeenCalledWith("fit-viewport", "auto");
  });

  test("presenting fits the whole diagram below the bar, again on resize until the user zooms", async () => {
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const ref = createRef<BpmnViewHandle>();
    const page = { xml: orderToCashXml, tasks: o2cTasks, controls: true, minFitZoom: 0.8, ref };
    const rendered = await renderBpmnView(page, { locale: "en" });
    const canvas = rendered.viewer.get<CanvasService>("canvas");
    let size = { width: 390, height: 420 };
    vi.spyOn(canvas, "getSize").mockImplementation(() => size);
    // jsdom measures no drawing: the viewbox reports an 800 × 300 diagram and the box last set.
    const inner = { x: 100, y: 50, width: 800, height: 300 };
    let box = { x: 0, y: 0, width: 390, height: 420 };
    const setViewbox = canvas.viewbox.bind(canvas);
    const fits = vi.spyOn(canvas, "viewbox").mockImplementation((next?: CanvasBounds) => {
      if (next !== undefined) {
        box = { x: next.x, y: next.y, width: next.width, height: next.height };
        setViewbox(next);
      }
      return { ...box, scale: size.width / box.width, inner, outer: size };
    });
    const shown = () => {
      const scale = size.width / box.width;
      return {
        scale,
        left: (inner.x - box.x) * scale,
        right: (inner.x + inner.width - box.x) * scale,
        top: (inner.y - box.y) * scale,
        bottom: (inner.y + inner.height - box.y) * scale,
      };
    };
    await act(async () => resize());
    // On the page the diagram starts at the readable minimum, at its first task.
    expect(shown().scale).toBeCloseTo(0.8);

    // Presented: the screen's size, the whole diagram below the bar, centred, zoomed in up to
    // the presentations' maximum (it would fill 1920 px at 2.4).
    size = { width: 1920, height: 1080 };
    const presented = {
      xml: orderToCashXml,
      tasks: o2cTasks,
      ref,
      legend: false,
      fitTop: 82,
      fitMaxZoom: PRESENT_FIT_MAX_ZOOM,
      refitOnResize: true,
      wheel: "zoom" as const,
    };
    await rendered.rerender(presented);
    const whole = shown();
    expect(whole.scale).toBeCloseTo(PRESENT_FIT_MAX_ZOOM);
    expect((whole.left + whole.right) / 2).toBeCloseTo(960);
    expect(whole.top).toBeGreaterThanOrEqual(82 + OVERLAY_ROOM_TOP - 1e-6);
    expect(whole.bottom).toBeLessThanOrEqual(1080 - OVERLAY_ROOM_BOTTOM + 1e-6);
    // No zoom controls of its own (the bar has them), no legend; the watermark stays.
    expect(screen.queryByRole("button", { name: "Zoom in" })).toBeNull();
    expect(rendered.container.querySelector("figcaption")).toBeNull();
    expect(rendered.container.querySelector(".bjs-powered-by")).not.toBeNull();

    // The full screen arrives with another size: fitted again, 1280 px wide at 1.6.
    size = { width: 1280, height: 720 };
    await act(async () => resize());
    expect(shown().scale).toBeCloseTo(1280 / 800);
    expect(shown().right).toBeLessThanOrEqual(1280 + 1e-6);

    // A plain wheel zooms at the pointer (the page under it cannot scroll).
    const zoomScroll = rendered.viewer.get<ZoomScrollService>("zoomScroll");
    const wheelZoom = vi.spyOn(zoomScroll, "zoom");
    const area = rendered.container.querySelector(".djs-container")?.parentElement;
    if (area == null) throw new Error("no diagram host");
    const turn = new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true });
    area.dispatchEvent(turn);
    expect(turn.defaultPrevented).toBe(true);
    expect(wheelZoom).toHaveBeenCalledOnce();
    expect(wheelZoom.mock.calls[0]?.[0]).toBeGreaterThan(0);

    // The bar's zoom goes through the handle; the user's zoom keeps its view on a resize.
    const steps = vi.spyOn(zoomScroll, "stepZoom");
    act(() => ref.current?.zoomIn());
    expect(steps).toHaveBeenLastCalledWith(1);
    act(() => ref.current?.zoomOut());
    expect(steps).toHaveBeenLastCalledWith(-1);
    fits.mockClear();
    size = { width: 1920, height: 1080 };
    await act(async () => resize());
    expect(fits.mock.calls.filter(([next]) => next !== undefined)).toHaveLength(0);
    // „Alles einpassen“ fits the whole diagram, and the next resize fits again.
    act(() => ref.current?.fit());
    expect(shown().scale).toBeCloseTo(PRESENT_FIT_MAX_ZOOM);
    size = { width: 1280, height: 720 };
    await act(async () => resize());
    expect(shown().scale).toBeCloseTo(1280 / 800);

    // The breadcrumb of a sub-process sits below the bar (#427).
    expect(
      rendered.container.querySelector("figure")?.style.getPropertyValue("--bpmn-fit-top"),
    ).toBe("82px");

    // A status line grows the bar (`fitTop` alone): the presenter's zoom stays (#427).
    act(() => ref.current?.zoomIn());
    fits.mockClear();
    await rendered.rerender({ ...presented, fitTop: 110 });
    expect(fits.mock.calls.filter(([next]) => next !== undefined)).toHaveLength(0);
    // While the diagram follows its fit, the new room fits it again.
    act(() => ref.current?.fit());
    fits.mockClear();
    await rendered.rerender({ ...presented, fitTop: 82 });
    expect(fits.mock.calls.filter(([next]) => next !== undefined).length).toBeGreaterThan(0);

    // A highlight already in view: diagram-js announces a viewbox change without one; the
    // diagram still refits on the next resize (#427).
    const scroll = vi.spyOn(canvas, "scrollToElement").mockImplementation(() => {
      rendered.viewer
        .get<{ fire(event: string): void }>("eventBus")
        .fire("canvas.viewbox.changing");
    });
    await rendered.rerender({
      ...presented,
      scrollToHighlighted: true,
      highlighted: [Object.keys(o2cTasks)[0] as string],
    });
    expect(scroll).toHaveBeenCalled();
    fits.mockClear();
    size = { width: 1600, height: 900 };
    await act(async () => resize());
    expect(fits.mock.calls.filter(([next]) => next !== undefined).length).toBeGreaterThan(0);
    scroll.mockRestore();
    await rendered.rerender(presented);

    // Ended: the page's start view again, from the same viewer (no new import).
    size = { width: 390, height: 420 };
    const imports = vi.spyOn(rendered.viewer, "importXML");
    const imported = imports.mock.calls.length;
    await rendered.rerender(page);
    expect(shown().scale).toBeCloseTo(0.8);
    expect(imports.mock.calls.length).toBe(imported);
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDefined();
  });
});

describe("BpmnView opt-in navigation", () => {
  test("uses the installed zoom steps, whole Fit below the minimum, and keeps navigation on metadata/resize", async () => {
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const props = { xml: orderToCashXml, tasks: o2cTasks, controls: true, minFitZoom: 0.8 };
    const rendered = await renderBpmnView(props, { locale: "en" });
    const canvas = rendered.viewer.get<CanvasService>("canvas");
    const zoom = vi.spyOn(canvas, "zoom");
    const steps = vi.spyOn(rendered.viewer.get<ZoomScrollService>("zoomScroll"), "stepZoom");
    // The initial hidden import gets a real size once; later metadata/resize must not refit.
    vi.spyOn(canvas, "getSize").mockReturnValue({ width: 390, height: 420 });
    await act(async () => resize());
    zoom.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(steps).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(steps).toHaveBeenLastCalledWith(-1);
    zoom.mockClear();
    await rendered.rerender({ ...props, tasks: {}, highlighted: ["Task_Angebot"] });
    await act(async () => resize());
    expect(zoom).not.toHaveBeenCalled();
    const fitted = vi.spyOn(canvas, "viewbox");
    fireEvent.click(screen.getByRole("button", { name: "Fit all" }));
    // The whole fit, beside the controls and around the overlays.
    expect(fitted).toHaveBeenCalledWith(
      expect.objectContaining({ width: expect.any(Number), height: expect.any(Number) }),
    );
    expect(rendered.container.querySelector(".djs-container > svg")?.getAttribute("tabindex")).toBe(
      "0",
    );
    expect(rendered.container.querySelector(".bjs-powered-by")).not.toBeNull();
  });
});

test("opt-in task focus pans the real viewport at manual zoom, without HTML scroll; defaults do not", async () => {
  const props = { xml: orderToCashXml, tasks: o2cTasks };
  const rendered = await renderBpmnView({ ...props, minFitZoom: 0.8 });
  const canvas = rendered.viewer.get<CanvasService>("canvas");
  vi.spyOn(canvas, "getSize").mockReturnValue({ width: 390, height: 420 });
  canvas.resized();
  canvas.zoom(0.8);
  const pan = vi.spyOn(canvas, "scrollToElement");
  const htmlCanvas = rendered.container.querySelector<HTMLElement>(".djs-container");
  if (htmlCanvas === null) throw new Error("missing HTML canvas");
  const finish = screen.getByRole("button", { name: "Rechnung stellen" });
  const before = canvas.viewbox();
  htmlCanvas.scrollLeft = 2700;
  htmlCanvas.scrollTop = 300;
  await act(async () => finish.focus());
  expect(document.activeElement).toBe(finish);
  expect(pan).toHaveBeenLastCalledWith("Task_Rechnung", 16);
  expect(canvas.zoom()).toBe(0.8);
  expect(canvas.viewbox().x).not.toBe(before.x);
  expect(htmlCanvas.scrollLeft).toBe(0);
  expect(htmlCanvas.scrollTop).toBe(0);

  // Controls alone also opt into focus panning, without needing an initial minimum.
  await rendered.rerender({ ...props, controls: true });
  pan.mockClear();
  await act(async () => screen.getByRole("button", { name: "Angebot erstellen" }).focus());
  expect(pan).toHaveBeenLastCalledWith("Task_Angebot", 16);
  expect(canvas.zoom()).toBe(0.8);

  // The existing default viewer keeps its old focus behavior.
  await rendered.rerender(props);
  pan.mockClear();
  await act(async () => finish.focus());
  expect(document.activeElement).toBe(finish);
  expect(pan).not.toHaveBeenCalled();
  expect(canvas.zoom()).toBe(0.8);
});

describe("BpmnView scrollToHighlighted", () => {
  test("pans the first highlighted element on the shown plane into view, at the current zoom", async () => {
    const props = { xml: orderToCashXml, tasks: o2cTasks, scrollToHighlighted: true };
    const rendered = await renderBpmnView(props);
    const canvas = rendered.viewer.get<CanvasService>("canvas");
    vi.spyOn(canvas, "getSize").mockReturnValue({ width: 390, height: 420 });
    canvas.resized();
    canvas.zoom(0.8);
    canvas.viewbox({ ...canvas.viewbox(), x: 0, y: 0 });
    const pan = vi.spyOn(canvas, "scrollToElement");
    const before = canvas.viewbox();

    // Unknown ids are skipped; the first known id in the highlight's order is brought into view.
    await rendered.rerender({
      ...props,
      highlighted: ["Task_Unbekannt", "Task_Rechnung", "Task_Angebot"],
    });
    expect(pan).toHaveBeenCalledTimes(1);
    expect(pan).toHaveBeenLastCalledWith("Task_Rechnung", 16);
    expect(canvas.zoom()).toBe(0.8);
    expect(canvas.viewbox().x).not.toBe(before.x);

    // Other prop updates with the same highlight leave the viewport alone.
    await rendered.rerender({
      ...props,
      tasks: {},
      highlighted: ["Task_Unbekannt", "Task_Rechnung", "Task_Angebot"],
    });
    expect(pan).toHaveBeenCalledTimes(1);

    // A new highlight pans again; an empty one does not.
    await rendered.rerender({ ...props, highlighted: ["Task_Angebot"] });
    expect(pan).toHaveBeenLastCalledWith("Task_Angebot", 16);
    await rendered.rerender({ ...props, highlighted: [] });
    expect(pan).toHaveBeenCalledTimes(2);
    expect(canvas.zoom()).toBe(0.8);
  });

  test("a highlight never opens a collapsed sub-process: only the shown plane pans", async () => {
    const props = { xml: collapsedSubProcessXml, scrollToHighlighted: true };
    const rendered = await renderBpmnView(props);
    const canvas = rendered.viewer.get<CanvasService>("canvas");
    vi.spyOn(canvas, "getSize").mockReturnValue({ width: 390, height: 420 });
    canvas.resized();
    const pan = vi.spyOn(canvas, "scrollToElement");
    const root = canvas.getRootElement();

    // Task_Sichten is drawn on the sub-process's own plane.
    await rendered.rerender({ ...props, highlighted: ["Task_Sichten"] });
    expect(pan).not.toHaveBeenCalled();
    expect(canvas.getRootElement()).toBe(root);

    // The collapsed sub-process itself is on the shown plane.
    await rendered.rerender({ ...props, highlighted: ["Task_Sichten", "Sub_Pruefen"] });
    expect(pan).toHaveBeenCalledTimes(1);
    expect(pan).toHaveBeenLastCalledWith("Sub_Pruefen", 16);
    expect(canvas.getRootElement()).toBe(root);
  });

  test("a new diagram with a highlight pans once after its import, at the zoom the import set", async () => {
    const props = { xml: collapsedSubProcessXml, scrollToHighlighted: true };
    const rendered = await renderBpmnView(props);
    const canvas = rendered.viewer.get<CanvasService>("canvas");
    vi.spyOn(canvas, "getSize").mockReturnValue({ width: 390, height: 420 });
    canvas.resized();
    const pan = vi.spyOn(canvas, "scrollToElement");
    let imported: { zoom: number; x: number } | undefined;

    // The import fits from the first task; the last one is out of view to the right.
    await rendered.rerender({
      xml: orderToCashXml,
      tasks: o2cTasks,
      scrollToHighlighted: true,
      highlighted: ["Task_Rechnung"],
      onImported: () => {
        expect(pan).not.toHaveBeenCalled();
        imported = { zoom: canvas.zoom(), x: canvas.viewbox().x };
      },
    });
    expect(pan).toHaveBeenCalledTimes(1);
    expect(pan).toHaveBeenLastCalledWith("Task_Rechnung", 16);
    expect(canvas.zoom()).toBe(imported?.zoom);
    expect(canvas.viewbox().x).toBeGreaterThan(imported?.x ?? Number.POSITIVE_INFINITY);
  });

  test("is opt-in: the default view never pans on a highlight", async () => {
    const props = { xml: orderToCashXml, tasks: o2cTasks };
    const rendered = await renderBpmnView(props);
    const canvas = rendered.viewer.get<CanvasService>("canvas");
    vi.spyOn(canvas, "getSize").mockReturnValue({ width: 390, height: 420 });
    canvas.resized();
    const pan = vi.spyOn(canvas, "scrollToElement");
    await rendered.rerender({ ...props, highlighted: ["Task_Rechnung"] });
    expect(pan).not.toHaveBeenCalled();
  });
});

describe("BpmnView badge details at low zoom", () => {
  test("below BPMN_DETAIL_MIN_ZOOM systems and data lines go; the other chips stay", async () => {
    const tasks = {
      ...o2cTasks,
      Task_Auftrag: {
        systems: [{ label: "ERP · Vertrieb" }],
        data: [{ label: "Kundenauftrag", access: "write" as const }],
        mapped: true,
        findings: [{ severity: "warning" as const, label: "Medienbruch", code: "C4V-PR-003" }],
        linkedProcess: { label: "Ware prüfen" },
      },
      Task_Versand: { systems: [{ label: "LVS" }], data: [], mapped: false },
    };
    const rendered = await renderBpmnView({ xml: orderToCashXml, tasks });
    const canvas = rendered.viewer.get<CanvasService>("canvas");
    vi.spyOn(canvas, "getSize").mockReturnValue({ width: 390, height: 420 });
    canvas.resized();
    const slot = (name: string) => {
      const parent = screen.getByRole("button", { name }).parentElement;
      if (parent === null) throw new Error(`no slot for ${name}`);
      return parent;
    };
    const count = (selector: string) => rendered.container.querySelectorAll(selector).length;

    await act(async () => canvas.zoom(1));
    expect(count('[data-chip="systems"]')).toBe(6);
    expect(count('[data-lines="data"]')).toBe(5);

    await act(async () => canvas.zoom(BPMN_DETAIL_MIN_ZOOM - 0.1));
    expect(count('[data-chip="systems"]')).toBe(0);
    expect(count('[data-lines="data"]')).toBe(0);
    expect(slot("Auftrag erfassen").querySelector('[data-severity="warning"]')?.textContent).toBe(
      "Medienbruch",
    );
    expect(slot("Auftrag erfassen").querySelector('[data-chip="linkedProcess"]')).not.toBe(null);
    expect(slot("Versand an Spediteur übergeben").querySelector('[data-chip="unmapped"]')).not.toBe(
      null,
    );
    // The focus button still describes every badge.
    const describedBy = screen
      .getByRole("button", { name: "Angebot erstellen" })
      .getAttribute("aria-describedby");
    expect(document.getElementById(describedBy ?? "")?.textContent).toContain("CRM");

    await act(async () => canvas.zoom(BPMN_DETAIL_MIN_ZOOM));
    expect(count('[data-chip="systems"]')).toBe(6);
    expect(count('[data-lines="data"]')).toBe(5);
  });
});
