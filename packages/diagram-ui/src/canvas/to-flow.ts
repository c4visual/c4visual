/**
 * ViewGraph → React Flow nodes and edges. Pure: positions come from `layoutView` (absolute boxes;
 * React Flow children are placed relative to their parent), sizes are fixed, and every node
 * declares its handles so edges render without DOM measuring.
 */
import {
  PROCESS_MAP_LABEL_INDENT,
  PROCESS_MAP_LABEL_INSET,
  type TileText,
  tileText,
  type ViewBadge,
  type ViewBox,
  type ViewEdge,
  type ViewGraph,
  type ViewGroup,
  type ViewNode,
  type ViewPoint,
} from "@c4visual/views";
import { type Edge, type Node, type NodeHandle, Position } from "@xyflow/react";
import { edgeTypeOf } from "./edge-styles";
import { midpoint } from "./edges";
import { type HeatmapTile, heatmapTiles, tileLineText } from "./heatmap";
import {
  GROUP_NODE_TYPE,
  nodeTypeOf,
  PROCESS_CARD_TYPE,
  PROCESS_LANE_TYPE,
  PROCESS_STAGE_TYPE,
} from "./kinds";
import { type ProcessRole, processHintCounts } from "./process-map";
import { propertyText } from "./property";
import { edgeSteps, kindLabel, labelText, nodeTitle, type Translate } from "./vocabulary";

export type ElementNodeData = {
  readonly node: ViewNode;
  readonly badges: readonly ViewBadge[];
  /** Other nodes are drawn inside it (a system's modules, a zone's assets). */
  readonly container: boolean;
  /** Capabilities: the heatmap bucket (`graph.heatmap`, else `details.coverage`). */
  readonly tile?: HeatmapTile;
  /** Capability tiles without children: the lines under the name (`tileText`). */
  readonly tileText?: TileText;
  /** The item has a deeper view: it shows the open button (`ViewCanvas` `openable`). */
  readonly openable?: boolean;
  /** The item is the canvas's Tab stop or selected: its open button is a Tab stop too. */
  readonly active?: boolean;
  /**
   * The lineage diagram's KPIs not yet traced to a source: the card collapses or
   * expands them with the chevron in its kind icon's place (`onToggleGroup` with its id). The
   * collapsed card (`collapsed`) wraps its title to two lines and shows its open button always.
   */
  readonly toggles?: "collapsed" | "expanded";
  /** The process map: what the card is to the selected process (`ViewCanvas`). */
  readonly processRole?: ProcessRole;
  /** The process map: the hand-off hints that start at the card (its count tag). */
  readonly hintCount?: number;
  /** The process map: a management or support process, drawn as a chip in its band. */
  readonly chip?: boolean;
  /** The process map: the process's open comments (ADR-0044, `ViewCanvasProps.processComments`). */
  readonly commentCount?: number;
};

/** A process map row as `ProcessLaneNode` draws it (the approved design „Prozesslandkarte · Matrix“). */
export interface ProcessLaneLabel {
  readonly kind: "managementBand" | "department" | "unplaced" | "supportBand";
  readonly depth: number;
  /** „ohne Abschnitt“, or an empty band's „noch keine eingetragen“. */
  readonly meta?: string;
  /** A parent department without processes of its own: a slim heading row. */
  readonly heading?: boolean;
  /** A top-level parent with processes of its own: the heading strip, then its own row. */
  readonly titled?: boolean;
  /** The label column's width (the lane's head). */
  readonly labelWidth: number;
  /** The room of the name in the label column, its indent taken off. */
  readonly nameWidth: number;
  /** The stage columns, from the lane's left edge (`ViewProcessMap.grid`). */
  readonly columns: readonly { readonly x: number; readonly width: number }[];
  /** The focused stage's column (its tint), `-1` without a stage focus. */
  readonly focus: number;
  /** The row starts a group of departments: the stronger line above it. */
  readonly groupStart: boolean;
}

export type GroupNodeData = {
  readonly group: ViewGroup;
  readonly badges: readonly ViewBadge[];
  /** Org units (department, site) can be selected; bands and other groups are background. */
  readonly selectable: boolean;
  /** The group shows the chevron that collapses or expands it (`onToggleGroup`). */
  readonly toggles?: boolean;
  /** The group has a deeper view: it shows the open button (`ViewCanvas` `openable`). */
  readonly openable?: boolean;
  /** The group is the canvas's Tab stop or selected: its open button is a Tab stop too. */
  readonly active?: boolean;
  /** The process map's stage header: its column (the first one's arrow has no notch room). */
  readonly stageIndex?: number;
  /** The process map's last stage header: its arrow ends inside its column. */
  readonly stageLast?: boolean;
  /** The process map's stage header: its arrow's top in the header (`ViewProcessMapGrid`). */
  readonly stageTop?: number;
  /** The process map's row: its label column. */
  readonly lane?: ProcessLaneLabel;
};

