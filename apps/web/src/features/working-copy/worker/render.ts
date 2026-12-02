/**
 * Messages of a compile result in the UI locale: the app's one diagnostic renderer
 * (`features/diagnostics/render.ts`, `@c4visual/diagnostic-text`) over the texts the page sent.
 */
import type { CompileResult } from "@c4visual/engine";
import { diagnosticLabels, diagnosticMessageWith } from "../../diagnostics/render";
import type { RenderSettings, WorkingCopyDiagnostic } from "./protocol";

/**
 * `result.diagnostics` in their order, each with its message. Before the page sent its settings
 * (an update before the first load), the message is the code.
 */
export function renderDiagnostics(
  result: CompileResult,
  render: RenderSettings | undefined,
): WorkingCopyDiagnostic[] {
  if (render === undefined) {
    return result.diagnostics.map((diagnostic) => ({ ...diagnostic, message: diagnostic.code }));
  }
  const labels = diagnosticLabels(result.model, render.audience);
  return result.diagnostics.map((diagnostic) => ({
    ...diagnostic,
    message: diagnosticMessageWith(render.texts, diagnostic, labels),
  }));
}
