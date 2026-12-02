import type { Process } from "@c4visual/model";
import { compareIds } from "./compare";
import type { BpmnDocument } from "./types";

/** The ids a process links that its parsed BPMN file does not contain. */
export interface UnknownLinkIds {
  /** `step` ids that are not a flow node of the file, sorted, without duplicates. */
  readonly steps: readonly string[];
  /** `lane` ids that are neither a lane nor a participant (pool) of the file, sorted, without duplicates. */
  readonly lanes: readonly string[];
}

/**
 * The step and lane ids of `process` that point at nothing in `document` (C4V-PR-002). A step id
 * must be a flow node (task, event, gateway, sub-process); a lane id must be a lane or a
 * participant. Ids are sorted in code-unit order.
 */
export function unknownLinkIds(process: Process, document: BpmnDocument): UnknownLinkIds {
  const flowNodes = new Set(document.flowNodes.map((node) => node.id));
  const laneTargets = new Set([
    ...document.lanes.map((lane) => lane.id),
    ...document.participants.map((participant) => participant.id),
  ]);
  const missing = (ids: readonly string[], known: ReadonlySet<string>): readonly string[] =>
    [...new Set(ids.filter((id) => !known.has(id)))].sort(compareIds);
  return {
    steps: missing(
      process.steps.map((step) => step.id),
      flowNodes,
    ),
    lanes: missing(
      process.lanes.map((lane) => lane.id),
      laneTargets,
    ),
  };
}
