/**
 * What every view page shares: the loading and failure messages of the compiled model and of the
 * derived view, the diagram panel (ViewCanvas sized to its graph) and navigation to the views.
 */

import { ROUTES, roleAllows } from "@c4visual/api-contract";
import {
  FIT_PADDING,
  FitAllIcon,
  type FitFill,
  LegendToggle,
  PRESENT_FIT_MAX_ZOOM,
  ViewCanvas,
  type ViewCanvasHandle,
  ViewLegend,
  viewBounds,
} from "@c4visual/diagram-ui";
import type { ElementKey } from "@c4visual/model";
import type { ViewGraph } from "@c4visual/views";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { ApiRequestError, useRefs, useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useWindowSize, type WindowSize } from "../../lib/window-size";
import { readPreference, writePreference } from "../../preferences/storage";
import { DemoLoadAction } from "../demo/demo-load-dialog";
import { useImport } from "../import/import-provider";
import type { LandscapeSearch } from "../landscape/landscape-search";
import { StartWorkspaceAction } from "../start/start-workspace-dialog";
import { useUpload } from "../upload/upload-provider";
import { usePresentationEnd, usePresenting } from "./presentation";
import { PanelMessage } from "./ui/panel";
import { ViewDeriveError } from "./worker/client";

/**
 * The message for a model or view that is loading or failed; `null` when there is data. A ref
 * without a model adds the switch to Key-User or Expert mode for roles that may upload there but
 * sit in Management mode, which hides the upload. With `offerDemo` (the landscape),
 * an admin of a repository without refs gets "Beispielunternehmen laden" under that text, in
 * every mode, and beside it an Expert or admin gets "Eigenes Unternehmen anlegen"
 * while `main` has no commit; others see the text unchanged. Whoever is offered the catalog import
 * on an empty `main` (Experts and admins in Expert mode) also reads the three ways to
 * start: the spreadsheet import, the upload of a zip, and the editor's "Neue Datei". Not on a
 * missing scenario: the import starts `main` alone (`startsWorkspace`).
 */
export function StateMessage(props: {
  readonly loading: boolean;
  readonly error: unknown;
  /** Which step is loading: the model from the server, or the view in the worker. */
  readonly step: "model" | "view";
  /**
   * The empty landscape: offers the demo load to admins of an empty repository, and "Eigenes
   * Unternehmen anlegen" to Experts and admins while `main` has no commit.
   */
  readonly offerDemo?: boolean;
  /** The URL ref; a missing non-main ref is not an empty installation. */
  readonly currentRef?: string;
}) {
  const { t } = useTranslation();
  const { hiddenByMode } = useUpload();
  const canStart = useImport().startsWorkspace;
  const refs = useRefs();
  if (props.error !== null && props.error !== undefined) {
    const key = errorKey(props.error);
    if (
      key === "explore.state.noModel" &&
      props.currentRef !== undefined &&
      props.currentRef !== "main" &&
      !(refs.isSuccess && refs.data.refs.length === 0)
    ) {
      return (
        <PanelMessage
          action={
            <Link
              to="/r/$ref/landscape"
              params={{ ref: "main" }}
              search={{ compare: undefined }}
              className="text-accent underline"
            >
              {t("editor.readOnly.toMain")}
            </Link>
          }
        >
          {t("editor.state.notFound", { ref: props.currentRef })}
        </PanelMessage>
      );
    }
    return (
      <PanelMessage
        action={
          props.offerDemo === true && key === "explore.state.noModel" ? (
            <>
              <div className="flex flex-wrap gap-2 empty:hidden">
                <DemoLoadAction />
                <StartWorkspaceAction />
              </div>
              <AreasHint />
            </>
          ) : undefined
        }
      >
        {t(key)}
        {key === "explore.state.noModel" && hiddenByMode && <> {t("review.upload.switchMode")}</>}
        {key === "explore.state.noModel" && canStart && <> {t("explore.state.noModelStart")}</>}
      </PanelMessage>
    );
  }
  if (props.loading) {
    return (
      <PanelMessage>
        {props.step === "model" ? (
          <span role="status">{t("explore.state.loading")}</span>
        ) : (
          <ComputingStatus />
        )}
      </PanelMessage>
    );
  }
  return null;
}

