import {
  type CompanyModel,
  compareDiagnostics,
  type Diagnostic,
  describedTarget,
  elementsOfKind,
  type Process,
  type ProcessKey,
  selectionOf,
} from "@c4visual/model";
import type { BpmnFiles } from "../types";

/**
 * C4V-DOC-004 (warning): a `describes … step "…"` line names a step the process does not have (spec §13,
 * spec 1.6, ADR-0049 §2), at the document, once per step. A process has the steps of its `.c4v` file and
 * the tasks of its drawing, as the coverage counts them (`BpmnFlowNode.task`); an event, a gateway or an
 * expanded sub-process counts only with a `step`. While the `bpmn` file a process names is missing or
 * cannot be read (C4V-PR-001, C4V-PR-007), nobody knows its tasks and nothing is reported.
 */
export function unknownDescribedSteps(model: CompanyModel, files: BpmnFiles): Diagnostic[] {
  const known = new Map<ProcessKey, ReadonlySet<string> | undefined>();
  const stepsOf = (process: Process): ReadonlySet<string> | undefined => {
    if (!known.has(process.key)) known.set(process.key, stepIds(process, files));
    return known.get(process.key);
  };
  return elementsOfKind(model, "document")
    .flatMap((document) =>
      document.describes.flatMap((target): Diagnostic[] => {
        const { step } = target;
        if (step === undefined) return [];
        const process = describedTarget(model, document, target);
        if (process?.kind !== "process" || stepsOf(process)?.has(step) !== false) return [];
        return [
          {
            code: "C4V-DOC-004",
            severity: "warning",
            params: { document: document.key, process: process.key, step },
            target: document.key,
            source: selectionOf(document.provenance),
          },
        ];
      }),
    )
    .sort(compareDiagnostics);
}

/** The steps of `process`, declared or drawn; `undefined` while its drawing cannot be read. */
function stepIds(process: Process, files: BpmnFiles): ReadonlySet<string> | undefined {
  const declared = process.steps.map(({ id }) => id);
  if (process.bpmnFile === undefined) return new Set(declared);
  const bpmn = files.get(process.bpmnFile);
  if (bpmn?.ok !== true) return undefined;
  const drawn = bpmn.document.flowNodes.filter(({ task }) => task).map(({ id }) => id);
  return new Set([...declared, ...drawn]);
}
