import type { BpmnDocument, BpmnFiles } from "@c4visual/bpmn";
import {
  type CompanyModel,
  elementsOfKind,
  type Process,
  type ProcessKey,
  type ProcessStep,
} from "@c4visual/model";

/**
 * The model with the BPMN names of its steps (spec §13: with BPMN, names come from the BPMN
 * file). A step of a process whose `bpmn` file parsed takes the name of the flow node with its
 * id, unless the DSL gives it a name of its own: the DSL name wins. A blank DSL name counts as
 * none (as for C4V-PR-006). Steps whose id is no flow node (C4V-PR-002), flow nodes without a
 * name, and processes whose file is missing or unreadable keep what the DSL says.
 *
 * Pure: returns a new model when a step gets a name (the other elements are shared), else the
 * model itself. Element and step order stay as they are.
 */
export function withBpmnStepNames(model: CompanyModel, files: BpmnFiles): CompanyModel {
  const named: Record<ProcessKey, Process> = {};
  for (const process of elementsOfKind(model, "process")) {
    if (process.bpmnFile === undefined) continue;
    const parsed = files.get(process.bpmnFile);
    if (!parsed?.ok) continue;
    const steps = namedSteps(process.steps, flowNodeNames(parsed.document));
    if (steps !== process.steps) named[process.key] = { ...process, steps };
  }
  if (Object.keys(named).length === 0) return model;
  // Spreading keeps the key order of `model.elements`: replaced entries stay where they were.
  return { ...model, elements: { ...model.elements, ...named } };
}

/** Flow-node id → name, for the flow nodes of every pool that have one. */
function flowNodeNames(document: BpmnDocument): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const node of document.flowNodes) {
    if (node.name !== undefined) names.set(node.id, node.name);
  }
  return names;
}

/** `steps` with BPMN names filled in, or `steps` itself when no step changes. */
function namedSteps(
  steps: readonly ProcessStep[],
  names: ReadonlyMap<string, string>,
): readonly ProcessStep[] {
  let changed = false;
  const result = steps.map((step) => {
    if (step.name !== undefined && step.name.trim() !== "") return step;
    const name = names.get(step.id);
    if (name === undefined) return step;
    changed = true;
    // `name` right after `id`, where the DSL builder puts it.
    const { id, name: _blank, ...rest } = step;
    return { id, name, ...rest };
  });
  return changed ? result : steps;
}
