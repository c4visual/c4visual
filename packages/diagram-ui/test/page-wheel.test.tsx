// The wheel over a diagram scrolls the page (the embedded-map pattern): a plain wheel over
// `ViewCanvas` or `BpmnView` never reaches React Flow or bpmn-js and is never default-prevented;
// Ctrl + wheel (⌘ on Apple platforms, and every trackpad pinch) zooms as before; a hint names the
// gesture with the platform's key; the keys + / − / 0 zoom. `wheel="zoom"` keeps the wheel zoom.
// jsdom scrolls nothing itself: "the page scrolls" is the browser's default action, which happens
// unless a listener prevents it, so the tests check `defaultPrevented` and that nothing moved.
import { ViewCanvas } from "@c4visual/diagram-ui";
import type { Locale } from "@c4visual/i18n";
import { act, createEvent, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { CanvasService, ZoomScrollService } from "../src/bpmn/viewer-services";
import {
  isZoomWheel,
  WHEEL_HINT_DURATION,
  WHEEL_HINT_PAUSE,
  zoomKey,
} from "../src/shared/page-wheel";
import { browserIsApple, isApplePlatform } from "../src/shared/platform";
import { o2cTasks, orderToCashXml, renderBpmnView } from "./bpmn-test-utils";
import { GRAPH } from "./canvas-fixture";
import { createI18n, renderWithI18n, translator } from "./i18n";

const AREA = { width: 800, height: 600 };

/** The diagram area and React Flow's zoom pane get a size: d3-zoom zooms around a point of it. */
function isArea(element: Element): boolean {
  return (
    element.classList.contains("react-flow") ||
    element.classList.contains("react-flow__renderer") ||
    element.firstElementChild?.classList.contains("react-flow") === true
  );
}

beforeEach(() => {
  const box = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (!isArea(this)) return box.call(this);
    const { width, height } = AREA;
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height } as DOMRect;
  });
  const inline = (element: HTMLElement, dimension: "width" | "height") =>
    Number.parseFloat(element.style[dimension]) || 1;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isArea(this) ? AREA.width : inline(this, "width");
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isArea(this) ? AREA.height : inline(this, "height");
  });
});

afterEach(() => {
  vi.useRealTimers();
});

/** The browser reports an Apple platform (`navigator.platform`, the field every browser has). */
function onApple(): void {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
}

interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

function viewport(): Viewport {
  const transform = document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
  const match = /translate\((-?[\d.e+-]+)px(?:,\s*(-?[\d.e+-]+)px)?\)\s*scale\(([\d.e+-]+)\)/.exec(
    transform ?? "",
  );
  if (!match) throw new Error(`no viewport transform in "${transform}"`);
  return { x: Number(match[1]), y: Number(match[2] ?? 0), zoom: Number(match[3]) };
}

/** React Flow's pane: what the pointer is over between the cards. */
function pane(): HTMLElement {
  const element = document.querySelector<HTMLElement>(".react-flow__pane");
  if (!element) throw new Error("no pane");
  return element;
}

/** Wheels over `target` (a notch towards the user scrolls down); returns the dispatched event. */
function wheel(target: Element, init: WheelEventInit = {}): Event {
  const event = createEvent.wheel(target, { deltaY: 100, clientX: 400, clientY: 300, ...init });
  act(() => {
    fireEvent(target, event);
  });
  return event;
}

function hint(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-wheel-hint]");
}

function renderCanvas(locale: Locale = "de", props: { wheel?: "page" | "zoom" } = {}) {
  const i18n = createI18n(locale);
  const rendered = renderWithI18n(<ViewCanvas graph={GRAPH} {...props} />, i18n);
  return { ...rendered, t: translator(i18n) };
}

describe("isZoomWheel", () => {
  test("Ctrl zooms on every platform (a trackpad pinch arrives as Ctrl + wheel); ⌘ only on Apple", () => {
    expect(isZoomWheel({ ctrlKey: false, metaKey: false }, false)).toBe(false);
    expect(isZoomWheel({ ctrlKey: true, metaKey: false }, false)).toBe(true);
    expect(isZoomWheel({ ctrlKey: true, metaKey: false }, true)).toBe(true);
    expect(isZoomWheel({ ctrlKey: false, metaKey: true }, true)).toBe(true);
    // The Windows key is no zoom key.
    expect(isZoomWheel({ ctrlKey: false, metaKey: true }, false)).toBe(false);
  });
});

