import { renderDiagnostic } from "@c4visual/diagnostic-text";
import type { Locale } from "@c4visual/i18n";
import type { CompanyModel, Diagnostic, DiagnosticParams, Severity } from "@c4visual/model";
import { displayName } from "./names";
import { lineOf } from "./source";

/** A diagnostic as the tools return it: the stable data plus the message in the ctx locale. */
export interface DiagnosticOutput {
  readonly code: string;
  readonly severity: Severity;
  /** Rendered from `packages/i18n` with element keys resolved to display names. */
  readonly message: string;
  readonly target?: string;
  /** Workspace-relative file; absent for workspace-level findings. */
  readonly file?: string;
  /** 1-based line of the finding in `file`. */
  readonly line?: number;
  /** The params as the rule produced them (element keys, step ids, numbers). */
  readonly params: DiagnosticParams;
}

/**
 * The output form of a diagnostic. The message is rendered by `@c4visual/diagnostic-text` with
 * element keys as display names (the key itself when it does not resolve) and step ids as they are.
 */
export function diagnosticOutput(
  diagnostic: Diagnostic,
  model: CompanyModel,
  locale: Locale,
): DiagnosticOutput {
  return namedDiagnosticOutput(diagnostic, (key) => displayName(model, key), locale);
}

/**
 * {@link diagnosticOutput} with the display names from `nameOf` instead of a model: for a host's
 * answer that names its keys itself (`compare_refs`: the comparison's `names`).
 */
export function namedDiagnosticOutput(
  diagnostic: Diagnostic,
  nameOf: (key: string) => string,
  locale: Locale,
): DiagnosticOutput {
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: renderDiagnostic(diagnostic, locale, nameOf),
    ...(diagnostic.target === undefined ? {} : { target: diagnostic.target }),
    ...(diagnostic.source === undefined
      ? {}
      : { file: diagnostic.source.file, line: lineOf(diagnostic.source.range) }),
    params: diagnostic.params,
  };
}
