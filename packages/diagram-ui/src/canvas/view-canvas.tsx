/// <reference path="./css.d.ts" />
/**
 * `<ViewCanvas>`: renders a laid-out `ViewGraph` (from `layoutView`) with React Flow. Props in,
 * events out: it never changes the graph, and selection is controlled by the caller.
 *
 * Keyboard: Tab enters the diagram at the selected (or first) item; arrow keys move the focus to
 * the nearest item in that direction, Home/End to the first/last; Enter or Space selects, Enter on
 * the selected item opens it (`onOpen`, like a double click); Escape clears the selection. A
 * double click opens what its first click hit, also when that moved away (`useClickSequence`).
 * The item the keyboard focuses is brought into the canvas: the viewport moves, at the
 * same zoom, just far enough to show it (`useFitView`'s `reveal`), then the page scrolls to it if
 * it is still outside the window. A click moves nothing. React Flow's own pan on focus is off: it
 * centres on a node's position, which is relative to its group, so it panned away from the node.
 *
 * Click-through (`actions.tsx`): an item named in `openable` shows the open button, one
 * click on it opens the item like a double click; with `onToggleGroup` a group that can collapse
 * shows its chevron, and a collapsed group without an org unit expands on a click on its card
 * (it has nothing to select). The chevrons are Tab stops of their own, the open button is one on
 * the canvas's Tab stop only.
 *
 * Fit: the whole graph, edge routes included, at most at zoom 1 and no smaller than `minFitZoom`;
 * again for every new graph, and when the canvas changes size until the user zooms or pans, then
 * the zoom and the centre stay (`useFitView`); a start view is moved just far enough to keep the
 * selected card inside. The fit control („Alles einpassen“) scrolls the canvas into the window
 * and shows the whole graph. A fit is centred across and starts at the top of the canvas
 * (`fitAlign="middle"`: in its middle). A group toggle keeps the group where it was drawn, fits
 * the new graph around it and scrolls the page to show the canvas (`anchorToggles`, default).
 *
 * Wheel (`shared/page-wheel.tsx`): a plain wheel over the canvas scrolls the page; Ctrl +
 * wheel (⌘ on Apple platforms), a pinch, the zoom buttons and the keys + / − / 0 zoom. With
 * `wheel="zoom"` (a canvas whose page cannot scroll) the plain wheel zooms.
 *
 * Semantic zoom (`drill.ts`): a new graph that follows an open starts where the opened item
 * was drawn and moves to its fit (not with reduced motion); keyboard focus lands on its focus
 * element (else on its first item).
 */
// view-canvas.css first: it orders the cascade layers before React Flow's `@layer xyflow`.
import "./view-canvas.css";
import "@xyflow/react/dist/style.css";
import { PROCESS_MAP_STAGE_HEIGHT, type ViewBox, type ViewGraph } from "@c4visual/views";
import { colouredProperty } from "@c4visual/views/export";
import {
  type AriaLabelConfig,
  ControlButton,
  Controls,
  MiniMap,
  type Node,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useReactFlowStoreApi,
  ViewportPortal,
} from "@xyflow/react";
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { FitAllIcon } from "../shared/fit-icon";
import { usePageWheel, WheelHint, zoomKey } from "../shared/page-wheel";
import {
  ACTION_SELECTOR,
  ActionLayer,
  ActionSlotsContext,
  type CanvasActions,
  CanvasActionsContext,
  createActionSlots,
} from "./actions";
import { useClickSequence } from "./click-sequence";
import { answers, type DrillOpen, drillFocus, openedItem } from "./drill";
import { EdgeMarkers, MarkerPrefix, nearestEdgeAt } from "./edges";
import { type FitAlign, type FitFill, type GroupToggle, toggledGroup, useFitView } from "./fit";
import { EDGE_TYPES, GROUP_NODE_TYPE, NODE_TYPES } from "./kinds";
import { ViewLegend } from "./legend";
import { ARROW_DIRECTIONS, nextInDirection } from "./navigation";
import { CanvasColours, useValueColours } from "./palette";
import { processMapEdges, processMapRoles } from "./process-map";
import { type CanvasFlowEdge, type CanvasFlowNode, FALLBACK_SIZE, toFlow } from "./to-flow";
import { useTranslate } from "./use-translate";
import { cx } from "./vocabulary";

