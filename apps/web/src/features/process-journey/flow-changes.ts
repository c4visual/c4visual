/**
 * The change marks of the journey's live Flow pane: on a compared ref
 * (a scenario, or with `compare`) with "Änderungen zeigen" on, the BPMN pane marks new, changed
 * and removed tasks with the ProcessReview markers (`processChanges`, the proposal review's
 * "Änderungen im Ablauf"). Pure: which process drawing the comparison answer changed, or why the
 * pane shows a neutral note instead (a read-only ref, an unsupported comparison, no BPMN diagram).
 */
import type { CompareResponse } from "@c4visual/api-contract";
import type { CompanyModel, Process } from "@c4visual/model";
import { refDisplayKind } from "../../lib/refs";
import { type ReviewedProcess, reviewedProcesses } from "../proposals/process-changes";

/** Why the Flow pane shows a neutral note instead of change marks. */
export type FlowNoteReason = "readOnly" | "unavailable" | "noDiagram";

export type FlowComparison =
  /** The comparison changes nothing in this process's drawing or step links: no marks. */
  | { readonly kind: "unchanged" }
  | { readonly kind: "note"; readonly reason: FlowNoteReason }
  /** Mark the drawing as the ProcessReview panel does for `entry`. */
  | { readonly kind: "marks"; readonly entry: ReviewedProcess };

/**
 * What the Flow pane of `process` shows for the comparison `answer` of `currentRef`:
 * - a read-only ref (a snapshot, the demo, a commit id) never marks its flow (`readOnly`);
 * - a process without a BPMN diagram has no ProcessReview markers (`noDiagram`);
 * - a drawing the server could not compare (`CompareResponse.diagrams`, `unavailable`) shows no
 *   invented marks (`unavailable`);
 * - a drawing it compared is marked (`added` or `modified` against `answer.from`), and a drawing
 *   that only changed step links or lane roles too (`unchanged`: "neu verknüpft"), as the review
 *   does (`reviewedProcesses`).
 */
export function flowComparison(
  answer: Pick<CompareResponse, "diagrams" | "diff">,
  process: Process,
  model: CompanyModel,
  currentRef: string,
): FlowComparison {
  const kind = refDisplayKind(currentRef);
  if (kind === "snapshot" || kind === "demo" || kind === "commit") {
    return { kind: "note", reason: "readOnly" };
  }
  if (process.bpmnFile === undefined) return { kind: "note", reason: "noDiagram" };
  const changed = answer.diff.changed.find((entry) => entry.key === process.key);
  const drawing = answer.diagrams.find((entry) => entry.process === process.key);
  if (drawing !== undefined) {
    if (drawing.comparison === "unavailable") return { kind: "note", reason: "unavailable" };
    return {
      kind: "marks",
      entry: {
        process: process.key,
        bpmnFile: drawing.bpmnFile,
        ...(drawing.beforeBpmnFile === undefined ? {} : { beforeBpmnFile: drawing.beforeBpmnFile }),
        file: drawing.file,
        ...(changed === undefined ? {} : { changed }),
      },
    };
  }
  // No drawing change: the step links or lane roles may still have changed ("neu verknüpft").
  const links = reviewedProcesses({ files: [], diff: answer.diff }, model).find(
    (entry) => entry.process === process.key,
  );
  return links === undefined ? { kind: "unchanged" } : { kind: "marks", entry: links };
}