export type CanvasEdgeData = {
  readonly edge: ViewEdge;
  readonly badges: readonly ViewBadge[];
  /** The pointer is on the edge; set by `ViewCanvas` on edges with `labelOnDemand` only. */
  readonly hovered?: boolean;
  /** The edge has the keyboard focus (`edgesFocusable`): a focus halo, the label on demand. */
  readonly focused?: boolean;
};

export type ElementFlowNode = Node<ElementNodeData>;
export type GroupFlowNode = Node<GroupNodeData>;
export type CanvasFlowNode = ElementFlowNode | GroupFlowNode;
export type CanvasFlowEdge = Edge<CanvasEdgeData>;

/** A keyboard-reachable item and the point that arrow-key navigation measures from. */
export interface NavigationItem {
  readonly id: string;
  readonly anchor: ViewPoint;
}

export interface FlowGraph {
  /** Groups first, then nodes with every parent before its children. */
  readonly nodes: readonly CanvasFlowNode[];
  readonly edges: readonly CanvasFlowEdge[];
  /** Selectable nodes and groups in reading order (top to bottom, left to right). */
  readonly items: readonly NavigationItem[];
}

/** Size of an item without layout (the graph was not passed through `layoutView`). */
export const FALLBACK_SIZE = { width: 160, height: 56 } as const;

/** What the canvas offers on its items beyond selecting them. */
export interface FlowActions {
  /** Ids of the nodes and groups with a deeper view: they show the open button. */
  readonly openable?: ReadonlySet<string>;
  /** Groups can be collapsed and expanded: collapsible groups show the chevron. */
  readonly toggles?: boolean;
  /** Opt in to lines in the same spatial reading order as cards. */
  readonly edgesFocusable?: boolean;
}

