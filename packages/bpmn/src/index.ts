/**
 * BPMN 2.0 parsing for linking and analysis: flow nodes, lanes, step order, flow graph, coverage,
 * diff and deterministic new-diagram generation.
 */

export { processBranches } from "./branches";
export { type ProcessCoverage, processCoverage } from "./coverage";
export {
  type BpmnDiff,
  type BpmnFlowEnds,
  type BpmnFlowNodeDiff,
  type BpmnLaneDiff,
  type BpmnLaneMove,
  type BpmnMessageFlowDiff,
  type BpmnReconnect,
  type BpmnRename,
  type BpmnRetype,
  type BpmnSequenceFlowDiff,
  bpmnSemanticsEqual,
  bpmnUnlistedChanges,
  diffBpmn,
} from "./diff";
export { exchangeNames, type NamePlace } from "./exchange-names";
export { flowGraph } from "./flow";
export { type BpmnGenerationResult, generateBpmn } from "./generate";
export { type BpmnLinkResult, bpmnLinkRules, checkBpmnLinks } from "./links";
export { stepOrder } from "./order";
export { bpmnFilePaths, parseBpmn, parseBpmnFiles } from "./parse";
export type { BpmnLinkContext, BpmnLinkRule } from "./rules/rule";
export type {
  BpmnBounds,
  BpmnDocument,
  BpmnFiles,
  BpmnFlowNode,
  BpmnFlowNodeCategory,
  BpmnLane,
  BpmnLink,
  BpmnMessageFlow,
  BpmnParseError,
  BpmnParseResult,
  BpmnParticipant,
  BpmnProcess,
  BpmnSequenceFlow,
} from "./types";
export { type UnknownLinkIds, unknownLinkIds } from "./unknown-link-ids";
