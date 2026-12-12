/** `<ViewCanvas>` and its parts: React Flow rendering of view graphs. */

export { ACTION_SELECTOR, type CanvasActions } from "./actions";
export {
  DRILL_DURATION,
  DRILL_WAIT,
  type DrillFocus,
  type DrillOpen,
  drillFocus,
  drillFromViewport,
  openedItem,
  screenBox,
} from "./drill";
export {
  EDGE_KIND_STYLES,
  type EdgeKindStyle,
  type EdgeTone,
  edgeArrows,
  edgeTone,
} from "./edge-styles";
export {
  FIT_MAX_ZOOM,
  FIT_PADDING,
  type FitAlign,
  type FitFill,
  fitRoom,
  fitViewport,
  PRESENT_FIT_MAX_ZOOM,
  READABLE_ZOOM,
  startViewport,
  viewBounds,
} from "./fit";
export {
  type HeatmapTile,
  heatmapBuckets,
  heatmapTiles,
  TILE_LOOKS,
  type TileLook,
  tileLook,
} from "./heatmap";
export { EDGE_TYPES, GROUP_NODE_TYPE, NODE_TYPES } from "./kinds";
export { LegendToggle, ViewLegend, type ViewLegendProps } from "./legend";
export {
  ColourProfileProvider,
  facetColour,
  isPaletteColour,
  PALETTE_CLASSES,
  PALETTE_COLOURS,
  type PaletteClasses,
  type PaletteColour,
  type ProfileColourMap,
  useValueColours,
  type ValueColours,
} from "./palette";
export {
  type ProcessRole,
  processHintCounts,
  processMapEdges,
  processMapRoles,
} from "./process-map";
export { stageTargetTitle } from "./process-map-nodes";
export { propertySwatchClass, propertyTextClass } from "./property";
export {
  type CanvasEdgeData,
  type CanvasFlowEdge,
  type CanvasFlowNode,
  type ElementNodeData,
  type FlowActions,
  type FlowGraph,
  type GroupNodeData,
  type NavigationItem,
  toFlow,
} from "./to-flow";
export { ViewCanvas, type ViewCanvasHandle, type ViewCanvasProps } from "./view-canvas";
export {
  type CanvasEdgeKind,
  COVERAGES,
  type Coverage,
  edgeSteps,
  nodeCoverage,
  type Translate,
} from "./vocabulary";
