import type { BpmnTaskType } from "@c4visual/diagram-ui";
import type { ProcessKey } from "@c4visual/model";

/**
 * When the process editor draws a task as a BPMN call activity (ADR-0025, ADR-0048): linking it to
 * a process does, clearing the link gives the task its earlier type back. Pure; the page asks
 * after the link applied and hands the answer to the modeler (`BpmnModelerHandle.retypeTask`),
 * which leaves events, gateways and sub-processes as they are.
 */

const CALL_ACTIVITY = "bpmn:CallActivity";

/** Every type a task is drawn as beside the call activity: those the modeler changes between. */
const TASK_TYPES: ReadonlySet<string> = new Set<BpmnTaskType>([
  "bpmn:Task",
  "bpmn:BusinessRuleTask",
  "bpmn:ManualTask",
  "bpmn:ReceiveTask",
  "bpmn:ScriptTask",
  "bpmn:SendTask",
  "bpmn:ServiceTask",
  "bpmn:UserTask",
]);

function isTaskType(type: string | undefined): type is BpmnTaskType {
  return type !== undefined && TASK_TYPES.has(type);
}

/** The step as the editor loaded it: its drawn type and the process it called. */
export interface LoadedStep {
  readonly type: string | undefined;
  readonly calls: ProcessKey | undefined;
}

export interface Redraw {
  /** The type to draw the element as; `undefined`: it stays as it is. */
  readonly type: BpmnTaskType | undefined;
  /** What a cleared link gives back from now on (`before` of the next change). */
  readonly before: BpmnTaskType | undefined;
}

/**
 * What a step's applied `calls` change does to its drawing.
 *
 * `current` is the drawn type now, `before` what the last change of this step kept, `calls` the
 * process set (`null`: cleared) and `wasCalling` whether the step called one before. A cleared
 * step gets the type it had before it was linked in this session, else the loaded one, else a
 * plain task. A call activity that had no link before stays one.
 */
export function redrawForCalls(change: {
  readonly current: string | undefined;
  readonly before: BpmnTaskType | undefined;
  readonly calls: ProcessKey | null;
  readonly wasCalling: boolean;
  readonly loaded: LoadedStep;
}): Redraw {
  const { current, before, loaded } = change;
  if (change.calls !== null) {
    if (isTaskType(current)) return { type: CALL_ACTIVITY, before: current };
    // Already a call activity. An earlier type is kept: undoing the redraw of a cleared link
    // brings the call activity back, and linking that one again must not forget the task.
    const own = current === CALL_ACTIVITY && before === undefined && !change.wasCalling;
    return { type: undefined, before: own ? CALL_ACTIVITY : before };
  }
  if (current !== CALL_ACTIVITY) return { type: undefined, before };
  const unlinkedAtLoad = loaded.type === CALL_ACTIVITY && loaded.calls === undefined;
  const type =
    before ??
    (isTaskType(loaded.type) ? loaded.type : unlinkedAtLoad ? CALL_ACTIVITY : "bpmn:Task");
  return { type: type === CALL_ACTIVITY ? undefined : type, before: type };
}
