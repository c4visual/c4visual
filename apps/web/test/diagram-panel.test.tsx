// The diagram panel of every view page: its canvas is as high as the diagram's first view
// needs and never higher than the window (`canvasHeight`, following the window as it resizes); a
// plain wheel over it scrolls the page, and "Präsentieren" keeps the wheel zoom. "Präsentieren" is
// the focus mode: only the diagram on the whole screen,
// with a floating bar (title and breadcrumb, + / − / „Alles einpassen“, „Legende“, „Präsentation
// beenden“), also where the browser refuses full screen; Esc ends it.
import { FIT_PADDING, READABLE_ZOOM } from "@c4visual/diagram-ui";
import type { ViewBox, ViewGraph, ViewNode } from "@c4visual/views";
import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { PresentationFrame, PresentButton } from "../src/features/views/presentation";
import {
  CANVAS_MIN_CAP,
  CANVAS_WINDOW_MARGIN,
  canvasHeight,
  DiagramPanel,
} from "../src/features/views/view-frame";
import { createI18n } from "../src/i18n";

function node(id: string, layout: ViewBox): ViewNode {
  return {
    id,
    element: id as ViewNode["element"],
    kind: "system",
    label: id,
    status: [],
    details: {},
    layout,
  };
}

/** A graph `width` × `height` large: a card in its top left and one in its bottom right corner. */
function graph(width: number, height: number, parts: Partial<ViewGraph> = {}): ViewGraph {
  return {
    type: "landscape",
    nodes: [
      node("element:a", { x: 0, y: 0, width: 160, height: 56 }),
      node("element:b", { x: width - 160, y: height - 56, width: 160, height: 56 }),
    ],
    edges: [],
    groups: [],
    badges: [],
    legend: [],
    layout: { width, height },
    ...parts,
  };
}

const LEGEND = 64;
/** The height a graph `height` high needs at `zoom`, the fit's padding included. */
const needs = (height: number, zoom = 1) => Math.ceil(height * zoom * (1 + FIT_PADDING));