/** A new install shows everything there is. Its admin is told here that this can be less; with the first content the message is gone by itself. */
function AreasHint() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  if (!roleAllows(ROUTES.areas.role, session?.role) || session?.publicDemo === true) return null;
  return (
    <p className="m-0 text-sm text-text-3">
      {t("explore.state.noModelAreas")}{" "}
      <Link to="/admin/areas" className="text-accent underline">
        {t("explore.state.noModelAreasLink")}
      </Link>
    </p>
  );
}

/** From this second on, "Ansicht wird berechnet …" also says how long it has been at it. */
const ELAPSED_FROM_SECONDS = 2;

/**
 * "Ansicht wird berechnet …", and from the third second on the seconds it has taken: the
 * landscape of a large company takes several seconds to lay out, and a text that stands still
 * reads as hung. The seconds count from when the status appeared; a parent that shows it for one
 * computation after another gives each its own `key`. Screen readers hear the sentence once, not
 * the count (the seconds are `aria-hidden`).
 */
export function ComputingStatus(props: { readonly className?: string }) {
  const { t } = useTranslation();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span role="status" className={props.className}>
      {t("explore.state.deriving")}
      {seconds >= ELAPSED_FROM_SECONDS && (
        <span aria-hidden="true"> {t("explore.state.elapsed", { seconds })}</span>
      )}
    </span>
  );
}

/** The header row of a diagram panel that holds controls (the landscape's filter bar). */
const TOOLBAR_ROW = "flex flex-wrap items-center gap-2 border-border border-b px-[18px] py-3";

function errorKey(error: unknown) {
  if (error instanceof ApiRequestError && error.code === "ref_not_found") {
    return "explore.state.noModel" as const;
  }
  if (
    error instanceof ViewDeriveError &&
    (error.code === "focusNotFound" || error.code === "focusKind")
  ) {
    return "explore.state.notFound" as const;
  }
  return "explore.state.failed" as const;
}

/** The room a canvas leaves in the window it fits: 12px above and below it. */
export const CANVAS_WINDOW_MARGIN = 24;

/** The smallest height a small window caps a canvas at. */
export const CANVAS_MIN_CAP = 420;

/** The legend row under a diagram that has a legend. */
export const LEGEND_ROW_HEIGHT = 64;

/**
 * The most height a diagram area gets in a window `height` px high (`canvasHeight`'s cap): the
 * window less `CANVAS_WINDOW_MARGIN`, at least `CANVAS_MIN_CAP`, less the legend row. The
 * capability map is laid out for it.
 */
export function diagramAreaHeight(height: number): number {
  return Math.max(CANVAS_MIN_CAP, height - CANVAS_WINDOW_MARGIN) - LEGEND_ROW_HEIGHT;
}

export interface CanvasHeightOptions {
  /** The smallest height (default 240); the window's cap wins over it. */
  readonly min?: number;
  /** The canvas's `minFitZoom`: it starts no smaller, so it needs at least that much height. */
  readonly minFitZoom?: number;
  /** The window's inner size; without it the height is not capped and the zoom counts as 1. */
  readonly window?: WindowSize;
  /**
   * The canvas's width where the page knows it (the capability map): the start zoom then
   * follows it instead of the window's width.
   */
  readonly width?: number;
  /** The space the fit leaves around the graph (ViewCanvas `fitPadding`); default `FIT_PADDING`. */
  readonly fitPadding?: number;
  /**
   * Whether the legend row shows below the canvas; default: whenever the graph has a legend. A
   * diagram whose legend toggle sits in its toolbar hides the row while the legend is collapsed.
   */
  readonly legend?: boolean;
  /**
   * The graph's own height at its start zoom, not capped by the window: a tall graph that starts
   * at its whole width (the process map, #265) gets the room it needs and the page scrolls past
   * it, instead of a canvas of the window's height that shows a part of it.
   */
  readonly uncapped?: boolean;
  /**
   * The legend row's measured height, in place of `LEGEND_ROW_HEIGHT`: a row that wraps (many
   * departments in the process map's colouring) takes its own room (#424).
   */
  readonly legendHeight?: number;
}

/** Whether a graph has anything for the legend row: entries, a heatmap or a colouring. */
function hasLegendRow(graph: ViewGraph): boolean {
  return (
    graph.legend.length > 0 || graph.heatmap !== undefined || graph.propertyColoring !== undefined
  );
}