export function toFlow(graph: ViewGraph, t: Translate, actions: FlowActions = {}): FlowGraph {
  const badges = badgesByTarget(graph.badges);
  const opens = (item: { readonly id: string; readonly change?: string }) =>
    item.change !== "removed" && actions.openable?.has(item.id) === true;
  const tiles = heatmapTiles(graph);
  const boxes = new Map<string, ViewBox>();
  const names = new Map<string, string>();
  for (const group of graph.groups) {
    if (group.layout) boxes.set(group.id, group.layout);
    names.set(group.id, labelText(group.label, t));
  }
  for (const node of graph.nodes) {
    if (node.layout) boxes.set(node.id, node.layout);
    names.set(node.id, nodeTitle(node, t));
  }
  const containers = new Set(graph.nodes.flatMap((node) => (node.parent ? [node.parent] : [])));
  const items: NavigationItem[] = [];
  const untraced = untracedToggles(graph, actions.toggles === true);

  const descriptionAttributes = (id: string) => {
    const text = badges
      .get(id)
      ?.flatMap((badge) =>
        (badge.kind === "finding" || badge.kind === "findings") && badge.title ? [badge.title] : [],
      )
      .join("\n");
    return text ? { "aria-description": text } : {};
  };
  const map = graph.processMap;
  const lanes = map === undefined ? undefined : processLanes(graph, t);
  const hintCounts = map?.hints === true ? processHintCounts(graph) : undefined;
  const bands = new Set(
    map?.lanes
      .filter((lane) => lane.kind === "managementBand" || lane.kind === "supportBand")
      .map((lane) => lane.group) ?? [],
  );
  const nodes: CanvasFlowNode[] = graph.groups.map((group) => {
    // On the process map only the stage headers are items (a click focuses the stage).
    const selectable =
      group.element !== undefined && (map === undefined || group.kind === "valueStage");
    const box = boxes.get(group.id);
    if (selectable) items.push({ id: group.id, anchor: groupAnchor(box) });
    const toggles = actions.toggles === true && group.collapsible === true;
    const own = badges.get(group.id) ?? [];
    const node: GroupFlowNode = {
      ...placement(group.id, undefined, boxes),
      type:
        map === undefined
          ? GROUP_NODE_TYPE
          : group.kind === "valueStage"
            ? PROCESS_STAGE_TYPE
            : PROCESS_LANE_TYPE,
      data: {
        group,
        badges: own,
        selectable,
        ...(toggles ? { toggles } : {}),
        ...(opens(group) ? { openable: true } : {}),
        ...(map !== undefined && group.kind === "valueStage"
          ? {
              stageIndex: map.stages.indexOf(group.element as (typeof map.stages)[number]),
              stageLast: map.stages.at(-1) === group.element,
              ...(map.grid === undefined ? {} : { stageTop: map.grid.stageTop }),
            }
          : {}),
        ...(lanes?.has(group.id) ? { lane: lanes.get(group.id) } : {}),
      },
      zIndex: -1,
      focusable: selectable,
      ariaLabel: groupAriaLabel(group, own, t),
      ...(selectable ? { ariaRole: "button" as const } : { ariaRole: "group" as const }),
      domAttributes: selectable
        ? {
            ...descriptionAttributes(group.id),
            "aria-roledescription": t("canvas.a11y.group"),
            "aria-pressed": false,
            tabIndex: -1,
          }
        : { "aria-roledescription": t("canvas.a11y.group"), ...descriptionAttributes(group.id) },
    };
    return node;
  });

  for (const viewNode of byDepth(graph.nodes)) {
    const parent = viewNode.parent && names.has(viewNode.parent) ? viewNode.parent : undefined;
    items.push({ id: viewNode.id, anchor: centre(boxes.get(viewNode.id)) });
    const tile = tiles.get(viewNode.id);
    const container = containers.has(viewNode.id);
    const text =
      tile && !container ? tileText(viewNode, tile.colorBy, tile, graph.heatmap?.refs) : undefined;
    const node: ElementFlowNode = {
      ...placement(viewNode.id, parent, boxes),
      type: map === undefined ? nodeTypeOf(viewNode.kind) : PROCESS_CARD_TYPE,
      data: {
        node: viewNode,
        ...((hintCounts?.get(viewNode.id) ?? 0) > 0
          ? { hintCount: hintCounts?.get(viewNode.id) }
          : {}),
        ...(map !== undefined && bands.has(viewNode.parent ?? "") ? { chip: true } : {}),
        badges: badges.get(viewNode.id) ?? [],
        container,
        ...(tile ? { tile } : {}),
        ...(text ? { tileText: text } : {}),
        ...(opens(viewNode) ? { openable: true } : {}),
        ...(untraced.has(viewNode.id) ? { toggles: untraced.get(viewNode.id) } : {}),
      },
      focusable: true,
      ariaLabel: nodeAriaLabel(viewNode, tile, text, t),
      ariaRole: "button",
      domAttributes: {
        "aria-roledescription": t("canvas.a11y.node"),
        ...descriptionAttributes(viewNode.id),
        "aria-pressed": false,
        tabIndex: -1,
      },
    };
    nodes.push(node);
  }

  const edges: CanvasFlowEdge[] = graph.edges
    .filter((edge) => names.has(edge.source) && names.has(edge.target))
    .map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: edgeTypeOf(edge.kind),
      data: {
        edge: sharedLabel(graph, edge) ? withoutLabel(edge) : edge,
        badges: badges.get(edge.id) ?? [],
      },
      focusable: actions.edgesFocusable === true,
      ...(actions.edgesFocusable ? { ariaRole: "button" as const } : {}),
      ariaLabel: edgeAriaLabel(edge, names, t),
      domAttributes: {
        "aria-roledescription": t("canvas.a11y.edge"),
        ...(actions.edgesFocusable ? { tabIndex: -1 } : {}),
        ...descriptionAttributes(edge.id),
      },
    }));

  if (actions.edgesFocusable) {
    for (const edge of edges) {
      const view = edge.data?.edge;
      items.push({ id: edge.id, anchor: midpoint(view?.layout?.points ?? []) });
    }
  }
  items.sort((a, b) => a.anchor.y - b.anchor.y || a.anchor.x - b.anchor.x || compare(a.id, b.id));
  return { nodes, edges, items };
}

/**
 * The process map's rows: what each lane draws besides its box. The label column and the stage
 * columns (from the layout's grid), the focused stage, the line under a name and whether the row
 * starts a group of departments (a top-level department, or the first row after a band or a
 * heading row is drawn above it).
 */
