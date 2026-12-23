/// <reference path="./css.d.ts" />
import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-js.css";
import "./bpmn-view.css";
import NavigatedViewer from "bpmn-js/lib/NavigatedViewer";
import {
  type CSSProperties,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { Translate } from "../canvas/vocabulary";
import { FitAllIcon } from "../shared/fit-icon";
import { isZoomWheel, usePageWheel, WheelHint, zoomKey } from "../shared/page-wheel";
import { browserIsApple } from "../shared/platform";
import { exportBpmnSvg } from "./export-svg";
import { type FitRoom, fitWhole, initialViewport, roomFor } from "./initial-viewport";
import {
  type ModelerTranslate,
  modelerTranslate,
  modelerTranslateModule,
} from "./modeler-translate";
import { type BpmnImportedDiagram, useBpmnOverlayLayer } from "./overlay-layer";
import type { BpmnTaskInfoMap, BpmnViewHandle, BpmnViewProps } from "./types";
import { layoutViewerLabels, viewerLabelFont } from "./viewer-label-layout";
import {
  BPMN_DETAIL_MIN_ZOOM,
  BPMN_SCROLL_PADDING,
  bpmnRendererOptions,
  bpmnTextRendererOptions,
} from "./viewer-options";
import type {
  BpmnJsInstance,
  CanvasService,
  ElementRegistryService,
  EventBusService,
  OverlaysService,
  ViewerElement,
  ZoomScrollService,
} from "./viewer-services";

const NO_TASKS: BpmnTaskInfoMap = {};
const NO_IDS: readonly string[] = [];

/**
 * A BPMN process in the bpmn-js NavigatedViewer (pan and zoom) with system and data badges per
 * task, finding chips and card colours, a "not linked" marker on unmapped tasks and a highlight
 * API for the journey pane.
 *
 * Presentation only: `tasks` carries the resolved labels. The XML is imported again only when
 * `xml` changes; `tasks`, `changes` and `highlighted` update the overlays and markers in place.
 * `scrollToHighlighted` pans a new highlight into view without changing the zoom. Below
 * `BPMN_DETAIL_MIN_ZOOM` the overlays leave out the system chips and data lines.
 * A plain wheel over the diagram scrolls the page and never pans or zooms the diagram
 * (`shared/page-wheel.tsx`): Ctrl + wheel (⌘ on Apple platforms), a pinch, the controls and the
 * keys + / − / 0 zoom; dragging pans. `changes` (the proposal review) marks changed elements with
 * neutral chips and a `text` outline; `details` (the removed tasks the page lists) sit between the
 * diagram and the legend. The viewer's one additional module is the Modeler's `translate` service,
 * for the title of the drill-down button on collapsed sub-processes; a language switch retitles the
 * buttons in place. The bpmn.io watermark stays visible (bpmn.io license, ADR-0014).
 */
export function BpmnView({
  xml,
  ref,
  tasks = NO_TASKS,
  showSystemNames,
  changes,
  details,
  diagramClassName,
  highlighted = NO_IDS,
  onTaskHover,
  onTaskSelect,
  onImported,
  onError,
  legend = true,
  controls = false,
  minFitZoom,
  fitTop,
  fitMaxZoom,
  refitOnResize = false,
  wheel = "page",
  scrollToHighlighted = false,
  label,
  className,
}: BpmnViewProps) {
  const { t, i18n } = useTranslation("ui");
  // The `ui` texts of the current language for bpmn-js's translate service: the viewer lives as
  // long as the view, so its service reads the latest `t`.
  const textRef = useRef(t as unknown as Translate);
  useLayoutEffect(() => {
    textRef.current = t as unknown as Translate;
  });
  const hostRef = useRef<HTMLDivElement>(null);
  const figureRef = useRef<HTMLElement>(null);
  /** The diagram area: the viewer's host and the controls. */
  const areaRef = useRef<HTMLDivElement>(null);
  const wheelHint = usePageWheel(areaRef, wheel === "page");
  const viewerRef = useRef<NavigatedViewer | null>(null);
  const importChain = useRef<Promise<void>>(Promise.resolve());
  const fit = useRef<FitState>({
    pending: false,
    minimum: minFitZoom,
    room: undefined,
    maxZoom: fitMaxZoom,
    refit: refitOnResize,
    follow: false,
    own: false,
  });
  useLayoutEffect(() => {
    fit.current.minimum = minFitZoom;
    // What a whole fit keeps free: beside the zoom controls, around the task overlays, under an
    // overlay at the top (the presentation bar).
    fit.current.room = roomFor(controls, Object.keys(tasks).length > 0, fitTop ?? 0);
    fit.current.maxZoom = fitMaxZoom;
    fit.current.refit = refitOnResize;
  });
  // The latest callbacks, so new function props never re-create the viewer or re-import.
  const callbacks = useRef({ onImported, onError });
  useLayoutEffect(() => {
    callbacks.current = { onImported, onError };
  });

  const [diagram, setDiagram] = useState<
    | (BpmnImportedDiagram & { readonly xml: string; place: ReturnType<typeof layoutViewerLabels> })
    | null
  >(null);
  const [failed, setFailed] = useState(false);
  // Overlays, markers, focus buttons, hover and click, legend: shared with the modeler.
  const layer = useBpmnOverlayLayer(diagram, {
    tasks,
    highlighted,
    changes,
    onTaskHover,
    onTaskSelect,
    showSystemNames,
    detailMinZoom: BPMN_DETAIL_MIN_ZOOM,
  });

  // A presentation starts or ends (`fitMaxZoom`, `refitOnResize`): the diagram is fitted to its
  // new room at once, and at the next resizes (the full screen arriving or leaving) until the user
  // zooms or pans. The room at the top alone (`fitTop`: the presentation bar growing by a status
  // line) refits only while the diagram still follows its fit, so the presenter's zoom and pan
  // stay (#427). The viewer and its import stay (no remount, no re-import).
  const fitMode = `${fitMaxZoom ?? 1} ${refitOnResize}`;
  const fitRoom = fitTop ?? 0;
  const shownFit = useRef({ mode: fitMode, room: fitRoom });
  useLayoutEffect(() => {
    const shown = shownFit.current;
    if (shown.mode === fitMode && shown.room === fitRoom) return;
    const modeChanged = shown.mode !== fitMode;
    shownFit.current = { mode: fitMode, room: fitRoom };
    // Before the first import the import's own fit takes the new options.
    const viewer = diagram?.instance;
    if (viewer === undefined || viewer !== viewerRef.current) return;
    if (modeChanged) fit.current.follow = true;
    else if (!fit.current.follow) return;
    viewer.get<CanvasService>("canvas").resized();
    fitStart(viewer, fit.current);
  }, [fitMode, fitRoom, diagram]);

  // Measure the committed overlay rows again when their text, visibility or plane changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these values affect the rendered bounds of a slot
  useLayoutEffect(() => {
    if (!diagram?.place || !layer.ready) return;
    const update = () => diagram.place?.(layer.slots);
    update();
    const bus = diagram.instance.get<EventBusService>("eventBus");
    bus.on("root.set", update);
    return () => bus.off("root.set", update);
  }, [
    diagram,
    layer.ready,
    layer.slots,
    layer.overlays,
    layer.details,
    showSystemNames,
    i18n.resolvedLanguage,
  ]);

  // Value semantics prevent callback refs that publish a handle to parent state from looping on
  // equivalent fresh task maps/callbacks. Selection callbacks and camera pan are not export data.
  const exportKey = JSON.stringify([
    Object.keys(tasks)
      .sort()
      .map((id) => {
        const task = tasks[id];
        return [
          id,
          task?.mapped,
          task?.systems.map(({ label }) => label),
          task?.data.map(({ label, access }) => [label, access]),
          task?.findings?.map(({ label, severity, code }) => [label, severity, code]) ?? [],
          task?.linkedProcess?.label,
        ];
      }),
    changes?.against,
    Object.keys(changes?.elements ?? {})
      .sort()
      .map((id) => [id, [...new Set(changes?.elements[id])].sort()]),
    [...new Set(highlighted)].sort(),
    i18n.resolvedLanguage,
    legend,
    layer.details,
    showSystemNames,
  ]);
  const ready = !failed && diagram?.xml === xml && layer.ready;
  const currentExport = useRef<{ diagram: BpmnImportedDiagram; key: string; xml: string } | null>(
    null,
  );
  useLayoutEffect(() => {
    currentExport.current = ready && diagram !== null ? { diagram, key: exportKey, xml } : null;
  });
  useLayoutEffect(
    () => () => {
      currentExport.current = null;
    },
    [],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `exportKey` stamps the semantic input values, while diagram stamps the imported SVG and its slots.
  const exportHandle = useMemo<BpmnViewHandle | null>(() => {
    if (!ready || diagram === null) return null;
    const key = exportKey;
    const current = () =>
      currentExport.current?.diagram === diagram &&
      currentExport.current.key === key &&
      currentExport.current.xml === xml &&
      viewerRef.current === diagram.instance &&
      hostRef.current !== null &&
      !(diagram.instance.get<CanvasService>("canvas").viewbox().scale < BPMN_DETAIL_MIN_ZOOM) ===
        layer.details;
    return {
      zoomIn: () => zoomStep(viewerRef.current, 1),
      zoomOut: () => zoomStep(viewerRef.current, -1),
      fit: () => fitAll(viewerRef.current, fit.current),
      saveSVG: async (options) => {
        const host = hostRef.current;
        if (host === null || !current())
          throw new Error("The BPMN export source is no longer ready");
        return exportBpmnSvg(
          {
            viewer: diagram.instance as NavigatedViewer,
            host,
            legend: legend
              ? (figureRef.current?.querySelector<HTMLElement>(":scope > figcaption > ul") ?? null)
              : null,
            slots: layer.slots,
            overlays: layer.overlays,
            highlighted,
            current,
          },
          options,
        );
      },
    };
  }, [diagram, ready, exportKey]);
  useImperativeHandle<BpmnViewHandle | null, BpmnViewHandle | null>(ref, () => exportHandle, [
    exportHandle,
  ]);

  // `wheel="zoom"`: a plain wheel zooms at the pointer as Ctrl + wheel does (bpmn-js would pan),
  // and never scrolls the page under the presented diagram. Ctrl + wheel stays bpmn-js's own.
  useEffect(() => {
    const area = areaRef.current;
    if (area === null || wheel !== "zoom") return;
    const apple = browserIsApple();
    const onWheel = (event: WheelEvent) => {
      const viewer = viewerRef.current;
      const host = hostRef.current;
      if (isZoomWheel(event, apple) || viewer === null || host === null) return;
      event.preventDefault();
      event.stopPropagation();
      const box = host.getBoundingClientRect();
      // diagram-js's own zoom wheel: its scale (0.75) and factor per delta mode.
      const factor = -0.75 * (event.deltaMode === 0 ? 0.02 : 0.32);
      const delta = Math.hypot(event.deltaX, event.deltaY) * Math.sign(event.deltaY) * factor;
      viewer
        .get<ZoomScrollService>("zoomScroll")
        .zoom(delta, { x: event.clientX - box.left, y: event.clientY - box.top });
    };
    area.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => area.removeEventListener("wheel", onWheel, { capture: true });
  }, [wheel]);

  // Opt-in: a new highlight (or a new diagram with one) pans its first element on the shown plane
  // into view at the current zoom; an element already in view stays where it is.
  const highlightOrder = highlighted.join("\n");
  useEffect(() => {
    if (!scrollToHighlighted || diagram === null || highlightOrder === "") return;
    const canvas = diagram.instance.get<CanvasService>("canvas");
    const { width, height } = canvas.getSize();
    if (width <= 0 || height <= 0) return;
    const registry = diagram.instance.get<ElementRegistryService>("elementRegistry");
    const shown = canvas.getRootElement();
    const first = highlightOrder
      .split("\n")
      .find((id) => registry.get(id) !== undefined && canvas.findRoot(id) === shown);
    if (first === undefined) return;
    // diagram-js announces a viewbox change also when the element is already in view: only a
    // real pan ends the following, so a presented diagram still refits on resize (#427).
    const before = canvas.viewbox();
    ownChange(fit.current, () => canvas.scrollToElement(first, BPMN_SCROLL_PADDING));
    const after = canvas.viewbox();
    if (after.x !== before.x || after.y !== before.y || after.scale !== before.scale)
      fit.current.follow = false;
  }, [diagram, highlightOrder, scrollToHighlighted]);

  // One viewer per mounted view.
  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    const viewerT: Translate = (key, options) => String(textRef.current(key, options));
    const viewer = new NavigatedViewer({
      container: host,
      bpmnRenderer: bpmnRendererOptions,
      textRenderer: bpmnTextRendererOptions,
      additionalModules: [modelerTranslateModule(viewerT)],
    });
    viewerRef.current = viewer;

    // A view mounted while hidden (size 0) fits the diagram once it gets a size; one that follows
    // its size (`refitOnResize`, a presentation started or ended) fits it again.
    const canvas = viewer.get<CanvasService>("canvas");
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            canvas.resized();
            if (fit.current.pending || fit.current.follow) fitStart(viewer, fit.current);
          });
    observer?.observe(host);
    // The user's zoom or pan (controls, keys, wheel, drag, a focus pan) ends the following.
    const bus = viewer.get<EventBusService>("eventBus");
    const onViewboxChanging = () => {
      if (!fit.current.own) fit.current.follow = false;
    };
    bus.on("canvas.viewbox.changing", onViewboxChanging);

    return () => {
      bus.off("canvas.viewbox.changing", onViewboxChanging);
      observer?.disconnect();
      viewerRef.current = null;
      setDiagram(null);
      viewer.destroy();
    };
  }, []);

  // Import, serialised so a slow parse never overwrites a newer diagram.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (viewer === null) return;
    let current = true;
    const run = async () => {
      if (!current) return;
      try {
        // bpmn-js measures on import. A failed webfont still permits the configured fallback.
        await document.fonts?.load?.(viewerLabelFont).catch(() => undefined);
        if (!current || viewer !== viewerRef.current) return;
        const { warnings } = await viewer.importXML(xml);
        if (!current || viewer !== viewerRef.current) return;
        const place = layoutViewerLabels(viewer);
        fit.current.follow = fit.current.refit;
        fitStart(viewer, fit.current);
        setFailed(false);
        setDiagram({ instance: viewer, xml, place });
        callbacks.current.onImported?.({ warnings });
      } catch (error) {
        if (!current || viewer !== viewerRef.current) return;
        setDiagram(null);
        setFailed(true);
        callbacks.current.onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    };
    importChain.current = importChain.current.then(run);
    return () => {
      current = false;
    };
  }, [xml]);

  // bpmn-js sets a drill-down button's title when it adds the button (on import): a language
  // switch sets the titles again, as bpmn-js words them ("Open {element}", name or id).
  useEffect(() => {
    if (diagram === null) return;
    retitleDrilldowns(
      diagram.instance.get<OverlaysService>("overlays"),
      modelerTranslate(t as unknown as Translate),
    );
  }, [diagram, t]);

  return (
    <figure
      ref={figureRef}
      aria-label={label ?? t("bpmn.diagram")}
      className={join(
        "c4v-bpmn isolate m-0 flex h-full min-h-80 flex-col bg-surface font-sans",
        className,
      )}
      // An overlay at the top (the presentation bar) moves bpmn-js's drill-down breadcrumb below
      // it, so a sub-process's way back stays visible and clickable (#427).
      {...(fitTop === undefined
        ? {}
        : { style: { "--bpmn-fit-top": `${fitTop}px` } as CSSProperties })}
      onFocusCapture={(event) => {
        if (!controls && !refitOnResize && !(Number.isFinite(minFitZoom) && (minFitZoom ?? 0) > 0))
          return;
        const target = event.target;
        if (!(target instanceof HTMLButtonElement) || !hostRef.current?.contains(target)) return;
        const id = target.dataset.bpmnId;
        const viewer = viewerRef.current;
        if (id === undefined || viewer === null) return;
        // A clipped HTML overlay can be focused while its task is outside the SVG viewport.
        // Keep the HTML canvas at its origin and pan the real diagram instead: browser-native
        // overflow scrolling would move overlays/watermark independently of the SVG viewbox.
        const htmlCanvas = target.closest<HTMLElement>(".djs-container");
        if (htmlCanvas !== null) {
          htmlCanvas.scrollLeft = 0;
          htmlCanvas.scrollTop = 0;
        }
        viewer.get<CanvasService>("canvas").scrollToElement(id, BPMN_SCROLL_PADDING);
      }}
      onKeyDown={(event) => {
        // + / − / 0 zoom while the focus is in the diagram (the canvas, a task, a control).
        const zoom = zoomKey(event);
        const viewer = viewerRef.current;
        const target = event.target;
        if (zoom === undefined || viewer === null || diagram === null || failed) return;
        if (!(target instanceof Node) || !areaRef.current?.contains(target)) return;
        event.preventDefault();
        if (zoom === "fit") fitAll(viewer, fit.current);
        else zoomStep(viewer, zoom === "in" ? 1 : -1);
      }}
    >
      <div ref={areaRef} className={join("relative min-h-0 flex-1", diagramClassName)}>
        <div
          ref={hostRef}
          aria-hidden={failed ? "true" : undefined}
          className={join("absolute inset-0", failed ? "invisible" : undefined)}
        />
        {controls && diagram !== null && !failed ? (
          <div className="absolute bottom-3 left-3 z-10 flex flex-col overflow-hidden rounded-lg border border-border-control bg-surface text-text-2 shadow-sm">
            {(
              [
                ["zoomIn", "+"],
                ["zoomOut", "−"],
                ["fitView", "fit"],
              ] as const
            ).map(([action, icon]) => (
              <button
                key={action}
                type="button"
                aria-label={t(`canvas.controls.${action}`)}
                title={t(`canvas.controls.${action}`)}
                className="flex size-10 items-center justify-center border-b border-border last:border-b-0 hover:bg-surface-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                onClick={() => {
                  const viewer = viewerRef.current;
                  if (action === "fitView") fitAll(viewer, fit.current);
                  else zoomStep(viewer, action === "zoomIn" ? 1 : -1);
                }}
              >
                {icon === "fit" ? (
                  <FitAllIcon className="size-4" />
                ) : (
                  <span aria-hidden="true" className="text-xl leading-none">
                    {icon}
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : null}
        {failed ? (
          <p
            role="alert"
            className="absolute inset-x-0 top-0 m-4 rounded-lg border border-error-line bg-error-bg p-3 text-sm text-error-text"
          >
            {t("bpmn.error")}
          </p>
        ) : null}
        <WheelHint phase={wheelHint} />
      </div>
      {details}
      {legend && !failed ? (
        <figcaption className="border-t border-border">{layer.legend}</figcaption>
      ) : null}
      {layer.portals}
    </figure>
  );
}

/** A drill-down overlay of bpmn-js: the button on a collapsed sub-process and its shape. */
interface DrilldownOverlay {
  readonly html?: unknown;
  readonly element?: ViewerElement;
}

/** Sets the title of every drill-down button with `translate`, as bpmn-js's drilldown does. */
function retitleDrilldowns(overlays: OverlaysService, translate: ModelerTranslate): void {
  for (const overlay of overlays.get({ type: "drilldown" }) as readonly DrilldownOverlay[]) {
    const { html, element } = overlay;
    if (!(html instanceof Element) || element === undefined) continue;
    const business = element.businessObject as { name?: string; id?: string } | undefined;
    const name = business?.name || business?.id || element.id;
    html.setAttribute("title", translate("Open {element}", { element: name }));
  }
}

/** How the view fits its diagram: the props of the last render and its own fit's state. */
interface FitState {
  /** No fit could run yet (the view had no size): the next resize fits. */
  pending: boolean;
  /** `minFitZoom`. */
  minimum: number | undefined;
  /** What a whole fit keeps free (`roomFor`). */
  room: FitRoom | undefined;
  /** `fitMaxZoom`. */
  maxZoom: number | undefined;
  /** `refitOnResize`. */
  refit: boolean;
  /** A resize fits again: until the user zooms or pans. */
  follow: boolean;
  /** The view's own fit is changing the viewbox (not the user's zoom or pan). */
  own: boolean;
}

/** Runs `change` as the view's own viewbox change. */
function ownChange<T>(state: FitState, change: () => T): T {
  state.own = true;
  try {
    return change();
  } finally {
    state.own = false;
  }
}

/** The start view (`initialViewport`): after an import, a resize it waited for or follows. */
function fitStart(viewer: BpmnJsInstance, state: FitState): void {
  state.pending = !ownChange(state, () =>
    initialViewport(viewer, state.minimum, state.room, state.maxZoom),
  );
}

/**
 * The whole diagram, clear of the room (the fit control, the key 0, the handle's `fit`); a view
 * that follows its size (`refitOnResize`) follows it again. Without a size yet (hidden, jsdom) the
 * next resize fits.
 */
function fitAll(viewer: NavigatedViewer | null, state: FitState): void {
  if (viewer === null) return;
  const canvas = viewer.get<CanvasService>("canvas");
  const { width, height } = canvas.getSize();
  if (width <= 0 || height <= 0) {
    state.pending = true;
    return;
  }
  ownChange(state, () => fitWhole(canvas, state.room, state.maxZoom));
  state.pending = false;
  state.follow = state.refit;
}

/** One zoom step in (1) or out (-1), as the controls; the user's, so a resize keeps it. */
function zoomStep(viewer: NavigatedViewer | null, step: 1 | -1): void {
  viewer?.get<ZoomScrollService>("zoomScroll").stepZoom(step);
}

function join(...classes: ReadonlyArray<string | undefined>): string {
  return classes.filter((name) => name !== undefined && name !== "").join(" ");
}