/**
 * Height of a diagram: the height the canvas needs for its first view, i.e. the graph
 * (`viewBounds`: the laid-out graph with its edge routes) at the zoom it starts with, the fit's
 * padding included, plus the legend row where it shows; never more than the window, so that the whole canvas is
 * on screen once the page is scrolled to it.
 *
 * The start zoom is at most 1 (small graphs keep the design's type sizes), at least `minFitZoom`,
 * and otherwise what fits the graph's width: the canvas is never wider than the window, so the
 * window's width bounds it. A canvas narrower than the window starts a little smaller and leaves
 * that room below the graph, never above it (the fit starts at the top). The cap is the window's
 * height minus `CANVAS_WINDOW_MARGIN`, at least `CANVAS_MIN_CAP`: the app's top bar scrolls away
 * with the page, so nothing is taken off for it.
 */
export function canvasHeight(graph: ViewGraph, options: CanvasHeightOptions = {}): number {
  const legend =
    (options.legend ?? hasLegendRow(graph)) ? (options.legendHeight ?? LEGEND_ROW_HEIGHT) : 0;
  const bounds = viewBounds(graph);
  const size = options.window;
  const padding = options.fitPadding ?? FIT_PADDING;
  const across =
    (options.width ?? size?.width) === undefined || bounds === undefined || bounds.width <= 0
      ? 1
      : (options.width ?? size?.width ?? 0) / (bounds.width * (1 + padding));
  const zoom = Math.min(1, Math.max(across, options.minFitZoom ?? 0));
  const needed = Math.ceil((bounds?.height ?? 480) * zoom * (1 + padding)) + legend;
  const cap =
    size === undefined || options.uncapped === true
      ? Number.POSITIVE_INFINITY
      : Math.max(CANVAS_MIN_CAP, size.height - CANVAS_WINDOW_MARGIN);
  return Math.min(Math.max(needed, options.min ?? 240), cap);
}

/**
 * A diagram in a panel: the canvas with its legend, sized to the graph, and a footer hint.
 *
 * While the page is presented (`usePresenting`) the
 * panel is the focus mode: it covers the screen (`fixed inset-0`) with the canvas alone, without
 * its header row, hint, legend row and zoom controls (the side sheet beside it hides too), and a floating bar
 * (`PresentationBar`) holds the title, the zoom, the legend and the end. The canvas then starts
 * with the whole diagram in width and height (no `minFitZoom`), centred, zoomed in up to
 * `PRESENT_FIT_MAX_ZOOM` where it is small (a collapsed overview fills the screen, 2026-11-17),
 * refits it after every expand or collapse, and the plain wheel zooms.
 */
/** The browser's choice to hide the diagrams' legend entries (`DiagramPanel`). */
const LEGEND_PREFERENCE = "legend.collapsed";

