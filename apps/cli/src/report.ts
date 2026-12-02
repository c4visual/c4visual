import { dslPath, renderDiagnostic } from "@c4visual/diagnostic-text";
import type { Locale } from "@c4visual/i18n";
import { type Diagnostic, type DiagnosticParams, SEVERITIES, type Severity } from "@c4visual/model";
import { EXIT_CODES, type ExitCode } from "./errors";
import type { Messages } from "./messages";

export type DiagnosticCounts = Readonly<Record<Severity, number>>;

/** A diagnostic in `--json` output: the stable data plus the message in the output language. */
export interface DiagnosticJson {
  readonly code: string;
  readonly severity: Severity;
  /** Rendered from `packages/i18n`; element keys appear as DSL paths (`erp.pps`). */
  readonly message: string;
  readonly target?: string;
  /** Workspace-relative POSIX path; absent for workspace-level findings. */
  readonly file?: string;
  /** 1-based start line and column (UTF-16 code units), then the exclusive end. */
  readonly line?: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
  /** The params as the rule produced them (element keys, step ids, numbers). */
  readonly params: DiagnosticParams;
}

/** What a compile means for the exit code. */
export interface Outcome {
  readonly counts: DiagnosticCounts;
  /** No errors. */
  readonly valid: boolean;
  /** `--max-warnings` was given and exceeded. */
  readonly tooManyWarnings: boolean;
  readonly exitCode: ExitCode;
}

export function countDiagnostics(diagnostics: readonly Diagnostic[]): DiagnosticCounts {
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) counts[diagnostic.severity]++;
  return counts;
}

export function outcomeOf(diagnostics: readonly Diagnostic[], maxWarnings?: number): Outcome {
  const counts = countDiagnostics(diagnostics);
  const valid = counts.error === 0;
  const tooManyWarnings = maxWarnings !== undefined && counts.warning > maxWarnings;
  return {
    counts,
    valid,
    tooManyWarnings,
    exitCode: valid && !tooManyWarnings ? EXIT_CODES.ok : EXIT_CODES.errors,
  };
}

/**
 * The message of a diagnostic for Experts, rendered by `@c4visual/diagnostic-text`: element keys
 * as their DSL path (`element:erp.pps` → `erp.pps`), step ids as they are.
 */
export function renderMessage(diagnostic: Diagnostic, locale: Locale): string {
  return renderDiagnostic(diagnostic, locale, dslPath);
}

export function diagnosticJson(diagnostic: Diagnostic, locale: Locale): DiagnosticJson {
  const range = diagnostic.source?.range;
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: renderMessage(diagnostic, locale),
    ...(diagnostic.target === undefined ? {} : { target: diagnostic.target }),
    ...(diagnostic.source === undefined || range === undefined
      ? {}
      : {
          file: diagnostic.source.file,
          line: range.start.line + 1,
          column: range.start.character + 1,
          endLine: range.end.line + 1,
          endColumn: range.end.character + 1,
        }),
    params: diagnostic.params,
  };
}

/**
 * The human-readable report: one line per diagnostic (`file:line:column  severity  code
 * message`, clickable in terminals and editors), then the summary. `where` turns a workspace
 * file (or `undefined` for the workspace itself) into the printed path.
 */
export function reportLines(
  diagnostics: readonly Diagnostic[],
  outcome: Outcome,
  messages: Messages,
  where: (file: string | undefined) => string,
  maxWarnings?: number,
): string[] {
  const lines = diagnostics.map((diagnostic) => diagnosticLine(diagnostic, messages, where));
  if (lines.length > 0) lines.push("");
  lines.push(summaryLine(outcome.counts, messages));
  if (outcome.tooManyWarnings && maxWarnings !== undefined) {
    lines.push(
      messages.text("cli.summary.tooManyWarnings", {
        warnings: outcome.counts.warning,
        maxWarnings,
      }),
    );
  }
  return lines;
}

/** `path:line:column  Severity  CODE  message` (the workspace's path without a location). */
export function diagnosticLine(
  diagnostic: Diagnostic,
  messages: Messages,
  where: (file: string | undefined) => string,
): string {
  const start = diagnostic.source?.range.start;
  const location =
    diagnostic.source === undefined || start === undefined
      ? where(undefined)
      : `${where(diagnostic.source.file)}:${start.line + 1}:${start.character + 1}`;
  const severity = messages.severity(diagnostic.severity);
  return `${location}  ${severity}  ${diagnostic.code}  ${renderMessage(diagnostic, messages.locale)}`;
}

/** `0 errors, 15 warnings, 11 infos`. */
export function summaryLine(counts: DiagnosticCounts, messages: Messages): string {
  return SEVERITIES.map((severity) =>
    messages.count(`cli.summary.${severity}`, counts[severity]),
  ).join(", ");
}
