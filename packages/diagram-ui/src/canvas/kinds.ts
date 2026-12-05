/**
 * React Flow registries: node type per element kind (the one table to extend for node kinds) and
 * edge type per edge kind (from the style table in `edge-styles.ts`). Kinds missing here are drawn
 * by the `generic` entries.
 */
import type { ElementKind } from "@c4visual/model";
import type { EdgeTypes, NodeTypes } from "@xyflow/react";
import { EDGE_KIND_STYLES } from "./edge-styles";
import { CanvasEdge } from "./edges";
import { CapabilityNode, ElementNode, GroupNode } from "./nodes";
import { ProcessCardNode, ProcessLaneNode, ProcessStageNode } from "./process-map-nodes";

/** React Flow node type of the view graph's groups (lanes). */
export const GROUP_NODE_TYPE = "viewGroup";

/** The process map's node types: its cards, stage headers and rows (`to-flow.ts`). */
export const PROCESS_CARD_TYPE = "processCard";
export const PROCESS_STAGE_TYPE = "processStage";
export const PROCESS_LANE_TYPE = "processLane";

/**
 * Element kind → node component. Element cards pick their icon from the kind; capabilities are
 * tiles showing their coverage.
 */
export const NODE_TYPES = {
  [GROUP_NODE_TYPE]: GroupNode,
  [PROCESS_CARD_TYPE]: ProcessCardNode,
  [PROCESS_STAGE_TYPE]: ProcessStageNode,
  [PROCESS_LANE_TYPE]: ProcessLaneNode,
  system: ElementNode,
  module: ElementNode,
  container: ElementNode,
  component: ElementNode,
  actor: ElementNode,
  role: ElementNode,
  asset: ElementNode,
  zone: ElementNode,
  capability: CapabilityNode,
  masterData: ElementNode,
  attributeGroup: ElementNode,
  transactionData: ElementNode,
  generic: ElementNode,
} as const satisfies NodeTypes & Partial<Record<ElementKind, unknown>>;

/** One edge type per kind of `EDGE_KIND_STYLES`, plus `generic`. */
export const EDGE_TYPES: EdgeTypes = Object.fromEntries(
  [...Object.keys(EDGE_KIND_STYLES), "generic"].map((kind) => [kind, CanvasEdge]),
);

/** React Flow node type of an element kind: the kind itself, `generic` if it has no entry. */
export function nodeTypeOf(kind: string): string {
  return kind !== GROUP_NODE_TYPE && Object.hasOwn(NODE_TYPES, kind) ? kind : "generic";
}