export function DiagramPanel(props: {
  /** Undefined before the first graph or after layout fails; keep the toolbar mounted. */
  readonly graph: ViewGraph | undefined;
  /** The existing loading/error message in place of the canvas while `graph` is undefined. */
  readonly state?: ReactNode;
  readonly label: string;
  readonly selection: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onOpen?: (id: string) => void;
  /** The items with a deeper view: each shows the open button (ViewCanvas `openable`). */
  readonly openable?: ReadonlySet<string>;
  /** A group's chevron was pressed (ViewCanvas `onToggleGroup`). */
  readonly onToggleGroup?: (id: string) => void;
  /** Lines join the cards' keyboard order (ViewCanvas `edgesFocusable`, the landscape). */
  readonly edgesFocusable?: boolean;
  /**
   * The details of the selection beside the panel's frame, not inside it (#449): the landscape's
   * element panel and line sheet, „Herkunft der Zahlen“, Datenmodell (`SIDE_SHEET`). It is the
   * panel's next sibling, so the page puts the panel in a wrapping row (`flex flex-wrap
   * items-start gap-5`): a column as tall as its content, sticky while the page scrolls, and
   * below the frame where the row is too narrow for both. The canvas keeps the frame's height
   * and its width less the sheet's, so it fits itself again when the sheet opens or closes.
   * Hidden while the page is presented.
   */
  readonly side?: ReactNode;
  readonly hint?: string;
  readonly title?: string;
  readonly minimap?: boolean;
  readonly minHeight?: number;
  /** The smallest zoom the diagram starts with (ViewCanvas `minFitZoom`); default: none. */
  readonly minFitZoom?: number;
  /**
   * What the diagram starts with (ViewCanvas `fitFill`): the whole graph (default) or its whole
   * width, a taller graph panned down to (the capability map). Not while presenting.
   */
  readonly fitFill?: FitFill;
  /** Where the diagram may start when it is wider (ViewCanvas `fitFrom`). Not while presenting. */
  readonly fitFrom?: readonly number[];
  /** The canvas's width where the page measured it, for its height (`canvasHeight`). */
  readonly canvasWidth?: number;
  /**
   * The canvas as tall as the graph at its start zoom, not capped by the window
   * (`canvasHeight`'s `uncapped`): the page scrolls past a tall graph. Not while presenting.
   */
  readonly heightFollowsGraph?: boolean;
  /**
   * The space the fit leaves around the graph (ViewCanvas `fitPadding`): `0` for the process
   * map's grid, edge to edge in its card. Not while presenting.
   */
  readonly fitPadding?: number;
  /** The corner of the zoom controls (ViewCanvas `controlsPosition`); default bottom left. */
  readonly controlsPosition?: "bottom-left" | "bottom-right";
  /** The process map's top-left corner (ViewCanvas `processMapCorner`): its value stream picker. */
  readonly processMapCorner?: ReactNode;
  /** The process map's open comments per process key (ViewCanvas `processComments`, ADR-0044). */
  readonly processComments?: Readonly<Record<string, number>>;
  /** Flex sizing; default: grows beside a side panel (basis 640px in a wrapping row). */
  readonly className?: string;
  /**
   * Controls in a header row above the canvas (the landscape's filter bar); not with `title`.
   * Its right end holds the legend's show/hide button, so the legend row shows only while the
   * legend does.
   */
  readonly toolbar?: ReactNode;
  /**
   * Controls at the toolbar row's right end, before the computing status and „Legende“, in one
   * right-aligned group that wraps below `toolbar` as a whole (the process map's display
   * options). With `toolbar` only.
   */
  readonly toolbarEnd?: ReactNode;
  /**
   * A second row below the toolbar row, the card's whole width: a filter whose width grows with
   * the model (the process map's area chips). With `toolbar` only.
   */
  readonly toolbarBelow?: ReactNode;
  /**
   * The graph shown is the one before: the next one is being computed, and the header
   * row says so at its right end (`ComputingStatus`). The value names that computation (the
   * request), so the seconds start anew with each one. With `toolbar` only.
   */
  readonly computing?: string;
  /**
   * The floating bar's heading while presented: the view's title and its breadcrumb, and
   * controls that stay usable while presenting (the process map's filters).
   */
  readonly presentation?: {
    readonly title: string;
    readonly trail?: ReactNode;
    readonly controls?: ReactNode;
  };
  /**
   * `false`: the panel stays in the hidden page while the page is presented, for a page that
   * presents another diagram (the process page presents its BPMN diagram, not the journey pane).
   */
  readonly presentable?: boolean;
}) {
  // The canvas fits the graph again when it changes size (a side panel opens or closes), unless
  // the user zoomed or panned: then the zoom and the centre stay.
  const windowSize = useWindowSize();
  // "Präsentieren" keeps the wheel zoom: the diagram is what the room looks at.
  const pagePresenting = usePresenting();
  const presenting = pagePresenting && props.presentable !== false;
  // A panel left in the hidden page while another diagram is presented: React Flow draws its
  // nodes `visible` inline, so the panel is made inert, out of the Tab order and the reading (#427).
  const hidden = pagePresenting && props.presentable === false;
  // Whether the legend shows its entries: one choice for every diagram, kept by the browser.
  const [legendCollapsed, setLegendCollapsed] = useState(
    () => readPreference(LEGEND_PREFERENCE) === "true",
  );
  const toggleLegend = () => {
    writePreference(LEGEND_PREFERENCE, String(!legendCollapsed));
    setLegendCollapsed(!legendCollapsed);
  };
  const toolbarRow = !presenting && props.title === undefined && props.toolbar !== undefined;
  const hasLegend = props.graph !== undefined && hasLegendRow(props.graph);
  // A canvas as tall as its graph measures its legend row, which may wrap (#424).
  const body = useRef<HTMLDivElement>(null);
  const legendHeight = useLegendHeight(body, props.heightFollowsGraph === true && !presenting);
  // The toolbar's toggle hides the whole legend row; the canvas then takes no room for it.
  const height =
    props.graph === undefined
      ? undefined
      : canvasHeight(props.graph, {
          min: props.minHeight,
          minFitZoom: props.minFitZoom,
          window: windowSize,
          legend: hasLegend && !(toolbarRow && legendCollapsed),
          ...(props.fitPadding === undefined ? {} : { fitPadding: props.fitPadding }),
          ...(props.canvasWidth === undefined ? {} : { width: props.canvasWidth }),
          ...(props.heightFollowsGraph === true ? { uncapped: true } : {}),
          ...(legendHeight === undefined ? {} : { legendHeight }),
        });
  const canvas = useRef<ViewCanvasHandle>(null);
  // The floating bar's height: the presented diagram is fitted below it.
  const [barHeight, setBarHeight] = useState(PRESENTATION_BAR_HEIGHT);
  // Always a fragment: the frame keeps its place in the tree, so the canvas is never remounted
  // when a sheet opens or closes.
  return (
    <>
      <section
        aria-label={props.label}
        data-focus-mode={presenting ? "true" : undefined}
        {...(hidden ? { inert: true } : {})}
        className={cn(
          "min-w-0 overflow-hidden bg-surface",
          presenting
            ? "visible fixed inset-0 z-40 flex flex-col"
            : cn("rounded-xl border border-border", props.className ?? "flex-[999_1_640px]"),
        )}
      >
        {presenting && (
          <PresentationBar
            title={props.presentation?.title ?? props.label}
            trail={props.presentation?.trail}
            controls={props.presentation?.controls}
            legend={
              props.graph !== undefined && hasLegend ? (
                <ViewLegend
                  entries={props.graph.legend}
                  heatmap={props.graph.heatmap}
                  propertyColoring={props.graph.propertyColoring}
                  processMap={props.graph.processMap}
                  className="px-[18px] py-3.5"
                />
              ) : undefined
            }
            zoom={canvas}
            onHeight={setBarHeight}
          />
        )}
        {!presenting && props.title !== undefined && (
          <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
            <h2 className="font-semibold text-base">{props.title}</h2>
            {props.hint !== undefined && (
              <span className="text-[13px] text-text-3">{props.hint}</span>
            )}
          </div>
        )}
        {toolbarRow && (
          <div
            className={
              props.toolbarBelow === undefined ? TOOLBAR_ROW : cn(TOOLBAR_ROW, "border-b-0 pb-2")
            }
          >
            {props.toolbar}
            <span
              className={cn(
                "ml-auto flex flex-wrap items-center",
                props.toolbarEnd === undefined ? "gap-3" : "justify-end gap-x-4 gap-y-2",
              )}
              data-toolbar-end=""
            >
              {props.toolbarEnd}
              {props.computing !== undefined && (
                <ComputingStatus key={props.computing} className="text-[13px] text-text-3" />
              )}
              {hasLegend && <LegendToggle collapsed={legendCollapsed} onToggle={toggleLegend} />}
            </span>
          </div>
        )}
        {toolbarRow && props.toolbarBelow !== undefined && (
          <div className={cn(TOOLBAR_ROW, "pt-0")} data-toolbar-below="">
            {props.toolbarBelow}
          </div>
        )}
        {/* The diagram fills this height, at most the window's; larger models pan inside it. */}
        {props.graph === undefined ? (
          props.state
        ) : (
          <div
            ref={body}
            style={presenting ? undefined : { height }}
            className={cn("flex flex-col", presenting && "min-h-0 flex-1")}
          >
            <ViewCanvas
              ref={canvas}
              graph={props.graph}
              selection={props.selection}
              onSelect={props.onSelect}
              onOpen={props.onOpen}
              openable={props.openable}
              onToggleGroup={props.onToggleGroup}
              edgesFocusable={props.edgesFocusable}
              minimap={!presenting && (props.minimap ?? false)}
              legend={!presenting}
              legendCollapsed={legendCollapsed}
              onLegendToggle={toggleLegend}
              controls={!presenting}
              // A filter row holds the legend's button.
              {...(toolbarRow ? { legendToggle: "page" as const } : {})}
              {...(props.controlsPosition === undefined
                ? {}
                : { controlsPosition: props.controlsPosition })}
              {...(props.processComments === undefined
                ? {}
                : { processComments: props.processComments })}
              {...(props.processMapCorner === undefined
                ? {}
                : { processMapCorner: props.processMapCorner })}
              {...(presenting
                ? { fitAlign: "middle" as const }
                : {
                    minFitZoom: props.minFitZoom,
                    ...(props.fitPadding === undefined ? {} : { fitPadding: props.fitPadding }),
                    ...(props.fitFill === undefined ? {} : { fitFill: props.fitFill }),
                    ...(props.fitFrom === undefined ? {} : { fitFrom: props.fitFrom }),
                  })}
              anchorToggles={!presenting}
              {...(presenting
                ? // A small overview zooms in to fill the screen, up to a readable maximum.
                  { fitTop: PRESENTATION_BAR_TOP + barHeight, fitMaxZoom: PRESENT_FIT_MAX_ZOOM }
                : {})}
              wheel={presenting ? "zoom" : "page"}
              aria-label={props.label}
              className="min-h-0 min-w-0 flex-1"
            />
          </div>
        )}
        {!presenting &&
          props.graph !== undefined &&
          props.title === undefined &&
          props.hint !== undefined && (
            <p className="border-border border-t px-[18px] py-2.5 text-[13px] text-text-3">
              {props.hint}
            </p>
          )}
      </section>
      {!pagePresenting && props.side}
    </>
  );
}

