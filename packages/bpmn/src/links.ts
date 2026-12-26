import {
  type CompanyModel,
  compareDiagnostics,
  type Diagnostic,
  elementsOfKind,
} from "@c4visual/model";
import { type ProcessCoverage, processCoverage } from "./coverage";
import { unknownDescribedSteps } from "./rules/doc-004";
import { pr001 } from "./rules/pr-001";
import { pr002 } from "./rules/pr-002";
import { pr004 } from "./rules/pr-004";
import { pr007 } from "./rules/pr-007";
import type { BpmnLinkRule } from "./rules/rule";
import type { BpmnFiles } from "./types";

/** The link rules, by code. */
export const bpmnLinkRules: readonly BpmnLinkRule[] = [pr001, pr002, pr004, pr007];

export interface BpmnLinkResult {
  /** Sorted with `compareDiagnostics`. */
  readonly diagnostics: readonly Diagnostic[];
  /** One entry per process whose BPMN file was parsed, sorted by process key. */
  readonly coverage: readonly ProcessCoverage[];
}

/**
 * Checks every process with a `bpmn` file against the parsed files: C4V-PR-001 (file missing),
 * C4V-PR-002 (unknown step or lane id), C4V-PR-004 (unmapped tasks), C4V-PR-007 (file present but
 * unreadable), plus coverage per process; and every step a document describes, also of a process
 * without `bpmn`: C4V-DOC-004 (`unknownDescribedSteps`).
 *
 * A file that is present but failed to parse (`ok: false`) gets C4V-PR-007 only: no PR-002/PR-004
 * and no coverage.
 */
export function checkBpmnLinks(model: CompanyModel, files: BpmnFiles): BpmnLinkResult {
  const diagnostics: Diagnostic[] = [];
  const coverage: ProcessCoverage[] = [];
  for (const process of elementsOfKind(model, "process")) {
    if (process.bpmnFile === undefined) continue;
    const bpmn = files.get(process.bpmnFile);
    for (const rule of bpmnLinkRules) {
      diagnostics.push(...rule.check({ process, file: process.bpmnFile, bpmn }));
    }
    if (bpmn?.ok) coverage.push(processCoverage(process, bpmn.document));
  }
  diagnostics.push(...unknownDescribedSteps(model, files));
  return { diagnostics: diagnostics.sort(compareDiagnostics), coverage };
}