export interface ViewCanvasProps {
  /** The view graph, laid out by `layoutView` (items without layout are placed at the origin). */
  readonly graph: ViewGraph;
  /** Id of the selected node, group or edge; `null` or absent for none. */
  readonly selection?: string | null;
  /** A node, group or edge was selected (click, Enter, Space), or the selection cleared (`null`). */
  readonly onSelect?: (id: string | null) => void;
  /**
   * A node or group was opened: double click, Enter on the selected item, or its open button
   * (drill-down).
   */
  readonly onOpen?: (id: string) => void;
  /**
   * Ids of the nodes and groups with a deeper view: each shows the open button, which
   * calls `onOpen`. Pass a stable set (the canvas rebuilds its items when it changes). Ghosts of
   * removed elements never get one.
   */
  readonly openable?: ReadonlySet<string>;
  /**
   * The chevron of a group was pressed: the app collapses or expands it (the graph's
   * `group.collapsed`). Without it no group shows a chevron.
   */
  readonly onToggleGroup?: (id: string) => void;
  /** Include lines in the existing reading-order navigation; default false. */
  readonly edgesFocusable?: boolean;
  /** Show the legend above the diagram (default `true`). */
  readonly legend?: boolean;
  /**
   * The legend's entries are hidden, only its title (a button) shows. Without it the canvas
   * keeps the choice itself, starting shown; with it `onLegendToggle` changes it (apps/web
   * remembers it per browser).
   */
  readonly legendCollapsed?: boolean;
  readonly onLegendToggle?: () => void;
  /**
   * Where the legend's show/hide button stands: in the legend row's title (default), or on the
   * page (`"page"`, a diagram with a filter row: `LegendToggle` at its right end). Then the row
   * holds the entries only and is gone while the legend is hidden.
   */
  readonly legendToggle?: "title" | "page";
  /** Show the minimap (default `true`). */
  readonly minimap?: boolean;
  /** Show the zoom controls (default `true`). */
  readonly controls?: boolean;
  /**
   * The corner of the canvas's zoom controls: bottom left (default) or bottom right (the process
   * map, whose band and row names stand at the left edge).
   */
  readonly controlsPosition?: "bottom-left" | "bottom-right";
  /**
   * The space a fit leaves around the graph, as a fraction of the canvas (default
   * `FIT_PADDING`); `0` shows the graph edge to edge (the process map's grid).
   */
  readonly fitPadding?: number;
  /**
   * What the process map's top-left corner holds (the page's value stream picker), drawn on the
   * diagram there and moving with it; nothing on other views.
   */
  readonly processMapCorner?: ReactNode;
  /**
   * The process map: open comments per process key (ADR-0044), a small count on each card
   * with comments and in its accessible name. App data the page reads; absent: none.
   */
  readonly processComments?: Readonly<Record<string, number>>;
  /**
   * The smallest zoom the canvas starts with (e.g. `READABLE_ZOOM`): a larger graph is panned to
   * instead of shrunk further. The fit-view control still shows the whole graph. Default: none.
   */
  readonly minFitZoom?: number;
  /**
   * What the canvas starts with (`FitFill`): the whole graph (default) or its whole width, a
   * taller graph then panned down to (the capability map). The fit-view control still shows
   * the whole graph.
   */
  readonly fitFill?: FitFill;
  /**
   * Where the canvas may start a graph wider than it (graph x coordinates, left to right): the
   * first from which the rest fits, else the last (the lineage diagram's lanes up to its focus).
   * Default: the graph's left edge. Pass a stable array.
   */
  readonly fitFrom?: readonly number[];
  /**
   * Where a start that cannot show the whole graph (below `minFitZoom`) puts the selection: just
   * inside the area (default) or, `true`, in its middle as far as the graph reaches (the editor's
   * preview).
   */
  readonly fitCentre?: boolean;
  /**
   * What a plain mouse wheel (or two-finger scroll) over the canvas does. `"page"` (default): it
   * scrolls the page, a hint names the zoom gesture, and Ctrl + wheel (⌘ + wheel on Apple
   * platforms) or a pinch zooms. `"zoom"`: it zooms the diagram, for a canvas whose page cannot
   * scroll ("Präsentieren", a preview that fills its window).
   */
  readonly wheel?: "page" | "zoom";
  /**
   * What a group toggle does to the viewport. `true`
   * (default): the group stays where it was drawn, the new graph is fitted around it down to
   * `minFitZoom`, and the page scrolls just far enough to show the whole canvas. `false`: the new
   * graph is fitted as any other ("Präsentieren" refits the whole diagram).
   */
  readonly anchorToggles?: boolean;
  /** Where a fit puts a graph lower than the canvas: `"top"` (default) or `"middle"`. */
  readonly fitAlign?: FitAlign;
  /**
   * Pixels at the top of the diagram area that a fit leaves free, for an overlay drawn there
   * (apps/web's presentation bar); default 0. The graph is fitted into the area below.
   */
  readonly fitTop?: number;
  /**
   * How far a fit may zoom in to fill the canvas (default 1, so small graphs keep the design's
   * type sizes; "Präsentieren" passes `PRESENT_FIT_MAX_ZOOM`).
   */
  readonly fitMaxZoom?: number;
  /** Zoom in, out and fit from outside the canvas (the presentation's floating bar). */
  readonly ref?: Ref<ViewCanvasHandle>;
  /** Classes for the outer element; give it a height (the diagram fills it). */
  readonly className?: string;
  /** Accessible name of the diagram (default: the generic diagram label). */
  readonly "aria-label"?: string;
}