/** The presentation bar's height before it is measured: 40px buttons, 8px padding, the border. */
export const PRESENTATION_BAR_HEIGHT = 58;

/** The room above the bar (12px) and between it and the fitted diagram (12px). */
export const PRESENTATION_BAR_TOP = 24;

/** What the presentation bar's + / − / „Alles einpassen“ drive: a ViewCanvas or a BpmnView. */
export interface PresentationZoom {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
}

/**
 * The focus mode's floating bar, in the look of the
 * canvas's zoom controls (`surface`, 1px `border-control`, radius 8, `shadow-sm`) at the canvas's
 * top left: the view's breadcrumb and title, + / − / „Alles einpassen“ (the diagram's own
 * controls are hidden), „Legende“ (the legend as an overlay under the bar, when the view has
 * one) and „Präsentation beenden“. It takes the focus when it opens, so the keyboard can end it
 * at once; Esc ends it too (`PresentationFrame`). `DiagramPanel` shows it for a ViewCanvas, the
 * process page for its BPMN diagram.
 */
export function PresentationBar(props: {
  readonly title: string;
  readonly trail?: ReactNode;
  /** Controls beside the zoom (the process map's filters, the BPMN diagram's system names). */
  readonly controls?: ReactNode;
  /** The legend „Legende“ shows over the diagram; without it the bar has no „Legende“. */
  readonly legend?: ReactNode;
  /** The diagram the zoom buttons drive; nothing while it is not there. */
  readonly zoom: RefObject<PresentationZoom | null>;
  /** The bar's own height in px, measured whenever it changes (it wraps on a narrow screen). */
  readonly onHeight: (height: number) => void;
}) {
  const { t } = useTranslation();
  const end = usePresentationEnd();
  const [legendOpen, setLegendOpen] = useState(false);
  const legendId = useId();
  const endButton = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const { onHeight } = props;
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const measure = () => {
      if (element.offsetHeight > 0) onHeight(element.offsetHeight);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onHeight]);
  useEffect(() => {
    endButton.current?.focus({ preventScroll: true });
  }, []);
  const hasLegend = props.legend !== undefined;
  const zoom = (action: "zoomIn" | "zoomOut" | "fitView") => (
    <Button
      size="icon"
      aria-label={t(`canvas.controls.${action}`)}
      title={t(`canvas.controls.${action}`)}
      onClick={() => {
        const handle = props.zoom.current;
        if (action === "zoomIn") handle?.zoomIn();
        else if (action === "zoomOut") handle?.zoomOut();
        else handle?.fit();
      }}
    >
      {action === "fitView" ? (
        <FitAllIcon className="size-4" />
      ) : (
        <span aria-hidden="true" className="text-xl leading-none">
          {action === "zoomIn" ? "+" : "−"}
        </span>
      )}
    </Button>
  );
  return (
    <div
      data-presentation-bar
      className="absolute top-3 left-3 z-10 flex max-h-[calc(100%-24px)] max-w-[calc(100%-24px)] flex-col items-start gap-2"
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a bar of buttons with a heading and a breadcrumb, no form controls; a fieldset would need a legend */}
      <div
        ref={box}
        role="group"
        aria-label={t("explore.present.bar")}
        className="flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-border-control bg-surface p-2 shadow-sm"
      >
        <div className="min-w-0 px-2">
          {props.trail}
          <h2 className="truncate font-semibold text-[15px] leading-5">{props.title}</h2>
        </div>
        <div className="flex items-center gap-1">
          {zoom("zoomIn")}
          {zoom("zoomOut")}
          {zoom("fitView")}
        </div>
        {props.controls}
        {hasLegend && (
          <Button
            aria-expanded={legendOpen}
            aria-controls={legendOpen ? legendId : undefined}
            onClick={() => setLegendOpen((open) => !open)}
          >
            {t("explore.present.legend")}
          </Button>
        )}
        <Button ref={endButton} onClick={end} className="px-3.5 font-semibold">
          {t("explore.present.end")}
        </Button>
      </div>
      {legendOpen && hasLegend && (
        <div
          id={legendId}
          className="min-h-0 max-w-full overflow-auto rounded-lg border border-border-control bg-surface shadow-sm"
        >
          {props.legend}
        </div>
      )}
    </div>
  );
}

