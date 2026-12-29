import type { ProcessRuleContext } from "../analysis/journey";
import type { Diagnostic, DiagnosticCode, DiagnosticParams, Severity } from "../diagnostic";
import type { DocumentList } from "../document-files";
import type { ElementKey } from "../keys";
import type { CompanyModel, ModelElement } from "../model";
import { selectionOf } from "../source";

/**
 * A domain rule of [spec §15](../../../../docs/reference/language-specification.md#15-diagnostics): one module per
 * diagnostic code (`src/rules/<area>/<area>-<nnn>.ts`) exports one `Rule`. Pure and deterministic:
 * `check` returns its findings sorted with `compareDiagnostics`.
 */
/** Input beyond the model. */
export interface RuleContext extends ProcessRuleContext {
  /**
   * The workspace's Markdown files (spec 1.6). Absent when the caller does not know them: then no rule
   * says that one is missing or that nobody names it.
   */
  readonly documents?: DocumentList;
  /**
   * The documents that may have lost a statement to a syntax error (`file x.md` without quotes): the syntax error
   * is the finding, so no rule says that such a document has no text, or that nobody names a text of its folder.
   */
  readonly documentsWithLostStatements?: ReadonlySet<ElementKey>;
}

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

/** A finding of `rule` about the file `file`, which is no element: at its start, without a target. */
export function fileFinding(
  rule: Pick<Rule, "code" | "severity">,
  file: string,
  params: DiagnosticParams,
): Diagnostic {
  const start = { line: 0, character: 0 };
  return {
    code: rule.code,
    severity: rule.severity,
    params,
    source: { file, range: { start, end: start } },
  };
}
