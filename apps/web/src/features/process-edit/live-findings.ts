/**
 * The live findings of the process editor (web-process-editor-live-findings): what the unsaved
 * drawing and links do to the findings, before anything is saved. Pure.
 *
 * The working copy (the working-copy worker) compiles the edited `.c4v` and `.bpmn` files. A link
 * whose BPMN element the drawing no longer has (`orphanedLinks`: a step of a deleted task, also
 * one drawn and linked in this session, or the lane mapping of a deleted lane or pool) is a link
 * the save removes (web-process-editor-save, "orphaned links"), not a finding: its C4V-PR-002, and
 * every other finding about such a step, is left out of the working copy's findings before they
 * are compared with the loaded commit's, and so are the findings about the process it calls
 * (`findingsOfRemovedCalls`), so the findings are those of the working copy as the
 * save will write it. Undoing the deletion brings the link back.
 */
import { type BpmnDocument, unknownLinkIds } from "@c4visual/bpmn";
import {
  type CompanyModel,
  type Diagnostic,
  type DiagnosticsDelta,
  diagnosticsDelta,
  type ModelDocument,
  type Process,
  type ProcessKey,
} from "@c4visual/model";
import { findingsOfRemovedCalls } from "../process-journey/called-process-findings";
import { stepFindings } from "../process-journey/journey-data";

/** One side of the comparison: a compile's findings. */
export interface FindingsSide {
  readonly diagnostics: readonly Diagnostic[];
}

export interface LiveFindings extends DiagnosticsDelta {
  /**
   * The new errors: the "no new errors" gate (ADR-0021) refuses a save, as a proposal or a
   * commit, while there is one.
   */
  readonly blocking: readonly Diagnostic[];
}

/** Links of a process that point at a BPMN element the drawing no longer has. */
export interface OrphanedLinks {
  /** Step ids (BPMN flow-node ids), sorted. */
  readonly steps: readonly string[];
  /** Lane ids (BPMN lanes or participants), sorted. */
  readonly lanes: readonly string[];
  /**
   * Tasks the drawing lost that no `step` declares, but a document describes (ADR-0049 §2: a drawn task is a step),
   * sorted. Also one that is still drawn, but no longer as a task.
   */
  readonly tasks: readonly string[];
}

export const NO_ORPHANS: OrphanedLinks = { steps: [], lanes: [], tasks: [] };

/** One side of the orphan check: the process and its parsed `.bpmn`. */
export interface ProcessSide {
  readonly process: Process | undefined;
  readonly document: BpmnDocument | undefined;
  /** The documents of the model the process is from. */
  readonly documents?: readonly ModelDocument[];
}

/**
 * The links this edit leaves without their BPMN element (C4V-PR-002, `unknownLinkIds`): steps and
 * lanes of `after`'s process that its drawing does not contain, except those that pointed at
 * nothing already in the loaded commit (`before`), which the save leaves as they are. A task
 * deleted on the canvas, also one drawn and linked in this session, makes its step an orphan; a
 * deleted lane or pool its lane mapping. The save (web-process-editor-save) removes the same ones.
 */
export function orphanedLinks(before: ProcessSide, after: ProcessSide): OrphanedLinks {
  if (after.process === undefined || after.document === undefined) return NO_ORPHANS;
  const now = unknownLinkIds(after.process, after.document);
  const tasks = lostTasks(before, after);
  if (now.steps.length === 0 && now.lanes.length === 0 && tasks.length === 0) return NO_ORPHANS;
  const old =
    before.process === undefined || before.document === undefined
      ? NO_ORPHANS
      : unknownLinkIds(before.process, before.document);
  return {
    steps: now.steps.filter((id) => !old.steps.includes(id)),
    lanes: now.lanes.filter((id) => !old.lanes.includes(id)),
    tasks,
  };
}

/** See `OrphanedLinks.tasks`. A line that named nothing in the loaded commit already stays as it is. */
function lostTasks(before: ProcessSide, after: ProcessSide): readonly string[] {
  const { process, document } = after;
  if (process === undefined || document === undefined || before.document === undefined) return [];
  const tasksOf = (drawing: BpmnDocument) =>
    new Set(drawing.flowNodes.filter(({ task }) => task).map(({ id }) => id));
  const was = tasksOf(before.document);
  const is = tasksOf(document);
  const declared = new Set(process.steps.map(({ id }) => id));
  const described = (after.documents ?? []).flatMap(({ describes }) =>
    describes.flatMap(({ target, step }) =>
      target === process.key && step !== undefined ? [step] : [],
    ),
  );
  return [...new Set(described)]
    .filter((id) => was.has(id) && !is.has(id) && !declared.has(id))
    .sort((a, b) => (a < b ? -1 : 1));
}

/** How many links the save removes: the orphaned steps, lanes and described tasks. */
export function orphanCount(orphans: OrphanedLinks): number {
  return orphans.steps.length + orphans.lanes.length + orphans.tasks.length;
}

/**
 * The findings delta from the loaded commit (`before`) to the working copy (`after`) of the
 * process editor, without the findings about `orphans` (links the save removes: every finding
 * about an orphaned step, the C4V-PR-010 and C4V-PR-011 that only its call causes, the C4V-PR-002
 * of an orphaned lane): the new ones, the fixed ones, and
 * the new errors that block a save.
 */
export function liveFindings(
  before: FindingsSide,
  after: FindingsSide & { readonly model: CompanyModel },
  process: ProcessKey,
  orphans: OrphanedLinks,
): LiveFindings {
  const lanes = new Set(orphans.lanes);
  const gone = new Set([...orphans.steps, ...orphans.tasks]);
  const dropped = new Set([
    ...orphans.steps.flatMap((id) => stepFindings(after.diagnostics, process, id)),
    ...findingsOfRemovedCalls(after.model, after.diagnostics, process, orphans.steps),
    ...after.diagnostics.filter(
      (diagnostic) =>
        diagnostic.code === "C4V-PR-002" &&
        diagnostic.target === process &&
        typeof diagnostic.params.bpmnId === "string" &&
        lanes.has(diagnostic.params.bpmnId),
    ),
    // The save takes the lines of the documents that name such a step along (ADR-0049 §3).
    ...after.diagnostics.filter(
      ({ code, params }) =>
        code === "C4V-DOC-004" &&
        params.process === process &&
        typeof params.step === "string" &&
        gone.has(params.step),
    ),
  ]);
  const delta = diagnosticsDelta(
    before.diagnostics,
    after.diagnostics.filter((diagnostic) => !dropped.has(diagnostic)),
  );
  return {
    ...delta,
    blocking: delta.introduced.filter((diagnostic) => diagnostic.severity === "error"),
  };
}