/** Navigates to a view or an element page (drill-down targets). */
export function useOpenView(currentRef: string) {
  const navigate = useNavigate();
  return useCallback(
    (target: ViewTarget) => {
      switch (target.view) {
        case "landscape":
          return navigate({
            to: "/r/$ref/landscape",
            params: { ref: currentRef },
            search: target.search,
          });
        case "process":
          return navigate({
            to: "/r/$ref/process/$id",
            params: { ref: currentRef, id: target.id },
          });
        case "masterData":
          return target.id === undefined
            ? navigate({ to: "/r/$ref/masterdata/data-ownership", params: { ref: currentRef } })
            : navigate({
                to: "/r/$ref/masterdata/$id",
                params: { ref: currentRef, id: target.id },
              });
        case "element":
          return navigate({ to: "/r/$ref/e/$key", params: { ref: currentRef, key: target.key } });
      }
    },
    [navigate, currentRef],
  );
}

export type ViewTarget =
  | { readonly view: "landscape"; readonly search: LandscapeSearch }
  | { readonly view: "process"; readonly id: string }
  /** One object's map (`id` = its DSL path), or without `id` the Datenhoheitsmatrix. */
  | { readonly view: "masterData"; readonly id?: string }
  | { readonly view: "element"; readonly key: ElementKey };

