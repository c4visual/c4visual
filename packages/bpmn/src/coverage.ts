import type { Process, ProcessKey } from "@c4visual/model";
import { stepOrder } from "./order";
import type { BpmnDocument } from "./types";

/** How many BPMN tasks of a process's file are mapped to a DSL step. */
export interface ProcessCoverage {
  readonly process: ProcessKey;
  /** BPMN tasks in the file (`BpmnFlowNode.task`), in every pool. */
  readonly total: number;
  /** Task ids with a `step`, in step order. */
  readonly mapped: readonly string[];
  /** Task ids without a `step`, in step order (C4V-PR-004). */
  readonly unmapped: readonly string[];
}

/**
 * Coverage of `process` against its parsed BPMN file. Only tasks count (see `BpmnFlowNode.task`);
 * steps mapped to events or gateways are allowed but neither raise nor lower it. A file without
 * tasks is fully covered.
 */
export function processCoverage(process: Process, document: BpmnDocument): ProcessCoverage {
  const tasks = new Set(document.flowNodes.filter((node) => node.task).map((node) => node.id));
  const steps = new Set(process.steps.map((step) => step.id));
  const ordered = stepOrder(document).filter((id) => tasks.has(id));
  return {
    process: process.key,
    total: ordered.length,
    mapped: ordered.filter((id) => steps.has(id)),
    unmapped: ordered.filter((id) => !steps.has(id)),
  };
}