function processLanes(graph: ViewGraph, t: Translate): Map<string, ProcessLaneLabel> {
  const result = new Map<string, ProcessLaneLabel>();
  const map = graph.processMap;
  if (map === undefined) return result;
  const boxes = new Map(graph.groups.map((group) => [group.id, group]));
  const labelWidth = map.grid?.labelWidth ?? 164;
  const focus = map.stages.findIndex((stage) => boxes.get(`group:${stage}`)?.emphasis === "focus");
  for (const [index, lane] of map.lanes.entries()) {
    const box = boxes.get(lane.group)?.layout;
    const before = map.lanes[index - 1];
    const meta =
      lane.kind === "unplaced"
        ? t("views.processMap.unplacedMeta")
        : lane.kind !== "department" && !graph.nodes.some((node) => node.parent === lane.group)
          ? t("views.processMap.emptyBand")
          : undefined;
    const indent =
      lane.kind === "department" && (lane.depth > 0 || lane.titled === true)
        ? PROCESS_MAP_LABEL_INDENT
        : 0;
    const left = box?.x ?? 0;
    result.set(lane.group, {
      kind: lane.kind,
      depth: lane.depth,
      ...(meta === undefined ? {} : { meta }),
      ...(lane.heading === true ? { heading: true } : {}),
      ...(lane.titled === true ? { titled: true } : {}),
      labelWidth,
      nameWidth: Math.max(24, labelWidth - PROCESS_MAP_LABEL_INSET - indent - 8),
      columns: (map.grid?.columns ?? []).map((column) => ({
        x: column.x - left,
        width: column.width,
      })),
      focus,
      groupStart: lane.kind !== "department" || lane.depth === 0 || before?.kind !== "department",
    });
  }
  return result;
}

/**
 * A line of the lineage diagram whose label another line of its bundle carries: the
 * layout gives the label box to the bundle's last line only, as the SVG export draws it.
 */
function sharedLabel(graph: ViewGraph, edge: ViewEdge): boolean {
  return (
    graph.lineage !== undefined &&
    edge.label !== undefined &&
    edge.layout !== undefined &&
    edge.layout.label === undefined
  );
}

function withoutLabel(edge: ViewEdge): ViewEdge {
  const { label: _shared, ...rest } = edge;
  return rest;
}

/**
 * The lineage diagram's cards that collapse or expand the KPIs not yet traced to a source:
 * the collapsed card, or each untraced KPI's own grey card while they are expanded. An untraced
 * focus KPI is no such card.
 */
function untracedToggles(
  graph: ViewGraph,
  toggles: boolean,
): Map<string, "collapsed" | "expanded"> {
  const lineage = graph.lineage;
  const result = new Map<string, "collapsed" | "expanded">();
  if (lineage === undefined || !toggles) return result;
  if (lineage.collapsed !== undefined) {
    result.set(lineage.collapsed, "collapsed");
    return result;
  }
  const untraced = new Set<string>(lineage.untraced);
  for (const node of graph.nodes) {
    if (node.emphasis === "context" && untraced.has(node.element)) result.set(node.id, "expanded");
  }
  return result;
}

function placement(
  id: string,
  parent: string | undefined,
  boxes: ReadonlyMap<string, ViewBox>,
): Pick<Node, "id" | "position" | "width" | "height" | "handles" | "parentId"> {
  const box = boxes.get(id);
  const origin = parent ? boxes.get(parent) : undefined;
  const width = box?.width ?? FALLBACK_SIZE.width;
  const height = box?.height ?? FALLBACK_SIZE.height;
  return {
    id,
    position: { x: (box?.x ?? 0) - (origin?.x ?? 0), y: (box?.y ?? 0) - (origin?.y ?? 0) },
    width,
    height,
    handles: handlesOf(width, height),
    ...(parent ? { parentId: parent } : {}),
  };
}

/** One target handle (top centre) and one source handle (bottom centre), as the nodes render. */
function handlesOf(width: number, height: number): NodeHandle[] {
  return [
    { id: null, type: "target", position: Position.Top, x: width / 2, y: 0, width: 1, height: 1 },
    {
      id: null,
      type: "source",
      position: Position.Bottom,
      x: width / 2,
      y: height,
      width: 1,
      height: 1,
    },
  ];
}

