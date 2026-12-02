import type { Diagnostic, DiagnosticCode, Process, Severity } from "@c4visual/model";
import type { BpmnParseResult } from "../types";

/** What a link rule sees: one process that has a `bpmn` file. */
export interface BpmnLinkContext {
  readonly process: Process;
  /** The process's `bpmnFile` (workspace path). */
  readonly file: string;
  /** The parsed file; `undefined` if the workspace has no such file. */
  readonly bpmn: BpmnParseResult | undefined;
}

/** One diagnostic code, like the rules in `packages/model`. */
export interface BpmnLinkRule {
  readonly code: DiagnosticCode;
  readonly severity: Severity;
  /** Diagnostics sorted with `compareDiagnostics`. */
  check(context: BpmnLinkContext): readonly Diagnostic[];
}
