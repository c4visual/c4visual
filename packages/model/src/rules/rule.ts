import type { ProcessRuleContext } from "../analysis/journey";
import type { Diagnostic, DiagnosticCode, DiagnosticParams, Severity } from "../diagnostic";
import type { CompanyModel, ModelElement } from "../model";
import { selectionOf } from "../source";

/**
 * A domain rule of [spec §15](../../../../docs/reference/language-specification.md#15-diagnostics): one module per
 * diagnostic code (`src/rules/<area>/<area>-<nnn>.ts`) exports one `Rule`. Pure and deterministic:
 * `check` returns its findings sorted with `compareDiagnostics`.
 */
/** Input beyond the model: the BPMN step order per process (computed by `bpmn`). */
export type RuleContext = ProcessRuleContext;

export interface Rule {
  readonly code: DiagnosticCode;
  readonly severity: Severity;
  /** Rules that need no context ignore it. */
  check(model: CompanyModel, context?: RuleContext): readonly Diagnostic[];
}

/** A finding of `rule` about `element`, shown at the element's identifier. */
export function finding(
  rule: Pick<Rule, "code" | "severity">,
  element: ModelElement,
  params: DiagnosticParams,
): Diagnostic {
  return {
    code: rule.code,
    severity: rule.severity,
    params,
    target: element.key,
    source: selectionOf(element.provenance),
  };
}
