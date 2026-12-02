/**
 * Diagnostic text (ADR-0029): the one renderer of diagnostic messages, shared by `packages/mcp`,
 * `apps/cli`, `apps/web` and `apps/server`. Callers say how element keys (and step ids) read for
 * their audience; this package does the rest from the `packages/i18n` resources.
 */
export {
  type DiagnosticTexts,
  diagnosticTexts,
  dslPath,
  messageParams,
  type RenderableDiagnostic,
  type RenderDiagnosticOptions,
  type ResolveKey,
  type ResolveStep,
  renderDiagnostic,
  renderDiagnosticWith,
  STEP_PARAMS,
} from "./render";
