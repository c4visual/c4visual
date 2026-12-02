/**
 * Who performs a task (web-step-linking-lanes-expert, spec §13): its step's own `role`, else the
 * performer of the closest lane the process maps (`lane <id> { role … }`), looking at the task's
 * lane, the lanes enclosing it, then its pool, as the engine does (`stepSequences`). And the
 * other way round: the tasks a lane's performer applies to ("Gilt für n Aufgaben ohne eigene
 * Rolle"). The coverage of the drawing as it is comes from `processCoverage` over
 * `Drawing.document`.
 */
import type { Process, ProcessLane } from "@c4visual/model";
import type { Drawing } from "./drawing";

/** The process's lane statement a task with this lane chain gets its role from. */
export function mappedLane(process: Process, chain: readonly string[]): ProcessLane | undefined {
  for (const id of chain) {
    const lane = process.lanes.find((candidate) => candidate.id === id);
    if (lane !== undefined) return lane;
  }
  return undefined;
}

/**
 * The tasks (in step order) whose role `lane`'s performer is, or would be once set: tasks
 * without a role of their own whose lane chain reaches `lane` before any lane the process maps.
 */
export function laneTasks(drawing: Drawing, process: Process, lane: string): string[] {
  const mapped = new Set(process.lanes.map((candidate) => candidate.id));
  return drawing.tasks.filter((id) => {
    const chain = drawing.laneChain(id);
    const index = chain.indexOf(lane);
    if (index < 0 || chain.slice(0, index).some((other) => mapped.has(other))) return false;
    return process.steps.find((step) => step.id === id)?.performer === undefined;
  });
}