/**
 * The height of the legend row inside `container` while `active` (`data-view-legend`, measured
 * with a `ResizeObserver`); `undefined` before the first measurement, without a row or a
 * `ResizeObserver`, so `canvasHeight` keeps `LEGEND_ROW_HEIGHT`.
 */
function useLegendHeight(
  container: RefObject<HTMLElement | null>,
  active: boolean,
): number | undefined {
  const [height, setHeight] = useState<number | undefined>(undefined);
  useEffect(() => {
    const root = container.current;
    if (!active || root === null || typeof ResizeObserver === "undefined") {
      setHeight(undefined);
      return;
    }
    let observed: Element | null = null;
    const sizes = new ResizeObserver(() => {
      const row = observed as HTMLElement | null;
      setHeight(row === null || row.offsetHeight === 0 ? undefined : row.offsetHeight);
    });
    // The row comes and goes with the legend's toggle and the colouring.
    const follow = () => {
      const row = root.querySelector("[data-view-legend]");
      if (row === observed) return;
      if (observed !== null) sizes.unobserve(observed);
      observed = row;
      if (row === null) setHeight(undefined);
      else sizes.observe(row);
    };
    const changes = new MutationObserver(follow);
    changes.observe(root, { childList: true, subtree: true });
    follow();
    return () => {
      changes.disconnect();
      sizes.disconnect();
    };
  }, [container, active]);
  return height;
}