describe("zoomKey", () => {
  const key = (value: string, modifiers: Partial<Record<"ctrlKey" | "metaKey" | "altKey", true>>) =>
    zoomKey({ key: value, ctrlKey: false, metaKey: false, altKey: false, ...modifiers });

  test("+ (and =, the same key without Shift) zooms in, - out, 0 shows the whole diagram", () => {
    expect(key("+", {})).toBe("in");
    expect(key("=", {})).toBe("in");
    expect(key("-", {})).toBe("out");
    expect(key("0", {})).toBe("fit");
    expect(key("a", {})).toBeUndefined();
    expect(key("Enter", {})).toBeUndefined();
  });

  test("with Ctrl, ⌘ or Alt the keys stay the browser's (its page zoom) and the app's", () => {
    expect(key("+", { ctrlKey: true })).toBeUndefined();
    expect(key("-", { metaKey: true })).toBeUndefined();
    expect(key("0", { altKey: true })).toBeUndefined();
  });
});

describe("platform", () => {
  test("Apple platforms by Client Hints, else by navigator.platform; unknown is not Apple", () => {
    expect(isApplePlatform({ userAgentData: { platform: "macOS" } })).toBe(true);
    expect(isApplePlatform({ platform: "MacIntel" })).toBe(true);
    expect(isApplePlatform({ platform: "iPad" })).toBe(true);
    expect(isApplePlatform({ userAgentData: { platform: "Windows" }, platform: "MacIntel" })).toBe(
      false,
    );
    expect(isApplePlatform({ platform: "Win32" })).toBe(false);
    expect(isApplePlatform(undefined)).toBe(false);
    expect(browserIsApple()).toBe(false);
    onApple();
    expect(browserIsApple()).toBe(true);
  });
});