/** The canvas's zoom actions for a control outside it (`ViewCanvasProps.ref`). */
export interface ViewCanvasHandle {
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  /** The fit control's fit: the whole diagram, the canvas scrolled into the window. */
  readonly fit: () => void;
}

const NODE_SELECTOR = ".react-flow__node, .react-flow__edge";
/**
 * A control inside the diagram that takes typing (the process map corner's value stream picker):
 * its keys are its own, a select's type-ahead as much as a text field's characters and arrows.
 */
const TYPING_SELECTOR = "select, input, textarea, [contenteditable]";

/**
 * How many frames the focus waits for the new graph's node after a drill-down: React Flow takes
 * new nodes into its store in an effect and draws them a render later.
 */
const FOCUS_FRAMES = 30;

export function ViewCanvas(props: ViewCanvasProps): ReactNode {
  return (
    <ReactFlowProvider>
      <CanvasBody {...props} />
    </ReactFlowProvider>
  );
}

function CanvasBody({
  graph,
  selection = null,
  onSelect,
  onOpen,
  openable,
  onToggleGroup,
  edgesFocusable = false,
  legend = true,
  legendCollapsed,
  onLegendToggle,
  legendToggle = "title",
  minimap = true,
  controls = true,
  controlsPosition = "bottom-left",
  fitPadding,
  processMapCorner,
  processComments,
  minFitZoom,
  fitFill,
  fitFrom,
  fitCentre,
  wheel = "page",
  anchorToggles = true,
  fitAlign,
  fitTop,
  fitMaxZoom,
  ref,
  className,
  "aria-label": ariaLabel,
}: ViewCanvasProps): ReactNode {
  const t = useTranslate();
  const prefix = `c4v-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const container = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  /** The last open, until the next graph answers it (semantic zoom). */
  const drill = useRef<DrillOpen | undefined>(undefined);
  /** The last group toggle, until the next graph answers it (`anchorToggles`). */
  const toggle = useRef<GroupToggle | undefined>(undefined);
  const { fit, reveal } = useFitView(graph, area, minFitZoom, selection, drill, {
    toggle,
    canvas: container,
    ...(fitAlign === undefined ? {} : { align: fitAlign }),
    ...(fitTop === undefined ? {} : { top: fitTop }),
    ...(fitMaxZoom === undefined ? {} : { maxZoom: fitMaxZoom }),
    ...(fitFill === undefined ? {} : { fill: fitFill }),
    ...(fitFrom === undefined ? {} : { from: fitFrom }),
    ...(fitCentre === undefined ? {} : { centre: fitCentre }),
    ...(fitPadding === undefined ? {} : { padding: fitPadding }),
  });
  const wheelHint = usePageWheel(area, wheel === "page");
  // The legend's own choice when the page keeps none.
  const [ownCollapsed, setOwnCollapsed] = useState(false);
  const collapsed = legendCollapsed ?? ownCollapsed;
  const toggleLegend = onLegendToggle ?? (() => setOwnCollapsed((value) => !value));
  const { zoomIn, zoomOut } = useReactFlow();
  useImperativeHandle(
    ref,
    () => ({ zoomIn: () => void zoomIn(), zoomOut: () => void zoomOut(), fit }),
    [zoomIn, zoomOut, fit],
  );
  const toggles = onToggleGroup !== undefined;
  const opens = onOpen === undefined ? undefined : openable;
  const flow = useMemo(
    () =>
      toFlow(graph, t, {
        ...(opens === undefined ? {} : { openable: opens }),
        toggles,
        edgesFocusable,
      }),
    [graph, t, opens, toggles, edgesFocusable],
  );
  const focusable = useMemo(() => new Set(flow.items.map((item) => item.id)), [flow]);
  /** The items with buttons, in the graph's order: their slots in the action layer. */
  const actionIds = useMemo(
    () =>
      flow.nodes
        .filter(
          (node) => node.data.openable === true || ("toggles" in node.data && node.data.toggles),
        )
        .map((node) => node.id),
    [flow],
  );
  const [slots] = useState(createActionSlots);
  /** Every node's and group's box in graph coordinates, as the layout placed it. */
  const boxes = useMemo(() => {
    const edgeIds = new Set(flow.edges.map((edge) => edge.id));
    return new Map<string, ViewBox | undefined>([
      ...[...graph.groups, ...graph.nodes].map((item): [string, ViewBox | undefined] => [
        item.id,
        item.layout,
      ]),
      ...flow.items
        .filter((item) => edgeIds.has(item.id))
        .map((item): [string, ViewBox] => [
          item.id,
          { x: item.anchor.x - 12, y: item.anchor.y - 12, width: 24, height: 24 },
        ]),
    ]);
  }, [graph, flow]);
  /** The collapsed groups that are no items (bands, the external group): a click expands them. */
  const expandable = useMemo(
    () =>
      new Set(
        toggles
          ? graph.groups
              .filter((group) => group.collapsed !== undefined && group.element === undefined)
              .map((group) => group.id)
          : [],
      ),
    [graph, toggles],
  );
  const [active, setActive] = useState<string | undefined>(undefined);
  // The edge under the pointer, tracked only for edges whose label shows on demand.
  const [hovered, setHovered] = useState<string | null>(null);
  // The edge with the keyboard focus (`edgesFocusable`): React Flow's own focus look needs
  // selectable edges, so the edge draws it (a halo, its label on demand).
  const [focusedEdge, setFocusedEdge] = useState<string | null>(null);
  // The process map's card under the pointer and the one with the keyboard focus: a hint's line
  // shows while its card is pointed at (#267).
  const [pointerCard, setPointerCard] = useState<string | null>(null);
  const [focusedCard, setFocusedCard] = useState<string | null>(null);

  // The item that Tab reaches: the last focused one, else the selection, else the first.
  const tabStop =
    active !== undefined && focusable.has(active)
      ? active
      : selection !== null && focusable.has(selection)
        ? selection
        : flow.items[0]?.id;

  useEffect(() => {
    if (selection !== null && focusable.has(selection)) setActive(selection);
  }, [selection, focusable]);

  // A layout that could not keep every header text and lane label clear says so: a note
  // for developers in the console, nothing on the canvas.
  const uncleared = graph.layout?.uncleared;
  useEffect(() => {
    if (uncleared === undefined || uncleared.length === 0) return;
    console.warn(
      `C4visual layout: routes may run through the header text or label of ${uncleared.join(", ")}`,
    );
  }, [uncleared]);

  // The process map: a selected process marks its predecessors, follow-ups and hints and fades
  // the rest; its lines are the only ones drawn (`process-map.ts`).
  const roles = useMemo(() => processMapRoles(graph, selection), [graph, selection]);
  const cardIds = useMemo(() => new Set(graph.nodes.map((node) => node.id)), [graph]);
  const shownEdges = useMemo(
    () =>
      graph.processMap === undefined
        ? undefined
        : processMapEdges(graph, selection, [pointerCard, focusedCard]),
    [graph, selection, pointerCard, focusedCard],
  );
  const nodes = useMemo(
    () =>
      flow.nodes.map((node) => {
        const plain = withState(node, node.id === selection, node.id === tabStop);
        const comments =
          graph.processMap !== undefined && processComments !== undefined
            ? (processComments[node.id] ?? 0)
            : 0;
        const state: CanvasFlowNode =
          comments > 0
            ? ({
                ...plain,
                data: { ...plain.data, commentCount: comments },
                ariaLabel: `${plain.ariaLabel ?? ""}, ${t("canvas.processMap.comments", { count: comments })}`,
              } as CanvasFlowNode)
            : plain;
        const role = roles.get(node.id);
        if (role === undefined) return state;
        return {
          ...state,
          data: { ...state.data, processRole: role },
          ariaLabel:
            role === "selected" || role === "faded"
              ? state.ariaLabel
              : `${state.ariaLabel ?? ""}, ${t(`canvas.processMap.role.${role}`)}`,
        } as CanvasFlowNode;
      }),
    [flow, selection, tabStop, roles, t, graph.processMap, processComments],
  );
  const edges = useMemo(
    () =>
      flow.edges
        .filter((edge) => shownEdges === undefined || shownEdges.has(edge.id))
        .map((edge): CanvasFlowEdge => {
          const state = edge.id === selection ? { ...edge, selected: true } : edge;
          const isHovered = edge.id === hovered;
          const isFocused = edgesFocusable && edge.id === focusedEdge;
          const highlighted =
            (isHovered || isFocused) && edge.data
              ? {
                  ...state,
                  data: {
                    ...edge.data,
                    ...(isHovered ? { hovered: true } : {}),
                    ...(isFocused ? { focused: true } : {}),
                  },
                }
              : state;
          return edgesFocusable
            ? {
                ...highlighted,
                domAttributes: {
                  ...highlighted.domAttributes,
                  tabIndex: edge.id === tabStop ? 0 : -1,
                  "aria-pressed": edge.id === selection,
                },
              }
            : highlighted;
        }),
    [flow, selection, hovered, focusedEdge, edgesFocusable, tabStop, shownEdges],
  );

  const ariaLabelConfig = useMemo(
    (): Partial<AriaLabelConfig> => ({
      "node.a11yDescription.default": t("canvas.a11y.help"),
      "node.a11yDescription.keyboardDisabled": t("canvas.a11y.help"),
      "node.a11yDescription.ariaLiveMessage": () => "",
      "edge.a11yDescription.default": t("canvas.a11y.help"),
      "controls.ariaLabel": t("canvas.controls.label"),
      "controls.zoomIn.ariaLabel": t("canvas.controls.zoomIn"),
      "controls.zoomOut.ariaLabel": t("canvas.controls.zoomOut"),
      "controls.fitView.ariaLabel": t("canvas.controls.fitView"),
      "minimap.ariaLabel": t("canvas.minimap"),
    }),
    [t],
  );

  const itemElementOf = useCallback((id: string): HTMLElement | SVGElement | undefined => {
    for (const element of container.current?.querySelectorAll<HTMLElement | SVGElement>(
      NODE_SELECTOR,
    ) ?? []) {
      if (element.dataset.id === id) return element;
    }
    return undefined;
  }, []);
  // Without the browser's scroll: it would aim at where the item is before the viewport moves.
  const focusItem = useCallback(
    (id: string) => itemElementOf(id)?.focus({ preventScroll: true }),
    [itemElementOf],
  );

  const open = useCallback(
    (id: string) => {
      if (graph.edges.some((edge) => edge.id === id)) return;
      drill.current = openedItem(graph, id, performance.now());
      onOpen?.(id);
    },
    [graph, onOpen],
  );

  // A toggle remembers where its group is drawn: the next graph keeps it there (`anchorToggles`).
  const { nodesStore, viewportStore } = useReactFlowStoreApi();
  const toggleGroup = useCallback(
    (id: string) => {
      if (onToggleGroup === undefined) return;
      if (anchorToggles) {
        const [x, y, zoom] = viewportStore.getState().transform;
        toggle.current = toggledGroup(graph, id, { x, y, zoom }, performance.now());
      }
      onToggleGroup(id);
    },
    [graph, onToggleGroup, anchorToggles, viewportStore],
  );

  // The items' own buttons (`actions.tsx`) act through the latest callbacks, so the context
  // value, and with it every memoized node, stays as it is.
  const latest = useRef({ open, toggleGroup });
  useEffect(() => {
    latest.current = { open, toggleGroup };
  }, [open, toggleGroup]);
  const actions = useMemo(
    (): CanvasActions => ({
      open: (id) => latest.current.open(id),
      toggle: (id) => latest.current.toggleGroup(id),
    }),
    [],
  );

  // An open that the app does not answer with a new graph (a ghost item, an item without an
  // element) is dropped as soon as the user acts outside the canvas: the next graph then comes
  // from that toolbar click or key (a grouping switch, say), and it is no drill-down.
  useEffect(() => {
    const doc = container.current?.ownerDocument;
    if (doc === undefined) return;
    const forget = (event: Event) => {
      if (drill.current === undefined) return;
      const target = event.target;
      if (target instanceof Node && container.current?.contains(target)) return;
      drill.current = undefined;
    };
    doc.addEventListener("pointerdown", forget, true);
    doc.addEventListener("keydown", forget, true);
    return () => {
      doc.removeEventListener("pointerdown", forget, true);
      doc.removeEventListener("keydown", forget, true);
    };
  }, []);

  // The nodes React Flow was given last (`withState` gives the Tab stop and the selection data of
  // their own), for the drill-down focus below, which compares against them on every frame.
  const given = useRef(nodes);
  useLayoutEffect(() => {
    given.current = nodes;
  }, [nodes]);

  // After a drill-down, keyboard focus lands on the new graph's focus element (else its first
  // item), once React Flow holds the new graph's node: an item on both levels keeps its element,
  // and it is focused once it is drawn at the new level's position. Runs after useFitView's
  // layout effect, which reads the open first.
  useLayoutEffect(() => {
    const opened = drill.current;
    if (opened === undefined || opened.graph === graph) return;
    drill.current = undefined;
    if (!answers(opened, graph, performance.now())) return;
    const focus = drillFocus(graph, opened.element)?.id;
    const target = focus !== undefined && focusable.has(focus) ? focus : flow.items[0]?.id;
    if (target === undefined || !flow.nodes.some((node) => node.id === target)) return;
    let frames = 0;
    let handle: number | undefined;
    const attempt = () => {
      // The new graph's node as given to React Flow: the Tab stop's or the selection's own data.
      const data = given.current.find((node) => node.id === target)?.data;
      const drawn =
        data !== undefined &&
        nodesStore.getState().nodeLookup.get(target)?.internals.userNode.data === data;
      const element = drawn ? itemElementOf(target) : undefined;
      element?.focus({ preventScroll: true });
      if (element !== undefined && element.ownerDocument.activeElement === element) return;
      frames += 1;
      if (frames < FOCUS_FRAMES) handle = requestAnimationFrame(attempt);
    };
    handle = requestAnimationFrame(attempt);
    return () => {
      if (handle !== undefined) cancelAnimationFrame(handle);
    };
  }, [graph, flow, focusable, itemElementOf, nodesStore]);

  const itemOf = useCallback(
    (target: EventTarget): string | undefined => {
      // An item's own button (open, chevron) is not the item: its clicks and keys are its own.
      if (!(target instanceof Element) || target.closest(ACTION_SELECTOR) !== null)
        return undefined;
      const id = target.closest<HTMLElement | SVGElement>(NODE_SELECTOR)?.dataset.id;
      return id !== undefined && focusable.has(id) ? id : undefined;
    },
    [focusable],
  );
  useClickSequence(container, itemOf, onOpen === undefined ? undefined : open);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A key typed into a form control is that control's, never the diagram's.
    if (event.target instanceof Element && event.target.closest(TYPING_SELECTOR) !== null) return;
    // + / − / 0 zoom while the focus is anywhere else in the diagram (an item, the pane, a button).
    const zoom = zoomKey(event);
    if (zoom !== undefined) {
      event.preventDefault();
      if (zoom === "fit") fit();
      else void (zoom === "in" ? zoomIn() : zoomOut());
      return;
    }
    const id = itemOf(event.target);
    if (id === undefined) return;
    const direction = ARROW_DIRECTIONS[event.key];
    let next: string | undefined;
    if (direction) next = nextInDirection(flow.items, id, direction);
    else if (event.key === "Home") next = flow.items[0]?.id;
    else if (event.key === "End") next = flow.items.at(-1)?.id;
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (event.key === "Enter" && id === selection && !flow.edges.some((edge) => edge.id === id)) {
        if (onOpen !== undefined) open(id);
      } else onSelect?.(id);
      return;
    } else if (event.key === "Escape") {
      if (selection !== null) onSelect?.(null);
      return;
    } else return;
    event.preventDefault();
    if (next !== undefined) {
      setActive(next);
      focusItem(next);
    }
  };

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const id = itemOf(event.target);
    if (id === undefined) return;
    setActive(id);
    if (graph.processMap !== undefined && cardIds.has(id)) setFocusedCard(id);
    // Keyboard focus only: a click never moves the card under the pointer (a double click).
    const element = event.nativeEvent.target;
    if (
      !(element instanceof HTMLElement || element instanceof SVGElement) ||
      element.dataset.id !== id
    )
      return;
    if (!element.matches(":focus-visible")) return;
    if (element.classList.contains("react-flow__edge")) setFocusedEdge(id);
    if (!reveal(boxes.get(id) ?? { x: 0, y: 0, ...FALLBACK_SIZE })) return;
    // The canvas shows the item now; the page scrolls if the item is still outside the window,
    // a frame later, when the item is drawn at the new viewport.
    requestAnimationFrame(() => {
      if (element.isConnected && element.ownerDocument.activeElement === element) {
        element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
    });
  };

  // A line that loses the focus shows nothing of it any more.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const card = itemOf(event.target);
    if (card !== undefined) setFocusedCard((current) => (current === card ? null : current));
    const element = event.nativeEvent.target;
    if (!(element instanceof SVGElement) || !element.classList.contains("react-flow__edge")) return;
    const id = element.dataset.id;
    setFocusedEdge((current) => (current === id ? null : current));
  };

  const onPaneClick = () => {
    if (selection !== null) onSelect?.(null);
  };
  const onNodeClick = (_event: MouseEvent, node: Node) => {
    if (focusable.has(node.id)) onSelect?.(node.id);
    // A collapsed band has nothing to select: a click on its card expands it.
    else if (expandable.has(node.id)) toggleGroup(node.id);
    else onPaneClick();
  };
  const onNodeDoubleClick = (_event: MouseEvent, node: Node) => {
    if (focusable.has(node.id) && onOpen !== undefined) open(node.id);
  };
  const onEdgeClick = (event: MouseEvent, edge: CanvasFlowEdge) =>
    onSelect?.(nearestEdgeAt(event.target, event.clientX, event.clientY, edge.id));
  // The colours of the graph's coloured property (ADR-0039): Standard's defaults and the profile's.
  const valueColours = useValueColours(colouredProperty(graph), graph.propertyColoring?.buckets);
  const onEdgeMouseEnter = (_event: MouseEvent, edge: CanvasFlowEdge) => {
    if (edge.data?.edge.labelOnDemand) setHovered(edge.id);
  };
  const onEdgeMouseLeave = (_event: MouseEvent, edge: CanvasFlowEdge) => {
    setHovered((current) => (current === edge.id ? null : current));
  };
  const onNodeMouseEnter = (_event: MouseEvent, node: Node) => {
    if (graph.processMap !== undefined) setPointerCard(node.id);
  };
  const onNodeMouseLeave = (_event: MouseEvent, node: Node) => {
    setPointerCard((current) => (current === node.id ? null : current));
  };

  return (
    <div
      ref={container}
      className={cx(
        "c4v-canvas flex min-h-0 scroll-my-3 flex-col bg-surface font-sans text-text",
        className,
      )}
    >
      {legend &&
        (graph.legend.length > 0 || graph.heatmap || graph.propertyColoring) &&
        // With the button on the page, the row is gone while the legend is hidden.
        !(legendToggle === "page" && collapsed) && (
          <ViewLegend
            entries={graph.legend}
            heatmap={graph.heatmap}
            propertyColoring={graph.propertyColoring}
            processMap={graph.processMap}
            className="border-border border-b px-[18px] py-3"
            {...(legendToggle === "page"
              ? { title: false }
              : { collapsed, onToggle: toggleLegend })}
          />
        )}
      <div ref={area} className="relative min-h-0 flex-1">
        <CanvasColours colours={valueColours}>
          <MarkerPrefix.Provider value={prefix}>
            <CanvasActionsContext.Provider value={actions}>
              <ActionSlotsContext.Provider value={slots}>
                <ReactFlow<CanvasFlowNode, CanvasFlowEdge>
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={NODE_TYPES}
                  edgeTypes={EDGE_TYPES}
                  aria-label={ariaLabel ?? t("canvas.a11y.label")}
                  ariaLabelConfig={ariaLabelConfig}
                  onKeyDown={onKeyDown}
                  onFocus={onFocus}
                  onBlur={onBlur}
                  onNodeClick={onNodeClick}
                  onNodeDoubleClick={onNodeDoubleClick}
                  onEdgeClick={onEdgeClick}
                  onEdgeMouseEnter={onEdgeMouseEnter}
                  onEdgeMouseLeave={onEdgeMouseLeave}
                  onNodeMouseEnter={onNodeMouseEnter}
                  onNodeMouseLeave={onNodeMouseLeave}
                  onPaneClick={onPaneClick}
                  minZoom={0.1}
                  maxZoom={2}
                  nodesDraggable={false}
                  nodesConnectable={false}
                  nodesFocusable
                  autoPanOnNodeFocus={false}
                  edgesFocusable={edgesFocusable}
                  edgesReconnectable={false}
                  elementsSelectable={false}
                  elevateNodesOnSelect={false}
                  elevateEdgesOnSelect={false}
                  zoomOnDoubleClick={false}
                  deleteKeyCode={null}
                  selectionKeyCode={null}
                  multiSelectionKeyCode={null}
                  panActivationKeyCode={null}
                >
                  <EdgeMarkers prefix={prefix} />
                  {processMapCorner !== undefined && graph.processMap?.grid !== undefined && (
                    <ViewportPortal>
                      <ProcessMapCorner
                        width={graph.processMap.grid.labelWidth}
                        top={graph.processMap.grid.stageTop}
                      >
                        {processMapCorner}
                      </ProcessMapCorner>
                    </ViewportPortal>
                  )}
                  {controls && (
                    <Controls
                      showInteractive={false}
                      showFitView={false}
                      position={controlsPosition}
                    >
                      <ControlButton
                        className="react-flow__controls-fitview"
                        onClick={fit}
                        title={t("canvas.controls.fitView")}
                        aria-label={t("canvas.controls.fitView")}
                      >
                        <FitAllIcon className="c4v-fit-icon" />
                      </ControlButton>
                    </Controls>
                  )}
                  {minimap && (
                    <MiniMap
                      position="bottom-right"
                      pannable
                      zoomable
                      nodeColor={minimapColor}
                      nodeStrokeWidth={0}
                    />
                  )}
                  <ActionLayer ids={actionIds} />
                </ReactFlow>
              </ActionSlotsContext.Provider>
            </CanvasActionsContext.Provider>
          </MarkerPrefix.Provider>
        </CanvasColours>
        <WheelHint phase={wheelHint} />
      </div>
    </div>
  );
}

/** Lanes in the lane colour, items in the card border colour. */
function minimapColor(node: Node): string {
  return node.type === GROUP_NODE_TYPE ? "var(--c4v-lane)" : "var(--c4v-border-control)";
}

/**
 * The node with its selection and roving-tabindex state (`data.active`: its open button is a Tab
 * stop too); unchanged nodes keep their identity.
 */
function withState(node: CanvasFlowNode, selected: boolean, tabStop: boolean): CanvasFlowNode {
  if (!node.focusable || (!selected && !tabStop)) return node;
  return {
    ...node,
    selected,
    data: { ...node.data, active: true },
    domAttributes: { ...node.domAttributes, "aria-pressed": selected, tabIndex: tabStop ? 0 : -1 },
  } as CanvasFlowNode;
}

/**
 * The process map's top-left corner (the header row's left cell): what the page puts there, the
 * value stream picker, on the diagram so it pans and zooms with the grid. Pointer and wheel
 * events stay inside it: it is no part of the diagram to select, pan or zoom.
 */
function ProcessMapCorner(props: {
  readonly width: number;
  readonly top: number;
  readonly children: ReactNode;
}) {
  return (
    <div
      className="nodrag nopan nowheel pointer-events-auto absolute"
      style={{
        left: 8,
        top: props.top,
        width: props.width - 16,
        height: PROCESS_MAP_STAGE_HEIGHT,
      }}
      data-process-map-corner=""
    >
      {props.children}
    </div>
  );
}
