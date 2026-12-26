import { type BpmnDocument, type BpmnFiles, flowGraph, stepOrder } from "@c4visual/bpmn";
import {
  type CompanyModel,
  elementsOfKind,
  type Process,
  type ProcessKey,
  type StepFlow,
  type StepSequence,
  type StepSequences,
} from "@c4visual/model";

/**
 * The BPMN step order of every process whose `bpmn` file parsed, by process key (in key order):
 * what the process rules (`RuleContext`) and the journey view (`ViewContext`) walk. Processes
 * without BPMN, or whose file is missing or unreadable, have no entry and use their written order.
 */
export function stepSequencesOf(model: CompanyModel, files: BpmnFiles): StepSequences {
  const sequences: Record<ProcessKey, StepSequence> = {};
  // Order and flow graph once per file, shared by every process that names it.
  const graphs = new Map<string, { order: readonly string[]; flow: StepFlow }>();
  for (const process of elementsOfKind(model, "process")) {
    if (process.bpmnFile === undefined) continue;
    const parsed = files.get(process.bpmnFile);
    if (!parsed?.ok) continue;
    let graph = graphs.get(process.bpmnFile);
    if (graph === undefined) {
      graph = { order: stepOrder(parsed.document), flow: flowGraph(parsed.document) };
      graphs.set(process.bpmnFile, graph);
    }
    const lanes = lanesOf(process, parsed.document);
    const tasks = drawnTasks(process, parsed.document);
    sequences[process.key] = {
      order: graph.order,
      lanes,
      flow: graph.flow,
      ...(Object.keys(tasks).length === 0 ? {} : { tasks }),
    };
  }
  return sequences;
}

/** The drawn tasks without a `step`, by id: their names (`StepSequence.tasks`). */
function drawnTasks(process: Process, document: BpmnDocument): Record<string, string> {
  const declared = new Set(process.steps.map(({ id }) => id));
  const tasks: Record<string, string> = {};
  for (const node of document.flowNodes) {
    if (node.task && !declared.has(node.id)) tasks[node.id] = node.name ?? "";
  }
  return tasks;
}

/**
 * A process's sequence: `order`, every flow node of the file in `stepOrder` (all pools), the
 * display order; `flow`, the file's `flowGraph`, which the handovers follow (spec §13, ADR-0030);
 * both computed once per file and shared. `lanes` (this function): per flow node, the closest lane
 * the process maps with a `lane` statement, looking at the node's innermost lane, then its
 * enclosing lanes, then its pool (participant). A node in no mapped lane gets its innermost lane,
 * else its pool; a node in neither has no entry. Keys in flow-node id order.
 */
function lanesOf(process: Process, document: BpmnDocument): Record<string, string> {
  const mapped = new Set(process.lanes.map((lane) => lane.id));
  const parentLane = new Map(document.lanes.map((lane) => [lane.id, lane.parent]));
  const pool = new Map(document.processes.map((bpmnProcess) => [bpmnProcess.id, bpmnProcess]));

  const lanes: Record<string, string> = {};
  for (const node of document.flowNodes) {
    const candidates: string[] = [];
    for (let lane = node.lane; lane !== undefined; lane = parentLane.get(lane)) {
      if (candidates.includes(lane)) break;
      candidates.push(lane);
    }
    const participant = pool.get(node.process)?.participant;
    if (participant !== undefined) candidates.push(participant);
    const lane = candidates.find((id) => mapped.has(id)) ?? candidates[0];
    if (lane !== undefined) lanes[node.id] = lane;
  }
  return lanes;
}