describe("ViewCanvas: the wheel scrolls the page", () => {
  test("a plain wheel does not change the viewport and is not default-prevented", () => {
    renderCanvas();
    const before = viewport();
    const event = wheel(pane());
    expect(event.defaultPrevented).toBe(false);
    expect(viewport()).toEqual(before);
    // Also over a card, towards either side, and sideways (Shift, a trackpad's deltaX).
    const card = document.querySelector<HTMLElement>(".react-flow__node");
    expect(card).not.toBeNull();
    expect(wheel(card as HTMLElement, { deltaY: -100 }).defaultPrevented).toBe(false);
    expect(wheel(pane(), { deltaX: 80, deltaY: 0, shiftKey: true }).defaultPrevented).toBe(false);
    expect(viewport()).toEqual(before);
  });

  test("Ctrl + wheel zooms and keeps the browser from zooming the page", () => {
    renderCanvas();
    const before = viewport();
    const event = wheel(pane(), { deltaY: -100, ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(viewport().zoom).toBeGreaterThan(before.zoom);
    wheel(pane(), { deltaY: 100, ctrlKey: true });
    wheel(pane(), { deltaY: 100, ctrlKey: true });
    expect(viewport().zoom).toBeLessThan(before.zoom);
    expect(hint()).toBeNull();
  });

  test("⌘ + wheel zooms on Apple platforms only", () => {
    renderCanvas();
    const before = viewport();
    // Elsewhere the Windows key is no zoom key: the page scrolls.
    expect(wheel(pane(), { deltaY: -100, metaKey: true }).defaultPrevented).toBe(false);
    expect(viewport()).toEqual(before);
  });

  test("⌘ + wheel zooms on an Apple platform", () => {
    onApple();
    renderCanvas();
    const before = viewport();
    expect(wheel(pane(), { deltaY: -100, metaKey: true }).defaultPrevented).toBe(true);
    expect(viewport().zoom).toBeGreaterThan(before.zoom);
    expect(hint()).toBeNull();
  });

  test('wheel="zoom" keeps the plain wheel zoom, without a hint (Präsentieren, a filling preview)', () => {
    renderCanvas("de", { wheel: "zoom" });
    const before = viewport();
    const event = wheel(pane(), { deltaY: -100 });
    expect(event.defaultPrevented).toBe(true);
    expect(viewport().zoom).toBeGreaterThan(before.zoom);
    expect(hint()).toBeNull();
  });

  test("the zoom buttons and the keys + / - / 0 zoom; 0 and the fit control show the whole view", () => {
    const { t } = renderCanvas();
    const fitted = viewport();
    fireEvent.click(screen.getByRole("button", { name: t("canvas.controls.zoomIn") }));
    const larger = viewport().zoom;
    expect(larger).toBeGreaterThan(fitted.zoom);
    fireEvent.click(screen.getByRole("button", { name: t("canvas.controls.fitView") }));
    expect(viewport()).toEqual(fitted);

    const card = document.querySelector<HTMLElement>(".react-flow__node") as HTMLElement;
    const plus = createEvent.keyDown(card, { key: "+" });
    act(() => {
      fireEvent(card, plus);
    });
    expect(plus.defaultPrevented).toBe(true);
    expect(viewport().zoom).toBe(larger);
    fireEvent.keyDown(card, { key: "-" });
    fireEvent.keyDown(card, { key: "-" });
    expect(viewport().zoom).toBeLessThan(fitted.zoom);
    fireEvent.keyDown(pane(), { key: "0" });
    expect(viewport()).toEqual(fitted);
    // Ctrl + plus is the browser's page zoom: the canvas leaves it alone.
    const browserZoom = createEvent.keyDown(card, { key: "+", ctrlKey: true });
    act(() => {
      fireEvent(card, browserZoom);
    });
    expect(browserZoom.defaultPrevented).toBe(false);
    expect(viewport()).toEqual(fitted);
  });

  test("the keyboard help names the zoom keys", () => {
    const { t } = renderCanvas();
    expect(t("canvas.a11y.help")).toContain("Plus und Minus zoomen");
    expect(document.body.textContent).toContain(t("canvas.a11y.help"));
  });
});

describe("the hint", () => {
  test.each([
    ["de", "Strg + Mausrad zum Zoomen"],
    ["en", "Ctrl + scroll to zoom"],
  ] as const)(
    "%s: a plain wheel shows it centred on the canvas, hidden from screen readers",
    (locale, text) => {
      const { t } = renderCanvas(locale);
      expect(hint()).toBeNull();
      wheel(pane());
      const shown = hint();
      expect(shown?.textContent).toBe(text);
      expect(t("canvas.wheelHint.ctrl")).toBe(text);
      expect(shown?.getAttribute("aria-hidden")).toBe("true");
      expect(shown?.dataset.wheelHint).toBe("shown");
      // Over the diagram area, centred, and out of the pointer's way: it never blocks the scroll.
      expect(shown?.parentElement).toBe(pane().closest(".react-flow")?.parentElement);
      expect(shown?.className).toContain("pointer-events-none");
      expect(shown?.className).toContain("items-center");
      expect(shown?.className).toContain("justify-center");
      // It fades, but not with reduced motion.
      expect(shown?.firstElementChild?.className).toContain("transition-opacity");
      expect(shown?.firstElementChild?.className).toContain("motion-reduce:transition-none");
    },
  );

  test.each([
    ["de", "⌘ + Scrollen zum Zoomen"],
    ["en", "⌘ + scroll to zoom"],
  ] as const)("%s: on an Apple platform it names ⌘", (locale, text) => {
    onApple();
    renderCanvas(locale);
    wheel(pane());
    expect(hint()?.textContent).toBe(text);
  });

  test("it shows for about 1.5 s, and not again for a few seconds", () => {
    renderCanvas();
    vi.useFakeTimers();
    wheel(pane());
    expect(hint()?.dataset.wheelHint).toBe("shown");
    // Scrolling on keeps it up, and does not start it again.
    act(() => vi.advanceTimersByTime(WHEEL_HINT_DURATION - 100));
    wheel(pane());
    expect(hint()?.dataset.wheelHint).toBe("shown");
    act(() => vi.advanceTimersByTime(100));
    expect(hint()?.dataset.wheelHint).toBe("leaving");
    expect(hint()?.firstElementChild?.className).toContain("opacity-0");
    act(() => vi.advanceTimersByTime(200));
    expect(hint()).toBeNull();
    // Within the pause a wheel still scrolls the page, without a hint.
    expect(wheel(pane()).defaultPrevented).toBe(false);
    expect(hint()).toBeNull();
    act(() => vi.advanceTimersByTime(WHEEL_HINT_PAUSE - WHEEL_HINT_DURATION - 200));
    wheel(pane());
    expect(hint()?.dataset.wheelHint).toBe("shown");
    expect(WHEEL_HINT_DURATION).toBe(1500);
    expect(WHEEL_HINT_PAUSE).toBeGreaterThanOrEqual(3000);
  });

  test("an unmounted canvas leaves no timer behind", () => {
    const { unmount } = renderCanvas();
    vi.useFakeTimers();
    wheel(pane());
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("BpmnView: the wheel scrolls the page", () => {
  /** The view with bpmn-js's wheel handling on (diagram-js 15.30 binds it at once, before on hover). */
  async function renderViewer(locale: Locale = "de", controls = false) {
    const rendered = await renderBpmnView(
      { xml: orderToCashXml, tasks: o2cTasks, controls },
      { locale },
    );
    const zoomScroll = rendered.viewer.get<ZoomScrollService & { toggle(enabled: boolean): void }>(
      "zoomScroll",
    );
    act(() => zoomScroll.toggle(true));
    const svg = rendered.container.querySelector<SVGSVGElement>(".djs-container > svg");
    if (!svg) throw new Error("no BPMN canvas");
    const moves = {
      scroll: vi.spyOn(zoomScroll as unknown as { scroll(delta: unknown): void }, "scroll"),
      zoom: vi.spyOn(zoomScroll as unknown as { zoom(delta: number): void }, "zoom"),
      step: vi.spyOn(zoomScroll, "stepZoom"),
    };
    return { ...rendered, svg, moves };
  }

  test("a plain wheel neither pans nor zooms the diagram and is not default-prevented", async () => {
    const { svg, moves } = await renderViewer();
    const event = wheel(svg);
    expect(event.defaultPrevented).toBe(false);
    expect(wheel(svg, { deltaY: -100, shiftKey: true }).defaultPrevented).toBe(false);
    expect(moves.scroll).not.toHaveBeenCalled();
    expect(moves.zoom).not.toHaveBeenCalled();
    expect(hint()?.textContent).toBe("Strg + Mausrad zum Zoomen");
    expect(hint()?.getAttribute("aria-hidden")).toBe("true");
  });

  test("Ctrl + wheel zooms (bpmn-js's own zoom) and is default-prevented; no hint", async () => {
    const { svg, moves } = await renderViewer("en");
    const event = wheel(svg, { deltaY: -100, ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(moves.zoom).toHaveBeenCalledTimes(1);
    expect(moves.scroll).not.toHaveBeenCalled();
    expect(hint()).toBeNull();
  });

  test("the hint in English, with ⌘ on an Apple platform", async () => {
    onApple();
    const { svg } = await renderViewer("en");
    wheel(svg);
    expect(hint()?.textContent).toBe("⌘ + scroll to zoom");
  });

  test("the keys + / - / 0 zoom while the focus is in the diagram, as the controls do", async () => {
    const { svg, moves, viewer, container } = await renderViewer("en", true);
    const canvas = viewer.get<CanvasService>("canvas");
    vi.spyOn(canvas, "getSize").mockReturnValue({ width: 620, height: 380 });
    const fit = vi.spyOn(canvas, "viewbox");
    fireEvent.keyDown(svg, { key: "+" });
    expect(moves.step).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(svg, { key: "-" });
    expect(moves.step).toHaveBeenLastCalledWith(-1);
    // From a task's focus button too.
    const task = container.querySelector<HTMLButtonElement>("button[data-bpmn-id]");
    expect(task).not.toBeNull();
    fit.mockClear();
    fireEvent.keyDown(task as HTMLButtonElement, { key: "0" });
    // The whole fit beside the zoom controls and around the task overlays.
    expect(fit).toHaveBeenCalledWith(
      expect.objectContaining({ width: expect.any(Number), height: expect.any(Number) }),
    );
    // Ctrl + plus stays the browser's page zoom; keys outside the diagram area do nothing.
    moves.step.mockClear();
    fireEvent.keyDown(svg, { key: "+", ctrlKey: true });
    const legend = container.querySelector("figcaption");
    expect(legend).not.toBeNull();
    fireEvent.keyDown(legend as HTMLElement, { key: "+" });
    expect(moves.step).not.toHaveBeenCalled();
    // The zoom buttons still zoom.
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(moves.step).toHaveBeenLastCalledWith(1);
  });
});