describe("canvasHeight", () => {
  const DESKTOP = { width: 1920, height: 1080 };

  test("is what the graph needs at zoom 1, padding included, plus the legend row", () => {
    expect(canvasHeight(graph(800, 500), { window: DESKTOP })).toBe(needs(500));
    const withLegend = graph(800, 500, {
      legend: [{ facet: "kind", value: "system", label: { text: "System" } }],
    } as Partial<ViewGraph>);
    expect(canvasHeight(withLegend, { window: DESKTOP })).toBe(needs(500) + LEGEND);
    // A legend row the toolbar's toggle hid takes no room (#250).
    expect(canvasHeight(withLegend, { window: DESKTOP, legend: false })).toBe(needs(500));
  });

  test("a measured legend row takes its own height in place of the fixed row (#424)", () => {
    const withLegend = graph(800, 500, {
      legend: [{ facet: "kind", value: "system", label: { text: "System" } }],
    } as Partial<ViewGraph>);
    expect(canvasHeight(withLegend, { window: DESKTOP, legendHeight: 136 })).toBe(needs(500) + 136);
  });

  test("a map in a measured card fills it to its fit's height, no blank below (#250)", () => {
    // 1475 wide in a 994px card, no padding: the fit's zoom, never the window's 1920.
    const wide = graph(1475, 900);
    expect(canvasHeight(wide, { window: DESKTOP, width: 994, fitPadding: 0 })).toBe(
      Math.ceil(900 * (994 / 1475)),
    );
  });

  test("is never more than the window: its height minus the margin, 12px above and below", () => {
    expect(CANVAS_WINDOW_MARGIN).toBe(24);
    for (const size of [
      { width: 1280, height: 720 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ]) {
      // A graph higher than every window: the canvas takes the window, the graph is panned.
      expect(canvasHeight(graph(800, 2000), { window: size, min: 560 })).toBe(size.height - 24);
      // One that needs less keeps its own height.
      expect(canvasHeight(graph(800, 400), { window: size })).toBe(needs(400));
    }
  });

  test("a small window never shrinks a diagram below 420px, and the cap wins over the page's minimum", () => {
    expect(CANVAS_MIN_CAP).toBe(420);
    expect(canvasHeight(graph(800, 2000), { window: { width: 1024, height: 400 } })).toBe(420);
    expect(canvasHeight(graph(800, 2000), { window: { width: 1024, height: 300 }, min: 560 })).toBe(
      420,
    );
  });

  test("a small graph gets the page's minimum (240 by default)", () => {
    expect(canvasHeight(graph(300, 100), { window: DESKTOP })).toBe(240);
    expect(canvasHeight(graph(300, 100), { window: DESKTOP, min: 560 })).toBe(560);
  });

  test("a graph wider than the window starts smaller and needs less height: no blank band", () => {
    // 4000 wide in a 1920 window: the whole fit is at 1920 / (4000 × 1.08) = 0.44.
    const wide = graph(4000, 1000);
    const across = 1920 / (4000 * (1 + FIT_PADDING));
    expect(canvasHeight(wide, { window: DESKTOP })).toBe(needs(1000, across));
    // The landscape starts no smaller than the readable zoom: it needs that much height.
    expect(canvasHeight(wide, { window: DESKTOP, minFitZoom: READABLE_ZOOM })).toBe(
      needs(1000, READABLE_ZOOM),
    );
    // Never above zoom 1, whatever the minimum.
    expect(canvasHeight(graph(800, 500), { window: DESKTOP, minFitZoom: 3 })).toBe(needs(500));
  });

  test("a canvas whose width the page measured starts at that width's fit (the capability map)", () => {
    // 1800 wide in a 1600px panel of a 1920 window: the panel, not the window, sets the zoom.
    const wide = graph(1800, 500);
    const across = 1600 / (1800 * (1 + FIT_PADDING));
    expect(canvasHeight(wide, { window: DESKTOP, width: 1600 })).toBe(needs(500, across));
    expect(canvasHeight(wide, { window: DESKTOP })).toBe(
      needs(500, 1920 / (1800 * (1 + FIT_PADDING))),
    );
  });

  test("a graph whose height follows it is not capped by the window (the process map, #265)", () => {
    // 1600 wide, 3000 tall in a 1600px card: at its whole width (zoom 1) it needs 3000px; the
    // window's 1080 no longer caps it, so a fit never shrinks the map to the window's height.
    const tall = graph(1600, 3000);
    expect(canvasHeight(tall, { window: DESKTOP, width: 1600, fitPadding: 0 })).toBe(1080 - 24);
    expect(
      canvasHeight(tall, { window: DESKTOP, width: 1600, fitPadding: 0, uncapped: true }),
    ).toBe(3000);
    // A narrower card starts smaller: the height follows that zoom.
    expect(
      canvasHeight(tall, { window: DESKTOP, width: 1200, fitPadding: 0, uncapped: true }),
    ).toBe(Math.ceil(3000 * (1200 / 1600)));
  });

  test("without a window (no browser) the height is uncapped, at zoom 1", () => {
    expect(canvasHeight(graph(4000, 2000))).toBe(needs(2000));
    expect(canvasHeight(graph(300, 100), { min: 216 })).toBe(216);
  });

  test("an empty graph gets a default height", () => {
    const empty = graph(0, 0, { nodes: [], layout: undefined } as Partial<ViewGraph>);
    expect(canvasHeight(empty, { window: DESKTOP })).toBe(needs(480));
  });
});

describe("DiagramPanel", () => {
  const WINDOW = { width: window.innerWidth, height: window.innerHeight };

  function resizeWindow(width: number, height: number): void {
    act(() => {
      Object.assign(window, { innerWidth: width, innerHeight: height });
      window.dispatchEvent(new Event("resize"));
    });
  }

  afterEach(() => {
    Object.assign(window, { innerWidth: WINDOW.width, innerHeight: WINDOW.height });
    Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
    Reflect.deleteProperty(document, "exitFullscreen");
    Reflect.deleteProperty(document, "fullscreenEnabled");
    Reflect.deleteProperty(document, "fullscreenElement");
  });

  function renderPanel(
    view: ViewGraph,
    wrap: (panel: ReactNode) => ReactNode = (panel) => panel,
    extra: Partial<Parameters<typeof DiagramPanel>[0]> = {},
  ) {
    const i18n = createI18n("de");
    return render(
      <I18nextProvider i18n={i18n}>
        {wrap(
          <DiagramPanel
            graph={view}
            label="Landschaft"
            selection={null}
            onSelect={() => {}}
            minHeight={560}
            minFitZoom={READABLE_ZOOM}
            {...extra}
          />,
        )}
      </I18nextProvider>,
    );
  }

  test("the side sheet stands beside the frame, not inside it; the canvas stays mounted (#449)", () => {
    const view = graph(1200, 700);
    const row = (panel: ReactNode) => <div data-testid="row">{panel}</div>;
    const { rerender } = renderPanel(view, row);
    const frame = screen.getByRole("region", { name: "Landschaft" });
    const canvas = frame.querySelector(".c4v-canvas");
    const height = canvasBox().style.height;
    expect(canvas).not.toBeNull();
    expect(frame.nextElementSibling).toBeNull();
    const i18n = createI18n("de");
    const withSide = (side: ReactNode) => (
      <I18nextProvider i18n={i18n}>
        {row(
          <DiagramPanel
            graph={view}
            label="Landschaft"
            selection={null}
            onSelect={() => {}}
            minHeight={560}
            minFitZoom={READABLE_ZOOM}
            side={side}
          />,
        )}
      </I18nextProvider>
    );
    rerender(withSide(<aside aria-label="Details">ERP</aside>));
    const sheet = screen.getByRole("complementary", { name: "Details" });
    // The panel's next sibling in the page's row, outside the frame; the frame and its canvas are
    // the same elements, at the same height (the canvas only narrows and refits).
    expect(screen.getByRole("region", { name: "Landschaft" })).toBe(frame);
    expect(frame.contains(sheet)).toBe(false);
    expect(frame.nextElementSibling).toBe(sheet);
    expect(sheet.parentElement).toBe(screen.getByTestId("row"));
    expect(frame.querySelector(".c4v-canvas")).toBe(canvas);
    expect(canvasBox().style.height).toBe(height);
    rerender(withSide(undefined));
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(frame.querySelector(".c4v-canvas")).toBe(canvas);
  });

  test("toolbarEnd stands before „Legende“ at the right, toolbarBelow on a row of its own (#463)", () => {
    const view = graph(1200, 700, {
      legend: [{ facet: "kind", value: "system", label: { text: "System" } }],
    } as Partial<ViewGraph>);
    renderPanel(view, undefined, {
      toolbar: <button type="button">Reifegrad</button>,
      toolbarEnd: <button type="button">Einfärben nach</button>,
      toolbarBelow: <button type="button">Bereich</button>,
    });
    const frame = screen.getByRole("region", { name: "Landschaft" });
    const end = frame.querySelector("[data-toolbar-end]");
    const below = frame.querySelector("[data-toolbar-below]");
    expect(end?.className).toContain("ml-auto");
    expect(end?.className).toContain("justify-end");
    expect(
      within(end as HTMLElement)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Einfärben nach", "Legende"]);
    expect(within(below as HTMLElement).getByRole("button").textContent).toBe("Bereich");
    // The keyboard order follows the visual one: the first row, then the second.
    const order = ["Reifegrad", "Einfärben nach", "Legende", "Bereich"].map((name) =>
      within(frame).getByRole("button", { name }),
    );
    for (const [index, button] of order.slice(1).entries())
      expect(
        (order[index] as HTMLElement).compareDocumentPosition(button) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
  });

  test("without the new slots the toolbar row is as before: no second row, the old gap", () => {
    const view = graph(1200, 700, {
      legend: [{ facet: "kind", value: "system", label: { text: "System" } }],
    } as Partial<ViewGraph>);
    renderPanel(view, undefined, { toolbar: <span>Filter</span> });
    const frame = screen.getByRole("region", { name: "Landschaft" });
    expect(frame.querySelector("[data-toolbar-below]")).toBeNull();
    const end = frame.querySelector("[data-toolbar-end]");
    expect(end?.className).toBe("ml-auto flex flex-wrap items-center gap-3");
    expect(end?.previousElementSibling?.textContent).toBe("Filter");
  });

  test("a canvas that follows its graph's height measures its legend row (#424)", () => {
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          callbacks.push(callback);
        }
        observe() {
          for (const callback of callbacks) callback([], this as unknown as ResizeObserver);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute("data-view-legend") ? 136 : 0;
      },
    });
    try {
      const view = graph(800, 500, {
        legend: [{ facet: "kind", value: "system", label: { text: "System" } }],
      } as Partial<ViewGraph>);
      const { container } = renderPanel(view, undefined, { heightFollowsGraph: true });
      expect(container.querySelector("[data-view-legend]")).not.toBeNull();
      const body = container.querySelector<HTMLElement>("section > div[style]");
      expect(body?.style.height).toBe(
        `${canvasHeight(view, {
          min: 560,
          minFitZoom: READABLE_ZOOM,
          window: { width: window.innerWidth, height: window.innerHeight },
          uncapped: true,
          legendHeight: 136,
        })}px`,
      );
    } finally {
      if (offset !== undefined)
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", offset);
      vi.unstubAllGlobals();
    }
  });

  /** The browser grants full screen (`grant`) or refuses it; returns what is shown full screen. */
  function fullscreen(grant: boolean): { readonly shown: () => Element | null } {
    let shown: Element | null = null;
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => shown });
    HTMLElement.prototype.requestFullscreen = vi.fn(function (this: Element) {
      if (!grant) return Promise.reject(new TypeError("refused"));
      shown = this;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    document.exitFullscreen = vi.fn(() => {
      shown = null;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    return { shown: () => shown };
  }

  const LEGEND_GRAPH = graph(1200, 700, {
    legend: [{ facet: "kind", value: "system", label: { text: "System" } }],
  } as Partial<ViewGraph>);

  /** A view page: a KPI row and findings beside the panel, inside the presentation frame. */
  function renderPage(view: ViewGraph = LEGEND_GRAPH) {
    return renderPanel(
      view,
      (panel) => (
        <>
          <nav aria-label="Seitenleiste">
            <a href="#x">Landschaft</a>
          </nav>
          <PresentationFrame>
            <PresentButton />
            <section aria-label="Kennzahlen">KPI</section>
            {panel}
            <section aria-label="Auffälligkeiten">Befunde</section>
          </PresentationFrame>
        </>
      ),
      {
        toolbar: <span>Filter</span>,
        hint: "Klick: Details",
        side: <aside aria-label="Details">ERP</aside>,
        presentation: {
          title: "ERP",
          trail: (
            <nav aria-label="Pfad">
              <a href="#l">Landschaft</a>
            </nav>
          ),
        },
      },
    );
  }

  function bar(): HTMLElement {
    return screen.getByRole("group", { name: "Präsentationsleiste" });
  }

  /** The element whose height the canvas fills. */
  function canvasBox(): HTMLElement {
    const box = screen.getByRole("region", { name: "Landschaft" }).querySelector(".c4v-canvas");
    if (!(box?.parentElement instanceof HTMLElement)) throw new Error("no canvas");
    return box.parentElement;
  }

  function pane(): HTMLElement {
    const element = document.querySelector<HTMLElement>(".react-flow__pane");
    if (!element) throw new Error("no pane");
    return element;
  }

  function wheel(init: WheelEventInit = {}): Event {
    const event = createEvent.wheel(pane(), { deltaY: 100, ...init });
    act(() => {
      fireEvent(pane(), event);
    });
    return event;
  }

  test("the canvas fits the window at 1280×720, 1440×900 and 1920×1080, and follows a resize", () => {
    resizeWindow(1280, 720);
    renderPanel(graph(1600, 2000));
    expect(canvasBox().style.height).toBe("696px");
    resizeWindow(1440, 900);
    expect(canvasBox().style.height).toBe("876px");
    resizeWindow(1920, 1080);
    expect(canvasBox().style.height).toBe("1056px");
    // A small window: 420px at least.
    resizeWindow(800, 360);
    expect(canvasBox().style.height).toBe("420px");
  });

  test("a diagram that needs less than the window keeps its own height", () => {
    resizeWindow(1920, 1080);
    renderPanel(graph(1200, 700));
    expect(canvasBox().style.height).toBe(`${needs(700)}px`);
  });

  test("a plain wheel over the diagram scrolls the page and shows the hint; Ctrl + wheel zooms", () => {
    renderPanel(graph(1200, 700));
    const viewport = () =>
      document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
    const before = viewport();
    expect(wheel().defaultPrevented).toBe(false);
    expect(viewport()).toBe(before);
    expect(document.querySelector("[data-wheel-hint]")?.textContent).toBe(
      "Strg + Mausrad zum Zoomen",
    );
    expect(wheel({ deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
  });

  test("Präsentieren keeps the wheel zoom: a plain wheel zooms, without a hint", async () => {
    const screenState = fullscreen(true);
    renderPanel(graph(1200, 700), (panel) => (
      <PresentationFrame>
        <PresentButton />
        {panel}
      </PresentationFrame>
    ));
    // On the page the wheel scrolls.
    expect(wheel().defaultPrevented).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Präsentieren" }));
    });
    expect(screenState.shown()).not.toBeNull();
    expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(true);
    // Back on the page it scrolls again.
    await act(async () => {
      fireEvent.click(within(bar()).getByRole("button", { name: "Präsentation beenden" }));
    });
    expect(screenState.shown()).toBeNull();
    expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(false);
  });

  test("Präsentieren is the focus mode: the diagram alone on the whole screen, with its bar", async () => {
    resizeWindow(1920, 1080);
    const screenState = fullscreen(true);
    renderPage();
    const panel = screen.getByRole("region", { name: "Landschaft" });
    // On the page: the filter row, the hint, the details sheet, the legend row and the controls.
    expect(screen.getByText("Filter")).toBeDefined();
    expect(panel.querySelector(".react-flow__controls")).not.toBeNull();
    expect(canvasBox().style.height).not.toBe("");
    const start = screen.getByRole("button", { name: "Präsentieren" });
    start.focus();
    await act(async () => {
      fireEvent.click(start);
    });
    const frame = document.querySelector<HTMLElement>("[data-presenting]");
    expect(screenState.shown()).toBe(frame);
    // The page's other content is hidden; the panel shows itself over the whole screen.
    const content = frame?.querySelector("[data-presented-content]");
    expect(content?.classList.contains("invisible")).toBe(true);
    expect(frame?.classList.contains("invisible")).toBe(false);
    expect(panel.dataset.focusMode).toBe("true");
    for (const name of ["visible", "fixed", "inset-0"]) {
      expect(panel.classList.contains(name)).toBe(true);
    }
    expect(panel.classList.contains("rounded-xl")).toBe(false);
    // Only the canvas: no filter row, hint, details, legend row, minimap or own zoom controls.
    expect(screen.queryByText("Filter")).toBeNull();
    expect(screen.queryByText("Klick: Details")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Details" })).toBeNull();
    expect(panel.querySelector(".react-flow__controls")).toBeNull();
    expect(panel.querySelector(".react-flow__minimap")).toBeNull();
    expect(screen.queryByRole("region", { name: "Legende" })).toBeNull();
    // The canvas fills the panel instead of its page height.
    expect(canvasBox().style.height).toBe("");
    // The bar: the breadcrumb and title, the zoom, the legend and the end, which has the focus.
    const controls = within(bar());
    expect(controls.getByRole("navigation", { name: "Pfad" })).toBeDefined();
    expect(controls.getByRole("heading", { name: "ERP" })).toBeDefined();
    for (const name of ["Vergrößern", "Verkleinern", "Alles einpassen"]) {
      expect(controls.getByRole("button", { name })).toBeDefined();
    }
    expect(
      controls.getByRole("button", { name: "Alles einpassen" }).querySelector("[data-icon]"),
    ).not.toBeNull();
    const end = controls.getByRole("button", { name: "Präsentation beenden" });
    expect(document.activeElement).toBe(end);
    // „Legende“ shows the legend as an overlay, and hides it again.
    const legend = controls.getByRole("button", { name: "Legende" });
    expect(legend.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(legend);
    expect(legend.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("region", { name: "Legende" }).textContent).toContain("System");
    fireEvent.click(legend);
    expect(screen.queryByRole("region", { name: "Legende" })).toBeNull();
    // Ended, the page is back as it was, and the focus returns to „Präsentieren“.
    await act(async () => {
      fireEvent.click(end);
    });
    expect(screenState.shown()).toBeNull();
    expect(panel.dataset.focusMode).toBeUndefined();
    expect(content?.classList.contains("invisible")).toBe(false);
    expect(screen.getByText("Filter")).toBeDefined();
    expect(screen.getByRole("complementary", { name: "Details" })).toBeDefined();
    expect(canvasBox().style.height).not.toBe("");
    expect(document.activeElement).toBe(start);
  });

  test("where the browser refuses full screen, the focus layout applies in the window; Esc ends it", async () => {
    const screenState = fullscreen(false);
    renderPage(graph(1200, 700));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Präsentieren" }));
    });
    expect(screenState.shown()).toBeNull();
    const panel = screen.getByRole("region", { name: "Landschaft" });
    expect(panel.dataset.focusMode).toBe("true");
    // The rest of the app stays under the diagram, out of reach; a view without legend has no
    // „Legende“.
    const sidebar = document.querySelector("nav[aria-label='Seitenleiste']");
    expect(sidebar?.hasAttribute("inert")).toBe(true);
    expect(within(bar()).queryByRole("button", { name: "Legende" })).toBeNull();
    expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(true);
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(panel.dataset.focusMode).toBeUndefined();
    expect(sidebar?.hasAttribute("inert")).toBe(false);
    expect(screen.queryByRole("group", { name: "Präsentationsleiste" })).toBeNull();
  });

  test("leaving full screen with the browser's Esc ends the focus mode", async () => {
    const screenState = fullscreen(true);
    renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Präsentieren" }));
    });
    expect(screenState.shown()).not.toBeNull();
    await act(async () => {
      await document.exitFullscreen();
    });
    expect(screen.getByRole("region", { name: "Landschaft" }).dataset.focusMode).toBeUndefined();
  });
});