/** Nodes with every parent node before its children (React Flow requires it), stable otherwise. */
function byDepth(nodes: readonly ViewNode[]): ViewNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const depths = new Map<string, number>();
  const depth = (node: ViewNode, seen: Set<string>): number => {
    const known = depths.get(node.id);
    if (known !== undefined) return known;
    const parent = node.parent ? byId.get(node.parent) : undefined;
    const value = parent && !seen.has(parent.id) ? depth(parent, seen.add(node.id)) + 1 : 0;
    depths.set(node.id, value);
    return value;
  };
  return nodes
    .map((node, index) => ({ node, index, depth: depth(node, new Set()) }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map(({ node }) => node);
}

function badgesByTarget(badges: readonly ViewBadge[]): Map<string, ViewBadge[]> {
  const result = new Map<string, ViewBadge[]>();
  for (const badge of badges) {
    const list = result.get(badge.target);
    if (list) list.push(badge);
    else result.set(badge.target, [badge]);
  }
  return result;
}

function centre(box: ViewBox | undefined): ViewPoint {
  if (!box) return { x: 0, y: 0 };
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Groups are reached at their label (top left), not at their centre, which their content covers. */
function groupAnchor(box: ViewBox | undefined): ViewPoint {
  if (!box) return { x: 0, y: 0 };
  return { x: box.x + Math.min(24, box.width / 2), y: box.y + Math.min(12, box.height / 2) };
}

/**
 * A node's accessible name: kind and title, status, a capability's bucket and then the systems and
 * processes its tile lists, severity, change.
 */
function nodeAriaLabel(
  node: ViewNode,
  tile: HeatmapTile | undefined,
  text: TileText | undefined,
  t: Translate,
): string {
  const lines = [text?.second, text?.third].filter((line) => line !== undefined);
  return [
    t("canvas.node.label", { kind: kindLabel(node.kind, t), name: nodeTitle(node, t) }),
    ...node.status.map((status) => t(`views.legend.status.${status}`)),
    tile && labelText(tile.label, t),
    node.propertyFacet && propertyText(node.propertyFacet, t),
    ...lines.filter((line) => line.kind !== "bucket").map((line) => tileLineText(line, t)),
    node.severity && t(`diagnostics.severity.${node.severity}`),
    node.change && t(`views.legend.change.${node.change}`),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * A group's accessible name; a collapsed one says so and what it holds, then its badges
 * (the findings and changes inside): "Abteilung: Vertrieb, zugeklappt, 6 Systeme, 2 Befunde".
 */
function groupAriaLabel(group: ViewGroup, badges: readonly ViewBadge[], t: Translate): string {
  const name = labelText(group.label, t);
  const collapsed = group.collapsed;
  return [
    group.element
      ? t("canvas.node.label", {
          // A process map column is its stage („Abschnitt: Auftrag“).
          kind: kindLabel(group.kind === "valueStage" ? "stage" : group.kind, t),
          name,
        })
      : name,
    ...(collapsed === undefined
      ? []
      : [
          t("canvas.group.collapsed"),
          ...collapsed.counts.map((part) => labelText(part.label, t)),
          ...badges.map((badge) => labelText(badge.label, t)),
        ]),
    group.propertyFacet && propertyText(group.propertyFacet, t),
    group.severity && t(`diagnostics.severity.${group.severity}`),
    group.change && t(`views.legend.change.${group.change}`),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * An edge's accessible name. A bundled edge has no direction and names its count: "14
 * Schnittstellen zwischen Vertrieb und Produktion".
 */
function edgeAriaLabel(edge: ViewEdge, names: ReadonlyMap<string, string>, t: Translate): string {
  const steps = edgeSteps(edge);
  const ends = { source: names.get(edge.source), target: names.get(edge.target) };
  const kind = t(`views.legend.edge.${edge.kind}`);
  return [
    edge.bundle === undefined
      ? t(edge.bidirectional ? "canvas.edge.labelBoth" : "canvas.edge.label", { kind, ...ends })
      : t(`canvas.edge.bundle.${edge.kind === "interface" ? "interface" : "other"}`, {
          count: edge.bundle.count,
          kind,
          ...ends,
        }),
    edge.bundle === undefined && edge.label && labelText(edge.label, t),
    ...edge.status.map((status) => t(`views.legend.status.${status}`)),
    steps.length > 0 && t("canvas.edge.steps", { steps: steps.join(", ") }),
    edge.severity && t(`diagnostics.severity.${edge.severity}`),
    edge.change && t(`views.legend.change.${edge.change}`),
  ]
    .filter(Boolean)
    .join(", ");
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
